import { Router, type Request } from 'express';
import { z } from 'zod';
import { and, asc, desc, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import {
  maintenanceSettings, outsourcedOrderItems, outsourcedOrders, partnerParts, partnerServicePrices, partnerWorkshops,
} from '../db/schema.js';
import { blockAddOnly, effectivePermissions, requirePermission, ws } from '../auth/middleware.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import {
  OUTSOURCED_FLOW, computeIndicators, computeTotals, itemTotal, type OutsourcedAction,
} from '../services/outsourcedMaintenance.js';
import { newId, type ApiDeps, type Tx } from './deps.js';

const isUnique = (e: unknown) =>
  (e as { code?: string })?.code === '23505' || (e as { cause?: { code?: string } })?.cause?.code === '23505';

const money = z.number().nonnegative().max(10_000_000);
const optText = (max: number) => z.string().trim().max(max).optional().nullable();
const date = z.coerce.date();

const workshopInput = z.object({
  name: z.string().trim().min(1).max(200),
  cnpj: z.string().trim().regex(/^\d{14}$|^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/, 'CNPJ inválido.'),
  contactName: optText(200),
  phone: optText(30),
  email: z.string().trim().email().max(200).optional().nullable(),
  address: optText(500),
});

/** CNPJ guardado só com dígitos, para o índice único pegar "12.345..." e "12345..." como o mesmo. */
const parseWorkshop = (body: unknown) => {
  const d = workshopInput.parse(body);
  return { ...d, cnpj: d.cnpj.replace(/\D/g, '') };
};

const serviceInput = z.object({
  description: z.string().trim().min(1).max(200),
  laborValue: money,
  leadTimeDays: z.number().int().min(0).max(365),
  active: z.boolean().optional(),
});

const partInput = z.object({
  code: z.string().trim().min(1).max(60),
  description: z.string().trim().min(1).max(200),
  supplier: optText(200),
  negotiatedValue: money,
  active: z.boolean().optional(),
});

const itemInput = z.object({
  type: z.enum(['PECA', 'SERVICO']),
  partId: z.string().optional(),
  servicePriceId: z.string().optional(),
  description: z.string().trim().max(200).optional(),
  quantity: z.number().int().positive().max(999),
  unitValue: money.optional(),
});

const orderInput = z.object({
  plate: z.string().trim().toUpperCase().min(3).max(10),
  workshopId: z.string().min(1),
  enteredAt: date.optional(),
  expectedAt: date.optional().nullable(),
  marginPercent: z.number().min(0).max(100).optional(),
  notes: optText(2000),
  items: z.array(itemInput).max(100).default([]),
});

const orderFilters = z.object({
  status: z.enum(['ORCAMENTO', 'AGUARDANDO_APROVACAO', 'APROVADA', 'EM_EXECUCAO', 'CONCLUIDA', 'REPROVADA', 'CANCELADA']).optional(),
  oficina: z.string().optional(),
  inicio: date.optional(),
  fim: date.optional(),
});

const settingsInput = z.object({
  defaultMarginPercent: z.number().min(0).max(100),
  netDailyRentalValue: money,
});

/**
 * Manutenção terceirizada (/manutencao): oficinas parceiras, tabela de serviços, peças, OS e indicadores.
 * Tudo fica na Base ativa (ws(req)); a regra de negócio está em services/outsourcedMaintenance.ts.
 */
