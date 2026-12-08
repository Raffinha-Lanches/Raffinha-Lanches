import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-amber-500 text-slate-950 px-4 py-2 text-xs font-extrabold flex items-center justify-center gap-2 shadow-sm"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>
        Você está sem internet — exibindo dados salvos no aparelho. Reconecte para atualizar pedidos.
      </span>
    </div>
  );
};
