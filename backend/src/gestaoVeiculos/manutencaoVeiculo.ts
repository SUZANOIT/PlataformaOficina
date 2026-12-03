/**
 * Manutenção do veículo: o que o motorista (App Motorista) e o gestor (Portal do Cliente)
 * veem sobre o caminhão na oficina. Não existe status próprio: tudo é lido das fontes do
 * sistema da oficina, por isso os dois ambientes mostram sempre a mesma coisa:
 *   - Status do Veículo: cadastro do veículo (Vehicle.status), alterado pela oficina;
 *   - atendimentos: orçamentos/OS do veículo (Quote + OrdemServico) e solicitações de
 *     manutenção ainda sem orçamento (SolicitacaoOrcamento);
 *   - andamento: histórico da solicitação, do orçamento/OS (QuoteHistory) e do status do veículo.
 * Nunca expõe valores (total, itens, financeiro) nem nomes de usuários da oficina.
 */
import { basePrisma } from '../lib/prisma';
import { isPendingQuoteStatus } from '../utils/quoteReceivables.helper';
import {
  isVehicleInShop, normalizeVehicleStatus, vehicleStatusHistoryFromEvents, VEHICLE_STATUS_HISTORY_ACTION,
} from '../services/vehicleStatus.service';
import { SOLICITACAO_STATUS, type SolicitacaoStatus } from '../manutencao/manutencao.service';

export const ETAPAS = {
  SOLICITADA: 'Manutenção solicitada',
  ORCAMENTO: 'Orçamento em análise',
  OS_ABERTA: 'OS aberta',
  DIAGNOSTICO: 'Em diagnóstico',
  AGUARDANDO_PECA: 'Aguardando peça',
  MANUTENCAO: 'Em manutenção',
  PRONTO: 'Pronto',
  RECUSADA: 'Solicitação recusada',
} as const;
export type EtapaCodigo = keyof typeof ETAPAS;

/** Status da OS em que o serviço já terminou (falta só o financeiro): para o motorista, "Pronto". */
export const STATUS_OS_CONCLUIDA = ['Aguardando Pagamento', 'Parcialmente Pago', 'Emitir Nota Fiscal', 'Pago'];
/** Atendimentos concluídos continuam aparecendo por este período. */
export const DIAS_CONCLUIDOS = 30;
const MAX_ATENDIMENTOS = 10;
const SOLICITACAO_ABERTA: SolicitacaoStatus[] = ['AGUARDANDO_ANALISE', 'RECEBIDA', 'EM_ANALISE'];
const TIPOS_PECA = ['Peça', 'Produto'];

const etapa = (codigo: EtapaCodigo) => ({ codigo, descricao: ETAPAS[codigo] });

/** Etapa do veículo na oficina pelo Status do Veículo (null = não está na oficina). */
export function etapaDoStatusVeiculo(status: string | null | undefined): EtapaCodigo | null {
  switch (normalizeVehicleStatus(status)) {
    case 'Em Diagnóstico': return 'DIAGNOSTICO';
    case 'Aguardando Peça': return 'AGUARDANDO_PECA';
    case 'Em Manutenção': return 'MANUTENCAO';
    default: return null;
  }
}

/** Etapa de um orçamento/OS (status do orçamento + Status do Veículo do cadastro). */
export function etapaDoAtendimento(statusOs: string, statusVeiculo: string | null): EtapaCodigo {
  if (STATUS_OS_CONCLUIDA.includes(statusOs)) return 'PRONTO';
  const naOficina = etapaDoStatusVeiculo(statusVeiculo);
  if (naOficina) return naOficina;
  return isPendingQuoteStatus(statusOs) ? 'ORCAMENTO' : 'OS_ABERTA';
}

export interface Andamento { data: Date; descricao: string }

type HistoricoQuote = { action: string; details: string | null; createdAt: Date };

function lerDetalhes(details: string | null): { de?: string | null; para?: string } {
  try { return details ? JSON.parse(details) : {}; } catch { return {}; }
}

/** Atualizações do orçamento/OS que interessam a quem usa o caminhão (sem valores nem itens). */
export function andamentoDoHistorico(rows: HistoricoQuote[]): Andamento[] {
  const out: Andamento[] = [];
  for (const h of rows) {
    const d = lerDetalhes(h.details);
    if (h.action === VEHICLE_STATUS_HISTORY_ACTION && d.para) {
      out.push({ data: h.createdAt, descricao: `Status do veículo: ${normalizeVehicleStatus(d.para) || d.para}` });
    } else if (h.action === 'STATUS_ALTERADO' && d.para) {
      const de = d.de || '';
      if (STATUS_OS_CONCLUIDA.includes(d.para) && !STATUS_OS_CONCLUIDA.includes(de)) out.push({ data: h.createdAt, descricao: 'Serviço concluído' });
      else if (d.para === 'Cancelado') out.push({ data: h.createdAt, descricao: 'Atendimento cancelado' });
      else if (isPendingQuoteStatus(de) && !isPendingQuoteStatus(d.para) && d.para !== 'Cancelado') out.push({ data: h.createdAt, descricao: 'Orçamento aprovado' });
    }
  }
  return out;
}

