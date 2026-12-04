import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { basePrisma } from '../lib/prisma';
import { manutencaoDoVeiculo } from './manutencaoVeiculo';
import { dashboardCombustivel, Granularidade, GRANULARIDADES, lerPeriodo } from './combustivelDashboard';
import { getPortalScope, handlePortalError, PortalScope, vehicleWhere } from '../portalGestor/portalGestor.scope';
import { VALOR_ROTULO } from '../checklist/checklist.padrao';
import { nomeCategoria, ordenarRespostas, situacaoSelect, situacaoVeiculo, STATUS_DESCRICAO } from '../checklist/checklist.service';
import { normalizeVehicleStatus } from '../services/vehicleStatus.service';
import { abastecimentoInclude, abastecimentoView, arquivoSelect, arquivoView, COMBUSTIVEL_ROTULO, TIPO_ARQUIVO_ROTULO } from './gestaoVeiculos.common';
import { lerArquivo } from './gestaoVeiculos.storage';

/**
 * Gestão de Veículos no Portal do Cliente (montado em /portal-gestor/gestao-veiculos).
 * Somente leitura: os registros chegam pelo App Motorista e são imutáveis.
 *
 * Isolamento: todo registro é filtrado pela oficina (companyId), pelo cliente
 * (clientId) gravado no registro E pelo veículo ainda pertencer ao cliente.
 * Registro fora do escopo responde 404 (nunca revela existência).
 */

const TIPOS = ['CHECKLIST', 'ABASTECIMENTO', 'OCORRENCIA', 'ARQUIVO'] as const;
type TipoRegistro = (typeof TIPOS)[number];

const naoEncontrado = (msg: string) => Object.assign(new Error(msg), { status: 404 });

const texto = (v: unknown, max = 64) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

