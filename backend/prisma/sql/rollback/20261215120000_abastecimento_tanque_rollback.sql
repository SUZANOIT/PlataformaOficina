-- Reverte 20261215120000_abastecimento_tanque. Abastecimentos com combustíveis novos
-- (GASOLINA_ADITIVADA, BIODIESEL) continuam com o código gravado.
ALTER TABLE "VehicleEvent" DROP CONSTRAINT IF EXISTS "VehicleEvent_abastecimento_id_fkey";
DROP INDEX IF EXISTS "VehicleEvent_abastecimento_id_key";
ALTER TABLE "VehicleEvent" DROP COLUMN IF EXISTS "abastecimento_id";

DROP INDEX IF EXISTS "abastecimentos_vehicle_id_combustivel_idx";
ALTER TABLE "abastecimentos" DROP CONSTRAINT IF EXISTS "abastecimentos_combustivel_fkey";
ALTER TABLE "abastecimentos" DROP COLUMN IF EXISTS "data_ajustada";
ALTER TABLE "abastecimentos" DROP COLUMN IF EXISTS "tanque_cheio";

DROP TABLE IF EXISTS "combustiveis";
