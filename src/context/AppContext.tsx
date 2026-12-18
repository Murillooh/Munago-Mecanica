import { toast } from 'sonner';
import { useState, useEffect, useRef, useCallback, createContext, useContext } from 'react';
import { createBackupFile, listBackups, getFileContent } from '../lib/googleDrive';
import {
  applyAccentColorToDOM,
  getStoredAccentColor,
  ThemePreference,
  getStoredThemePreference,
  resolveEffectiveTheme,
  applyThemeToDOM,
  LOCAL_STORAGE_THEME_KEY
} from '../lib/theme';
import {
  playLowStockAlertIfEnabled,
  getStoredSoundAlertsEnabled,
  setStoredSoundAlertsEnabled,
  soundManager
} from '../lib/audioAlert';
import { auth, login as firebaseLogin, logout as firebaseLogout, getIdToken } from '../lib/auth';
import { onAuthStateChanged } from 'firebase/auth';
import { apiGet, apiPost, apiPatch, apiDelete, hydrateDates, subscribeChanges, ApiRequestError, setActiveWorkspace } from '../lib/api';
import { useGoogleAuth, fetchGoogleAccessToken } from '../hooks/useGoogleAuth';

// Types
export interface Product {
  id: string;
  sku?: string;
  name: string;
  description?: string;
  category?: string;
  price?: number;
  laborCost?: number;
  quantity: number;
  minQuantity: number;
  status: 'ativo' | 'inativo';
  imageUrl?: string;
  observation?: string;
  expirationDate?: string;
  batch?: string;
  supplier?: string;
  createdAt: any;
  updatedAt: any;
}

export interface Transaction {
  id: string;
  productId: string;
  productName: string;
  type: 'in' | 'out';
  quantity: number;
  reason?: string;
  timestamp: any;
  userId: string;
  userName: string;
}

export interface UserPermissions {
  canManageInventory: boolean;
  canManageOS: boolean;
  canManageUsers: boolean;
  canViewReports: boolean;
  canPerformTransactions: boolean;
  canCheckin?: boolean;
  canApproveOS?: boolean;
}

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  role: 'admin' | 'editor' | 'viewer';
  photoURL?: string;
  permissions?: UserPermissions;
  status: 'pending' | 'approved' | 'denied';
  createdAt?: any;
  /** Oficina à qual o usuário pertence. */
  workspaceId?: string;
  /** Admin geral: enxerga e administra todas as oficinas. */
  isSuperAdmin?: boolean;
  /** Oficina sendo exibida agora (a própria, ou a escolhida pelo admin geral). */
  workspace?: Workspace | null;
  /** Perfil de acesso (mecanico, cs, estoquista...); vazio em usuários antigos. */
  profile?: string | null;
  unitId?: string | null;
  /** Pedido do 1º acesso (enquanto aguarda): Base da empresa escolhida... */
  requestedWorkspaceId?: string | null;
  /** ...ou nome da oficina externa que quer cadastrar. */
  requestedWorkshopName?: string | null;
}

export interface Workspace {
  id: string;
  name: string;
  userCount?: number;
  /** Oficina de fora da empresa: sem Front nem Estoque. */
  external?: boolean;
}

/** Usuário autenticado (Firebase). Mesmos nomes de campo que as telas usavam do Firebase. */
export interface AppUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
}

export interface Notification {
  id: string;
  title: string;
  message: string;
  productId?: string;
  /** low_stock: estoque baixo; moto_os: OS da moto chegou na etapa do seu setor. */
  type: 'low_stock' | 'moto_os';
  target?: string | null;
  unitId?: string | null;
  /** OS da moto (botão "Abrir"). */
  refId?: string | null;
  timestamp: any;
  read: boolean;
}

export interface Category {
  id: string;
  name: string;
  description?: string;
  imageUrl?: string;
  aiSuggestion?: string;
  createdAt: any;
}

/** Serviço do catálogo da oficina: preço e repasse para a empresa (R$ fixo ou % do preço). */
export interface Service {
  id: string;
  name: string;
  price: number;
  repasseType: 'fixed' | 'percent';
  repasseValue: number;
}

export interface SystemSettings {
  storeName: string;
  logoUrl?: string;
  contactPhone?: string;
  contactEmail?: string;
  address?: string;
  allowNegativeStock: boolean;
  accentColor: string;
  autoBackupEnabled: boolean;
  enableSoundAlerts?: boolean;
  monitorAutoScrollEnabled?: boolean;
  monitorScrollIntervalSeconds?: number;
  /** Carteira Asaas da oficina: recebe a parte dela no split das cobranças. Só o admin geral altera. */
  asaasWalletId?: string;
  /** Franqueado da Base: autoriza as manutenções. */
  franchiseeName?: string;
  franchiseeEmail?: string;
  franchiseePhone?: string;
  /** Repasse mínimo da OS para a empresa, em % do total. Só o admin geral altera. */
  repasseMinPercent?: number;
  lastFirestoreBackup?: string;
}

export interface ServiceOrderItem {
  productId: string;
  name: string;
  quantity: number;
  price: number;
  laborCost: number;
  total: number;
  observation?: string;
}

