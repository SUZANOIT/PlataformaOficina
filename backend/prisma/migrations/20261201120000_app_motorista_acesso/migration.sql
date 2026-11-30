-- App Motorista (Fase 2): acesso do motorista por CPF, sessões e auditoria persistida.
-- Idempotente.

CREATE TABLE IF NOT EXISTS "fleet_driver_credentials" (
    "driver_id" TEXT NOT NULL,
    "senha_hash" TEXT NOT NULL,
    "must_change_password" BOOLEAN NOT NULL DEFAULT true,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "token_version" INTEGER NOT NULL DEFAULT 0,
    "ultimo_acesso_em" TIMESTAMP(3),
    "senha_alterada_em" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "fleet_driver_credentials_pkey" PRIMARY KEY ("driver_id")
);

CREATE TABLE IF NOT EXISTS "fleet_driver_sessions" (
    "id" TEXT NOT NULL,
    "driver_id" TEXT NOT NULL,
    "refresh_hash" TEXT NOT NULL,
    "dispositivo" TEXT,
    "ip" TEXT,
    "expira_em" TIMESTAMP(3) NOT NULL,
    "revogada_em" TIMESTAMP(3),
    "ultimo_uso_em" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "fleet_driver_sessions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "app_auditoria" (
    "id" TEXT NOT NULL,
    "empresa_id" TEXT,
    "cliente_id" TEXT,
    "driver_id" TEXT,
    "usuario_id" TEXT,
    "acao" TEXT NOT NULL,
    "resultado" TEXT NOT NULL,
    "detalhes" TEXT,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "app_auditoria_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "fleet_driver_sessions_refresh_hash_key" ON "fleet_driver_sessions"("refresh_hash");
CREATE INDEX IF NOT EXISTS "fleet_driver_sessions_driver_id_idx" ON "fleet_driver_sessions"("driver_id");
CREATE INDEX IF NOT EXISTS "app_auditoria_empresa_id_idx" ON "app_auditoria"("empresa_id");
CREATE INDEX IF NOT EXISTS "app_auditoria_driver_id_idx" ON "app_auditoria"("driver_id");
CREATE INDEX IF NOT EXISTS "app_auditoria_acao_idx" ON "app_auditoria"("acao");
CREATE INDEX IF NOT EXISTS "app_auditoria_created_at_idx" ON "app_auditoria"("created_at");

DO $$ BEGIN
  ALTER TABLE "fleet_driver_credentials" ADD CONSTRAINT "fleet_driver_credentials_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "fleet_drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "fleet_driver_sessions" ADD CONSTRAINT "fleet_driver_sessions_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "fleet_drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
