/**
 * Previsão de Entrega na aprovação da OS (mesma regra do backend: backend/src/utils/previsaoEntrega.ts).
 * A OS é o próprio orçamento aprovado: aprovar = sair de um status pendente (ou criar)
 * com um status de OS (qualquer um que não seja pendente nem "Cancelado").
 */
export const PREVISAO_ENTREGA_OBRIGATORIA = 'Informe a previsão de entrega do veículo para aprovar a Ordem de Serviço.';
export const PREVISAO_ENTREGA_PASSADA = 'A previsão de entrega não pode ser anterior à data de hoje.';

const PENDING_QUOTE_STATUSES = ['Orçamento', 'Em Andamento', 'Aguardando Aprovação'];
const isPending = (status?: string | null) => !!status && PENDING_QUOTE_STATUSES.includes(status);

/** Status de OS (orçamento aprovado em diante). */
export const isServiceOrderStatus = (status?: string | null) => !!status && !isPending(status) && status !== 'Cancelado';

/** A troca de status é a aprovação da OS? (status anterior null = orçamento novo) */
export function isApprovalTransition(previousStatus: string | null, nextStatus?: string | null) {
  return (previousStatus === null || isPending(previousStatus)) && isServiceOrderStatus(nextStatus);
}

/** Hoje (AAAA-MM-DD) no fuso de São Paulo. */
export const todayIso = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** Valor da API (DATE em ISO, meia-noite UTC) → "AAAA-MM-DD", sem deslocar o dia pelo fuso. */
export const previsaoToInput = (value?: string | null) => (value ? String(value).slice(0, 10) : '');

/** Valor da API → "DD/MM/AAAA" (sem conversão de fuso). */
export const formatPrevisaoEntrega = (value?: string | null) => {
  const iso = previsaoToInput(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('/') : '';
};
