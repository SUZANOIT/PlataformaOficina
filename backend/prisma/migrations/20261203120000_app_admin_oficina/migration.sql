-- App Motorista: acesso do administrador da oficina pelo CPF (idempotente)

CREATE TABLE IF NOT EXISTS "app_admin_credentials" (
    "user_id" TEXT NOT NULL,
    "cpf" TEXT NOT NULL,
    "senha_hash" TEXT NOT NULL,
    "must_change_password" BOOLEAN NOT NULL DEFAULT true,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "token_version" INTEGER NOT NULL DEFAULT 0,
    "ultimo_acesso_em" TIMESTAMP(3),
    "senha_alterada_em" TIMESTAMP(3),
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "app_admin_credentials_pkey" PRIMARY KEY ("user_id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "app_admin_credentials_cpf_key" ON "app_admin_credentials"("cpf");

CREATE TABLE IF NOT EXISTS "app_admin_sessions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "client_id" TEXT,
    "refresh_hash" TEXT NOT NULL,
    "dispositivo" TEXT,
    "ip" TEXT,
    "expira_em" TIMESTAMP(3) NOT NULL,
    "revogada_em" TIMESTAMP(3),
    "ultimo_uso_em" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "app_admin_sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "app_admin_sessions_refresh_hash_key" ON "app_admin_sessions"("refresh_hash");
CREATE INDEX IF NOT EXISTS "app_admin_sessions_user_id_idx" ON "app_admin_sessions"("user_id");

DO $$ BEGIN
  ALTER TABLE "app_admin_credentials" ADD CONSTRAINT "app_admin_credentials_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "app_admin_sessions" ADD CONSTRAINT "app_admin_sessions_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "app_admin_sessions" ADD CONSTRAINT "app_admin_sessions_client_id_fkey"
    FOREIGN KEY ("client_id") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
