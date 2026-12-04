import { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { interpretAsaasEvent, isValidWebhookToken } from '../services/asaas.webhook';
import { provisionPreTenant } from '../services/tenantProvisioning.service';

const prisma = new PrismaClient();

/** Converte 'YYYY-MM-DD' do Asaas em Date (fim do dia em São Paulo). */
function parseDueDate(value?: string): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  return new Date(`${value}T23:59:59-03:00`);
}

export class WebhookController {
  /**
   * Webhook do Asaas. Substitui o antigo `handleMockPaymentSuccess`, que era público e
   * provisionava a oficina sem nenhum pagamento.
   *
   * - Pagamento confirmado/recebido da 1ª cobrança → cria a oficina (PreTenant → Company).
   * - Pagamento confirmado nas renovações → mantém a assinatura Ativa e atualiza o vencimento.
   * - Cobrança vencida → assinatura Atrasada.
   * - Assinatura removida/inativada no Asaas → Cancelada.
   */
  async handleAsaasWebhook(req: Request, res: Response) {
    if (!isValidWebhookToken(req.header('asaas-access-token'), process.env.ASAAS_WEBHOOK_TOKEN)) {
      return res.status(401).json({ error: 'Token do webhook inválido.' });
    }

    const action = interpretAsaasEvent(req.body);
    if (action.kind === 'IGNORE') {
      return res.json({ received: true, ignored: action.reason });
    }

    try {
      const company = await prisma.company.findFirst({
        where: { asaasSubscriptionId: action.subscriptionId },
      });

      if (action.kind === 'ACTIVATE') {
        const nextDueDate = parseDueDate(action.nextDueDate);
        if (company) {
          await prisma.company.update({
            where: { id: company.id },
            data: { statusAssinatura: 'Ativa', ...(nextDueDate ? { dataVencimento: nextDueDate } : {}) },
          });
          return res.json({ received: true, companyId: company.id });
        }

        const preTenant = await prisma.preTenant.findFirst({
          where: { asaasSubscriptionId: action.subscriptionId },
        });
        if (!preTenant) {
          return res.json({ received: true, ignored: 'assinatura desconhecida' });
        }
        const result = await provisionPreTenant(prisma, preTenant.id, { nextDueDate });
        console.log(
          `Oficina provisionada pelo Asaas (preTenant=${preTenant.id}, company=${result.companyId}, pagamento=${action.paymentId}).`,
        );
        return res.json({ received: true, companyId: result.companyId });
      }

      if (!company) {
        return res.json({ received: true, ignored: 'assinatura sem empresa provisionada' });
      }

      const statusAssinatura = action.kind === 'OVERDUE' ? 'Atrasada' : 'Cancelada';
      await prisma.company.update({ where: { id: company.id }, data: { statusAssinatura } });
      return res.json({ received: true, companyId: company.id, statusAssinatura });
    } catch (error) {
      // 500 faz o Asaas reenviar o evento depois.
      console.error('Erro no webhook do Asaas:', error);
      return res.status(500).json({ error: 'Erro ao processar o evento.' });
    }
  }
}
