import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { serviceOrders, services, type ServiceOrderService } from '../db/schema.js';
import type { DB } from '../db/client.js';
import type { ChangeBus } from '../realtime/events.js';
import { PAID_STATUSES } from '../services/asaas.js';
import { blockAddOnly, isAddOnly, requirePermission, ws } from '../auth/middleware.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { applyMovement } from '../services/stock.js';
import { NO_SPLIT, freezeSplit, serviceRepasse } from '../services/revenueSplit.js';
import { getSettings } from './settings.js';
import logger from '../utils/logger.js';
import { newId, type ApiDeps } from './deps.js';

const money = z.number().nonnegative();
const optText = (max: number) => z.string().max(max).nullish();

const itemInput = z.object({
  productId: z.string().min(1),
  name: z.string().min(1).max(200),
  quantity: z.number().int().positive(),
  price: money,
  laborCost: money.default(0),
  total: money,
  observation: z.string().max(1000).optional(),
});

const osFields = z.object({
  customerName: z.string().trim().min(1).max(200),
  customerPhone: optText(50),
  vehicleModel: optText(100),
  vehiclePlate: optText(20),
  items: z.array(itemInput).max(200),
  generalLaborCost: money,
  totalLaborCost: money,
  totalPartsCost: money,
  totalAmount: money,
  status: z.enum(['draft', 'in_progress', 'completed', 'paid']),
  maintenanceType: z.enum(['corretiva', 'preventiva']),
  scheduledDate: z.string().min(1).max(40),
  completionDate: optText(40),
  observations: optText(2000),
  // Só o id e a quantidade: preço e repasse vêm do catálogo da oficina (o navegador não define).
  serviceItems: z.array(z.object({ serviceId: z.string().min(1), quantity: z.number().int().positive().max(1000) })).max(100),
});

// Zod 4 aplica .default() mesmo dentro de .partial(): edição usa os campos sem default.
const osInput = osFields.extend({
  generalLaborCost: money.default(0),
  totalLaborCost: money.default(0),
  totalPartsCost: money.default(0),
  totalAmount: money.default(0),
  status: osFields.shape.status.default('draft'),
  maintenanceType: osFields.shape.maintenanceType.default('corretiva'),
  serviceItems: osFields.shape.serviceItems.default([]),
});

// Itens não mudam após criar: alterar exigiria estornar estoque.
const osPatch = osFields.omit({ items: true }).partial().strict();

const chargeInput = z.object({
  cpfCnpj: z.string().transform((v) => v.replace(/\D/g, '')).refine((v) => v.length === 11 || v.length === 14, 'Informe o CPF ou CNPJ do cliente.'),
});

/** Copia do catálogo da oficina preço e repasse de cada serviço pedido; serviço de outra oficina → 404. */
async function resolveServices(db: DB, workspaceId: string, wanted: { serviceId: string; quantity: number }[]) {
  if (wanted.length === 0) return { serviceItems: [] as ServiceOrderService[], repasseAmount: 0 };
  const catalog = await db.select().from(services)
    .where(and(eq(services.workspaceId, workspaceId), inArray(services.id, wanted.map((w) => w.serviceId))));
  const byId = new Map(catalog.map((s) => [s.id, s]));
  const serviceItems = wanted.map(({ serviceId, quantity }) => {
    const s = byId.get(serviceId);
    if (!s) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'Serviço não encontrado.');
    return {
      serviceId, name: s.name, price: s.price, quantity,
      repasseType: s.repasseType, repasseValue: s.repasseValue,
      repasseAmount: serviceRepasse(s.price, quantity, s.repasseType, s.repasseValue),
    };
  });
  const repasseAmount = Math.round(serviceItems.reduce((a, i) => a + i.repasseAmount * 100, 0)) / 100;
  return { serviceItems, repasseAmount };
}

/** Repasse da OS: soma dos serviços, nunca abaixo do mínimo (% do total) que o admin geral definiu para a oficina. */
const osRepasse = (servicesRepasse: number, totalAmount: number, minPercent = 0) =>
  Math.max(servicesRepasse, Math.round(totalAmount * minPercent) / 100);

const sumRepasse = (items: ServiceOrderService[]) => Math.round(items.reduce((a, i) => a + i.repasseAmount * 100, 0)) / 100;

