import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { basePrisma } from '../lib/prisma';
import {
  aplicacoesDoTipo, CATEGORIAS, ESCOPO_OFICINA, itensPadrao, POLITICA_PADRAO, TIPO_MODELO_CLIENTE, TipoChecklist, TipoResposta, TIPOS_RESPOSTA,
} from './checklist.padrao';
import { AppError } from '../appMotorista/appMotorista.scope';
import { isVehicleInShop, normalizeVehicleStatus } from '../services/vehicleStatus.service';

/**
 * Regras do checklist compartilhadas pelo app, pela oficina e (Fase 9) pelo portal.
 */

const itensOrdenados = { orderBy: [{ categoria: 'asc' }, { ordem: 'asc' }] } satisfies Prisma.ChecklistModelo$itensArgs;

/** Modelo da oficina; na primeira vez copia o checklist padrão. */
export async function obterModelo(companyId: string, tipo: TipoChecklist) {
  const chave = { companyId_escopo_tipo: { companyId, escopo: ESCOPO_OFICINA, tipo } };
  const existente = await basePrisma.checklistModelo.findUnique({ where: chave, include: { itens: itensOrdenados } });
  if (existente) return existente;
  try {
    return await basePrisma.checklistModelo.create({
      data: { companyId, tipo, itens: { create: itensPadrao(tipo) } },
      include: { itens: itensOrdenados },
    });
  } catch (error) {
    // Duas requisições criando ao mesmo tempo: a outra venceu
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return basePrisma.checklistModelo.findUniqueOrThrow({ where: chave, include: { itens: itensOrdenados } });
    }
    throw error;
  }
}

export type ModeloCompleto = Awaited<ReturnType<typeof obterModelo>>;

const modeloClienteInclude = {
  itens: { orderBy: [{ ordem: 'asc' }, { descricao: 'asc' }] },
  categorias: { orderBy: [{ ordem: 'asc' }, { nome: 'asc' }] },
} satisfies Prisma.ChecklistModeloInclude;

/** Modelo personalizado do cliente (null = o cliente usa o checklist da oficina). */
export function buscarModeloCliente(companyId: string, clientId: string, db: Prisma.TransactionClient = basePrisma) {
  return db.checklistModelo.findUnique({
    where: { companyId_escopo_tipo: { companyId, escopo: clientId, tipo: TIPO_MODELO_CLIENTE } },
    include: modeloClienteInclude,
  });
}

export type ModeloCliente = NonNullable<Awaited<ReturnType<typeof buscarModeloCliente>>>;

/** Item como ele vale no checklist (oficina ou cliente), já com o nome da categoria. */
export interface ItemVigente {
  id: string;
  categoria: string;
  categoriaNome: string;
  categoriaOrdem: number;
  ordem: number;
  descricao: string;
  detalhe: string | null;
  gravidade: string;
  impeditivo: boolean;
  fotoObrigatoria: boolean;
  permiteNa: boolean;
  tipoResposta: TipoResposta;
  obrigatorio: boolean;
  permiteObservacao: boolean;
  permiteFoto: boolean;
}

export interface ModeloVigente {
  id: string;
  versao: number;
  tipo: TipoChecklist;
  origem: 'OFICINA' | 'CLIENTE';
  itens: ItemVigente[];
}

const ordemCategoriaOficina = (codigo: string) => Math.max(Object.keys(CATEGORIAS).indexOf(codigo), 0) + 1;

/** Itens ativos do modelo da oficina, no formato comum. */
export function vigenteDaOficina(m: ModeloCompleto): ModeloVigente {
  return {
    id: m.id, versao: m.versao, tipo: m.tipo as TipoChecklist, origem: 'OFICINA',
    itens: m.itens.filter(it => it.ativo && !it.excluidoEm).map(it => itemVigente(it, CATEGORIAS[it.categoria] || it.categoria, ordemCategoriaOficina(it.categoria))),
  };
}

