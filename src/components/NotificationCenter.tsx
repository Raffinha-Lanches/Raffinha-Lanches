import React, { useState } from 'react';
import { Bell, Check, X } from 'lucide-react';
import { AppNotification } from '../types';
import { markNotificationRead } from '../services/firestoreService';

interface NotificationCenterProps {
  notifications: AppNotification[];
  currentUserId: string;
  onSelectNotification?: (notification: AppNotification) => void;
}

export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  notifications,
  currentUserId,
  onSelectNotification,
}) => {
  const [open, setOpen] = useState(false);

  const unread = notifications.filter(
    (n) => !(n.readBy || []).includes(currentUserId)
  );

  const handleMarkAllRead = async () => {
    await Promise.all(
      unread.slice(0, 10).map((n) => markNotificationRead(n, currentUserId))
    );
  };

  const handleNotificationClick = (n: AppNotification) => {
    void markNotificationRead(n, currentUserId);
    setOpen(false);
    onSelectNotification?.(n);
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Notificações em tempo real"
        className="relative p-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition-colors cursor-pointer"
      >
        <Bell className="w-5 h-5" />
        {unread.length > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-[#E11D23] text-white text-[11px] font-bold font-mono-num flex items-center justify-center">
            {unread.length > 9 ? '9+' : unread.length}
          </span>
        )}
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
          />
          <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <span className="text-sm font-bold text-slate-900">
                Notificações ({unread.length} novas)
              </span>
              <div className="flex items-center gap-2">
                {unread.length > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="text-xs font-semibold text-[#23388F] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Marcar lidas
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
              {notifications.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500">
                  Nenhuma notificação recente.
                </div>
              ) : (
                notifications.slice(0, 15).map((n) => {
                  const isUnread = !(n.readBy || []).includes(currentUserId);
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => handleNotificationClick(n)}
                      className={`w-full text-left px-4 py-3 transition-colors hover:bg-slate-50 cursor-pointer ${
                        isUnread ? 'bg-blue-50/40' : 'bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">
                          {n.title}
                        </span>
                        {isUnread && (
                          <span className="text-[11px] font-semibold text-[#E11D23] shrink-0">
                            Nova
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                        {n.body}
                      </p>
                      <p className="text-[10px] font-semibold text-[#23388F] mt-1">
                        Clique para abrir
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
