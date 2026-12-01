import { isCancelledStatus, isReceivedStatus } from './portalGestor.financials';

/** Parcela de Contas a Receber gerada a partir de um boleto anexado à OS. */
export interface BoletoParcelaRow {
  valor: number;
  vencimento: Date;
  status: string;
  dataRecebimento: Date | null;
}

export type SituacaoBoleto = 'EM_ABERTO' | 'VENCIDO' | 'PAGO' | 'CANCELADO';

const situacaoParcela = (p: BoletoParcelaRow, now: Date): SituacaoBoleto =>
  isReceivedStatus(p.status) ? 'PAGO'
    : isCancelledStatus(p.status) ? 'CANCELADO'
      : new Date(p.vencimento) < now ? 'VENCIDO' : 'EM_ABERTO';

/**
 * Situação do boleto no portal a partir das parcelas em Contas a Receber
 * (a baixa é feita no financeiro da oficina). Boletos antigos, sem parcelas,
 * usam o valor e o vencimento gravados no anexo.
 */
export function summarizeBoleto(
  anexo: { valor: number | null; vencimento: Date | null },
  rows: BoletoParcelaRow[],
  now = new Date(),
) {
  if (rows.length === 0) {
    const valor = anexo.valor ?? 0;
    const situacao: SituacaoBoleto = anexo.vencimento && new Date(anexo.vencimento) < now ? 'VENCIDO' : 'EM_ABERTO';
    return {
      valor: anexo.valor, vencimento: anexo.vencimento, situacao, parcelas: [], parcelasPagas: 0, totalParcelas: 0,
      valorEmAberto: valor, valorVencido: situacao === 'VENCIDO' ? valor : 0, dataPagamento: null as Date | null,
    };
  }

  const parcelas = [...rows]
    .sort((a, b) => new Date(a.vencimento).getTime() - new Date(b.vencimento).getTime())
    .map((p, i) => ({
      numero: i + 1,
      valor: p.valor,
      vencimento: p.vencimento,
      situacao: situacaoParcela(p, now),
      dataPagamento: isReceivedStatus(p.status) ? p.dataRecebimento : null,
    }));
  const ativas = parcelas.filter(p => p.situacao !== 'CANCELADO');
  const abertas = ativas.filter(p => p.situacao === 'EM_ABERTO' || p.situacao === 'VENCIDO');
  const soma = (l: typeof parcelas) => Math.round(l.reduce((s, p) => s + p.valor, 0) * 100) / 100;

  const situacao: SituacaoBoleto = ativas.length === 0 ? 'CANCELADO'
    : abertas.length === 0 ? 'PAGO'
      : abertas.some(p => p.situacao === 'VENCIDO') ? 'VENCIDO' : 'EM_ABERTO';
  // Mostra o próximo vencimento em aberto (ou o último, se já estiver tudo pago/cancelado)
  const vencimento = (abertas[0] || parcelas[parcelas.length - 1]).vencimento;
  const ultimaPaga = ativas.filter(p => p.dataPagamento).map(p => p.dataPagamento as Date)
    .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] || null;

  return {
    valor: soma(ativas),
    vencimento,
    situacao,
    parcelas,
    parcelasPagas: ativas.filter(p => p.situacao === 'PAGO').length,
    totalParcelas: ativas.length,
    valorEmAberto: soma(abertas),
    valorVencido: soma(abertas.filter(p => p.situacao === 'VENCIDO')),
    dataPagamento: situacao === 'PAGO' ? ultimaPaga : null,
  };
}
