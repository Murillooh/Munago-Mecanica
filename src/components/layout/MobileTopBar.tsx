import React from 'react';
import { Bell, Download, Moon, Sun, Building2, ChevronDown } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { toast } from 'sonner';

const TAB_TITLES: Record<string, string> = {
  dashboard: 'Monitoramento',
  inventory: 'Estoque',
  checkin: 'OS de motos',
  os: 'Ordens de serviço',
  services: 'Serviços',
  transactions: 'Movimentações',
  ai: 'Assistente IA',
  alerts: 'Alertas',
  settings: 'Configurações',
  users: 'Equipe e acessos',
  admin: 'Painel geral',
};

interface MobileTopBarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  canInstall: boolean;
  onInstall: () => Promise<'accepted' | 'dismissed' | 'ios' | 'unavailable'>;
}

/**
 * Barra superior estilo app nativo exibida apenas em celular e tablet (< 1024px).
 * Mantém acesso rápido à Base atual, alertas, tema claro/escuro e instalação do PWA.
 */
export const MobileTopBar: React.FC<MobileTopBarProps> = ({
  activeTab,
  setActiveTab,
  canInstall,
  onInstall,
}) => {
  const {
    settings,
    notifications,
    darkMode,
    toggleDarkMode,
    isSuperAdmin,
    workspaces,
    profile,
    switchWorkspace,
  } = useApp();

  const unreadCount = (notifications || []).filter(n => !n.read).length;
  const storeName = settings?.storeName || 'LocAgora Mecânica';
  const activeWorkspaceId = profile?.workspace?.id ?? profile?.workspaceId ?? '';
  const pageTitle = TAB_TITLES[activeTab] || 'LocAgora';

  const handleInstallClick = async () => {
    const result = await onInstall();
    if (result === 'ios') {
      toast.info('No iPhone/iPad: toque em Compartilhar (↑) e escolha "Adicionar à Tela de Início".', { duration: 6000 });
    } else if (result === 'accepted') {
      toast.success('App instalado na tela inicial!');
    }
  };

  return (
    <header className="lg:hidden sticky top-0 z-40 pt-safe bg-white/85 dark:bg-zinc-950/85 backdrop-blur-xl border-b border-zinc-200/70 dark:border-zinc-800/80">
      <div className="h-14 px-3 sm:px-5 flex items-center justify-between gap-2">
        {/* Esquerda: ícone + título da tela + nome da base (ou seletor de base para superadmin) */}
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/brand/locagora-icon.png"
            alt=""
            width={30}
            height={30}
            className="w-7.5 h-7.5 rounded-lg shrink-0 ring-1 ring-black/10 dark:ring-white/10"
          />
          <div className="min-w-0 leading-tight">
            <h1 className="text-sm font-bold text-zinc-900 dark:text-white truncate">
              {pageTitle}
            </h1>
            {isSuperAdmin && workspaces.length > 0 ? (
              <div className="relative inline-flex items-center gap-1 max-w-full">
                <Building2 size={10} className="text-blue-500 shrink-0" aria-hidden="true" />
                <select
                  aria-label="Selecionar Base"
                  value={activeWorkspaceId}
                  onChange={async (e) => {
                    const id = e.target.value;
                    if (!id) return;
                    await switchWorkspace(id);
                  }}
                  className="appearance-none bg-transparent pr-4 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 outline-none truncate max-w-[160px] cursor-pointer"
                >
                  {!activeWorkspaceId && <option value="">Escolher base…</option>}
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id} className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white">
                      {ws.name}
                    </option>
                  ))}
                </select>
                <ChevronDown size={11} className="text-zinc-400 -ml-3.5 pointer-events-none shrink-0" aria-hidden="true" />
              </div>
            ) : (
              <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 truncate">
                {storeName}
              </p>
            )}
          </div>
        </div>

        {/* Direita: instalar PWA + alertas + alternar tema */}
        <div className="flex items-center gap-1.5 shrink-0">
          {canInstall && (
            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold shadow-xs active:scale-95 transition"
              title="Instalar como aplicativo"
            >
              <Download size={13} aria-hidden="true" />
              <span>App</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveTab('alerts')}
            aria-label="Alertas"
            className={`relative w-9 h-9 rounded-xl flex items-center justify-center transition-colors active:scale-95 ${
              activeTab === 'alerts'
                ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
                : 'bg-zinc-100/90 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300'
            }`}
          >
            <Bell size={17} aria-hidden="true" />
            {unreadCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[1.05rem] h-[1.05rem] px-1 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center border-2 border-white dark:border-zinc-950">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={toggleDarkMode}
            aria-label={darkMode ? 'Ativar modo claro' : 'Ativar modo escuro'}
            className="w-9 h-9 rounded-xl bg-zinc-100/90 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 flex items-center justify-center transition-colors active:scale-95"
          >
            {darkMode ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </header>
  );
};
