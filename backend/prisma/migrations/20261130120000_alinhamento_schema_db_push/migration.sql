-- Alinhamento: alterações que só tinham sido aplicadas via "prisma db push".
-- Idempotente. Em produção (já alinhada pelo db push) não altera dados;
-- em banco novo deixa o schema igual ao schema.prisma.
-- Os DROPs abaixo já foram executados em produção pelo db push (--accept-data-loss).

-- Guincho: tarifa por plataforma/eixos/região/horário (substitui tipoGuincho/towingTypeId)
ALTER TABLE "TowingRate" DROP CONSTRAINT IF EXISTS "TowingRate_towingTypeId_fkey";
DROP INDEX IF EXISTS "TowingRate_companyId_towingTypeId_key";
ALTER TABLE "TowingRate" DROP COLUMN IF EXISTS "tipoGuincho";
ALTER TABLE "TowingRate" DROP COLUMN IF EXISTS "towingTypeId";
ALTER TABLE "TowingRate" ADD COLUMN IF NOT EXISTS "horario" TEXT NOT NULL DEFAULT 'DIURNO';
ALTER TABLE "TowingRate" ADD COLUMN IF NOT EXISTS "plataforma_id" TEXT;
ALTER TABLE "TowingRate" ADD COLUMN IF NOT EXISTS "quantidadeEixos" INTEGER NOT NULL DEFAULT 2;
ALTER TABLE "TowingRate" ADD COLUMN IF NOT EXISTS "regiao" TEXT NOT NULL DEFAULT 'Geral';
ALTER TABLE "TowingRate" ADD COLUMN IF NOT EXISTS "regraComercial" TEXT NOT NULL DEFAULT 'PADRAO';

ALTER TABLE "TowingQuote" DROP COLUMN IF EXISTS "tipoGuincho";
ALTER TABLE "TowingQuote" ADD COLUMN IF NOT EXISTS "employeeId" TEXT;
ALTER TABLE "TowingQuote" ADD COLUMN IF NOT EXISTS "horario" TEXT DEFAULT 'DIURNO';
ALTER TABLE "TowingQuote" ADD COLUMN IF NOT EXISTS "quantidadeEixos" INTEGER NOT NULL DEFAULT 2;
ALTER TABLE "TowingQuote" ADD COLUMN IF NOT EXISTS "regiao" TEXT DEFAULT 'Geral';
ALTER TABLE "TowingQuote" ADD COLUMN IF NOT EXISTS "regraComercial" TEXT DEFAULT 'PADRAO';

ALTER TABLE "TowingType" ADD COLUMN IF NOT EXISTS "description" TEXT;

-- RH: dados do colaborador
ALTER TABLE "Collaborator" ADD COLUMN IF NOT EXISTS "dataNascimento" TIMESTAMP(3);
ALTER TABLE "Collaborator" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "Collaborator" ADD COLUMN IF NOT EXISTS "endereco" TEXT;
ALTER TABLE "Collaborator" ADD COLUMN IF NOT EXISTS "estadoCivil" TEXT;
ALTER TABLE "Collaborator" ADD COLUMN IF NOT EXISTS "foto" TEXT;
ALTER TABLE "Collaborator" ADD COLUMN IF NOT EXISTS "jobRoleId" TEXT;
ALTER TABLE "Collaborator" ADD COLUMN IF NOT EXISTS "rg" TEXT;
ALTER TABLE "Collaborator" ADD COLUMN IF NOT EXISTS "towingTypeId" TEXT;
ALTER TABLE "Collaborator" ADD COLUMN IF NOT EXISTS "workScheduleId" TEXT;

-- Financeiro
ALTER TABLE "FinancialReceivable" ADD COLUMN IF NOT EXISTS "numeroEmpenho" TEXT;
ALTER TABLE "Quote" ADD COLUMN IF NOT EXISTS "valorEntrada" DOUBLE PRECISION;

ALTER TABLE "PayableQuoteLink" ADD COLUMN IF NOT EXISTS "towingQuoteId" TEXT;
ALTER TABLE "PayableQuoteLink" ALTER COLUMN "quoteId" DROP NOT NULL;
ALTER TABLE "ReceivableQuoteLink" ADD COLUMN IF NOT EXISTS "towingQuoteId" TEXT;
ALTER TABLE "ReceivableQuoteLink" ALTER COLUMN "quoteId" DROP NOT NULL;

-- SaaS: notificação para várias empresas
ALTER TABLE "saas_notifications" DROP COLUMN IF EXISTS "target_company_id";
ALTER TABLE "saas_notifications" ADD COLUMN IF NOT EXISTS "target_company_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Índices
CREATE INDEX IF NOT EXISTS "Collaborator_jobRoleId_idx" ON "Collaborator"("jobRoleId");
CREATE INDEX IF NOT EXISTS "PayableQuoteLink_towingQuoteId_idx" ON "PayableQuoteLink"("towingQuoteId");
CREATE UNIQUE INDEX IF NOT EXISTS "PayableQuoteLink_payableId_towingQuoteId_key" ON "PayableQuoteLink"("payableId", "towingQuoteId");
CREATE INDEX IF NOT EXISTS "ReceivableQuoteLink_towingQuoteId_idx" ON "ReceivableQuoteLink"("towingQuoteId");
CREATE UNIQUE INDEX IF NOT EXISTS "ReceivableQuoteLink_receivableId_towingQuoteId_key" ON "ReceivableQuoteLink"("receivableId", "towingQuoteId");
CREATE INDEX IF NOT EXISTS "TowingRate_plataforma_id_idx" ON "TowingRate"("plataforma_id");
CREATE UNIQUE INDEX IF NOT EXISTS "TowingRate_plataforma_id_quantidadeEixos_regiao_horario_reg_key" ON "TowingRate"("plataforma_id", "quantidadeEixos", "regiao", "horario", "regraComercial");

-- Chaves estrangeiras
DO $$ BEGIN
  ALTER TABLE "Collaborator" ADD CONSTRAINT "Collaborator_jobRoleId_fkey" FOREIGN KEY ("jobRoleId") REFERENCES "JobRole"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "Collaborator" ADD CONSTRAINT "Collaborator_workScheduleId_fkey" FOREIGN KEY ("workScheduleId") REFERENCES "WorkSchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "Collaborator" ADD CONSTRAINT "Collaborator_towingTypeId_fkey" FOREIGN KEY ("towingTypeId") REFERENCES "TowingType"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "PayableQuoteLink" ADD CONSTRAINT "PayableQuoteLink_towingQuoteId_fkey" FOREIGN KEY ("towingQuoteId") REFERENCES "TowingQuote"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "ReceivableQuoteLink" ADD CONSTRAINT "ReceivableQuoteLink_towingQuoteId_fkey" FOREIGN KEY ("towingQuoteId") REFERENCES "TowingQuote"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "TowingRate" ADD CONSTRAINT "TowingRate_plataforma_id_fkey" FOREIGN KEY ("plataforma_id") REFERENCES "PlataformaGestao"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "TowingQuote" ADD CONSTRAINT "TowingQuote_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Collaborator"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- TowingType -> Company: a FK antiga tinha outra regra de exclusão; recria com ON DELETE RESTRICT (igual ao schema)
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'TowingType_companyId_fkey' AND confdeltype = 'r'
  ) THEN
    ALTER TABLE "TowingType" DROP CONSTRAINT IF EXISTS "TowingType_companyId_fkey";
    ALTER TABLE "TowingType" ADD CONSTRAINT "TowingType_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
