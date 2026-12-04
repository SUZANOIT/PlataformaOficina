import type { ParcelamentoDetalhe } from '../services/parcelamento';
import type { ParcelamentoPdfData } from '../components/ParcelamentoPdfTemplate';

/**
 * Pré-visualização do cronograma do parcelamento (mesma regra do backend,
 * services/parcelamento.rules.ts — o servidor recalcula e valida ao confirmar):
 * centavos exatos, diferença na última parcela, vencimentos mensais mantendo o
 * dia ou o último dia do mês, parcelas atribuídas aos orçamentos em ordem.
 */
export interface QuotePreview { id: string; numeroOrcamento: number; valor: number }
export interface ParcelaPreview { numero: number; valor: number; vencimento: string; orcamentos: { numeroOrcamento: number; valor: number }[] }

export const MAX_PARCELAS = 48;

const cents = (v: number) => Math.round(Number(v) * 100);

/** Data AAAA-MM-DD + n meses, limitando ao último dia do mês (31/01 + 1 = 28/02). */
export function addMonthsIso(iso: string, months: number) {
  const [y, m, d] = iso.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

export const isIsoDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T12:00:00Z`).getTime())
  && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;

export function totalOrcamentos(quotes: { valor: number }[]) {
  return quotes.reduce((s, q) => s + cents(q.valor), 0) / 100;
}

/** Mesma divisão proporcional do backend (alocarProporcional): cada parcela cobra parte de todos os orçamentos. */
export function alocarProporcional(parcelasCents: number[], orcamentosCents: number[]): number[][] {
  const T = BigInt(orcamentosCents.reduce((s, c) => s + c, 0));
  const acc = (l: number[]) => l.reduce<bigint[]>((a, c) => [...a, a[a.length - 1] + BigInt(c)], [BigInt(0)]);
  const P = acc(parcelasCents);
  const Q = acc(orcamentosCents);
  const two = BigInt(2);
  const F = (i: number, j: number) => (two * P[i] * Q[j] + T) / (two * T);
  const m = parcelasCents.map((_, i) => orcamentosCents.map((__, j) => Number(F(i + 1, j + 1) - F(i, j + 1) - F(i + 1, j) + F(i, j))));
  for (let i = 0; i < m.length; i++) {
    for (let j = 0; j < m[i].length; j++) {
      while (m[i][j] < 0) {
        const j2 = m[i].findIndex((v, k) => k !== j && v > 0);
        const i2 = m.findIndex((row, k) => k !== i && row[j] > 0);
        if (j2 < 0 || i2 < 0) return m;
        m[i][j]++; m[i][j2]--; m[i2][j]--; m[i2][j2]++;
      }
    }
  }
  return m;
}

export function previewCronograma(quotes: QuotePreview[], quantidade: number, primeira: string): ParcelaPreview[] {
  if (!quotes.length || !Number.isInteger(quantidade) || quantidade < 1 || quantidade > MAX_PARCELAS || !isIsoDate(primeira)) return [];
  const ordered = [...quotes].sort((a, b) => a.numeroOrcamento - b.numeroOrcamento);
  const total = ordered.reduce((s, q) => s + cents(q.valor), 0);
  if (total < quantidade) return [];
  const base = Math.floor(total / quantidade);
  const parcelas = Array.from({ length: quantidade }, (_, k) => (k === quantidade - 1 ? total - base * (quantidade - 1) : base));
  const m = alocarProporcional(parcelas, ordered.map(q => cents(q.valor)));
  return parcelas.map((valorC, k) => ({
    numero: k + 1,
    valor: valorC / 100,
    vencimento: addMonthsIso(primeira, k),
    // A coluna "Orçamentos" lista sempre todos os orçamentos do parcelamento
    orcamentos: ordered.map((q, j) => ({ numeroOrcamento: q.numeroOrcamento, valor: m[k][j] / 100 })),
  }));
}

/** Número da parcela com dois dígitos: 01/05. */
/** Condição do pagamento: 1 parcela é à vista; "Parcelado" só a partir de 2 (mesma regra do backend). */
export const condicaoPagamentoLabel = (quantidadeParcelas: number): 'À vista' | 'Parcelado' =>
  Number(quantidadeParcelas) >= 2 ? 'Parcelado' : 'À vista';

/** "À vista" (1 parcela) ou "Parcelado em Nx" (2 ou mais). */
export const formatCondicaoPagamento = (quantidadeParcelas: number) =>
  condicaoPagamentoLabel(quantidadeParcelas) === 'Parcelado' ? `Parcelado em ${quantidadeParcelas}x` : 'À vista';

/**
 * Forma de pagamento do orçamento: "Parcelado" com 1 parcela é "À vista";
 * com 2 ou mais, "Parcelado em Nx". Outras condições aparecem como gravadas.
 */
export function formatCondicaoOrcamento(condicao?: string | null, parcelas?: number | null) {
  if (condicao === 'Parcelado') return formatCondicaoPagamento(Number(parcelas) || 1);
  return condicao || '';
}

export const rotuloParcela = (numero: number, total: number) => `${String(numero).padStart(2, '0')}/${String(total).padStart(2, '0')}`;

/** DD/MM/AAAA de uma data gravada como dia (vencimentos ao meio-dia UTC). */
export const formatDia = (v?: string | null) => (v ? v.slice(0, 10).split('-').reverse().join('/') : '—');
/** DD/MM/AAAA de um instante (data de criação), no fuso do navegador. */
export const formatInstante = (v?: string | null) => (v ? new Date(v).toLocaleDateString('pt-BR') : '—');
export const formatBRL = (v?: number | null) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v) || 0);

export const formatDocumento = (v?: string | null) => {
  const d = (v || '').replace(/\D/g, '');
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return v || '—';
};

/** Hoje (AAAA-MM-DD) no fuso de São Paulo. */
export const hojeIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export const STATUS_PARCELAMENTO: Record<string, { label: string; className: string }> = {
  ATIVO: { label: 'Ativo', className: 'bg-blue-500/15 text-blue-700 dark:text-blue-300' },
  CONCLUIDO: { label: 'Concluído', className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  CANCELADO: { label: 'Cancelado', className: 'bg-muted text-muted-foreground' },
};

export const STATUS_PARCELA: Record<string, { label: string; className: string }> = {
  AGUARDANDO: { label: 'Aguardando pagamento', className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  VENCIDO: { label: 'Vencido', className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' },
  PAGO: { label: 'Pago', className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  CANCELADO: { label: 'Cancelado', className: 'bg-muted text-muted-foreground' },
};

/** Converte o parcelamento salvo (admin ou portal) para os dados do PDF. */
export function toPdfData(p: ParcelamentoDetalhe): ParcelamentoPdfData {
  return {
    codigo: p.codigo, status: p.status, modalidadeLabel: p.modalidadeLabel, observacoes: p.observacoes, valorTotal: p.valorTotal,
    createdAt: p.createdAt,
    cliente: { nome: p.cliente.empresa || p.cliente.nome, documento: p.cliente.documento, email: p.cliente.email, telefone: p.cliente.telefone, cidade: p.cliente.cidade, estado: p.cliente.estado },
    orcamentos: p.orcamentos,
    parcelas: p.parcelas.map(x => ({ numero: x.numero, valor: x.valor, vencimento: x.vencimento, status: x.status, orcamentos: p.orcamentos.map(o => ({ numeroOrcamento: o.numeroOrcamento, valor: x.orcamentos.find(a => a.numeroOrcamento === o.numeroOrcamento)?.valor || 0 })), boletoNome: x.boleto?.nome || null,
      dataPagamento: x.dataPagamento, valorPago: x.valorPago, formaPagamentoLabel: x.formaPagamentoLabel,
      comprovantes: (x.comprovantes || []).map(c => c.nome) })),
    resumo: p.resumo,
  };
}

export const MAX_BOLETO_MB = 10;
export const MAX_COMPROVANTE_MB = 10;
export const MAX_COMPROVANTES_POR_ENVIO = 10;
export const ACCEPT_COMPROVANTE = 'application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp';

/** Confere o comprovante antes de enviar (o servidor confere o conteúdo de novo). */
export function comprovanteInvalido(file: File) {
  const okTipo = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type) || /\.(pdf|jpe?g|png|webp)$/i.test(file.name);
  if (!okTipo) return `"${file.name}": o comprovante deve ser PDF, JPG, PNG ou WEBP.`;
  if (file.size > MAX_COMPROVANTE_MB * 1024 * 1024) return `"${file.name}": o comprovante pode ter no máximo ${MAX_COMPROVANTE_MB} MB.`;
  return null;
}

export const formatTamanho = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Confere o arquivo do boleto antes de enviar (o servidor confere de novo). */
export function boletoInvalido(file: File) {
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return 'O boleto deve ser um arquivo PDF.';
  if (file.size > MAX_BOLETO_MB * 1024 * 1024) return `O boleto pode ter no máximo ${MAX_BOLETO_MB} MB.`;
  return null;
}

/** Código exibido do parcelamento (PAG-00001). */
export const codigoParcelamento = (numero: number) => `PAG-${String(numero).padStart(5, '0')}`;