function dataFiltro(v: unknown, fimDoDia = false): Date | undefined {
  const s = texto(v, 10);
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  // Datas do filtro no fuso de Brasília (UTC-3)
  const d = new Date(`${s}T${fimDoDia ? '23:59:59.999' : '00:00:00.000'}-03:00`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

interface Filtros {
  vehicleId?: string;
  placa?: string;
  motoristaId?: string;
  de?: Date;
  ate?: Date;
  tipos: TipoRegistro[];
  /** Abastecimentos: código do combustível */
  combustivel?: string;
  /** Abastecimentos: CHEIO = tanque cheio; PARCIAL = parcial ou não informado */
  tanque?: 'CHEIO' | 'PARCIAL';
}

function lerFiltros(req: Request): Filtros {
  const tipo = texto(req.query.tipo, 20)?.toUpperCase();
  return {
    vehicleId: texto(req.query.vehicleId),
    placa: texto(req.query.placa, 10)?.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || undefined,
    motoristaId: texto(req.query.motoristaId),
    de: dataFiltro(req.query.de),
    ate: dataFiltro(req.query.ate, true),
    tipos: tipo && (TIPOS as readonly string[]).includes(tipo) ? [tipo as TipoRegistro] : [...TIPOS],
    combustivel: texto(req.query.combustivel, 40)?.toUpperCase(),
    tanque: req.query.tanque === 'CHEIO' || req.query.tanque === 'PARCIAL' ? req.query.tanque : undefined,
  };
}

/** Escopo comum: oficina + cliente gravados no registro + veículo do cliente (com filtro de veículo/placa). */
function base(scope: PortalScope, f: Filtros) {
  const veiculo: Prisma.VehicleWhereInput = vehicleWhere(scope, {
    ...(f.vehicleId ? { id: f.vehicleId } : {}),
    ...(f.placa ? { placa: { contains: f.placa, mode: 'insensitive' } } : {}),
  });
  return { companyId: scope.companyId, clientId: scope.clientId, vehicle: veiculo };
}

const periodo = (f: Filtros) => (f.de || f.ate ? { ...(f.de ? { gte: f.de } : {}), ...(f.ate ? { lte: f.ate } : {}) } : undefined);

const inspecaoWhere = (scope: PortalScope, f: Filtros): Prisma.InspecaoWhereInput => ({
  ...base(scope, f),
  ...(f.motoristaId ? { driverId: f.motoristaId } : {}),
  ...(periodo(f) ? { finalizadaEm: periodo(f) } : {}),
});

const abastecimentoWhere = (scope: PortalScope, f: Filtros): Prisma.AbastecimentoWhereInput => ({
  ...base(scope, f),
  ...(f.motoristaId ? { driverId: f.motoristaId } : {}),
  ...(periodo(f) ? { abastecidoEm: periodo(f) } : {}),
  ...(f.combustivel ? { combustivel: f.combustivel } : {}),
  // Parcial inclui os registros antigos sem a informação (nulo), como no cálculo de consumo
  ...(f.tanque === 'CHEIO' ? { tanqueCheio: true } : f.tanque === 'PARCIAL' ? { OR: [{ tanqueCheio: false }, { tanqueCheio: null }] } : {}),
});

const ocorrenciaWhere = (scope: PortalScope, f: Filtros): Prisma.OcorrenciaWhereInput => ({
  ...base(scope, f),
  // Data da ocorrência = data e hora do checklist em que foi apontada
  ...(f.motoristaId || periodo(f) ? {
    inspecao: { ...(f.motoristaId ? { driverId: f.motoristaId } : {}), ...(periodo(f) ? { finalizadaEm: periodo(f) } : {}) },
  } : {}),
});

const arquivoWhere = (scope: PortalScope, f: Filtros): Prisma.GestaoVeiculoArquivoWhereInput => ({
  ...base(scope, f),
  ...(f.motoristaId ? { driverId: f.motoristaId } : {}),
  // Data do arquivo = captura no aparelho (ou recebimento, se o app não informou)
  ...(periodo(f) ? { OR: [{ capturadoEm: periodo(f) }, { capturadoEm: null, recebidoEm: periodo(f) }] } : {}),
});

const veiculoResumoSelect = { id: true, placa: true, marca: true, modelo: true, prefixo: true, frota: true } satisfies Prisma.VehicleSelect;

const GRAVIDADE_ROTULO: Record<string, string> = { CRITICA: 'Crítica', ALTA: 'Alta', MEDIA: 'Média', BAIXA: 'Baixa' };
const TIPO_CHECKLIST_ROTULO: Record<string, string> = { PRE_VIAGEM: 'Pré-viagem', RETORNO: 'Retorno' };

const limiteDe = (v: unknown, padrao: number, max: number) => Math.min(Math.max(Number(v) || padrao, 1), max);

export const GestaoVeiculosPortalController = {
  /** GET /gestao-veiculos/veiculos?busca=&motoristaId= — veículos do cliente com o último checklist e abastecimento. */
  async veiculos(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const busca = texto(req.query.busca, 60);
      const motoristaId = texto(req.query.motoristaId);
      const lista = await basePrisma.vehicle.findMany({
        where: vehicleWhere(scope, {
          ...(busca ? {
            OR: [
              { placa: { contains: busca.replace(/[^A-Za-z0-9]/g, ''), mode: 'insensitive' } },
              { prefixo: { contains: busca, mode: 'insensitive' } },
              { frota: { contains: busca, mode: 'insensitive' } },
              { marca: { contains: busca, mode: 'insensitive' } },
              { modelo: { contains: busca, mode: 'insensitive' } },
            ],
          } : {}),
          ...(motoristaId ? { motoristasVinculados: { some: { driverId: motoristaId } } } : {}),
        }),
        select: {
          id: true, placa: true, marca: true, modelo: true, prefixo: true, frota: true, subfrota: true, kmAtual: true,
          anoFabricacao: true, anoModelo: true,
          ...situacaoSelect,
          motoristasVinculados: {
            where: { driver: { status: 'ATIVO' } },
            select: { driver: { select: { id: true, nome: true } } },
            orderBy: { createdAt: 'asc' },
          },
          abastecimentos: { orderBy: { abastecidoEm: 'desc' }, take: 1, select: { id: true, abastecidoEm: true, autorNome: true } },
        },
        orderBy: [{ subfrota: 'asc' }, { placa: 'asc' }],
      });
      return res.json(lista.map(v => {
        const s = situacaoVeiculo(v);
        return {
          id: v.id, placa: v.placa, marca: v.marca, modelo: v.modelo, prefixo: v.prefixo, frota: v.frota, subfrota: v.subfrota,
          numeroFrota: v.prefixo || v.frota || null, kmAtual: v.kmAtual, anoFabricacao: v.anoFabricacao, anoModelo: v.anoModelo,
          status: normalizeVehicleStatus(v.status) || v.status,
          situacao: s.situacao,
          motoristas: v.motoristasVinculados.map(m => m.driver),
          ultimoChecklist: s.ultimoChecklist,
          viagemAberta: s.viagemAberta,
          ultimoAbastecimento: v.abastecimentos[0] || null,
        };
      }));
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.veiculos');
    }
  },

  /** GET /gestao-veiculos/veiculos/:id — cabeçalho do detalhe. */
  async veiculo(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const v = await basePrisma.vehicle.findFirst({
        where: vehicleWhere(scope, { id: String(req.params.id) }),
        select: {
          id: true, placa: true, marca: true, modelo: true, versao: true, prefixo: true, frota: true, subfrota: true,
          anoFabricacao: true, anoModelo: true, combustivel: true, kmAtual: true,
          ...situacaoSelect,
          motoristasVinculados: { where: { driver: { status: 'ATIVO' } }, select: { driver: { select: { id: true, nome: true } } }, orderBy: { createdAt: 'asc' } },
        },
      });
      if (!v) throw naoEncontrado('Veículo não encontrado');
      const f: Filtros = { vehicleId: v.id, tipos: [...TIPOS] };
      const [checklists, abastecimentos, ocorrenciasAbertas, arquivos] = await Promise.all([
        basePrisma.inspecao.count({ where: inspecaoWhere(scope, f) }),
        basePrisma.abastecimento.count({ where: abastecimentoWhere(scope, f) }),
        basePrisma.ocorrencia.count({ where: { ...ocorrenciaWhere(scope, f), status: 'ABERTA' } }),
        basePrisma.gestaoVeiculoArquivo.count({ where: arquivoWhere(scope, f) }),
      ]);
      const { ocorrencias: _o, inspecoes: _i, motoristasVinculados, ...dados } = v;
      const s = situacaoVeiculo(v);
      return res.json({
        ...dados, status: normalizeVehicleStatus(v.status) || v.status, numeroFrota: v.prefixo || v.frota || null,
        situacao: s.situacao, ultimoChecklist: s.ultimoChecklist,
        motoristas: motoristasVinculados.map(m => m.driver),
        totais: { checklists, abastecimentos, ocorrenciasAbertas, arquivos },
      });
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.veiculo');
    }
  },

  /** GET /gestao-veiculos/veiculos/:id/manutencao — status e OS do veículo, os mesmos dados do App Motorista. */
  async manutencao(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const v = await basePrisma.vehicle.findFirst({ where: vehicleWhere(scope, { id: String(req.params.id) }), select: { id: true } });
      if (!v) throw naoEncontrado('Veículo não encontrado');
      return res.json(await manutencaoDoVeiculo(scope.companyId, v.id, { incluirStatusOs: true }));
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.manutencao');
    }
  },

  /**
   * GET /gestao-veiculos/combustivel/dashboard?de=&ate=&granularidade=dia|semana|mes&veiculos=id,id&placa=&motoristaId=&combustivel=
   * Dashboard de Combustível: abastecimentos e consumo pelo método de tanque cheio.
   */
  async dashboardCombustivel(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const periodo = lerPeriodo(req.query.de, req.query.ate);
      if (!periodo) return res.status(400).json({ error: 'Período inválido: a data inicial deve ser antes da final, em até 2 anos.', code: 'PERIODO_INVALIDO' });
      const g = texto(req.query.granularidade, 10) as Granularidade | undefined;
      const veiculos = (texto(req.query.veiculos, 4000) || '').split(',').map(v => v.trim()).filter(Boolean).slice(0, 200);
      return res.json(await dashboardCombustivel(scope, {
        ...periodo,
        granularidade: g && GRANULARIDADES.includes(g) ? g : 'semana',
        vehicleIds: veiculos.length ? veiculos : undefined,
        placa: texto(req.query.placa, 10)?.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || undefined,
        motoristaId: texto(req.query.motoristaId),
        combustivel: texto(req.query.combustivel, 40)?.toUpperCase(),
      }));
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.dashboardCombustivel');
    }
  },

  /** GET /gestao-veiculos/combustiveis — opções do filtro: combustíveis ativos e os já usados pelo cliente. */
  async combustiveis(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const usados = await basePrisma.abastecimento.groupBy({ by: ['combustivel'], where: { companyId: scope.companyId, clientId: scope.clientId } });
      const lista = await basePrisma.combustivel.findMany({
        where: { OR: [{ ativo: true }, { codigo: { in: usados.map(u => u.combustivel) } }] },
        select: { codigo: true, nome: true, familia: true, ativo: true },
        orderBy: [{ ordem: 'asc' }, { nome: 'asc' }],
      });
      return res.json(lista);
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.combustiveis');
    }
  },

  /** GET /gestao-veiculos/motoristas — opções do filtro (motoristas do cliente). */
  async motoristas(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const lista = await basePrisma.fleetDriver.findMany({
        where: { companyId: scope.companyId, clientId: scope.clientId },
        select: { id: true, nome: true, status: true },
        orderBy: { nome: 'asc' },
      });
      return res.json(lista);
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.motoristas');
    }
  },

  /** GET /gestao-veiculos/checklists?vehicleId=&placa=&motoristaId=&de=&ate=&limite= */
  async checklists(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const f = lerFiltros(req);
      const lista = await basePrisma.inspecao.findMany({
        where: inspecaoWhere(scope, f),
        orderBy: { finalizadaEm: 'desc' },
        take: limiteDe(req.query.limite, 50, 200),
        select: {
          id: true, tipo: true, status: true, motivo: true, km: true, autorNome: true, autorCpf: true,
          finalizadaEm: true, recebidaEm: true, totalNaoOk: true, totalImpeditivos: true,
          vehicle: { select: veiculoResumoSelect },
          _count: { select: { respostas: true, arquivos: true } },
        },
      });
      return res.json(lista.map(({ vehicle, _count, autorNome, autorCpf, ...i }) => ({
        ...i, tipoDescricao: TIPO_CHECKLIST_ROTULO[i.tipo] || i.tipo, statusDescricao: STATUS_DESCRICAO[i.status] || i.status,
        motorista: { nome: autorNome, cpf: autorCpf }, veiculo: vehicle,
        totalRespostas: _count.respostas, totalFotos: _count.arquivos,
      })));
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.checklists');
    }
  },

  /** GET /gestao-veiculos/checklists/:id — checklist completo. */
  async checklist(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const i = await basePrisma.inspecao.findFirst({
        where: { ...inspecaoWhere(scope, { tipos: [...TIPOS] }), id: String(req.params.id) },
        include: {
          vehicle: { select: veiculoResumoSelect },
          respostas: { orderBy: [{ categoria: 'asc' }, { ordem: 'asc' }] },
          ocorrencias: { select: { id: true, item: true, status: true, impeditiva: true, gravidade: true, resolvidaEm: true, resolucao: true } },
          arquivos: { select: arquivoSelect, orderBy: { recebidoEm: 'asc' } },
          inspecaoSaida: { select: { id: true, km: true, finalizadaEm: true } },
        },
      });
      if (!i) throw naoEncontrado('Checklist não encontrado');
      const fotos = i.arquivos.map(arquivoView);
      i.respostas = ordenarRespostas(i.respostas);
      const resposta = (r: (typeof i.respostas)[number]) => ({
        itemId: r.itemId, categoria: r.categoria, categoriaNome: nomeCategoria(r), descricao: r.descricao,
        tipoResposta: r.tipoResposta, valor: r.valor, valorRotulo: r.valor ? VALOR_ROTULO[r.valor] || r.valor : VALOR_ROTULO[r.resposta] || r.resposta,
        gravidade: r.gravidade, gravidadeDescricao: GRAVIDADE_ROTULO[r.gravidade] || r.gravidade, impeditivo: r.impeditivo,
        resposta: r.resposta, observacao: r.observacao, respondidoEm: r.respondidoEm, novaAvaria: r.novaAvaria,
        fotos: fotos.filter(fo => fo.itemId === r.itemId).map(fo => fo.id),
      });
      return res.json({
        id: i.id, tipo: i.tipo, tipoDescricao: TIPO_CHECKLIST_ROTULO[i.tipo] || i.tipo,
        status: i.status, statusDescricao: STATUS_DESCRICAO[i.status] || i.status, motivo: i.motivo,
        veiculo: i.vehicle, motorista: { nome: i.autorNome, cpf: i.autorCpf }, km: i.km,
        iniciadaEm: i.iniciadaEm, finalizadaEm: i.finalizadaEm, sincronizadaEm: i.recebidaEm,
        observacoes: i.observacoes, combustivel: i.combustivel, condicaoGeral: i.condicaoGeral,
        modeloVersao: i.modeloVersao, conteudoHash: i.conteudoHash, dispositivo: i.dispositivo,
        localizacao: i.latitude != null && i.longitude != null ? { latitude: i.latitude, longitude: i.longitude, precisaoMetros: i.precisaoMetros } : null,
        saida: i.inspecaoSaida,
        totais: { respostas: i.respostas.length, aprovados: i.respostas.filter(r => r.resposta === 'OK').length, reprovados: i.totalNaoOk, impeditivos: i.totalImpeditivos },
        aprovados: i.respostas.filter(r => r.resposta === 'OK').map(resposta),
        reprovados: i.respostas.filter(r => r.resposta === 'NAO_OK').map(resposta),
        naoAplicaveis: i.respostas.filter(r => r.resposta === 'NA').map(resposta),
        ocorrencias: i.ocorrencias,
        fotos,
      });
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.checklist');
    }
  },

  /** GET /gestao-veiculos/abastecimentos?... — ordem cronológica (mais recente primeiro; ?ordem=asc inverte). */
  async abastecimentos(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const f = lerFiltros(req);
      const where = abastecimentoWhere(scope, f);
      const limite = limiteDe(req.query.limite, 100, 500);
      const [lista, soma, porVeiculo, cheios] = await Promise.all([
        basePrisma.abastecimento.findMany({
          where,
          orderBy: { abastecidoEm: req.query.ordem === 'asc' ? 'asc' : 'desc' },
          take: limite,
          include: abastecimentoInclude,
        }),
        basePrisma.abastecimento.aggregate({ where, _sum: { litros: true, valorTotal: true }, _count: true }),
        basePrisma.abastecimento.groupBy({ by: ['vehicleId'], where }),
        basePrisma.abastecimento.count({ where: { AND: [where, { tanqueCheio: true }] } }),
      ]);
      const litros = Number(soma._sum.litros || 0);
      const valorTotal = Number(soma._sum.valorTotal || 0);
      return res.json({
        abastecimentos: lista.map(abastecimentoView),
        // Indicadores de todos os abastecimentos do filtro (não só dos listados)
        resumo: {
          quantidade: soma._count,
          litros,
          valorTotal,
          // Média ponderada: total gasto ÷ litros (não a média simples dos preços)
          valorMedioLitro: litros > 0 ? Math.round((valorTotal / litros) * 1000) / 1000 : null,
          veiculos: porVeiculo.length,
          tanquesCheios: cheios,
        },
        temMais: soma._count > lista.length,
      });
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.abastecimentos');
    }
  },

  /** GET /gestao-veiculos/abastecimentos/:id */
  async abastecimento(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const a = await basePrisma.abastecimento.findFirst({
        where: { ...abastecimentoWhere(scope, { tipos: [...TIPOS] }), id: String(req.params.id) },
        include: abastecimentoInclude,
      });
      if (!a) throw naoEncontrado('Abastecimento não encontrado');
      return res.json({ ...abastecimentoView(a), dispositivo: a.dispositivo });
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.abastecimento');
    }
  },

  /** GET /gestao-veiculos/ocorrencias/:id */
  async ocorrencia(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const o = await basePrisma.ocorrencia.findFirst({
        where: { ...ocorrenciaWhere(scope, { tipos: [...TIPOS] }), id: String(req.params.id) },
        include: {
          vehicle: { select: veiculoResumoSelect },
          inspecao: { select: { id: true, tipo: true, km: true, finalizadaEm: true, autorNome: true, autorCpf: true, arquivos: { select: arquivoSelect } } },
          resposta: { select: { itemId: true } },
        },
      });
      if (!o) throw naoEncontrado('Ocorrência não encontrada');
      return res.json({
        id: o.id, categoria: o.categoria, categoriaNome: nomeCategoria(o), item: o.item, observacao: o.observacao,
        gravidade: o.gravidade, gravidadeDescricao: GRAVIDADE_ROTULO[o.gravidade] || o.gravidade, impeditiva: o.impeditiva, novaAvaria: o.novaAvaria,
        status: o.status, resolucao: o.resolucao, resolvidaEm: o.resolvidaEm, criadaEm: o.createdAt,
        veiculo: o.vehicle,
        checklist: { id: o.inspecao.id, tipo: o.inspecao.tipo, tipoDescricao: TIPO_CHECKLIST_ROTULO[o.inspecao.tipo] || o.inspecao.tipo, km: o.inspecao.km, finalizadaEm: o.inspecao.finalizadaEm },
        motorista: { nome: o.inspecao.autorNome, cpf: o.inspecao.autorCpf },
        fotos: o.inspecao.arquivos.filter(a => a.itemId === o.resposta.itemId).map(arquivoView),
      });
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.ocorrencia');
    }
  },

  /**
   * GET /gestao-veiculos/historico?vehicleId=&placa=&motoristaId=&de=&ate=&tipo=&limite=
   * Linha do tempo (mais recente primeiro) com checklists, abastecimentos,
   * ocorrências e arquivos (agrupados por registro).
   */
  async historico(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const f = lerFiltros(req);
      const limite = limiteDe(req.query.limite, 100, 300);
      const quer = (t: TipoRegistro) => f.tipos.includes(t);

      const [inspecoes, abastecimentos, ocorrencias, arquivos] = await Promise.all([
        quer('CHECKLIST') ? basePrisma.inspecao.findMany({
          where: inspecaoWhere(scope, f), orderBy: { finalizadaEm: 'desc' }, take: limite + 1,
          select: { id: true, tipo: true, status: true, km: true, autorNome: true, finalizadaEm: true, recebidaEm: true, totalNaoOk: true, vehicle: { select: veiculoResumoSelect } },
        }) : [],
        quer('ABASTECIMENTO') ? basePrisma.abastecimento.findMany({
          where: abastecimentoWhere(scope, f), orderBy: { abastecidoEm: 'desc' }, take: limite + 1,
          select: { id: true, km: true, combustivel: true, combustivelRef: { select: { nome: true } }, tanqueCheio: true, litros: true, valorTotal: true, postoNome: true, autorNome: true, abastecidoEm: true, recebidoEm: true, vehicle: { select: veiculoResumoSelect } },
        }) : [],
        quer('OCORRENCIA') ? basePrisma.ocorrencia.findMany({
          where: ocorrenciaWhere(scope, f), orderBy: { inspecao: { finalizadaEm: 'desc' } }, take: limite + 1,
          select: { id: true, item: true, gravidade: true, impeditiva: true, status: true, createdAt: true, inspecao: { select: { autorNome: true, finalizadaEm: true } }, vehicle: { select: veiculoResumoSelect } },
        }) : [],
        quer('ARQUIVO') ? basePrisma.gestaoVeiculoArquivo.findMany({
          where: arquivoWhere(scope, f), orderBy: { recebidoEm: 'desc' }, take: (limite + 1) * 10,
          select: { ...arquivoSelect, inspecaoId: true, abastecimentoId: true, vehicle: { select: veiculoResumoSelect } },
        }) : [],
      ]);

      type Evento = { tipo: TipoRegistro; id: string; data: Date; sincronizadoEm: Date | null; titulo: string; descricao: string; veiculo: any; motorista: string | null; status?: string; registro?: { tipo: 'CHECKLIST' | 'ABASTECIMENTO'; id: string }; arquivos?: string[] };
      const eventos: Evento[] = [];
      for (const i of inspecoes) {
        eventos.push({
          tipo: 'CHECKLIST', id: i.id, data: i.finalizadaEm, sincronizadoEm: i.recebidaEm, veiculo: i.vehicle, motorista: i.autorNome,
          titulo: `Checklist ${TIPO_CHECKLIST_ROTULO[i.tipo] || i.tipo}`, status: STATUS_DESCRICAO[i.status] || i.status,
          descricao: `${i.km.toLocaleString('pt-BR')} km · ${i.totalNaoOk ? `${i.totalNaoOk} item(ns) reprovado(s)` : 'todos os itens aprovados'}`,
        });
      }
      for (const a of abastecimentos) {
        eventos.push({
          tipo: 'ABASTECIMENTO', id: a.id, data: a.abastecidoEm, sincronizadoEm: a.recebidoEm, veiculo: a.vehicle, motorista: a.autorNome,
          titulo: 'Abastecimento',
          descricao: `${Number(a.litros).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} L de ${a.combustivelRef?.nome || COMBUSTIVEL_ROTULO[a.combustivel] || a.combustivel}${a.tanqueCheio ? ' (tanque cheio)' : ''} · ${Number(a.valorTotal).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} · ${a.km.toLocaleString('pt-BR')} km${a.postoNome ? ` · ${a.postoNome}` : ''}`,
        });
      }
      for (const o of ocorrencias) {
        eventos.push({
          tipo: 'OCORRENCIA', id: o.id, data: o.inspecao.finalizadaEm, sincronizadoEm: o.createdAt, veiculo: o.vehicle, motorista: o.inspecao.autorNome,
          titulo: `Ocorrência: ${o.item}`, status: o.status === 'ABERTA' ? 'Aberta' : 'Resolvida',
          descricao: `Gravidade ${GRAVIDADE_ROTULO[o.gravidade] || o.gravidade}${o.impeditiva ? ' · impeditiva' : ''}`,
        });
      }
      // Arquivos agrupados por registro (um evento por checklist/abastecimento)
      const grupos = new Map<string, typeof arquivos>();
      for (const a of arquivos) {
        const k = a.inspecaoId ? `C:${a.inspecaoId}` : `A:${a.abastecimentoId}`;
        grupos.set(k, [...(grupos.get(k) || []), a]);
      }
      for (const [k, lista] of grupos) {
        const comprovante = lista.every(a => a.tipo === 'COMPROVANTE');
        const data = new Date(Math.max(...lista.map(a => (a.capturadoEm || a.recebidoEm).getTime())));
        eventos.push({
          tipo: 'ARQUIVO', id: lista[0].id, data, sincronizadoEm: lista[0].recebidoEm, veiculo: lista[0].vehicle, motorista: null,
          titulo: comprovante ? 'Comprovante de abastecimento' : `${lista.length} foto(s) do checklist`,
          descricao: [...new Set(lista.map(a => TIPO_ARQUIVO_ROTULO[a.tipo] || a.tipo))].join(', '),
          registro: { tipo: k.startsWith('C:') ? 'CHECKLIST' : 'ABASTECIMENTO', id: k.slice(2) },
          arquivos: lista.map(a => a.id),
        });
      }
      eventos.sort((a, b) => b.data.getTime() - a.data.getTime());
      return res.json({ eventos: eventos.slice(0, limite), temMais: eventos.length > limite });
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.historico');
    }
  },

  /** GET /gestao-veiculos/arquivos/:id/conteudo — bytes da foto/comprovante, só no escopo do cliente. */
  async arquivo(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const a = await basePrisma.gestaoVeiculoArquivo.findFirst({
        where: { ...arquivoWhere(scope, { tipos: [...TIPOS] }), id: String(req.params.id) },
        select: { id: true, bucket: true, storageKey: true, contentType: true },
      });
      if (!a) throw naoEncontrado('Arquivo não encontrado');
      const buf = await lerArquivo(a.bucket, a.storageKey);
      res.setHeader('Content-Type', a.contentType);
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `inline; filename="${a.id}"`);
      return res.end(buf);
    } catch (error) {
      return handlePortalError(res, error, 'gestaoVeiculos.arquivo');
    }
  },
};
