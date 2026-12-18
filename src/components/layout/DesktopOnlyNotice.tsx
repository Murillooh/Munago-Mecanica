import React from 'react';
import { Monitor, ArrowLeft, Building2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';

const SCREEN_NAMES: Record<string, string> = {
  settings: 'Configurações do sistema',
  users: 'Equipe e acessos',
  admin: 'Painel geral',
};

interface DesktopOnlyNoticeProps {
  tab: string;
  onGoBack: () => void;
}

/**
 * Exibido no celular e tablet caso o usuário tente abrir uma tela administrativa pesada
 * (Configurações, Equipe ou Painel geral), mantendo a versão mobile focada na operação.
 */
export const DesktopOnlyNotice: React.FC<DesktopOnlyNoticeProps> = ({ tab, onGoBack }) => {
  const { noBase, isSuperAdmin, workspaces, switchWorkspace } = useApp();
  const screenName = SCREEN_NAMES[tab] || 'Esta área';

  return (
    <div className="min-h-[65dvh] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900/90 border border-zinc-200/80 dark:border-zinc-800 p-6 text-center shadow-sm space-y-4">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-blue-600/12 text-blue-600 dark:text-blue-400 flex items-center justify-center">
          <Monitor size={24} aria-hidden="true" />
        </div>

        <div className="space-y-1.5">
          <h2 className="text-base font-bold text-zinc-900 dark:text-white">
            {screenName} disponível no computador
          </h2>
          <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            No celular e tablet o sistema fica focado na operação do dia a dia (monitoramento, estoque, OS de motos, ordens de serviço, serviços e movimentações).
          </p>
        </div>

        {noBase && isSuperAdmin && workspaces.length > 0 ? (
          <div className="pt-2 space-y-2 text-left">
            <p className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 px-1">
              Selecione uma Base para operar pelo celular:
            </p>
            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {workspaces.map((ws) => (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => switchWorkspace(ws.id)}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/80 hover:bg-blue-600/10 border border-zinc-200/70 dark:border-zinc-700/70 text-left text-sm font-semibold text-zinc-900 dark:text-white transition-colors"
                >
                  <Building2 size={16} className="text-blue-500 shrink-0" aria-hidden="true" />
                  <span className="truncate">{ws.name}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={onGoBack}
            className="w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition active:scale-98"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Voltar para a operação</span>
          </button>
        )}
      </div>
    </div>
  );
};