/** Itens do modelo do cliente que valem para o tipo (check-in ou check-out). */
export function vigenteDoCliente(m: ModeloCliente, tipo: TipoChecklist): ModeloVigente {
  const aplicaveis = aplicacoesDoTipo(tipo) as string[];
  const categorias = new Map(m.categorias.filter(c => c.ativo && !c.excluidoEm).map(c => [c.id, c]));
  const itens = m.itens
    .filter(it => it.ativo && !it.excluidoEm && aplicaveis.includes(it.aplicacao) && it.categoriaId && categorias.has(it.categoriaId))
    .map(it => {
      const c = categorias.get(it.categoriaId!)!;
      return itemVigente(it, c.nome, c.ordem);
    })
    .sort((a, b) => a.categoriaOrdem - b.categoriaOrdem || a.categoriaNome.localeCompare(b.categoriaNome) || a.ordem - b.ordem);
  return { id: m.id, versao: m.versao, tipo, origem: 'CLIENTE', itens };
}

function itemVigente(it: ModeloCompleto['itens'][number], categoriaNome: string, categoriaOrdem: number): ItemVigente {
  return {
    id: it.id, categoria: it.categoria, categoriaNome, categoriaOrdem, ordem: it.ordem, descricao: it.descricao, detalhe: it.detalhe,
    gravidade: it.gravidade, impeditivo: it.impeditivo, fotoObrigatoria: it.fotoObrigatoria, permiteNa: it.permiteNa,
    tipoResposta: (it.tipoResposta in TIPOS_RESPOSTA ? it.tipoResposta : 'OK_NAO_OK') as TipoResposta,
    obrigatorio: it.obrigatorio, permiteObservacao: it.permiteObservacao, permiteFoto: it.permiteFoto,
  };
}

/**
 * Checklist que vale para o cliente: o personalizado no Portal do Cliente ou,
 * se ele não personalizou, o da oficina.
 */
export async function obterModeloVigente(companyId: string, clientId: string | null | undefined, tipo: TipoChecklist): Promise<ModeloVigente> {
  if (clientId) {
    const doCliente = await buscarModeloCliente(companyId, clientId);
    if (doCliente) return vigenteDoCliente(doCliente, tipo);
  }
  return vigenteDaOficina(await obterModelo(companyId, tipo));
}

/** O app antigo só sabe responder OK / NÃO OK / N/A em todos os itens. */
export const exigeAppAtualizado = (m: ModeloVigente) => m.itens.some(it => it.tipoResposta !== 'OK_NAO_OK' || !it.obrigatorio);

/** Modelo agrupado por categoria, só com itens ativos (formato usado pelo app). */
export function modeloParaApp(m: ModeloVigente) {
  const categorias: { codigo: string; nome: string; itens: ReturnType<typeof itemParaApp>[] }[] = [];
  for (const it of m.itens) {
    let c = categorias.find(x => x.codigo === it.categoria);
    if (!c) categorias.push((c = { codigo: it.categoria, nome: it.categoriaNome, itens: [] }));
    c.itens.push(itemParaApp(it));
  }
  return {
    modeloId: m.id,
    versao: m.versao,
    tipo: m.tipo,
    origem: m.origem,
    totalItens: m.itens.length,
    totalObrigatorios: m.itens.filter(it => it.obrigatorio).length,
    categorias,
  };
}

const itemParaApp = (it: ItemVigente) => ({
  id: it.id,
  descricao: it.descricao,
  detalhe: it.detalhe,
  gravidade: it.gravidade,
  impeditivo: it.impeditivo,
  fotoObrigatoria: it.fotoObrigatoria,
  permiteNa: it.permiteNa,
  tipoResposta: it.tipoResposta,
  // Valores possíveis e o que conta como falha (para o app mostrar os botões certos)
  opcoes: [...TIPOS_RESPOSTA[it.tipoResposta].valores],
  valorFalha: TIPOS_RESPOSTA[it.tipoResposta].falha,
  obrigatorio: it.obrigatorio,
  permiteObservacao: it.permiteObservacao,
  permiteFoto: it.permiteFoto,
});

export interface RespostaRecebida {
  resposta?: 'OK' | 'NAO_OK' | 'NA' | null;
  valor?: string | number | null;
  observacao?: string | null;
}

export const MIN_DESCRICAO_FALHA = 3;

