-- Pedido do 1º acesso: entrar numa Base da empresa ou cadastrar a própria oficina externa.
ALTER TABLE "users" ADD COLUMN "requested_workspace_id" text REFERENCES "workspaces"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "requested_workshop_name" text;
--> statement-breakpoint
-- Bases extras que a pessoa pode abrir (ex.: CS atendendo oficinas externas).
CREATE TABLE "workspace_access" (
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "workspace_id" text NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("user_id", "workspace_id")
);
