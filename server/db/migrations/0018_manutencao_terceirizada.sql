-- Manutenção terceirizada: oficinas parceiras, tabela de serviços, peças, OS e configuração por Base.
CREATE TYPE "public"."outsourced_order_status" AS ENUM('ORCAMENTO', 'AGUARDANDO_APROVACAO', 'APROVADA', 'EM_EXECUCAO', 'CONCLUIDA', 'REPROVADA', 'CANCELADA');--> statement-breakpoint
CREATE TYPE "public"."outsourced_item_type" AS ENUM('PECA', 'SERVICO');--> statement-breakpoint
CREATE TABLE "partner_workshops" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
	"name" text NOT NULL,
	"cnpj" text NOT NULL,
	"contact_name" text,
	"phone" text,
	"email" text,
	"address" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "partner_workshops_cnpj_uq" ON "partner_workshops" ("workspace_id","cnpj");--> statement-breakpoint
CREATE TABLE "partner_service_prices" (
	"id" text PRIMARY KEY NOT NULL,
	"workshop_id" text NOT NULL REFERENCES "partner_workshops"("id") ON DELETE cascade,
	"description" text NOT NULL,
	"labor_value" numeric(12, 2) NOT NULL,
	"lead_time_days" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "partner_service_prices_uq" ON "partner_service_prices" ("workshop_id","description");--> statement-breakpoint
CREATE TABLE "partner_parts" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
	"code" text NOT NULL,
	"description" text NOT NULL,
	"supplier" text,
	"negotiated_value" numeric(12, 2) NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "partner_parts_code_uq" ON "partner_parts" ("workspace_id","code");--> statement-breakpoint
CREATE TABLE "outsourced_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY NOT NULL,
	"workspace_id" text NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
	"plate" text NOT NULL,
	"workshop_id" text NOT NULL REFERENCES "partner_workshops"("id") ON DELETE restrict,
	"status" "outsourced_order_status" DEFAULT 'ORCAMENTO' NOT NULL,
	"entered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expected_at" timestamp with time zone,
	"left_at" timestamp with time zone,
	"parts_value" numeric(12, 2) DEFAULT 0 NOT NULL,
	"labor_value" numeric(12, 2) DEFAULT 0 NOT NULL,
	"total_cost" numeric(12, 2) DEFAULT 0 NOT NULL,
	"margin_percent" numeric(5, 2) DEFAULT 20 NOT NULL,
	"margin_value" numeric(12, 2) DEFAULT 0 NOT NULL,
	"final_value" numeric(12, 2) DEFAULT 0 NOT NULL,
	"notes" text,
	"approved_by_id" text REFERENCES "users"("id") ON DELETE set null,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "outsourced_orders_number_uq" ON "outsourced_orders" ("number");--> statement-breakpoint
CREATE INDEX "outsourced_orders_workspace_idx" ON "outsourced_orders" ("workspace_id");--> statement-breakpoint
CREATE TABLE "outsourced_order_items" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL REFERENCES "outsourced_orders"("id") ON DELETE cascade,
	"type" "outsourced_item_type" NOT NULL,
	"part_id" text REFERENCES "partner_parts"("id") ON DELETE set null,
	"service_price_id" text REFERENCES "partner_service_prices"("id") ON DELETE set null,
	"description" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_value" numeric(12, 2) NOT NULL,
	"total_value" numeric(12, 2) NOT NULL
);--> statement-breakpoint
CREATE INDEX "outsourced_order_items_order_idx" ON "outsourced_order_items" ("order_id");--> statement-breakpoint
CREATE TABLE "maintenance_settings" (
	"id" text PRIMARY KEY NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
	"default_margin_percent" numeric(5, 2) DEFAULT 20 NOT NULL,
	"net_daily_rental_value" numeric(12, 2) DEFAULT 0 NOT NULL
);
