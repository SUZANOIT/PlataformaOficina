import { timingSafeEqual } from 'node:crypto';

/**
 * Regras puras do webhook do Asaas (sem banco, sem rede), para poderem ser testadas.
 *
 * O Asaas envia o token configurado no painel (Integrações > Webhooks) no cabeçalho
 * `asaas-access-token`. Sem esse token conferido, qualquer pessoa poderia chamar a rota
 * e provisionar uma oficina sem pagar — era o problema do webhook simulado.
 */
export function isValidWebhookToken(received: unknown, expected: string | undefined): boolean {
  if (!expected || typeof received !== 'string' || received.length === 0) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export type AsaasWebhookAction =
  | { kind: 'ACTIVATE'; subscriptionId: string; paymentId: string; nextDueDate?: string }
  | { kind: 'OVERDUE'; subscriptionId: string; paymentId: string }
  | { kind: 'CANCEL'; subscriptionId: string }
  | { kind: 'IGNORE'; reason: string };

/** Pagamento confirmado: cartão gera PAYMENT_CONFIRMED; Pix e boleto geram PAYMENT_RECEIVED. */
const PAID_EVENTS = new Set(['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED']);
const OVERDUE_EVENTS = new Set(['PAYMENT_OVERDUE']);
const CANCEL_EVENTS = new Set(['SUBSCRIPTION_DELETED', 'SUBSCRIPTION_INACTIVATED']);

/** Traduz o corpo do webhook do Asaas na ação que o sistema deve tomar. */
export function interpretAsaasEvent(body: any): AsaasWebhookAction {
  const event = typeof body?.event === 'string' ? body.event : '';
  if (!event) return { kind: 'IGNORE', reason: 'evento ausente' };

  if (CANCEL_EVENTS.has(event)) {
    const subscriptionId = body?.subscription?.id;
    if (typeof subscriptionId !== 'string' || !subscriptionId) {
      return { kind: 'IGNORE', reason: `${event} sem assinatura` };
    }
    return { kind: 'CANCEL', subscriptionId };
  }

  const payment = body?.payment;
  const subscriptionId = payment?.subscription;
  const paymentId = payment?.id;
  if (typeof subscriptionId !== 'string' || !subscriptionId || typeof paymentId !== 'string') {
    // Cobranças avulsas (sem assinatura) não mexem no licenciamento.
    return { kind: 'IGNORE', reason: `${event} fora de assinatura` };
  }

  if (PAID_EVENTS.has(event)) {
    return { kind: 'ACTIVATE', subscriptionId, paymentId, nextDueDate: payment?.dueDate };
  }
  if (OVERDUE_EVENTS.has(event)) {
    return { kind: 'OVERDUE', subscriptionId, paymentId };
  }
  return { kind: 'IGNORE', reason: `evento ${event} não tratado` };
}

export type BillingCycle = 'MONTHLY' | 'YEARLY';

/** Valor e ciclo cobrados no Asaas a partir do plano escolhido. */
export function subscriptionValue(plan: { valorMensal: number; valorAnual: number }, cycle: BillingCycle): number {
  const value = cycle === 'YEARLY' ? plan.valorAnual : plan.valorMensal;
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error('Plano sem valor válido para cobrança.');
  }
  return Math.round(value * 100) / 100;
}

/** Data no formato YYYY-MM-DD do Asaas, no fuso de São Paulo. */
export function asaasDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}