/** Pagamento só pelo Asaas (webhook ou "Verificar"): assim o repasse sempre sai na divisão automática. */
const PAID_BY_ASAAS_ONLY = 'O pagamento é confirmado automaticamente quando o cliente paga pelo Asaas. Use "Cobrar" na OS.';

const checkTotal = (totalAmount: number, repasseAmount: number) => {
  if (totalAmount < repasseAmount) throw new ApiError(400, 'INVALID_TOTAL', 'O total da OS não pode ser menor que o repasse dos serviços.');
};

/**
 * Marca como paga a OS da cobrança, congelando o repasse. Idempotente.
 * `paidValue` vem da consulta ao Asaas (nunca do corpo do webhook): valor diferente do total da OS não baixa.
 */
export async function markServiceOrderPaid(db: DB, bus: ChangeBus, asaasPaymentId: string, paidValue: number) {
  const [os] = await db.select().from(serviceOrders).where(eq(serviceOrders.asaasPaymentId, asaasPaymentId));
  if (!os || os.status === 'paid') return;
  if (Math.round(paidValue * 100) !== Math.round(os.totalAmount * 100)) {
    logger.warn({ osId: os.id, asaasPaymentId, paidValue, totalAmount: os.totalAmount }, 'Asaas: valor pago diferente do total da OS; não marcada como paga');
    return;
  }
  await db.update(serviceOrders)
    .set({ status: 'paid', ...freezeSplit(os.totalAmount, os.repasseAmount), paidAt: new Date(), updatedAt: sql`now()` })
    .where(eq(serviceOrders.id, os.id));
  bus.emitChange(os.workspaceId, 'serviceOrders');
}

/** Webhook público do Asaas: autenticado pelo token configurado no painel (header asaas-access-token). */
export function createAsaasWebhookRouter({ db, bus, payments }: ApiDeps, token?: string) {
  const r = Router();
  r.post('/asaas/webhook', asyncHandler(async (req, res) => {
    const sent = req.get('asaas-access-token') ?? '';
    const ok = !!token && sent.length === token.length && timingSafeEqual(Buffer.from(sent), Buffer.from(token));
    if (!ok) return res.status(401).json({ error: 'Token inválido.', code: 'INVALID_TOKEN' });
    const { event, payment } = req.body ?? {};
    if (payments && ['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'].includes(event) && typeof payment?.id === 'string') {
      // Não confia no corpo: confirma status e valor direto no Asaas antes de baixar a OS.
      try {
        const charge = await payments.getCharge(payment.id);
        if (PAID_STATUSES.has(charge.status)) await markServiceOrderPaid(db, bus, payment.id, charge.value);
      } catch (err) {
        // Consulta ao Asaas falhou: 503 para o Asaas reenviar o evento (a tela "Verificar" também baixa).
        logger.error({ err: err instanceof Error ? err.message : err, paymentId: payment.id }, 'Asaas: webhook não confirmado');
        return res.status(503).json({ error: 'Tente novamente.', code: 'GATEWAY_UNAVAILABLE' });
      }
    }
    // 200 para eventos tratados ou ignorados: erro repetido faz o Asaas pausar a fila.
    res.json({ received: true });
  }));
  return r;
}

