-- Gestão de Veículos (Portal do Cliente): abastecimentos e arquivos enviados pelo App Motorista,
-- e localização opcional do checklist. Não altera dados existentes.

-- AlterTable
ALTER TABLE "inspecoes" ADD COLUMN     "latitude" DOUBLE PRECISION,
ADD COLUMN     "longitude" DOUBLE PRECISION,
ADD COLUMN     "precisao_metros" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "abastecimentos" (
    "id" TEXT NOT NULL,
    "empresa_id" TEXT NOT NULL,
    "cliente_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "subfrota" TEXT,
    "driver_id" TEXT,
    "usuario_id" TEXT,
    "autor_nome" TEXT NOT NULL,
    "autor_cpf" TEXT NOT NULL,
    "km" INTEGER NOT NULL,
    "combustivel" TEXT NOT NULL,
    "litros" DECIMAL(10,3) NOT NULL,
    "valor_litro" DECIMAL(10,3) NOT NULL,
    "valor_total" DECIMAL(12,2) NOT NULL,
    "posto_nome" TEXT,
    "posto_cnpj" TEXT,
    "observacoes" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "precisao_metros" DOUBLE PRECISION,
    "abastecido_em" TIMESTAMP(3) NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL,
    "recebido_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dispositivo" TEXT,
    "conteudo_hash" TEXT NOT NULL,

    CONSTRAINT "abastecimentos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gestao_veiculo_arquivos" (
    "id" TEXT NOT NULL,
    "empresa_id" TEXT NOT NULL,
    "cliente_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "driver_id" TEXT,
    "usuario_id" TEXT,
    "inspecao_id" TEXT,
    "abastecimento_id" TEXT,
    "tipo" TEXT NOT NULL,
    "item_id" TEXT,
    "bucket" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "tamanho" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "capturado_em" TIMESTAMP(3),
    "recebido_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gestao_veiculo_arquivos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "abastecimentos_empresa_id_idx" ON "abastecimentos"("empresa_id");

-- CreateIndex
CREATE INDEX "abastecimentos_cliente_id_idx" ON "abastecimentos"("cliente_id");

-- CreateIndex
CREATE INDEX "abastecimentos_vehicle_id_abastecido_em_idx" ON "abastecimentos"("vehicle_id", "abastecido_em");

-- CreateIndex
CREATE INDEX "abastecimentos_driver_id_idx" ON "abastecimentos"("driver_id");

-- CreateIndex
CREATE INDEX "gestao_veiculo_arquivos_cliente_id_idx" ON "gestao_veiculo_arquivos"("cliente_id");

-- CreateIndex
CREATE INDEX "gestao_veiculo_arquivos_vehicle_id_recebido_em_idx" ON "gestao_veiculo_arquivos"("vehicle_id", "recebido_em");

-- CreateIndex
CREATE INDEX "gestao_veiculo_arquivos_inspecao_id_idx" ON "gestao_veiculo_arquivos"("inspecao_id");

-- CreateIndex
CREATE INDEX "gestao_veiculo_arquivos_abastecimento_id_idx" ON "gestao_veiculo_arquivos"("abastecimento_id");

-- AddForeignKey
ALTER TABLE "abastecimentos" ADD CONSTRAINT "abastecimentos_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "abastecimentos" ADD CONSTRAINT "abastecimentos_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "abastecimentos" ADD CONSTRAINT "abastecimentos_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gestao_veiculo_arquivos" ADD CONSTRAINT "gestao_veiculo_arquivos_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gestao_veiculo_arquivos" ADD CONSTRAINT "gestao_veiculo_arquivos_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gestao_veiculo_arquivos" ADD CONSTRAINT "gestao_veiculo_arquivos_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gestao_veiculo_arquivos" ADD CONSTRAINT "gestao_veiculo_arquivos_inspecao_id_fkey" FOREIGN KEY ("inspecao_id") REFERENCES "inspecoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gestao_veiculo_arquivos" ADD CONSTRAINT "gestao_veiculo_arquivos_abastecimento_id_fkey" FOREIGN KEY ("abastecimento_id") REFERENCES "abastecimentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Todo arquivo pertence a exatamente um registro (checklist ou abastecimento)
ALTER TABLE "gestao_veiculo_arquivos" ADD CONSTRAINT "gestao_veiculo_arquivos_um_registro_chk"
  CHECK (("inspecao_id" IS NOT NULL)::int + ("abastecimento_id" IS NOT NULL)::int = 1);

-- Valores do abastecimento
ALTER TABLE "abastecimentos" ADD CONSTRAINT "abastecimentos_valores_chk"
  CHECK ("km" >= 0 AND "litros" > 0 AND "valor_litro" > 0 AND "valor_total" > 0);

-- Registros recebidos do app são imutáveis: o histórico é preservado.
-- (A exclusão só acontece em cascata, ao excluir o veículo ou o cliente.)
CREATE OR REPLACE FUNCTION "gestao_veiculos_bloquear_alteracao"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Registro do App Motorista é imutável (%).', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "abastecimentos_imutavel" BEFORE UPDATE ON "abastecimentos"
  FOR EACH ROW EXECUTE FUNCTION "gestao_veiculos_bloquear_alteracao"();

CREATE TRIGGER "gestao_veiculo_arquivos_imutavel" BEFORE UPDATE ON "gestao_veiculo_arquivos"
  FOR EACH ROW EXECUTE FUNCTION "gestao_veiculos_bloquear_alteracao"();
