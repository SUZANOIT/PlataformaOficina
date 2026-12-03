/**
 * Dashboard de Combustível (Portal do Cliente): abastecimentos e consumo da frota.
 *
 * Duas grandezas que NUNCA se misturam:
 *   - litros ABASTECIDOS, valor gasto e quantidade: os abastecimentos feitos no período
 *     (data do abastecimento), com os filtros de motorista e combustível;
 *   - km percorridos, litros CONSUMIDOS, km/l e custo/km: só intervalos válidos de tanque
 *     cheio a tanque cheio (ver consumo.ts), contados no período em que o intervalo FECHA.
 *     O cálculo usa todos os abastecimentos do veículo (inclusive anteriores ao período e
 *     de qualquer motorista); o filtro de motorista vale para o motorista que fechou o
 *     intervalo e o de combustível para a família do combustível.
 */
import { basePrisma } from '../lib/prisma';
import { PortalScope, vehicleWhere } from '../portalGestor/portalGestor.scope';
import {
  AbastecimentoConsumo, FAMILIAS_FORA_DO_CONSUMO, IntervaloConsumo, intervalosDoVeiculo, MOTIVO_DESCRICAO,
  situacaoConsumo, SITUACAO_DESCRICAO, somarIntervalos,
} from './consumo';

export type Granularidade = 'dia' | 'semana' | 'mes';
export const GRANULARIDADES: Granularidade[] = ['dia', 'semana', 'mes'];

const DIA = 86400_000;
/** Fuso do portal (Brasília, sem horário de verão). */
const FUSO_MS = -3 * 3600_000;
/** Busca abastecimentos até este tempo antes do período para achar o tanque cheio de referência. */
const HISTORICO_REFERENCIA_DIAS = 365;
export const MAX_PERIODO_DIAS = 731;
const MAX_BALDES = 400;

export interface ParametrosDashboard {
  de: Date;
  ate: Date;
  granularidade: Granularidade;
  vehicleIds?: string[];
  placa?: string;
  motoristaId?: string;
  combustivel?: string;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Data "de parede" de Brasília (componentes UTC = horário local). */
const local = (d: Date) => new Date(d.getTime() + FUSO_MS);
const doLocal = (d: Date) => new Date(d.getTime() - FUSO_MS);

/** Início do balde (dia, semana começando na segunda, mês) que contém a data, em horário real. */
export function inicioDoBalde(d: Date, g: Granularidade): Date {
  const l = local(d);
  const base = new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), g === 'mes' ? 1 : l.getUTCDate()));
  if (g === 'semana') base.setUTCDate(base.getUTCDate() - ((base.getUTCDay() + 6) % 7));
  return doLocal(base);
}

