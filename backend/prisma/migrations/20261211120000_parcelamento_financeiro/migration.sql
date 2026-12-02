-- Parcelamento Financeiro: orçamentos de um cliente divididos em parcelas (cada parcela é uma
-- conta em Contas a Receber com origem_tipo 'PARCELAMENTO'). Ver services/parcelamento.service.ts.

-- CreateTable
CREATE TABLE "parcelamentos" (
    "id" TEXT NOT NULL,
    "numero" SERIAL NOT NULL,
    "company_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "modalidade" VARCHAR(20) NOT NULL,
    "modalidade_descricao" VARCHAR(120),
    "valor_total" DOUBLE PRECISION NOT NULL,
    "quantidade_parcelas" INTEGER NOT NULL,
    "data_primeira_parcela" TIMESTAMP(3) NOT NULL,
    "observacoes" TEXT,
    "status" VARCHAR(20) NOT NULL DEFAULT 'ATIVO',
    "criado_por_id" TEXT,
    "criado_por_nome" VARCHAR(255) NOT NULL,
    "concluido_em" TIMESTAMP(3),
    "cancelado_em" TIMESTAMP(3),
    "cancelado_por_nome" VARCHAR(255),
    "motivo_cancelamento" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parcelamentos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parcelamento_orcamentos" (
    "id" TEXT NOT NULL,
    "parcelamento_id" TEXT NOT NULL,
    "quote_id" TEXT NOT NULL,
    "valor" DOUBLE PRECISION NOT NULL,
    "quote_ativo_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parcelamento_orcamentos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parcelamento_parcelas" (
    "id" TEXT NOT NULL,
    "parcelamento_id" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "valor" DOUBLE PRECISION NOT NULL,
    "vencimento" TIMESTAMP(3) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'AGUARDANDO',
    "data_pagamento" TIMESTAMP(3),
    "alocacao" JSONB NOT NULL DEFAULT '[]',
    "receivable_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parcelamento_parcelas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parcelamento_anexos" (
    "id" TEXT NOT NULL,
    "parcelamento_id" TEXT NOT NULL,
    "parcela_id" TEXT NOT NULL,
    "nome_original" TEXT NOT NULL,
    "arquivo" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "tamanho" INTEGER NOT NULL,
    "etag" TEXT,
    "usuario_upload" TEXT NOT NULL,
    "parcela_ativa_id" TEXT,
    "removido_em" TIMESTAMP(3),
    "removido_por" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parcelamento_anexos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parcelamento_historico" (
    "id" TEXT NOT NULL,
    "parcelamento_id" TEXT NOT NULL,
    "acao" VARCHAR(50) NOT NULL,
    "descricao" TEXT NOT NULL,
    "usuario_id" TEXT,
    "usuario_nome" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parcelamento_historico_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "parcelamentos_numero_key" ON "parcelamentos"("numero");

-- CreateIndex
CREATE INDEX "parcelamentos_company_id_status_idx" ON "parcelamentos"("company_id", "status");

-- CreateIndex
CREATE INDEX "parcelamentos_client_id_idx" ON "parcelamentos"("client_id");

-- CreateIndex
CREATE INDEX "parcelamentos_created_at_idx" ON "parcelamentos"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "parcelamento_orcamentos_quote_ativo_id_key" ON "parcelamento_orcamentos"("quote_ativo_id");

-- CreateIndex
CREATE INDEX "parcelamento_orcamentos_quote_id_idx" ON "parcelamento_orcamentos"("quote_id");

-- CreateIndex
CREATE UNIQUE INDEX "parcelamento_orcamentos_parcelamento_id_quote_id_key" ON "parcelamento_orcamentos"("parcelamento_id", "quote_id");

-- CreateIndex
CREATE UNIQUE INDEX "parcelamento_parcelas_receivable_id_key" ON "parcelamento_parcelas"("receivable_id");

-- CreateIndex
CREATE INDEX "parcelamento_parcelas_vencimento_idx" ON "parcelamento_parcelas"("vencimento");

-- CreateIndex
CREATE UNIQUE INDEX "parcelamento_parcelas_parcelamento_id_numero_key" ON "parcelamento_parcelas"("parcelamento_id", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "parcelamento_anexos_parcela_ativa_id_key" ON "parcelamento_anexos"("parcela_ativa_id");

-- CreateIndex
CREATE INDEX "parcelamento_anexos_parcelamento_id_idx" ON "parcelamento_anexos"("parcelamento_id");

-- CreateIndex
CREATE INDEX "parcelamento_anexos_parcela_id_idx" ON "parcelamento_anexos"("parcela_id");

-- CreateIndex
CREATE INDEX "parcelamento_historico_parcelamento_id_idx" ON "parcelamento_historico"("parcelamento_id");

-- AddForeignKey
ALTER TABLE "parcelamentos" ADD CONSTRAINT "parcelamentos_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parcelamentos" ADD CONSTRAINT "parcelamentos_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parcelamento_orcamentos" ADD CONSTRAINT "parcelamento_orcamentos_parcelamento_id_fkey" FOREIGN KEY ("parcelamento_id") REFERENCES "parcelamentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parcelamento_orcamentos" ADD CONSTRAINT "parcelamento_orcamentos_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "Quote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parcelamento_parcelas" ADD CONSTRAINT "parcelamento_parcelas_parcelamento_id_fkey" FOREIGN KEY ("parcelamento_id") REFERENCES "parcelamentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parcelamento_parcelas" ADD CONSTRAINT "parcelamento_parcelas_receivable_id_fkey" FOREIGN KEY ("receivable_id") REFERENCES "FinancialReceivable"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parcelamento_anexos" ADD CONSTRAINT "parcelamento_anexos_parcelamento_id_fkey" FOREIGN KEY ("parcelamento_id") REFERENCES "parcelamentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parcelamento_anexos" ADD CONSTRAINT "parcelamento_anexos_parcela_id_fkey" FOREIGN KEY ("parcela_id") REFERENCES "parcelamento_parcelas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parcelamento_historico" ADD CONSTRAINT "parcelamento_historico_parcelamento_id_fkey" FOREIGN KEY ("parcelamento_id") REFERENCES "parcelamentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Regras garantidas pelo banco
-- Um orçamento em no máximo um parcelamento ativo: quote_ativo_id (único) = quote_id enquanto ativo
ALTER TABLE "parcelamento_orcamentos" ADD CONSTRAINT "parcelamento_orcamentos_quote_ativo_chk"
  CHECK ("quote_ativo_id" IS NULL OR "quote_ativo_id" = "quote_id");
-- Um boleto atual por parcela
ALTER TABLE "parcelamento_anexos" ADD CONSTRAINT "parcelamento_anexos_parcela_ativa_chk"
  CHECK ("parcela_ativa_id" IS NULL OR "parcela_ativa_id" = "parcela_id");
ALTER TABLE "parcelamentos" ADD CONSTRAINT "parcelamentos_status_chk"
  CHECK ("status" IN ('ATIVO', 'CONCLUIDO', 'CANCELADO'));
ALTER TABLE "parcelamentos" ADD CONSTRAINT "parcelamentos_modalidade_chk"
  CHECK ("modalidade" IN ('BOLETO', 'PIX', 'TRANSFERENCIA', 'OUTRO'));
ALTER TABLE "parcelamentos" ADD CONSTRAINT "parcelamentos_valores_chk"
  CHECK ("valor_total" > 0 AND "quantidade_parcelas" >= 1);
ALTER TABLE "parcelamento_parcelas" ADD CONSTRAINT "parcelamento_parcelas_status_chk"
  CHECK ("status" IN ('AGUARDANDO', 'PAGO', 'CANCELADO'));
ALTER TABLE "parcelamento_parcelas" ADD CONSTRAINT "parcelamento_parcelas_valor_chk"
  CHECK ("valor" > 0);
