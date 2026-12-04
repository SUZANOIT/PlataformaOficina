/**
 * Regras puras do Parcelamento Financeiro (sem banco): cronograma, centavos,
 * vencimentos mensais, situação das parcelas e rótulos. Usadas pelo serviço
 * (services/parcelamento.service.ts) e pelos testes.
 */
import { buildBoletoInstallments, parseDueDate } from '../controllers/attachment.controller';

export const MODALIDADES = {
  BOLETO: 'Boleto bancário',
  PIX: 'PIX',
  TRANSFERENCIA: 'Transferência bancária',
  OUTRO: 'Outro',
} as const;
export type Modalidade = keyof typeof MODALIDADES;
export const isModalidade = (v: unknown): v is Modalidade => typeof v === 'string' && v in MODALIDADES;

/** Forma de recebimento gravada em Contas a Receber para cada modalidade. */
export const FORMA_RECEBIMENTO: Record<Modalidade, string> = {
  BOLETO: 'Boleto',
  PIX: 'PIX',
  TRANSFERENCIA: 'Transferência',
  OUTRO: 'Outro',
};

/** Forma usada na baixa de uma parcela (pode ser diferente da modalidade do pagamento). */
export const FORMAS_PAGAMENTO = {
  PIX: 'PIX',
  BOLETO: 'Boleto bancário',
  TRANSFERENCIA: 'Transferência bancária',
  DINHEIRO: 'Dinheiro',
  CARTAO: 'Cartão',
  CHEQUE: 'Cheque',
  OUTRO: 'Outro',
} as const;
export type FormaPagamento = keyof typeof FORMAS_PAGAMENTO;
export const isFormaPagamento = (v: unknown): v is FormaPagamento => typeof v === 'string' && v in FORMAS_PAGAMENTO;

/** Forma de recebimento gravada em Contas a Receber para cada forma de pagamento da baixa. */
export const FORMA_RECEBIMENTO_BAIXA: Record<FormaPagamento, string> = {
  PIX: 'PIX', BOLETO: 'Boleto', TRANSFERENCIA: 'Transferência', DINHEIRO: 'Dinheiro', CARTAO: 'Cartão', CHEQUE: 'Cheque', OUTRO: 'Outro',
};

/** Forma padrão da baixa a partir da modalidade do pagamento. */
export const formaPadraoDaModalidade = (m: string): FormaPagamento => (isFormaPagamento(m) ? m : 'OUTRO');

/** Comprovantes: PDF ou imagem (JPG/PNG/WEBP), até 10 MB cada, até 10 por envio. */
export const COMPROVANTE_MAX_BYTES = 10 * 1024 * 1024;
export const COMPROVANTE_MAX_ARQUIVOS = 10;
export const COMPROVANTE_TIPOS: Record<string, (b: Buffer) => boolean> = {
  'application/pdf': b => b.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/jpeg': b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
};
/** Tipo real do comprovante pela assinatura do arquivo (o tipo informado pode vir errado do navegador). */
export function tipoComprovante(buffer: Buffer): string | null {
  return Object.keys(COMPROVANTE_TIPOS).find(t => COMPROVANTE_TIPOS[t](buffer)) || null;
}

/** Data AAAA-MM-DD -> DD/MM/AAAA. */
export const diaBr = (d: Date | string | null | undefined) => (d ? dateOnly(d).split('-').reverse().join('/') : '—');

export const MAX_PARCELAS = 48;

export const PARCELAMENTO_STATUS = ['ATIVO', 'CONCLUIDO', 'CANCELADO'] as const;
export type ParcelamentoStatus = typeof PARCELAMENTO_STATUS[number];

/** Status de orçamento que não podem ser parcelados. */
export const QUOTE_STATUS_NAO_PARCELAVEIS = ['Pago', 'PAGO', 'Cancelado', 'CANCELADO'];

/** Origem gravada nas contas a receber das parcelas. */
export const ORIGEM_PARCELAMENTO = 'PARCELAMENTO';

/**
 * Condição exibida para os orçamentos de um pagamento: com uma única parcela o
 * pagamento é à vista; "Parcelado" só a partir de 2 parcelas.
 */
export const condicaoPagamentoLabel = (quantidadeParcelas: number): 'À vista' | 'Parcelado' =>
  Number(quantidadeParcelas) >= 2 ? 'Parcelado' : 'À vista';

export const codigoParcelamento = (numero: number) => `PAG-${String(numero).padStart(5, '0')}`;

export const toCents = (v: number) => Math.round(Number(v) * 100);
export const fromCents = (c: number) => c / 100;
export const round2 = (v: number) => Math.round(v * 100) / 100;

