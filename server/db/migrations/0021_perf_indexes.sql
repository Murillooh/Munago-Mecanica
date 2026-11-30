-- Índices de performance para buscas frequentes (e-mail case-insensitive, histórico de prazos de motos e OS terceirizadas por Base).
CREATE INDEX IF NOT EXISTS "users_email_lower_idx" ON "users" (lower("email"));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "moto_checkins_finished_idx" ON "moto_checkins" ("finished_at" DESC) WHERE "started_at" IS NOT NULL AND "finished_at" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outsourced_orders_ws_number_idx" ON "outsourced_orders" ("workspace_id", "number" DESC);