/**
 * Valida a resposta de um item e calcula o resultado (OK / NAO_OK / NA).
 * Nos itens OK / NÃO OK (oficina) a regra é a de sempre: NÃO OK exige descrição.
 * Nos tipos novos, o valor de falha equivale ao NÃO OK; a descrição só é exigida
 * quando o item permite observação.
 */
export function avaliarResposta(it: ItemVigente, r: RespostaRecebida): { resposta: RespostaValor; valor: string | null; observacao: string | null } {
  const obs = (r.observacao ?? '').toString().trim() || null;
  if (r.resposta === 'NA') {
    if (!it.permiteNa) throw new AppError(422, `"Não se aplica" não é permitido para: ${it.descricao}.`, 'NA_NAO_PERMITIDO');
    return { resposta: 'NA', valor: null, observacao: it.permiteObservacao || it.tipoResposta === 'OK_NAO_OK' ? obs : null };
  }

  if (it.tipoResposta === 'OK_NAO_OK') {
    if (r.resposta !== 'OK' && r.resposta !== 'NAO_OK') throw new AppError(422, `Resposta inválida para: ${it.descricao}.`, 'RESPOSTA_INVALIDA');
    if (r.resposta === 'NAO_OK' && (obs || '').length < MIN_DESCRICAO_FALHA) {
      throw new AppError(422, `Descreva o problema encontrado em: ${it.descricao}.`, 'DESCRICAO_OBRIGATORIA');
    }
    return { resposta: r.resposta, valor: null, observacao: r.resposta === 'OK' ? null : obs };
  }

  const tipo = TIPOS_RESPOSTA[it.tipoResposta];
  const bruto = r.valor == null ? '' : String(r.valor).trim();
  if (!bruto) throw new AppError(422, `Responda o item: ${it.descricao}.`, 'RESPOSTA_INVALIDA');

  let valor: string;
  if (it.tipoResposta === 'NUMERICO') {
    // Aceita "1.234,5" (formato brasileiro) e "1234.5"
    const n = Number(bruto.includes(',') ? bruto.replace(/\./g, '').replace(',', '.') : bruto);
    if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw new AppError(422, `Informe um número válido em: ${it.descricao}.`, 'VALOR_INVALIDO');
    valor = String(n);
  } else if (it.tipoResposta === 'TEXTO') {
    if (bruto.length > 1000) throw new AppError(422, `Resposta muito longa em: ${it.descricao}.`, 'VALOR_INVALIDO');
    valor = bruto;
  } else {
    valor = bruto.toUpperCase();
    if (!(tipo.valores as readonly string[]).includes(valor)) throw new AppError(422, `Resposta inválida para: ${it.descricao}.`, 'RESPOSTA_INVALIDA');
  }

  const falhou = tipo.falha != null && valor === tipo.falha;
  if (falhou && it.permiteObservacao && (obs || '').length < MIN_DESCRICAO_FALHA) {
    throw new AppError(422, `Descreva o problema encontrado em: ${it.descricao}.`, 'DESCRICAO_OBRIGATORIA');
  }
  return { resposta: falhou ? 'NAO_OK' : 'OK', valor, observacao: it.permiteObservacao ? obs : null };
}

/** Ordena respostas gravadas (cópia do item) por categoria e ordem, para oficina e cliente. */
export function ordenarRespostas<T extends { categoria: string; categoriaNome?: string | null; categoriaOrdem?: number | null; ordem: number }>(rs: T[]): T[] {
  const ordemCat = (r: T) => r.categoriaOrdem ?? ordemCategoriaOficina(r.categoria);
  return [...rs].sort((a, b) => ordemCat(a) - ordemCat(b) || nomeCategoria(a).localeCompare(nomeCategoria(b)) || a.ordem - b.ordem);
}

/** Nome da categoria gravado na resposta/ocorrência (registros antigos: código A..F). */
export const nomeCategoria = (r: { categoria: string; categoriaNome?: string | null }) => r.categoriaNome || CATEGORIAS[r.categoria] || r.categoria;

