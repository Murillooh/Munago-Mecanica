import type { MotoEvent, MotoItem, MotoStatus } from '../services/motoFlow.js';
import {
  pgTable, text, integer, numeric, boolean, timestamp, jsonb, index, uniqueIndex, pgEnum, primaryKey,
} from 'drizzle-orm/pg-core';

export const roleEnum = pgEnum('role', ['admin', 'editor', 'viewer']);
export const userStatusEnum = pgEnum('user_status', ['pending', 'approved', 'denied']);
export const productStatusEnum = pgEnum('product_status', ['ativo', 'inativo']);
export const txTypeEnum = pgEnum('tx_type', ['in', 'out']);
export const osStatusEnum = pgEnum('os_status', ['draft', 'in_progress', 'completed', 'paid']);
export const accessReqStatusEnum = pgEnum('access_req_status', ['pending', 'approved', 'rejected']);

const money = (name: string) => numeric(name, { precision: 12, scale: 2, mode: 'number' });
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export interface Permissions {
  canManageInventory: boolean;
  canManageOS: boolean;
  canManageUsers: boolean;
  canViewReports: boolean;
  canPerformTransactions: boolean;
  /** Registra a chegada da moto (check-list). */
  canCheckin: boolean;
  /** Aprova/recusa OS (CS). */
  canApproveOS: boolean;
}

/** Oficina (tenant). Todo dado operacional pertence a uma; usuários enxergam só a sua. */
export const workspaces = pgTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Oficina de fora da empresa: sem Front nem Estoque; o mecânico faz a entrada e a entrega da moto. */
  external: boolean('external').notNull().default(false),
  createdAt: createdAt(),
});

/**
 * Área reservada (criada pela migração 0005) onde ficam os cadastros novos até um admin
 * colocá-los numa oficina. Não é uma oficina: não aparece em listas nem recebe dados.
 */
export const UNASSIGNED_WORKSPACE = 'unassigned';

const workspaceId = () => text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' });

/** Obsoleto: cada Base agora é um workspace isolado. Tabela mantida só porque as migrações só acrescentam. */
export const units = pgTable('units', {
  id: text('id').primaryKey(),
  workspaceId: workspaceId(),
  name: text('name').notNull(),
  kind: text('kind').$type<'base' | 'cd'>().notNull().default('base'),
  /** Franqueado da unidade: quem autoriza as manutenções (e-mail / WhatsApp). */
  franchiseeName: text('franchisee_name'),
  franchiseeEmail: text('franchisee_email'),
  franchiseePhone: text('franchisee_phone'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('units_workspace_name_uq').on(t.workspaceId, t.name)]);

export const users = pgTable('users', {
  id: text('id').primaryKey(), // Cognito sub (ou UID Firebase antes do primeiro login pós-migração)
  workspaceId: workspaceId(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  role: roleEnum('role').notNull().default('viewer'),
  status: userStatusEnum('status').notNull().default('pending'),
  /** Permissões personalizadas por cima do perfil/cargo (pode faltar chave). */
  permissions: jsonb('permissions').$type<Partial<Permissions>>(),
  /** Perfil de acesso (server/auth/profiles.ts); nulo = usuário antigo, vale o cargo. */
  profile: text('profile'),
  unitId: text('unit_id').references(() => units.id, { onDelete: 'set null' }),
  photoUrl: text('photo_url'),
  legacyFirebaseUid: text('legacy_firebase_uid'),
  /** Pedido feito no 1º acesso (enquanto aguarda): entrar numa Base da empresa... */
  requestedWorkspaceId: text('requested_workspace_id').references(() => workspaces.id, { onDelete: 'set null' }),
  /** ...ou cadastrar a própria oficina externa com este nome. */
  requestedWorkshopName: text('requested_workshop_name'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('users_email_uq').on(t.email), index('users_workspace_idx').on(t.workspaceId)]);

/** Bases extras que a pessoa pode abrir além da própria (ex.: CS atendendo oficinas externas). */
export const workspaceAccess = pgTable('workspace_access', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  workspaceId: workspaceId(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.workspaceId] })]);

