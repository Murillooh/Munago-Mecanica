import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  BarChart3,
  Boxes,
  ClipboardList,
  ClipboardCheck,
  Hammer,
  ArrowLeftRight,
  BellDot,
  LogOut,
  MoreHorizontal,
  BrainCircuit,
  ChevronRight,
  Download,
  Monitor,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { toast } from 'sonner';

interface BottomNavProps {
  activeTab: string;
  setActiveTab: (t: string) => void;
  canInstall?: boolean;
  onInstall?: () => Promise<'accepted' | 'dismissed' | 'ios' | 'unavailable'>;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  setActiveTab,
  canInstall = false,
  onInstall,
}) => {
  const {
    canViewReports,
    canViewInventory,
    canViewOS,
    canPerformTransactions,
    notifications,
    handleLogout,
    isViewer,
    profile,
    canCheckin,
    canManageOS,
    canManageInventory,
    canApproveOS,
    darkMode,
    toggleDarkMode,
  } = useApp();

  const unreadCount = (notifications || []).filter(n => !n.read).length;
  const hasCheckin = canCheckin || canManageOS || canApproveOS || canManageInventory || canViewReports;

  // Barra inferior enxuta focada na operação diária (máx. 5 botões)
  const items = [
    ...(canViewReports ? [{ id: 'dashboard', label: 'Início', icon: BarChart3 }] : []),
    ...(canViewInventory ? [{ id: 'inventory', label: 'Estoque', icon: Boxes }] : []),
    ...(hasCheckin ? [{ id: 'checkin', label: 'Motos', icon: ClipboardCheck }] : []),
    ...(canViewOS ? [{ id: 'os', label: 'OS', icon: ClipboardList }] : []),
    { id: 'more', label: 'Mais', icon: MoreHorizontal },
  ];

  const [isMenuOpen, setIsMenuOpen] = useState(false);

  /** Seções do drawer "Mais" — apenas módulos operacionais (gestão pesada fica no PC) */
  const moreGroups = [
    {
      label: 'Operação',
      items: [
        ...(canViewOS ? [{ id: 'services', label: 'Serviços', icon: Hammer }] : []),
        ...(canPerformTransactions || canViewReports ? [{ id: 'transactions', label: 'Movimentações', icon: ArrowLeftRight }] : []),
        ...(!isViewer ? [{ id: 'ai', label: 'Assistente IA', icon: BrainCircuit }] : []),
        { id: 'alerts', label: 'Alertas', icon: BellDot, badge: unreadCount },
      ],
    },
  ].filter(g => g.items.length > 0);

  // Iniciais do usuário para o avatar no drawer
  const nameParts = (profile?.name || 'U').trim().split(/\s+/);
  const initials = (nameParts[0][0] + (nameParts.length > 1 ? nameParts[nameParts.length - 1][0] : '')).toUpperCase();

  const handleInstall = async () => {
    if (!onInstall) return;
    const res = await onInstall();
    if (res === 'ios') {
      toast.info('No iPhone/iPad: toque em Compartilhar (↑) e escolha "Adicionar à Tela de Início".', { duration: 6000 });
    } else if (res === 'accepted') {
      toast.success('App instalado na tela inicial!');
    }
    setIsMenuOpen(false);
  };

  const isMoreActive = ['services', 'transactions', 'ai', 'alerts'].includes(activeTab);

  return (
    <>
      {/* ── Barra inferior (celular: largura total; tablet: dock centralizado) ── */}
      <nav
        aria-label="Navegação"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-50 px-2.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="
          md:max-w-lg md:mx-auto
          bg-white/85 dark:bg-zinc-900/90
          backdrop-blur-2xl backdrop-saturate-[1.8]
          border border-zinc-200/80 dark:border-white/10
          rounded-2xl
          shadow-[0_6px_30px_rgba(0,0,0,0.16)]
          flex items-center justify-around
          h-16 px-1.5
        ">
          {items.map((item) => {
            const active = item.id === 'more' ? isMoreActive : activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => (item.id === 'more' ? setIsMenuOpen(true) : setActiveTab(item.id))}
                className="relative flex flex-col items-center justify-center gap-0.5 flex-1 h-full rounded-xl transition-all duration-200 active:scale-92"
              >
                {active && (
                  <motion.span
                    layoutId="bottomNavPill"
                    className="absolute inset-x-1 inset-y-1.5 rounded-xl bg-blue-600/10 dark:bg-blue-500/15"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  />
                )}

                <span className="relative flex items-center justify-center w-10 h-7">
                  <item.icon
                    size={21}
                    strokeWidth={active ? 2.2 : 1.85}
                    className={active ? 'text-blue-600 dark:text-blue-400' : 'text-zinc-500 dark:text-zinc-400'}
                    aria-hidden="true"
                  />
                  {item.id === 'more' && unreadCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[1.05rem] h-[1.05rem] bg-red-500 text-white text-[9px] font-bold flex items-center justify-center rounded-full px-0.5 border-2 border-white dark:border-zinc-900">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </span>

                <span className={`
                  relative text-[10px] font-semibold transition-colors duration-200
                  ${active ? 'text-blue-600 dark:text-white' : 'text-zinc-500 dark:text-zinc-400'}
                `}>
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* ── Drawer "Mais" ── */}
      <AnimatePresence>
        {isMenuOpen && (
          <div role="dialog" aria-modal="true" aria-label="Menu adicional" className="fixed inset-0 z-[100] lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setIsMenuOpen(false)}
              className="absolute inset-0 bg-black/55 backdrop-blur-xs"
            />

            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 340 }}
              className="absolute bottom-0 left-0 right-0 md:max-w-lg md:mx-auto bg-[#f2f2f7] dark:bg-zinc-950 rounded-t-[1.75rem] shadow-2xl max-h-[86dvh] overflow-y-auto pb-[max(1.5rem,env(safe-area-inset-bottom))]"
            >
              {/* Handle + cabeçalho */}
              <div className="sticky top-0 bg-[#f2f2f7]/95 dark:bg-zinc-950/95 backdrop-blur-md pt-3 pb-3.5 px-5 border-b border-zinc-200/60 dark:border-zinc-800/70 z-10">
                <div className="w-10 h-1 bg-zinc-300 dark:bg-zinc-700 rounded-full mx-auto mb-3.5" />
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {profile?.photoURL ? (
                      <img src={profile.photoURL} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" referrerPolicy="no-referrer" />
                    ) : (
                      <span className="w-9 h-9 rounded-full bg-blue-600 flex items-center justify-center text-white text-xs font-bold shrink-0">{initials}</span>
                    )}
                    <div className="leading-tight min-w-0">
                      <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">{profile?.name || 'Usuário'}</p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">{profile?.email}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Fechar menu"
                    onClick={() => setIsMenuOpen(false)}
                    className="w-8 h-8 rounded-full bg-zinc-200 dark:bg-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-300 active:scale-90 transition-transform shrink-0"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              <div className="px-4 pt-4 space-y-4">
                {moreGroups.map((group) => (
                  <div key={group.label}>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400 px-1 mb-1.5">
                      {group.label}
                    </p>
                    <div className="bg-white dark:bg-zinc-900 rounded-2xl overflow-hidden divide-y divide-zinc-100 dark:divide-zinc-800/80 border border-zinc-200/60 dark:border-zinc-800/80">
                      {group.items.map((item) => {
                        const isCurrent = activeTab === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setActiveTab(item.id);
                              setIsMenuOpen(false);
                            }}
                            className={`w-full flex items-center gap-3.5 px-4 py-3.5 text-left transition-colors active:bg-zinc-100 dark:active:bg-zinc-800 ${
                              isCurrent ? 'bg-blue-600/8 dark:bg-blue-500/12' : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                            }`}
                          >
                            <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 shrink-0">
                              <item.icon size={17} strokeWidth={2} className={isCurrent ? 'text-blue-600 dark:text-blue-400' : 'text-zinc-600 dark:text-zinc-300'} />
                            </span>
                            <span className={`flex-1 text-sm font-medium ${isCurrent ? 'text-blue-600 dark:text-white font-semibold' : 'text-zinc-800 dark:text-zinc-100'}`}>
                              {item.label}
                            </span>
                            {'badge' in item && item.badge && item.badge > 0 && (
                              <span className="min-w-[1.4rem] h-5 bg-red-500 text-white text-[10px] font-bold flex items-center justify-center rounded-full px-1 mr-0.5">
                                {item.badge > 99 ? '99+' : item.badge}
                              </span>
                            )}
                            <ChevronRight size={16} className="text-zinc-400 dark:text-zinc-500 shrink-0" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}

                {/* Preferências rápidas e PWA */}
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400 px-1 mb-1.5">
                    Aplicativo
                  </p>
                  <div className="bg-white dark:bg-zinc-900 rounded-2xl overflow-hidden divide-y divide-zinc-100 dark:divide-zinc-800/80 border border-zinc-200/60 dark:border-zinc-800/80">
                    {canInstall && onInstall && (
                      <button
                        type="button"
                        onClick={handleInstall}
                        className="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50 active:bg-zinc-100 dark:active:bg-zinc-800 transition-colors"
                      >
                        <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-blue-600/15 text-blue-600 dark:text-blue-400 shrink-0">
                          <Download size={17} />
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-zinc-900 dark:text-white">Instalar aplicativo</p>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Abrir em tela cheia como app nativo</p>
                        </div>
                        <ChevronRight size={16} className="text-zinc-400 dark:text-zinc-500 shrink-0" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={toggleDarkMode}
                      className="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50 active:bg-zinc-100 dark:active:bg-zinc-800 transition-colors"
                    >
                      <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 shrink-0">
                        {darkMode ? <Sun size={17} /> : <Moon size={17} />}
                      </span>
                      <span className="flex-1 text-sm font-medium text-zinc-800 dark:text-zinc-100">
                        {darkMode ? 'Mudar para modo claro' : 'Mudar para modo escuro'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => { handleLogout(); setIsMenuOpen(false); }}
                      className="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-red-50/60 dark:hover:bg-red-950/20 active:bg-red-50 dark:active:bg-red-950/30 transition-colors"
                    >
                      <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-red-500/12 text-red-500 shrink-0">
                        <LogOut size={17} />
                      </span>
                      <span className="flex-1 text-sm font-medium text-red-500">Sair da conta</span>
                    </button>
                  </div>
                </div>

                {/* Nota informativa de recursos exclusivos do PC */}
                <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-xl bg-zinc-200/60 dark:bg-zinc-900/80 border border-zinc-200/80 dark:border-zinc-800/80">
                  <Monitor size={15} className="text-zinc-500 dark:text-zinc-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="text-[11px] leading-relaxed text-zinc-600 dark:text-zinc-400">
                    Configurações avançadas, gestão de equipe e painel geral ficam disponíveis apenas no computador.
                  </p>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};
