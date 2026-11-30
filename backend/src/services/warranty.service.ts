/**
 * Garantia da OS — fonte única do cálculo (sistema da oficina e Portal do Cliente).
 *
 * Regras:
 *   - Prazo fixo de 90 dias para toda OS.
 *   - Começa na data em que a OS passou para "Pago" (Quote.dataPagamento, gravada
 *     pelo banco). Antes disso: aguardando pagamento.
 *   - Término = início + 90 dias. Dias restantes contados no fuso de São Paulo.
 *   - OS cancelada não tem garantia.
 * O frontend só exibe o que vem daqui (não recalcula).
 */
export const GARANTIA_DIAS = 90;
/** A partir de quantos dias restantes a garantia é destacada como "próxima do vencimento". */
export const GARANTIA_ALERTA_DIAS = 15;
const TZ = 'America/Sao_Paulo';

export type WarrantyStatus = 'ATIVA' | 'EXPIRADA' | 'AGUARDANDO_PAGAMENTO' | 'SEM_GARANTIA';

export interface WarrantyInfo {
  status: WarrantyStatus;
  prazoDias: number;
  /** 'AAAA-MM-DD' (dia do pagamento, fuso de São Paulo) */
  inicio: string | null;
  /** 'AAAA-MM-DD' (último dia coberto) */
  termino: string | null;
  diasRestantes: number | null;
  proximaDoVencimento: boolean;
  /** Texto pronto para exibir, igual nos dois sistemas. */
  descricao: string;
}

/** Dia civil 'AAAA-MM-DD' no fuso de São Paulo. */
export function dayInSaoPaulo(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

const toUtcDay = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
const addDays = (day: string, n: number) => new Date(toUtcDay(day) + n * 86_400_000).toISOString().slice(0, 10);

export function computeWarranty(
  quote: { status: string; dataPagamento?: Date | string | null },
  now: Date = new Date(),
): WarrantyInfo {
  const base = { prazoDias: GARANTIA_DIAS, inicio: null, termino: null, diasRestantes: null, proximaDoVencimento: false };

  if (quote.status === 'Cancelado') {
    return { ...base, status: 'SEM_GARANTIA', descricao: 'Sem garantia (OS cancelada)' };
  }
  if (quote.status !== 'Pago' || !quote.dataPagamento) {
    return { ...base, status: 'AGUARDANDO_PAGAMENTO', descricao: 'Aguardando pagamento – garantia ainda não iniciada' };
  }

  const inicio = dayInSaoPaulo(new Date(quote.dataPagamento));
  const termino = addDays(inicio, GARANTIA_DIAS);
  const hoje = dayInSaoPaulo(now);
  const diasRestantes = Math.round((toUtcDay(termino) - toUtcDay(hoje)) / 86_400_000);

  if (diasRestantes < 0) {
    return { ...base, status: 'EXPIRADA', inicio, termino, diasRestantes: 0, descricao: 'Garantia expirada' };
  }
  const descricao = diasRestantes === 0 ? 'Garantia termina hoje'
    : diasRestantes === 1 ? 'Garantia de 1 dia restante'
      : `Garantia de ${diasRestantes} dias restantes`;
  return {
    ...base,
    status: 'ATIVA',
    inicio,
    termino,
    diasRestantes,
    proximaDoVencimento: diasRestantes <= GARANTIA_ALERTA_DIAS,
    descricao,
  };
}
