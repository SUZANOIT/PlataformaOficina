-- Reversão da migração 20261214120000_checklist_cliente (checklist parametrizável pelo cliente).
-- ATENÇÃO: apaga os checklists personalizados pelos clientes, as categorias e as cópias de versões.
-- As inspeções feitas com o checklist do cliente continuam (respostas guardam a cópia de cada pergunta),
-- mas perdem o tipo de resposta e o valor informado. Faça backup antes. Depois de rodar, remova a linha da
-- migração em "_prisma_migrations" e volte o código para a versão anterior.
BEGIN;

DELETE FROM "checklist_modelos" WHERE "escopo" <> 'OFICINA';

ALTER TABLE "ocorrencias" DROP COLUMN IF EXISTS "categoria_nome";
ALTER TABLE "inspecao_respostas" DROP COLUMN IF EXISTS "categoria_ordem";
ALTER TABLE "inspecao_respostas" DROP COLUMN IF EXISTS "categoria_nome";
ALTER TABLE "inspecao_respostas" DROP COLUMN IF EXISTS "valor";
ALTER TABLE "inspecao_respostas" DROP COLUMN IF EXISTS "tipo_resposta";

DROP TABLE IF EXISTS "checklist_modelo_versoes";

ALTER TABLE "checklist_modelo_itens" DROP CONSTRAINT IF EXISTS "checklist_modelo_itens_categoria_id_fkey";
DROP INDEX IF EXISTS "checklist_modelo_itens_categoria_id_idx";
ALTER TABLE "checklist_modelo_itens"
  DROP COLUMN IF EXISTS "categoria_id", DROP COLUMN IF EXISTS "detalhe", DROP COLUMN IF EXISTS "tipo_resposta",
  DROP COLUMN IF EXISTS "obrigatorio", DROP COLUMN IF EXISTS "permite_observacao", DROP COLUMN IF EXISTS "permite_foto",
  DROP COLUMN IF EXISTS "aplicacao", DROP COLUMN IF EXISTS "excluido_em";

DROP TABLE IF EXISTS "checklist_categorias";

ALTER TABLE "checklist_modelos" DROP CONSTRAINT IF EXISTS "checklist_modelos_escopo_chk";
ALTER TABLE "checklist_modelos" DROP CONSTRAINT IF EXISTS "checklist_modelos_cliente_id_fkey";
DROP INDEX IF EXISTS "checklist_modelos_cliente_id_idx";
DROP INDEX IF EXISTS "checklist_modelos_empresa_id_escopo_tipo_key";
ALTER TABLE "checklist_modelos" DROP COLUMN IF EXISTS "escopo", DROP COLUMN IF EXISTS "cliente_id";
CREATE UNIQUE INDEX IF NOT EXISTS "checklist_modelos_empresa_id_tipo_key" ON "checklist_modelos"("empresa_id", "tipo");

COMMIT;
