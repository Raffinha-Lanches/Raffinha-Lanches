import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Download,
  FileAudio,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Mic,
  Phone,
  Plus,
  QrCode,
  Search,
  Send,
  Settings2,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  FinanceSettings,
  Order,
  UserPrivateInfo,
  UserProfile,
  UserRole,
  WaChatMessage,
  WaChatSummary,
} from '../types';
import { DEFAULT_WHATSAPP_QUICK_REPLIES, formatPhone } from '../data/seedData';
import { WhatsAppSessionController } from '../hooks/useWhatsAppSession';

interface WhatsAppChatHubProps {
  waSession: WhatsAppSessionController;
  orders: Order[];
  financeSettings: FinanceSettings;
  collaboratorName?: string;
  users?: UserProfile[];
  privateInfoMap?: Record<string, UserPrivateInfo | null>;
  onGoToGerenciaQr: () => void;
  onNotifyToast: (title: string, body: string) => void;
}

function formatShortTime(tsMs: number): string {
  if (!tsMs) return '';
  const d = new Date(tsMs);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

function formatDayDivider(tsMs: number): string {
  const d = new Date(tsMs);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfMsg) / 86400000);
  if (diffDays === 0) return 'Hoje';
  if (diffDays === 1) return 'Ontem';
  return d.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function getInitials(name: string): string {
  const clean = (name || '').replace(/[^\p{L}\p{N}\s]/gu, '').trim();
  if (!clean) return 'WA';
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function normalizeLast8Digits(raw?: string): string {
  const d = (raw || '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(-8) : '';
}

function isPhoneOnlyLabel(value?: string | null): boolean {
  const clean = (value || '').trim();
  if (!clean) return true;
  return /^\+?[\d\s().·•*-]+$/.test(clean) && /\d/.test(clean);
}

function getRoleBadgeLabel(role: UserRole): string {
  if (role === 'admin') return 'Administrador';
  if (role === 'motoboy') return 'Motoboy';
  if (role === 'balcao') return 'Atendente Balcão';
  return 'Cliente';
}

function formatDurationSec(sec?: number): string {
  if (!sec || sec < 0 || !Number.isFinite(sec)) return '0:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Falha ao ler arquivo.'));
      }
    };
    reader.onerror = () => reject(new Error('Falha ao ler arquivo selecionado.'));
    reader.readAsDataURL(blob);
  });
}

interface PendingAttachment {
  mediaType: 'image' | 'audio';
  dataBase64: string;
  previewUrl: string;
  mimeType: string;
  fileName: string;
  isVoiceNote?: boolean;
  durationSec?: number;
}

type WaChatFilter = 'atual' | 'grupos' | 'numeros' | 'contatos';

