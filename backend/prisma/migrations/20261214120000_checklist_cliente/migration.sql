-- Checklist parametrizável pelo cliente (Portal do Cliente → Gestão de Checklist).
-- Idempotente e sem alterar dados existentes: os modelos atuais da oficina continuam
-- valendo (escopo 'OFICINA') e os novos campos têm valores padrão que reproduzem
-- o comportamento atual (resposta OK / NÃO OK / N/A, item obrigatório).

-- Modelo: da oficina (escopo 'OFICINA', cliente_id nulo) ou de um cliente (escopo = cliente_id)
ALTER TABLE "checklist_modelos" ADD COLUMN IF NOT EXISTS "cliente_id" TEXT;
ALTER TABLE "checklist_modelos" ADD COLUMN IF NOT EXISTS "escopo" TEXT NOT NULL DEFAULT 'OFICINA';

DROP INDEX IF EXISTS "checklist_modelos_empresa_id_tipo_key";
CREATE UNIQUE INDEX IF NOT EXISTS "checklist_modelos_empresa_id_escopo_tipo_key" ON "checklist_modelos"("empresa_id", "escopo", "tipo");
CREATE INDEX IF NOT EXISTS "checklist_modelos_cliente_id_idx" ON "checklist_modelos"("cliente_id");

DO $$ BEGIN
  ALTER TABLE "checklist_modelos" ADD CONSTRAINT "checklist_modelos_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "checklist_modelos" ADD CONSTRAINT "checklist_modelos_escopo_chk"
    CHECK (("cliente_id" IS NULL AND "escopo" = 'OFICINA') OR ("cliente_id" IS NOT NULL AND "escopo" = "cliente_id"));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Categorias do checklist do cliente (exclusão lógica por excluido_em)
CREATE TABLE IF NOT EXISTS "checklist_categorias" (
    "id" TEXT NOT NULL,
    "modelo_id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "descricao" TEXT,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "excluido_em" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "checklist_categorias_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "checklist_categorias_modelo_id_idx" ON "checklist_categorias"("modelo_id");
DO $$ BEGIN
  ALTER TABLE "checklist_categorias" ADD CONSTRAINT "checklist_categorias_modelo_id_fkey" FOREIGN KEY ("modelo_id") REFERENCES "checklist_modelos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Itens: tipo de resposta, obrigatoriedade, observação, foto, aplicação (check-in/check-out) e exclusão lógica
ALTER TABLE "checklist_modelo_itens" ADD COLUMN IF NOT EXISTS "categoria_id" TEXT;
ALTER TABLE "checklist_modelo_itens" ADD COLUMN IF NOT EXISTS "detalhe" TEXT;
ALTER TABLE "checklist_modelo_itens" ADD COLUMN IF NOT EXISTS "tipo_resposta" TEXT NOT NULL DEFAULT 'OK_NAO_OK';
ALTER TABLE "checklist_modelo_itens" ADD COLUMN IF NOT EXISTS "obrigatorio" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "checklist_modelo_itens" ADD COLUMN IF NOT EXISTS "permite_observacao" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "checklist_modelo_itens" ADD COLUMN IF NOT EXISTS "permite_foto" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "checklist_modelo_itens" ADD COLUMN IF NOT EXISTS "aplicacao" TEXT NOT NULL DEFAULT 'AMBOS';
ALTER TABLE "checklist_modelo_itens" ADD COLUMN IF NOT EXISTS "excluido_em" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "checklist_modelo_itens_categoria_id_idx" ON "checklist_modelo_itens"("categoria_id");
DO $$ BEGIN
  ALTER TABLE "checklist_modelo_itens" ADD CONSTRAINT "checklist_modelo_itens_categoria_id_fkey" FOREIGN KEY ("categoria_id") REFERENCES "checklist_categorias"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Versões publicadas: cópia completa (categorias + itens) de cada versão do modelo
CREATE TABLE IF NOT EXISTS "checklist_modelo_versoes" (
    "id" TEXT NOT NULL,
    "modelo_id" TEXT NOT NULL,
    "versao" INTEGER NOT NULL,
    "conteudo" JSONB NOT NULL,
    "criado_por" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checklist_modelo_versoes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "checklist_modelo_versoes_modelo_id_versao_key" ON "checklist_modelo_versoes"("modelo_id", "versao");
DO $$ BEGIN
  ALTER TABLE "checklist_modelo_versoes" ADD CONSTRAINT "checklist_modelo_versoes_modelo_id_fkey" FOREIGN KEY ("modelo_id") REFERENCES "checklist_modelos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Respostas: valor informado (Sim/Não, Conforme, Bom/Regular/Ruim, número, texto) e cópia da categoria
ALTER TABLE "inspecao_respostas" ADD COLUMN IF NOT EXISTS "tipo_resposta" TEXT NOT NULL DEFAULT 'OK_NAO_OK';
ALTER TABLE "inspecao_respostas" ADD COLUMN IF NOT EXISTS "valor" TEXT;
ALTER TABLE "inspecao_respostas" ADD COLUMN IF NOT EXISTS "categoria_nome" TEXT;
ALTER TABLE "inspecao_respostas" ADD COLUMN IF NOT EXISTS "categoria_ordem" INTEGER;

ALTER TABLE "ocorrencias" ADD COLUMN IF NOT EXISTS "categoria_nome" TEXT;