export function createOutsourcedMaintenanceRouter({ db, bus }: ApiDeps) {
  const r = Router();
  const read = requirePermission();
  const manage = requirePermission('canManageOS');
  const changed = (req: Request) => bus.emitChange(ws(req), 'maintenance');

  const workshopOf = async (req: Request, id: string, tx: Pick<Tx, 'select'> = db) => {
    const [w] = await tx.select().from(partnerWorkshops).where(and(eq(partnerWorkshops.workspaceId, ws(req)), eq(partnerWorkshops.id, id)));
    if (!w) throw new ApiError(404, 'NOT_FOUND', 'Oficina não encontrada.');
    return w;
  };

  async function settingsOf(workspaceId: string, tx: Pick<Tx, 'select'> = db) {
    const [s] = await tx.select().from(maintenanceSettings).where(eq(maintenanceSettings.id, workspaceId));
    return s ?? { id: workspaceId, defaultMarginPercent: 20, netDailyRentalValue: 0 };
  }

  // ---- Oficinas parceiras

  r.get('/manutencao/oficinas', read, asyncHandler(async (req, res) => {
    res.json(await db.select().from(partnerWorkshops).where(eq(partnerWorkshops.workspaceId, ws(req))).orderBy(asc(partnerWorkshops.name)));
  }));

  r.post('/manutencao/oficinas', manage, asyncHandler(async (req, res) => {
    const data = parseWorkshop(req.body);
    try {
      const [row] = await db.insert(partnerWorkshops).values({ id: newId(), workspaceId: ws(req), ...data }).returning();
      changed(req);
      res.status(201).json(row);
    } catch (e) {
      if (isUnique(e)) throw new ApiError(409, 'DUPLICATE_CNPJ', 'Já existe uma oficina com este CNPJ.');
      throw e;
    }
  }));

  r.get('/manutencao/oficinas/:id', read, asyncHandler(async (req, res) => {
    const w = await workshopOf(req, req.params.id);
    const services = await db.select().from(partnerServicePrices).where(eq(partnerServicePrices.workshopId, w.id)).orderBy(asc(partnerServicePrices.description));
    res.json({ ...w, services });
  }));

  r.put('/manutencao/oficinas/:id', manage, asyncHandler(async (req, res) => {
    const data = parseWorkshop(req.body);
    const w = await workshopOf(req, req.params.id);
    try {
      const [row] = await db.update(partnerWorkshops).set({ ...data, updatedAt: sql`now()` }).where(eq(partnerWorkshops.id, w.id)).returning();
      changed(req);
      res.json(row);
    } catch (e) {
      if (isUnique(e)) throw new ApiError(409, 'DUPLICATE_CNPJ', 'Já existe uma oficina com este CNPJ.');
      throw e;
    }
  }));

  r.patch('/manutencao/oficinas/:id/status', manage, asyncHandler(async (req, res) => {
    const { active } = z.object({ active: z.boolean() }).parse(req.body);
    const w = await workshopOf(req, req.params.id);
    const [row] = await db.update(partnerWorkshops).set({ active, updatedAt: sql`now()` }).where(eq(partnerWorkshops.id, w.id)).returning();
    changed(req);
    res.json(row);
  }));

  // ---- Tabela de serviços da oficina

  const serviceOf = async (req: Request, id: string) => {
    const [row] = await db.select({ s: partnerServicePrices }).from(partnerServicePrices)
      .innerJoin(partnerWorkshops, eq(partnerWorkshops.id, partnerServicePrices.workshopId))
      .where(and(eq(partnerServicePrices.id, id), eq(partnerWorkshops.workspaceId, ws(req))));
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Serviço não encontrado.');
    return row.s;
  };
  const duplicateService = () => new ApiError(409, 'DUPLICATE_SERVICE', 'Esta oficina já tem um serviço com essa descrição.');

  r.get('/manutencao/oficinas/:id/servicos', read, asyncHandler(async (req, res) => {
    const w = await workshopOf(req, req.params.id);
    res.json(await db.select().from(partnerServicePrices).where(eq(partnerServicePrices.workshopId, w.id)).orderBy(asc(partnerServicePrices.description)));
  }));

  r.post('/manutencao/oficinas/:id/servicos', manage, asyncHandler(async (req, res) => {
    const data = serviceInput.parse(req.body);
    const w = await workshopOf(req, req.params.id);
    try {
      const [row] = await db.insert(partnerServicePrices).values({ id: newId(), workshopId: w.id, ...data }).returning();
      changed(req);
      res.status(201).json(row);
    } catch (e) {
      if (isUnique(e)) throw duplicateService();
      throw e;
    }
  }));

  r.put('/manutencao/servicos/:id', manage, asyncHandler(async (req, res) => {
    const data = serviceInput.parse(req.body);
    const s = await serviceOf(req, req.params.id);
    try {
      const [row] = await db.update(partnerServicePrices).set({ ...data, updatedAt: sql`now()` }).where(eq(partnerServicePrices.id, s.id)).returning();
      changed(req);
      res.json(row);
    } catch (e) {
      if (isUnique(e)) throw duplicateService();
      throw e;
    }
  }));

  r.delete('/manutencao/servicos/:id', manage, blockAddOnly(), asyncHandler(async (req, res) => {
    const s = await serviceOf(req, req.params.id);
    // Itens de OS antigas guardam descrição e valor; o vínculo vira nulo (ON DELETE SET NULL).
    await db.delete(partnerServicePrices).where(eq(partnerServicePrices.id, s.id));
    changed(req);
    res.status(204).end();
  }));

  // ---- Peças

  const duplicatePart = () => new ApiError(409, 'DUPLICATE_PART', 'Já existe uma peça com este código.');

  r.get('/manutencao/pecas', read, asyncHandler(async (req, res) => {
    res.json(await db.select().from(partnerParts).where(eq(partnerParts.workspaceId, ws(req))).orderBy(asc(partnerParts.description)));
  }));

  r.post('/manutencao/pecas', manage, asyncHandler(async (req, res) => {
    const data = partInput.parse(req.body);
    try {
      const [row] = await db.insert(partnerParts).values({ id: newId(), workspaceId: ws(req), ...data }).returning();
      changed(req);
      res.status(201).json(row);
    } catch (e) {
      if (isUnique(e)) throw duplicatePart();
      throw e;
    }
  }));

  r.put('/manutencao/pecas/:id', manage, asyncHandler(async (req, res) => {
    const data = partInput.parse(req.body);
    try {
      const [row] = await db.update(partnerParts).set(data)
        .where(and(eq(partnerParts.workspaceId, ws(req)), eq(partnerParts.id, req.params.id))).returning();
      if (!row) throw new ApiError(404, 'NOT_FOUND', 'Peça não encontrada.');
      changed(req);
      res.json(row);
    } catch (e) {
      if (isUnique(e)) throw duplicatePart();
      throw e;
    }
  }));

  // ---- OS terceirizadas

  const orderWhere = (req: Request, id: string) => and(eq(outsourcedOrders.workspaceId, ws(req)), eq(outsourcedOrders.id, id));

  /**
   * Monta os itens com valor vindo do cadastro: peça pelo valor negociado, serviço pela tabela da oficina.
   * Valor informado no item vale só quando não há peça/serviço vinculado (item avulso).
   */
  async function buildItems(tx: Tx, req: Request, workshopId: string, items: z.infer<typeof itemInput>[]) {
    const partIds = items.map((i) => i.partId).filter((x): x is string => !!x);
    const serviceIds = items.map((i) => i.servicePriceId).filter((x): x is string => !!x);
    const [parts, services] = await Promise.all([
      partIds.length
        ? tx.select().from(partnerParts).where(and(eq(partnerParts.workspaceId, ws(req)), inArray(partnerParts.id, partIds)))
        : Promise.resolve([]),
      serviceIds.length
        ? tx.select().from(partnerServicePrices).where(and(eq(partnerServicePrices.workshopId, workshopId), inArray(partnerServicePrices.id, serviceIds)))
        : Promise.resolve([]),
    ]);
    return items.map((i) => {
      const part = i.partId ? parts.find((p) => p.id === i.partId) : undefined;
      const service = i.servicePriceId ? services.find((s) => s.id === i.servicePriceId) : undefined;
      if (i.partId && !part) throw new ApiError(400, 'INVALID_ITEM', 'Peça não encontrada nesta Base.');
      if (i.servicePriceId && !service) throw new ApiError(400, 'INVALID_ITEM', 'Serviço não pertence à tabela desta oficina.');
      if (part && i.type !== 'PECA') throw new ApiError(400, 'INVALID_ITEM', 'Item com peça precisa ser do tipo PECA.');
      if (service && i.type !== 'SERVICO') throw new ApiError(400, 'INVALID_ITEM', 'Item com serviço precisa ser do tipo SERVICO.');
      const unitValue = part?.negotiatedValue ?? service?.laborValue ?? i.unitValue;
      const description = i.description || part?.description || service?.description;
      if (unitValue === undefined || !description) throw new ApiError(400, 'INVALID_ITEM', 'Item avulso precisa de descrição e valor.');
      const item = { type: i.type, quantity: i.quantity, unitValue };
      return { ...item, id: newId(), partId: part?.id ?? null, servicePriceId: service?.id ?? null, description, totalValue: itemTotal(item) };
    });
  }

  /** Grava itens e totais da OS (custo, margem e valor final recalculados no servidor). */
  async function saveOrder(tx: Tx, req: Request, orderId: string | null, input: z.infer<typeof orderInput>) {
    const workshop = await workshopOf(req, input.workshopId, tx);
    if (!workshop.active && !orderId) throw new ApiError(400, 'WORKSHOP_INACTIVE', 'Esta oficina está inativa.');
    const items = await buildItems(tx, req, workshop.id, input.items);
    const marginPercent = input.marginPercent ?? (await settingsOf(ws(req), tx)).defaultMarginPercent;
    const fields = {
      plate: input.plate,
      workshopId: workshop.id,
      ...(input.enteredAt ? { enteredAt: input.enteredAt } : {}),
      expectedAt: input.expectedAt ?? null,
      notes: input.notes ?? null,
      ...computeTotals(items, marginPercent),
    };
    let id = orderId;
    if (id) {
      // Só edita orçamento; o WHERE garante isso mesmo se alguém mudou o status ao mesmo tempo.
      const [row] = await tx.update(outsourcedOrders).set({ ...fields, updatedAt: sql`now()` })
        .where(and(orderWhere(req, id), eq(outsourcedOrders.status, 'ORCAMENTO'))).returning({ id: outsourcedOrders.id });
      if (!row) throw new ApiError(409, 'NOT_EDITABLE', 'Só é possível editar a OS em orçamento.');
      await tx.delete(outsourcedOrderItems).where(eq(outsourcedOrderItems.orderId, id));
    } else {
      id = newId();
      await tx.insert(outsourcedOrders).values({ id, workspaceId: ws(req), ...fields });
    }
    if (items.length) await tx.insert(outsourcedOrderItems).values(items.map((i) => ({ ...i, orderId: id! })));
    return id;
  }

  async function loadOrder(req: Request, id: string) {
    const [[order], items] = await Promise.all([
      db.select().from(outsourcedOrders).where(orderWhere(req, id)),
      db.select().from(outsourcedOrderItems).where(eq(outsourcedOrderItems.orderId, id)),
    ]);
    if (!order) throw new ApiError(404, 'NOT_FOUND', 'OS não encontrada.');
    return { ...order, items };
  }

  r.get('/manutencao/os', read, asyncHandler(async (req, res) => {
    const f = orderFilters.parse(req.query);
    const conds: SQL[] = [eq(outsourcedOrders.workspaceId, ws(req))];
    if (f.status) conds.push(eq(outsourcedOrders.status, f.status));
    if (f.oficina) conds.push(eq(outsourcedOrders.workshopId, f.oficina));
    if (f.inicio) conds.push(gte(outsourcedOrders.enteredAt, f.inicio));
    if (f.fim) conds.push(lte(outsourcedOrders.enteredAt, f.fim));
    res.json(await db.select().from(outsourcedOrders).where(and(...conds)).orderBy(desc(outsourcedOrders.number)).limit(500));
  }));

  r.post('/manutencao/os', manage, asyncHandler(async (req, res) => {
    const input = orderInput.parse(req.body);
    const id = await db.transaction((tx) => saveOrder(tx, req, null, input));
    changed(req);
    res.status(201).json(await loadOrder(req, id));
  }));

  r.get('/manutencao/os/:id', read, asyncHandler(async (req, res) => {
    res.json(await loadOrder(req, req.params.id));
  }));

  r.put('/manutencao/os/:id', manage, asyncHandler(async (req, res) => {
    const input = orderInput.parse(req.body);
    await loadOrder(req, req.params.id); // 404 antes do 409
    await db.transaction((tx) => saveOrder(tx, req, req.params.id, input));
    changed(req);
    res.json(await loadOrder(req, req.params.id));
  }));

  r.post('/manutencao/os/:id/:action', requirePermission(), asyncHandler(async (req, res) => {
    const action = req.params.action as OutsourcedAction;
    // hasOwn: "__proto__", "constructor" etc. não viram etapa.
    const step = Object.hasOwn(OUTSOURCED_FLOW, action) ? OUTSOURCED_FLOW[action] : undefined;
    if (!step) throw new ApiError(404, 'NOT_FOUND', 'Ação desconhecida.');
    if (!effectivePermissions(req.user!)[step.perm]) throw new ApiError(403, 'FORBIDDEN', 'Seu perfil não faz esta etapa.');
    const { observacao } = z.object({ observacao: optText(1000) }).parse(req.body ?? {});
    const current = await loadOrder(req, req.params.id);
    const wrongStep = () => new ApiError(409, 'WRONG_STEP', 'A OS não está nesta etapa (talvez alguém já fez). Atualize a tela.');
    if (!step.from.includes(current.status)) throw wrongStep();
    if (action === 'enviar-aprovacao' && !current.items.length) throw new ApiError(400, 'NO_ITEMS', 'Inclua ao menos um item antes de enviar para aprovação.');
    if (action === 'reprovar' && !observacao) throw new ApiError(400, 'NOTE_REQUIRED', 'Diga o motivo da reprovação.');
    const now = new Date();
    const note = observacao ? `[${now.toLocaleDateString('pt-BR')} ${OUTSOURCED_FLOW[action].to}] ${observacao}` : null;
    const [row] = await db.update(outsourcedOrders).set({
      status: step.to,
      updatedAt: now,
      ...(action === 'aprovar' ? { approvedById: req.user!.id, approvedAt: now } : {}),
      ...(action === 'concluir' ? { leftAt: now } : {}),
      ...(note ? { notes: current.notes ? `${current.notes}\n${note}` : note } : {}),
    }).where(and(orderWhere(req, current.id), inArray(outsourcedOrders.status, step.from))).returning({ id: outsourcedOrders.id });
    if (!row) throw wrongStep();
    changed(req);
    res.json(await loadOrder(req, current.id));
  }));

  // ---- Configuração e indicadores

  r.get('/manutencao/configuracao', read, asyncHandler(async (req, res) => {
    res.json(await settingsOf(ws(req)));
  }));

  r.put('/manutencao/configuracao', requirePermission(), blockAddOnly('As configurações da mecânica são alteradas pela LocAgora.'), asyncHandler(async (req, res) => {
    if (req.user!.role !== 'admin' && !req.user!.isSuperAdmin) throw new ApiError(403, 'ADMIN_ONLY', 'Só o administrador altera a configuração.');
    const data = settingsInput.parse(req.body);
    const [row] = await db.insert(maintenanceSettings).values({ id: ws(req), ...data })
      .onConflictDoUpdate({ target: maintenanceSettings.id, set: data }).returning();
    changed(req);
    res.json(row);
  }));

  r.get('/manutencao/indicadores', read, asyncHandler(async (req, res) => {
    const f = orderFilters.pick({ inicio: true, fim: true }).parse(req.query);
    const conds: SQL[] = [eq(outsourcedOrders.workspaceId, ws(req))];
    if (f.inicio) conds.push(gte(outsourcedOrders.enteredAt, f.inicio));
    if (f.fim) conds.push(lte(outsourcedOrders.enteredAt, f.fim));
    const [orders, cfg] = await Promise.all([
      db.select().from(outsourcedOrders).where(and(...conds)),
      settingsOf(ws(req)),
    ]);
    res.json(computeIndicators(orders, cfg.netDailyRentalValue));
  }));

  return r;
}
