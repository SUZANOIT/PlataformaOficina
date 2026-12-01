-- Status do Veículo no orçamento: situação do atendimento, independente do status do
-- orçamento/financeiro. Registros antigos ficam com NULL ("não informado").
ALTER TABLE "Quote" ADD COLUMN IF NOT EXISTS "statusVeiculo" VARCHAR(30);
ALTER TABLE "Quote" ADD COLUMN IF NOT EXISTS "statusVeiculoAtualizadoEm" TIMESTAMP(3);
ALTER TABLE "Quote" ADD COLUMN IF NOT EXISTS "statusVeiculoAtualizadoPor" VARCHAR(255);

-- Somente os quatro status válidos (validação também no backend)
ALTER TABLE "Quote" DROP CONSTRAINT IF EXISTS "Quote_statusVeiculo_check";
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_statusVeiculo_check"
  CHECK ("statusVeiculo" IS NULL OR "statusVeiculo" IN ('Diagnóstico', 'Manutenção', 'Aguardando Peça', 'Pronto'));
