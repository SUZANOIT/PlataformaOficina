-- Boleto anexado à OS: data de vencimento e conta a receber lançada junto
ALTER TABLE "anexos_nf" ADD COLUMN IF NOT EXISTS "vencimento" TIMESTAMP(3);
ALTER TABLE "anexos_nf" ADD COLUMN IF NOT EXISTS "receivable_id" TEXT;

CREATE INDEX IF NOT EXISTS "anexos_nf_receivable_id_idx" ON "anexos_nf"("receivable_id");

DO $$ BEGIN
  ALTER TABLE "anexos_nf" ADD CONSTRAINT "anexos_nf_receivable_id_fkey"
    FOREIGN KEY ("receivable_id") REFERENCES "FinancialReceivable"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
