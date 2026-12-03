import type { NovoItem } from './fila';
import type { Combustivel, CondicaoGeral, EnvioInspecao, ItemChecklist, ModeloChecklist, RespostaValor, TipoChecklist, TipoResposta } from '../api/types';

/**
 * Regras do checklist no aparelho. O servidor valida e decide o resultado;
 * aqui só orientamos o motorista antes do envio.
 */

export interface RespostaRascunho {
  /**
   * OK / NAO_OK / NA. Nos tipos novos é calculado a partir do valor (valor de falha = NAO_OK),
   * para que prévia, pendências e fotos funcionem igual para todos os tipos.
   */
  resposta?: RespostaValor;
  /** Tipos novos: SIM/NAO, CONFORME/NAO_CONFORME, BOM/REGULAR/RUIM, número ou texto digitado */
  valor?: string;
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

/** Fotos do checklist como itens da fila de envio (gerais e as de itens que continuam respondidos). */
export function fotosParaFila(rascunho: Rascunho, dono: string, placa: string): NovoItem[] {
  return (rascunho.fotos || [])
    .filter(f => !f.itemId || fotoValida(rascunho.respostas[f.itemId]))
    .map(f => ({
      tipo: 'ARQUIVO' as const, id: f.id, dono, dependeDe: rascunho.id, descricao: `Foto do checklist · ${placa}`,
      payload: {
        id: f.id, registroTipo: 'INSPECAO' as const, registroId: rascunho.id, tipo: f.itemId ? 'FOTO_ITEM' as const : 'FOTO_CHECKLIST' as const,
        itemId: f.itemId, capturadoEm: f.capturadoEm, uri: f.uri, mimeType: f.mimeType,
      },
    }));
}

/** Foto de item: só segue se o item ainda é NÃO OK (oficina) ou tem um valor respondido (tipos novos). */
const fotoValida = (r?: RespostaRascunho) => !!r && r.resposta !== 'NA' && (r.resposta === 'NAO_OK' || r.valor != null);

export const MIN_DESCRICAO = 3;

export const tipoDe = (it: ItemChecklist): TipoResposta => it.tipoResposta || 'OK_NAO_OK';
export const obrigatorio = (it: ItemChecklist) => it.obrigatorio !== false;

export const VALOR_ROTULO: Record<string, string> = {
  OK: 'OK', NAO_OK: 'NÃO OK', SIM: 'SIM', NAO: 'NÃO', CONFORME: 'CONFORME', NAO_CONFORME: 'NÃO CONFORME',
  BOM: 'BOM', REGULAR: 'REGULAR', RUIM: 'RUIM', NA: 'N/A',
};

/** Número digitado ("1.234,5" ou "12.5"); null se inválido. */
export function lerNumero(texto: string): number | null {
  const t = texto.trim();
  if (!t) return null;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) ? n : null;
}

/** Resposta do item a partir do valor escolhido/digitado (tipos novos). */
export function respostaDoValor(it: ItemChecklist, valor: string): RespostaRascunho['resposta'] {
  if (!valor.trim()) return undefined;
  return it.valorFalha != null && valor === it.valorFalha ? 'NAO_OK' : 'OK';
}

/** A resposta marca um problema (NÃO OK, Não, Não conforme, Ruim...). */
export const ehFalha = (r?: RespostaRascunho) => r?.resposta === 'NAO_OK';

/** Em falha, a descrição é exigida (sempre no OK / NÃO OK; nos tipos novos, só se o item aceita observação). */
export const exigeDescricao = (it: ItemChecklist, r?: RespostaRascunho) =>
  ehFalha(r) && (tipoDe(it) === 'OK_NAO_OK' || it.permiteObservacao !== false);

const respondido = (it: ItemChecklist, r?: RespostaRascunho) => {
  if (!r) return false;
  if (r.resposta === 'NA') return true;
  switch (tipoDe(it)) {
    case 'OK_NAO_OK': return r.resposta === 'OK' || r.resposta === 'NAO_OK';
    case 'NUMERICO': return lerNumero(r.valor || '') != null;
    case 'TEXTO': return !!r.valor?.trim();
    default: return !!r.valor && (it.opcoes || []).includes(r.valor);
  }
};

/** Algo foi preenchido (mesmo que inválido, como um número mal digitado). */
const tocado = (r?: RespostaRascunho) => !!r && (!!r.resposta || !!r.valor?.trim());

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

/**
 * Item que impede o envio: obrigatório sem resposta, resposta inválida (número mal digitado),
 * ou problema sem a descrição exigida. Item opcional em branco não é pendência.
 */
export function itemPendente(it: ItemChecklist, r: RespostaRascunho | undefined): boolean {
  if (!respondido(it, r)) return obrigatorio(it) || tocado(r);
  return exigeDescricao(it, r) && (r?.observacao || '').trim().length < MIN_DESCRICAO;
}

export function pendencias(modelo: ModeloChecklist, rascunho: Rascunho): ItemChecklist[] {
  return itensDoModelo(modelo).filter(it => itemPendente(it, rascunho.respostas[it.id]));
}

/** Progresso: itens respondidos (sem pendência) sobre o total; completo = nenhuma pendência. */
export function progresso(modelo: ModeloChecklist, rascunho: Rascunho) {
  const itens = itensDoModelo(modelo);
  const total = itens.length;
  const feitos = itens.filter(it => respondido(it, rascunho.respostas[it.id]) && !itemPendente(it, rascunho.respostas[it.id])).length;
  return { total, feitos, completo: pendencias(modelo, rascunho).length === 0 };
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
    if (r.resposta === 'NA') {
      if (it.permiteNa) respostas[itemId] = r;
      continue;
    }
    const tipo = tipoDe(it);
    if (tipo === 'OK_NAO_OK') {
      // Item que mudou de tipo para OK / NÃO OK: a resposta antiga não vale
      if (r.valor == null) respostas[itemId] = r;
      continue;
    }
    // Tipo mudou ou o valor deixou de existir: pergunta de novo. Recalcula o que é falha.
    if (r.valor == null) continue;
    if ((tipo === 'NUMERICO' || tipo === 'TEXTO') ? false : !(it.opcoes || []).includes(r.valor)) continue;
    respostas[itemId] = { ...r, resposta: respostaDoValor(it, r.valor) };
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
    // Itens opcionais em branco não vão no envio
    respostas: itensDoModelo(modelo).filter(it => respondido(it, rascunho.respostas[it.id])).map(it => {
      const r = rascunho.respostas[it.id];
      const obs = r.observacao?.trim() || null;
      if (r.resposta === 'NA') return { itemId: it.id, resposta: 'NA' as const, observacao: obs, respondidoEm: r.respondidoEm };
      if (tipoDe(it) === 'OK_NAO_OK') {
        return { itemId: it.id, resposta: r.resposta, observacao: r.resposta === 'OK' ? null : obs, respondidoEm: r.respondidoEm };
      }
      const valor = tipoDe(it) === 'NUMERICO' ? String(lerNumero(r.valor || '')) : (r.valor || '').trim();
      return { itemId: it.id, valor, observacao: it.permiteObservacao === false ? null : obs, respondidoEm: r.respondidoEm };
    }),
  };
}

export const GRAVIDADE_ROTULO: Record<string, string> = { CRITICA: 'Crítica', ALTA: 'Alta', MEDIA: 'Média', BAIXA: 'Baixa' };
