-- Garantia da OS: data em que o status passou para "Pago" (início da garantia).
ALTER TABLE "Quote" ADD COLUMN IF NOT EXISTS "dataPagamento" TIMESTAMP(3);

-- Gravada pelo banco em qualquer caminho que altere o status (edição da OS, troca de
-- status em lote, financeiro...), sem mudar o fluxo de aprovação/pagamento:
--   * entrou em "Pago"  -> data/hora atual
--   * saiu de "Pago"    -> limpa (correção de status ou cancelamento)
CREATE OR REPLACE FUNCTION quote_set_data_pagamento() RETURNS trigger AS $$
BEGIN
  IF NEW."status" = 'Pago' THEN
    IF TG_OP = 'INSERT' OR OLD."status" IS DISTINCT FROM 'Pago' OR NEW."dataPagamento" IS NULL THEN
      NEW."dataPagamento" := COALESCE(CASE WHEN TG_OP = 'UPDATE' AND OLD."status" = 'Pago' THEN OLD."dataPagamento" END, now());
    END IF;
  ELSE
    NEW."dataPagamento" := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS quote_data_pagamento_trg ON "Quote";
CREATE TRIGGER quote_data_pagamento_trg
  BEFORE INSERT OR UPDATE OF "status", "dataPagamento" ON "Quote"
  FOR EACH ROW EXECUTE FUNCTION quote_set_data_pagamento();

-- OS já pagas: data da última mudança para "Pago" no histórico; sem histórico, última atualização.
UPDATE "Quote" q
SET "dataPagamento" = COALESCE(
  (SELECT MAX(h."createdAt") FROM "QuoteHistory" h
    WHERE h."quoteId" = q."id" AND h."action" = 'STATUS_ALTERADO'
      AND h."details" LIKE '%"para":"Pago"%'),
  q."updatedAt")
WHERE q."status" = 'Pago' AND q."dataPagamento" IS NULL;
