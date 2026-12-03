-- Parcelamento: chave da tela de confirmação (a mesma confirmação não gera as parcelas duas vezes)
-- AlterTable
ALTER TABLE "parcelamentos" ADD COLUMN     "chave_confirmacao" VARCHAR(64);

-- CreateIndex
CREATE UNIQUE INDEX "parcelamentos_chave_confirmacao_key" ON "parcelamentos"("chave_confirmacao");

