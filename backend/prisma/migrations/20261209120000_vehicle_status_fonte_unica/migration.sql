-- Status do Veículo com uma única fonte: o cadastro do veículo (Vehicle.status).
-- Guarda quando e por quem o status mudou por último.
ALTER TABLE "Vehicle" ADD COLUMN IF NOT EXISTS "statusAtualizadoEm" TIMESTAMP(3);
ALTER TABLE "Vehicle" ADD COLUMN IF NOT EXISTS "statusAtualizadoPor" VARCHAR(255);

-- Leva para o veículo o status mais recente informado nos orçamentos dele (OS canceladas/reprovadas
-- não contam), quando for mais novo que a última alteração de status registrada no próprio veículo.
WITH ultimo AS (
  SELECT DISTINCT ON (q."veiculoId")
    q."veiculoId", q."statusVeiculo", q."statusVeiculoAtualizadoEm", q."statusVeiculoAtualizadoPor"
  FROM "Quote" q
  WHERE q."veiculoId" IS NOT NULL
    AND q."statusVeiculo" IS NOT NULL
    AND q."status" NOT IN ('Cancelado', 'Reprovado', 'Recusado')
  ORDER BY q."veiculoId", q."statusVeiculoAtualizadoEm" DESC NULLS LAST
), evento AS (
  SELECT e."veiculoId", MAX(e."data") AS data
  FROM "VehicleEvent" e
  WHERE e."tipo" = 'ALTERACAO' AND e."descricao" LIKE 'Alteração de status do veículo%'
  GROUP BY e."veiculoId"
)
UPDATE "Vehicle" v
SET "status" = u."statusVeiculo",
    "statusAtualizadoEm" = u."statusVeiculoAtualizadoEm",
    "statusAtualizadoPor" = u."statusVeiculoAtualizadoPor"
FROM ultimo u
LEFT JOIN evento ev ON ev."veiculoId" = u."veiculoId"
WHERE v."id" = u."veiculoId"
  AND v."statusAtualizadoEm" IS NULL
  AND (ev.data IS NULL OR (u."statusVeiculoAtualizadoEm" IS NOT NULL AND u."statusVeiculoAtualizadoEm" > ev.data));

-- Veículos cuja última alteração foi feita no próprio cadastro: data dessa alteração
UPDATE "Vehicle" v
SET "statusAtualizadoEm" = ev.data
FROM (
  SELECT e."veiculoId", MAX(e."data") AS data
  FROM "VehicleEvent" e
  WHERE e."tipo" = 'ALTERACAO' AND e."descricao" LIKE 'Alteração de status do veículo%'
  GROUP BY e."veiculoId"
) ev
WHERE v."id" = ev."veiculoId" AND v."statusAtualizadoEm" IS NULL;
