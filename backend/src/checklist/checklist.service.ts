import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { basePrisma } from '../lib/prisma';
import { CATEGORIAS, itensPadrao, POLITICA_PADRAO, TipoChecklist } from './checklist.padrao';
import { isVehicleInShop, normalizeVehicleStatus } from '../services/vehicleStatus.service';

/**
 * Regras do checklist compartilhadas pelo app, pela oficina e (Fase 9) pelo portal.
 */

const itensOrdenados = { orderBy: [{ categoria: 'asc' }, { ordem: 'asc' }] } satisfies Prisma.ChecklistModelo$itensArgs;

/** Modelo da oficina; na primeira vez copia o checklist padrão. */
export async function obterModelo(companyId: string, tipo: TipoChecklist) {
  const existente = await basePrisma.checklistModelo.findUnique({
    where: { companyId_tipo: { companyId, tipo } },
    include: { itens: itensOrdenados },
  });
  if (existente) return existente;
  try {
    return await basePrisma.checklistModelo.create({
      data: { companyId, tipo, itens: { create: itensPadrao(tipo) } },
      include: { itens: itensOrdenados },
    });
  } catch (error) {
    // Duas requisições criando ao mesmo tempo: a outra venceu
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return basePrisma.checklistModelo.findUniqueOrThrow({
        where: { companyId_tipo: { companyId, tipo } },
        include: { itens: itensOrdenados },
      });
    }
    throw error;
  }
}

export type ModeloCompleto = Awaited<ReturnType<typeof obterModelo>>;

/** Modelo agrupado por categoria, só com itens ativos (formato usado pelo app). */
export function modeloParaApp(m: ModeloCompleto) {
  const ativos = m.itens.filter(it => it.ativo);
  return {
    modeloId: m.id,
    versao: m.versao,
    tipo: m.tipo,
    totalItens: ativos.length,
    categorias: Object.entries(CATEGORIAS)
      .map(([codigo, nome]) => ({
        codigo,
        nome,
        itens: ativos.filter(it => it.categoria === codigo).map(it => ({
          id: it.id,
          descricao: it.descricao,
          gravidade: it.gravidade,
          impeditivo: it.impeditivo,
          fotoObrigatoria: it.fotoObrigatoria,
          permiteNa: it.permiteNa,
        })),
      }))
      .filter(c => c.itens.length > 0),
  };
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
