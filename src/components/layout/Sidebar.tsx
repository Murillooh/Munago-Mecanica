import React from 'react';
import {
  BarChart3,
  Boxes,
  ClipboardList,
  ClipboardCheck,
  Hammer,
  ArrowLeftRight,
  BellDot,
  UsersRound,
  SlidersHorizontal,
  LogOut,
  ChevronLeft,
  BrainCircuit,
  Maximize2,
  ShieldHalf,
  RefreshCw,
  type LucideIcon,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useApp } from '../../context/AppContext';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { toast } from 'sonner';
import { useNewVersion } from '../../hooks/useNewVersion';

interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Contador ao lado do item; `tone` define a cor (alerta = vermelho). */
  count?: number;
  tone?: 'alert' | 'neutral';
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

export const Sidebar = ({ activeTab, setActiveTab, setInventoryLowStockFilter, isCollapsed, setIsCollapsed }: {
  activeTab: string,
  setActiveTab: (t: string) => void,
  setInventoryLowStockFilter: (v: boolean) => void,
  isCollapsed: boolean,
  setIsCollapsed: (v: boolean) => void,
}) => {
  const {
    profile,
    isAdmin,
    isViewer,
    handleLogout,
    canViewReports,
    canViewInventory,
    canViewOS,
    canManageUsers,
    canPerformTransactions,
    notifications,
    products,
    serviceOrders,
    settings,
    isMonitorMode,
    setIsMonitorMode,
    isSuperAdmin,
    workspaces,
    switchWorkspace,
    canCheckin,
    canManageOS,
    canManageInventory,
    canApproveOS,
    noBase
  } = useApp();

  if (isMonitorMode) {
    return null;
  }

  const unreadCount = (notifications || []).filter(n => !n.read).length;
  const lowStockCount = (products || []).filter(p => (p.quantity || 0) < (p.minQuantity || 0)).length;
  const openOSCount = (serviceOrders || []).filter(os => os.status === 'draft' || os.status === 'in_progress').length;

  // Gradientes iOS por item
  const groups: NavGroup[] = [
    {
      label: 'Operação',
      items: [
        ...(canViewReports ? [{ id: 'dashboard', label: 'Monitoramento', icon: BarChart3 }] : []),
        ...(canViewInventory ? [{ id: 'inventory', label: 'Estoque', icon: Boxes, count: lowStockCount, tone: 'alert' as const }] : []),
        ...(canCheckin || canManageOS || canApproveOS || canManageInventory || canViewReports ? [{ id: 'checkin', label: 'OS de motos', icon: ClipboardCheck }] : []),
        ...(canViewOS ? [{ id: 'os', label: 'Ordens de serviço', icon: ClipboardList, count: openOSCount, tone: 'neutral' as const }] : []),
        ...(canViewOS ? [{ id: 'services', label: 'Serviços', icon: Hammer }] : []),
        ...(canPerformTransactions || canViewReports ? [{ id: 'transactions', label: 'Movimentações', icon: ArrowLeftRight }] : []),
      ],
    },
    {
      label: 'Inteligência',
      items: !isViewer ? [{ id: 'ai', label: 'Assistente IA', icon: BrainCircuit }] : [],
    },
    {
      label: 'Gestão',
      items: [
        { id: 'alerts', label: 'Alertas', icon: BellDot, count: unreadCount, tone: 'alert' as const },
        ...(canManageUsers ? [{ id: 'users', label: 'Equipe e acessos', icon: UsersRound }] : []),
        ...(isSuperAdmin ? [{ id: 'admin', label: 'Painel geral', icon: ShieldHalf }] : []),
        ...(isAdmin ? [{ id: 'settings', label: 'Configurações', icon: SlidersHorizontal }] : []),
      ],
    },
  ]
    // Admin geral sem Base aberta: só o Painel geral (o resto depende de uma Base).
    .map(g => (noBase ? { ...g, items: g.items.filter(i => i.id === 'admin') } : g))
    .filter(g => g.items.length > 0);

  const storeName = (!settings?.storeName || settings.storeName.toLowerCase().includes('loc')) ? 'LocAgora Mecânica' : settings.storeName;
  const roleLabel = isAdmin ? 'Administrador' : profile?.role === 'editor' ? 'Operador' : profile?.role === 'viewer' ? 'Visualizador' : 'Colaborador';
  // Iniciais do primeiro e do último nome ("Murillo Silva" → "MS"); nome único → só a primeira letra.
  const nameParts = (profile?.name || 'Usuário').trim().split(/\s+/);
  const initials = (nameParts[0][0] + (nameParts.length > 1 ? nameParts[nameParts.length - 1][0] : '')).toUpperCase();
  const activeWorkspaceId = profile?.workspace?.id ?? profile?.workspaceId ?? '';

  const go = (id: string) => {
    if (id === 'inventory') setInventoryLowStockFilter(false);
    setActiveTab(id);
  };

  // Aviso de versão nova (deploy): toast uma vez + botão abaixo de Configurações
  const newVersion = useNewVersion();
  React.useEffect(() => {
    if (newVersion) toast.info('Nova versão do sistema disponível', { duration: Infinity, action: { label: 'Atualizar', onClick: () => window.location.reload() } });
  }, [newVersion]);

  const enterMonitor = () => {
    setIsMonitorMode(true);
    toast.info('Modo Monitor ativado: a tela selecionada agora ocupa 100% do display.');
  };

  const logoutIcon = 'flex items-center justify-center rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600/50 dark:hover:bg-red-950/40 cursor-pointer';

  // Foto (Google) ou iniciais, com contorno e o ponto verde de online.
  const avatar = (size: string) => (
    <span className="relative inline-flex shrink-0">
      {profile?.photoURL ? (
        <img src={profile.photoURL} alt="" className={`${size} rounded-full object-cover ring-2 ring-zinc-900/10 dark:ring-white/15`} referrerPolicy="no-referrer" />
      ) : (
        <span className={`${size} flex items-center justify-center rounded-full bg-blue-500 text-xs font-bold text-white ring-2 ring-zinc-900/10 dark:ring-white/15`} aria-hidden="true">{initials}</span>
      )}
      <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-zinc-950" aria-label="Online" />
    </span>
  );

  const iconButton = 'flex items-center justify-center rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer';

  return (
    <aside
      aria-label="Navegação"
      className={`hidden lg:flex flex-col fixed inset-y-0 left-0 z-40 ${isCollapsed ? 'w-[4.25rem]' : 'w-64'} border-r border-zinc-200 bg-white text-zinc-600 transition-[width] duration-200 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400`}
    >
      {/* Marca + recolher */}
      <div className={`flex h-16 shrink-0 items-center ${isCollapsed ? 'justify-center px-2' : 'pl-4 pr-2'}`}>
        <div className="flex min-w-0 items-center gap-2.5">
          <img src="/brand/locagora-icon.png" alt="" width={32} height={32} className="h-8 w-8 shrink-0 rounded-xl shadow-sm" />
          {!isCollapsed && (
            <div className="min-w-0 leading-tight">
              <p className="truncate text-sm font-semibold text-zinc-900 dark:text-white">{storeName}</p>
              <p className="truncate text-[11px] text-zinc-500">Gestão da Base</p>
            </div>
          )}
        </div>
      </div>
      {/* Recolher/expandir: botão redondo em cima da borda do menu */}
      <button
        type="button"
        onClick={() => setIsCollapsed(!isCollapsed)}
        aria-label={isCollapsed ? 'Expandir menu' : 'Recolher menu'}
        aria-expanded={!isCollapsed}
        title={isCollapsed ? 'Expandir menu' : 'Recolher menu'}
        className="absolute -right-3.5 top-16 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-500 shadow-sm transition-colors hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <ChevronLeft size={15} aria-hidden="true" className={`transition-transform duration-200 ${isCollapsed ? 'rotate-180' : ''}`} />
      </button>

      {/* Admin geral (todas) ou quem atende mais de uma Base (ex.: CS): escolhe em qual está */}
      {(isSuperAdmin || workspaces.length > 1) && !isCollapsed && workspaces.length > 0 && (
        <div className="shrink-0 px-3 pt-3">
          <WorkspaceSwitcher
            workspaces={workspaces}
            activeId={activeWorkspaceId}
            myId={profile?.workspaceId}
            fallbackName={noBase ? 'Escolha uma Base' : storeName}
            onSwitch={switchWorkspace}
          />
        </div>
      )}

      {/* Navegação */}
      <nav className="flex-1 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden px-2.5 py-3" aria-label="Menu principal">
        {groups.map((group, gi) => (
          <div key={group.label} className={gi > 0 ? 'mt-4' : ''}>
            {isCollapsed ? (
              gi > 0 && <div className="mx-2 mb-3 border-t border-zinc-200 dark:border-zinc-800" aria-hidden="true" />
            ) : (
              <p className="mb-1 px-2.5 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">{group.label}</p>
            )}
            <ul className="space-y-0.5">
              {group.items.map(item => {
                const active = activeTab === item.id;
                const showCount = !!item.count && item.count > 0;
                return (
                  <li key={item.id} className="group/item relative">
                    <button
                      type="button"
                      onClick={() => go(item.id)}
                      aria-current={active ? 'page' : undefined}
                      aria-label={isCollapsed ? `${item.label}${showCount ? ` (${item.count})` : ''}` : undefined}
                      className={`relative flex h-11 w-full items-center rounded-xl text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 cursor-pointer ${
                        isCollapsed ? 'justify-center px-1' : 'gap-3 px-2.5'
                      } ${
                        active
                          ? 'font-semibold'
                          : 'font-medium hover:bg-zinc-900/5 dark:hover:bg-white/5'
                      }`}
                    >
                      {/* Fundo sutil no item ativo */}
                      {active && (
                        <motion.span
                          layoutId="sidebar-active-pill"
                          className="absolute inset-0 rounded-xl bg-zinc-100 dark:bg-white/8"
                          aria-hidden="true"
                        />
                      )}

                      <span className="relative shrink-0 flex items-center justify-center w-8 h-8">
                        <item.icon size={18} strokeWidth={2} className={active ? 'text-blue-600 dark:text-blue-400' : 'text-zinc-500 dark:text-zinc-400'} aria-hidden="true" />
                        {/* Badge de alerta no canto do ícone (modo colapsado) */}
                        {showCount && isCollapsed && item.tone === 'alert' && (
                          <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white dark:ring-zinc-950" aria-hidden="true" />
                        )}
                      </span>

                      {!isCollapsed && (
                        <span className={`relative truncate text-sm ${
                          active ? 'text-zinc-900 dark:text-white font-semibold' : 'text-zinc-600 dark:text-zinc-400'
                        }`}>{item.label}</span>
                      )}

                      {showCount && !isCollapsed && (
                        <span className={`relative ml-auto min-w-[1.5rem] text-right font-mono text-[11px] tabular-nums ${
                          item.tone === 'alert' ? 'text-red-600 dark:text-red-400' : 'text-zinc-400 dark:text-zinc-500'
                        }`}>
                          {item.count! > 99 ? '99+' : item.count}
                        </span>
                      )}
                    </button>

                    {isCollapsed && (
                      <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded-md bg-zinc-900 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-lg transition-opacity group-hover/item:opacity-100 dark:bg-zinc-800" role="tooltip">
                        {item.label}{showCount ? ` · ${item.count}` : ''}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}

        <div className="group/item relative mt-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            aria-label={isCollapsed ? (newVersion ? 'Nova versão disponível: atualizar' : 'Atualizar') : undefined}
            className={`relative flex h-11 w-full items-center rounded-xl text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 cursor-pointer ${
              isCollapsed ? 'justify-center px-1' : 'gap-3 px-2.5'
            } ${newVersion ? 'border border-blue-600/30 bg-blue-600/5 hover:bg-blue-600/10' : 'hover:bg-zinc-900/5 dark:hover:bg-white/5'}`}
          >
            <span className="relative flex h-8 w-8 shrink-0 items-center justify-center">
              <RefreshCw size={18} strokeWidth={2} className={newVersion ? 'text-blue-600 dark:text-blue-400' : 'text-zinc-500 dark:text-zinc-400'} aria-hidden="true" />
              {newVersion && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-blue-600 ring-2 ring-white dark:bg-blue-400 dark:ring-zinc-950" aria-hidden="true" />}
            </span>
            {!isCollapsed && (
              <span className="min-w-0 text-left leading-tight">
                <span className={`block truncate ${newVersion ? 'text-blue-700 dark:text-blue-300' : 'text-zinc-600 dark:text-zinc-400'}`}>{newVersion ? 'Nova versão disponível' : 'Atualizar'}</span>
                {newVersion && <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">Clique para atualizar</span>}
              </span>
            )}
          </button>
          {isCollapsed && (
            <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded-md bg-zinc-900 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-lg transition-opacity group-hover/item:opacity-100 dark:bg-zinc-800" role="tooltip">
              {newVersion ? 'Nova versão disponível' : 'Atualizar'}
            </span>
          )}
        </div>
      </nav>

      {/* Rodapé: cartão do usuário (foto, nome, e-mail, função) + sair */}
      <div className="shrink-0 p-3">
        {isCollapsed ? (
          <div className="flex flex-col items-center gap-1.5 rounded-xl border border-zinc-900/5 bg-zinc-900/[0.03] p-1.5 dark:border-white/10 dark:bg-white/5">
            <span title={`${profile?.name || 'Usuário'} · ${roleLabel}`}>{avatar('h-9 w-9')}</span>
            <button type="button" onClick={enterMonitor} aria-label="Modo Monitor" title="Modo Monitor: tela cheia, sem menu" className={iconButton}>
              <Maximize2 size={16} aria-hidden="true" />
            </button>
            <button type="button" onClick={handleLogout} aria-label="Sair da conta" title="Sair da conta" className={logoutIcon}>
              <LogOut size={16} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="relative rounded-xl border border-zinc-900/10 bg-zinc-900/[0.03] p-3 dark:border-white/10 dark:bg-white/[0.04]">
            <button type="button" onClick={enterMonitor} aria-label="Modo Monitor" title="Modo Monitor: tela cheia, sem menu" className={`absolute right-2 top-2 ${iconButton}`}>
              <Maximize2 size={14} aria-hidden="true" />
            </button>
            <div className="flex items-center gap-3 pr-6">
              {avatar('h-11 w-11')}
              <div className="min-w-0 leading-tight">
                <p className="truncate text-sm font-semibold text-zinc-900 dark:text-white">{profile?.name || 'Usuário'}</p>
                {profile?.email && <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">{profile.email}</p>}
                <span className="mt-1 inline-block rounded-md bg-slate-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-500/20 dark:text-slate-300">
                  {roleLabel}
                </span>
              </div>
            </div>
            <div className="mt-3 border-t border-zinc-900/10 pt-2 dark:border-white/10">
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-sm font-medium text-red-600 transition-colors hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600/50 dark:text-red-400 cursor-pointer"
              >
                <LogOut size={16} aria-hidden="true" /> Sair da conta
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
