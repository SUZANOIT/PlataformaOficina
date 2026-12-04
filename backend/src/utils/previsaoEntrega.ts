/**
 * Previsão de Entrega do veículo na aprovação da OS pela oficina.
 *
 * A OS é o próprio orçamento aprovado: a oficina aprova quando o orçamento sai de um
 * status pendente ("Aguardando Aprovação" e legados) — ou é criado direto — com um
 * status de OS (qualquer um que não seja pendente nem "Cancelado").
 * Nessa transição a previsão de entrega é obrigatória e não pode ser uma data passada.
 *
 * Usado por QuoteController.create/update (validação no backend, inclusive para
 * chamadas diretas à API). Não altera status, recebíveis nem outras regras.
 */
import { isPendingQuoteStatus } from './quoteReceivables.helper';

export const PREVISAO_ENTREGA_OBRIGATORIA = 'Informe a previsão de entrega do veículo para aprovar a Ordem de Serviço.';
export const PREVISAO_ENTREGA_INVALIDA = 'Previsão de entrega inválida. Informe uma data válida (DD/MM/AAAA).';
export const PREVISAO_ENTREGA_PASSADA = 'A previsão de entrega não pode ser anterior à data de hoje.';

const TZ = 'America/Sao_Paulo';

/** Data de hoje (AAAA-MM-DD) no fuso da oficina. */
export function todayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** "AAAA-MM-DD" (ou ISO com hora) → "AAAA-MM-DD" se for uma data de calendário válida; senão null. */
export function parseIsoDate(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (y < 2000 || y > 2100 || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/** Data gravada (coluna DATE, meia-noite UTC) → "AAAA-MM-DD". */
export const dateToIso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** "AAAA-MM-DD" → "DD/MM/AAAA". */
export const isoToBr = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '');

/** A troca de status é a aprovação da OS pela oficina? (status anterior null = orçamento novo) */
export function isApprovalTransition(previousStatus: string | null, nextStatus: string | null | undefined): boolean {
  if (!nextStatus) return false;
  const wasPending = previousStatus === null || isPendingQuoteStatus(previousStatus);
  return wasPending && !isPendingQuoteStatus(nextStatus) && nextStatus !== 'Cancelado';
}

export type PrevisaoEntregaResult =
  | { ok: true; aprovacao: boolean; iso: string | null; changed: boolean; value: Date | undefined }
  | { ok: false; error: string; code: 'PREVISAO_ENTREGA_OBRIGATORIA' | 'PREVISAO_ENTREGA_INVALIDA' | 'PREVISAO_ENTREGA_PASSADA' };

/**
 * Valida a previsão de entrega enviada ao salvar o orçamento.
 * - value: Date a gravar, ou undefined = manter a que já está gravada (campo vazio não apaga).
 * - Orçamentos da Curió ("Cobertura") seguem fora da regra, como hoje.
 */
export function resolvePrevisaoEntrega(input: unknown, opts: {
  previousStatus: string | null;
  nextStatus: string | null | undefined;
  existing?: Date | null;
  isCurio?: boolean;
  now?: Date;
}): PrevisaoEntregaResult {
  const raw = typeof input === 'string' ? input.trim() : '';
  const iso = raw ? parseIsoDate(raw) : null;
  if (raw && !iso) return { ok: false, error: PREVISAO_ENTREGA_INVALIDA, code: 'PREVISAO_ENTREGA_INVALIDA' };

  const existingIso = dateToIso(opts.existing);
  const aprovacao = !opts.isCurio && isApprovalTransition(opts.previousStatus, opts.nextStatus);
  const today = todayIso(opts.now);

  if (aprovacao && !iso && !existingIso) {
    return { ok: false, error: PREVISAO_ENTREGA_OBRIGATORIA, code: 'PREVISAO_ENTREGA_OBRIGATORIA' };
  }
  const changed = !!iso && iso !== existingIso;
  // Data nova (ou informada na aprovação) não pode estar no passado
  if (iso && (changed || aprovacao) && iso < today) {
    return { ok: false, error: PREVISAO_ENTREGA_PASSADA, code: 'PREVISAO_ENTREGA_PASSADA' };
  }
  return {
    ok: true,
    aprovacao,
    iso: iso || existingIso,
    changed,
    value: iso ? new Date(`${iso}T00:00:00.000Z`) : undefined,
  };
}
