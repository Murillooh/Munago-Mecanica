import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { RefreshCw, Sparkles, X } from 'lucide-react';
import { useNewVersion } from '../hooks/useNewVersion';

/**
 * Notificação flutuante exibida quando uma nova versão do sistema é publicada.
 * Montada na raiz (RootApp), então aparece também na tela de login / bloqueio (mesmo deslogado)
 * e no celular/tablet.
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
          initial={{ opacity: 0, y: -28, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -20, scale: 0.96 }}
          transition={{ type: 'spring', stiffness: 360, damping: 28 }}
          className="fixed top-[max(0.75rem,env(safe-area-inset-top))] left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-full sm:max-w-md z-[120] pointer-events-auto"
        >
          <div className="relative overflow-hidden rounded-2xl bg-[#10141f]/95 backdrop-blur-2xl border border-blue-400/35 shadow-[0_18px_48px_rgba(0,0,0,0.55),0_0_28px_rgba(37,99,235,0.3)] p-3.5 sm:p-4">
            {/* Brilho sutil superior estilo vidro */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-blue-300/60 to-transparent" />
            <div aria-hidden="true" className="pointer-events-none absolute -top-10 -left-10 w-28 h-28 rounded-full bg-blue-500/20 blur-2xl" />

            <div className="relative flex items-start gap-3">
              {/* Ícone com aura azul */}
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-blue-700 text-white flex items-center justify-center shrink-0 shadow-[0_6px_18px_rgba(37,99,235,0.45)] ring-1 ring-white/20">
                <Sparkles size={19} aria-hidden="true" />
              </div>

              {/* Texto + botão */}
              <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-white leading-tight">
                      Nova atualização disponível
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-300 leading-snug">
                      Uma versão mais recente da LocAgora Mecânica já está pronta.
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Fechar aviso de atualização"
                    onClick={() => setDismissed(true)}
                    className="p-1 -mr-1 -mt-0.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                  >
                    <X size={15} />
                  </button>
                </div>

                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleUpdate}
                    disabled={updating}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-[0_4px_14px_rgba(37,99,235,0.45)] transition-all active:scale-95 disabled:opacity-70 cursor-pointer"
                  >
                    <RefreshCw size={13} className={updating ? 'animate-spin' : ''} aria-hidden="true" />
                    <span>{updating ? 'Atualizando...' : 'Atualizar agora'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissed(true)}
                    className="px-2.5 py-2 rounded-xl text-xs font-semibold text-zinc-300 hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
                  >
                    Depois
                  </button>
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