const ordenar = (lista: Andamento[]) => {
  const ord = [...lista].sort((a, b) => a.data.getTime() - b.data.getTime());
  return ord.filter((a, i) => i === 0 || a.descricao !== ord[i - 1].descricao);
};

/**
 * Manutenção do veículo. O chamador já validou o acesso ao veículo (vínculo do motorista ou
 * veículo do cliente no portal). `incluirStatusOs` = status do orçamento/OS como a oficina
 * registra (só no portal; no app o motorista vê apenas a etapa).
 */
export async function manutencaoDoVeiculo(companyId: string, vehicleId: string, opts: { incluirStatusOs?: boolean; agora?: Date } = {}) {
  const agora = opts.agora || new Date();
  const desde = new Date(agora.getTime() - DIAS_CONCLUIDOS * 86400_000);

  const [veiculo, quotes, solicitacoes, ocorrencias, eventos] = await Promise.all([
    basePrisma.vehicle.findUniqueOrThrow({
      where: { id: vehicleId },
      select: { id: true, placa: true, marca: true, modelo: true, prefixo: true, frota: true, status: true, statusAtualizadoEm: true },
    }),
    basePrisma.quote.findMany({
      where: {
        companyId, veiculoId: vehicleId, status: { not: 'Cancelado' },
        OR: [{ status: { notIn: STATUS_OS_CONCLUIDA } }, { updatedAt: { gte: desde } }],
      },
      select: {
        id: true, numeroOrcamento: true, status: true, createdAt: true, updatedAt: true, prazoExecucao: true,
        oficina: { select: { nome: true } },
        items: { select: { descricao: true, tipo: true }, orderBy: { createdAt: 'asc' } },
        ordemServico: { select: { numero: true, createdAt: true } },
        solicitacaoOrcamento: {
          select: { protocolo: true, descricao: true, createdAt: true, historico: { select: { statusNovo: true, createdAt: true }, orderBy: { createdAt: 'asc' } } },
        },
        history: {
          where: { action: { in: ['STATUS_ALTERADO', VEHICLE_STATUS_HISTORY_ACTION] } },
          select: { action: true, details: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_ATENDIMENTOS * 2,
    }),
    basePrisma.solicitacaoOrcamento.findMany({
      where: {
        companyId, vehicleId, quoteId: null,
        OR: [{ status: { in: SOLICITACAO_ABERTA } }, { status: 'RECUSADA_OFICINA', updatedAt: { gte: desde } }],
      },
      select: { id: true, protocolo: true, status: true, descricao: true, motivoRecusa: true, createdAt: true, updatedAt: true, historico: { select: { statusNovo: true, createdAt: true }, orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'desc' },
      take: MAX_ATENDIMENTOS,
    }),
    basePrisma.ocorrencia.findMany({
      where: { companyId, vehicleId, status: 'ABERTA' },
      select: { id: true, item: true, categoria: true, categoriaNome: true, gravidade: true, impeditiva: true, observacao: true, createdAt: true },
      orderBy: [{ impeditiva: 'desc' }, { createdAt: 'desc' }],
      take: 20,
    }),
    basePrisma.vehicleEvent.findMany({
      where: { veiculoId: vehicleId, tipo: 'ALTERACAO', descricao: { contains: 'status do veículo' } },
      select: { data: true, descricao: true },
      orderBy: { data: 'desc' },
      take: 10,
    }),
  ]);

  const statusVeiculo = normalizeVehicleStatus(veiculo.status) || veiculo.status;
  const rotuloSolicitacao = (s: string) => SOLICITACAO_STATUS[s as SolicitacaoStatus] || s;

  const deQuotes = quotes.map(q => {
    const os = q.ordemServico;
    const codigo = etapaDoAtendimento(q.status, veiculo.status);
    const s = q.solicitacaoOrcamento;
    const andamento: Andamento[] = [
      ...(s ? [{ data: s.createdAt, descricao: `Manutenção solicitada (protocolo ${s.protocolo})` }] : []),
      ...(s ? s.historico.filter(h => h.statusNovo !== 'AGUARDANDO_ANALISE').map(h => ({ data: h.createdAt, descricao: rotuloSolicitacao(h.statusNovo) })) : []),
      ...(s ? [] : [{ data: q.createdAt, descricao: 'Atendimento registrado pela oficina' }]),
      ...(os ? [{ data: os.createdAt, descricao: `Ordem de serviço nº ${os.numero} aberta` }] : []),
      // A aprovação já aparece no histórico da solicitação ("Aprovado pelo cliente")
      ...andamentoDoHistorico(q.history).filter(a => !(a.descricao === 'Orçamento aprovado' && s?.historico.some(h => h.statusNovo === 'APROVADA'))),
    ];
    return {
      id: q.id,
      tipo: (isPendingQuoteStatus(q.status) ? 'ORCAMENTO' : 'OS') as 'ORCAMENTO' | 'OS' | 'SOLICITACAO',
      numero: os?.numero ?? q.numeroOrcamento,
      rotulo: os ? `OS nº ${os.numero}` : isPendingQuoteStatus(q.status) ? `Orçamento nº ${q.numeroOrcamento}` : `OS nº ${q.numeroOrcamento}`,
      etapa: etapa(codigo),
      concluido: codigo === 'PRONTO',
      abertoEm: s?.createdAt ?? q.createdAt,
      atualizadoEm: q.updatedAt,
      problema: s?.descricao ?? null,
      servicos: q.items.filter(i => !TIPOS_PECA.includes(i.tipo)).map(i => i.descricao).filter(Boolean).slice(0, 15),
      oficina: q.oficina?.nome ?? null,
      prazoExecucao: q.prazoExecucao ?? null,
      ...(opts.incluirStatusOs ? { statusOs: q.status } : {}),
      andamento: ordenar(andamento),
    };
  });

  const deSolicitacoes = solicitacoes.map(s => {
    const codigo: EtapaCodigo = s.status === 'RECUSADA_OFICINA' ? 'RECUSADA' : 'SOLICITADA';
    return {
      id: s.id,
      tipo: 'SOLICITACAO' as const,
      numero: s.protocolo,
      rotulo: `Solicitação nº ${s.protocolo}`,
      etapa: codigo === 'SOLICITADA' ? { codigo, descricao: rotuloSolicitacao(s.status) } : etapa(codigo),
      concluido: codigo === 'RECUSADA',
      abertoEm: s.createdAt,
      atualizadoEm: s.updatedAt,
      problema: s.descricao,
      servicos: [] as string[],
      oficina: null,
      prazoExecucao: null,
      ...(opts.incluirStatusOs ? { statusOs: null } : {}),
      andamento: ordenar([
        { data: s.createdAt, descricao: `Manutenção solicitada (protocolo ${s.protocolo})` },
        ...s.historico.filter(h => h.statusNovo !== 'AGUARDANDO_ANALISE').map(h => ({
          data: h.createdAt,
          descricao: h.statusNovo === 'RECUSADA_OFICINA' && s.motivoRecusa ? `${rotuloSolicitacao(h.statusNovo)}: ${s.motivoRecusa}` : rotuloSolicitacao(h.statusNovo),
        })),
      ]),
    };
  });

  // Em andamento primeiro (mais recentes antes), depois os concluídos
  const atendimentos = [...deQuotes, ...deSolicitacoes]
    .sort((a, b) => Number(a.concluido) - Number(b.concluido) || b.abertoEm.getTime() - a.abertoEm.getTime())
    .slice(0, MAX_ATENDIMENTOS);

  const emAndamento = atendimentos.filter(a => !a.concluido);
  const naOficina = etapaDoStatusVeiculo(veiculo.status);
  const situacao = emAndamento[0]
    ? emAndamento[0].etapa
    : naOficina ? etapa(naOficina) : { codigo: 'SEM_MANUTENCAO', descricao: 'Sem manutenção em andamento' };

  return {
    veiculo: {
      id: veiculo.id, placa: veiculo.placa, marca: veiculo.marca, modelo: veiculo.modelo,
      numeroFrota: veiculo.prefixo || veiculo.frota || null,
      status: statusVeiculo,
      statusAtualizadoEm: veiculo.statusAtualizadoEm,
      naOficina: isVehicleInShop(veiculo.status),
    },
    situacao,
    atendimentos,
    ocorrenciasAbertas: ocorrencias.map(o => ({
      id: o.id, item: o.item, categoria: o.categoriaNome || o.categoria, gravidade: o.gravidade,
      impeditiva: o.impeditiva, observacao: o.observacao, criadaEm: o.createdAt,
    })),
    historicoStatus: vehicleStatusHistoryFromEvents(eventos),
    atualizadoEm: agora,
  };
}

export type ManutencaoVeiculo = Awaited<ReturnType<typeof manutencaoDoVeiculo>>;
