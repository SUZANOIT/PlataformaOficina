/**
 * Garantia da OS — fonte única do cálculo (sistema da oficina e Portal do Cliente).
 *
 * Regras:
 *   - Prazo fixo de 90 dias para toda OS.
 *   - Começa na data em que a OS passou para "Pago" (Quote.dataPagamento, gravada
 *     pelo banco) ou, se antes, na data em que a OS entrou em um parcelamento
 *     (Financeiro > Parcelamento: as parcelas foram geradas). Antes disso: aguardando
 *     pagamento. Parcelamento cancelado deixa de contar.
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
  /** De onde veio o início: pagamento da OS ou geração do parcelamento. */
  origem: 'PAGAMENTO' | 'PARCELAMENTO' | null;
  /** Texto pronto para exibir, igual nos dois sistemas. */
  descricao: string;
}

/**
 * Para incluir na consulta do orçamento (include/select `parcelamentos`): o parcelamento
 * ativo ou concluído da OS (cancelado tem quoteAtivoId nulo e não conta).
 */
export const PARCELAMENTO_GARANTIA_SELECT = {
  where: { quoteAtivoId: { not: null } },
  select: { createdAt: true },
  orderBy: { createdAt: 'asc' as const },
  take: 1,
};

/** Calcula a garantia de um orçamento lido com `parcelamentos: PARCELAMENTO_GARANTIA_SELECT` e tira esse campo do retorno. */
export function withWarranty<T extends { status: string; dataPagamento?: Date | string | null; parcelamentos?: { createdAt: Date | string }[] }>(
  quote: T,
  now: Date = new Date(),
): Omit<T, 'parcelamentos'> & { garantiaInfo: WarrantyInfo } {
  const { parcelamentos, ...rest } = quote;
  return { ...rest, garantiaInfo: computeWarranty({ ...rest, parcelamentoInicio: parcelamentos?.[0]?.createdAt ?? null }, now) };
}

/** Dia civil 'AAAA-MM-DD' no fuso de São Paulo. */
export function dayInSaoPaulo(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

const toUtcDay = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
const addDays = (day: string, n: number) => new Date(toUtcDay(day) + n * 86_400_000).toISOString().slice(0, 10);

export function computeWarranty(
  quote: { status: string; dataPagamento?: Date | string | null; parcelamentoInicio?: Date | string | null },
  now: Date = new Date(),
): WarrantyInfo {
  const base = { prazoDias: GARANTIA_DIAS, inicio: null, termino: null, diasRestantes: null, proximaDoVencimento: false, origem: null };

  if (quote.status === 'Cancelado') {
    return { ...base, status: 'SEM_GARANTIA', descricao: 'Sem garantia (OS cancelada)' };
  }
  const pago = quote.status === 'Pago' && quote.dataPagamento ? dayInSaoPaulo(new Date(quote.dataPagamento)) : null;
  const parcelado = quote.parcelamentoInicio ? dayInSaoPaulo(new Date(quote.parcelamentoInicio)) : null;
  if (!pago && !parcelado) {
    return { ...base, status: 'AGUARDANDO_PAGAMENTO', descricao: 'Aguardando pagamento – garantia ainda não iniciada' };
  }

  // Vale o que aconteceu primeiro (OS parcelada e depois marcada como Paga não reinicia a garantia)
  const origem: WarrantyInfo['origem'] = parcelado && (!pago || parcelado <= pago) ? 'PARCELAMENTO' : 'PAGAMENTO';
  const inicio = (origem === 'PARCELAMENTO' ? parcelado : pago)!;
  const termino = addDays(inicio, GARANTIA_DIAS);
  const hoje = dayInSaoPaulo(now);
  const diasRestantes = Math.round((toUtcDay(termino) - toUtcDay(hoje)) / 86_400_000);

  if (diasRestantes < 0) {
    return { ...base, status: 'EXPIRADA', origem, inicio, termino, diasRestantes: 0, descricao: 'Garantia expirada' };
  }
  const descricao = diasRestantes === 0 ? 'Garantia termina hoje'
    : diasRestantes === 1 ? 'Garantia de 1 dia restante'
      : `Garantia de ${diasRestantes} dias restantes`;
  return {
    ...base,
    status: 'ATIVA',
    origem,
    inicio,
    termino,
    diasRestantes,
    proximaDoVencimento: diasRestantes <= GARANTIA_ALERTA_DIAS,
    descricao,
  };
}