/** Data de hoje (AAAA-MM-DD) no fuso de São Paulo. */
export function todaySaoPaulo(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Vencimentos são gravados ao meio-dia UTC: a data (AAAA-MM-DD) é a parte UTC. */
export const dateOnly = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

export { parseDueDate };

export interface QuoteParaParcelar { id: string; numeroOrcamento: number | null; total: number }
export interface AlocacaoParcela { quoteId: string; numeroOrcamento: number | null; valor: number }
export interface ParcelaPlanejada { numero: number; valor: number; vencimento: Date; alocacao: AlocacaoParcela[] }

/**
 * Cronograma do parcelamento:
 *  - total = soma exata dos orçamentos (em centavos);
 *  - parcelas iguais, a diferença de centavos fica na última;
 *  - vencimentos mensais a partir da 1ª parcela, mantendo o dia ou usando o
 *    último dia do mês (31/01 -> 28/02 -> 31/03);
 *  - cada parcela cobra uma parte proporcional de TODOS os orçamentos
 *    (alocarProporcional): soma por orçamento = valor do orçamento e soma por
 *    parcela = valor da parcela, em centavos exatos.
 */
export function buildCronograma(quotes: QuoteParaParcelar[], quantidade: number, primeiraParcela: Date): { total: number; parcelas: ParcelaPlanejada[] } {
  if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > MAX_PARCELAS) {
    throw new Error(`Quantidade de parcelas deve ser de 1 a ${MAX_PARCELAS}.`);
  }
  const ordenados = [...quotes].sort((a, b) => (a.numeroOrcamento ?? 0) - (b.numeroOrcamento ?? 0));
  const totalCents = ordenados.reduce((s, q) => s + toCents(q.total), 0);
  if (totalCents <= 0) throw new Error('O valor total dos orçamentos deve ser maior que zero.');
  if (totalCents < quantidade) throw new Error('O valor total não permite essa quantidade de parcelas.');

  const parcelas = buildBoletoInstallments(fromCents(totalCents), quantidade, primeiraParcela);
  const matriz = alocarProporcional(parcelas.map(p => toCents(p.valor)), ordenados.map(q => toCents(q.total)));
  return {
    total: fromCents(totalCents),
    parcelas: parcelas.map((p, i) => ({
      numero: p.numero,
      valor: p.valor,
      vencimento: p.vencimento,
      alocacao: ordenados
        .map((q, j) => ({ quoteId: q.id, numeroOrcamento: q.numeroOrcamento, valor: fromCents(matriz[i][j]) }))
        .filter(a => a.valor > 0),
    })),
  };
}

/**
 * Divide cada parcela entre os orçamentos na proporção do valor de cada um, em
 * centavos: linhas somam as parcelas e colunas somam os orçamentos (arredondamento
 * acumulado em duas dimensões, com inteiros exatos).
 */
export function alocarProporcional(parcelasCents: number[], orcamentosCents: number[]): number[][] {
  const T = BigInt(orcamentosCents.reduce((s, c) => s + c, 0));
  const somaP = parcelasCents.reduce((s, c) => s + c, 0);
  if (T <= 0n || BigInt(somaP) !== T) throw new Error('Parcelas e orçamentos com totais diferentes.');
  const acc = (l: number[]) => l.reduce<bigint[]>((a, c) => [...a, a[a.length - 1] + BigInt(c)], [0n]);
  const P = acc(parcelasCents);
  const Q = acc(orcamentosCents);
  // round(x / T) com meio para cima, para x >= 0
  const F = (i: number, j: number) => (2n * P[i] * Q[j] + T) / (2n * T);
  const m = parcelasCents.map((_, i) => orcamentosCents.map((__, j) =>
    Number(F(i + 1, j + 1) - F(i, j + 1) - F(i + 1, j) + F(i, j))));
  // Valores muito pequenos podem gerar -1 centavo: troca 2x2 que mantém as somas
  for (let i = 0; i < m.length; i++) {
    for (let j = 0; j < m[i].length; j++) {
      while (m[i][j] < 0) {
        const j2 = m[i].findIndex((v, k) => k !== j && v > 0);
        const i2 = m.findIndex((row, k) => k !== i && row[j] > 0 && j2 >= 0);
        if (j2 < 0 || i2 < 0) throw new Error('Não foi possível dividir as parcelas entre os orçamentos.');
        m[i][j]++; m[i][j2]--; m[i2][j]--; m[i2][j2]++;
      }
    }
  }
  return m;
}

/** Número da parcela com dois dígitos: 01/05, 02/05… (três dígitos acima de 99 não ocorre: máx. 48). */
export const rotuloParcela = (numero: number, total: number) => `${String(numero).padStart(2, '0')}/${String(total).padStart(2, '0')}`;

