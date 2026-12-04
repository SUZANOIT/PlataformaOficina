import type { ChecklistResumo } from './tipos';

/**
 * Monitoramento operacional a partir dos checklists do App Motorista (nada novo é gravado):
 *   check-out = checklist de saída (PRE_VIAGEM) · check-in = checklist de retorno (RETORNO).
 * Cada saída é pareada com o retorno seguinte; uma nova saída sem retorno encerra a anterior como "sem retorno".
 */
export interface Viagem {
  saida: ChecklistResumo | null;
  retorno: ChecklistResumo | null;
  kmInicial: number | null;
  kmFinal: number | null;
  distancia: number | null;
  /** Minutos entre saída e retorno */
  duracaoMin: number | null;
  emAndamento: boolean;
}

const t = (c: ChecklistResumo) => new Date(c.finalizadaEm).getTime();

export function viagens(checklists: ChecklistResumo[]): Viagem[] {
  const ordem = [...checklists].sort((a, b) => t(a) - t(b));
  const out: Viagem[] = [];
  let aberta: ChecklistResumo | null = null;
  const fechar = (saida: ChecklistResumo | null, retorno: ChecklistResumo | null, emAndamento = false) => {
    const kmInicial = saida?.km ?? null;
    const kmFinal = retorno?.km ?? null;
    out.push({
      saida, retorno, kmInicial, kmFinal,
      distancia: kmInicial != null && kmFinal != null && kmFinal >= kmInicial ? kmFinal - kmInicial : null,
      duracaoMin: saida && retorno ? Math.max(0, Math.round((t(retorno) - t(saida)) / 60000)) : null,
      emAndamento,
    });
  };
  for (const c of ordem) {
    if (c.tipo === 'PRE_VIAGEM') {
      if (aberta) fechar(aberta, null);
      aberta = c;
    } else if (c.tipo === 'RETORNO') {
      fechar(aberta, c);
      aberta = null;
    }
  }
  // Última saída sem retorno: em viagem, salvo se foi reprovada (o veículo não saiu)
  if (aberta) fechar(aberta, null, aberta.status !== 'REPROVADO');
  return out.reverse();
}

export const duracaoTexto = (min: number | null) => {
  if (min == null) return '—';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`;
};