export interface ServiceOrder {
  id: string;
  customerName: string;
  customerPhone?: string;
  vehicleModel?: string;
  vehiclePlate?: string;
  items: ServiceOrderItem[];
  generalLaborCost: number;
  totalLaborCost: number;
  totalPartsCost: number;
  totalAmount: number;
  status: 'draft' | 'in_progress' | 'completed' | 'paid';
  maintenanceType?: 'corretiva' | 'preventiva';
  scheduledDate: string;
  completionDate?: string;
  observations?: string;
  /** Serviços da OS (preço e repasse copiados do catálogo pelo servidor). Na escrita, só serviceId e quantity. */
  serviceItems?: { serviceId: string; name: string; price: number; quantity: number; repasseAmount: number }[];
  /** Soma dos repasses dos serviços (vai para a empresa no pagamento). */
  repasseAmount?: number;
  /** Repasse congelado pelo servidor quando a OS fica 'paid'. */
  companySharePercent?: number | null;
  companyAmount?: number | null;
  workshopAmount?: number | null;
  paidAt?: string | null;
  /** Cobrança emitida no Asaas (link da fatura). */
  asaasPaymentId?: string | null;
  paymentUrl?: string | null;
  createdAt: any;
  updatedAt: any;
  createdBy: string;
}

/** Formato do usuário na API (/api/v1/me, /users). */
interface ApiUser {
  id: string;
  email: string;
  name: string;
  role: UserProfile['role'];
  status: UserProfile['status'];
  permissions: UserPermissions;
  photoUrl?: string | null;
  createdAt?: string;
  workspaceId?: string;
  isSuperAdmin?: boolean;
  workspace?: Workspace | null;
  profile?: string | null;
  unitId?: string | null;
  requestedWorkspaceId?: string | null;
  requestedWorkshopName?: string | null;
}

const toProfile = (u: ApiUser): UserProfile => ({
  uid: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  status: u.status,
  permissions: u.permissions,
  photoURL: u.photoUrl ?? undefined,
  createdAt: hydrateDates({ createdAt: u.createdAt }).createdAt,
  workspaceId: u.workspaceId,
  isSuperAdmin: u.isSuperAdmin,
  workspace: u.workspace,
  profile: u.profile,
  unitId: u.unitId,
  requestedWorkspaceId: u.requestedWorkspaceId,
  requestedWorkshopName: u.requestedWorkshopName,
});

const OPEN_TAB_KEY = 'munago_open_tab';

// Campos aceitos por PATCH /settings (o resto do formulário é só exibição).
const SETTINGS_KEYS = [
  'storeName', 'logoUrl', 'contactPhone', 'contactEmail', 'address', 'allowNegativeStock', 'accentColor',
  'autoBackupEnabled', 'enableSoundAlerts', 'monitorAutoScrollEnabled', 'monitorScrollIntervalSeconds',
  'asaasWalletId', 'repasseMinPercent',
] as const;

/** Remove null/undefined para não violar a validação da API em campos opcionais. */
function compact<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function handleApiError(error: unknown, fallback = 'Erro ao comunicar com o servidor.') {
  console.error('API Error:', error);
  const message = error instanceof ApiRequestError || error instanceof Error ? error.message : fallback;
  toast.error(message || fallback);
}

