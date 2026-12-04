import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { REVOKE_SESSIONS, signUserToken } from '../lib/security/session';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { basePrisma } from '../lib/prisma';
import { AuditLogger } from '../utils/audit.logger';
import { QuoteHistoryHelper } from '../utils/quoteHistory.helper';
import { buildApprovalReceivables, isPendingQuoteStatus, resolveQuoteStatus, PENDING_QUOTE_STATUSES } from '../utils/quoteReceivables.helper';
import { VEHICLE_RECEIVABLE_INCLUDE, buildVehicleSections, sanitizeQuoteItemForPortal } from '../services/vehicleDetails.service';
import { computeFleetFinancials, parseOsStatusFilter, DASHBOARD_OS_STATUSES, OS_STATUS_TODAS, isCancelledStatus, isReceivedStatus, isServiceOrderStatus, itemCategories, partItemWhere, computeVehicleMonthlySpend, spendMonths, parseMonthRange, type SpendPeriod, type FinPeriod } from './portalGestor.financials';
import { S3Service } from '../services/s3.service';
import { describeVehicleChanges, portalVehicleSchema, portalVehicleUpdateSchema } from './portalGestor.vehicle';
import { CANNOT_DELETE_WITH_HISTORY, VEHICLE_HISTORY_COUNT_SELECT, vehicleDeletionBlock } from '../services/vehicleDeletion.service';
import { ensureVehicleStorageFolderInBackground } from '../services/clientStorageFolder.service';
import { summarizeBoleto } from './portalGestor.boletos';
import { PARCELAMENTO_GARANTIA_SELECT, withWarranty } from '../services/warranty.service';
import { VEHICLE_STATUSES, VEHICLE_STATUS_HISTORY_ACTION, applyVehicleStatus, effectiveVehicleStatus, isVehicleInShop, isVehicleInactive, isVehicleStatus, QUOTE_VEHICLE_STATUS_SELECT, toVehicleStatusHistory, vehicleStatusHistoryFromEvents } from '../services/vehicleStatus.service';
import { onClienteDecidiuOrcamento } from '../manutencao/manutencao.service';
import { ParcelamentoError, boletoUrlPortal, listParcelamentosPortal } from '../services/parcelamento.service';
import {
  clientHistoryWhere, findScopedQuote, findScopedVehicle, getClientVehicleIds, getPortalScope,
  handlePortalError, onlyDigits, PortalScope, quoteWhere, vehicleWhere,
} from './portalGestor.scope';

// --------------------------------------------------------------------------
// Helpers
// --------------------------------------------------------------------------

/** Status de orçamento/OS existentes no sistema (mesma lista da oficina, QUOTE_STATUS_OPTIONS). */
const PORTAL_QUOTE_STATUSES = [
  'Aguardando Aprovação', 'Aprovado', 'Aguardando Pagamento', 'Parcialmente Pago',
  'Emitir Nota Fiscal', 'Cobertura', 'Pago', 'Cancelado',
];
const PAGE_SIZES = [10, 25, 50, 100];

// --------------------------------------------------------------------------

/** Orçamento passou da fase de aprovação (é uma OS em andamento ou concluída). */
const isServiceOrder = (q: { status: string }) => isServiceOrderStatus(q.status);

const quoteListSelect = {
  id: true, numeroOrcamento: true, status: true, createdAt: true, updatedAt: true,
  subtotal: true, total: true, condicaoPagamento: true, parcelas: true, valorParcela: true, valorEntrada: true,
  validade: true, garantia: true, dataPagamento: true, prazoExecucao: true, observacao: true, osExterna: true,
  // Status do Veículo: vem só do cadastro do veículo (ver portalVehicleStatus)
  veiculo: QUOTE_VEHICLE_STATUS_SELECT,
  veiculoId: true, veiculoPlaca: true, veiculoMarca: true, veiculoModelo: true, veiculoPrefixo: true, veiculoFrota: true, veiculoSubfrota: true,
  oficina: { select: { id: true, nome: true } },
} as const;

/**
 * Status do Veículo para o portal: o do cadastro do veículo (o mesmo de Meus Veículos), sem expor
 * quem alterou. Remove os campos auxiliares do orçamento.
 */
function portalVehicleStatus<T extends Record<string, any>>(q: T) {
  const { veiculo, statusVeiculoAtualizadoPor, ...rest } = q as any;
  const e = effectiveVehicleStatus(q as any);
  return { ...rest, statusVeiculo: e.statusVeiculo, statusVeiculoAtualizadoEm: e.statusVeiculoAtualizadoEm };
}

/** Só o Status do Veículo (o do cadastro do veículo) e a data, para listas do portal. */
function portalVehicleStatusFields(q: { veiculo?: { status: string | null; statusAtualizadoEm: Date | null; statusAtualizadoPor: string | null } | null }) {
  const e = effectiveVehicleStatus(q);
  return { statusVeiculo: e.statusVeiculo, statusVeiculoAtualizadoEm: e.statusVeiculoAtualizadoEm };
}

/** Inclusões usadas para montar o cockpit do veículo no modo portal (sem contas a pagar). */
const quoteSectionInclude = {
  items: true,
  financialReceivables: { include: { attachments: true } },
  linkedReceivables: { include: { receivable: { include: VEHICLE_RECEIVABLE_INCLUDE } } },
  oficina: { select: { id: true, nome: true } },
  // Status do Veículo: o do cadastro do veículo
  veiculo: QUOTE_VEHICLE_STATUS_SELECT,
} as const;

async function loadClientQuotes(scope: PortalScope, extra: any = {}) {
  const vehicleIds = await getClientVehicleIds(scope);
  return basePrisma.quote.findMany({
    where: quoteWhere(scope, vehicleIds, extra),
    include: quoteSectionInclude,
    orderBy: { createdAt: 'desc' },
  });
}

/**
 * Filtro por plataforma de gestão (Ticket Log, Maxifrota…): '' = todas,
 * 'sem' = orçamentos sem plataforma, id = só daquela plataforma.
 */
const SEM_PLATAFORMA = 'sem';
function platformFilter(value: unknown): Prisma.QuoteWhereInput {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) return {};
  if (v === SEM_PLATAFORMA) return { plataformaGestaoId: null };
  return { plataformaGestaoId: v };
}

