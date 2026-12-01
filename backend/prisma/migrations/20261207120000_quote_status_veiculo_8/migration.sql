-- Status do Veículo passa a ter 8 opções. Registros atuais convertidos:
-- Diagnóstico -> Em Diagnóstico, Manutenção -> Em Manutenção, Pronto -> Disponível
-- (Aguardando Peça não muda). O histórico (QuoteHistory) mantém o texto original.
ALTER TABLE "Quote" DROP CONSTRAINT IF EXISTS "Quote_statusVeiculo_check";

UPDATE "Quote" SET "statusVeiculo" = CASE "statusVeiculo"
    WHEN 'Diagnóstico' THEN 'Em Diagnóstico'
    WHEN 'Manutenção' THEN 'Em Manutenção'
    WHEN 'Pronto' THEN 'Disponível'
    ELSE "statusVeiculo"
  END
WHERE "statusVeiculo" IN ('Diagnóstico', 'Manutenção', 'Pronto');

ALTER TABLE "Quote" ADD CONSTRAINT "Quote_statusVeiculo_check"
  CHECK ("statusVeiculo" IS NULL OR "statusVeiculo" IN (
    'Disponível', 'Em Uso', 'Reservado', 'Em Manutenção', 'Aguardando Peça', 'Em Diagnóstico', 'Indisponível', 'Baixado'
  ));