/** Conteúdo de uma versão do modelo (categorias + itens), guardado em checklist_modelo_versoes. */
async function conteudoDoModelo(db: Prisma.TransactionClient, modeloId: string) {
  const m = await db.checklistModelo.findUniqueOrThrow({ where: { id: modeloId }, include: modeloClienteInclude });
  const ativas = m.categorias.filter(c => !c.excluidoEm);
  return {
    versao: m.versao,
    conteudo: {
      modeloId: m.id, tipo: m.tipo, escopo: m.escopo, versao: m.versao,
      categorias: m.tipo === TIPO_MODELO_CLIENTE
        ? ativas.map(c => ({ id: c.id, nome: c.nome, descricao: c.descricao, ordem: c.ordem, ativo: c.ativo }))
        : Object.entries(CATEGORIAS).map(([codigo, nome], i) => ({ id: codigo, nome, descricao: null, ordem: i + 1, ativo: true })),
      itens: m.itens.filter(it => !it.excluidoEm).map(it => ({
        id: it.id, categoria: it.categoria, ordem: it.ordem, descricao: it.descricao, detalhe: it.detalhe, gravidade: it.gravidade,
        impeditivo: it.impeditivo, fotoObrigatoria: it.fotoObrigatoria, permiteNa: it.permiteNa, tipoResposta: it.tipoResposta,
        obrigatorio: it.obrigatorio, permiteObservacao: it.permiteObservacao, permiteFoto: it.permiteFoto, aplicacao: it.aplicacao, ativo: it.ativo,
      })),
    },
  };
}

/**
 * Grava a cópia da versão atual do modelo (se ainda não existir). Chamado a cada
 * alteração e também no envio da inspeção, para que toda execução tenha a sua versão.
 */
export async function registrarVersao(db: Prisma.TransactionClient, modeloId: string, criadoPor: string | null = null) {
  const { versao, conteudo } = await conteudoDoModelo(db, modeloId);
  await db.checklistModeloVersao.createMany({
    data: [{ modeloId, versao, conteudo: conteudo as Prisma.InputJsonValue, criadoPor }],
    skipDuplicates: true,
  });
  return versao;
}

export type RespostaValor = 'OK' | 'NAO_OK' | 'NA';

export interface RespostaAvaliada {
  descricao: string;
  resposta: RespostaValor;
  impeditivo: boolean;
}

/** Resultado da inspeção, sempre calculado no servidor. */
export function avaliarInspecao(respostas: RespostaAvaliada[], politica = POLITICA_PADRAO) {
  const naoOk = respostas.filter(r => r.resposta === 'NAO_OK');
  const impeditivos = naoOk.filter(r => r.impeditivo);
  const lista = (rs: RespostaAvaliada[]) => rs.map(r => r.descricao).join(', ');

  if (impeditivos.length > 0) {
    return {
      status: 'REPROVADO' as const,
      motivo: `${impeditivos.length} falha(s) impeditiva(s): ${lista(impeditivos)}.`,
      totalNaoOk: naoOk.length,
      totalImpeditivos: impeditivos.length,
    };
  }
  if (naoOk.length > 0) {
    return politica.naoImpeditivoExigeAvaliacao
      ? { status: 'AGUARDANDO_AVALIACAO' as const, motivo: `Aguardando avaliação do gestor: ${lista(naoOk)}.`, totalNaoOk: naoOk.length, totalImpeditivos: 0 }
      : { status: 'APROVADO' as const, motivo: `Aprovado com ${naoOk.length} ressalva(s): ${lista(naoOk)}.`, totalNaoOk: naoOk.length, totalImpeditivos: 0 };
  }
  return { status: 'APROVADO' as const, motivo: null, totalNaoOk: 0, totalImpeditivos: 0 };
}

/** Nome do item normalizado (sem acentos, maiúsculas ou espaços extras) para comparar saída × retorno. */
export const chaveItem = (descricao: string) =>
  descricao.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** JSON com chaves ordenadas: o mesmo conteúdo sempre gera o mesmo hash. */
function jsonCanonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(jsonCanonico).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object).sort().map(k => `${JSON.stringify(k)}:${jsonCanonico((v as any)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** SHA-256 do conteúdo da inspeção (confirmação eletrônica). */
export function hashConteudo(conteudo: unknown): string {
  return crypto.createHash('sha256').update(jsonCanonico(conteudo)).digest('hex');
}

export const STATUS_DESCRICAO: Record<string, string> = {
  APROVADO: 'Aprovado',
  AGUARDANDO_AVALIACAO: 'Aguardando avaliação',
  REPROVADO: 'Reprovado',
  AGUARDANDO_MANUTENCAO: 'Aguardando manutenção',
};

/** Dados do veículo necessários para calcular a situação (incluir em selects). */
export const situacaoSelect = {
  status: true,
  ocorrencias: { where: { status: 'ABERTA', impeditiva: true }, select: { id: true } },
  // As duas últimas inspeções (saída e retorno se alternam: a última saída está entre elas)
  inspecoes: {
    orderBy: { recebidaEm: 'desc' },
    take: 2,
    select: {
      id: true, tipo: true, status: true, km: true, recebidaEm: true, finalizadaEm: true, autorNome: true,
      retorno: { select: { id: true } },
    },
  },
} satisfies Prisma.VehicleSelect;

type VeiculoSituacao = Prisma.VehicleGetPayload<{ select: typeof situacaoSelect }>;

/**
 * Situação do caminhão, calculada (nunca gravada pelo app):
 * falha impeditiva aberta bloqueia, mesmo que um checklist mais novo esteja OK.
 */
export function situacaoVeiculo(v: VeiculoSituacao, agora = new Date(), politica = POLITICA_PADRAO) {
  const recente = v.inspecoes[0] || null;
  const ultima = v.inspecoes.find(i => i.tipo === 'PRE_VIAGEM') || null; // última saída
  // Viagem aberta: saída aprovada (ou aguardando avaliação) ainda sem checklist de retorno
  const aberta = ultima && !ultima.retorno && ultima.status !== 'REPROVADO' ? ultima : null;
  const validoAte = aberta ? new Date(aberta.recebidaEm.getTime() + politica.validadeHoras * 3600_000) : null;
  const ultimoChecklist = recente ? {
    id: recente.id, tipo: recente.tipo, status: recente.status, descricao: STATUS_DESCRICAO[recente.status] || recente.status,
    finalizadaEm: recente.finalizadaEm, recebidaEm: recente.recebidaEm, autor: recente.autorNome,
  } : null;
  const viagemAberta = aberta ? { inspecaoSaidaId: aberta.id, kmSaida: aberta.km, saidaEm: aberta.finalizadaEm, autor: aberta.autorNome } : null;

  let situacao: { codigo: string; descricao: string };
  if (v.ocorrencias.length > 0) situacao = { codigo: 'BLOQUEADO', descricao: 'Bloqueado: falha impeditiva' };
  // Status do Veículo na oficina (Em Manutenção, Aguardando Peça, Em Diagnóstico)
  else if (isVehicleInShop(v.status)) situacao = { codigo: 'EM_MANUTENCAO', descricao: normalizeVehicleStatus(v.status) || 'Em Manutenção' };
  else if (aberta?.status === 'AGUARDANDO_AVALIACAO') situacao = { codigo: 'AGUARDANDO_AVALIACAO', descricao: 'Aguardando avaliação' };
  else if (aberta?.status === 'APROVADO' && validoAte! > agora) situacao = { codigo: 'LIBERADO', descricao: 'Liberado' };
  // Sem viagem aberta: mostra o Status do Veículo oficial quando for Em Uso ou Reservado (o mesmo da Frota)
  else {
    const oficial = normalizeVehicleStatus(v.status);
    situacao = { codigo: 'DISPONIVEL', descricao: oficial === 'Em Uso' || oficial === 'Reservado' ? oficial : 'Disponível' };
  }

  return {
    situacao,
    ultimoChecklist,
    viagemAberta,
    // Viagem liberada: checklist aprovado dentro da validade e nenhuma falha impeditiva aberta
    liberadoParaViagem: situacao.codigo === 'LIBERADO',
    liberadoAte: situacao.codigo === 'LIBERADO' ? validoAte : null,
    falhasImpeditivasAbertas: v.ocorrencias.length,
  };
}
