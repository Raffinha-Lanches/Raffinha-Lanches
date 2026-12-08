import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  WaChatMessage,
  WaChatSummary,
  WaSessionStatusPayload,
} from '../types';

const INITIAL_WA_STATUS: WaSessionStatusPayload = {
  status: 'disconnected',
  qr: null,
  qrDataUrl: null,
  qrGeneratedAt: null,
  connectedUser: null,
  lastError: null,
  chatsCount: 0,
};

export interface WhatsAppSessionController {
  status: WaSessionStatusPayload;
  chats: WaChatSummary[];
  backendAvailable: boolean | null;
  connecting: boolean;
  disconnecting: boolean;
  totalUnread: number;
  connectQr: (forceNewQr?: boolean) => Promise<WaSessionStatusPayload | null>;
  disconnectQr: (clearStore?: boolean) => Promise<WaSessionStatusPayload | null>;
  refreshStatusAndChats: () => Promise<void>;
  fetchMessages: (jid: string) => Promise<WaChatMessage[]>;
  markChatRead: (jid: string) => Promise<void>;
  sendMessage: (params: {
    jid?: string;
    to?: string;
    text: string;
  }) => Promise<WaChatMessage>;
  sendMedia: (params: {
    jid?: string;
    to?: string;
    mediaType: 'image' | 'audio';
    dataBase64: string;
    mimeType?: string;
    caption?: string;
    fileName?: string;
    isVoiceNote?: boolean;
    durationSec?: number;
  }) => Promise<WaChatMessage>;
  fetchMessageMedia: (jid: string, id: string) => Promise<WaChatMessage>;
  subscribeIncomingMessage: (cb: (msg: WaChatMessage) => void) => () => void;
}