// Context
interface AppContextType {
  user: AppUser | null;
  profile: UserProfile | null;
  products: Product[];
  transactions: Transaction[];
  notifications: Notification[];
  categories: Category[];
  services: Service[];
  serviceOrders: ServiceOrder[];
  allUsers: UserProfile[];
  users: UserProfile[];
  loading: boolean;
  /** Primeira carga de dados terminou (ou não há dados a carregar): o preload só sai depois disso. */
  dataReady: boolean;
  isAdmin: boolean;
  isEditor: boolean;
  isViewer: boolean;
  canManageInventory: boolean;
  canManageOS: boolean;
  canManageUsers: boolean;
  canViewReports: boolean;
  canPerformTransactions: boolean;
  canViewInventory: boolean;
  canViewOS: boolean;
  /** Registra a chegada da moto (check-list). */
  canCheckin: boolean;
  /** CS: aprova/recusa OS. */
  canApproveOS: boolean;
  /** Base ativa é oficina externa: o mecânico faz a entrada e a entrega; o diagnóstico vai direto ao CS. */
  isExternalBase: boolean;
  /** Mecânica parceira: só adiciona (sem excluir nem dar saída manual de peça). O admin geral não tem a trava. */
  addOnly: boolean;
  /** Admin geral sem nenhuma Base aberta: só o Painel geral e o seletor de Base. */
  noBase: boolean;
  /** Abre a OS da moto de um aviso. */
  openMotoOS: (n: Notification) => void;
  loginEmail: (email: string, pass: string) => Promise<void>;
  handleLogout: () => Promise<void>;
  /** Relê o perfil no servidor (ex.: tela de acesso pendente verificando se já foi aprovado). */
  refreshProfile: () => Promise<void>;
  isSuperAdmin: boolean;
  /** Todas as oficinas (só preenchido para o admin geral). */
  workspaces: Workspace[];
  /** Admin geral: passa a operar na oficina escolhida (recarrega a página). */
  /** Troca a oficina administrada (recarrega a página); `openTab` abre essa tela depois. */
  switchWorkspace: (id: string, openTab?: string) => void;
  markNotificationAsRead: (id: string) => Promise<void>;
  addProduct: (product: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  updateProduct: (id: string, updates: Partial<Product>) => Promise<void>;
  deleteProduct: (id: string) => Promise<void>;
  addCategory: (category: Omit<Category, 'id' | 'createdAt'>) => Promise<void>;
  updateCategory: (id: string, updates: Partial<Category>) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;
  addServiceOrder: (os: Omit<ServiceOrder, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'>) => Promise<void>;
  updateServiceOrder: (id: string, updates: Partial<ServiceOrder>) => Promise<void>;
  deleteServiceOrder: (id: string) => Promise<void>;
  bulkAddProducts: (products: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>[]) => Promise<void>;
  bulkUpdateProducts: (ids: string[], updates: Partial<Product>) => Promise<void>;
  updateUserRole: (uid: string, role: 'admin' | 'editor' | 'viewer') => Promise<void>;
  updateUserPermissions: (uid: string, permissions: UserPermissions) => Promise<void>;
  updateUserRoleAndPermissions: (uid: string, role: 'admin' | 'editor' | 'viewer', permissions: UserPermissions) => Promise<void>;
  approveUser: (uid: string) => Promise<void>;
  denyUser: (uid: string) => Promise<void>;
  deleteUser: (uid: string) => Promise<void>;
  addUserByEmail: (email: string, name: string, role: 'admin' | 'editor' | 'viewer', permissions?: UserPermissions) => Promise<void>;
  registerTransaction: (
    productId: string,
    productName: string,
    type: 'in' | 'out',
    quantity: number,
    reason: string,
    userId: string,
    userName: string
  ) => Promise<void>;
  themePreference: ThemePreference;
  setThemePreference: (pref: ThemePreference) => void;
  darkMode: boolean;
  setDarkMode: (v: boolean) => void;
  toggleDarkMode: () => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  inventoryLowStockFilter: boolean;
  setInventoryLowStockFilter: (v: boolean) => void;
  isMonitorMode: boolean;
  setIsMonitorMode: (v: boolean) => void;
  toggleMonitorMode: () => void;
  settings: SystemSettings;
  updateSettings: (updates: Partial<SystemSettings>) => Promise<void>;
  playLowStockAlertSound: () => void;
  handleBackupToDrive: () => Promise<void>;
  handleRestoreFromDrive: () => Promise<void>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export const ROLE_PRESETS: Record<'admin' | 'editor' | 'viewer', { label: string; description: string; permissions: UserPermissions }> = {
  admin: {
    label: 'Administrador (Admin)',
    description: 'Acesso total irrestrito: gestão de estoque, ordens de serviço, relatórios e controle de usuários.',
    permissions: {
      canManageInventory: true,
      canPerformTransactions: true,
      canManageOS: true,
      canViewReports: true,
      canManageUsers: true,
    }
  },
  editor: {
    label: 'Operador',
    description: 'Execução de rotinas operacionais: gerenciar produtos, registrar movimentações e ordens de serviço.',
    permissions: {
      canManageInventory: true,
      canPerformTransactions: true,
      canManageOS: true,
      canViewReports: true,
      canManageUsers: false,
    }
  },
  viewer: {
    label: 'Visualizador',
    description: 'Somente leitura: consulta de estoque, ordens de serviço e relatórios, sem permissão de alteração.',
    permissions: {
      canManageInventory: false,
      canPerformTransactions: false,
      canManageOS: false,
      canViewReports: true,
      canManageUsers: false,
    }
  }
};

export const getDefaultPermissions = (role: 'admin' | 'editor' | 'viewer'): UserPermissions => {
  return ROLE_PRESETS[role]?.permissions || ROLE_PRESETS.viewer.permissions;
};

export const AppProvider = ({ children }: { children: any }) => {
  const [user, setUser] = useState<AppUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [serviceOrders, setServiceOrders] = useState<ServiceOrder[]>([]);
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [dataLoaded, setDataLoaded] = useState(false);

  const [settings, setSettings] = useState<SystemSettings>(() => ({
    storeName: 'LocAgora Mecânica',
    allowNegativeStock: false,
    accentColor: getStoredAccentColor(),
    autoBackupEnabled: false,
    enableSoundAlerts: getStoredSoundAlertsEnabled(),
    monitorAutoScrollEnabled: true,
    monitorScrollIntervalSeconds: 12,
    lastFirestoreBackup: '',
  }));

  const { openGoogleAuth } = useGoogleAuth();
  // Tela pedida por switchWorkspace (sobrevive ao reload da troca de oficina).
  const [activeTab, setActiveTab] = useState(() => {
    try { return sessionStorage.getItem(OPEN_TAB_KEY) || 'dashboard'; } catch { return 'dashboard'; }
  });
  // Lembra a tela aberta: atualizar a página (F5) volta para ela, não para o painel.
  useEffect(() => {
    try { sessionStorage.setItem(OPEN_TAB_KEY, activeTab); } catch { /* armazenamento indisponível */ }
  }, [activeTab]);
  const [inventoryLowStockFilter, setInventoryLowStockFilter] = useState(false);
  const [isMonitorMode, setIsMonitorMode] = useState(false);

  // Som de estoque baixo toca quando chega notificação nova não lida (inclusive gerada por outro usuário).
  const soundEnabledRef = useRef(settings.enableSoundAlerts);
  soundEnabledRef.current = settings.enableSoundAlerts;
  const unreadIdsRef = useRef<Set<string> | null>(null);

  const toggleMonitorMode = () => {
    setIsMonitorMode(prev => !prev);
  };

  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(() => {
    return getStoredThemePreference();
  });

  const [darkMode, setDarkModeState] = useState<boolean>(() => {
    const pref = getStoredThemePreference();
    return resolveEffectiveTheme(pref) === 'dark';
  });

  const setThemePreference = (pref: ThemePreference) => {
    setThemePreferenceState(pref);
    const effective = resolveEffectiveTheme(pref);
    const isDark = effective === 'dark';
    setDarkModeState(isDark);
    applyThemeToDOM(effective);
    try {
      localStorage.setItem(LOCAL_STORAGE_THEME_KEY, pref);
      localStorage.setItem('darkMode', JSON.stringify(isDark));
    } catch (e) {
      console.error('Error saving theme to localStorage:', e);
    }
  };

  const setDarkMode = (v: boolean) => {
    setThemePreference(v ? 'dark' : 'light');
  };

  const toggleDarkMode = () => {
    const next = !darkMode;
    setThemePreference(next ? 'dark' : 'light');
    toast.success(next ? 'Modo escuro ativado' : 'Modo claro ativado');
  };

  // Sync effective theme on mount and when themePreference changes or system scheme shifts
  useEffect(() => {
    const effective = resolveEffectiveTheme(themePreference);
    const isDark = effective === 'dark';
    setDarkModeState(isDark);
    applyThemeToDOM(effective);

    if (themePreference === 'system' && typeof window !== 'undefined') {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      const listener = (e: MediaQueryListEvent) => {
        const sysEffective = e.matches ? 'dark' : 'light';
        setDarkModeState(e.matches);
        applyThemeToDOM(sysEffective);
      };
      mql.addEventListener('change', listener);
      return () => mql.removeEventListener('change', listener);
    }
  }, [themePreference]);

  // Apply dynamic accent color to all CSS custom properties and shade steps
  useEffect(() => {
    if (settings.accentColor) {
      applyAccentColorToDOM(settings.accentColor);
    }
  }, [settings.accentColor]);

  const clearData = () => {
    setProducts([]);
    setTransactions([]);
    setNotifications([]);
    setCategories([]);
    setServices([]);
    setServiceOrders([]);
    setAllUsers([]);
    setDataLoaded(false);
    unreadIdsRef.current = null;
  };

  /** Lê a sessão do Firebase e o perfil no servidor (/me cria o perfil no primeiro acesso). */
  const loadSession = useCallback(async () => {
    const token = await getIdToken();
    if (!token) {
      setUser(null);
      setProfile(null);
      return;
    }
    try {
      const p = toProfile(await apiGet<ApiUser>('/me'));
      setProfile(p);
      setUser({ uid: p.uid, email: p.email, displayName: p.name, photoURL: p.photoURL ?? null });
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) {
        await firebaseLogout().catch(() => {});
        setUser(null);
        setProfile(null);
        return;
      }
      throw error;
    }
  }, []);

  useEffect(() => {
    const finish = () => loadSession()
      .catch((e) => handleApiError(e, 'Não foi possível carregar sua sessão.'))
      .finally(() => setLoading(false));

    // Primeira chamada = sessão restaurada; depois, a cada entrada/saída (inclusive o popup do Google).
    return onAuthStateChanged(auth, () => { finish(); });
  }, [loadSession]);

  const isSuperAdmin = !!profile?.isSuperAdmin;
  // /me devolve a Base aberta; 'unassigned' = admin geral ainda não escolheu nenhuma.
  const noBase = isSuperAdmin && (profile?.workspace?.id ?? profile?.workspaceId) === 'unassigned';

  const switchWorkspace = (id: string, openTab?: string) => {
    // A própria oficina não precisa de header.
    setActiveWorkspace(id === profile?.workspaceId ? null : id);
    if (openTab) { try { sessionStorage.setItem(OPEN_TAB_KEY, openTab); } catch { /* armazenamento indisponível */ } }
    window.location.reload();
  };

  const isAdmin = profile?.role === 'admin';
  const permissions = profile?.permissions && Object.keys(profile.permissions).length > 0
    ? profile.permissions
    : getDefaultPermissions(profile?.role ?? 'viewer');

  const isEditor = isAdmin || profile?.role === 'editor';
  const isViewer = !isAdmin && !isEditor;

  const canManageInventory = isAdmin || permissions.canManageInventory || false;
  const canManageOS = isAdmin || permissions.canManageOS || false;
  const canManageUsers = isAdmin || permissions.canManageUsers || false;
  const canViewReports = isAdmin || permissions.canViewReports || false;
  const canPerformTransactions = isAdmin || permissions.canPerformTransactions || false;
  // Usuário antigo (sem as chaves novas): check-list segue quem mexe em OS; vê todas as unidades.
  const canCheckin = isAdmin || (permissions.canCheckin ?? permissions.canManageOS) || false;
  const canApproveOS = isAdmin || permissions.canApproveOS || false;

  // Helper for viewing: all approved users can view inventory and OS (viewers read-only, operators and admins can manage)
  const canViewInventory = true;
  const canViewOS = true;

  const isApproved = !!profile && (profile.status === 'approved' || profile.role === 'admin');
  // Todos recebem avisos; o servidor filtra por setor e unidade.
  const canSeeNotifications = true;

  /** Abre a OS da moto do aviso (aba "OS de motos") e marca o aviso como lido. */
  const openMotoOSRef = useRef<(n: Notification) => void>(() => {});
  openMotoOSRef.current = (n: Notification) => {
    if (!n.refId) return;
    try { sessionStorage.setItem('munago_open_moto_os', n.refId); } catch { /* armazenamento indisponível */ }
    setActiveTab('checkin');
    window.dispatchEvent(new CustomEvent('open-moto-os', { detail: n.refId }));
    if (!n.read) apiPatch(`/notifications/${n.id}/read`, {}).catch(() => {});
  };

  // Carrega tudo após aprovação e recarrega cada recurso quando o servidor avisa (SSE).
  useEffect(() => {
    if (!isApproved) return;

    const loaders: Record<string, () => Promise<void>> = {
      products: async () => setProducts((await apiGet<Product[]>('/products')).map(hydrateDates)),
      transactions: async () => setTransactions((await apiGet<Transaction[]>('/transactions')).map(hydrateDates)),
      categories: async () => setCategories((await apiGet<Category[]>('/categories')).map(hydrateDates)),
      services: async () => setServices(await apiGet<Service[]>('/services')),
      serviceOrders: async () => setServiceOrders((await apiGet<ServiceOrder[]>('/service-orders')).map(hydrateDates)),
      settings: async () => {
        const s = await apiGet<SystemSettings & { lastBackup?: string }>('/settings');
        setSettings(prev => ({ ...prev, ...s, lastFirestoreBackup: s.lastBackup ?? '' }));
      },
      notifications: async () => {
        if (!canSeeNotifications) return;
        const list = (await apiGet<Notification[]>('/notifications')).map(hydrateDates);
        const unread = new Set(list.filter(n => !n.read).map(n => n.id));
        const previous = unreadIdsRef.current;
        if (previous && [...unread].some(id => !previous.has(id))) {
          playLowStockAlertIfEnabled(soundEnabledRef.current);
          // OS de moto que chegou no meu setor: aviso na tela (e do sistema, se a aba estiver em segundo plano)
          list.filter(n => n.type === 'moto_os' && !n.read && !previous.has(n.id)).forEach(n => {
            toast(n.title, { description: n.message, duration: 12_000, action: n.refId ? { label: 'Abrir', onClick: () => openMotoOSRef.current(n) } : undefined });
            if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
              const sys = new Notification(n.title, { body: n.message, tag: n.id, icon: '/brand/icon-192.png' });
              sys.onclick = () => { window.focus(); openMotoOSRef.current(n); sys.close(); };
            }
          });
        }
        unreadIdsRef.current = unread;
        setNotifications(list);
      },
      // Admin geral: todas. Demais: a própria + as liberadas (ex.: CS nas oficinas externas).
      workspaces: async () => setWorkspaces(await apiGet<Workspace[]>('/workspaces')),
      users: async () => {
        if (canManageUsers) setAllUsers((await apiGet<ApiUser[]>('/users')).map(toProfile));
      },
    };

    // Sem Base aberta (admin geral) não há dados de Base para carregar: só a lista de Bases.
    const active = (name: string) => !noBase || name === 'workspaces';
    // Só os dados visíveis na tela inicial seguram o Preloader; o restante carrega em paralelo sem atrasar a abertura.
    const essentialKeys = new Set(noBase ? ['workspaces'] : ['settings', 'products', 'serviceOrders', 'transactions']);
    const runLoader = ([, load]: [string, () => Promise<void>]) => load().catch((e) => handleApiError(e));
    const entries = Object.entries(loaders).filter(([name]) => (name !== 'users' || canManageUsers) && active(name));
    const essential = entries.filter(([name]) => essentialKeys.has(name)).map(runLoader);
    const secondary = entries.filter(([name]) => !essentialKeys.has(name)).map(runLoader);

    let cancelled = false;
    let unsub: (() => void) | undefined;
    // Libera o Preloader assim que os dados principais chegam (tela já preenchida).
    Promise.allSettled(essential).then(() => {
      if (!cancelled) setDataLoaded(true);
    });
    // Abre o SSE só depois da carga inicial para não disputar conexões/cold-start no login.
    Promise.allSettled([...essential, ...secondary]).then(() => {
      if (cancelled) return;
      unsub = subscribeChanges((resource) => {
        if (resource === 'users') {
          // Admin pode ter mudado meu cargo/permissões em tempo real.
          loadSession().catch((e) => handleApiError(e));
        }
        if (active(resource)) loaders[resource]?.().catch((e) => handleApiError(e));
      });
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [isApproved, canManageUsers, canSeeNotifications, isSuperAdmin, loadSession, noBase]);

  const loginEmail = async (email: string, pass: string) => {
    await firebaseLogin(email, pass);
    await loadSession();
  };

  const handleLogout = async () => {
    const toastId = toast.loading('Saindo...');
    try {
      // Clear session tokens and cache hints (preserve user theme preferences in localStorage).
      // 'google_tokens' é da versão antiga (tokens no navegador); hoje ficam no servidor, por usuário.
      localStorage.removeItem('google_tokens');
      sessionStorage.clear();
      setActiveWorkspace(null);

      await firebaseLogout();

      setUser(null);
      setProfile(null);
      clearData();

      toast.success('Você saiu do sistema.', { id: toastId });
    } catch (error) {
      console.error('Logout error:', error);
      toast.error('Erro ao sair do sistema.', { id: toastId });
    }
  };

  const markNotificationAsRead = async (id: string) => {
    // Optimistic update: marca como lida imediatamente na tela; desfaz se o servidor falhar.
    let wasUnread = false;
    setNotifications(prev => prev.map(n => {
      if (n.id === id && !n.read) {
        wasUnread = true;
        return { ...n, read: true };
      }
      return n;
    }));
    unreadIdsRef.current?.delete(id);
    try {
      await apiPatch(`/notifications/${id}/read`, {});
    } catch (error) {
      if (wasUnread) {
        setNotifications(prev => prev.map(n => (n.id === id ? { ...n, read: false } : n)));
        unreadIdsRef.current?.add(id);
      }
      handleApiError(error);
    }
  };

  const addProductAction = async (product: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>) => {
    if (!canManageInventory) {
      toast.error('Acesso restrito: Você não tem permissão para cadastrar produtos.');
      return;
    }
    const toastId = toast.loading('Salvando produto...');
    try {
      await apiPost('/products', compact(product));
      toast.success('Produto salvo com sucesso!', { id: toastId });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erro ao salvar produto.', { id: toastId });
    }
  };

  const updateProductAction = async (id: string, updates: Partial<Product>) => {
    if (!canManageInventory) {
      toast.error('Acesso restrito: Você não tem permissão para alterar produtos.');
      return;
    }
    const toastId = toast.loading('Atualizando produto...');
    try {
      const { id: _id, createdAt: _c, updatedAt: _u, ...data } = updates;
      await apiPatch(`/products/${id}`, compact(data));

      // Check if updated quantity triggers low stock alert
      if (updates.quantity !== undefined) {
        const currentProd = products.find(p => p.id === id);
        const minQ = updates.minQuantity ?? currentProd?.minQuantity ?? 0;
        if (updates.quantity <= minQ) {
          playLowStockAlertIfEnabled(settings.enableSoundAlerts);
        }
      }
      toast.success('Produto atualizado com sucesso!', { id: toastId });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erro ao atualizar produto.', { id: toastId });
    }
  };

  const deleteProductAction = async (id: string) => {
    if (!canManageInventory) {
      toast.error('Acesso restrito: Você não tem permissão para excluir produtos.');
      return;
    }
    const toastId = toast.loading('Excluindo produto...');
    try {
      await apiDelete(`/products/${id}`);
      toast.success('Produto excluído com sucesso!', { id: toastId });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erro ao excluir produto.', { id: toastId });
    }
  };

  const addCategoryAction = async (category: Omit<Category, 'id' | 'createdAt'>) => {
    const toastId = toast.loading('Salvando categoria...');
    try {
      await apiPost('/categories', compact(category));
      toast.success('Categoria salva com sucesso!', { id: toastId });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erro ao salvar categoria.', { id: toastId });
    }
  };

  // O servidor propaga o novo nome para os produtos na mesma transação.
  const updateCategoryAction = async (id: string, updates: Partial<Category>) => {
    const toastId = toast.loading('Atualizando categoria...');
    try {
      const { id: _id, createdAt: _c, ...data } = updates;
      await apiPatch(`/categories/${id}`, compact(data));
      toast.success('Categoria atualizada com sucesso!', { id: toastId });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erro ao atualizar categoria.', { id: toastId });
    }
  };

  const deleteCategoryAction = async (id: string) => {
    const toastId = toast.loading('Excluindo categoria...');
    try {
      await apiDelete(`/categories/${id}`);
      toast.success('Categoria excluída com sucesso!', { id: toastId });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erro ao excluir categoria.', { id: toastId });
    }
  };

  // O servidor baixa o estoque e registra as movimentações na mesma transação.
  const addServiceOrderAction = async (os: Omit<ServiceOrder, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'>) => {
    if (!user || !profile) return;
    if (!canManageOS) {
      toast.error('Acesso restrito: Você não possui permissão para gerar Ordens de Serviço.');
      return;
    }
    // Erro sobe para a tela, que mostra o toast. Serviços: só id + quantidade (preço e repasse vêm do catálogo).
    const serviceItems = (os.serviceItems ?? []).map(s => ({ serviceId: s.serviceId, quantity: s.quantity }));
    await apiPost('/service-orders', compact({ ...os, serviceItems, companySharePercent: undefined, repasseAmount: undefined }));
  };

  const updateServiceOrderAction = async (id: string, updates: Partial<ServiceOrder>) => {
    if (!canManageOS) {
      toast.error('Acesso restrito: Você não possui permissão para editar Ordens de Serviço.');
      return;
    }
    // Itens e autor não mudam após criar (estoque já foi baixado).
    // Repasse e cobrança são do servidor; serviços vão só como id + quantidade, e só se mudaram.
    const {
      id: _id, createdAt: _c, updatedAt: _u, createdBy: _b, companyAmount: _ca, workshopAmount: _wa, paidAt: _pa,
      companySharePercent: _csp, repasseAmount: _ra, asaasPaymentId: _ap, paymentUrl: _pu, items, serviceItems, ...data
    } = updates;
    const current = serviceOrders.find(o => o.id === id);
    if (items && current && JSON.stringify(items) !== JSON.stringify(current.items)) {
      toast.warning('Os itens de uma OS não podem ser alterados após a criação. Os demais campos foram salvos.');
    }
    const asInput = (list?: ServiceOrder['serviceItems']) => (list ?? []).map(s => ({ serviceId: s.serviceId, quantity: s.quantity }));
    const servicesChanged = serviceItems && JSON.stringify(asInput(serviceItems)) !== JSON.stringify(asInput(current?.serviceItems));
    await apiPatch(`/service-orders/${id}`, compact({ ...data, serviceItems: servicesChanged ? asInput(serviceItems) : undefined }));
  };

  const deleteServiceOrderAction = async (id: string) => {
    if (!canManageOS) {
      toast.error('Acesso restrito: Você não possui permissão para excluir Ordens de Serviço.');
      return;
    }
    try {
      await apiDelete(`/service-orders/${id}`);
    } catch (error) {
      handleApiError(error);
    }
  };

  const bulkAddProductsAction = async (newProducts: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>[]) => {
    try {
      await apiPost('/products/bulk', newProducts.map(p => compact(p)));
    } catch (error) {
      handleApiError(error);
    }
  };

  const bulkUpdateProductsAction = async (ids: string[], updates: Partial<Product>) => {
    try {
      const { id: _id, createdAt: _c, updatedAt: _u, ...data } = updates;
      await apiPatch('/products/bulk', { ids, updates: compact(data) });
    } catch (error) {
      handleApiError(error);
    }
  };

  const patchUser = async (uid: string, body: object, loadingMsg: string, okMsg: string, errMsg: string) => {
    const toastId = toast.loading(loadingMsg);
    try {
      await apiPatch(`/users/${uid}`, body);
      toast.success(okMsg, { id: toastId });
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : errMsg, { id: toastId });
    }
  };

  const updateUserRoleAction = (uid: string, role: 'admin' | 'editor' | 'viewer') =>
    patchUser(uid, { role }, 'Atualizando cargo...', 'Cargo atualizado com sucesso!', 'Erro ao atualizar cargo.');

  const updateUserPermissionsAction = (uid: string, permissions: UserPermissions) =>
    patchUser(uid, { permissions }, 'Atualizando permissões...', 'Permissões atualizadas com sucesso!', 'Erro ao atualizar permissões.');

  const updateUserRoleAndPermissionsAction = (uid: string, role: 'admin' | 'editor' | 'viewer', permissions: UserPermissions) =>
    patchUser(uid, { role, permissions }, 'Atualizando perfil e permissões...', 'Perfil e permissões atualizados com sucesso!', 'Erro ao atualizar usuário.');

  const approveUserAction = (uid: string) =>
    patchUser(uid, { status: 'approved' }, 'Aprovando usuário...', 'Usuário aprovado com sucesso!', 'Erro ao aprovar usuário.');

  const denyUserAction = (uid: string) =>
    patchUser(uid, { status: 'denied' }, 'Negando acesso...', 'Acesso negado!', 'Erro ao negar acesso.');

  const deleteUserAction = async (uid: string) => {
    const toastId = toast.loading('Excluindo usuário...');
    try {
      await apiDelete(`/users/${uid}`);
      toast.success('Usuário excluído com sucesso!', { id: toastId });
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : 'Erro ao excluir usuário.', { id: toastId });
    }
  };

  // Sem e-mail de convite: a pessoa entra com este e-mail (Google ou criando a senha) e o sistema a reconhece.
  const addUserByEmailAction = async (email: string, name: string, role: 'admin' | 'editor' | 'viewer', permissions?: UserPermissions) => {
    const toastId = toast.loading('Processando novo usuário...');
    try {
      await apiPost('/users', { email, name, role, permissions: permissions || getDefaultPermissions(role) });
      toast.success('Usuário cadastrado! Peça para a pessoa entrar no sistema com este e-mail (Google ou "Criar conta").', { id: toastId });
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : 'Erro ao adicionar usuário.', { id: toastId });
    }
  };

  // userId/userName ficam na assinatura por compatibilidade: o servidor usa o usuário do token.
  const registerTransactionAction = async (
    productId: string,
    _productName: string,
    type: 'in' | 'out',
    quantity: number,
    reason: string,
    _userId: string,
    _userName: string
  ) => {
    if (!canPerformTransactions) {
      throw new Error('Acesso restrito: você não tem permissão para movimentar o estoque.');
    }
    // O servidor aplica a movimentação no saldo e registra o histórico numa transação só.
    // Erros sobem para a tela (ex.: estoque insuficiente), que mostra a mensagem.
    await apiPost('/transactions', { productId, type, quantity, reason: reason || undefined });
  };

  const updateSettingsAction = async (updates: Partial<SystemSettings>) => {
    const cleanUpdates: Record<string, unknown> = {};
    for (const key of SETTINGS_KEYS) {
      if (updates[key] !== undefined && updates[key] !== null) cleanUpdates[key] = updates[key];
    }

    if (typeof cleanUpdates.accentColor === 'string') {
      applyAccentColorToDOM(cleanUpdates.accentColor);
    }
    if (typeof cleanUpdates.enableSoundAlerts === 'boolean') {
      setStoredSoundAlertsEnabled(cleanUpdates.enableSoundAlerts);
    }

    // Atualiza a tela na hora; só admin grava as configurações globais.
    setSettings(prev => ({ ...prev, ...cleanUpdates }));
    if (!isAdmin) return;

    const toastId = toast.loading('Salvando configurações...');
    try {
      await apiPatch('/settings', cleanUpdates);
      toast.success('Configurações salvas com sucesso!', { id: toastId });
    } catch (error: any) {
      console.error('Error saving settings:', error);
      toast.error('Erro ao salvar: ' + (error?.message || 'Verifique permissões'), { id: toastId });
    }
  };

  const ensureDriveToken = async (): Promise<string | null> => {
    const token = await fetchGoogleAccessToken().catch((e) => {
      toast.error(e instanceof Error ? e.message : 'Erro ao acessar a conta Google.');
      return undefined;
    });
    if (token === undefined) return null;
    if (!token) {
      toast.info('Conecte sua conta Google para usar o Drive. Após autorizar, a página será recarregada.');
      openGoogleAuth();
      return null;
    }
    return token;
  };

  const handleBackupToDrive = async () => {
    const token = await ensureDriveToken();
    if (!token) return;

    const toastId = toast.loading('Gerando backup no Google Drive...');
    try {
      const backupData = {
        products,
        categories,
        transactions: transactions.slice(0, 100), // Only last 100 transactions for size
        backupDate: new Date().toISOString(),
        storeName: settings.storeName
      };

      const fileName = `backup_estoque_${new Date().toISOString().split('T')[0]}_${Date.now()}.json`;
      await createBackupFile(token, fileName, JSON.stringify(backupData, null, 2));

      toast.success('Backup realizado com sucesso no Google Drive!', { id: toastId });
    } catch (error) {
      console.error('Drive Backup Error:', error);
      toast.error('Erro ao realizar backup no Google Drive. Se persistir, reconecte sua conta Google.', { id: toastId });
    }
  };

  const handleRestoreFromDrive = async () => {
    const token = await ensureDriveToken();
    if (!token) return;

    const toastId = toast.loading('Buscando backups...');
    try {
      const files = await listBackups(token);
      if (files.length === 0) {
        toast.error('Nenhum backup encontrado no Google Drive.', { id: toastId });
        return;
      }

      // Sort by name descending (assuming timestamp in name)
      const latestFile = files.sort((a, b) => b.name.localeCompare(a.name))[0];
      toast.loading(`Restaurando: ${latestFile.name}...`, { id: toastId });

      const backupData = JSON.parse(await getFileContent(token, latestFile.id));
      // Restaura produtos e categorias (upsert por id), igual ao comportamento anterior.
      await apiPost('/backups/restore', {
        products: Array.isArray(backupData.products) ? backupData.products : [],
        categories: Array.isArray(backupData.categories) ? backupData.categories : [],
      });

      toast.success('Backup restaurado com sucesso!', { id: toastId });
    } catch (error) {
      console.error('Drive Restore Error:', error);
      toast.error(error instanceof Error && error.message ? error.message : 'Erro ao restaurar backup.', { id: toastId });
    }
  };

  return (
    <AppContext.Provider value={{
      user,
      profile,
      products,
      transactions,
      notifications,
      categories,
      services,
      serviceOrders,
      allUsers,
      users: allUsers,
      loading,
      dataReady: !isApproved || dataLoaded,
      isAdmin,
      isEditor,
      isViewer,
      canManageInventory,
      canManageOS,
      canManageUsers,
      canViewReports,
      canPerformTransactions,
      canViewInventory,
      canViewOS,
      canCheckin,
      canApproveOS,
      isExternalBase: !!profile?.workspace?.external,
      addOnly: !!profile?.workspace?.external && !isSuperAdmin,
      noBase,
      openMotoOS: (n: Notification) => openMotoOSRef.current(n),
      loginEmail,
      handleLogout,
      refreshProfile: loadSession,
      isSuperAdmin,
      workspaces,
      switchWorkspace,
      markNotificationAsRead,
      addProduct: addProductAction,
      updateProduct: updateProductAction,
      deleteProduct: deleteProductAction,
      addCategory: addCategoryAction,
      updateCategory: updateCategoryAction,
      deleteCategory: deleteCategoryAction,
      addServiceOrder: addServiceOrderAction,
      updateServiceOrder: updateServiceOrderAction,
      deleteServiceOrder: deleteServiceOrderAction,
      bulkAddProducts: bulkAddProductsAction,
      bulkUpdateProducts: bulkUpdateProductsAction,
      updateUserRole: updateUserRoleAction,
      updateUserPermissions: updateUserPermissionsAction,
      updateUserRoleAndPermissions: updateUserRoleAndPermissionsAction,
      approveUser: approveUserAction,
      denyUser: denyUserAction,
      deleteUser: deleteUserAction,
      addUserByEmail: addUserByEmailAction,
      registerTransaction: registerTransactionAction,
      themePreference,
      setThemePreference,
      darkMode,
      setDarkMode,
      toggleDarkMode,
      activeTab,
      setActiveTab,
      inventoryLowStockFilter,
      setInventoryLowStockFilter,
      isMonitorMode,
      setIsMonitorMode,
      toggleMonitorMode,
      settings,
      updateSettings: updateSettingsAction,
      playLowStockAlertSound: () => soundManager.playLowStockChime(),
      handleBackupToDrive,
      handleRestoreFromDrive
    }}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within AppProvider');
  return context;
};
