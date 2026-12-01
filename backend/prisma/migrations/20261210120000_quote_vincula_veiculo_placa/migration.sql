-- Orçamentos sem veículo vinculado, mas com a placa de um veículo do mesmo cliente e da mesma oficina:
-- vincula o veículo, para que o Status do Veículo seja o mesmo no orçamento e no Portal do Cliente.
UPDATE "Quote" q
SET "veiculoId" = v."id"
FROM "Vehicle" v
WHERE q."veiculoId" IS NULL
  AND q."veiculoPlaca" IS NOT NULL
  AND v."placa" = UPPER(REGEXP_REPLACE(q."veiculoPlaca", '[\s-]', '', 'g'))
  AND v."clienteId" = q."clientId"
  AND v."companyId" IS NOT DISTINCT FROM q."companyId";

-- Leva para esses veículos o status mais recente dos orçamentos (sem cancelados), quando o veículo
-- ainda não teve alteração de status registrada (mesma regra da migração 20261209120000).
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
