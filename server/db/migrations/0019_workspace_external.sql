-- Base de oficina externa (sem Front nem Estoque).
ALTER TABLE "workspaces" ADD COLUMN "external" boolean DEFAULT false NOT NULL;
