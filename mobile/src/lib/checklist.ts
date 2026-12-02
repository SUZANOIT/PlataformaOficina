import type { NovoItem } from './fila';
import type { Combustivel, CondicaoGeral, EnvioInspecao, ItemChecklist, ModeloChecklist, RespostaValor, TipoChecklist } from '../api/types';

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
  tipo: TipoChecklist;
  vehicleId: string;
  /** Pré-viagem: KM informado ao escolher o caminhão. Retorno: KM de chegada (0 = não informado) */
  km: number;
  combustivel?: Combustivel;
  condicaoGeral?: CondicaoGeral;
  modeloId: string;
  modeloVersao: number;
  iniciadaEm: string;
  respostas: Record<string, RespostaRascunho>;
  observacoes?: string;
  /** Fotos guardadas no aparelho (itemId null = foto geral do caminhão); enviadas depois do checklist */
  fotos?: FotoRascunho[];
}

export interface FotoRascunho {
  id: string; // UUID gerado no aparelho (chave de idempotência do arquivo)
  itemId: string | null;
  uri: string;
  mimeType: string;
  capturadoEm: string;
}

/** Fotos do checklist como itens da fila de envio (só as de itens ainda NÃO OK, mais as gerais). */
export function fotosParaFila(rascunho: Rascunho, dono: string, placa: string): NovoItem[] {
  return (rascunho.fotos || [])
    .filter(f => !f.itemId || rascunho.respostas[f.itemId]?.resposta === 'NAO_OK')
    .map(f => ({
      tipo: 'ARQUIVO' as const, id: f.id, dono, dependeDe: rascunho.id, descricao: `Foto do checklist · ${placa}`,
      payload: {
        id: f.id, registroTipo: 'INSPECAO' as const, registroId: rascunho.id, tipo: f.itemId ? 'FOTO_ITEM' as const : 'FOTO_CHECKLIST' as const,
        itemId: f.itemId, capturadoEm: f.capturadoEm, uri: f.uri, mimeType: f.mimeType,
      },
    }));
}

export const MIN_DESCRICAO = 3;

export function novoRascunho(id: string, vehicleId: string, km: number, modelo: ModeloChecklist, agora = new Date()): Rascunho {
  return { id, tipo: modelo.tipo, vehicleId, km, modeloId: modelo.modeloId, modeloVersao: modelo.versao, iniciadaEm: agora.toISOString(), respostas: {} };
}

/** Retorno: dados de chegada que faltam (KM, combustível, condição geral). */
export function chegadaPendente(r: Rascunho, kmSaida: number): string | null {
  if (r.tipo !== 'RETORNO') return null;
  if (!r.km) return 'Informe a quilometragem de chegada.';
  if (r.km < kmSaida) return `A quilometragem de chegada não pode ser menor que a de saída (${kmSaida.toLocaleString('pt-BR')} km).`;
  if (!r.combustivel) return 'Informe o nível de combustível.';
  if (!r.condicaoGeral) return 'Informe a condição geral do caminhão.';
  return null;
}

export const COMBUSTIVEL_ROTULO: Record<Combustivel, string> = { RESERVA: 'Reserva', UM_QUARTO: '1/4', METADE: '1/2', TRES_QUARTOS: '3/4', CHEIO: 'Cheio' };
export const CONDICAO_ROTULO: Record<CondicaoGeral, string> = { BOA: 'Boa', REGULAR: 'Regular', RUIM: 'Ruim' };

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
    tipo: rascunho.tipo,
    vehicleId: rascunho.vehicleId,
    km: rascunho.km,
    modeloId: modelo.modeloId,
    modeloVersao: modelo.versao,
    iniciadaEm: rascunho.iniciadaEm,
    finalizadaEm: agora.toISOString(),
    observacoes: rascunho.observacoes?.trim() || null,
    ...(rascunho.tipo === 'RETORNO' ? { combustivel: rascunho.combustivel || null, condicaoGeral: rascunho.condicaoGeral || null } : {}),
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