/**
 * Confere o cronograma antes de gravar: quantidade de parcelas, valores positivos,
 * soma das parcelas = total do parcelamento = soma dos orçamentos, e a parte de cada
 * orçamento somando exatamente o valor dele. Retorna o problema encontrado ou null.
 */
export function conferirCronograma(c: { total: number; parcelas: ParcelaPlanejada[] }, quotes: QuoteParaParcelar[], quantidade: number): string | null {
  if (c.parcelas.length !== quantidade) return `Foram calculadas ${c.parcelas.length} parcelas, mas foram pedidas ${quantidade}.`;
  if (c.parcelas.some(p => !(toCents(p.valor) > 0))) return 'Há parcela sem valor.';
  const totalCents = toCents(c.total);
  const somaParcelas = c.parcelas.reduce((s, p) => s + toCents(p.valor), 0);
  const somaOrcamentos = quotes.reduce((s, q) => s + toCents(q.total), 0);
  if (somaParcelas !== totalCents || somaOrcamentos !== totalCents) return 'A soma das parcelas não confere com o valor total.';
  for (const p of c.parcelas) {
    if (p.alocacao.reduce((s, a) => s + toCents(a.valor), 0) !== toCents(p.valor)) return `A divisão da parcela ${p.numero} entre os orçamentos não confere.`;
  }
  for (const q of quotes) {
    const alocado = c.parcelas.flatMap(p => p.alocacao).filter(a => a.quoteId === q.id).reduce((s, a) => s + toCents(a.valor), 0);
    if (alocado !== toCents(q.total)) return `As parcelas não somam o valor do orçamento #${q.numeroOrcamento}.`;
  }
  return null;
}

export type SituacaoParcela = 'AGUARDANDO' | 'VENCIDO' | 'PAGO' | 'CANCELADO';

export const SITUACAO_PARCELA_LABEL: Record<SituacaoParcela, string> = {
  AGUARDANDO: 'Aguardando pagamento',
  VENCIDO: 'Vencido',
  PAGO: 'Pago',
  CANCELADO: 'Cancelado',
};

/** Vencido = aguardando pagamento com vencimento anterior a hoje (São Paulo). */
export function situacaoParcela(p: { status: string; vencimento: Date | string }, today = todaySaoPaulo()): SituacaoParcela {
  if (p.status === 'PAGO') return 'PAGO';
  if (p.status === 'CANCELADO') return 'CANCELADO';
  return dateOnly(p.vencimento) < today ? 'VENCIDO' : 'AGUARDANDO';
}

const RECEBIDOS = ['RECEBIDA', 'LIQUIDADO', 'PAGO', 'PAGA'];
const CANCELADOS = ['CANCELADA', 'CANCELADO', 'REPROVADA'];

/** Status da parcela a partir da conta a receber (a baixa é feita no financeiro). */
export function parcelaStatusFromReceivable(status: string | null | undefined): 'AGUARDANDO' | 'PAGO' | 'CANCELADO' {
  const s = (status || '').toUpperCase();
  if (RECEBIDOS.includes(s)) return 'PAGO';
  if (CANCELADOS.includes(s)) return 'CANCELADO';
  return 'AGUARDANDO';
}

/** Status do parcelamento: concluído quando todas as parcelas estão pagas. */
export function statusParcelamento(atual: string, parcelas: { status: string }[]): ParcelamentoStatus {
  if (atual === 'CANCELADO') return 'CANCELADO';
  return parcelas.length > 0 && parcelas.every(p => p.status === 'PAGO') ? 'CONCLUIDO' : 'ATIVO';
}

/** Resumo de valores de um conjunto de parcelas. */
export function resumoParcelas(parcelas: { valor: number; status: string; vencimento: Date | string }[], today = todaySaoPaulo()) {
  let pago = 0, aberto = 0, vencido = 0, qtdPagas = 0, qtdVencidas = 0;
  for (const p of parcelas) {
    const s = situacaoParcela(p, today);
    const c = toCents(p.valor);
    if (s === 'PAGO') { pago += c; qtdPagas++; }
    else if (s === 'VENCIDO') { vencido += c; aberto += c; qtdVencidas++; }
    else if (s === 'AGUARDANDO') aberto += c;
  }
  const proxima = parcelas
    .filter(p => { const s = situacaoParcela(p, today); return s === 'AGUARDANDO' || s === 'VENCIDO'; })
    .sort((a, b) => dateOnly(a.vencimento).localeCompare(dateOnly(b.vencimento)))[0];
  return {
    valorPago: fromCents(pago),
    valorEmAberto: fromCents(aberto),
    valorVencido: fromCents(vencido),
    parcelasPagas: qtdPagas,
    parcelasVencidas: qtdVencidas,
    proximoVencimento: proxima ? proxima.vencimento : null,
  };
}
