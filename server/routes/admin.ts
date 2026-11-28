import { Router } from 'express';
import { z } from 'zod';
import { and, asc, count, eq, inArray, max, ne, sql } from 'drizzle-orm';
import { UNASSIGNED_WORKSPACE, aiSearches, products, serviceOrders, settings, transactions, users, workspaceAccess, workspaces } from '../db/schema.js';
import { ROLE_PERMISSIONS, requireSuperAdmin } from '../auth/middleware.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { mergeSettings } from './settings.js';
import type { ApiDeps } from './deps.js';

const updateInput = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  external: z.boolean().optional(),
}).strict().refine((v) => v.name !== undefined || v.external !== undefined, 'Nada para alterar.');
const deleteInput = z.object({ confirmName: z.string() });
const accessInput = z.object({ userIds: z.array(z.string().min(1).max(100)).max(200) }).strict();

const latest = (...dates: (Date | null | undefined)[]) =>
  dates.reduce<Date | null>((a, d) => (d && (!a || d > a) ? d : a), null);

/** Painel do admin geral: visão de todas as oficinas. Nenhuma outra conta acessa. */
export function createAdminRouter({ db, bus }: ApiDeps) {
  const r = Router();

  async function findWorkspace(id: string) {
    const [w] = id === UNASSIGNED_WORKSPACE ? [] : await db.select().from(workspaces).where(eq(workspaces.id, id));
    if (!w) throw new ApiError(404, 'NOT_FOUND', 'Oficina não encontrada.');
    return w;
  }

  r.get('/admin/overview', requireSuperAdmin, asyncHandler(async (_req, res) => {
    const [wsRows, userRows, prodAgg, osAgg, txAgg] = await Promise.all([
      // A área de cadastros sem oficina tem a própria fila (/signups); não entra aqui.
      db.select().from(workspaces).where(ne(workspaces.id, UNASSIGNED_WORKSPACE)).orderBy(asc(workspaces.createdAt)),
      db.select({
        id: users.id, workspaceId: users.workspaceId, name: users.name, email: users.email,
        role: users.role, status: users.status, createdAt: users.createdAt,
      }).from(users).where(ne(users.workspaceId, UNASSIGNED_WORKSPACE)).orderBy(asc(users.name)),
      db.select({
        workspaceId: products.workspaceId,
        count: count(),
        lowStock: sql<number>`(count(*) filter (where ${products.quantity} <= ${products.minQuantity}))::int`,
        stockValue: sql<number>`coalesce(sum(${products.quantity} * coalesce(${products.price}, 0)), 0)::float`,
      }).from(products).groupBy(products.workspaceId),
      db.select({
        workspaceId: serviceOrders.workspaceId,
        count: count(),
        open: sql<number>`(count(*) filter (where ${serviceOrders.status} in ('draft', 'in_progress')))::int`,
        revenue: sql<number>`coalesce(sum(${serviceOrders.totalAmount}) filter (where ${serviceOrders.status} = 'paid'), 0)::float`,
        revenue30d: sql<number>`coalesce(sum(${serviceOrders.totalAmount}) filter (where ${serviceOrders.status} = 'paid' and ${serviceOrders.paidAt} > now() - interval '30 days'), 0)::float`,
        lastUpdate: max(serviceOrders.updatedAt),
      }).from(serviceOrders).groupBy(serviceOrders.workspaceId),
      db.select({ workspaceId: transactions.workspaceId, last: max(transactions.timestamp) })
        .from(transactions).groupBy(transactions.workspaceId),
    ]);

    const byWs = <T extends { workspaceId: string }>(rows: T[]) => new Map(rows.map((x) => [x.workspaceId, x]));
    const prods = byWs(prodAgg);
    const oss = byWs(osAgg);
    const txs = byWs(txAgg);

    const list = wsRows.map((w) => {
      const p = prods.get(w.id);
      const o = oss.get(w.id);
      return {
        id: w.id,
        name: w.name,
        external: w.external,
        createdAt: w.createdAt,
        users: userRows.filter((u) => u.workspaceId === w.id),
        productCount: p?.count ?? 0,
        lowStockCount: p?.lowStock ?? 0,
        stockValue: p?.stockValue ?? 0,
        serviceOrderCount: o?.count ?? 0,
        openServiceOrders: o?.open ?? 0,
        revenue: o?.revenue ?? 0,
        revenue30d: o?.revenue30d ?? 0,
        lastActivity: latest(txs.get(w.id)?.last, o?.lastUpdate),
      };
    });

    res.json({
      totals: {
        workspaces: list.length,
        users: userRows.length,
        products: list.reduce((a, w) => a + w.productCount, 0),
        serviceOrders: list.reduce((a, w) => a + w.serviceOrderCount, 0),
        revenue: list.reduce((a, w) => a + w.revenue, 0),
        revenue30d: list.reduce((a, w) => a + w.revenue30d, 0),
      },
      workspaces: list,
    });
  }));

  /** Pessoas do Time CS (de qualquer Base) e quais oficinas cada uma atende além da própria. */
  r.get('/admin/cs-access', requireSuperAdmin, asyncHandler(async (_req, res) => {
    const [csUsers, access] = await Promise.all([
      db.select({ id: users.id, name: users.name, email: users.email, workspaceName: workspaces.name })
        .from(users).innerJoin(workspaces, eq(workspaces.id, users.workspaceId))
        .where(and(eq(users.profile, 'cs'), eq(users.status, 'approved'), ne(users.workspaceId, UNASSIGNED_WORKSPACE)))
        .orderBy(asc(users.name)),
      db.select({ userId: workspaceAccess.userId, workspaceId: workspaceAccess.workspaceId }).from(workspaceAccess),
    ]);
    res.json({ csUsers, access });
  }));

  /** Define quais pessoas do Time CS atendem esta oficina (substitui a lista). */
  r.put('/admin/workspaces/:id/access', requireSuperAdmin, asyncHandler(async (req, res) => {
    const { userIds } = accessInput.parse(req.body);
    const w = await findWorkspace(req.params.id);
    const valid = userIds.length
      ? await db.select({ id: users.id, workspaceId: users.workspaceId }).from(users)
        .where(and(inArray(users.id, userIds), eq(users.profile, 'cs'), eq(users.status, 'approved')))
      : [];
    if (valid.length !== new Set(userIds).size) throw new ApiError(400, 'NOT_CS', 'Só pessoas do Time CS podem ser liberadas.');
    const before = await db.select({ userId: workspaceAccess.userId }).from(workspaceAccess).where(eq(workspaceAccess.workspaceId, w.id));
    await db.transaction(async (tx) => {
      await tx.delete(workspaceAccess).where(eq(workspaceAccess.workspaceId, w.id));
      // A Base da própria pessoa não precisa de liberação.
      const rows = valid.filter((u) => u.workspaceId !== w.id).map((u) => ({ userId: u.id, workspaceId: w.id }));
      if (rows.length) await tx.insert(workspaceAccess).values(rows);
    });
    // Quem ganhou ou perdeu o acesso vê a lista de Bases atualizada.
    const touched = new Set([...before.map((b) => b.userId), ...valid.map((u) => u.id)]);
    const homes = touched.size ? await db.select({ workspaceId: users.workspaceId }).from(users).where(inArray(users.id, [...touched])) : [];
    for (const h of new Set(homes.map((x) => x.workspaceId))) bus.emitChange(h, 'workspaces');
    res.json({ userIds: valid.map((u) => u.id) });
  }));

  /** Renomeia a oficina (e o nome exibido nas configurações dela) e/ou marca como oficina externa. */
  r.patch('/admin/workspaces/:id', requireSuperAdmin, asyncHandler(async (req, res) => {
    const input = updateInput.parse(req.body);
    const w = await findWorkspace(req.params.id);
    await db.update(workspaces).set(input).where(eq(workspaces.id, w.id));
    if (input.name) await mergeSettings(db, w.id, { storeName: input.name });
    bus.emitChange(w.id, 'workspaces', 'settings', 'users');
    res.json({ ...w, ...input });
  }));

  /**
   * Exclui a oficina com tudo dela (produtos, OS, movimentações, alertas, backups, usuários).
   * Irreversível: exige o nome exato da oficina no corpo. Os usuários dela ficam como "removidos"
   * (fora de qualquer lista), para não voltarem à fila de aprovação no próximo login.
   */
  r.delete('/admin/workspaces/:id', requireSuperAdmin, asyncHandler(async (req, res) => {
    const { confirmName } = deleteInput.parse(req.body ?? {});
    const w = await findWorkspace(req.params.id);
    if (w.id === req.user!.workspaceId) {
      throw new ApiError(400, 'OWN_WORKSPACE', 'Você não pode excluir a sua própria oficina.');
    }
    if (confirmName.trim() !== w.name) {
      throw new ApiError(400, 'CONFIRMATION_MISMATCH', 'Digite o nome exato da oficina para confirmar.');
    }

    const members = await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.workspaceId, w.id));

    await db.transaction(async (tx) => {
      if (members.length) await tx.delete(aiSearches).where(inArray(aiSearches.userId, members.map((m) => m.id)));
      await tx.delete(settings).where(eq(settings.id, w.id));
      // Usuários saem para a área sem oficina como "removidos" (o cascade os apagaria e eles voltariam à fila).
      await tx.update(users).set({
        workspaceId: UNASSIGNED_WORKSPACE, status: 'denied', role: 'viewer', profile: null, permissions: ROLE_PERMISSIONS.viewer,
      }).where(eq(users.workspaceId, w.id));
      // FK ON DELETE CASCADE apaga produtos, categorias, OS, movimentações, alertas e backups.
      await tx.delete(workspaces).where(eq(workspaces.id, w.id));
    });
    bus.emitChange(w.id, 'workspaces', 'users', 'products', 'categories', 'serviceOrders', 'transactions', 'notifications', 'settings');
    res.status(204).end();
  }));

  return r;
}
