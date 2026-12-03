-- Abastecimento: tanque cheio/parcial, data ajustada, lista de combustíveis mantida no banco
-- e evento no histórico do veículo. Idempotente; não altera os registros existentes
-- (a tabela "abastecimentos" é imutável: só recebe colunas novas).

-- Combustíveis (lista mantida no banco; família = mesmo combustível para o cálculo de consumo)
CREATE TABLE IF NOT EXISTS "combustiveis" (
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "familia" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "combustiveis_pkey" PRIMARY KEY ("codigo")
);

INSERT INTO "combustiveis" ("codigo", "nome", "familia", "ordem") VALUES
  ('DIESEL_S10', 'Diesel S10', 'DIESEL', 10),
  ('DIESEL_S500', 'Diesel S500', 'DIESEL', 20),
  ('GASOLINA', 'Gasolina comum', 'GASOLINA', 30),
  ('GASOLINA_ADITIVADA', 'Gasolina aditivada', 'GASOLINA', 40),
  ('ETANOL', 'Etanol hidratado', 'ETANOL', 50),
  ('GNV', 'GNV', 'GNV', 60),
  ('BIODIESEL', 'Biodiesel', 'DIESEL', 70),
  ('ARLA_32', 'Arla 32', 'ARLA', 80),
  ('OUTRO', 'Outro', 'OUTRO', 90)
ON CONFLICT ("codigo") DO NOTHING;

-- Tanque após o abastecimento (nulo = registro anterior a esta versão, tratado como parcial)
ALTER TABLE "abastecimentos" ADD COLUMN IF NOT EXISTS "tanque_cheio" BOOLEAN;
-- Data informada pelo motorista diferente do momento do registro (até 7 dias antes)
ALTER TABLE "abastecimentos" ADD COLUMN IF NOT EXISTS "data_ajustada" BOOLEAN NOT NULL DEFAULT false;

DO $$ BEGIN
  ALTER TABLE "abastecimentos" ADD CONSTRAINT "abastecimentos_combustivel_fkey" FOREIGN KEY ("combustivel") REFERENCES "combustiveis"("codigo") ON DELETE RESTRICT ON UPDATE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "abastecimentos_vehicle_id_combustivel_idx" ON "abastecimentos"("vehicle_id", "combustivel");

-- Evento do histórico do veículo gerado pelo abastecimento (sem valor: não entra nos custos da oficina)
ALTER TABLE "VehicleEvent" ADD COLUMN IF NOT EXISTS "abastecimento_id" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "VehicleEvent_abastecimento_id_key" ON "VehicleEvent"("abastecimento_id");
DO $$ BEGIN
  ALTER TABLE "VehicleEvent" ADD CONSTRAINT "VehicleEvent_abastecimento_id_fkey" FOREIGN KEY ("abastecimento_id") REFERENCES "abastecimentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
