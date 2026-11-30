import type { EnvioInspecao, ItemChecklist, ModeloChecklist, RespostaValor } from '../api/types';

/**
 * Regras do checklist no aparelho. O servidor valida e decide o resultado;
 * aqui só orientamos o motorista antes do envio.
 */

export interface RespostaRascunho {
  resposta: RespostaValor;
  observacao?: string;
  respondidoEm: string;
}

export interface Rascunho {
  id: string; // UUID gerado no aparelho (idempotência do envio)
  vehicleId: string;
  km: number;
  modeloId: string;
  modeloVersao: number;
  iniciadaEm: string;
  respostas: Record<string, RespostaRascunho>;
  observacoes?: string;
}

export const MIN_DESCRICAO = 3;

export function novoRascunho(id: string, vehicleId: string, km: number, modelo: ModeloChecklist, agora = new Date()): Rascunho {
  return { id, vehicleId, km, modeloId: modelo.modeloId, modeloVersao: modelo.versao, iniciadaEm: agora.toISOString(), respostas: {} };
}

export const itensDoModelo = (modelo: ModeloChecklist): ItemChecklist[] => modelo.categorias.flatMap(c => c.itens);

/** Item ainda sem resposta válida (sem resposta, ou NÃO OK sem descrição). */
export function itemPendente(r: RespostaRascunho | undefined): boolean {
  if (!r) return true;
  return r.resposta === 'NAO_OK' && (r.observacao || '').trim().length < MIN_DESCRICAO;
}

export function pendencias(modelo: ModeloChecklist, rascunho: Rascunho): ItemChecklist[] {
  return itensDoModelo(modelo).filter(it => itemPendente(rascunho.respostas[it.id]));
}

export function progresso(modelo: ModeloChecklist, rascunho: Rascunho) {
  const total = modelo.totalItens;
  const feitos = total - pendencias(modelo, rascunho).length;
  return { total, feitos, completo: feitos === total };
}

export type Previsao = 'REPROVADO' | 'APROVADO_COM_RESSALVAS' | 'APROVADO';

/** Prévia do resultado (o servidor confirma). */
export function resumo(modelo: ModeloChecklist, rascunho: Rascunho) {
  const naoOk = itensDoModelo(modelo).filter(it => rascunho.respostas[it.id]?.resposta === 'NAO_OK');
  const impeditivos = naoOk.filter(it => it.impeditivo);
  const previsao: Previsao = impeditivos.length ? 'REPROVADO' : naoOk.length ? 'APROVADO_COM_RESSALVAS' : 'APROVADO';
  const na = itensDoModelo(modelo).filter(it => rascunho.respostas[it.id]?.resposta === 'NA').length;
  return { naoOk, impeditivos, na, previsao };
}

/** Ao mudar o modelo (oficina alterou o checklist), aproveita as respostas dos itens que continuam. */
export function reconciliar(rascunho: Rascunho, modelo: ModeloChecklist): Rascunho {
  const itens = new Map(itensDoModelo(modelo).map(it => [it.id, it]));
  const respostas: Record<string, RespostaRascunho> = {};
  for (const [itemId, r] of Object.entries(rascunho.respostas)) {
    const it = itens.get(itemId);
    if (!it) continue;
    if (r.resposta === 'NA' && !it.permiteNa) continue;
    respostas[itemId] = r;
  }
  return { ...rascunho, modeloId: modelo.modeloId, modeloVersao: modelo.versao, respostas };
}

export function montarEnvio(modelo: ModeloChecklist, rascunho: Rascunho, agora = new Date()): EnvioInspecao {
  return {
    id: rascunho.id,
    tipo: 'PRE_VIAGEM',
    vehicleId: rascunho.vehicleId,
    km: rascunho.km,
    modeloId: modelo.modeloId,
    modeloVersao: modelo.versao,
    iniciadaEm: rascunho.iniciadaEm,
    finalizadaEm: agora.toISOString(),
    observacoes: rascunho.observacoes?.trim() || null,
    declaracaoAceita: true,
    respostas: itensDoModelo(modelo).map(it => {
      const r = rascunho.respostas[it.id];
      return {
        itemId: it.id,
        resposta: r.resposta,
        observacao: r.resposta === 'OK' ? null : r.observacao?.trim() || null,
        respondidoEm: r.respondidoEm,
      };
    }),
  };
}

export const GRAVIDADE_ROTULO: Record<string, string> = { CRITICA: 'Crítica', ALTA: 'Alta', MEDIA: 'Média', BAIXA: 'Baixa' };