/** Plataformas presentes nos orçamentos do cliente (opções do filtro). */
async function loadClientPlatforms(scope: PortalScope) {
  const vehicleIds = await getClientVehicleIds(scope);
  const rows = await basePrisma.quote.findMany({
    where: quoteWhere(scope, vehicleIds),
    select: { plataformaGestao: { select: { id: true, nomeFantasia: true, razaoSocial: true } } },
    distinct: ['plataformaGestaoId'],
  });
  const opcoes = rows
    .filter(r => r.plataformaGestao)
    .map(r => ({ id: r.plataformaGestao!.id, nome: r.plataformaGestao!.nomeFantasia || r.plataformaGestao!.razaoSocial }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const temSem = rows.some(r => !r.plataformaGestao);
  return [...opcoes, ...(temSem ? [{ id: SEM_PLATAFORMA, nome: 'Sem plataforma' }] : [])];
}

async function loadClientVehiclesFull(scope: PortalScope, extra: any = {}) {
  return basePrisma.vehicle.findMany({
    where: vehicleWhere(scope, extra),
    include: {
      events: { orderBy: { data: 'desc' } },
      trocasOleoMotor: { orderBy: { dataTroca: 'desc' }, include: { oficina: { select: { nome: true } } } },
      trocasOleoCambio: { orderBy: { dataTroca: 'desc' }, include: { oficina: { select: { nome: true } } } },
      motoristasVinculados: {
        where: { driver: { status: 'ATIVO' } },
        select: { driver: { select: { id: true, nome: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
    orderBy: [{ subfrota: 'asc' }, { placa: 'asc' }],
  });
}

function vehicleCard(v: any) {
  return {
    id: v.id, placa: v.placa, prefixo: v.prefixo, frota: v.frota, subfrota: v.subfrota,
    marca: v.marca, modelo: v.modelo, versao: v.versao, anoFabricacao: v.anoFabricacao, anoModelo: v.anoModelo,
    cor: v.cor, combustivel: v.combustivel, tipoVeiculo: v.tipoVeiculo, chassi: v.chassi, renavam: v.renavam,
    kmAtual: v.kmAtual, status: v.status, statusAtualizadoEm: v.statusAtualizadoEm ?? null, observacoes: v.observacoes,
    motoristas: (v.motoristasVinculados || []).map((m: any) => m.driver),
  };
}

/** Recebíveis da empresa: vinculados às suas OS (direto ou via link) ou lançados com origem no cliente. */
async function loadClientReceivables(scope: PortalScope, quoteIds: string[]) {
  const receivables = await basePrisma.financialReceivable.findMany({
    where: {
      companyId: scope.companyId,
      OR: [
        ...(quoteIds.length ? [{ quoteId: { in: quoteIds } }, { linkedQuotes: { some: { quoteId: { in: quoteIds } } } }] : []),
        { origem_tipo: 'CLIENTE', origem_id: scope.clientId },
      ],
    },
    include: { linkedQuotes: { where: { quoteId: { in: quoteIds } } } },
    orderBy: { vencimento: 'desc' },
  });

  return receivables.map(r => {
    // Recebível de faturamento conjunto: mostrar apenas a parcela vinculada às OS desta empresa
    const isDirect = (r.quoteId && quoteIds.includes(r.quoteId)) || (r.origem_tipo === 'CLIENTE' && r.origem_id === scope.clientId);
    const valor = isDirect ? r.valor : r.linkedQuotes.reduce((s, l) => s + l.valorVinculado, 0);
    return {
      id: r.id,
      numero: r.numeroRecebimento,
      descricao: r.descricao,
      valor,
      dataEmissao: r.dataEmissao,
      vencimento: r.vencimento,
      dataRecebimento: r.dataRecebimento,
      formaRecebimento: r.formaRecebimento,
      numeroEmpenho: r.numeroEmpenho,
      status: r.status,
      quoteIds: r.quoteId ? [r.quoteId] : r.linkedQuotes.map(l => l.quoteId).filter(Boolean),
      // Parte do título atribuída a cada OS da empresa (base do "Pago / Em aberto" por OS)
      alocacoes: (r.quoteId && quoteIds.includes(r.quoteId)
        ? [{ quoteId: r.quoteId, valor: r.valor }]
        : r.linkedQuotes.filter(l => l.quoteId).map(l => ({ quoteId: l.quoteId as string, valor: l.valorVinculado }))
      ).map(a => ({ ...a, status: r.status, vencimento: r.vencimento })),
    };
  });
}

/**
 * Indicadores financeiros da frota pela regra única (portalGestor.financials.ts).
 * Dashboard, Finanças / DRE e cockpit do veículo usam esta função.
 */
async function loadFleetFinancials(scope: PortalScope, opts: { period?: FinPeriod; vehicleId?: string; statusOs?: string; plataforma?: string } = {}) {
  const [quotes, vehicles] = await Promise.all([
    loadClientQuotes(scope, { ...(opts.vehicleId ? { veiculoId: opts.vehicleId } : {}), ...platformFilter(opts.plataforma) }),
    loadClientVehiclesFull(scope, opts.vehicleId ? { id: opts.vehicleId } : {}),
  ]);
  const receivables = await loadClientReceivables(scope, quotes.map(q => q.id));
  const result = computeFleetFinancials({
    quotes,
    allocations: receivables.flatMap(r => r.alocacoes),
    vehicles,
    period: opts.period,
    statusOs: opts.statusOs,
  });
  return { ...result, receivables, quotes, vehicles };
}

function isOverdue(r: { status: string; vencimento: Date }) {
  return !isReceivedStatus(r.status) && !isCancelledStatus(r.status) && new Date(r.vencimento) < new Date();
}

// --------------------------------------------------------------------------
// Controller
// --------------------------------------------------------------------------

const empresaUpdateSchema = z.object({
  telefone: z.string().max(30).nullish(),
  whatsapp: z.string().max(30).nullish(),
  email: z.string().email().max(200).nullish().or(z.literal('')),
  logradouro: z.string().max(200).nullish(),
  numero: z.string().max(20).nullish(),
  complemento: z.string().max(100).nullish(),
  bairro: z.string().max(100).nullish(),
  cidade: z.string().max(100).nullish(),
  estado: z.string().max(2).nullish(),
  cep: z.string().max(10).nullish(),
});

const driverSchema = z.object({
  nome: z.string().trim().min(3).max(150),
  cpf: z.string().transform(onlyDigits).refine(v => v.length === 11, 'CPF deve ter 11 dígitos'),
  cnh: z.string().max(20).nullish(),
  categoriaCnh: z.string().max(5).nullish(),
  validadeCnh: z.string().nullish().transform(v => (v ? new Date(v) : null)),
  telefone: z.string().max(30).nullish(),
  email: z.string().email().max(200).nullish().or(z.literal('')),
  // Caminhões autorizados (N:N). vehicleId é o formato antigo (um único caminhão).
  vehicleIds: z.array(z.string().max(64)).max(200).optional(),
  vehicleId: z.string().nullish(),
  status: z.enum(['ATIVO', 'INATIVO']).optional(),
  observacoes: z.string().max(1000).nullish(),
});

/**
 * Caminhões do motorista a partir do corpo da requisição.
 * - vehicleIds informado: substitui todos os vínculos (lista vazia remove todos).
 * - só vehicleId (formato antigo): acrescenta esse caminhão, sem remover os demais.
 * - nenhum dos dois: vínculos não mudam (null).
 * Todos os caminhões precisam pertencer ao cliente do gestor.
 */
async function resolverVinculos(scope: PortalScope, data: { vehicleIds?: string[]; vehicleId?: string | null }) {
  const substituir = data.vehicleIds !== undefined;
  const ids = substituir ? [...new Set(data.vehicleIds)] : data.vehicleId ? [data.vehicleId] : [];
  if (!substituir && ids.length === 0) return null;
  if (ids.length > 0) {
    const validos = await basePrisma.vehicle.count({ where: vehicleWhere(scope, { id: { in: ids } }) });
    if (validos !== ids.length) {
      const err: any = new Error('Veículo inválido para esta empresa.');
      err.status = 400;
      throw err;
    }
  }
  return { ids, substituir };
}

async function aplicarVinculos(tx: Prisma.TransactionClient, scope: PortalScope, driverId: string, vinc: { ids: string[]; substituir: boolean }) {
  if (vinc.substituir) await tx.fleetDriverVehicle.deleteMany({ where: { driverId, vehicleId: { notIn: vinc.ids } } });
  if (vinc.ids.length > 0) {
    await tx.fleetDriverVehicle.createMany({
      data: vinc.ids.map(vehicleId => ({ driverId, vehicleId, createdById: scope.userId })),
      skipDuplicates: true,
    });
  }
  // Campo legado (telas antigas): primeiro caminhão vinculado
  const primeiro = await tx.fleetDriverVehicle.findFirst({ where: { driverId }, orderBy: { createdAt: 'asc' }, select: { vehicleId: true } });
  await tx.fleetDriver.update({ where: { id: driverId }, data: { vehicleId: primeiro?.vehicleId || null } });
}

const driverInclude = {
  vehicle: { select: { id: true, placa: true, marca: true, modelo: true } },
  veiculosVinculados: {
    select: { createdAt: true, vehicle: { select: { id: true, placa: true, marca: true, modelo: true, frota: true, status: true } } },
    orderBy: { createdAt: 'asc' as const },
  },
  // Situação do acesso ao App Motorista (nunca o hash da senha)
  credencial: { select: { ativo: true, mustChangePassword: true, ultimoAcessoEm: true } },
} satisfies Prisma.FleetDriverInclude;

/** Motorista para o portal: sem ids internos e com a lista de caminhões vinculados. */
function driverView(d: Prisma.FleetDriverGetPayload<{ include: typeof driverInclude }>) {
  const { companyId, clientId, veiculosVinculados, ...rest } = d;
  // vinculadoEm: data do vínculo motorista × veículo (Gestão de Veículos, aba Motorista)
  const veiculos = veiculosVinculados.map(v => ({ ...v.vehicle, vinculadoEm: v.createdAt }));
  return { ...rest, veiculos, vehicleIds: veiculos.map(v => v.id) };
}

export const PortalGestorController = {
  // ---------------- Dashboard ----------------
  async dashboard(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const [vehicles, quotes, drivers] = await Promise.all([
        loadClientVehiclesFull(scope),
        loadClientQuotes(scope),
        basePrisma.fleetDriver.findMany({ where: { clientId: scope.clientId, companyId: scope.companyId, status: 'ATIVO' } }),
      ]);

      const now = new Date();
      const in30 = new Date(now.getTime() + 30 * 86400000);
      // Indicadores financeiros ficam na seção Financeiro do Dashboard (GET /financeiro)

      const pendentes = quotes.filter(q => isPendingQuoteStatus(q.status));
      const osAbertas = quotes.filter(q => isServiceOrder(q) && q.status !== 'Pago');

      const proximasTrocas: any[] = [];
      vehicles.forEach(v => {
        const m = v.trocasOleoMotor[0];
        const c = v.trocasOleoCambio[0];
        if (m && m.proximaTrocaData <= in30) proximasTrocas.push({ veiculoId: v.id, placa: v.placa, tipo: 'Óleo do motor', data: m.proximaTrocaData, km: m.proximaTrocaKm, kmAtual: v.kmAtual });
        if (c && c.proximaTrocaData <= in30) proximasTrocas.push({ veiculoId: v.id, placa: v.placa, tipo: 'Óleo do câmbio', data: c.proximaTrocaData, km: c.proximaTrocaKm, kmAtual: v.kmAtual });
      });

      return res.json({
        veiculos: {
          total: vehicles.length,
          ativos: vehicles.filter(v => !isVehicleInactive(v.status)).length,
          emManutencao: vehicles.filter(v => isVehicleInShop(v.status)).length,
          inativos: vehicles.filter(v => isVehicleInactive(v.status)).length,
        },
        orcamentosPendentes: { quantidade: pendentes.length, valor: pendentes.reduce((s, q) => s + q.total, 0) },
        ordensEmAndamento: osAbertas.length,
        motoristas: {
          total: drivers.length,
          cnhVencendo: drivers.filter(d => d.validadeCnh && d.validadeCnh <= in30).map(d => ({ id: d.id, nome: d.nome, validadeCnh: d.validadeCnh })),
        },
        proximasTrocas: proximasTrocas.sort((a, b) => a.data.getTime() - b.data.getTime()),
        ultimosOrcamentos: pendentes.slice(0, 5).map(q => ({ id: q.id, numeroOrcamento: q.numeroOrcamento, total: q.total, status: q.status, veiculoPlaca: q.veiculoPlaca, createdAt: q.createdAt })),
      });
    } catch (error) {
      return handlePortalError(res, error, 'dashboard');
    }
  },

  /**
   * Gastos mensais por veículo (gráfico do Dashboard).
   * Query: periodo=6m|12m|ano (padrão 12m) ou periodo=mes&de=AAAA-MM&ate=AAAA-MM, veiculoId (opcional).
   */
  async vehicleSpend(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const periodoParam = String(req.query.periodo || '12m');
      let periodo: SpendPeriod;
      if (periodoParam === 'mes') {
        // Intervalo de meses escolhido pelo cliente (um mês só: de = até)
        const range = parseMonthRange(req.query.de ? String(req.query.de) : undefined, req.query.ate ? String(req.query.ate) : undefined);
        if ('error' in range) return res.status(400).json({ error: range.error });
        periodo = range;
      } else if (['6m', '12m', 'ano'].includes(periodoParam)) {
        periodo = periodoParam as SpendPeriod;
      } else {
        return res.status(400).json({ error: 'Período inválido. Use 6m, 12m, ano ou mes (com de e ate).' });
      }
      const veiculoId = req.query.veiculoId ? String(req.query.veiculoId) : undefined;
      const statusOs = parseOsStatusFilter(req.query.statusOs);
      const plataformaWhere = platformFilter(req.query.plataforma);
      if (veiculoId && !(await findScopedVehicle(scope, veiculoId))) {
        return res.status(404).json({ error: 'Veículo não encontrado' });
      }
      const months = spendMonths(periodo);
      const vehicleIds = await getClientVehicleIds(scope);
      const [quotes, vehicles] = await Promise.all([
        basePrisma.quote.findMany({
          where: quoteWhere(scope, vehicleIds, {
            createdAt: { gte: months[0].inicio, lt: months[months.length - 1].fim },
            status: { notIn: [...PENDING_QUOTE_STATUSES, 'Cancelado'] },
            ...(veiculoId ? { veiculoId } : {}),
            ...plataformaWhere,
          }),
          select: { id: true, status: true, total: true, createdAt: true, veiculoId: true, veiculoPlaca: true, items: { select: { tipo: true, valorTotal: true } } },
        }),
        basePrisma.vehicle.findMany({
          where: vehicleWhere(scope, veiculoId ? { id: veiculoId } : {}),
          select: { id: true, placa: true, marca: true, modelo: true },
        }),
      ]);
      return res.json({ periodo: periodoParam, statusOs, ...computeVehicleMonthlySpend({ quotes, vehicles, period: periodo, statusOs }) });
    } catch (error) {
      return handlePortalError(res, error, 'vehicleSpend');
    }
  },

  // ---------------- Cadastro da Empresa ----------------
  async getEmpresa(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const client = await basePrisma.client.findFirst({ where: { id: scope.clientId, companyId: scope.companyId } });
      if (!client) return res.status(404).json({ error: 'Empresa não encontrada' });
      const oficina = await basePrisma.company.findUnique({
        where: { id: scope.companyId },
        select: { razaoSocial: true, nomeFantasia: true, cnpj: true, telefone: true, whatsapp: true, email: true, endereco: true, logo: true },
      });
      const { companyId, ...empresa } = client;
      return res.json({ empresa, oficina });
    } catch (error) {
      return handlePortalError(res, error, 'getEmpresa');
    }
  },

  /** Atualiza apenas dados de contato/endereço. Razão social e CNPJ são mantidos pela oficina. */
  async updateEmpresa(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const data = empresaUpdateSchema.parse(req.body);
      const result = await basePrisma.client.updateMany({
        where: { id: scope.clientId, companyId: scope.companyId },
        data: { ...data, email: data.email || null },
      });
      if (result.count !== 1) return res.status(404).json({ error: 'Empresa não encontrada' });
      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_UPDATE_EMPRESA', `Contato atualizado pelo gestor do cliente ${scope.clientId}`, 'SUCCESS');
      return PortalGestorController.getEmpresa(req, res);
    } catch (error) {
      return handlePortalError(res, error, 'updateEmpresa');
    }
  },

  // ---------------- Veículos ----------------
  async listVehicles(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const { status, search } = req.query as any;
      const extra: any = {};
      if (status && status !== 'all') extra.status = status;
      if (search) {
        extra.OR = [
          { placa: { contains: String(search).toUpperCase().replace(/[\s-]/g, ''), mode: 'insensitive' } },
          { modelo: { contains: String(search), mode: 'insensitive' } },
          { prefixo: { contains: String(search), mode: 'insensitive' } },
        ];
      }
      const vehicles = await loadClientVehiclesFull(scope, extra);
      return res.json(vehicles.map(v => {
        const datas = [v.events[0]?.data, v.trocasOleoMotor[0]?.dataTroca, v.trocasOleoCambio[0]?.dataTroca].filter(Boolean) as Date[];
        return {
          ...vehicleCard(v),
          dataUltimoServico: datas.length ? new Date(Math.max(...datas.map(d => d.getTime()))) : null,
        };
      }));
    } catch (error) {
      return handlePortalError(res, error, 'listVehicles');
    }
  },

  /** Cliente altera o Status do Veículo de um veículo da sua empresa (registrado nos eventos do veículo). */
  async updateVehicleStatus(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const status = req.body?.status;
      if (!isVehicleStatus(status)) {
        return res.status(400).json({ error: `Status do veículo inválido. Use: ${VEHICLE_STATUSES.join(', ')}.` });
      }
      const vehicle = await findScopedVehicle(scope, req.params.id as string);
      if (!vehicle) return res.status(404).json({ error: 'Veículo não encontrado' });
      const user = await basePrisma.user.findUnique({ where: { id: scope.userId }, select: { name: true } });
      await basePrisma.$transaction(tx => applyVehicleStatus(tx, vehicle.id, status, `Portal do Cliente — ${user?.name || 'cliente'}`, user?.name ? `${user.name} (cliente)` : 'Cliente'));
      return res.json({ id: vehicle.id, status });
    } catch (error) {
      return handlePortalError(res, error, 'updateVehicleStatus');
    }
  },

  /**
   * Gestão de Veículos: cliente cadastra um veículo da própria empresa. Mesma validação da Gestão de
   * Frota (createVehicleSchema): placa única no sistema, prefixo obrigatório, evento de KM inicial.
   * O cliente e a oficina vêm sempre do escopo; o status começa no padrão e só muda pelo serviço oficial.
   */
  async createVehicle(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const data = portalVehicleSchema.parse(req.body);
      if (await basePrisma.vehicle.findUnique({ where: { placa: data.placa }, select: { id: true } })) {
        AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_CREATE_VEHICLE', `Placa duplicada: ${data.placa}`, 'DUPLICATE_ATTEMPT');
        return res.status(409).json({ error: 'Já existe um veículo cadastrado com esta placa.', code: 'DUPLICATE_RECORD' });
      }
      const vehicle = await basePrisma.$transaction(async tx => {
        const v = await tx.vehicle.create({ data: { ...data, clienteId: scope.clientId, companyId: scope.companyId } });
        await tx.vehicleEvent.create({
          data: { veiculoId: v.id, tipo: 'KM', data: new Date(), km: v.kmAtual, descricao: `Cadastro inicial do veículo com KM atual de ${v.kmAtual} (Portal do Cliente)` },
        });
        return v;
      });
      ensureVehicleStorageFolderInBackground(vehicle.id);
      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_CREATE_VEHICLE', `Veículo ${vehicle.placa} (${vehicle.id}) cadastrado`, 'SUCCESS');
      return res.status(201).json(vehicleCard(vehicle));
    } catch (error) {
      return handlePortalError(res, error, 'createVehicle');
    }
  },

  /** Gestão de Veículos: cliente edita o cadastro de um veículo da sua empresa (status pelo endpoint próprio). */
  async updateVehicle(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const data = portalVehicleUpdateSchema.parse(req.body);
      const atual = await findScopedVehicle(scope, req.params.id as string);
      if (!atual) return res.status(404).json({ error: 'Veículo não encontrado' });
      if (data.placa && data.placa !== atual.placa
        && await basePrisma.vehicle.findUnique({ where: { placa: data.placa }, select: { id: true } })) {
        AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_UPDATE_VEHICLE', `Placa duplicada: ${data.placa}`, 'DUPLICATE_ATTEMPT');
        return res.status(409).json({ error: 'Já existe um veículo cadastrado com esta placa.', code: 'DUPLICATE_RECORD' });
      }
      const alteracoes = describeVehicleChanges(atual, data);
      const user = await basePrisma.user.findUnique({ where: { id: scope.userId }, select: { name: true } });
      const vehicle = await basePrisma.$transaction(async tx => {
        const v = await tx.vehicle.update({ where: { id: atual.id }, data });
        const agora = new Date();
        if (data.kmAtual !== undefined && data.kmAtual !== atual.kmAtual) {
          await tx.vehicleEvent.create({
            data: { veiculoId: v.id, tipo: 'KM', data: agora, km: data.kmAtual, descricao: `Atualização de quilometragem: de ${atual.kmAtual} para ${data.kmAtual} KM (Portal do Cliente)` },
          });
        }
        // Alteração cadastral no histórico do veículo (sem o padrão de aspas do histórico de status)
        if (alteracoes.length) {
          await tx.vehicleEvent.create({
            data: { veiculoId: v.id, tipo: 'ALTERACAO', data: agora, descricao: `Alteração cadastral (Portal do Cliente — ${user?.name || 'cliente'}): ${alteracoes.join('; ')}` },
          });
        }
        return v;
      });
      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_UPDATE_VEHICLE', `Veículo ${vehicle.placa} (${vehicle.id}) atualizado`, 'SUCCESS');
      return res.json(vehicleCard(vehicle));
    } catch (error) {
      return handlePortalError(res, error, 'updateVehicle');
    }
  },

  /**
   * Gestão de Veículos: cliente exclui um veículo da sua empresa. Mesma regra da Gestão de Frota
   * (vehicleDeletionBlock): só sem histórico de orçamentos, OS, manutenções, checklists etc.
   */
  async deleteVehicle(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const vehicle = await basePrisma.vehicle.findFirst({
        where: vehicleWhere(scope, { id: req.params.id as string }),
        select: { id: true, placa: true, _count: { select: VEHICLE_HISTORY_COUNT_SELECT } },
      });
      if (!vehicle) return res.status(404).json({ error: 'Veículo não encontrado' });
      const bloqueio = vehicleDeletionBlock(vehicle._count);
      if (bloqueio) {
        AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_DELETE_VEHICLE', `Veículo ${vehicle.placa} (${vehicle.id}) com histórico: exclusão bloqueada`, 'ERROR');
        return res.status(400).json({ error: bloqueio, code: CANNOT_DELETE_WITH_HISTORY });
      }
      await basePrisma.vehicle.delete({ where: { id: vehicle.id } });
      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_DELETE_VEHICLE', `Veículo ${vehicle.placa} (${vehicle.id}) excluído`, 'SUCCESS');
      return res.status(204).send();
    } catch (error) {
      return handlePortalError(res, error, 'deleteVehicle');
    }
  },

  /** Cockpit do veículo — mesma montagem da Gestão de Frotas, em modo portal. */
  async getVehicle(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const [vehicle] = await loadClientVehiclesFull(scope, { id: req.params.id as string });
      if (!vehicle) return res.status(404).json({ error: 'Veículo não encontrado' });

      const quotes = await loadClientQuotes(scope, { veiculoId: vehicle.id });
      const sections = buildVehicleSections(vehicle, quotes, 'portal');
      const { resumo } = await loadFleetFinancials(scope, { vehicleId: vehicle.id });
      return res.json({ infoCadastral: vehicleCard(vehicle), ...sections, resumoFinanceiro: resumo });
    } catch (error) {
      return handlePortalError(res, error, 'getVehicle');
    }
  },

  // ---------------- Orçamentos ----------------
  async listQuotes(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const vehicleIds = await getClientVehicleIds(scope);
      const { status, veiculoId } = req.query as any;
      const extra: any = {};
      if (veiculoId) extra.veiculoId = veiculoId;
      if (status === 'pendentes') extra.status = { in: ['Orçamento', 'Em Andamento', 'Aguardando Aprovação'] };
      else if (status && status !== 'all') extra.status = status;

      const quotes = await basePrisma.quote.findMany({
        where: quoteWhere(scope, vehicleIds, extra),
        select: { ...quoteListSelect, items: { select: { descricao: true, tipo: true } }, parcelamentos: PARCELAMENTO_GARANTIA_SELECT },
        orderBy: { createdAt: 'desc' },
      });
      return res.json(quotes.map(q => { const w = withWarranty(q); return { ...portalVehicleStatus(w), aguardandoAprovacao: isPendingQuoteStatus(q.status), garantiaInfo: w.garantiaInfo }; }));
    } catch (error) {
      return handlePortalError(res, error, 'listQuotes');
    }
  },

  /** Detalhe do orçamento (itens sem custo interno) + dados da oficina para impressão. */
  async getQuote(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const quote = await findScopedQuote(scope, req.params.id as string, {
        items: true,
        client: true,
        oficina: { select: { id: true, nome: true, cnpj: true, telefone: true, endereco: true } },
        company: { select: { razaoSocial: true, nomeFantasia: true, cnpj: true, cnpjSemMascara: true, telefone: true, whatsapp: true, email: true, endereco: true, logo: true, inscricaoEstadual: true } },
        // Somente os registros feitos pelo próprio cliente (filtro no banco)
        history: { where: clientHistoryWhere(scope), orderBy: { createdAt: 'desc' }, select: { id: true, action: true, description: true, details: true, userName: true, createdAt: true } },
        veiculo: QUOTE_VEHICLE_STATUS_SELECT,
        parcelamentos: PARCELAMENTO_GARANTIA_SELECT,
      });
      if (!quote) return res.status(404).json({ error: 'Orçamento não encontrado' });

      const { client, company, history, mecanicoId, parcelamentos, isCloned, clonedFromId, plataformaGestaoId, ...comStatus } = quote as any;
      const rest = portalVehicleStatus(comStatus);
      const { companyId, ...clientData } = client || {};
      // OS antiga sem marca/modelo gravados: completa pelo cadastro do veículo da própria empresa
      if ((!rest.veiculoMarca || !rest.veiculoModelo) && rest.veiculoId) {
        const v = await findScopedVehicle(scope, rest.veiculoId);
        if (v) {
          rest.veiculoMarca = rest.veiculoMarca || v.marca;
          rest.veiculoModelo = rest.veiculoModelo || v.modelo;
        }
      }
      return res.json({
        ...rest,
        items: (quote as any).items.map(sanitizeQuoteItemForPortal),
        client: clientData,
        company,
        history,
        aguardandoAprovacao: isPendingQuoteStatus(quote.status),
        // Mesmo cálculo do sistema da oficina (services/warranty.service.ts)
        garantiaInfo: withWarranty(quote).garantiaInfo,
        // Movimentações do Status do Veículo (data e status; sem o nome do usuário da oficina):
        // com veículo, as do cadastro do veículo (oficina, orçamentos e portal); sem, as do orçamento
        statusVeiculoHistorico: quote.veiculoId
          ? vehicleStatusHistoryFromEvents(await basePrisma.vehicleEvent.findMany({
              where: { veiculoId: quote.veiculoId, tipo: 'ALTERACAO', descricao: { startsWith: 'Alteração de status do veículo' } },
              orderBy: { data: 'desc' },
              select: { data: true, descricao: true },
            }))
          : toVehicleStatusHistory(
              await basePrisma.quoteHistory.findMany({
                where: { quoteId: quote.id, action: VEHICLE_STATUS_HISTORY_ACTION },
                orderBy: { createdAt: 'desc' },
                select: { createdAt: true, details: true },
              }),
              { incluirUsuario: false }
            ),
      });
    } catch (error) {
      return handlePortalError(res, error, 'getQuote');
    }
  },

  /** Aprovação pelo cliente: mesma regra de status e de geração de recebíveis da oficina. */
  async approveQuote(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const quote = await findScopedQuote(scope, req.params.id as string, { client: true, company: true });
      if (!quote) return res.status(404).json({ error: 'Orçamento não encontrado' });
      if (!isPendingQuoteStatus(quote.status)) {
        return res.status(409).json({ error: `Este orçamento não está aguardando aprovação (status atual: ${quote.status}).` });
      }

      const q: any = quote;
      const company = q.company;
      const isCurio = !!company && [company.razaoSocial, company.nomeFantasia]
        .some((n: string | null) => (n || '').toLowerCase().includes('curio') || (n || '').toLowerCase().includes('curió'));
      const user = await basePrisma.user.findUnique({ where: { id: scope.userId }, select: { name: true } });
      const userName = `Portal do Gestor - ${user?.name || 'Cliente'}`;

      const updated = await basePrisma.$transaction(async tx => {
        const existingReceivablesCount = await tx.financialReceivable.count({ where: { quoteId: quote.id } });
        const receivables = buildApprovalReceivables({
          status: 'Aprovado',
          condicaoPagamento: quote.condicaoPagamento,
          valorEntrada: quote.valorEntrada,
          parcelas: quote.parcelas,
          total: quote.total,
          clientNome: q.client?.nome || '',
          companyId: quote.companyId,
          existingReceivablesCount,
        });
        const newStatus = resolveQuoteStatus({ status: 'Aprovado', condicaoPagamento: quote.condicaoPagamento, valorEntrada: quote.valorEntrada, isCurio });

        // Atualização condicional: evita dupla aprovação concorrente
        const res1 = await tx.quote.updateMany({
          where: { id: quote.id, companyId: scope.companyId, status: quote.status },
          data: { status: newStatus },
        });
        if (res1.count !== 1) {
          const err: any = new Error('O orçamento foi alterado por outro usuário. Atualize a página.');
          err.status = 409;
          throw err;
        }
        if (receivables.length) {
          await tx.financialReceivable.createMany({ data: receivables.map(r => ({ ...r, quoteId: quote.id })) });
        }
        await tx.quoteHistory.create({
          data: QuoteHistoryHelper.createEvent(
            { quoteId: quote.id, companyId: quote.companyId, userId: scope.userId, userName },
            'STATUS_ALTERADO', 'APROVADO PELO CLIENTE (PORTAL DO GESTOR)', { de: quote.status, para: newStatus },
          ),
        });
        const saved = await tx.quote.findUnique({ where: { id: quote.id }, select: quoteListSelect });
        return saved ? portalVehicleStatus(saved) : saved;
      });

      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_APPROVE_QUOTE', `Orçamento #${quote.numeroOrcamento} aprovado pelo cliente ${scope.clientId}`, 'SUCCESS');
      // Fluxo de Manutenção: atualiza a solicitação vinculada e avisa a oficina
      await onClienteDecidiuOrcamento(quote.id, 'APROVADA', { userId: scope.userId, nome: `${user?.name || 'Cliente'} (cliente)`, perfil: 'CLIENTE' })
        .catch(err => console.error('[Manutencao] Falha ao registrar aprovação na solicitação:', err));
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'approveQuote');
    }
  },

  /** Recusa pelo cliente: status "Cancelado" + histórico com o motivo. */
  async rejectQuote(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const motivo = z.string().trim().min(3, 'Informe o motivo da recusa').max(1000).parse(req.body?.motivo);
      const quote = await findScopedQuote(scope, req.params.id as string);
      if (!quote) return res.status(404).json({ error: 'Orçamento não encontrado' });
      if (!isPendingQuoteStatus(quote.status)) {
        return res.status(409).json({ error: `Este orçamento não está aguardando aprovação (status atual: ${quote.status}).` });
      }
      const user = await basePrisma.user.findUnique({ where: { id: scope.userId }, select: { name: true } });
      const userName = `Portal do Gestor - ${user?.name || 'Cliente'}`;

      const updated = await basePrisma.$transaction(async tx => {
        const r = await tx.quote.updateMany({
          where: { id: quote.id, companyId: scope.companyId, status: quote.status },
          data: { status: 'Cancelado' },
        });
        if (r.count !== 1) {
          const err: any = new Error('O orçamento foi alterado por outro usuário. Atualize a página.');
          err.status = 409;
          throw err;
        }
        await tx.quoteHistory.create({
          data: QuoteHistoryHelper.createEvent(
            { quoteId: quote.id, companyId: quote.companyId, userId: scope.userId, userName },
            'STATUS_ALTERADO', 'RECUSADO PELO CLIENTE (PORTAL DO GESTOR)', { de: quote.status, para: 'Cancelado', motivo },
          ),
        });
        const saved = await tx.quote.findUnique({ where: { id: quote.id }, select: quoteListSelect });
        return saved ? portalVehicleStatus(saved) : saved;
      });

      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_REJECT_QUOTE', `Orçamento #${quote.numeroOrcamento} recusado pelo cliente ${scope.clientId}`, 'SUCCESS');
      // Fluxo de Manutenção: atualiza a solicitação vinculada e avisa a oficina
      await onClienteDecidiuOrcamento(quote.id, 'RECUSADA_CLIENTE', { userId: scope.userId, nome: `${user?.name || 'Cliente'} (cliente)`, perfil: 'CLIENTE' }, motivo)
        .catch(err => console.error('[Manutencao] Falha ao registrar recusa na solicitação:', err));
      return res.json(updated);
    } catch (error) {
      return handlePortalError(res, error, 'rejectQuote');
    }
  },

  // ---------------- Ordens de Serviço (consulta unificada com os orçamentos) ----------------
  /**
   * Lista os orçamentos/OS da empresa (a OS é o próprio orçamento aprovado), com
   * filtros por Serviços (itens reais do orçamento), Status (status existentes)
   * e veículo, e paginação no banco.
   *
   * Query: servico=todos|pecas|mao-de-obra, status=<status>|all, veiculoId,
   *        page (1..), pageSize (10|25|50|100)
   */
  async listServiceOrders(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const q = req.query as Record<string, string | undefined>;

      const servico = (q.servico || 'todos').toLowerCase();
      if (!['todos', 'pecas', 'mao-de-obra'].includes(servico)) {
        return res.status(400).json({ error: 'Filtro de serviços inválido. Use todos, pecas ou mao-de-obra.' });
      }
      const status = q.status && q.status !== 'all' ? q.status : null;
      if (status && !PORTAL_QUOTE_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Status inválido.' });
      }
      const pageSize = PAGE_SIZES.includes(Number(q.pageSize)) ? Number(q.pageSize) : 10;
      const requestedPage = Math.max(1, Math.floor(Number(q.page)) || 1);

      const filters: Prisma.QuoteWhereInput[] = [];
      if (q.veiculoId) filters.push({ veiculoId: q.veiculoId });
      // "Aguardando Aprovação" inclui os status legados equivalentes (mesma regra da oficina)
      if (status) filters.push({ status: status === 'Aguardando Aprovação' ? { in: PENDING_QUOTE_STATUSES } : status });
      if (servico === 'pecas') filters.push({ items: { some: partItemWhere() } });
      if (servico === 'mao-de-obra') filters.push({ items: { some: { NOT: partItemWhere() } } });
      if (q.plataforma) filters.push(platformFilter(q.plataforma));
      // Ano pela data de abertura (mesma base do Dashboard)
      const ano = Number(q.ano);
      if (Number.isInteger(ano) && ano >= 2000 && ano <= 2100) {
        filters.push({ createdAt: { gte: new Date(ano, 0, 1), lt: new Date(ano + 1, 0, 1) } });
      }

      const vehicleIds = await getClientVehicleIds(scope);
      const where = quoteWhere(scope, vehicleIds, { AND: filters });
      const [total, soma, plataformas] = await Promise.all([
        basePrisma.quote.count({ where }),
        basePrisma.quote.aggregate({ where, _sum: { total: true } }),
        loadClientPlatforms(scope),
      ]);
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(requestedPage, totalPages);

      const quotes = await basePrisma.quote.findMany({
        where,
        select: {
          ...quoteListSelect,
          plataformaGestao: { select: { nomeFantasia: true, razaoSocial: true } },
          items: { select: { tipo: true } },
          parcelamentos: PARCELAMENTO_GARANTIA_SELECT,
        },
        orderBy: [{ updatedAt: 'desc' }, { numeroOrcamento: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });

      // "Última atualização" = data da última alteração (sem expor logs internos da oficina)
      return res.json({
        items: quotes.map(({ items, plataformaGestao, parcelamentos, ...rest }) => ({
          ...portalVehicleStatus(rest),
          plataforma: plataformaGestao ? (plataformaGestao.nomeFantasia || plataformaGestao.razaoSocial) : null,
          servicos: itemCategories(items),
          aguardandoAprovacao: isPendingQuoteStatus(rest.status),
          garantiaInfo: withWarranty({ ...rest, parcelamentos }).garantiaInfo,
        })),
        total,
        // Soma do valor de todas as OS do filtro (todas as páginas)
        valorTotal: Math.round((soma._sum.total || 0) * 100) / 100,
        page,
        pageSize,
        totalPages,
        statusOptions: PORTAL_QUOTE_STATUSES,
        plataformas,
      });
    } catch (error) {
      return handlePortalError(res, error, 'listServiceOrders');
    }
  },

  // ---------------- Manutenção ----------------
  async listMaintenance(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const vehicles = await loadClientVehiclesFull(scope, req.query.veiculoId ? { id: String(req.query.veiculoId) } : {});
      const quotes = await loadClientQuotes(scope);
      const historico: any[] = [];
      vehicles.forEach(v => {
        buildVehicleSections(v, [], 'portal').manutencoes
          .forEach(m => historico.push({ ...m, veiculoId: v.id, placa: v.placa, modelo: `${v.marca} ${v.modelo}` }));
      });
      // Andamento: OS ainda não concluídas (pagas) dos veículos da empresa
      const andamento = quotes.filter(q => isServiceOrder(q) && q.status !== 'Pago')
        .filter(q => !req.query.veiculoId || q.veiculoId === req.query.veiculoId)
        .map(q => ({ id: q.id, numeroOrcamento: q.numeroOrcamento, status: q.status, veiculoPlaca: q.veiculoPlaca, prazoExecucao: q.prazoExecucao, updatedAt: q.updatedAt, oficina: q.oficina?.nome, ...portalVehicleStatusFields(q) }));
      historico.sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime());
      return res.json({ andamento, historico });
    } catch (error) {
      return handlePortalError(res, error, 'listMaintenance');
    }
  },

  // ---------------- Financeiro: boletos ----------------
  /** GET /portal-gestor/boletos — boletos anexados pela oficina às OS da empresa. */
  async listBoletos(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const vehicleIds = await getClientVehicleIds(scope);
      const quotes = await basePrisma.quote.findMany({
        where: quoteWhere(scope, vehicleIds),
        select: { id: true, numeroOrcamento: true, veiculoPlaca: true, status: true },
      });
      const byId = new Map(quotes.map(q => [q.id, q]));
      const parcelaSelect = {
        valor: true, vencimento: true, status: true, dataRecebimento: true,
        linkedQuotes: { select: { quoteId: true } },
      } as const;
      const anexos = quotes.length ? await basePrisma.anexoNF.findMany({
        where: { quoteId: { in: quotes.map(q => q.id) }, tipo: 'BOLETO' },
        select: {
          id: true, nomeOriginal: true, valor: true, comentario: true, createdAt: true, quoteId: true, vencimento: true,
          // Boletos novos: parcelas (boletoAnexoId); anteriores: uma conta (receivableId)
          parcelasReceber: { select: parcelaSelect },
          receivable: { select: parcelaSelect },
        },
        orderBy: { createdAt: 'desc' },
      }) : [];

      const boletos = anexos.map(a => {
        const q = byId.get(a.quoteId);
        const rows = a.parcelasReceber.length ? a.parcelasReceber : a.receivable ? [a.receivable] : [];
        // OS cobradas pelo boleto (um boleto pode juntar várias OS do cliente)
        const osIds = [...new Set([a.quoteId, ...rows.flatMap(r => r.linkedQuotes.map(l => l.quoteId))])]
          .filter((id): id is string => !!id && byId.has(id));
        const osNumeros = osIds.map(id => byId.get(id)!.numeroOrcamento).filter((n): n is number => n != null).sort((x, y) => x - y);
        return {
          id: a.id,
          nome: a.nomeOriginal,
          observacao: a.comentario,
          data: a.createdAt,
          ...summarizeBoleto(a, rows),
          os: q?.numeroOrcamento ?? null,
          osNumeros,
          statusOs: q?.status ?? null,
          placa: q?.veiculoPlaca || null,
          downloadPath: `/portal-gestor/documentos/os/${a.id}/download`,
        };
      });
      // Em aberto/vencidos primeiro, pelo próximo vencimento
      const ordem = { VENCIDO: 0, EM_ABERTO: 1, PAGO: 2, CANCELADO: 3 } as const;
      boletos.sort((x, y) => ordem[x.situacao] - ordem[y.situacao]
        || (x.vencimento ? new Date(x.vencimento).getTime() : Infinity) - (y.vencimento ? new Date(y.vencimento).getTime() : Infinity));

      const soma = (f: (b: typeof boletos[number]) => number) => Math.round(boletos.reduce((acc, b) => acc + f(b), 0) * 100) / 100;
      const ativos = boletos.filter(b => b.situacao !== 'CANCELADO');
      return res.json({
        boletos,
        quantidade: ativos.length,
        valorTotal: soma(b => (b.situacao === 'CANCELADO' ? 0 : Number(b.valor) || 0)),
        valorEmAberto: soma(b => b.valorEmAberto),
        valorVencido: soma(b => b.valorVencido),
      });
    } catch (error) {
      return handlePortalError(res, error, 'listBoletos');
    }
  },

  // ---------------- Parcelamentos (somente leitura) ----------------
  /** Parcelamentos do próprio cliente (oficina + cliente do escopo), com orçamentos e parcelas. */
  async listParcelamentos(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      return res.json(await listParcelamentosPortal(scope));
    } catch (error) {
      return handlePortalError(res, error, 'listParcelamentos');
    }
  },

  /** Boleto de uma parcela: só de parcelamento do próprio cliente (404 fora do escopo). */
  async downloadParcelamentoBoleto(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const r = await boletoUrlPortal(scope, String(req.params.id), String(req.params.parcelaId));
      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_DOWNLOAD', `Download do boleto de pagamento ${r.anexoId}`, 'SUCCESS');
      return res.json({ url: r.url, nome: r.nome });
    } catch (error: any) {
      if (error instanceof ParcelamentoError) return res.status(error.status).json({ error: error.status === 404 ? 'Boleto não encontrado' : error.message, code: error.code });
      return handlePortalError(res, error, 'downloadParcelamentoBoleto');
    }
  },

  // ---------------- Documentos ----------------
  async listDocuments(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const quotes = await loadClientQuotes(scope);
      const quoteIds = quotes.map(q => q.id);
      const anexos = quoteIds.length ? await basePrisma.anexoNF.findMany({
        where: { quoteId: { in: quoteIds } },
        select: { id: true, tipo: true, nomeOriginal: true, contentType: true, tamanho: true, createdAt: true, quoteId: true },
        orderBy: { createdAt: 'desc' },
      }) : [];
      const byId = new Map(quotes.map(q => [q.id, q]));

      const documentos: any[] = anexos.map(a => ({
        id: a.id,
        origem: 'OS',
        nome: a.nomeOriginal,
        tipo: a.tipo,
        contentType: a.contentType,
        tamanho: a.tamanho,
        data: a.createdAt,
        referencia: `OS #${byId.get(a.quoteId)?.numeroOrcamento ?? ''}`,
        placa: byId.get(a.quoteId)?.veiculoPlaca || null,
        downloadPath: `/portal-gestor/documentos/os/${a.id}/download`,
      }));

      // Anexos de recebíveis vinculados às OS da empresa (regra do cockpit em modo portal)
      quotes.forEach(q => {
        buildVehicleSections({}, [q], 'portal').documentos.forEach(d => documentos.push({
          id: d.id, origem: 'FINANCEIRO', nome: d.nome, tipo: d.tipo, data: d.data,
          referencia: d.origem, placa: q.veiculoPlaca, downloadPath: `/portal-gestor/documentos/financeiro/${d.id}/download`,
        }));
      });

      documentos.sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime());
      return res.json(documentos);
    } catch (error) {
      return handlePortalError(res, error, 'listDocuments');
    }
  },

  async downloadOsDocument(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const anexo = await basePrisma.anexoNF.findUnique({ where: { id: req.params.id as string } });
      if (!anexo || !(await findScopedQuote(scope, anexo.quoteId))) return res.status(404).json({ error: 'Documento não encontrado' });
      // Confere o arquivo no armazenamento antes de liberar o link (bucket configurado ou o gravado no anexo)
      const located = await S3Service.locateObject(anexo.arquivo, [anexo.bucket]);
      if (!located.ok) {
        console.error(`[PortalGestor] Download indisponível do anexo ${anexo.id} (${anexo.arquivo}): ${located.reason} ${located.detail || ''}`);
        AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_DOWNLOAD', `Anexo ${anexo.id} indisponível: ${located.reason}`, 'ERROR');
        const message = located.reason === 'not_found'
          ? 'Arquivo indisponível no armazenamento. Entre em contato com a oficina.'
          : 'Download temporariamente indisponível. Tente novamente mais tarde ou entre em contato com a oficina.';
        return res.status(located.reason === 'not_found' ? 404 : 503).json({ error: message, code: `STORAGE_${located.reason.toUpperCase()}` });
      }
      const url = await S3Service.getPresignedUrlInBucket(located.bucket, anexo.arquivo, 300);
      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_DOWNLOAD', `Download do anexo ${anexo.id}`, 'SUCCESS');
      return res.json({ url, nome: anexo.nomeOriginal });
    } catch (error) {
      return handlePortalError(res, error, 'downloadOsDocument');
    }
  },

  async downloadFinancialDocument(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const att = await basePrisma.financialAttachment.findUnique({
        where: { id: req.params.id as string },
        include: { receivable: { include: { linkedQuotes: true } } },
      });
      // Somente anexos de recebíveis (nunca de contas a pagar) ligados a OS da empresa
      if (!att || !att.receivable) return res.status(404).json({ error: 'Documento não encontrado' });
      const candidateQuoteIds = [att.receivable.quoteId, ...att.receivable.linkedQuotes.map(l => l.quoteId)].filter(Boolean) as string[];
      let allowed = false;
      for (const qid of candidateQuoteIds) {
        if (await findScopedQuote(scope, qid)) { allowed = true; break; }
      }
      if (!allowed) return res.status(404).json({ error: 'Documento não encontrado' });
      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_DOWNLOAD', `Download do anexo financeiro ${att.id}`, 'SUCCESS');
      return res.json({ url: att.fileUrl, nome: att.fileName });
    } catch (error) {
      return handlePortalError(res, error, 'downloadFinancialDocument');
    }
  },

  // ---------------- Finanças / DRE ----------------
  /**
   * DRE da frota sob a ótica do cliente: quanto a empresa gastou (OS faturadas e
   * manutenções registradas), por mês e por veículo, e a situação dos títulos.
   * Não inclui contas a pagar, custos de compra, margens ou dados contábeis da oficina.
   */
  async financial(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const ano = Number(req.query.ano) || new Date().getFullYear();
      const inicio = new Date(ano, 0, 1);
      const fim = new Date(ano + 1, 0, 1);
      // Dashboard: por padrão só OS pagas (filtro de status da OS)
      const statusOs = parseOsStatusFilter(req.query.statusOs);
      const plataforma = typeof req.query.plataforma === 'string' ? req.query.plataforma : '';

      const [{ resumo, meses, porVeiculo, receivables }, plataformas] = await Promise.all([
        loadFleetFinancials(scope, { period: { inicio, fim }, statusOs, plataforma }),
        loadClientPlatforms(scope),
      ]);

      // Títulos lançados pela oficina com vencimento no ano (lista informativa)
      const titulosAno = receivables.filter(r => new Date(r.vencimento) >= inicio && new Date(r.vencimento) < fim);

      return res.json({
        ano,
        statusOs,
        statusOsOpcoes: [...DASHBOARD_OS_STATUSES, OS_STATUS_TODAS],
        plataforma,
        plataformas,
        resumo,
        meses,
        porVeiculo,
        titulos: titulosAno.map(({ alocacoes, ...r }) => ({ ...r, vencido: isOverdue(r) })),
      });
    } catch (error) {
      return handlePortalError(res, error, 'financial');
    }
  },

  // ---------------- Motoristas ----------------
  async listDrivers(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const drivers = await basePrisma.fleetDriver.findMany({
        where: { clientId: scope.clientId, companyId: scope.companyId },
        include: driverInclude,
        orderBy: { nome: 'asc' },
      });
      return res.json(drivers.map(driverView));
    } catch (error) {
      return handlePortalError(res, error, 'listDrivers');
    }
  },

  async createDriver(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const { vehicleIds, vehicleId, ...data } = driverSchema.parse(req.body);
      const vinculos = await resolverVinculos(scope, { vehicleIds, vehicleId });
      const driver = await basePrisma.$transaction(async tx => {
        const criado = await tx.fleetDriver.create({
          data: { ...data, email: data.email || null, companyId: scope.companyId, clientId: scope.clientId },
        });
        if (vinculos) await aplicarVinculos(tx, scope, criado.id, vinculos);
        return tx.fleetDriver.findUniqueOrThrow({ where: { id: criado.id }, include: driverInclude });
      });
      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_CREATE_DRIVER', `Motorista ${driver.id} criado (${driver.veiculosVinculados.length} caminhão(ões))`, 'SUCCESS');
      return res.status(201).json(driverView(driver));
    } catch (error) {
      return handlePortalError(res, error, 'createDriver');
    }
  },

  async updateDriver(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const { vehicleIds, vehicleId, ...data } = driverSchema.parse(req.body);
      const vinculos = await resolverVinculos(scope, { vehicleIds, vehicleId });
      const id = req.params.id as string;
      const driver = await basePrisma.$transaction(async tx => {
        const r = await tx.fleetDriver.updateMany({
          where: { id, clientId: scope.clientId, companyId: scope.companyId },
          data: { ...data, email: data.email || null },
        });
        if (r.count !== 1) return null;
        if (vinculos) await aplicarVinculos(tx, scope, id, vinculos);
        return tx.fleetDriver.findUniqueOrThrow({ where: { id }, include: driverInclude });
      });
      if (!driver) return res.status(404).json({ error: 'Motorista não encontrado' });
      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_UPDATE_DRIVER', `Motorista ${id} atualizado (${driver.veiculosVinculados.length} caminhão(ões))`, 'SUCCESS');
      return res.json(driverView(driver));
    } catch (error) {
      return handlePortalError(res, error, 'updateDriver');
    }
  },

  async deleteDriver(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const r = await basePrisma.fleetDriver.deleteMany({ where: { id: req.params.id as string, clientId: scope.clientId, companyId: scope.companyId } });
      if (r.count !== 1) return res.status(404).json({ error: 'Motorista não encontrado' });
      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_DELETE_DRIVER', `Motorista ${req.params.id} excluído`, 'SUCCESS');
      return res.status(204).send();
    } catch (error) {
      return handlePortalError(res, error, 'deleteDriver');
    }
  },

  // ---------------- Meu Acesso ----------------
  async myAccess(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const user = await basePrisma.user.findUnique({
        where: { id: scope.userId },
        select: { name: true, status: true, createdAt: true, updatedAt: true, client: { select: { cnpj: true, empresa: true, nome: true } } },
      });
      return res.json({ nome: user?.name, login: onlyDigits(user?.client?.cnpj), status: user?.status, criadoEm: user?.createdAt, atualizadoEm: user?.updatedAt });
    } catch (error) {
      return handlePortalError(res, error, 'myAccess');
    }
  },

  async changePassword(req: Request, res: Response) {
    try {
      const scope = getPortalScope(req);
      const { senhaAtual, novaSenha } = z.object({
        senhaAtual: z.string().min(1),
        novaSenha: z.string().min(8, 'A nova senha deve ter pelo menos 8 caracteres').max(128),
      }).parse(req.body);
      const user = await basePrisma.user.findUnique({ where: { id: scope.userId } });
      if (!user || !(await bcrypt.compare(senhaAtual, user.password))) {
        return res.status(400).json({ error: 'Senha atual incorreta.' });
      }
      if (await bcrypt.compare(novaSenha, user.password)) {
        return res.status(400).json({ error: 'A nova senha deve ser diferente da atual.' });
      }
      // Encerra as demais sessões abertas e devolve um token novo para esta
      const updated = await basePrisma.user.update({
        where: { id: user.id },
        data: { password: await bcrypt.hash(novaSenha, 10), mustChangePassword: false, ...REVOKE_SESSIONS },
      });
      AuditLogger.log(scope.userId, scope.companyId, 'PORTAL_GESTOR_CHANGE_PASSWORD', 'Senha alterada', 'SUCCESS');
      return res.json({ message: 'Senha alterada com sucesso.', token: signUserToken(updated, { portal: true }, '1d') });
    } catch (error) {
      return handlePortalError(res, error, 'changePassword');
    }
  },
};