export const categories = pgTable('categories', {
  id: text('id').primaryKey(),
  workspaceId: workspaceId(),
  name: text('name').notNull(),
  description: text('description'),
  imageUrl: text('image_url'),
  aiSuggestion: text('ai_suggestion'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('categories_workspace_name_uq').on(t.workspaceId, t.name)]);

export const products = pgTable('products', {
  id: text('id').primaryKey(),
  workspaceId: workspaceId(),
  sku: text('sku'),
  name: text('name').notNull(),
  description: text('description'),
  category: text('category'), // nome da categoria, igual ao modelo atual
  price: money('price'),
  laborCost: money('labor_cost'),
  quantity: integer('quantity').notNull().default(0),
  minQuantity: integer('min_quantity').notNull().default(0),
  status: productStatusEnum('status').notNull().default('ativo'),
  imageUrl: text('image_url'),
  observation: text('observation'),
  expirationDate: text('expiration_date'),
  batch: text('batch'),
  supplier: text('supplier'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index('products_name_idx').on(t.workspaceId, t.name),
  index('products_category_idx').on(t.workspaceId, t.category),
]);

// Sem FK para products: histórico sobrevive à exclusão do produto.
export const transactions = pgTable('transactions', {
  id: text('id').primaryKey(),
  workspaceId: workspaceId(),
  productId: text('product_id').notNull(),
  productName: text('product_name').notNull(),
  type: txTypeEnum('type').notNull(),
  quantity: integer('quantity').notNull(),
  reason: text('reason'),
  userId: text('user_id').notNull(),
  userName: text('user_name').notNull(),
  timestamp: timestamp('timestamp', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('tx_timestamp_idx').on(t.workspaceId, t.timestamp), index('tx_product_idx').on(t.productId)]);

export interface ServiceOrderItem {
  productId: string;
  name: string;
  quantity: number;
  price: number;
  laborCost: number;
  total: number;
  observation?: string;
}

export type RepasseType = 'fixed' | 'percent';
export type MaintenanceType = 'corretiva' | 'preventiva';

/** Serviço como entrou na OS: preço e repasse copiados do catálogo na hora (mudar o catálogo não altera a OS). */
export interface ServiceOrderService {
  serviceId: string;
  name: string;
  price: number;
  quantity: number;
  repasseType: RepasseType;
  repasseValue: number;
  /** Repasse da linha (todas as unidades) para a empresa. */
  repasseAmount: number;
}

/** Catálogo de serviços da oficina, com o repasse que vai para a empresa. */
export const services = pgTable('services', {
  id: text('id').primaryKey(),
  workspaceId: workspaceId(),
  name: text('name').notNull(),
  price: money('price').notNull().default(0),
  repasseType: text('repasse_type').$type<RepasseType>().notNull().default('fixed'),
  repasseValue: money('repasse_value').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('services_workspace_idx').on(t.workspaceId, t.name)]);

export const serviceOrders = pgTable('service_orders', {
  id: text('id').primaryKey(),
  workspaceId: workspaceId(),
  customerName: text('customer_name').notNull(),
  customerPhone: text('customer_phone'),
  vehicleModel: text('vehicle_model'),
  vehiclePlate: text('vehicle_plate'),
  items: jsonb('items').$type<ServiceOrderItem[]>().notNull().default([]),
  serviceItems: jsonb('service_items').$type<ServiceOrderService[]>().notNull().default([]),
  /** Soma dos repasses dos serviços: vai para a empresa quando a OS é paga. */
  repasseAmount: money('repasse_amount').notNull().default(0),
  generalLaborCost: money('general_labor_cost').notNull().default(0),
  totalLaborCost: money('total_labor_cost').notNull().default(0),
  totalPartsCost: money('total_parts_cost').notNull().default(0),
  totalAmount: money('total_amount').notNull().default(0),
  status: osStatusEnum('status').notNull().default('draft'),
  maintenanceType: text('maintenance_type').$type<MaintenanceType>().notNull().default('corretiva'),
  scheduledDate: text('scheduled_date').notNull(),
  completionDate: text('completion_date'),
  observations: text('observations'),
  // Repasse congelado no pagamento (status 'paid'); nulos enquanto a OS não está paga.
  companySharePercent: numeric('company_share_percent', { precision: 5, scale: 2, mode: 'number' }),
  companyAmount: money('company_amount'),
  workshopAmount: money('workshop_amount'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  // Cobrança no Asaas (rota /service-orders/:id/charge); o webhook acha a OS pelo id.
  asaasPaymentId: text('asaas_payment_id'),
  paymentUrl: text('payment_url'),
  createdBy: text('created_by').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index('os_created_idx').on(t.workspaceId, t.createdAt), index('os_paid_idx').on(t.paidAt),
  uniqueIndex('os_asaas_payment_uq').on(t.asaasPaymentId),
]);

/** Fotos da entrada da moto (data URL JPEG comprimida no navegador). */
export interface MotoCheckinPhotos {
  front?: string;
  back?: string;
  left?: string;
  right?: string;
  /** Painel mostrando a quilometragem. */
  odometer?: string;
  /** Fotos extras (avarias, detalhes). */
  extra?: string[];
  /** Fotos que o mecânico tira ao finalizar a manutenção. */
  final?: string[];
  /** Comprovante da autorização do franqueado (print/PDF do e-mail de resposta). */
  authProof?: { name: string; url: string };
}

/** Check-list de recebimento da moto: o que chegou e em que estado, antes de abrir a OS. */
export const motoCheckins = pgTable('moto_checkins', {
  id: text('id').primaryKey(),
  workspaceId: workspaceId(),
  plate: text('plate').notNull(),
  model: text('model').notNull(),
  /** Nome da unidade na hora do registro. */
  unit: text('unit'),
  unitId: text('unit_id').references(() => units.id, { onDelete: 'set null' }),
  km: integer('km').notNull(),
  photos: jsonb('photos').$type<MotoCheckinPhotos>().notNull().default({}),
  notes: text('notes'),
  /** Locatário: dono da moto, a quem ela é entregue no fim. */
  customerName: text('customer_name'),
  customerPhone: text('customer_phone'),
  /** Franquia (locadora) dona da moto, informada pelo Front. */
  franchiseName: text('franchise_name'),
  /** Etapa do fluxo (server/services/motoFlow.ts). */
  status: text('status').$type<MotoStatus>().notNull().default('recebida'),
  /** O que o mecânico pediu (e o estoque conferiu). */
  items: jsonb('items').$type<MotoItem[]>().notNull().default([]),
  /** Linha do tempo: cada passo com quem fez e quando. */
  events: jsonb('events').$type<MotoEvent[]>().notNull().default([]),
  /** Tempo que o mecânico estimou para o serviço (o prazo do cronômetro). */
  estimatedMinutes: integer('estimated_minutes'),
  /** Cronômetro da manutenção. */
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  createdBy: text('created_by').notNull(),
  createdByName: text('created_by_name').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('moto_checkins_workspace_idx').on(t.workspaceId, t.createdAt)]);

export const notifications = pgTable('notifications', {
  id: text('id').primaryKey(),
  workspaceId: workspaceId(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  productId: text('product_id'),
  type: text('type').notNull().default('low_stock'),
  /** Aviso dirigido: só quem tem esta permissão (ex.: canApproveOS = CS) recebe. Nulo = quem cuida de estoque/OS. */
  target: text('target'),
  /** Unidade do aviso: quem é de uma unidade só recebe os dela. */
  unitId: text('unit_id'),
  /** OS da moto a que o aviso se refere (botão "Abrir"). */
  refId: text('ref_id'),
  read: boolean('read').notNull().default(false),
  timestamp: timestamp('timestamp', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('notif_unread_idx').on(t.productId, t.read, t.type),
  index('notif_workspace_idx').on(t.workspaceId, t.timestamp),
]);

export const settings = pgTable('settings', {
  id: text('id').primaryKey(), // id da oficina (workspaces.id)
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: updatedAt(),
});

export const accessRequests = pgTable('access_requests', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  workshopName: text('workshop_name').notNull(),
  phone: text('phone'),
  message: text('message'),
  status: accessReqStatusEnum('status').notNull().default('pending'),
  timestamp: timestamp('timestamp', { withTimezone: true }).notNull().defaultNow(),
});

export const aiSearches = pgTable('ai_searches', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  query: text('query').notNull(),
  response: text('response').notNull(),
  metadata: jsonb('metadata'),
  timestamp: timestamp('timestamp', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('ai_user_idx').on(t.userId, t.timestamp)]);

export const backups = pgTable('backups', {
  id: text('id').primaryKey(),
  workspaceId: workspaceId(),
  productCount: integer('product_count').notNull(),
  transactionCount: integer('transaction_count').notNull(),
  categoryCount: integer('category_count').notNull(),
  serviceOrderCount: integer('service_order_count').notNull(),
  data: jsonb('data').notNull(),
  timestamp: timestamp('timestamp', { withTimezone: true }).notNull().defaultNow(),
});

/** Conta Google conectada (Drive/Planilhas) por usuário. `tokens` é JSON cifrado (AES-256-GCM), nunca vai ao navegador. */
export const googleConnections = pgTable('google_connections', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  tokens: text('tokens').notNull(),
  scope: text('scope'),
  updatedAt: updatedAt(),
});

// ---- Manutenção terceirizada: oficinas parceiras, tabela de preços e OS enviadas a elas ----

export const outsourcedOrderStatusEnum = pgEnum('outsourced_order_status', [
  'ORCAMENTO', 'AGUARDANDO_APROVACAO', 'APROVADA', 'EM_EXECUCAO', 'CONCLUIDA', 'REPROVADA', 'CANCELADA',
]);
export const outsourcedItemTypeEnum = pgEnum('outsourced_item_type', ['PECA', 'SERVICO']);
const percent = (name: string) => numeric(name, { precision: 5, scale: 2, mode: 'number' });

/** Oficina parceira que faz manutenção para a Base. */
export const partnerWorkshops = pgTable('partner_workshops', {
  id: text('id').primaryKey(),
  workspaceId: workspaceId(), // unidade (Base)
  name: text('name').notNull(),
  cnpj: text('cnpj').notNull(),
  contactName: text('contact_name'),
  phone: text('phone'),
  email: text('email'),
  address: text('address'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('partner_workshops_cnpj_uq').on(t.workspaceId, t.cnpj)]);

/** Tabela de serviços combinada com a oficina: mão de obra e prazo. */
export const partnerServicePrices = pgTable('partner_service_prices', {
  id: text('id').primaryKey(),
  workshopId: text('workshop_id').notNull().references(() => partnerWorkshops.id, { onDelete: 'cascade' }),
  description: text('description').notNull(),
  laborValue: money('labor_value').notNull(),
  leadTimeDays: integer('lead_time_days').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('partner_service_prices_uq').on(t.workshopId, t.description)]);

/** Peça com valor negociado para a manutenção terceirizada. */
export const partnerParts = pgTable('partner_parts', {
  id: text('id').primaryKey(),
  workspaceId: workspaceId(),
  code: text('code').notNull(),
  description: text('description').notNull(),
  supplier: text('supplier'),
  negotiatedValue: money('negotiated_value').notNull(),
  active: boolean('active').notNull().default(true),
}, (t) => [uniqueIndex('partner_parts_code_uq').on(t.workspaceId, t.code)]);

/** OS enviada à oficina parceira: orçamento, aprovação, execução e custo com margem. */
export const outsourcedOrders = pgTable('outsourced_orders', {
  id: text('id').primaryKey(),
  number: integer('number').notNull().generatedAlwaysAsIdentity(),
  workspaceId: workspaceId(), // unidade (Base)
  // Sem cadastro de veículo no sistema: a moto é identificada pela placa.
  plate: text('plate').notNull(),
  workshopId: text('workshop_id').notNull().references(() => partnerWorkshops.id, { onDelete: 'restrict' }),
  status: outsourcedOrderStatusEnum('status').notNull().default('ORCAMENTO'),
  enteredAt: timestamp('entered_at', { withTimezone: true }).notNull().defaultNow(),
  expectedAt: timestamp('expected_at', { withTimezone: true }),
  leftAt: timestamp('left_at', { withTimezone: true }),
  partsValue: money('parts_value').notNull().default(0),
  laborValue: money('labor_value').notNull().default(0),
  totalCost: money('total_cost').notNull().default(0),
  marginPercent: percent('margin_percent').notNull().default(20),
  marginValue: money('margin_value').notNull().default(0),
  finalValue: money('final_value').notNull().default(0),
  notes: text('notes'),
  approvedById: text('approved_by_id').references(() => users.id, { onDelete: 'set null' }),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex('outsourced_orders_number_uq').on(t.number),
  index('outsourced_orders_workspace_idx').on(t.workspaceId),
]);

/** Item da OS terceirizada: peça ou serviço da tabela. */
export const outsourcedOrderItems = pgTable('outsourced_order_items', {
  id: text('id').primaryKey(),
  orderId: text('order_id').notNull().references(() => outsourcedOrders.id, { onDelete: 'cascade' }),
  type: outsourcedItemTypeEnum('type').notNull(),
  partId: text('part_id').references(() => partnerParts.id, { onDelete: 'set null' }),
  servicePriceId: text('service_price_id').references(() => partnerServicePrices.id, { onDelete: 'set null' }),
  description: text('description').notNull(),
  quantity: integer('quantity').notNull().default(1),
  unitValue: money('unit_value').notNull(),
  totalValue: money('total_value').notNull(),
}, (t) => [index('outsourced_order_items_order_idx').on(t.orderId)]);

/** Configuração da manutenção terceirizada, uma por Base (id = workspaces.id). */
export const maintenanceSettings = pgTable('maintenance_settings', {
  id: text('id').primaryKey().references(() => workspaces.id, { onDelete: 'cascade' }),
  defaultMarginPercent: percent('default_margin_percent').notNull().default(20),
  /** Diária líquida da locação: custo de cada dia com a moto parada. */
  netDailyRentalValue: money('net_daily_rental_value').notNull().default(0),
});
