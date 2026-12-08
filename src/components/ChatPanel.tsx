import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, Trash2 } from 'lucide-react';
import { ChatChannel, ChatMessage, UserRole } from '../types';
import { sendChatMessage } from '../services/firestoreService';
import {
  formatChatMessageDateTime,
  getMessageTimestampMs,
} from '../utils/chatReadState';

interface ChatPanelProps {
  title: string;
  subtitle: string;
  channel: ChatChannel;
  threadUserId: string;
  threadUserName: string;
  currentUserId: string;
  currentUserName: string;
  currentUserRole: UserRole;
  messages: ChatMessage[];
  emptyText?: string;
  onDeleteConversation?: () => Promise<void>;
  onMarkThreadRead?: (
    channel: ChatChannel,
    threadUserId: string,
    upToMs: number
  ) => void;
}

export const ChatPanel: React.FC<ChatPanelProps> = ({
  title,
  subtitle,
  channel,
  threadUserId,
  threadUserName,
  currentUserId,
  currentUserName,
  currentUserRole,
  messages,
  emptyText = 'Nenhuma mensagem nesta conversa ainda. Envie uma mensagem para iniciar.',
  onDeleteConversation,
  onMarkThreadRead,
}) => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const threadMessages = messages
    .filter((m) => m.channel === channel && m.threadUserId === threadUserId)
    .sort((a, b) => {
      const ta = getMessageTimestampMs(a.createdAt);
      const tb = getMessageTimestampMs(b.createdAt);
      return ta - tb;
    });

  const latestThreadMsgMs = threadMessages.reduce(
    (max, m) => Math.max(max, getMessageTimestampMs(m.createdAt)),
    0
  );

  useEffect(() => {
    setConfirmingDelete(false);
  }, [channel, threadUserId]);

  useEffect(() => {
    if (!threadUserId || !onMarkThreadRead) return;
    onMarkThreadRead(channel, threadUserId, Math.max(Date.now(), latestThreadMsgMs));
  }, [channel, threadUserId, latestThreadMsgMs, threadMessages.length, onMarkThreadRead]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [threadMessages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      await sendChatMessage({
        channel,
        threadUserId,
        threadUserName,
        senderId: currentUserId,
        senderName: currentUserName,
        senderRole: currentUserRole,
        text: text.trim(),
      });
      setText('');
    } finally {
      setSending(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!onDeleteConversation || deleting) return;
    setDeleting(true);
    try {
      await onDeleteConversation();
      setConfirmingDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  const roleLabel = (role: UserRole) => {
    if (role === 'admin') return 'Administrador';
    if (role === 'motoboy') return 'Motoboy';
    return 'Cliente';
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl flex flex-col h-[520px] sm:h-[580px] overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-slate-900 truncate">{title}</h3>
          <p className="text-xs text-slate-500 truncate">{subtitle}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onDeleteConversation && (
            confirmingDelete ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleConfirmDelete}
                  className="px-2.5 py-1.5 rounded-lg bg-[#E11D23] hover:bg-[#c5161c] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {deleting ? 'Excluindo...' : 'Confirmar Exclusão'}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmingDelete(false)}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                className="px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-[#E11D23] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Deletar Conversa
              </button>
            )
          )}
          <MessageSquare className="w-5 h-5 text-[#23388F] shrink-0" />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 bg-slate-50/50">
        {threadMessages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center px-6">
            <p className="text-sm text-slate-500 max-w-xs">{emptyText}</p>
          </div>
        ) : (
          threadMessages.map((msg) => {
            const isMine = msg.senderId === currentUserId;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mb-1 px-1">
                  <span className="font-semibold text-slate-700">{msg.senderName}</span>
                  <span>·</span>
                  <span>{roleLabel(msg.senderRole)}</span>
                </div>
                <div
                  className={`max-w-[85%] sm:max-w-[75%] px-4 py-2.5 rounded-2xl text-sm leading-relaxed ${
                    isMine
                      ? 'bg-[#23388F] text-white rounded-br-sm'
                      : msg.senderRole === 'motoboy'
                      ? 'bg-amber-50 border border-amber-200 text-slate-900 rounded-bl-sm'
                      : 'bg-white border border-slate-200 text-slate-900 rounded-bl-sm'
                  }`}
                >
                  {msg.text}
                </div>
                <span className="text-[11px] text-slate-400 mt-1 px-1 font-mono-num">
                  {formatChatMessageDateTime(msg.createdAt)}
                </span>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <form
        onSubmit={handleSend}
        className="p-3 sm:p-4 border-t border-slate-200 bg-white flex items-center gap-2.5"
      >
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Digite sua mensagem..."
          maxLength={800}
          className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
        />
        <button
          type="submit"
          disabled={!text.trim() || sending}
          className="px-4 py-2.5 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white text-sm font-semibold transition-colors inline-flex items-center gap-2 disabled:opacity-50 shrink-0 cursor-pointer"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">Enviar</span>
        </button>
      </form>
    </div>
  );
};
