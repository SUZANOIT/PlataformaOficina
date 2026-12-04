-- Pagamento (parcelamento): dados da baixa de cada parcela, comprovantes e auditoria das edições.
-- Colunas novas e opcionais (ou com padrão): registros existentes continuam válidos.

-- Dados do pagamento registrado na parcela (editáveis depois de paga, com histórico)
ALTER TABLE "parcelamento_parcelas" ADD COLUMN IF NOT EXISTS "valor_pago" DOUBLE PRECISION;
ALTER TABLE "parcelamento_parcelas" ADD COLUMN IF NOT EXISTS "forma_pagamento" VARCHAR(20);
ALTER TABLE "parcelamento_parcelas" ADD COLUMN IF NOT EXISTS "conta_origem" VARCHAR(160);
ALTER TABLE "parcelamento_parcelas" ADD COLUMN IF NOT EXISTS "observacao_pagamento" TEXT;

-- Anexos da parcela: BOLETO (um ativo por parcela) ou COMPROVANTE (vários por parcela)
ALTER TABLE "parcelamento_anexos" ADD COLUMN IF NOT EXISTS "tipo" VARCHAR(20) NOT NULL DEFAULT 'BOLETO';
CREATE INDEX IF NOT EXISTS "parcelamento_anexos_parcela_id_tipo_idx" ON "parcelamento_anexos"("parcela_id", "tipo");

-- Histórico: dados antes e depois de cada edição (auditoria)
ALTER TABLE "parcelamento_historico" ADD COLUMN IF NOT EXISTS "dados_anteriores" JSONB;
ALTER TABLE "parcelamento_historico" ADD COLUMN IF NOT EXISTS "dados_novos" JSONB;
