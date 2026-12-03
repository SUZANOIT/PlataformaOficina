-- Pasta de cada veículo no storage (<pasta do cliente>veiculos/<id>/comprovantes|checklist).
-- Só marca quando a pasta já foi criada; não altera dados existentes.
ALTER TABLE "Vehicle" ADD COLUMN IF NOT EXISTS "pastaStorageCriadaEm" TIMESTAMP(3);
