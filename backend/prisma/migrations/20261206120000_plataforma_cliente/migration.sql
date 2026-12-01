-- Cliente vinculado à Plataforma de Gestão (opcional). Ao escolher a plataforma no orçamento,
-- o cliente vem daqui e os veículos são os dele.
ALTER TABLE "PlataformaGestao" ADD COLUMN IF NOT EXISTS "clienteId" TEXT;

CREATE INDEX IF NOT EXISTS "PlataformaGestao_clienteId_idx" ON "PlataformaGestao"("clienteId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PlataformaGestao_clienteId_fkey') THEN
    ALTER TABLE "PlataformaGestao" ADD CONSTRAINT "PlataformaGestao_clienteId_fkey"
      FOREIGN KEY ("clienteId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Preenche pelo CNPJ: cliente da mesma oficina com o mesmo CNPJ (só dígitos) da plataforma.
-- Havendo mais de um cadastro com o mesmo CNPJ, usa o mais antigo. Não altera vínculos já feitos.
UPDATE "PlataformaGestao" p
SET "clienteId" = (
  SELECT c."id" FROM "Client" c
  WHERE c."companyId" IS NOT DISTINCT FROM p."companyId"
    AND regexp_replace(COALESCE(c."cnpj", ''), '\D', '', 'g') = p."cnpjSemMascara"
    AND p."cnpjSemMascara" <> ''
  ORDER BY c."createdAt" ASC
  LIMIT 1
)
WHERE p."clienteId" IS NULL;
