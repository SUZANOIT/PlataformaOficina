-- Status do Veículo único: Vehicle.status é a única fonte. As colunas Quote.statusVeiculo* deixam de
-- ser lidas e gravadas pelo sistema. Nada é apagado: os valores antigos e o histórico (QuoteHistory e
-- VehicleEvent) ficam preservados. A remoção das colunas fica para depois da validação em produção.

-- 1) Orçamentos ainda sem veículo, com a placa de um veículo do mesmo cliente e oficina: vincula
--    (mesma regra da migração 20261210120000), para que o status venha do cadastro do veículo.
UPDATE "Quote" q
SET "veiculoId" = v."id"
FROM "Vehicle" v
WHERE q."veiculoId" IS NULL
  AND q."veiculoPlaca" IS NOT NULL
  AND v."placa" = UPPER(REGEXP_REPLACE(q."veiculoPlaca", '[\s-]', '', 'g'))
  AND v."clienteId" = q."clientId"
  AND v."companyId" IS NOT DISTINCT FROM q."companyId";

-- 2) Leva para o veículo o status mais recente dos orçamentos (sem cancelados) quando o veículo ainda
--    não tem nenhuma alteração de status registrada (mesma regra das migrações 20261209/20261210).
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

-- 3) Códigos antigos que ainda restarem no cadastro (ATIVO, EM_MANUTENCAO, INATIVO, VENDIDO)
UPDATE "Vehicle" SET "status" = CASE UPPER("status")
    WHEN 'ATIVO' THEN 'Disponível'
    WHEN 'EM_MANUTENCAO' THEN 'Em Manutenção'
    WHEN 'INATIVO' THEN 'Indisponível'
    WHEN 'VENDIDO' THEN 'Baixado'
    ELSE "status"
  END
WHERE UPPER("status") IN ('ATIVO', 'EM_MANUTENCAO', 'INATIVO', 'VENDIDO');

-- 4) Documenta no banco que as colunas do orçamento são legado
COMMENT ON COLUMN "Quote"."statusVeiculo" IS 'LEGADO: sem uso. Status oficial do veículo em "Vehicle"."status".';
COMMENT ON COLUMN "Quote"."statusVeiculoAtualizadoEm" IS 'LEGADO: sem uso. Ver "Vehicle"."statusAtualizadoEm".';
COMMENT ON COLUMN "Quote"."statusVeiculoAtualizadoPor" IS 'LEGADO: sem uso. Ver "Vehicle"."statusAtualizadoPor".';
COMMENT ON COLUMN "Vehicle"."status" IS 'Status oficial e único do veículo (Frota, Portal do Cliente, orçamentos/OS e App Motorista).';
