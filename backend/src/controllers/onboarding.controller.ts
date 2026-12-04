import { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { AsaasError, createSubscription, findOrCreateCustomer, isAsaasConfigured } from '../services/asaas.client';
import { BillingCycle, subscriptionValue } from '../services/asaas.webhook';

const prisma = new PrismaClient();

export class OnboardingController {
  
  // 1. Busca Planos
  async getPlans(req: Request, res: Response) {
    try {
      const plans = await prisma.saaSPlan.findMany({
        where: { ativo: true },
        orderBy: { valorMensal: 'asc' }
      });
      res.json(plans);
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: 'Erro ao buscar planos.' });
    }
  }

  // 2. Valida CNPJ
  async validateCnpj(req: Request, res: Response) {
    const { cnpj } = req.body;
    if (!cnpj) {
      return res.status(400).json({ error: 'CNPJ obrigatório.' });
    }

    try {
      const cleanCnpj = cnpj.replace(/\D/g, '');
      if (cleanCnpj.length !== 14) {
        return res.status(400).json({ error: 'CNPJ inválido. Deve conter 14 dígitos.' });
      }

      // 1. Verifica se o CNPJ já é de um Tenant existente (Company)
      const existingCompany = await prisma.company.findUnique({
        where: { cnpjSemMascara: cleanCnpj }
      });

      if (existingCompany) {
        return res.status(400).json({ error: 'Este CNPJ já possui uma conta ativa no sistema.' });
      }

      // 2. Verifica se já existe um PreTenant ativado (PROVISIONED)
      const existingPreTenant = await prisma.preTenant.findUnique({
        where: { cnpj: cleanCnpj }
      });

      if (existingPreTenant && existingPreTenant.status === 'PROVISIONED') {
        return res.status(400).json({ error: 'Este CNPJ já possui uma conta ativada no sistema.' });
      }

      // 3. Consulta CNPJ automática na BrasilAPI
      let companyData = {
        razaoSocial: '',
        nomeFantasia: '',
        telefone: '',
        email: ''
      };

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4000); // 4s timeout
        
        const apiRes = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cleanCnpj}`, {
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        if (apiRes.ok) {
          const apiData = await apiRes.json() as any;
          companyData.razaoSocial = apiData.razao_social || '';
          companyData.nomeFantasia = apiData.nome_fantasia || apiData.razao_social || '';
          companyData.telefone = apiData.ddd_telefone_1 ? `(${apiData.ddd_telefone_1.substring(0, 2)}) ${apiData.ddd_telefone_1.substring(2)}` : '';
          companyData.email = apiData.email || '';
        }
      } catch (apiErr) {
        console.warn('Erro ao consultar BrasilAPI (usando fallback):', apiErr);
      }

      // Se falhar ou vier em branco, usamos mocks realistas
      if (!companyData.razaoSocial) {
        companyData.razaoSocial = 'Oficina Exemplo LTDA';
        companyData.nomeFantasia = 'Oficina Exemplo';
      }

      res.json({
        message: 'CNPJ válido e disponível.',
        company: companyData
      });
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: 'Erro ao validar CNPJ.' });
    }
  }

  // 3. Checkout: cria o PreTenant e a assinatura no Asaas, e devolve o link de pagamento
  async checkout(req: Request, res: Response) {
    const { cnpj, razaoSocial, nomeFantasia, email, telefone, planId, senha } = req.body;
    const ciclo: BillingCycle = req.body.ciclo === 'YEARLY' ? 'YEARLY' : 'MONTHLY';

    if (!cnpj || !email || !planId || !razaoSocial) {
      return res.status(400).json({ error: 'Dados obrigatórios faltando.' });
    }
    if (typeof senha !== 'string' || senha.length < 8) {
      return res.status(400).json({ error: 'A senha precisa ter pelo menos 8 caracteres.' });
    }
    const cleanCnpj = String(cnpj).replace(/\D/g, '');
    if (cleanCnpj.length !== 14) {
      return res.status(400).json({ error: 'CNPJ inválido. Deve conter 14 dígitos.' });
    }
    if (!isAsaasConfigured()) {
      console.error('Checkout recusado: ASAAS_API_KEY não configurada.');
      return res.status(503).json({ error: 'Pagamento indisponível no momento. Tente novamente mais tarde.' });
    }

    try {
      const plan = await prisma.saaSPlan.findFirst({ where: { id: planId, ativo: true } });
      if (!plan) {
        return res.status(400).json({ error: 'Plano inválido.' });
      }
      const valor = subscriptionValue(plan, ciclo);
      const senhaHash = await bcrypt.hash(senha, 10);

      // Evita duplicação se o usuário tentar checkout várias vezes
      let preTenant = await prisma.preTenant.findUnique({ where: { cnpj: cleanCnpj } });
      if (preTenant?.status === 'PROVISIONED') {
        return res.status(400).json({ error: 'Esta conta já foi ativada.' });
      }

      // Nova tentativa com o mesmo plano reaproveita a fatura já aberta, para o cliente
      // não pagar uma cobrança antiga que o sistema deixou de reconhecer.
      if (preTenant?.asaasSubscriptionId && preTenant.invoiceUrl && preTenant.planId === planId) {
        await prisma.preTenant.update({
          where: { id: preTenant.id },
          data: { razaoSocial, nomeFantasia, email, telefone, senhaHash },
        });
        return res.json({ preTenantId: preTenant.id, invoiceUrl: preTenant.invoiceUrl });
      }

      const dados = { razaoSocial, nomeFantasia, email, telefone, planId, senhaHash, status: 'PENDING_PAYMENT' };
      preTenant = preTenant
        ? await prisma.preTenant.update({ where: { id: preTenant.id }, data: dados })
        : await prisma.preTenant.create({ data: { cnpj: cleanCnpj, ...dados } });

      const customerId = await findOrCreateCustomer({
        cnpj: cleanCnpj,
        name: razaoSocial,
        email,
        phone: telefone,
        externalReference: preTenant.id,
      });

      // Troca de plano gera nova assinatura; o webhook só reconhece a última gravada no PreTenant.
      const { subscriptionId, invoiceUrl } = await createSubscription({
        customerId,
        value: valor,
        cycle: ciclo,
        description: `Suzano IT - Plano ${plan.nome} (${ciclo === 'YEARLY' ? 'anual' : 'mensal'})`,
        externalReference: preTenant.id,
      });

      await prisma.preTenant.update({
        where: { id: preTenant.id },
        data: {
          asaasCustomerId: customerId,
          asaasSubscriptionId: subscriptionId,
          paymentIntentId: subscriptionId,
          invoiceUrl,
        },
      });

      res.json({ preTenantId: preTenant.id, invoiceUrl });
    } catch (error) {
      console.error('Erro ao gerar checkout no Asaas:', error);
      const message = error instanceof AsaasError ? error.message : 'Erro ao gerar checkout.';
      res.status(error instanceof AsaasError ? 502 : 500).json({ error: message });
    }
  }

  // 4. Situação do cadastro, consultada pela tela enquanto o cliente paga
  async status(req: Request, res: Response) {
    const id = String(req.params.preTenantId || '');
    try {
      const preTenant = await prisma.preTenant.findUnique({
        where: { id },
        select: { status: true, invoiceUrl: true },
      });
      if (!preTenant) return res.status(404).json({ error: 'Cadastro não encontrado.' });
      res.json({ status: preTenant.status, invoiceUrl: preTenant.invoiceUrl });
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: 'Erro ao consultar o cadastro.' });
    }
  }
}