function proximoBalde(inicio: Date, g: Granularidade): Date {
  const l = local(inicio);
  if (g === 'dia') l.setUTCDate(l.getUTCDate() + 1);
  else if (g === 'semana') l.setUTCDate(l.getUTCDate() + 7);
  else l.setUTCMonth(l.getUTCMonth() + 1);
  return doLocal(l);
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
function rotuloDoBalde(inicio: Date, g: Granularidade) {
  const l = local(inicio);
  const dd = String(l.getUTCDate()).padStart(2, '0');
  const mm = String(l.getUTCMonth() + 1).padStart(2, '0');
  if (g === 'mes') return `${MESES[l.getUTCMonth()]}/${String(l.getUTCFullYear()).slice(2)}`;
  return g === 'semana' ? `sem. ${dd}/${mm}` : `${dd}/${mm}`;
}

/** Baldes do período; com período longo demais para a granularidade, sobe para a próxima. */
export function baldesDoPeriodo(de: Date, ate: Date, g: Granularidade): { granularidade: Granularidade; baldes: { inicio: Date; fim: Date; rotulo: string }[] } {
  const baldes: { inicio: Date; fim: Date; rotulo: string }[] = [];
  for (let i = inicioDoBalde(de, g); i <= ate; i = proximoBalde(i, g)) {
    baldes.push({ inicio: i, fim: proximoBalde(i, g), rotulo: rotuloDoBalde(i, g) });
    if (baldes.length > MAX_BALDES) return baldesDoPeriodo(de, ate, g === 'dia' ? 'semana' : 'mes');
  }
  return { granularidade: g, baldes };
}

interface Volume { quantidade: number; litros: number; valorTotal: number; valorMedioLitro: number | null }
function volume(lista: AbastecimentoConsumo[]): Volume {
  const litros = r3(lista.reduce((s, a) => s + a.litros, 0));
  const valorTotal = r2(lista.reduce((s, a) => s + a.valorTotal, 0));
  return { quantidade: lista.length, litros, valorTotal, valorMedioLitro: litros > 0 ? r3(valorTotal / litros) : null };
}

const noPeriodo = (d: Date, de: Date, ate: Date) => d >= de && d <= ate;

function resumoDoPeriodo(abast: AbastecimentoConsumo[], intervalos: IntervaloConsumo[]) {
  const v = volume(abast);
  const c = somarIntervalos(intervalos);
  return {
    ...v,
    veiculosAbastecidos: new Set(abast.map(a => a.vehicleId)).size,
    distancia: c.distancia,
    litrosConsumidos: c.litrosConsumidos,
    valorConsumido: c.valor,
    kml: c.kml,
    custoKm: c.custoKm,
    intervalosValidos: c.intervalos,
    intervalosInconsistentes: intervalos.filter(i => !i.valido).length,
  };
}

const variacao = (atual: number | null, anterior: number | null) =>
  atual == null || anterior == null || anterior === 0 ? null : r2(((atual - anterior) / anterior) * 100);

export async function dashboardCombustivel(scope: PortalScope, p: ParametrosDashboard) {
  const duracao = p.ate.getTime() - p.de.getTime();
  const anteriorDe = new Date(p.de.getTime() - duracao - 1);
  const anteriorAte = new Date(p.de.getTime() - 1);

  const [veiculos, combustivelFiltro, combustiveis] = await Promise.all([
    basePrisma.vehicle.findMany({
      where: vehicleWhere(scope, {
        ...(p.vehicleIds?.length ? { id: { in: p.vehicleIds } } : {}),
        ...(p.placa ? { placa: { contains: p.placa, mode: 'insensitive' } } : {}),
      }),
      select: { id: true, placa: true, marca: true, modelo: true, prefixo: true, frota: true },
      orderBy: { placa: 'asc' },
    }),
    p.combustivel ? basePrisma.combustivel.findUnique({ where: { codigo: p.combustivel } }) : null,
    basePrisma.combustivel.findMany({ select: { codigo: true, nome: true, familia: true } }),
  ]);
  const familiaDe = new Map(combustiveis.map(c => [c.codigo, c.familia]));
  const nomeDe = new Map(combustiveis.map(c => [c.codigo, c.nome]));
  const ids = veiculos.map(v => v.id);

  const registros = ids.length ? await basePrisma.abastecimento.findMany({
    where: {
      companyId: scope.companyId, clientId: scope.clientId, vehicleId: { in: ids },
      abastecidoEm: { gte: new Date(anteriorDe.getTime() - HISTORICO_REFERENCIA_DIAS * DIA), lte: p.ate },
    },
    select: { id: true, vehicleId: true, abastecidoEm: true, km: true, litros: true, valorTotal: true, tanqueCheio: true, combustivel: true, driverId: true },
  }) : [];
  const todos: AbastecimentoConsumo[] = registros.map(r => ({
    id: r.id, vehicleId: r.vehicleId, abastecidoEm: r.abastecidoEm, km: r.km, litros: Number(r.litros), valorTotal: Number(r.valorTotal),
    tanqueCheio: r.tanqueCheio, combustivel: r.combustivel, familia: familiaDe.get(r.combustivel) || 'OUTRO', driverId: r.driverId,
  }));

  // Filtros de volume (abastecimentos) e de consumo (intervalos)
  const passaAbast = (a: AbastecimentoConsumo) =>
    (!p.motoristaId || a.driverId === p.motoristaId) && (!p.combustivel || a.combustivel === p.combustivel);
  const familiaFiltro = combustivelFiltro?.familia ?? (p.combustivel ? '__nenhuma__' : null);
  const passaIntervalo = (i: IntervaloConsumo) =>
    (!p.motoristaId || i.fechamento.driverId === p.motoristaId) && (!familiaFiltro || i.familia === familiaFiltro);

  const porVeiculoTodos = new Map<string, AbastecimentoConsumo[]>(ids.map(id => [id, []]));
  for (const a of todos) porVeiculoTodos.get(a.vehicleId)!.push(a);
  const intervalosPorVeiculo = new Map(ids.map(id => [id, intervalosDoVeiculo(porVeiculoTodos.get(id)!)]));
  const todosIntervalos = [...intervalosPorVeiculo.values()].flat().filter(passaIntervalo);

  const abastPeriodo = todos.filter(a => noPeriodo(a.abastecidoEm, p.de, p.ate) && passaAbast(a));
  const intPeriodo = todosIntervalos.filter(i => noPeriodo(i.fechamento.data, p.de, p.ate));
  const abastAnterior = todos.filter(a => noPeriodo(a.abastecidoEm, anteriorDe, anteriorAte) && passaAbast(a));
  const intAnterior = todosIntervalos.filter(i => noPeriodo(i.fechamento.data, anteriorDe, anteriorAte));

  const resumo = resumoDoPeriodo(abastPeriodo, intPeriodo);
  const anterior = resumoDoPeriodo(abastAnterior, intAnterior);

  // Séries por dia, semana ou mês
  const { granularidade, baldes } = baldesDoPeriodo(p.de, p.ate, p.granularidade);
  const serie = baldes.map(b => {
    const dentro = (d: Date) => d >= b.inicio && d < b.fim && noPeriodo(d, p.de, p.ate);
    const v = volume(abastPeriodo.filter(a => dentro(a.abastecidoEm)));
    const c = somarIntervalos(intPeriodo.filter(i => dentro(i.fechamento.data)));
    return {
      rotulo: b.rotulo, inicio: b.inicio,
      abastecimentos: v.quantidade, litrosAbastecidos: v.litros, valor: v.valorTotal,
      distancia: c.distancia, litrosConsumidos: c.litrosConsumidos, kml: c.kml, custoKm: c.custoKm,
    };
  });

  // Comparativo entre veículos
  const dias = Math.max(1, duracao / DIA);
  const porVeiculo = veiculos.map(v => {
    const ab = abastPeriodo.filter(a => a.vehicleId === v.id);
    const ints = intPeriodo.filter(i => i.vehicleId === v.id);
    const r = resumoDoPeriodo(ab, ints);
    const datas = ab.map(a => a.abastecidoEm.getTime()).sort((x, y) => x - y);
    const ate = porVeiculoTodos.get(v.id)!.filter(a => a.abastecidoEm <= p.ate);
    const geral = situacaoConsumo(ate, intervalosPorVeiculo.get(v.id)!);
    const situacao = r.intervalosValidos > 0 ? 'CALCULADO' : geral === 'CALCULADO' ? 'SEM_INTERVALO_NO_PERIODO' : geral;
    return {
      id: v.id, placa: v.placa, descricao: `${v.marca} ${v.modelo}`, numeroFrota: v.prefixo || v.frota || null,
      abastecimentos: r.quantidade, litros: r.litros, valor: r.valorTotal, valorMedioLitro: r.valorMedioLitro,
      distancia: r.distancia, litrosConsumidos: r.litrosConsumidos, kml: r.kml, custoKm: r.custoKm,
      intervalosValidos: r.intervalosValidos, intervalosInconsistentes: r.intervalosInconsistentes,
      // Frequência: abastecimentos a cada 30 dias e média de dias entre abastecimentos
      abastecimentosPor30Dias: r2((ab.length / dias) * 30),
      diasEntreAbastecimentos: datas.length > 1 ? r2((datas[datas.length - 1] - datas[0]) / DIA / (datas.length - 1)) : null,
      situacao: { codigo: situacao, descricao: SITUACAO_DESCRICAO[situacao] },
    };
  });

  const situacaoGeral = resumo.intervalosValidos > 0 ? 'CALCULADO' : 'AGUARDANDO';

  // Um veículo escolhido: intervalos com rastreabilidade (válidos e inconsistentes)
  const individual = p.vehicleIds?.length === 1 && veiculos.length === 1;
  const intervalos = individual ? intPeriodo
    .sort((a, b) => b.fechamento.data.getTime() - a.fechamento.data.getTime())
    .map(i => ({
      referencia: i.referencia, fechamento: { id: i.fechamento.id, km: i.fechamento.km, data: i.fechamento.data },
      abastecimentos: i.abastecimentoIds.length, abastecimentoIds: i.abastecimentoIds,
      distancia: i.distancia, litros: i.litros, valor: i.valor, kml: i.kml, custoKm: i.custoKm,
      familia: i.familia, valido: i.valido, motivo: i.motivo ? MOTIVO_DESCRICAO[i.motivo] : null,
    })) : undefined;

  return {
    periodo: { de: p.de, ate: p.ate, granularidade },
    periodoAnterior: { de: anteriorDe, ate: anteriorAte },
    filtros: { vehicleIds: p.vehicleIds || [], placa: p.placa || null, motoristaId: p.motoristaId || null, combustivel: p.combustivel || null, combustivelNome: p.combustivel ? nomeDe.get(p.combustivel) || p.combustivel : null },
    situacao: {
      codigo: situacaoGeral,
      descricao: situacaoGeral === 'CALCULADO' ? 'Consumo calculado pelo método de tanque cheio' : 'Aguardando abastecimentos de referência.',
    },
    resumo,
    anterior,
    variacao: {
      litros: variacao(resumo.litros, anterior.litros),
      valorTotal: variacao(resumo.valorTotal, anterior.valorTotal),
      kml: variacao(resumo.kml, anterior.kml),
      custoKm: variacao(resumo.custoKm, anterior.custoKm),
      distancia: variacao(resumo.distancia, anterior.distancia),
      quantidade: variacao(resumo.quantidade, anterior.quantidade),
    },
    serie,
    porVeiculo,
    intervalos,
    familiasForaDoConsumo: FAMILIAS_FORA_DO_CONSUMO,
  };
}

/** Período a partir da query (datas AAAA-MM-DD em Brasília); padrão: últimos 90 dias. */
export function lerPeriodo(deTxt: unknown, ateTxt: unknown, agora = new Date()): { de: Date; ate: Date } | null {
  const ler = (v: unknown, fim: boolean) => {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    const d = new Date(`${v}T${fim ? '23:59:59.999' : '00:00:00.000'}-03:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const hojeFim = new Date(inicioDoBalde(agora, 'dia').getTime() + DIA - 1);
  const ate = ler(ateTxt, true) || hojeFim;
  const de = ler(deTxt, false) || new Date(inicioDoBalde(ate, 'dia').getTime() - 89 * DIA);
  if (de > ate || ate.getTime() - de.getTime() > MAX_PERIODO_DIAS * DIA) return null;
  return { de, ate };
}
