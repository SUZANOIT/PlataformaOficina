-- Gateway Asaas: liga o cadastro (PreTenant) e a oficina (Company) à assinatura no Asaas.
-- Só adiciona colunas e índices; não altera dados existentes.
ALTER TABLE "PreTenant" ADD COLUMN IF NOT EXISTS "asaasCustomerId" TEXT;
ALTER TABLE "PreTenant" ADD COLUMN IF NOT EXISTS "asaasSubscriptionId" TEXT;
ALTER TABLE "PreTenant" ADD COLUMN IF NOT EXISTS "invoiceUrl" TEXT;
ALTER TABLE "PreTenant" ADD COLUMN IF NOT EXISTS "senhaHash" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "PreTenant_asaasSubscriptionId_key" ON "PreTenant"("asaasSubscriptionId");

ALTER TABLE "Company" ADD COLUMN IF NOT EXISTS "asaas_customer_id" TEXT;
ALTER TABLE "Company" ADD COLUMN IF NOT EXISTS "asaas_subscription_id" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Company_asaas_subscription_id_key" ON "Company"("asaas_subscription_id");