export function createServiceOrdersRouter({ db, bus, payments }: ApiDeps) {
  const r = Router();

  const mine = (workspaceId: string, id: string) => and(eq(serviceOrders.workspaceId, workspaceId), eq(serviceOrders.id, id));

  r.get('/service-orders', requirePermission(), asyncHandler(async (req, res) => {
    const limit = z.coerce.number().int().min(1).max(5000).default(1000).parse(req.query.limit);
    res.json(await db.select().from(serviceOrders).where(eq(serviceOrders.workspaceId, ws(req)))
      .orderBy(desc(serviceOrders.createdAt)).limit(limit));
  }));

  r.post('/service-orders', requirePermission('canManageOS'), asyncHandler(async (req, res) => {
    const { serviceItems: wanted, ...data } = osInput.parse(req.body);
    const user = req.user!;
    // Peça na OS comum sai do estoque na hora, sem aprovação: na mecânica parceira só pela OS da moto.
    if (data.items.length && isAddOnly(user)) throw new ApiError(403, 'ADD_ONLY', 'A peça só sai do estoque pela OS da moto autorizada pelo franqueado.');
    const workspaceId = ws(req);
    // Admin geral pode lançar manualmente para corrigir casos excepcionais.
    if (data.status === 'paid' && !user.isSuperAdmin) throw new ApiError(403, 'PAYMENT_VIA_ASAAS', PAID_BY_ASAAS_ONLY);
    const { allowNegativeStock, repasseMinPercent } = await getSettings(db, workspaceId);
    const { serviceItems, repasseAmount: servicesRepasse } = await resolveServices(db, workspaceId, wanted);
    checkTotal(data.totalAmount, servicesRepasse);
    const repasseAmount = osRepasse(servicesRepasse, data.totalAmount, repasseMinPercent);
    const id = newId();
    const reason = `Ordem de Serviço #${id.slice(-6).toUpperCase()}`;
    const split = data.status === 'paid' ? { ...freezeSplit(data.totalAmount, repasseAmount), paidAt: new Date() } : NO_SPLIT;

    const { row, notified } = await db.transaction(async (tx) => {
      const [row] = await tx.insert(serviceOrders)
        .values({ id, workspaceId, ...data, serviceItems, repasseAmount, ...split, createdBy: user.id }).returning();
      let notified = false;
      for (const item of data.items) {
        const m = await applyMovement(tx, {
          workspaceId,
          productId: item.productId, type: 'out', quantity: item.quantity, reason, userId: user.id, userName: user.name,
        }, allowNegativeStock);
        notified ||= m.notified;
      }
      return { row, notified };
    });

    bus.emitChange(ws(req), 'serviceOrders', 'products', 'transactions', ...(notified ? ['notifications' as const] : []));
    res.status(201).json(row);
  }));

  r.patch('/service-orders/:id', requirePermission('canManageOS'), asyncHandler(async (req, res) => {
    const parsed = osPatch.safeParse(req.body);
    if (!parsed.success) {
      if ('items' in (req.body ?? {})) {
        throw new ApiError(400, 'ITEMS_IMMUTABLE', 'Os itens da OS não podem ser alterados após a criação.');
      }
      throw parsed.error;
    }
    const { serviceItems: wanted, ...data } = parsed.data;
    const [current] = await db.select().from(serviceOrders).where(mine(ws(req), req.params.id));
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Ordem de serviço não encontrada.');
    // Entrar ou sair de "paga" só pelo Asaas (o admin geral pode corrigir manualmente).
    const statusChange = data.status !== undefined && data.status !== current.status;
    if (statusChange && (data.status === 'paid' || current.status === 'paid') && !req.user!.isSuperAdmin) {
      throw new ApiError(403, 'PAYMENT_VIA_ASAAS', current.status === 'paid'
        ? 'Esta OS foi paga pelo Asaas e não pode voltar de etapa.'
        : PAID_BY_ASAAS_ONLY);
    }
    // A cobrança no Asaas foi emitida com o valor e o split antigos.
    const charged = !!current.asaasPaymentId && current.status !== 'paid';
    if (charged && ((data.totalAmount !== undefined && data.totalAmount !== current.totalAmount) || wanted)) {
      throw new ApiError(409, 'CHARGE_EXISTS', 'Esta OS já tem cobrança emitida; valor e serviços não podem mudar.');
    }
    if (wanted && current.status === 'paid') {
      throw new ApiError(409, 'ALREADY_PAID', 'Os serviços de uma OS paga não podem mudar.');
    }

    const resolved = wanted ? await resolveServices(db, ws(req), wanted) : null;
    const servicesRepasse = resolved?.repasseAmount ?? sumRepasse(current.serviceItems);
    const totalAmount = data.totalAmount ?? current.totalAmount;
    // Só recalcula quando total ou serviços mudam, e nunca em OS paga ou com cobrança emitida
    // (o split do Asaas já saiu com o repasse antigo; o mínimo novo não vale retroativo).
    const amountsChanged = !!resolved || (data.totalAmount !== undefined && data.totalAmount !== current.totalAmount);
    const repasseAmount = amountsChanged && current.status !== 'paid' && !current.asaasPaymentId
      ? osRepasse(servicesRepasse, totalAmount, (await getSettings(db, ws(req))).repasseMinPercent)
      : current.repasseAmount;
    checkTotal(totalAmount, Math.max(servicesRepasse, repasseAmount));

    // Repasse: congelado ao virar 'paid' (mantido enquanto continuar paga); limpo se sair de 'paid'.
    const status = data.status ?? current.status;
    let split: Partial<typeof serviceOrders.$inferInsert> = NO_SPLIT;
    if (status === 'paid') {
      split = current.status === 'paid' ? {} : { ...freezeSplit(totalAmount, repasseAmount), paidAt: new Date() };
    }

    const [row] = await db.update(serviceOrders).set({ ...data, ...(resolved ? { serviceItems: resolved.serviceItems } : {}), repasseAmount, ...split, updatedAt: sql`now()` })
      .where(mine(ws(req), req.params.id)).returning();
    bus.emitChange(ws(req), 'serviceOrders');
    res.json(row);
  }));

  // ---- Cobrança no Asaas (split: parte da oficina vai para a carteira dela, o resto fica na empresa) ----

  const gateway = () => {
    if (!payments) throw new ApiError(503, 'PAYMENTS_DISABLED', 'Pagamentos não configurados (Asaas).');
    return payments;
  };

  const chargeView = async (os: typeof serviceOrders.$inferSelect, status: string) => ({
    status,
    paymentUrl: os.paymentUrl,
    pix: PAID_STATUSES.has(status) ? null : await gateway().getPixQrCode(os.asaasPaymentId!),
  });

  r.post('/service-orders/:id/charge', requirePermission('canManageOS'), asyncHandler(async (req, res) => {
    const { cpfCnpj } = chargeInput.parse(req.body);
    const [os] = await db.select().from(serviceOrders).where(mine(ws(req), req.params.id));
    if (!os) throw new ApiError(404, 'NOT_FOUND', 'Ordem de serviço não encontrada.');
    if (os.status === 'paid') throw new ApiError(409, 'ALREADY_PAID', 'Esta OS já está paga.');
    if (os.asaasPaymentId) return res.status(201).json(await chargeView(os, (await gateway().getCharge(os.asaasPaymentId)).status));
    if (!(os.totalAmount > 0)) throw new ApiError(400, 'INVALID_AMOUNT', 'A OS precisa ter valor para ser cobrada.');

    const settings = await getSettings(db, ws(req));
    // Parte da oficina em % do total (o Asaas aplica sobre o líquido: a taxa fica dividida na mesma proporção).
    const workshopPercent = 100 - freezeSplit(os.totalAmount, os.repasseAmount).companySharePercent;
    if (workshopPercent > 0 && !settings.asaasWalletId) {
      throw new ApiError(400, 'WALLET_MISSING', 'A carteira Asaas da mecânica ainda não foi cadastrada. Peça à LocAgora para cadastrar antes de cobrar.');
    }
    const charge = await gateway().createCharge({
      customerName: os.customerName,
      cpfCnpj,
      phone: os.customerPhone,
      value: os.totalAmount,
      description: `${settings.storeName} · OS #${os.id.slice(-6).toUpperCase()}`,
      externalReference: os.id,
      split: workshopPercent > 0 ? { walletId: settings.asaasWalletId!, percent: workshopPercent } : undefined,
    });
    const [row] = await db.update(serviceOrders).set({ asaasPaymentId: charge.id, paymentUrl: charge.invoiceUrl, updatedAt: sql`now()` })
      .where(mine(ws(req), os.id)).returning();
    bus.emitChange(ws(req), 'serviceOrders');
    res.status(201).json(await chargeView(row, 'PENDING'));
  }));

  /** Consulta o Asaas; se já recebeu, marca a OS como paga (cobre webhook atrasado ou ambiente local). */
  r.get('/service-orders/:id/charge', requirePermission(), asyncHandler(async (req, res) => {
    const [os] = await db.select().from(serviceOrders).where(mine(ws(req), req.params.id));
    if (!os?.asaasPaymentId) throw new ApiError(404, 'NOT_FOUND', 'Esta OS não tem cobrança.');
    const { status, value } = await gateway().getCharge(os.asaasPaymentId);
    if (PAID_STATUSES.has(status)) await markServiceOrderPaid(db, bus, os.asaasPaymentId, value);
    res.json(await chargeView(os, status));
  }));

  // Igual ao comportamento atual: excluir não devolve estoque.
  r.delete('/service-orders/:id', requirePermission('canManageOS'), blockAddOnly(), asyncHandler(async (req, res) => {
    await db.delete(serviceOrders).where(mine(ws(req), req.params.id));
    bus.emitChange(ws(req), 'serviceOrders');
    res.status(204).end();
  }));

  return r;
}
