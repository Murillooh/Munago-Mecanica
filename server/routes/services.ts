import { Router } from 'express';
import { z } from 'zod';
import { and, asc, eq, sql } from 'drizzle-orm';
import { services } from '../db/schema.js';
import { blockAddOnly, requirePermission, ws } from '../auth/middleware.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { newId, type ApiDeps } from './deps.js';

const serviceFields = z.object({
  name: z.string().trim().min(1).max(200),
  price: z.number().nonnegative().max(1_000_000),
  repasseType: z.enum(['fixed', 'percent']),
  repasseValue: z.number().nonnegative(),
});

/** Repasse fixo não passa do preço; percentual não passa de 100%. */
function checkRepasse(s: z.infer<typeof serviceFields>) {
  const over = s.repasseType === 'percent' ? s.repasseValue > 100 : s.repasseValue > s.price;
  if (over) {
    throw new ApiError(400, 'INVALID_REPASSE', s.repasseType === 'percent'
      ? 'O repasse não pode passar de 100%.'
      : 'O repasse não pode ser maior que o valor do serviço.');
  }
}

/**
 * Catálogo de serviços da oficina. Quem gerencia OS cadastra nome e preço; o repasse para a empresa
 * só o admin geral define (a oficina não pode reduzir o que ela mesma repassa).
 */
export function createServicesRouter({ db, bus }: ApiDeps) {
  const r = Router();
  const mine = (workspaceId: string, id: string) => and(eq(services.workspaceId, workspaceId), eq(services.id, id));

  r.get('/services', requirePermission(), asyncHandler(async (req, res) => {
    res.json(await db.select().from(services).where(eq(services.workspaceId, ws(req))).orderBy(asc(services.name)));
  }));

  r.post('/services', requirePermission('canManageOS'), asyncHandler(async (req, res) => {
    const parsed = serviceFields.parse(req.body);
    const data = req.user!.isSuperAdmin ? parsed : { ...parsed, repasseType: 'fixed' as const, repasseValue: 0 };
    checkRepasse(data);
    const [row] = await db.insert(services).values({ id: newId(), workspaceId: ws(req), ...data }).returning();
    bus.emitChange(ws(req), 'services');
    res.status(201).json(row);
  }));

  r.patch('/services/:id', requirePermission('canManageOS'), asyncHandler(async (req, res) => {
    const patch = serviceFields.partial().strict().parse(req.body);
    const [current] = await db.select().from(services).where(mine(ws(req), req.params.id));
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Serviço não encontrado.');
    const repasseChanged = (patch.repasseType !== undefined && patch.repasseType !== current.repasseType)
      || (patch.repasseValue !== undefined && patch.repasseValue !== current.repasseValue);
    if (repasseChanged && !req.user!.isSuperAdmin) {
      throw new ApiError(403, 'REPASSE_LOCKED', 'O repasse é definido pela administração da LocAgora.');
    }
    checkRepasse({ ...current, ...patch });
    const [row] = await db.update(services).set({ ...patch, updatedAt: sql`now()` }).where(mine(ws(req), current.id)).returning();
    bus.emitChange(ws(req), 'services');
    res.json(row);
  }));

  // OS já criadas guardam uma cópia do serviço: excluir do catálogo não as afeta.
  r.delete('/services/:id', requirePermission('canManageOS'), blockAddOnly(), asyncHandler(async (req, res) => {
    await db.delete(services).where(mine(ws(req), req.params.id));
    bus.emitChange(ws(req), 'services');
    res.status(204).end();
  }));

  return r;
}
