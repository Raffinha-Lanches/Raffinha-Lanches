import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  LogOut,
  MessageSquare,
  QrCode,
  RefreshCw,
  Send,
  Smartphone,
} from 'lucide-react';
import { formatPhone } from '../data/seedData';
import { WhatsAppSessionController } from '../hooks/useWhatsAppSession';

interface WhatsAppQrSectionProps {
  waSession: WhatsAppSessionController;
  collaboratorName?: string;
  onOpenWhatsAppChat: () => void;
  onNotifyToast: (title: string, body: string) => void;
  onConnectedPhoneDetected?: (phone: string) => void;
}

export const WhatsAppQrSection: React.FC<WhatsAppQrSectionProps> = ({
  waSession,
  collaboratorName,
  onOpenWhatsAppChat,
  onNotifyToast,
  onConnectedPhoneDetected,
}) => {
  const { status, chats, backendAvailable, connecting, disconnecting, connectQr, disconnectQr, sendMessage } =
    waSession;

  const [fallbackQrUrl, setFallbackQrUrl] = useState<string | null>(null);
  const [testPhone, setTestPhone] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  useEffect(() => {
    let active = true;
    if (!status.qrDataUrl && status.qr) {
      QRCode.toDataURL(status.qr, {
        width: 300,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      })
        .then((url) => {
          if (active) setFallbackQrUrl(url);
        })
        .catch(() => {
          if (active) setFallbackQrUrl(null);
        });
    } else {
      setFallbackQrUrl(null);
    }
    return () => {
      active = false;
    };
  }, [status.qr, status.qrDataUrl]);

  useEffect(() => {
    if (status.status === 'connected' && status.connectedUser?.phone) {
      onConnectedPhoneDetected?.(status.connectedUser.phone);
      setConfirmDisconnect(false);
    }
  }, [status.status, status.connectedUser?.phone, onConnectedPhoneDetected]);

  const effectiveQrImage = status.qrDataUrl || fallbackQrUrl;
  const isConnected = status.status === 'connected';
  const isWaitingQr = status.status === 'qr' && Boolean(effectiveQrImage);
  const isConnecting = status.status === 'connecting' || connecting;

  const handleGenerateQr = async (forceNew = false) => {
    try {
      await connectQr(forceNew);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Não foi possível gerar o QR Code.';
      onNotifyToast('Erro ao conectar WhatsApp', msg);
    }
  };

  const handleDisconnect = async () => {
    try {
      await disconnectQr(true);
      setConfirmDisconnect(false);
      onNotifyToast(
        'WhatsApp desconectado',
        'O pareamento foi encerrado e as mensagens do WhatsApp foram removidas.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao desconectar.';
      onNotifyToast('Erro', msg);
    }
  };

  const handleSendQuickTest = async () => {
    const digits = testPhone.replace(/\D/g, '');
    if (digits.length < 10) {
      onNotifyToast(
        'Número inválido',
        'Informe o DDD + número de WhatsApp para testar o envio.'
      );
      return;
    }
    setSendingTest(true);
    try {
      await sendMessage({
        to: digits,
        text: 'Olá! Teste de conexão do WhatsApp da Raffinha Lanches funcionando em tempo real.',
      });
      onNotifyToast(
        'Mensagem enviada pelo seu WhatsApp!',
        `Confira a conversa enviada para ${testPhone}.`
      );
      setTestPhone('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha no disparo de teste.';
      onNotifyToast('Falha no envio', msg);
    } finally {
      setSendingTest(false);
    }
  };

  if (backendAvailable === false) {
    return (
      <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs space-y-1.5">
        <div className="font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
          Servidor Node de QR Code indisponível neste endereço estático
        </div>
        <p className="text-amber-900 leading-relaxed">
          Para ler o QR Code e abrir seu WhatsApp diretamente no site, acesse pelo servidor da aplicação onde o backend Express está ativo.
        </p>
      </div>
    );
  }

  return (
    <div className="pt-4 border-t border-slate-100">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        {/* Coluna Esquerda: Instruções, Status e Ações */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center border shrink-0 ${
                  isConnected
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : isWaitingQr
                    ? 'bg-blue-50 text-[#23388F] border-blue-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                {isConnected ? (
                  <CheckCircle2 className="w-5 h-5" />
                ) : (
                  <Smartphone className="w-5 h-5" />
                )}
              </div>
              <div>
                <h4 className="text-sm font-extrabold text-slate-900">
                  {isConnected
                    ? 'WhatsApp Conectado e Sincronizado'
                    : isWaitingQr
                    ? 'Escaneie o QR Code com seu celular'
                    : isConnecting
                    ? 'Conectando ao servidor do WhatsApp...'
                    : 'Conectar WhatsApp via QR Code'}
                </h4>
                <p className="text-xs text-slate-600">
                  {isConnected
                    ? `Colaborador: ${collaboratorName || status.connectedUser?.name || 'Conta conectada'} · ${chats.length} conversa(s) sincronizada(s)`
                    : 'Leia o QR Code para abrir e responder seu WhatsApp direto na aba Chat.'}
                </p>
              </div>
            </div>
          </div>

          {status.lastError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 font-medium flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-[#E11D23] shrink-0 mt-0.5" />
              <span>{status.lastError}</span>
            </div>
          )}

          {isConnected ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={onOpenWhatsAppChat}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer shadow-xs whitespace-nowrap"
                >
                  <MessageSquare className="w-4 h-4" />
                  Abrir Meu WhatsApp no Chat
                </button>

                {confirmDisconnect ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={disconnecting}
                      onClick={() => void handleDisconnect()}
                      className="px-3.5 py-2.5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    >
                      {disconnecting ? 'Desconectando...' : 'Confirmar Saída'}
                    </button>
                    <button
                      type="button"
                      disabled={disconnecting}
                      onClick={() => setConfirmDisconnect(false)}
                      className="px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDisconnect(true)}
                    className="px-3.5 py-2.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#E11D23] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Desconectar Aparelho
                  </button>
                )}
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-end gap-2.5">
                <div className="flex-1">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Testar disparo direto pelo seu WhatsApp (DDD + número)
                  </label>
                  <input
                    type="tel"
                    maxLength={24}
                    value={testPhone}
                    onChange={(e) => setTestPhone(formatPhone(e.target.value))}
                    placeholder="Ex: (48) 99999-9999"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-mono-num"
                  />
                </div>
                <button
                  type="button"
                  disabled={sendingTest}
                  onClick={() => void handleSendQuickTest()}
                  className="px-4 py-2 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sendingTest ? 'Enviando...' : 'Enviar Mensagem Teste'}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <ol className="space-y-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-4">
                <li className="flex items-start gap-2.5">
                  <span className="font-mono-num font-bold text-[#23388F] shrink-0">01.</span>
                  <span>
                    Abra o <strong>WhatsApp</strong> no seu celular.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="font-mono-num font-bold text-[#23388F] shrink-0">02.</span>
                  <span>
                    Toque em <strong>Mais opções (⋮)</strong> no Android ou <strong>Configurações</strong> no iPhone e selecione <strong>Aparelhos conectados</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="font-mono-num font-bold text-[#23388F] shrink-0">03.</span>
                  <span>
                    Toque em <strong>Conectar um aparelho</strong> e aponte a câmera para o QR Code ao lado.
                  </span>
                </li>
              </ol>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={() => void handleGenerateQr(isWaitingQr)}
                  className="px-4 py-2.5 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 shadow-xs whitespace-nowrap"
                >
                  {isConnecting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : isWaitingQr ? (
                    <RefreshCw className="w-4 h-4" />
                  ) : (
                    <QrCode className="w-4 h-4" />
                  )}
                  {isConnecting
                    ? 'Gerando QR Code...'
                    : isWaitingQr
                    ? 'Atualizar QR Code'
                    : 'Gerar QR Code para Conectar'}
                </button>

                {chats.length > 0 && (
                  <button
                    type="button"
                    onClick={onOpenWhatsAppChat}
                    className="px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <MessageSquare className="w-4 h-4 text-emerald-600" />
                    Ver Conversas Salvas ({chats.length})
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Coluna Direita: Quadro do QR Code ou Perfil Conectado */}
        <div className="lg:col-span-5 flex justify-center">
          {isConnected ? (
            <div className="w-full max-w-[280px] rounded-2xl border border-emerald-200 bg-emerald-50/70 p-6 text-center space-y-3">
              {status.connectedUser?.profilePicUrl ? (
                <img
                  src={status.connectedUser.profilePicUrl}
                  alt={status.connectedUser.name}
                  referrerPolicy="no-referrer"
                  className="w-20 h-20 rounded-full object-cover mx-auto border-2 border-white shadow-sm"
                />
              ) : (
                <div className="w-20 h-20 rounded-full bg-emerald-600 text-white font-display font-bold text-2xl flex items-center justify-center mx-auto shadow-sm">
                  {(status.connectedUser?.name || 'WA').slice(0, 2).toUpperCase()}
                </div>
              )}
              <div>
                <p className="text-sm font-extrabold text-slate-900 truncate">
                  {collaboratorName || status.connectedUser?.name || 'WhatsApp Ativo'}
                </p>
                <p className="text-xs font-semibold text-emerald-800 mt-0.5 truncate">
                  {status.connectedUser?.name && collaboratorName && status.connectedUser.name !== collaboratorName
                    ? `Colaborador · ${status.connectedUser.name}`
                    : 'Colaborador conectado'}
                </p>
              </div>
              <p className="text-[11px] text-emerald-700 font-semibold">
                Sessão pareada · Pronto para enviar e receber mensagens no site
              </p>
            </div>
          ) : isWaitingQr && effectiveQrImage ? (
            <div className="p-4 rounded-2xl border border-slate-200 bg-white shadow-xs text-center space-y-2">
              <img
                src={effectiveQrImage}
                alt="QR Code para conectar WhatsApp"
                className="w-56 h-56 sm:w-64 sm:h-64 object-contain mx-auto rounded-lg"
              />
              <p className="text-[11px] font-semibold text-slate-500">
                Aponte a câmera do WhatsApp para conectar
              </p>
            </div>
          ) : (
            <div className="w-60 h-60 sm:w-64 sm:h-64 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center p-6 text-center gap-3">
              {isConnecting ? (
                <>
                  <Loader2 className="w-10 h-10 text-[#23388F] animate-spin" />
                  <p className="text-xs font-bold text-slate-700">
                    Gerando QR Code do WhatsApp...
                  </p>
                </>
              ) : (
                <>
                  <QrCode className="w-12 h-12 text-slate-400" />
                  <p className="text-xs font-semibold text-slate-500 leading-relaxed">
                    Clique em <strong>Gerar QR Code para Conectar</strong> para exibir o código de pareamento aqui.
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
