-- Previsão de Entrega do veículo, informada pela oficina ao aprovar a OS (orçamento).
-- Coluna nova e opcional: orçamentos/OS já existentes ficam sem valor e seguem funcionando.
ALTER TABLE "Quote" ADD COLUMN IF NOT EXISTS "previsaoEntrega" DATE;
