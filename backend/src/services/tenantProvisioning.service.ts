import { PrismaClient } from '@prisma/client';

/**
 * Cria a oficina (Company), o usuário administrador e o colaborador a partir de um PreTenant pago.
 * Idempotente: um PreTenant já provisionado devolve a empresa existente.
 *
 * A senha do administrador é a que o próprio cliente definiu no cadastro (guardada só como hash
 * no PreTenant). Antes, a senha era `${cnpj}@Suzano2026`: como o CNPJ é público, qualquer pessoa
 * poderia entrar na conta antes do dono.
 */
export async function provisionPreTenant(
  prisma: PrismaClient,
  preTenantId: string,
  billing: { nextDueDate?: Date },
): Promise<{ companyId: string; alreadyProvisioned: boolean }> {
  return prisma.$transaction(async (tx) => {
    const preTenant = await tx.preTenant.findUnique({ where: { id: preTenantId } });
    if (!preTenant) throw new Error(`PreTenant ${preTenantId} não encontrado.`);

    if (preTenant.status === 'PROVISIONED') {
      const existing = await tx.company.findUnique({ where: { cnpjSemMascara: preTenant.cnpj } });
      if (existing) return { companyId: existing.id, alreadyProvisioned: true };
    }
    if (!preTenant.senhaHash) {
      throw new Error(`PreTenant ${preTenantId} sem senha definida no cadastro.`);
    }

    const company = await tx.company.create({
      data: {
        cnpj: preTenant.cnpj,
        cnpjSemMascara: preTenant.cnpj,
        razaoSocial: preTenant.razaoSocial,
        nomeFantasia: preTenant.nomeFantasia,
        email: preTenant.email,
        telefone: preTenant.telefone,
        type: 'OFICINA',
        statusAssinatura: 'Ativa',
        dataVencimento: billing.nextDueDate ?? null,
        asaasCustomerId: preTenant.asaasCustomerId,
        asaasSubscriptionId: preTenant.asaasSubscriptionId,
      },
    });

    await tx.user.create({
      data: {
        name: 'Administrador',
        email: preTenant.email,
        password: preTenant.senhaHash,
        role: 'ADMIN',
        companyId: company.id,
        status: 'ATIVO',
        mustChangePassword: false,
      },
    });

    await tx.collaborator.create({
      data: {
        nome: 'Administrador',
        email: preTenant.email,
        companyId: company.id,
        status: 'ATIVO',
        mustChangePassword: false,
      },
    });

    await tx.preTenant.update({
      where: { id: preTenant.id },
      data: { status: 'PROVISIONED', senhaHash: null },
    });

    return { companyId: company.id, alreadyProvisioned: false };
  });
}