export function useWhatsAppSession(
  enabled: boolean,
  onNewIncomingMessage?: (msg: WaChatMessage) => void
): WhatsAppSessionController {
  const [status, setStatus] = useState<WaSessionStatusPayload>(INITIAL_WA_STATUS);
  const [chats, setChats] = useState<WaChatSummary[]>([]);
  const [backendAvailable, setBackendAvailable] = useState<boolean | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const msgSubscribersRef = useRef(new Set<(msg: WaChatMessage) => void>());
  const onNewIncomingRef = useRef(onNewIncomingMessage);
  onNewIncomingRef.current = onNewIncomingMessage;

  const refreshStatusAndChats = useCallback(async () => {
    try {
      const [statusRes, chatsRes] = await Promise.all([
        fetch('/api/whatsapp/qr/status'),
        fetch('/api/whatsapp/qr/chats'),
      ]);
      const statusText = await statusRes.text();
      const chatsText = await chatsRes.text();
      const parsedStatus = JSON.parse(statusText) as WaSessionStatusPayload;
      const parsedChats = JSON.parse(chatsText) as { chats?: WaChatSummary[] };
      setStatus(parsedStatus);
      setChats(
        parsedStatus.status === 'disconnected' && parsedStatus.chatsCount === 0
          ? []
          : Array.isArray(parsedChats.chats)
          ? parsedChats.chats
          : []
      );
      setBackendAvailable(true);
    } catch {
      setBackendAvailable(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setStatus(INITIAL_WA_STATUS);
      setChats([]);
      setBackendAvailable(null);
      return;
    }

    void refreshStatusAndChats();

    let closed = false;
    const es = new EventSource('/api/whatsapp/qr/events');

    es.addEventListener('status', (ev) => {
      if (closed) return;
      try {
        const data = JSON.parse((ev as MessageEvent<string>).data) as WaSessionStatusPayload;
        setStatus(data);
        if (data.status === 'disconnected' && data.chatsCount === 0) {
          setChats([]);
        }
        setBackendAvailable(true);
      } catch {
        // Ignore parse issues
      }
    });

    es.addEventListener('chats', (ev) => {
      if (closed) return;
      try {
        const data = JSON.parse((ev as MessageEvent<string>).data) as WaChatSummary[];
        if (Array.isArray(data)) {
          setChats(data);
        }
      } catch {
        // Ignore
      }
    });

    es.addEventListener('message', (ev) => {
      if (closed) return;
      try {
        const msg = JSON.parse((ev as MessageEvent<string>).data) as WaChatMessage;
        for (const cb of msgSubscribersRef.current) {
          cb(msg);
        }
        if (!msg.fromMe) {
          onNewIncomingRef.current?.(msg);
        }
      } catch {
        // Ignore
      }
    });

    return () => {
      closed = true;
      es.close();
    };
  }, [enabled, refreshStatusAndChats]);

  const connectQr = useCallback(async (forceNewQr = false) => {
    setConnecting(true);
    try {
      const res = await fetch('/api/whatsapp/qr/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceNewQr }),
      });
      const raw = await res.text();
      const parsed = JSON.parse(raw) as WaSessionStatusPayload & { error?: string };
      if (!res.ok) {
        throw new Error(parsed.error || 'Falha ao gerar QR Code do WhatsApp.');
      }
      setStatus(parsed);
      setBackendAvailable(true);
      return parsed;
    } catch (err) {
      if (err instanceof SyntaxError) {
        setBackendAvailable(false);
      }
      throw err;
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnectQr = useCallback(async (clearStore = true) => {
    setDisconnecting(true);
    try {
      const res = await fetch('/api/whatsapp/qr/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearStore }),
      });
      const raw = await res.text();
      const parsed = JSON.parse(raw) as WaSessionStatusPayload & { error?: string };
      if (!res.ok) {
        throw new Error(parsed.error || 'Falha ao desconectar WhatsApp.');
      }
      setStatus(parsed);
      if (clearStore || parsed.status === 'disconnected') setChats([]);
      return parsed;
    } finally {
      setDisconnecting(false);
    }
  }, []);

  const fetchMessages = useCallback(async (jid: string): Promise<WaChatMessage[]> => {
    const res = await fetch(`/api/whatsapp/qr/messages?jid=${encodeURIComponent(jid)}`);
    const raw = await res.text();
    const parsed = JSON.parse(raw) as { messages?: WaChatMessage[]; error?: string };
    if (!res.ok) {
      throw new Error(parsed.error || 'Erro ao carregar mensagens do WhatsApp.');
    }
    return Array.isArray(parsed.messages) ? parsed.messages : [];
  }, []);

  const markChatRead = useCallback(async (jid: string) => {
    setChats((prev) =>
      prev.map((c) => (c.jid === jid && c.unreadCount > 0 ? { ...c, unreadCount: 0 } : c))
    );
    try {
      await fetch('/api/whatsapp/qr/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jid }),
      });
    } catch {
      // Non-blocking
    }
  }, []);

  const sendMessage = useCallback(
    async (params: { jid?: string; to?: string; text: string }): Promise<WaChatMessage> => {
      const res = await fetch('/api/whatsapp/qr/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const raw = await res.text();
      const parsed = JSON.parse(raw) as {
        ok?: boolean;
        message?: WaChatMessage;
        error?: string;
      };
      if (!res.ok || !parsed.message) {
        throw new Error(parsed.error || 'Falha ao enviar mensagem pelo WhatsApp.');
      }
      return parsed.message;
    },
    []
  );

  const sendMedia = useCallback(
    async (params: {
      jid?: string;
      to?: string;
      mediaType: 'image' | 'audio';
      dataBase64: string;
      mimeType?: string;
      caption?: string;
      fileName?: string;
      isVoiceNote?: boolean;
      durationSec?: number;
    }): Promise<WaChatMessage> => {
      const res = await fetch('/api/whatsapp/qr/send-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const raw = await res.text();
      const parsed = JSON.parse(raw) as {
        ok?: boolean;
        message?: WaChatMessage;
        error?: string;
      };
      if (!res.ok || !parsed.message) {
        throw new Error(parsed.error || 'Falha ao enviar mídia pelo WhatsApp.');
      }
      return parsed.message;
    },
    []
  );

  const fetchMessageMedia = useCallback(
    async (jid: string, id: string): Promise<WaChatMessage> => {
      const res = await fetch('/api/whatsapp/qr/media-fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jid, id }),
      });
      const raw = await res.text();
      const parsed = JSON.parse(raw) as {
        ok?: boolean;
        message?: WaChatMessage;
        error?: string;
      };
      if (!res.ok || !parsed.message) {
        throw new Error(parsed.error || 'Mídia indisponível no WhatsApp.');
      }
      return parsed.message;
    },
    []
  );

  const subscribeIncomingMessage = useCallback(
    (cb: (msg: WaChatMessage) => void) => {
      msgSubscribersRef.current.add(cb);
      return () => {
        msgSubscribersRef.current.delete(cb);
      };
    },
    []
  );

  const totalUnread = useMemo(
    () => chats.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [chats]
  );

  return {
    status,
    chats,
    backendAvailable,
    connecting,
    disconnecting,
    totalUnread,
    connectQr,
    disconnectQr,
    refreshStatusAndChats,
    fetchMessages,
    markChatRead,
    sendMessage,
    sendMedia,
    fetchMessageMedia,
    subscribeIncomingMessage,
  };
}
