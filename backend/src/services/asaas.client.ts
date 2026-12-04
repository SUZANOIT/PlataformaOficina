import { BillingCycle, asaasDate } from './asaas.webhook';

/**
 * Cliente mínimo da API v3 do Asaas (https://docs.asaas.com).
 *
 * Variáveis de ambiente:
 * - ASAAS_API_KEY: chave da conta (sandbox ou produção).
 * - ASAAS_BASE_URL: padrão é o sandbox; em produção use https://api.asaas.com/v3
 */
const DEFAULT_BASE_URL = 'https://api-sandbox.asaas.com/v3';

export class AsaasError extends Error {
  constructor(message: string, public status?: number, public details?: unknown) {
    super(message);
    this.name = 'AsaasError';
  }
}

export function isAsaasConfigured(): boolean {
  return Boolean(process.env.ASAAS_API_KEY);
}

async function asaasRequest<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const apiKey = process.env.ASAAS_API_KEY;
  if (!apiKey) throw new AsaasError('ASAAS_API_KEY não configurada.');
  const baseUrl = (process.env.ASAAS_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, '');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'SuzanoIT-Plataforma',
        access_token: apiKey,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      const description = Array.isArray(data?.errors) && data.errors[0]?.description;
      throw new AsaasError(description || `Asaas respondeu ${res.status}`, res.status, data?.errors);
    }
    return data as T;
  } finally {
    clearTimeout(timeout);
  }
}

interface AsaasCustomer {
  id: string;
}

interface AsaasList<T> {
  data: T[];
}

interface AsaasSubscription {
  id: string;
}

interface AsaasPayment {
  id: string;
  invoiceUrl: string;
  dueDate: string;
}

/** Reaproveita o cliente pelo CNPJ para não duplicar cadastro a cada tentativa de checkout. */
export async function findOrCreateCustomer(input: {
  cnpj: string;
  name: string;
  email: string;
  phone?: string | null;
  externalReference: string;
}): Promise<string> {
  const found = await asaasRequest<AsaasList<AsaasCustomer>>(
    'GET',
    `/customers?cpfCnpj=${encodeURIComponent(input.cnpj)}`,
  );
  if (found.data?.length) return found.data[0].id;

  const phone = input.phone ? input.phone.replace(/\D/g, '') : undefined;
  const created = await asaasRequest<AsaasCustomer>('POST', '/customers', {
    name: input.name,
    cpfCnpj: input.cnpj,
    email: input.email,
    mobilePhone: phone || undefined,
    externalReference: input.externalReference,
    notificationDisabled: false,
  });
  return created.id;
}

/**
 * Cria a assinatura com billingType UNDEFINED: o cliente escolhe Pix, boleto ou cartão
 * na página de pagamento do Asaas. Assim os dados do cartão nunca passam pelo nosso sistema.
 */
export async function createSubscription(input: {
  customerId: string;
  value: number;
  cycle: BillingCycle;
  description: string;
  externalReference: string;
}): Promise<{ subscriptionId: string; invoiceUrl: string }> {
  const subscription = await asaasRequest<AsaasSubscription>('POST', '/subscriptions', {
    customer: input.customerId,
    billingType: 'UNDEFINED',
    value: input.value,
    nextDueDate: asaasDate(new Date()),
    cycle: input.cycle,
    description: input.description,
    externalReference: input.externalReference,
  });

  const payments = await asaasRequest<AsaasList<AsaasPayment>>(
    'GET',
    `/subscriptions/${subscription.id}/payments`,
  );
  const first = payments.data?.[0];
  if (!first?.invoiceUrl) {
    throw new AsaasError('Assinatura criada, mas o Asaas não devolveu a fatura inicial.');
  }
  return { subscriptionId: subscription.id, invoiceUrl: first.invoiceUrl };
}