export const WhatsAppChatHub: React.FC<WhatsAppChatHubProps> = ({
  waSession,
  orders,
  financeSettings,
  collaboratorName,
  users = [],
  privateInfoMap = {},
  onGoToGerenciaQr,
  onNotifyToast,
}) => {
  const [chatFilter, setChatFilter] = useState<WaChatFilter>('atual');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedWaJid, setSelectedWaJid] = useState<string>('');
  const [mobileShowThread, setMobileShowThread] = useState(false);

  const [waMessages, setWaMessages] = useState<WaChatMessage[]>([]);
  const [loadingWaMsgs, setLoadingWaMsgs] = useState(false);
  const [waDraftText, setWaDraftText] = useState('');
  const [sendingWaMsg, setSendingWaMsg] = useState(false);

  const [pendingAttachment, setPendingAttachment] =
    useState<PendingAttachment | null>(null);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    caption?: string;
  } | null>(null);
  const [fetchingMediaIds, setFetchingMediaIds] = useState<Record<string, boolean>>({});

  const [newWaOpen, setNewWaOpen] = useState(false);
  const [newWaPhone, setNewWaPhone] = useState('');
  const [newWaFirstMsg, setNewWaFirstMsg] = useState('');
  const [startingNewWa, setStartingNewWa] = useState(false);

  const waBottomRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordStartMsRef = useRef<number>(0);
  const recordActionRef = useRef<'send' | 'preview' | 'discard'>('preview');

  const isWaConnected = waSession.status.status === 'connected';
  const sessionChats = useMemo(
    () => (isWaConnected ? waSession.chats : []),
    [isWaConnected, waSession.chats]
  );

  const stopRecordingCleanup = () => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setIsRecordingAudio(false);
    setRecordingSec(0);
  };

  useEffect(() => {
    return () => {
      stopRecordingCleanup();
    };
  }, []);

  // When WhatsApp logs out / disconnects, immediately clear visible messages and selection
  useEffect(() => {
    if (!isWaConnected) {
      stopRecordingCleanup();
      setWaMessages([]);
      setSelectedWaJid('');
      setChatFilter('atual');
      setMobileShowThread(false);
      setWaDraftText('');
      setPendingAttachment(null);
      setLightboxImage(null);
      setNewWaOpen(false);
      setLoadingWaMsgs(false);
    }
  }, [isWaConnected]);

  const usersByPhoneTail = useMemo(() => {
    const map = new Map<string, { name: string; role: UserRole }>();
    for (const u of users) {
      const pInfo = privateInfoMap[u.uid];
      const tail = normalizeLast8Digits(pInfo?.phone);
      const fullName = (pInfo?.fullName || u.displayName || '').trim();
      if (!tail || !fullName) continue;
      const existing = map.get(tail);
      const isStaff = u.role !== 'cliente';
      if (!existing || (existing.role === 'cliente' && isStaff)) {
        map.set(tail, { name: fullName, role: u.role });
      }
    }
    return map;
  }, [users, privateInfoMap]);

  const connectedAccountCollaborator = useMemo(() => {
    const tail = normalizeLast8Digits(waSession.status.connectedUser?.phone);
    if (tail) {
      const match = usersByPhoneTail.get(tail);
      if (match) return match;
    }
    return null;
  }, [waSession.status.connectedUser?.phone, usersByPhoneTail]);

  const activeCollaboratorLabel = useMemo(() => {
    const name =
      (collaboratorName || '').trim() ||
      connectedAccountCollaborator?.name ||
      (waSession.status.connectedUser?.name || '').trim();
    return name || 'Colaborador';
  }, [
    collaboratorName,
    connectedAccountCollaborator?.name,
    waSession.status.connectedUser?.name,
  ]);

  const activeWaChat: WaChatSummary | null = useMemo(() => {
    if (sessionChats.length === 0) return null;
    return (
      sessionChats.find((c) => c.jid === selectedWaJid) ||
      sessionChats[0] ||
      null
    );
  }, [sessionChats, selectedWaJid]);

  // Fetch WhatsApp messages when selected chat changes
  useEffect(() => {
    if (!isWaConnected || !activeWaChat?.jid) {
      setWaMessages([]);
      return;
    }
    let active = true;
    setLoadingWaMsgs(true);
    void waSession
      .fetchMessages(activeWaChat.jid)
      .then((list) => {
        if (active) setWaMessages(list);
      })
      .catch(() => {
        if (active) setWaMessages([]);
      })
      .finally(() => {
        if (active) setLoadingWaMsgs(false);
      });

    if (activeWaChat.unreadCount > 0) {
      void waSession.markChatRead(activeWaChat.jid);
    }

    return () => {
      active = false;
    };
  }, [isWaConnected, activeWaChat?.jid, activeWaChat?.unreadCount, waSession]);

  // Subscribe to real-time incoming/outgoing WhatsApp messages & media downloads
  useEffect(() => {
    return waSession.subscribeIncomingMessage((msg) => {
      if (!isWaConnected) return;
      if (activeWaChat?.jid && msg.jid === activeWaChat.jid) {
        setWaMessages((prev) => {
          const idx = prev.findIndex((m) => m.id === msg.id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = { ...next[idx], ...msg };
            return next;
          }
          return [...prev, msg].sort((a, b) => a.timestamp - b.timestamp);
        });
        if (!msg.fromMe) {
          void waSession.markChatRead(msg.jid);
        }
      }
    });
  }, [isWaConnected, waSession, activeWaChat?.jid]);

  useEffect(() => {
    waBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [waMessages.length, activeWaChat?.jid]);

  const ordersByPhoneTail = useMemo(() => {
    const map = new Map<string, Order>();
    const sorted = [...orders].sort((a, b) => {
      const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
      const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() || 0;
      return tb - ta;
    });
    for (const o of sorted) {
      const tail = normalizeLast8Digits(o.customerPhone);
      if (tail && !map.has(tail)) {
        map.set(tail, o);
      }
    }
    return map;
  }, [orders]);

  const resolveChatIdentity = useMemo(() => {
    return (chat: WaChatSummary) => {
      const isLidChat = chat.jid.toLowerCase().endsWith('@lid');
      const chatTail = isLidChat
        ? ''
        : normalizeLast8Digits(chat.jid.split('@')[0]) ||
          normalizeLast8Digits(chat.phone);
      const registeredUser =
        !chat.isGroup && chatTail ? usersByPhoneTail.get(chatTail) || null : null;
      const linkedOrder =
        !chat.isGroup && chatTail ? ordersByPhoneTail.get(chatTail) || null : null;
      const isCollaborator = Boolean(
        registeredUser && registeredUser.role !== 'cliente'
      );
      const safeChatName =
        isLidChat && isPhoneOnlyLabel(chat.name) ? 'Contato WhatsApp' : chat.name;
      const resolvedName = isCollaborator && registeredUser
        ? registeredUser.name
        : !isPhoneOnlyLabel(safeChatName)
        ? safeChatName
        : registeredUser?.name || linkedOrder?.customerName || safeChatName;
      const isGroupChat = Boolean(chat.isGroup || chat.jid.endsWith('@g.us'));
      const isSavedContact =
        !isGroupChat &&
        !isPhoneOnlyLabel(resolvedName) &&
        resolvedName !== 'Contato WhatsApp';
      const category: Exclude<WaChatFilter, 'atual'> = isGroupChat
        ? 'grupos'
        : isSavedContact
        ? 'contatos'
        : 'numeros';
      return {
        displayName: resolvedName,
        registeredUser,
        linkedOrder,
        isCollaborator,
        category,
      };
    };
  }, [usersByPhoneTail, ordersByPhoneTail]);

  const chatFilterCounts = useMemo(() => {
    const counts: Record<WaChatFilter, number> = {
      atual: sessionChats.length,
      grupos: 0,
      numeros: 0,
      contatos: 0,
    };
    for (const c of sessionChats) {
      const info = resolveChatIdentity(c);
      counts[info.category] += 1;
    }
    return counts;
  }, [sessionChats, resolveChatIdentity]);

  const filteredWaChats = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return sessionChats.filter((c) => {
      const info = resolveChatIdentity(c);
      if (chatFilter !== 'atual' && info.category !== chatFilter) {
        return false;
      }
      if (!q) return true;
      return (
        info.displayName.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.lastMessageText.toLowerCase().includes(q) ||
        (digits.length >= 3 && c.jid.includes(digits))
      );
    });
  }, [sessionChats, chatFilter, searchTerm, resolveChatIdentity]);

  const activeChatIdentity = useMemo(() => {
    if (!activeWaChat) return null;
    return resolveChatIdentity(activeWaChat);
  }, [activeWaChat, resolveChatIdentity]);

  const matchedCustomerOrder = activeChatIdentity?.linkedOrder || null;

  const upsertMessageInList = (sent: WaChatMessage) => {
    setWaMessages((prev) => {
      const idx = prev.findIndex((m) => m.id === sent.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...sent };
        return next;
      }
      return [...prev, sent].sort((a, b) => a.timestamp - b.timestamp);
    });
  };

  const handleSelectImageFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      onNotifyToast('Arquivo inválido', 'Selecione uma imagem (JPG, PNG, WEBP ou GIF).');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      onNotifyToast('Imagem muito grande', 'O limite para envio é de 15 MB.');
      return;
    }
    try {
      const dataUrl = await blobToDataUrl(file);
      setPendingAttachment({
        mediaType: 'image',
        dataBase64: dataUrl,
        previewUrl: dataUrl,
        mimeType: file.type || 'image/jpeg',
        fileName: file.name || 'imagem.jpg',
      });
    } catch (err) {
      onNotifyToast(
        'Erro ao ler imagem',
        err instanceof Error ? err.message : 'Não foi possível carregar a imagem.'
      );
    }
  };

  const handleSelectAudioFile = async (file: File) => {
    if (!file.type.startsWith('audio/')) {
      onNotifyToast('Arquivo inválido', 'Selecione um áudio (MP3, OGG, M4A, WAV ou WEBM).');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      onNotifyToast('Áudio muito grande', 'O limite para envio é de 15 MB.');
      return;
    }
    try {
      const dataUrl = await blobToDataUrl(file);
      setPendingAttachment({
        mediaType: 'audio',
        dataBase64: dataUrl,
        previewUrl: dataUrl,
        mimeType: file.type || 'audio/mpeg',
        fileName: file.name || 'audio.mp3',
        isVoiceNote: false,
      });
    } catch (err) {
      onNotifyToast(
        'Erro ao ler áudio',
        err instanceof Error ? err.message : 'Não foi possível carregar o áudio.'
      );
    }
  };

  const handleStartAudioRecording = async () => {
    if (!isWaConnected || !activeWaChat?.jid || isRecordingAudio || sendingWaMsg) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onNotifyToast(
        'Gravação indisponível',
        'Seu navegador não suporta gravação de áudio pelo microfone.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMimes = [
        'audio/ogg;codecs=opus',
        'audio/webm;codecs=opus',
        'audio/mp4',
        'audio/webm',
      ];
      const supportedMime =
        typeof MediaRecorder !== 'undefined'
          ? preferredMimes.find((m) => MediaRecorder.isTypeSupported(m))
          : undefined;

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      mediaStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      recordChunksRef.current = [];
      recordStartMsRef.current = Date.now();
      recordActionRef.current = 'preview';

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const action = recordActionRef.current;
        const durationSec = Math.max(
          1,
          Math.round((Date.now() - recordStartMsRef.current) / 1000)
        );
        const chunks = recordChunksRef.current;
        const mimeType = recorder.mimeType || supportedMime || 'audio/webm';
        stopRecordingCleanup();

        if (action === 'discard' || chunks.length === 0) return;

        try {
          const blob = new Blob(chunks, { type: mimeType });
          const dataUrl = await blobToDataUrl(blob);
          if (action === 'send' && activeWaChat?.jid) {
            setSendingWaMsg(true);
            try {
              const sent = await waSession.sendMedia({
                jid: activeWaChat.jid,
                mediaType: 'audio',
                dataBase64: dataUrl,
                mimeType,
                fileName: 'voz.ogg',
                isVoiceNote: true,
                durationSec,
              });
              upsertMessageInList(sent);
            } catch (err) {
              const msg =
                err instanceof Error ? err.message : 'Erro ao enviar áudio.';
              onNotifyToast('Erro ao enviar áudio', msg);
            } finally {
              setSendingWaMsg(false);
            }
          } else {
            setPendingAttachment({
              mediaType: 'audio',
              dataBase64: dataUrl,
              previewUrl: dataUrl,
              mimeType,
              fileName: 'mensagem-de-voz.ogg',
              isVoiceNote: true,
              durationSec,
            });
          }
        } catch (err) {
          onNotifyToast(
            'Erro na gravação',
            err instanceof Error ? err.message : 'Não foi possível processar o áudio.'
          );
        }
      };

      recorder.start(250);
      setIsRecordingAudio(true);
      setRecordingSec(0);
      recordTimerRef.current = setInterval(() => {
        setRecordingSec(Math.floor((Date.now() - recordStartMsRef.current) / 1000));
      }, 500);
    } catch {
      stopRecordingCleanup();
      onNotifyToast(
        'Microfone bloqueado',
        'Permita o acesso ao microfone no navegador para gravar áudios.'
      );
    }
  };

  const handleStopRecording = (action: 'send' | 'preview' | 'discard') => {
    recordActionRef.current = action;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      stopRecordingCleanup();
    }
  };

  const handleFetchMedia = async (msg: WaChatMessage) => {
    if (fetchingMediaIds[msg.id]) return;
    setFetchingMediaIds((prev) => ({ ...prev, [msg.id]: true }));
    try {
      const updated = await waSession.fetchMessageMedia(msg.jid, msg.id);
      upsertMessageInList(updated);
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : 'Mídia não disponível no momento.';
      onNotifyToast('Mídia indisponível', errMsg);
    } finally {
      setFetchingMediaIds((prev) => ({ ...prev, [msg.id]: false }));
    }
  };

  const handleSendWaMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWaChat?.jid || sendingWaMsg) return;

    if (pendingAttachment) {
      setSendingWaMsg(true);
      try {
        const sent = await waSession.sendMedia({
          jid: activeWaChat.jid,
          mediaType: pendingAttachment.mediaType,
          dataBase64: pendingAttachment.dataBase64,
          mimeType: pendingAttachment.mimeType,
          caption:
            pendingAttachment.mediaType === 'image' ? waDraftText.trim() : undefined,
          fileName: pendingAttachment.fileName,
          isVoiceNote: pendingAttachment.isVoiceNote,
          durationSec: pendingAttachment.durationSec,
        });
        upsertMessageInList(sent);
        setPendingAttachment(null);
        if (pendingAttachment.mediaType === 'image') {
          setWaDraftText('');
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Erro ao enviar mídia no WhatsApp.';
        onNotifyToast('Erro no envio', msg);
      } finally {
        setSendingWaMsg(false);
      }
      return;
    }

    if (!waDraftText.trim()) return;
    setSendingWaMsg(true);
    try {
      const sent = await waSession.sendMessage({
        jid: activeWaChat.jid,
        text: waDraftText.trim(),
      });
      upsertMessageInList(sent);
      setWaDraftText('');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Erro ao enviar mensagem no WhatsApp.';
      onNotifyToast('Erro no envio', msg);
    } finally {
      setSendingWaMsg(false);
    }
  };

  const handleStartNewWaConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = newWaPhone.replace(/\D/g, '');
    if (digits.length < 10) {
      onNotifyToast('Telefone inválido', 'Informe DDD + número com 10 ou 11 dígitos.');
      return;
    }
    const text =
      newWaFirstMsg.trim() ||
      'Olá! Aqui é da Raffinha Lanches. Como podemos ajudar?';
    setStartingNewWa(true);
    try {
      const sent = await waSession.sendMessage({ to: digits, text });
      setSelectedWaJid(sent.jid);
      setMobileShowThread(true);
      setNewWaOpen(false);
      setNewWaPhone('');
      setNewWaFirstMsg('');
      onNotifyToast('Conversa iniciada!', 'Mensagem enviada pelo seu WhatsApp.');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Não foi possível iniciar conversa.';
      onNotifyToast('Falha ao enviar', msg);
    } finally {
      setStartingNewWa(false);
    }
  };

  const quickReplies = useMemo(() => {
    const configured = Array.isArray(financeSettings.whatsappQuickReplies)
      ? financeSettings.whatsappQuickReplies
      : DEFAULT_WHATSAPP_QUICK_REPLIES;
    const items = configured.map((qr) => ({
      id: qr.id,
      label: qr.label,
      text: qr.text,
    }));
    const pixKey = financeSettings.pixKey?.trim();
    if (
      pixKey &&
      !items.some((i) => i.label.trim().toLowerCase() === 'chave pix')
    ) {
      items.push({
        id: 'qr_auto_pix',
        label: 'Chave Pix',
        text: `Nossa Chave Pix para pagamento é: ${pixKey} (${financeSettings.pixMerchantName || 'Raffinha Lanches'}).`,
      });
    }
    return items;
  }, [
    financeSettings.whatsappQuickReplies,
    financeSettings.pixKey,
    financeSettings.pixMerchantName,
  ]);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[600px] lg:h-[640px]">
      {/* COLUNA ESQUERDA: Lista de Conversas WhatsApp */}
      <div
        className={`lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col min-h-0 bg-white ${
          mobileShowThread ? 'hidden lg:flex' : 'flex'
        }`}
      >
        {/* Status WhatsApp + Atalho Gerência */}
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <MessageCircle className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-slate-900 truncate">
                {isWaConnected
                  ? activeCollaboratorLabel
                  : 'WhatsApp da Loja'}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {isWaConnected
                  ? `Colaborador: ${activeCollaboratorLabel}`
                  : 'QR Code desconectado'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onGoToGerenciaQr}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors whitespace-nowrap ${
              isWaConnected
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                : 'bg-[#23388F] text-white hover:bg-[#1a2c73]'
            }`}
            title="Configurar ou ler QR Code do WhatsApp na aba Gerência"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>{isWaConnected ? 'Conectado' : 'Conectar QR'}</span>
          </button>
        </div>

        {/* Filtros (Atual / Grupos / Números / Contatos) acima da Busca */}
        <div className="px-3 pt-2.5 pb-1.5 bg-white">
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                { id: 'atual', label: 'Atual' },
                { id: 'grupos', label: 'Grupos' },
                { id: 'numeros', label: 'Números' },
                { id: 'contatos', label: 'Contatos' },
              ] as const
            ).map((tab) => {
              const isActive = chatFilter === tab.id;
              const count = chatFilterCounts[tab.id];
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setChatFilter(tab.id)}
                  className={`px-1.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                  }`}
                >
                  <span>{tab.label}</span>
                  {isWaConnected && count > 0 && (
                    <span
                      className={`text-[10px] font-mono-num ${
                        isActive ? 'text-emerald-100' : 'text-slate-400'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Busca + Nova Conversa (WhatsApp) */}
        <div className="px-3 pb-2.5 pt-1 border-b border-slate-100 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar conversa ou número..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs focus:outline-none focus:bg-white focus:ring-2 focus:ring-emerald-600"
            />
          </div>
          {isWaConnected && (
            <button
              type="button"
              onClick={() => setNewWaOpen((v) => !v)}
              title="Iniciar nova conversa no WhatsApp"
              className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Novo</span>
            </button>
          )}
        </div>

        {/* Formulário rápido de Nova Conversa WhatsApp */}
        {newWaOpen && (
          <form
            onSubmit={handleStartNewWaConversation}
            className="p-3 bg-emerald-50/70 border-b border-emerald-200 space-y-2"
          >
            <div className="text-[11px] font-bold text-emerald-900">
              Nova conversa pelo seu WhatsApp
            </div>
            <input
              type="tel"
              value={newWaPhone}
              onChange={(e) => setNewWaPhone(formatPhone(e.target.value))}
              placeholder="DDD + WhatsApp (ex: (48) 99999-9999)"
              className="w-full px-3 py-1.5 rounded-lg border border-emerald-300 bg-white text-xs font-mono-num"
              required
            />
            <input
              type="text"
              value={newWaFirstMsg}
              onChange={(e) => setNewWaFirstMsg(e.target.value)}
              placeholder="Mensagem inicial (opcional)"
              className="w-full px-3 py-1.5 rounded-lg border border-emerald-300 bg-white text-xs"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewWaOpen(false)}
                className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 text-[11px] font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={startingNewWa}
                className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-60"
              >
                {startingNewWa ? 'Enviando...' : 'Iniciar Conversa'}
              </button>
            </div>
          </form>
        )}

        {/* Lista de Conversas */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {filteredWaChats.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <p className="text-xs text-slate-500">
                {!isWaConnected
                  ? 'Conecte seu WhatsApp lendo o QR Code na aba Gerência para carregar suas conversas aqui.'
                  : sessionChats.length === 0
                  ? 'Nenhuma conversa encontrada ainda. As mensagens recebidas ou enviadas aparecerão aqui em tempo real.'
                  : 'Nenhuma conversa encontrada neste filtro ou busca.'}
              </p>
              {isWaConnected && sessionChats.length > 0 && chatFilter !== 'atual' && (
                <button
                  type="button"
                  onClick={() => setChatFilter('atual')}
                  className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                >
                  Mostrar todas (Atual)
                </button>
              )}
            </div>
          ) : (
            filteredWaChats.map((chat) => {
              const isSelected = activeWaChat?.jid === chat.jid;
              const info = resolveChatIdentity(chat);
              const linkedOrder = info.linkedOrder;
              return (
                <button
                  key={chat.jid}
                  type="button"
                  onClick={() => {
                    setSelectedWaJid(chat.jid);
                    setMobileShowThread(true);
                  }}
                  className={`w-full text-left px-3.5 py-3 flex items-center gap-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-50/90'
                      : 'hover:bg-slate-50 bg-white'
                  }`}
                >
                  {chat.profilePicUrl ? (
                    <img
                      src={chat.profilePicUrl}
                      alt={info.displayName}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-full object-cover shrink-0 border border-slate-200"
                    />
                  ) : (
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                        isSelected
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {getInitials(info.displayName)}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900 truncate">
                        {info.displayName}
                      </span>
                      <span className="text-[11px] font-mono-num text-slate-400 shrink-0">
                        {formatShortTime(chat.lastMessageTimestamp)}
                      </span>
                    </div>
                    {info.isCollaborator && info.registeredUser && (
                      <div className="text-[11px] font-semibold text-emerald-700 truncate mt-0.5">
                        Colaborador · {getRoleBadgeLabel(info.registeredUser.role)}
                      </div>
                    )}
                    {linkedOrder && (
                      <div className="text-[11px] font-semibold text-[#23388F] truncate mt-0.5">
                        Pedido #{linkedOrder.orderNumber} · {linkedOrder.status.replace(/_/g, ' ')}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <span className="text-xs text-slate-500 truncate">
                        {chat.lastMessageFromMe ? `${activeCollaboratorLabel}: ` : ''}
                        {chat.lastMessageText || info.displayName}
                      </span>
                      {chat.unreadCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold font-mono-num shrink-0 leading-none">
                          {chat.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* COLUNA DIREITA: Conversa Ativa no WhatsApp */}
      <div
        className={`lg:col-span-8 flex flex-col min-h-0 bg-slate-50 ${
          !mobileShowThread ? 'hidden lg:flex' : 'flex'
        }`}
      >
        {!activeWaChat ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <div className="w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center">
              <MessageCircle className="w-8 h-8" />
            </div>
            <div className="max-w-md space-y-1.5">
              <h3 className="text-lg font-extrabold text-slate-900">
                {isWaConnected
                  ? 'Seu WhatsApp está aberto no site'
                  : 'Conecte seu WhatsApp via QR Code'}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {isWaConnected
                  ? 'Selecione uma conversa na lista ao lado ou clique em "+ Novo" para enviar uma mensagem direto do seu número.'
                  : 'Escaneie o QR Code na aba Gerência para abrir suas conversas do WhatsApp aqui dentro e responder clientes em tempo real.'}
              </p>
            </div>
            {!isWaConnected && (
              <button
                type="button"
                onClick={onGoToGerenciaQr}
                className="px-5 py-2.5 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer shadow-sm"
              >
                <QrCode className="w-4 h-4" />
                Ler QR Code na Aba Gerência
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Cabeçalho da Conversa WhatsApp */}
            <div className="px-4 py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileShowThread(false)}
                  className="lg:hidden p-1.5 rounded-lg border border-slate-200 text-slate-700 cursor-pointer shrink-0"
                  aria-label="Voltar para lista"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                {activeWaChat.profilePicUrl ? (
                  <img
                    src={activeWaChat.profilePicUrl}
                    alt={activeChatIdentity?.displayName || activeWaChat.name}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-full object-cover shrink-0 border border-slate-200"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {getInitials(activeChatIdentity?.displayName || activeWaChat.name)}
                  </div>
                )}
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-slate-900 truncate">
                    {activeChatIdentity?.displayName || activeWaChat.name}
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                    {activeChatIdentity?.isCollaborator && activeChatIdentity.registeredUser ? (
                      <span className="font-semibold text-emerald-700">
                        Colaborador: {activeChatIdentity.registeredUser.name} ({getRoleBadgeLabel(activeChatIdentity.registeredUser.role)})
                      </span>
                    ) : activeWaChat.phone && !activeWaChat.jid.toLowerCase().endsWith('@lid') ? (
                      <span className="font-mono-num inline-flex items-center gap-1">
                        <Phone className="w-3 h-3" />
                        {activeWaChat.phone}
                      </span>
                    ) : null}
                    {matchedCustomerOrder && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#23388F]">
                          Pedido #{matchedCustomerOrder.orderNumber} ({matchedCustomerOrder.status.replace(/_/g, ' ')})
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Área de Mensagens WhatsApp */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-2.5 bg-[#EFEAE2]/70">
              {loadingWaMsgs ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-500">
                  Carregando histórico da conversa...
                </div>
              ) : waMessages.length === 0 ? (
                <div className="h-full flex items-center justify-center text-center px-6">
                  <p className="text-xs text-slate-600 bg-white/90 px-4 py-2.5 rounded-xl border border-slate-200">
                    Nenhuma mensagem carregada ainda para este contato. Envie uma mensagem abaixo para iniciar.
                  </p>
                </div>
              ) : (
                waMessages.map((msg, idx) => {
                  const prev = idx > 0 ? waMessages[idx - 1] : null;
                  const showDay =
                    !prev ||
                    formatDayDivider(prev.timestamp) !== formatDayDivider(msg.timestamp);
                  return (
                    <React.Fragment key={msg.id}>
                      {showDay && (
                        <div className="flex justify-center my-2">
                          <span className="px-3 py-1 rounded-lg bg-white/90 border border-slate-200 text-[11px] font-semibold text-slate-600">
                            {formatDayDivider(msg.timestamp)}
                          </span>
                        </div>
                      )}
                      <div
                        className={`flex flex-col ${
                          msg.fromMe ? 'items-end' : 'items-start'
                        }`}
                      >
                        <div
                          className={`max-w-[85%] sm:max-w-[75%] px-3.5 py-2 rounded-2xl text-sm leading-relaxed shadow-2xs ${
                            msg.fromMe
                              ? 'bg-[#D9FDD3] border border-emerald-200 text-slate-900 rounded-br-sm'
                              : 'bg-white border border-slate-200 text-slate-900 rounded-bl-sm'
                          }`}
                        >
                          {!msg.fromMe && activeWaChat.isGroup && (
                            <p className="text-[11px] font-bold text-[#23388F] mb-0.5">
                              {msg.senderName}
                            </p>
                          )}

                          {/* Mídia: Imagem ou Figurinha */}
                          {(msg.messageType === 'image' || msg.messageType === 'sticker') && (
                            <div className="space-y-1.5">
                              {msg.mediaUrl ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxImage({
                                      url: msg.mediaUrl!,
                                      caption: msg.caption,
                                    })
                                  }
                                  className="block text-left cursor-pointer group focus:outline-none"
                                  title="Clique para ampliar imagem"
                                >
                                  <img
                                    src={msg.mediaUrl}
                                    alt={msg.caption || 'Imagem do WhatsApp'}
                                    className={
                                      msg.messageType === 'sticker'
                                        ? 'max-w-[160px] max-h-[160px] object-contain rounded-lg'
                                        : 'max-w-full max-h-72 rounded-xl object-cover border border-slate-200/80 group-hover:opacity-95 transition-opacity'
                                    }
                                  />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={Boolean(fetchingMediaIds[msg.id])}
                                  onClick={() => void handleFetchMedia(msg)}
                                  className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-semibold text-slate-700 inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                                >
                                  {fetchingMediaIds[msg.id] ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <ImageIcon className="w-3.5 h-3.5 text-emerald-700" />
                                  )}
                                  <span>
                                    {fetchingMediaIds[msg.id]
                                      ? 'Baixando imagem...'
                                      : msg.messageType === 'sticker'
                                      ? 'Carregar figurinha'
                                      : 'Carregar imagem'}
                                  </span>
                                </button>
                              )}
                              {msg.caption && (
                                <p className="whitespace-pre-wrap break-words">{msg.caption}</p>
                              )}
                            </div>
                          )}

                          {/* Mídia: Áudio / Mensagem de Voz */}
                          {msg.messageType === 'audio' && (
                            <div className="space-y-1">
                              {msg.mediaUrl ? (
                                <div className="min-w-[220px] sm:min-w-[260px] max-w-full space-y-1">
                                  <audio
                                    controls
                                    preload="metadata"
                                    src={msg.mediaUrl}
                                    className="w-full h-9"
                                  />
                                  <div className="flex items-center justify-between text-[10px] text-slate-500 px-0.5">
                                    <span className="inline-flex items-center gap-1 font-semibold">
                                      <Mic className="w-3 h-3 text-emerald-700" />
                                      {msg.isVoiceNote ? 'Mensagem de voz' : 'Áudio'}
                                    </span>
                                    {typeof msg.mediaDurationSec === 'number' &&
                                      msg.mediaDurationSec > 0 && (
                                        <span className="font-mono-num">
                                          {formatDurationSec(msg.mediaDurationSec)}
                                        </span>
                                      )}
                                  </div>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={Boolean(fetchingMediaIds[msg.id])}
                                  onClick={() => void handleFetchMedia(msg)}
                                  className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-semibold text-slate-700 inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                                >
                                  {fetchingMediaIds[msg.id] ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Mic className="w-3.5 h-3.5 text-emerald-700" />
                                  )}
                                  <span>
                                    {fetchingMediaIds[msg.id]
                                      ? 'Baixando áudio...'
                                      : 'Carregar e ouvir áudio'}
                                  </span>
                                </button>
                              )}
                            </div>
                          )}

                          {/* Mídia: Vídeo */}
                          {msg.messageType === 'video' && (
                            <div className="space-y-1.5">
                              {msg.mediaUrl ? (
                                <video
                                  controls
                                  preload="metadata"
                                  src={msg.mediaUrl}
                                  className="max-w-full max-h-72 rounded-xl border border-slate-200"
                                />
                              ) : (
                                <button
                                  type="button"
                                  disabled={Boolean(fetchingMediaIds[msg.id])}
                                  onClick={() => void handleFetchMedia(msg)}
                                  className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-semibold text-slate-700 inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                                >
                                  {fetchingMediaIds[msg.id] ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Download className="w-3.5 h-3.5 text-emerald-700" />
                                  )}
                                  <span>
                                    {fetchingMediaIds[msg.id]
                                      ? 'Baixando vídeo...'
                                      : 'Carregar vídeo'}
                                  </span>
                                </button>
                              )}
                              {msg.caption && (
                                <p className="whitespace-pre-wrap break-words">{msg.caption}</p>
                              )}
                            </div>
                          )}

                          {/* Mídia: Documento */}
                          {msg.messageType === 'document' && (
                            <div>
                              {msg.mediaUrl ? (
                                <a
                                  href={msg.mediaUrl}
                                  download={msg.mediaFileName || 'arquivo'}
                                  className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-bold text-[#23388F]"
                                >
                                  <Download className="w-3.5 h-3.5 shrink-0" />
                                  <span className="truncate max-w-[220px]">
                                    {msg.mediaFileName || 'Baixar arquivo'}
                                  </span>
                                </a>
                              ) : (
                                <div className="space-y-1">
                                  <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                                  <button
                                    type="button"
                                    disabled={Boolean(fetchingMediaIds[msg.id])}
                                    onClick={() => void handleFetchMedia(msg)}
                                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                                  >
                                    <Download className="w-3 h-3" />
                                    {fetchingMediaIds[msg.id] ? 'Baixando...' : 'Baixar arquivo'}
                                  </button>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Texto comum / outros */}
                          {msg.messageType !== 'image' &&
                            msg.messageType !== 'sticker' &&
                            msg.messageType !== 'audio' &&
                            msg.messageType !== 'video' &&
                            msg.messageType !== 'document' && (
                              <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                            )}

                          <div className="flex items-center justify-end gap-1 mt-1 text-[10px] font-mono-num text-slate-500">
                            <span>{formatShortTime(msg.timestamp)}</span>
                            {msg.fromMe &&
                              (msg.status === 'read' || msg.status === 'delivered' ? (
                                <CheckCheck
                                  className={`w-3.5 h-3.5 ${
                                    msg.status === 'read'
                                      ? 'text-sky-600'
                                      : 'text-slate-400'
                                  }`}
                                />
                              ) : (
                                <Check className="w-3.5 h-3.5 text-slate-400" />
                              ))}
                          </div>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })
              )}
              <div ref={waBottomRef} />
            </div>

            {/* Respostas Rápidas + Pré-visualização de Mídia + Campo de Envio */}
            <div className="bg-white border-t border-slate-200">
              <div className="px-3.5 pt-2.5 flex items-center gap-1.5 overflow-x-auto">
                {quickReplies.map((qr) => (
                  <button
                    key={qr.id}
                    type="button"
                    onClick={() => setWaDraftText(qr.text)}
                    title={qr.text}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {qr.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={onGoToGerenciaQr}
                  title="Criar ou alterar mensagens rápidas em Gerência"
                  className="px-2 py-1 rounded-lg border border-dashed border-slate-300 hover:bg-slate-50 text-slate-500 hover:text-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Settings2 className="w-3 h-3" />
                  Editar
                </button>
              </div>

              {pendingAttachment && (
                <div className="mx-3 sm:mx-3.5 mt-2.5 p-2.5 rounded-xl bg-emerald-50/80 border border-emerald-200 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {pendingAttachment.mediaType === 'image' ? (
                      <img
                        src={pendingAttachment.previewUrl}
                        alt={pendingAttachment.fileName}
                        className="w-14 h-14 rounded-lg object-cover border border-emerald-200 shrink-0"
                      />
                    ) : (
                      <div className="flex-1 min-w-0 max-w-sm">
                        <audio
                          controls
                          src={pendingAttachment.previewUrl}
                          className="w-full h-9"
                        />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {pendingAttachment.mediaType === 'image'
                          ? `Imagem pronta: ${pendingAttachment.fileName}`
                          : pendingAttachment.isVoiceNote
                          ? 'Mensagem de voz gravada'
                          : `Áudio pronto: ${pendingAttachment.fileName}`}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        {pendingAttachment.mediaType === 'image'
                          ? 'Digite uma legenda opcional abaixo e clique em Enviar.'
                          : 'Ouça acima e clique em Enviar para mandar no WhatsApp.'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingAttachment(null)}
                    className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-[#E11D23] cursor-pointer shrink-0"
                    title="Remover anexo"
                    aria-label="Remover anexo"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleSelectImageFile(file);
                }}
              />
              <input
                ref={audioInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleSelectAudioFile(file);
                }}
              />

              {isRecordingAudio ? (
                <div className="p-3 sm:p-3.5 flex items-center justify-between gap-2.5 bg-red-50/70">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#E11D23] animate-pulse shrink-0" />
                    <span className="text-xs sm:text-sm font-bold text-[#E11D23] font-mono-num">
                      Gravando {formatDurationSec(recordingSec)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleStopRecording('discard')}
                      className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      title="Descartar gravação"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-[#E11D23]" />
                      <span className="hidden sm:inline">Cancelar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStopRecording('preview')}
                      className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      title="Parar e ouvir antes de enviar"
                    >
                      <Square className="w-3.5 h-3.5 text-slate-700" />
                      <span>Ouvir</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStopRecording('send')}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Enviar Áudio</span>
                    </button>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={handleSendWaMessage}
                  className="p-3 sm:p-3.5 flex items-center gap-2"
                >
                  <button
                    type="button"
                    disabled={!isWaConnected || sendingWaMsg}
                    onClick={() => imageInputRef.current?.click()}
                    title="Enviar imagem (ou cole com Ctrl+V)"
                    aria-label="Anexar imagem"
                    className="p-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-50 shrink-0 cursor-pointer"
                  >
                    <ImageIcon className="w-4 h-4 text-emerald-700" />
                  </button>
                  <button
                    type="button"
                    disabled={!isWaConnected || sendingWaMsg}
                    onClick={() => audioInputRef.current?.click()}
                    title="Enviar arquivo de áudio"
                    aria-label="Anexar arquivo de áudio"
                    className="p-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-50 shrink-0 cursor-pointer"
                  >
                    <FileAudio className="w-4 h-4 text-[#23388F]" />
                  </button>
                  <button
                    type="button"
                    disabled={!isWaConnected || sendingWaMsg}
                    onClick={() => void handleStartAudioRecording()}
                    title="Gravar áudio pelo microfone"
                    aria-label="Gravar áudio"
                    className="p-2.5 rounded-xl border border-slate-300 bg-white hover:bg-red-50 text-slate-700 disabled:opacity-50 shrink-0 cursor-pointer"
                  >
                    <Mic className="w-4 h-4 text-[#E11D23]" />
                  </button>
                  <input
                    type="text"
                    value={waDraftText}
                    onChange={(e) => setWaDraftText(e.target.value)}
                    onPaste={(e) => {
                      const items = e.clipboardData?.items;
                      if (!items) return;
                      for (let i = 0; i < items.length; i++) {
                        const it = items[i];
                        if (it.type.startsWith('image/')) {
                          const pastedFile = it.getAsFile();
                          if (pastedFile) {
                            e.preventDefault();
                            void handleSelectImageFile(pastedFile);
                            break;
                          }
                        }
                      }
                    }}
                    disabled={!isWaConnected || pendingAttachment?.mediaType === 'audio'}
                    placeholder={
                      !isWaConnected
                        ? 'Reconecte o QR Code na aba Gerência para responder...'
                        : pendingAttachment?.mediaType === 'image'
                        ? 'Adicione uma legenda opcional para a imagem...'
                        : pendingAttachment?.mediaType === 'audio'
                        ? 'Áudio pronto — clique em Enviar...'
                        : 'Digite uma mensagem no WhatsApp...'
                    }
                    maxLength={2000}
                    className="flex-1 min-w-0 px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:bg-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={
                      !isWaConnected ||
                      sendingWaMsg ||
                      (!waDraftText.trim() && !pendingAttachment)
                    }
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50 shrink-0 cursor-pointer"
                  >
                    {sendingWaMsg ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    <span className="hidden sm:inline">
                      {sendingWaMsg ? 'Enviando...' : 'Enviar'}
                    </span>
                  </button>
                </form>
              )}
            </div>
          </>
        )}
      </div>

      {/* Modal de Visualização Ampliada de Imagem */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-w-4xl w-full flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-end gap-2">
              <a
                href={lightboxImage.url}
                download="imagem-whatsapp"
                className="px-3 py-2 rounded-xl bg-white/95 hover:bg-white text-slate-900 text-xs font-bold inline-flex items-center gap-1.5 shadow-md"
              >
                <Download className="w-4 h-4" />
                Baixar
              </a>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="p-2 rounded-xl bg-white/95 hover:bg-white text-slate-900 shadow-md cursor-pointer"
                aria-label="Fechar visualização"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.caption || 'Imagem ampliada'}
              className="max-h-[80vh] max-w-full rounded-2xl object-contain bg-black/40 shadow-2xl"
            />
            {lightboxImage.caption && (
              <p className="text-sm text-white bg-black/60 px-4 py-2 rounded-xl max-w-2xl text-center">
                {lightboxImage.caption}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
