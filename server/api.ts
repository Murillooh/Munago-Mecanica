import { Router, type RequestHandler } from 'express';
import { authMiddleware, requirePermission, type TokenVerifier } from './auth/middleware.js';
import { sseHandler, sseTokenFromQuery } from './realtime/sse.js';
import type { ApiDeps } from './routes/deps.js';
import { createSettingsRouter } from './routes/settings.js';
import { createProductsRouter } from './routes/products.js';
import { createCategoriesRouter } from './routes/categories.js';
import { createTransactionsRouter } from './routes/transactions.js';
import { createAsaasWebhookRouter, createServiceOrdersRouter } from './routes/serviceOrders.js';
import { createServicesRouter } from './routes/services.js';
import { createNotificationsRouter } from './routes/notifications.js';
import { createUsersRouter, createPublicAccessRequestRouter } from './routes/users.js';
import { createAiSearchesRouter } from './routes/aiSearches.js';
import { createBackupsRouter } from './routes/backups.js';
import { createAdminRouter } from './routes/admin.js';
import { createMotoCheckinsRouter } from './routes/motoCheckins.js';
import { createOutsourcedMaintenanceRouter } from './routes/outsourcedMaintenance.js';

export interface ApiOptions extends ApiDeps {
  verifier: TokenVerifier;
  bootstrapAdmins: string[];
  /** Rate limit da rota pública de solicitação de acesso. */
  publicLimiter?: RequestHandler;
  /** Token que o Asaas envia no webhook (ASAAS_WEBHOOK_TOKEN); sem ele o webhook recusa tudo. */
  asaasWebhookToken?: string;
  /** Rotas autenticadas extras (ex.: SSE), montadas depois do auth. */
  extra?: (r: Router) => void;
}

/** Monta /api/v1: rotas públicas primeiro, depois login (Firebase) + rotas protegidas. */
export function createApiRouter(opts: ApiOptions): Router {
  const api = Router();
  const deps: ApiDeps = { db: opts.db, bus: opts.bus, payments: opts.payments };

  const pub = createPublicAccessRequestRouter(deps);
  if (opts.publicLimiter) api.post('/access-requests', opts.publicLimiter);
  api.use(pub);
  api.use(createAsaasWebhookRouter(deps, opts.asaasWebhookToken));

  api.use(sseTokenFromQuery);
  api.use(authMiddleware({ db: opts.db, verifier: opts.verifier, bootstrapAdmins: opts.bootstrapAdmins }));
  api.get('/events', requirePermission(), sseHandler(opts.bus));
  opts.extra?.(api);

  for (const make of [
    createUsersRouter, createSettingsRouter, createProductsRouter, createCategoriesRouter,
    createTransactionsRouter, createServicesRouter, createServiceOrdersRouter, createNotificationsRouter, createAiSearchesRouter, createBackupsRouter, createAdminRouter,
    createMotoCheckinsRouter, createOutsourcedMaintenanceRouter,
  ]) {
    api.use(make(deps));
  }
  return api;
}
