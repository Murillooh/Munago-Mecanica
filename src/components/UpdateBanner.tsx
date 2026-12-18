import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { RefreshCw, X } from 'lucide-react';
import { useNewVersion } from '../hooks/useNewVersion';

/**
 * Notificação compacta estilo Dynamic Island / Liquid Glass (uma linha, ~52px)
 * exibida no topo quando há um deploy novo — não cobre o personagem nem o conteúdo.
 */
export const UpdateBanner: React.FC = () => {
  const hasUpdate = useNewVersion();
  const [dismissed, setDismissed] = useState(false);
  const [updating, setUpdating] = useState(false);

  const visible = hasUpdate && !dismissed;

  const handleUpdate = async () => {
    setUpdating(true);
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
    } catch { /* ignora erro de cache */ }
    window.location.reload();
  };

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: -24, scale: 0.92 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -18, scale: 0.92 }}
          transition={{ type: 'spring', stiffness: 420, damping: 30 }}
          className="fixed top-[calc(env(safe-area-inset-top)+0.5rem)] left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-auto sm:min-w-[340px] sm:max-w-md z-[120] pointer-events-auto flex justify-center"
        >
          <div
            className="w-full flex items-center gap-2.5 pl-2 pr-2 py-1.5 rounded-full border border-white/18 shadow-[0_14px_34px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.18)]"
            style={{
              background: 'rgba(13, 17, 29, 0.84)',
              backdropFilter: 'saturate(190%) blur(24px)',
              WebkitBackdropFilter: 'saturate(190%) blur(24px)',
            }}
          >
            {/* Ícone do app com ponto luminoso */}
            <div className="relative shrink-0">
              <img
                src="/brand/locagora-icon.png"
                alt=""
                width={30}
                height={30}
                className="w-7.5 h-7.5 rounded-full ring-1 ring-white/20"
              />
              <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-sky-400 ring-2 ring-[#0d111d] animate-pulse" />
            </div>

            {/* Texto enxuto */}
            <div className="flex-1 min-w-0 leading-tight">
              <p className="text-xs font-bold text-white truncate">Nova versão pronta</p>
              <p className="text-[10.5px] text-blue-200/80 truncate">Toque para atualizar</p>
            </div>

            {/* Botão pill branco de alto contraste */}
            <button
              type="button"
              onClick={handleUpdate}
              disabled={updating}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white hover:bg-blue-50 text-zinc-950 text-[11px] font-bold shadow-xs transition-transform active:scale-95 disabled:opacity-70 cursor-pointer shrink-0"
            >
              <RefreshCw size={12} className={updating ? 'animate-spin' : ''} aria-hidden="true" />
              <span>{updating ? 'Indo...' : 'Atualizar'}</span>
            </button>

            {/* Fechar discreto */}
            <button
              type="button"
              aria-label="Fechar aviso"
              onClick={() => setDismissed(true)}
              className="w-6 h-6 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            >
              <X size={13} />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
