-- App Motorista — Fase 5: modelos de checklist, inspeções e ocorrências (idempotente)

CREATE TABLE IF NOT EXISTS "checklist_modelos" (
    "id" TEXT NOT NULL,
    "empresa_id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "atualizado_por" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "checklist_modelos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "checklist_modelo_itens" (
    "id" TEXT NOT NULL,
    "modelo_id" TEXT NOT NULL,
    "categoria" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "descricao" TEXT NOT NULL,
    "gravidade" TEXT NOT NULL,
    "impeditivo" BOOLEAN NOT NULL DEFAULT false,
    "foto_obrigatoria" BOOLEAN NOT NULL DEFAULT true,
    "permite_na" BOOLEAN NOT NULL DEFAULT false,
    "ativo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "checklist_modelo_itens_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "inspecoes" (
    "id" TEXT NOT NULL,
    "empresa_id" TEXT NOT NULL,
    "cliente_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "driver_id" TEXT,
    "usuario_id" TEXT,
    "autor_nome" TEXT NOT NULL,
    "autor_cpf" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "motivo" TEXT,
    "modelo_id" TEXT NOT NULL,
    "modelo_versao" INTEGER NOT NULL,
    "km" INTEGER NOT NULL,
    "observacoes" TEXT,
    "iniciada_em" TIMESTAMP(3) NOT NULL,
    "finalizada_em" TIMESTAMP(3) NOT NULL,
    "recebida_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "declaracao_aceita" BOOLEAN NOT NULL,
    "conteudo_hash" TEXT NOT NULL,
    "dispositivo" TEXT,
    "total_nao_ok" INTEGER NOT NULL DEFAULT 0,
    "total_impeditivos" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inspecoes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "inspecao_respostas" (
    "id" TEXT NOT NULL,
    "inspecao_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "categoria" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "descricao" TEXT NOT NULL,
    "gravidade" TEXT NOT NULL,
    "impeditivo" BOOLEAN NOT NULL,
    "resposta" TEXT NOT NULL,
    "observacao" TEXT,
    "respondido_em" TIMESTAMP(3),

    CONSTRAINT "inspecao_respostas_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ocorrencias" (
    "id" TEXT NOT NULL,
    "empresa_id" TEXT NOT NULL,
    "cliente_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "inspecao_id" TEXT NOT NULL,
    "resposta_id" TEXT NOT NULL,
    "categoria" TEXT NOT NULL,
    "item" TEXT NOT NULL,
    "observacao" TEXT,
    "gravidade" TEXT NOT NULL,
    "impeditiva" BOOLEAN NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ABERTA',
    "resolucao" TEXT,
    "resolvida_em" TIMESTAMP(3),
    "resolvida_por" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ocorrencias_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "checklist_modelos_empresa_id_tipo_key" ON "checklist_modelos"("empresa_id", "tipo");

CREATE INDEX IF NOT EXISTS "checklist_modelo_itens_modelo_id_idx" ON "checklist_modelo_itens"("modelo_id");

CREATE INDEX IF NOT EXISTS "inspecoes_empresa_id_idx" ON "inspecoes"("empresa_id");

CREATE INDEX IF NOT EXISTS "inspecoes_cliente_id_idx" ON "inspecoes"("cliente_id");

CREATE INDEX IF NOT EXISTS "inspecoes_vehicle_id_recebida_em_idx" ON "inspecoes"("vehicle_id", "recebida_em");

CREATE INDEX IF NOT EXISTS "inspecoes_driver_id_idx" ON "inspecoes"("driver_id");

CREATE UNIQUE INDEX IF NOT EXISTS "inspecao_respostas_inspecao_id_item_id_key" ON "inspecao_respostas"("inspecao_id", "item_id");

CREATE UNIQUE INDEX IF NOT EXISTS "ocorrencias_resposta_id_key" ON "ocorrencias"("resposta_id");

CREATE INDEX IF NOT EXISTS "ocorrencias_empresa_id_idx" ON "ocorrencias"("empresa_id");

CREATE INDEX IF NOT EXISTS "ocorrencias_cliente_id_idx" ON "ocorrencias"("cliente_id");

CREATE INDEX IF NOT EXISTS "ocorrencias_vehicle_id_status_idx" ON "ocorrencias"("vehicle_id", "status");

DO $$ BEGIN
  ALTER TABLE "checklist_modelos" ADD CONSTRAINT "checklist_modelos_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "checklist_modelo_itens" ADD CONSTRAINT "checklist_modelo_itens_modelo_id_fkey" FOREIGN KEY ("modelo_id") REFERENCES "checklist_modelos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "inspecoes" ADD CONSTRAINT "inspecoes_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "inspecoes" ADD CONSTRAINT "inspecoes_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "inspecoes" ADD CONSTRAINT "inspecoes_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "inspecao_respostas" ADD CONSTRAINT "inspecao_respostas_inspecao_id_fkey" FOREIGN KEY ("inspecao_id") REFERENCES "inspecoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ocorrencias" ADD CONSTRAINT "ocorrencias_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ocorrencias" ADD CONSTRAINT "ocorrencias_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ocorrencias" ADD CONSTRAINT "ocorrencias_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ocorrencias" ADD CONSTRAINT "ocorrencias_inspecao_id_fkey" FOREIGN KEY ("inspecao_id") REFERENCES "inspecoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ocorrencias" ADD CONSTRAINT "ocorrencias_resposta_id_fkey" FOREIGN KEY ("resposta_id") REFERENCES "inspecao_respostas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
