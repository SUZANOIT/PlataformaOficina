-- App Motorista — Fase 6: checklist de retorno e comparação saída × retorno (idempotente)

ALTER TABLE "inspecoes" ADD COLUMN IF NOT EXISTS "inspecao_saida_id" TEXT;
ALTER TABLE "inspecoes" ADD COLUMN IF NOT EXISTS "combustivel" TEXT;
ALTER TABLE "inspecoes" ADD COLUMN IF NOT EXISTS "condicao_geral" TEXT;
ALTER TABLE "inspecoes" ADD COLUMN IF NOT EXISTS "total_novas_avarias" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "inspecao_respostas" ADD COLUMN IF NOT EXISTS "nova_avaria" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "inspecao_respostas" ADD COLUMN IF NOT EXISTS "resposta_saida" TEXT;

ALTER TABLE "ocorrencias" ADD COLUMN IF NOT EXISTS "nova_avaria" BOOLEAN NOT NULL DEFAULT false;

-- Uma inspeção de saída só pode ser encerrada por um retorno
CREATE UNIQUE INDEX IF NOT EXISTS "inspecoes_inspecao_saida_id_key" ON "inspecoes"("inspecao_saida_id");

DO $$ BEGIN
  ALTER TABLE "inspecoes" ADD CONSTRAINT "inspecoes_inspecao_saida_id_fkey"
    FOREIGN KEY ("inspecao_saida_id") REFERENCES "inspecoes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
