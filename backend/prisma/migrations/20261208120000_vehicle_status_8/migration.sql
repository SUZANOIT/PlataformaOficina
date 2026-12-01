-- O status do cadastro do veículo passa a usar as 8 opções do Status do Veículo:
-- ATIVO -> Disponível, EM_MANUTENCAO -> Em Manutenção, INATIVO -> Indisponível, VENDIDO -> Baixado.
UPDATE "Vehicle" SET "status" = CASE UPPER("status")
    WHEN 'ATIVO' THEN 'Disponível'
    WHEN 'EM_MANUTENCAO' THEN 'Em Manutenção'
    WHEN 'INATIVO' THEN 'Indisponível'
    WHEN 'VENDIDO' THEN 'Baixado'
    ELSE "status"
  END
WHERE UPPER("status") IN ('ATIVO', 'EM_MANUTENCAO', 'INATIVO', 'VENDIDO');

ALTER TABLE "Vehicle" ALTER COLUMN "status" SET DEFAULT 'Disponível';
