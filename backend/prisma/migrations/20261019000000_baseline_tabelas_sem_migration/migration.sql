-- Tabelas que existiam apenas via "prisma db push" (sem migration).
-- Idempotente: em bancos onde já existem (produção), não altera nada;
-- em banco novo (homologação/teste), permite que "prisma migrate deploy" monte o schema completo.

CREATE TABLE IF NOT EXISTS "anexos_nf" (
    "id" TEXT NOT NULL,
    "ordem_servico_id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "nome_original" TEXT NOT NULL,
    "arquivo" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "tamanho" INTEGER NOT NULL,
    "valor" DOUBLE PRECISION,
    "comentario" TEXT,
    "etag" TEXT,
    "usuario_upload" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "anexos_nf_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "JobRole" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "cbo" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobRole_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CollectiveAgreement" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sindicato" TEXT NOT NULL,
    "estado" TEXT NOT NULL,
    "cidade" TEXT,
    "dataBase" TIMESTAMP(3) NOT NULL,
    "vigenciaInicio" TIMESTAMP(3) NOT NULL,
    "vigenciaFim" TIMESTAMP(3) NOT NULL,
    "pisoSalarial" DOUBLE PRECISION NOT NULL,
    "jornadaMensal" INTEGER NOT NULL,
    "jornadaSemanal" INTEGER NOT NULL,
    "limiteDiario" INTEGER,
    "percentualHE50" DOUBLE PRECISION NOT NULL,
    "percentualHE100" DOUBLE PRECISION NOT NULL,
    "percentualNoturno" DOUBLE PRECISION NOT NULL,
    "percentualPericulosidade" DOUBLE PRECISION,
    "percentualInsalubridade" DOUBLE PRECISION,
    "beneficiosObrigatorios" TEXT,
    "bancoDeHoras" BOOLEAN NOT NULL DEFAULT false,
    "descansoObrigatorio" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CollectiveAgreement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "WorkSchedule" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "entryTime" TEXT,
    "exitTime" TEXT,
    "intervalStart" TEXT,
    "intervalEnd" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkSchedule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "EmployeeDocument" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "number" TEXT,
    "category" TEXT,
    "expirationDate" TIMESTAMP(3),
    "fileUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeDocument_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "TimeAttendance" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "entryTime" TIMESTAMP(3),
    "intervalStart" TIMESTAMP(3),
    "intervalEnd" TIMESTAMP(3),
    "exitTime" TIMESTAMP(3),
    "normalHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "extraHours50" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "extraHours100" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "nightHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "bankHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeAttendance_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SalaryConfig" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "collectiveAgreementId" TEXT,
    "baseSalary" DOUBLE PRECISION NOT NULL,
    "comissaoPercentual" DOUBLE PRECISION,
    "valorAtendimento" DOUBLE PRECISION,
    "valorKm" DOUBLE PRECISION,
    "valeTransporte" DOUBLE PRECISION,
    "valeAlimentacao" DOUBLE PRECISION,
    "valeRefeicao" DOUBLE PRECISION,
    "outrosBeneficios" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalaryConfig_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "portal_impostos" (
    "id" TEXT NOT NULL,
    "empresa_id" TEXT NOT NULL,
    "competencia" TEXT NOT NULL,
    "tipo_imposto" TEXT NOT NULL,
    "valor" DOUBLE PRECISION NOT NULL,
    "vencimento" TIMESTAMP(3) NOT NULL,
    "pagamento" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'Aguardando envio',
    "observacao" TEXT,
    "created_by" TEXT,
    "deleted_at" TIMESTAMP(3),
    "payable_id" TEXT,
    "boleto" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "portal_impostos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "portal_impostos_anexos" (
    "id" TEXT NOT NULL,
    "imposto_id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "arquivo" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "tamanho" INTEGER NOT NULL,
    "hash" TEXT,
    "uploaded_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portal_impostos_anexos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "portal_comentarios" (
    "id" TEXT NOT NULL,
    "imposto_id" TEXT NOT NULL,
    "usuario" TEXT,
    "comentario" TEXT NOT NULL,
    "anexo" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portal_comentarios_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "portal_historico" (
    "id" TEXT NOT NULL,
    "imposto_id" TEXT NOT NULL,
    "usuario" TEXT,
    "acao" TEXT NOT NULL,
    "descricao" TEXT NOT NULL,
    "ip" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portal_historico_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "portal_notificacoes" (
    "id" TEXT NOT NULL,
    "usuario_id" TEXT,
    "empresa_id" TEXT,
    "referencia_id" TEXT,
    "modulo" TEXT NOT NULL,
    "tipo_evento" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "mensagem" TEXT NOT NULL,
    "icone" TEXT,
    "cor" TEXT,
    "url_destino" TEXT,
    "lida" BOOLEAN NOT NULL DEFAULT false,
    "favorita" BOOLEAN NOT NULL DEFAULT false,
    "data_leitura" TIMESTAMP(3),
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portal_notificacoes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "portal_auditoria" (
    "id" TEXT NOT NULL,
    "usuario" TEXT,
    "empresa" TEXT,
    "acao" TEXT NOT NULL,
    "ip" TEXT,
    "browser" TEXT,
    "os" TEXT,
    "device" TEXT,
    "descricao" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portal_auditoria_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "anexos_nf_ordem_servico_id_idx" ON "anexos_nf"("ordem_servico_id");

CREATE INDEX IF NOT EXISTS "JobRole_companyId_idx" ON "JobRole"("companyId");

CREATE INDEX IF NOT EXISTS "CollectiveAgreement_companyId_idx" ON "CollectiveAgreement"("companyId");

CREATE INDEX IF NOT EXISTS "WorkSchedule_companyId_idx" ON "WorkSchedule"("companyId");

CREATE INDEX IF NOT EXISTS "EmployeeDocument_employeeId_idx" ON "EmployeeDocument"("employeeId");

CREATE INDEX IF NOT EXISTS "TimeAttendance_employeeId_idx" ON "TimeAttendance"("employeeId");

CREATE UNIQUE INDEX IF NOT EXISTS "SalaryConfig_employeeId_key" ON "SalaryConfig"("employeeId");

CREATE INDEX IF NOT EXISTS "SalaryConfig_employeeId_idx" ON "SalaryConfig"("employeeId");

CREATE UNIQUE INDEX IF NOT EXISTS "portal_impostos_payable_id_key" ON "portal_impostos"("payable_id");

CREATE INDEX IF NOT EXISTS "portal_impostos_empresa_id_idx" ON "portal_impostos"("empresa_id");

CREATE INDEX IF NOT EXISTS "portal_impostos_deleted_at_idx" ON "portal_impostos"("deleted_at");

CREATE INDEX IF NOT EXISTS "portal_impostos_anexos_imposto_id_idx" ON "portal_impostos_anexos"("imposto_id");

CREATE INDEX IF NOT EXISTS "portal_comentarios_imposto_id_idx" ON "portal_comentarios"("imposto_id");

CREATE INDEX IF NOT EXISTS "portal_historico_imposto_id_idx" ON "portal_historico"("imposto_id");

CREATE INDEX IF NOT EXISTS "portal_notificacoes_usuario_id_idx" ON "portal_notificacoes"("usuario_id");

CREATE INDEX IF NOT EXISTS "portal_notificacoes_empresa_id_idx" ON "portal_notificacoes"("empresa_id");

CREATE INDEX IF NOT EXISTS "portal_auditoria_usuario_idx" ON "portal_auditoria"("usuario");

CREATE INDEX IF NOT EXISTS "portal_auditoria_empresa_idx" ON "portal_auditoria"("empresa");

DO $$ BEGIN
  ALTER TABLE "anexos_nf" ADD CONSTRAINT "anexos_nf_ordem_servico_id_fkey" FOREIGN KEY ("ordem_servico_id") REFERENCES "Quote"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "JobRole" ADD CONSTRAINT "JobRole_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CollectiveAgreement" ADD CONSTRAINT "CollectiveAgreement_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "WorkSchedule" ADD CONSTRAINT "WorkSchedule_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "EmployeeDocument" ADD CONSTRAINT "EmployeeDocument_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Collaborator"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "TimeAttendance" ADD CONSTRAINT "TimeAttendance_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Collaborator"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "SalaryConfig" ADD CONSTRAINT "SalaryConfig_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Collaborator"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "SalaryConfig" ADD CONSTRAINT "SalaryConfig_collectiveAgreementId_fkey" FOREIGN KEY ("collectiveAgreementId") REFERENCES "CollectiveAgreement"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_impostos" ADD CONSTRAINT "portal_impostos_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_impostos" ADD CONSTRAINT "portal_impostos_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_impostos_anexos" ADD CONSTRAINT "portal_impostos_anexos_imposto_id_fkey" FOREIGN KEY ("imposto_id") REFERENCES "portal_impostos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_impostos_anexos" ADD CONSTRAINT "portal_impostos_anexos_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_comentarios" ADD CONSTRAINT "portal_comentarios_imposto_id_fkey" FOREIGN KEY ("imposto_id") REFERENCES "portal_impostos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_comentarios" ADD CONSTRAINT "portal_comentarios_usuario_fkey" FOREIGN KEY ("usuario") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_historico" ADD CONSTRAINT "portal_historico_imposto_id_fkey" FOREIGN KEY ("imposto_id") REFERENCES "portal_impostos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_historico" ADD CONSTRAINT "portal_historico_usuario_fkey" FOREIGN KEY ("usuario") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_notificacoes" ADD CONSTRAINT "portal_notificacoes_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_notificacoes" ADD CONSTRAINT "portal_notificacoes_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_notificacoes" ADD CONSTRAINT "portal_notificacoes_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_auditoria" ADD CONSTRAINT "portal_auditoria_usuario_fkey" FOREIGN KEY ("usuario") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "portal_auditoria" ADD CONSTRAINT "portal_auditoria_empresa_fkey" FOREIGN KEY ("empresa") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
