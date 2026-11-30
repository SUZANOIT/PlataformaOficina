-- App Motorista (Fase 3): um motorista pode ter um ou mais caminhões vinculados.
-- Idempotente. Copia os vínculos atuais (fleet_drivers."vehicleId"), apenas
-- quando o veículo pertence ao mesmo cliente do motorista.

CREATE TABLE IF NOT EXISTS "fleet_driver_vehicles" (
    "driver_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "fleet_driver_vehicles_pkey" PRIMARY KEY ("driver_id", "vehicle_id")
);

CREATE INDEX IF NOT EXISTS "fleet_driver_vehicles_vehicle_id_idx" ON "fleet_driver_vehicles"("vehicle_id");

DO $$ BEGIN
  ALTER TABLE "fleet_driver_vehicles" ADD CONSTRAINT "fleet_driver_vehicles_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "fleet_drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "fleet_driver_vehicles" ADD CONSTRAINT "fleet_driver_vehicles_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

INSERT INTO "fleet_driver_vehicles" ("driver_id", "vehicle_id", "created_at")
SELECT d."id", d."vehicleId", d."createdAt"
FROM "fleet_drivers" d
JOIN "Vehicle" v ON v."id" = d."vehicleId" AND v."clienteId" = d."clientId"
WHERE d."vehicleId" IS NOT NULL
ON CONFLICT DO NOTHING;

-- Garantia no banco (mesmo padrão de fleet_driver_check): o caminhão vinculado
-- pertence ao mesmo cliente do motorista.
CREATE OR REPLACE FUNCTION fleet_driver_vehicle_check() RETURNS trigger AS $$
DECLARE driver_client TEXT; vehicle_client TEXT;
BEGIN
  SELECT "clientId" INTO driver_client FROM "fleet_drivers" WHERE "id" = NEW."driver_id";
  SELECT "clienteId" INTO vehicle_client FROM "Vehicle" WHERE "id" = NEW."vehicle_id";
  IF driver_client IS NULL OR vehicle_client IS DISTINCT FROM driver_client THEN
    RAISE EXCEPTION 'Caminhão vinculado deve pertencer ao mesmo cliente do motorista';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_fleet_driver_vehicle_check ON "fleet_driver_vehicles";
CREATE TRIGGER trg_fleet_driver_vehicle_check BEFORE INSERT OR UPDATE ON "fleet_driver_vehicles"
  FOR EACH ROW EXECUTE FUNCTION fleet_driver_vehicle_check();
