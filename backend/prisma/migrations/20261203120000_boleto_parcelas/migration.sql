-- Parcelas em Contas a Receber geradas a partir de um boleto anexado à OS
ALTER TABLE "FinancialReceivable" ADD COLUMN IF NOT EXISTS "boletoAnexoId" TEXT;

CREATE INDEX IF NOT EXISTS "FinancialReceivable_boletoAnexoId_idx" ON "FinancialReceivable"("boletoAnexoId");

DO $$ BEGIN
  ALTER TABLE "FinancialReceivable" ADD CONSTRAINT "FinancialReceivable_boletoAnexoId_fkey"
    FOREIGN KEY ("boletoAnexoId") REFERENCES "anexos_nf"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Boletos já lançados (uma conta por boleto) passam a usar o mesmo vínculo
UPDATE "FinancialReceivable" r
SET "boletoAnexoId" = a."id"
FROM "anexos_nf" a
WHERE a."receivable_id" = r."id" AND r."boletoAnexoId" IS NULL;
