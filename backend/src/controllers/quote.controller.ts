import { Request, Response } from 'express';
import { PARCELAMENTO_GARANTIA_SELECT, withWarranty } from '../services/warranty.service';
import { VEHICLE_DEFAULT_STATUS, VEHICLE_STATUSES, VEHICLE_STATUS_HISTORY_ACTION, VEHICLE_STATUS_SEM_VEICULO, VehicleStatusConflictError, applyVehicleStatus, effectiveVehicleStatus, isVehicleStatus, QUOTE_VEHICLE_STATUS_SELECT, toVehicleStatusHistory } from '../services/vehicleStatus.service';
import { ensureClientStorageFolderInBackground, ensureVehicleStorageFolderInBackground } from '../services/clientStorageFolder.service';
import { Prisma } from '@prisma/client';
import { prisma, basePrisma } from '../lib/prisma';
import { z } from 'zod';
import { AuditLogger } from '../utils/audit.logger';
import { QuoteHistoryHelper } from '../utils/quoteHistory.helper';
import { buildApprovalReceivables, resolveQuoteStatus } from '../utils/quoteReceivables.helper';
import { codigoParcelamento } from '../services/parcelamento.rules';
import { PrevisaoEntregaResult, isoToBr, resolvePrevisaoEntrega } from '../utils/previsaoEntrega';

/** Nome do usuário para o histórico do orçamento (o token traz só o id). */
async function historyUserName(req: Request): Promise<string> {
  if ((req as any).userName) return (req as any).userName;
  const uid = (req as any).userId as string | undefined;
  const u = uid ? await basePrisma.user.findUnique({ where: { id: uid }, select: { name: true } }).catch(() => null) : null;
  return u?.name || 'Sistema';
}

/** Histórico (auditoria existente): previsão de entrega informada/alterada, com usuário e data. */
function previsaoEntregaHistoryEvent(
  previsao: PrevisaoEntregaResult,
  anterior: string | null,
  params: { quoteId: string; companyId: string; userId?: string; userName: string }
) {
  if (!previsao.ok || !previsao.changed) return null;
  return QuoteHistoryHelper.createEvent(
    params,
    'PREVISAO_ENTREGA_ALTERADA',
    previsao.aprovacao ? 'PREVISÃO DE ENTREGA INFORMADA NA APROVAÇÃO DA OS' : 'PREVISÃO DE ENTREGA ALTERADA',
    { de: anterior ? isoToBr(anterior) : 'Não informada', para: isoToBr(previsao.iso) }
  );
}

const createQuoteSchema = z.object({
  companyId: z.string(),
  client: z.object({
    nome: z.string(),
    empresa: z.string().nullish(),
    cnpj: z.string().nullish(),
    telefone: z.string().nullish(),
    email: z.string().nullish(),
    cidade: z.string().nullish(),
    estado: z.string().nullish(),
    logradouro: z.string().nullish(),
    numero: z.string().nullish(),
    complemento: z.string().nullish(),
    bairro: z.string().nullish(),
    cep: z.string().nullish(),
    dataSituacao: z.string().nullish(),
    atividadePrincipal: z.string().nullish(),
  }),
  condicaoPagamento: z.string(),
  parcelas: z.coerce.number().nullish(),
  valorParcela: z.coerce.number().nullish(),
  valorEntrada: z.coerce.number().nullish(),
  validade: z.string(),
  garantia: z.string().nullish(),
  prazoExecucao: z.string().nullish(),
  observacao: z.string().nullish(),
  veiculoMarca: z.string().nullish(),
  veiculoModelo: z.string().nullish(),
  veiculoAno: z.string().nullish(),
  veiculoPlaca: z.string().nullish(),
  veiculoPrefixo: z.string().nullish(),
  veiculoAnoFabricacao: z.string().nullish(),
  veiculoAnoModelo: z.string().nullish(),
  veiculoChassi: z.string().nullish(),
  veiculoRenavam: z.string().nullish(),
  veiculoFrota: z.string().nullish(),
  veiculoSubfrota: z.string().nullish(),
  veiculoHodometro: z.string().nullish(),
  veiculoTipo: z.string().nullish(),
  // Plataforma de gestão; nulo = "Sem Plataforma" (não é uma plataforma gravada no banco)
  plataformaGestaoId: z.string().nullish(),
  // Cliente e veículo do cadastro (com plataforma, o cliente é o vinculado a ela)
  clientId: z.string().nullish(),
  veiculoId: z.string().nullish(),
  // Status do Veículo: gravado junto com o orçamento ao clicar em "Atualizar Orçamento"
  statusVeiculo: z.string().nullish(),
  osExterna: z.string().max(100).nullish(),
  oficinaId: z.string().nullish(),
  notaFiscalDescricao: z.string().nullish(),
  mecanicoId: z.string().nullish(),
  isCloned: z.boolean().optional().default(false),
  clonedFromId: z.string().nullish(),
  items: z.array(z.object({
    descricao: z.string(),
    quantidade: z.number(),
    valorUnitario: z.number(),
    valorTotal: z.number(),
    tipo: z.string().optional().default("Peça"),
    codigoPeca: z.string().max(100).nullish(),
    tipoPeca: z.string().nullish(),
    valorCompraFornecedor: z.number().nullish(),
  })).superRefine((items, ctx) => {
    items.forEach((item, index) => {
      if (item.tipo === 'Peça') {
        const validTipos = ['Genuína', 'Original', 'Paralela', 'Remanufaturada'];
        if (!item.tipoPeca || !validTipos.includes(item.tipoPeca)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Tipo da peça deve ser Genuína, Original, Paralela ou Remanufaturada',
            path: [index, 'tipoPeca']
          });
        }
      }
    });
  }),
  subtotal: z.number(),
  total: z.number(),
  status: z.string().optional().default("Aguardando Aprovação"),
  // Previsão de Entrega (AAAA-MM-DD): obrigatória na aprovação da OS (utils/previsaoEntrega.ts)
  previsaoEntrega: z.string().nullish(),
});

async function resolveClientForQuote(
  clientData: z.infer<typeof createQuoteSchema>['client'],
  existingClient?: { id: string; nome: string; cnpj?: string | null; email?: string | null } | null
) {
  const normalizedCnpj = clientData.cnpj ? clientData.cnpj.trim().replace(/\D/g, '') : '';
  const normalizedEmail = clientData.email ? clientData.email.trim().toLowerCase() : '';
  const normalizedNome = clientData.nome.trim();

  if (existingClient) {
    const existingCnpj = existingClient.cnpj ? existingClient.cnpj.trim().replace(/\D/g, '') : '';
    const existingEmail = existingClient.email ? existingClient.email.trim().toLowerCase() : '';
    const existingNome = existingClient.nome.trim().toLowerCase();

    const isSameClient =
      (normalizedCnpj && existingCnpj && normalizedCnpj === existingCnpj) ||
      (normalizedEmail && existingEmail && normalizedEmail === existingEmail) ||
      existingNome === normalizedNome.toLowerCase();

    if (isSameClient) {
      return prisma.client.update({
        where: { id: existingClient.id },
        data: clientData,
      });
    }
  }

  let client;

  if (normalizedCnpj && normalizedCnpj.length === 14) {
    client = await prisma.client.findFirst({
      where: {
        cnpj: {
          contains: normalizedCnpj
        }
      }
    });
  }

  if (!client && normalizedEmail) {
    client = await prisma.client.findFirst({
      where: {
        email: {
          equals: normalizedEmail,
          mode: 'insensitive'
        }
      }
    });
  }

  if (!client) {
    client = await prisma.client.findFirst({
      where: {
        nome: {
          equals: normalizedNome,
          mode: 'insensitive'
        }
      }
    });
  }

  if (client) {
    return prisma.client.update({
      where: { id: client.id },
      data: clientData,
    });
  }

  const created = await prisma.client.create({
    data: clientData,
  });
  // Cliente novo criado pelo orçamento: cria a pasta dele no storage
  ensureClientStorageFolderInBackground(created.id);
  return created;
}

type QuoteInput = z.infer<typeof createQuoteSchema>;

/**
 * Cliente e veículo do orçamento a partir do cadastro (da oficina do usuário):
 * - com plataforma que tem cliente vinculado, o cliente é sempre esse;
 * - "Sem Plataforma" (ou plataforma sem cliente vinculado), o cliente escolhido é obrigatório;
 * - o veículo é obrigatório (com ou sem plataforma) e precisa pertencer ao cliente; o Status do
 *   Veículo do orçamento é o dele.
 * Nome e CNPJ do cliente ficam como estão no cadastro; contato e endereço são atualizados com o
 * formulário, como no fluxo anterior. O veículo não muda de dono nem de placa.
 */
async function resolveCadastro(data: QuoteInput, existing?: { plataformaGestaoId: string | null; clientId: string }) {
  let clientId = data.clientId || null;
  // Orçamento já gravado que mantém plataforma e cliente: preserva o vínculo antigo
  const unchanged = !!existing && !!clientId
    && (existing.plataformaGestaoId || null) === (data.plataformaGestaoId || null)
    && existing.clientId === clientId;
  if (data.plataformaGestaoId && !unchanged) {
    const platform = await prisma.plataformaGestao.findFirst({
      where: { id: data.plataformaGestaoId },
      select: { id: true, clienteId: true },
    });
    if (!platform) return { error: 'Plataforma de gestão não encontrada.' } as const;
    if (platform.clienteId) {
      if (clientId && clientId !== platform.clienteId) {
        return { error: 'O cliente informado não é o cliente vinculado à plataforma de gestão.' } as const;
      }
      clientId = platform.clienteId;
    } else if (!clientId) {
      return { error: 'Esta plataforma não tem cliente vinculado: selecione o cliente.' } as const;
    }
  }
  if (!clientId) return { error: 'Selecione o cliente.' } as const;
  if (!data.veiculoId) return { error: 'Selecione o veículo do cliente.' } as const;

  const client = await prisma.client.findFirst({ where: { id: clientId } });
  if (!client) return { error: 'Cliente não encontrado.' } as const;

  const vehicle = data.veiculoId ? await prisma.vehicle.findFirst({ where: { id: data.veiculoId } }) : null;
  if (data.veiculoId && (!vehicle || vehicle.clienteId !== client.id)) {
    return { error: 'O veículo selecionado não pertence ao cliente informado.' } as const;
  }

  const { nome: _nome, cnpj: _cnpj, ...contato } = data.client;
  const updatedClient = await prisma.client.update({ where: { id: client.id }, data: contato });

  // Com plataforma e sem veículo: orçamento sem veículo vinculado
  if (!vehicle) return { client: updatedClient, vehicle: null } as const;

  // Prefixo é obrigatório e pertence ao veículo: o informado no orçamento vai para o cadastro
  const prefixo = (data.veiculoPrefixo || '').trim() || (vehicle.prefixo || '').trim();
  if (!prefixo) return { error: 'Informe o prefixo do veículo.' } as const;
  data.veiculoPrefixo = prefixo;

  const hodometro = data.veiculoHodometro ? (parseInt(data.veiculoHodometro.replace(/\D/g, '')) || 0) : 0;
  const vehicleChanges: { kmAtual?: number; prefixo?: string } = {};
  if (hodometro > vehicle.kmAtual) vehicleChanges.kmAtual = hodometro;
  if (prefixo !== vehicle.prefixo) vehicleChanges.prefixo = prefixo;
  if (Object.keys(vehicleChanges).length > 0) {
    await prisma.vehicle.update({ where: { id: vehicle.id }, data: vehicleChanges });
  }

  // A OS guarda a placa do cadastro (não a digitada)
  data.veiculoPlaca = vehicle.placa;
  return { client: updatedClient, vehicle } as const;
}

export const QuoteController = {
  async list(req: Request, res: Response) {
    try {
      const quotes = await prisma.quote.findMany({
        include: {
          client: true,
          company: true,
          items: true,
          plataformaGestao: true,
          oficina: true,
          mecanico: true,
          veiculo: QUOTE_VEHICLE_STATUS_SELECT,
          parcelamentos: PARCELAMENTO_GARANTIA_SELECT,
        },
        orderBy: { createdAt: 'desc' }
      });
      // Status do Veículo: o do cadastro do veículo (mesmo da Frota e do Portal do Cliente)
      return res.json(quotes.map(q => { const w = withWarranty(q); return { ...w, ...effectiveVehicleStatus(w) }; }));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        console.error('Prisma error in quote.list:', error.code, error.message);
        return res.status(500).json({ error: 'Database error', code: error.code });
      }
      console.error('Error in quote.list:', error);
      return res.status(500).json({
        error: 'Internal server error',
        details: process.env.NODE_ENV !== 'production' && error instanceof Error ? error.message : undefined,
      });
    }
  },

  async getDashboardStats(req: Request, res: Response) {
    try {
      const quotesCount = await prisma.quote.count();

      // Find MCA company dynamically
      const mcaCompany = await prisma.company.findFirst({
        where: {
          OR: [
            { razaoSocial: { contains: 'mca', mode: 'insensitive' } },
            { nomeFantasia: { contains: 'mca', mode: 'insensitive' } }
          ]
        }
      });
      const mcaCompanyId = mcaCompany?.id || 'mca-padrao-company-uuid-000000000001';

      const quotes = await prisma.quote.findMany({
        where: {
          companyId: mcaCompanyId,
          status: {
            in: ['Aprovado', 'Emitir Nota Fiscal', 'Pago']
          }
        },
        select: { total: true }
      });
      const totalSold = quotes.reduce((acc, q) => acc + q.total, 0);

      const recentQuotes = await prisma.quote.findMany({
        take: 5,
        orderBy: { createdAt: 'desc' },
        include: {
          client: true,
          company: true
        }
      });

      // Calculate breakdown by company excluding Cobertura
      const companies = await prisma.company.findMany();
      const companyBreakdown = await Promise.all(
        companies.map(async (company) => {
          const companyQuotes = await prisma.quote.findMany({
            where: {
              companyId: company.id,
              status: {
                in: ['Aprovado', 'Emitir Nota Fiscal', 'Pago']
              }
            },
            select: { total: true }
          });

          const count = companyQuotes.length;
          const total = companyQuotes.reduce((acc, q) => acc + q.total, 0);

          return {
            companyId: company.id,
            companyName: company.razaoSocial || company.nomeFantasia,
            quotesCount: count,
            totalSold: total
          };
        })
      );

      const activeClientsCount = await prisma.client.count({
        where: { status: 'ATIVO' }
      });

      const activeClientsList = await prisma.client.findMany({
        where: { status: 'ATIVO' },
        select: {
          id: true,
          nome: true,
          empresa: true,
          cnpj: true,
          email: true,
          telefone: true
        },
        orderBy: { nome: 'asc' }
      });

      return res.json({
        quotesCount,
        totalSold,
        recentQuotes,
        companyBreakdown,
        activeClientsCount,
        activeClientsList
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        console.error('Prisma error in quote.getDashboardStats:', error.code, error.message);
        return res.status(500).json({ error: 'Database error', code: error.code });
      }
      console.error('Error in quote.getDashboardStats:', error);
      return res.status(500).json({
        error: 'Internal server error',
        details: process.env.NODE_ENV !== 'production' && error instanceof Error ? error.message : undefined,
      });
    }
  },

  async create(req: Request, res: Response) {
    try {
      const data = createQuoteSchema.parse(req.body);

      let finalCompanyId = data.companyId;
      if (data.isCloned || data.clonedFromId) {
        const curio = await prisma.company.findFirst({
          where: {
            OR: [
              { razaoSocial: { contains: 'curio', mode: 'insensitive' } },
              { nomeFantasia: { contains: 'curio', mode: 'insensitive' } },
              { razaoSocial: { contains: 'curió', mode: 'insensitive' } },
              { nomeFantasia: { contains: 'curió', mode: 'insensitive' } }
            ]
          }
        });
        if (!curio) {
          return res.status(400).json({ error: 'Empresa Curio não cadastrada no sistema' });
        }
        finalCompanyId = curio.id;
      }

      // Validar limite mensal de Ordens de Serviço (OS) do plano
      const company = await prisma.company.findUnique({
        where: { id: finalCompanyId },
        include: { plan: true }
      });

      const isCurio = company && (
        (company.razaoSocial || '').toLowerCase().includes('curio') ||
        (company.razaoSocial || '').toLowerCase().includes('curió') ||
        (company.nomeFantasia || '').toLowerCase().includes('curio') ||
        (company.nomeFantasia || '').toLowerCase().includes('curió')
      );

      if (company && company.plan) {
        const startOfMonth = new Date();
        startOfMonth.setDate(1);
        startOfMonth.setHours(0, 0, 0, 0);

        const endOfMonth = new Date();
        endOfMonth.setMonth(endOfMonth.getMonth() + 1);
        endOfMonth.setDate(0);
        endOfMonth.setHours(23, 59, 59, 999);

        const osCount = await prisma.quote.count({
          where: {
            companyId: finalCompanyId,
            createdAt: {
              gte: startOfMonth,
              lte: endOfMonth
            }
          }
        });

        if (osCount >= company.plan.limiteOsMes) {
          return res.status(403).json({
            error: `Limite mensal de ordens de serviço atingido para o plano ${company.plan.nome} (${company.plan.limiteOsMes} OS/mês).`,
            code: 'PLAN_LIMIT_REACHED'
          });
        }
      }

      if (!data.items || data.items.length === 0) {
        return res.status(400).json({ error: 'Quote must contain at least one item' });
      }

      // Orçamento criado já aprovado (status de OS): previsão de entrega obrigatória
      const previsao = resolvePrevisaoEntrega(data.previsaoEntrega, { previousStatus: null, nextStatus: data.status, isCurio: !!isCurio });
      if (!previsao.ok) return res.status(400).json({ error: previsao.error, code: previsao.code });

      // Cliente (da plataforma ou escolhido) e veículo do cadastro: obrigatórios em todo orçamento novo
      const resolved = await resolveCadastro(data);
      if ('error' in resolved) return res.status(400).json({ error: resolved.error });
      const manual: { client: Awaited<ReturnType<typeof resolveClientForQuote>>; vehicle: { id: string } | null } | null = resolved;

      // Prevenir duplicação de cliente: busca por CNPJ, E-mail ou Nome antes de criar
      const client = manual ? manual.client : await resolveClientForQuote(data.client);

      // Resolve or create vehicle
      let veiculoId: string | null = manual ? manual.vehicle?.id ?? null : null;
      if (!manual && data.veiculoPlaca && data.veiculoPlaca.trim() !== '') {
        const cleanPlate = data.veiculoPlaca.toUpperCase().replace(/[\s-]/g, "");
        const cleanChassi = data.veiculoChassi ? data.veiculoChassi.trim() : '';

        let vehicle = await prisma.vehicle.findUnique({
          where: { placa: cleanPlate }
        });

        if (!vehicle && cleanChassi) {
          vehicle = await prisma.vehicle.findFirst({
            where: { OR: [{ chassi: cleanChassi }, { vin: cleanChassi }] }
          });
        }

        const parsedYear = data.veiculoAnoFabricacao ? (parseInt(data.veiculoAnoFabricacao) || 2020) : (data.veiculoAno ? (parseInt(data.veiculoAno) || 2020) : 2020);
        const parsedAnoModelo = data.veiculoAnoModelo ? (parseInt(data.veiculoAnoModelo) || 2020) : (data.veiculoAno ? (parseInt(data.veiculoAno) || 2020) : 2020);
        const hodometro = data.veiculoHodometro ? (parseInt(data.veiculoHodometro.replace(/\D/g, '')) || 0) : 0;

        if (vehicle) {
          vehicle = await prisma.vehicle.update({
            where: { id: vehicle.id },
            data: {
              clienteId: client.id,
              kmAtual: hodometro > vehicle.kmAtual ? hodometro : vehicle.kmAtual,
              marca: data.veiculoMarca || vehicle.marca,
              modelo: data.veiculoModelo || vehicle.modelo,
              prefixo: data.veiculoPrefixo || vehicle.prefixo,
              chassi: data.veiculoChassi || vehicle.chassi,
              vin: data.veiculoChassi || vehicle.vin,
              renavam: data.veiculoRenavam || vehicle.renavam,
              frota: data.veiculoFrota || vehicle.frota,
              subfrota: data.veiculoSubfrota || vehicle.subfrota,
              tipoVeiculo: data.veiculoTipo || vehicle.tipoVeiculo,
            }
          });
          veiculoId = vehicle.id;
        } else {
          const newVehicle = await prisma.vehicle.create({
            data: {
              placa: cleanPlate,
              marca: data.veiculoMarca || 'N/A',
              modelo: data.veiculoModelo || 'N/A',
              anoFabricacao: parsedYear,
              anoModelo: parsedAnoModelo,
              chassi: data.veiculoChassi || null,
              vin: data.veiculoChassi || null,
              renavam: data.veiculoRenavam || null,
              frota: data.veiculoFrota || null,
              subfrota: data.veiculoSubfrota || null,
              prefixo: data.veiculoPrefixo || null,
              tipoVeiculo: data.veiculoTipo || null,
              kmAtual: hodometro,
              clienteId: client.id,
              companyId: finalCompanyId,
              status: VEHICLE_DEFAULT_STATUS,
              observacoes: `Criado automaticamente via Novo Orçamento`
            }
          });
          veiculoId = newVehicle.id;
          ensureVehicleStorageFolderInBackground(newVehicle.id);
        }
      }

      if (data.condicaoPagamento === 'Parcelado') {
        const numParcelasTotal = data.parcelas || 1;
        
        if (numParcelasTotal > 4) {
          return res.status(400).json({ error: 'O parcelamento máximo permitido é em 4x (Entrada + 3 parcelas).' });
        }

        const entrada = data.valorEntrada || 0;
        if (entrada > data.total) {
          return res.status(400).json({ error: 'O valor da entrada não pode ser maior que o total do orçamento.' });
        }
      }

      const isPending = data.status === 'Orçamento' || data.status === 'Em Andamento' || data.status === 'Aguardando Aprovação';
      const financialReceivablesData: any[] = [];
      if (!isPending && data.condicaoPagamento === 'Parcelado') {
        const currentDate = new Date();
        // 1. Lançamento da Entrada (se houver)
        if (data.valorEntrada && data.valorEntrada > 0) {
          financialReceivablesData.push({
            companyId: finalCompanyId,
            cliente: client.nome,
          origem_tipo: 'ORCAMENTO',
          categoria: 'Serviços Oficina',
          descricao: `Entrada / Sinal - Orçamento de ${client.nome}`,
          valor: data.valorEntrada,
          dataEmissao: currentDate,
          vencimento: currentDate,
          dataRecebimento: currentDate,
          formaRecebimento: 'Dinheiro', // Ou outra default
            responsavel: 'Sistema',
            status: 'LIQUIDADO'
          });
        }

        // 2. Parcelas Pendentes
        const numParcelasPendentes = data.parcelas || 1;
        
        if (numParcelasPendentes > 0) {
          const valorRestante = data.total - (data.valorEntrada || 0);
          const parcelaValor = valorRestante / numParcelasPendentes;

          for (let i = 1; i <= numParcelasPendentes; i++) {
            const vencimentoDate = new Date(currentDate);
            vencimentoDate.setDate(vencimentoDate.getDate() + (i * 30));

            // Ajuste de centavos na última parcela
            let valorDaParcela = parseFloat(parcelaValor.toFixed(2));
            if (i === numParcelasPendentes) {
              const sumAnteriores = parseFloat(parcelaValor.toFixed(2)) * (numParcelasPendentes - 1);
              valorDaParcela = parseFloat((valorRestante - sumAnteriores).toFixed(2));
            }

            financialReceivablesData.push({
              companyId: finalCompanyId,
              cliente: client.nome,
              origem_tipo: 'ORCAMENTO',
              categoria: 'Serviços Oficina',
              descricao: `Parcela ${i} de ${numParcelasPendentes} - Orçamento de ${client.nome}`,
              valor: valorDaParcela,
              dataEmissao: currentDate,
              vencimento: vencimentoDate,
              formaRecebimento: 'A Combinar',
              responsavel: 'Sistema',
              status: 'PENDENTE'
            });
          }
        }
      }

      // Create quote
      const quote = await prisma.quote.create({
        data: {
          companyId: finalCompanyId,
          clientId: client.id,
          condicaoPagamento: data.condicaoPagamento,
          parcelas: data.parcelas,
          valorParcela: data.valorParcela,
          valorEntrada: data.valorEntrada,
          validade: data.validade,
          garantia: data.garantia,
          prazoExecucao: data.prazoExecucao,
          previsaoEntrega: previsao.value ?? null,
          observacao: data.observacao,
          veiculoMarca: data.veiculoMarca,
          veiculoModelo: data.veiculoModelo,
          veiculoAno: data.veiculoAno,
          veiculoPlaca: data.veiculoPlaca,
          veiculoPrefixo: data.veiculoPrefixo,
          veiculoAnoFabricacao: data.veiculoAnoFabricacao,
          veiculoAnoModelo: data.veiculoAnoModelo,
          veiculoChassi: data.veiculoChassi,
          veiculoRenavam: data.veiculoRenavam,
          veiculoFrota: data.veiculoFrota,
          veiculoSubfrota: data.veiculoSubfrota,
          veiculoHodometro: data.veiculoHodometro,
          veiculoTipo: data.veiculoTipo,
          veiculoId: veiculoId,
          plataformaGestaoId: data.plataformaGestaoId || null,
          osExterna: data.osExterna,
          oficinaId: data.oficinaId || null,
          notaFiscalDescricao: data.notaFiscalDescricao || null,
          mecanicoId: data.mecanicoId || null,
          isCloned: data.isCloned || !!data.clonedFromId,
          clonedFromId: data.clonedFromId,
          subtotal: data.subtotal,
          total: data.total,
          status: isCurio ? 'Cobertura' : (!isPending && data.condicaoPagamento === 'Parcelado' && (data.valorEntrada || 0) > 0 ? 'Parcialmente Pago' : data.status),
          items: {
            create: data.items,
          },
          financialReceivables: financialReceivablesData.length > 0 ? {
            create: financialReceivablesData
          } : undefined
        },
        include: {
          items: true,
          client: true,
          company: true,
          plataformaGestao: true,
          oficina: true,
          mecanico: true
        }
      });

      console.log(`Quote created: #${quote.numeroOrcamento} for client ${client.nome} (id=${quote.id})`);

      // Audit log for added parts
      const parts = data.items.filter(item => item.tipo === 'Peça');
      if (parts.length > 0) {
        const userId = (req as any).userId || 'SYSTEM';
        const companyId = (req as any).companyId || finalCompanyId;
        parts.forEach(part => {
          AuditLogger.log(
            userId,
            companyId,
            'ADD_PART',
            `Peça adicionada no orçamento #${quote.numeroOrcamento}: Descrição: ${part.descricao}, Código: ${part.codigoPeca}, Tipo: ${part.tipoPeca}, Qtd: ${part.quantidade}, Valor: ${part.valorUnitario}`,
            'SUCCESS'
          );
        });
      }

      try {
        const userId = (req as any).userId || undefined;
        const userName = await historyUserName(req);
        await prisma.quoteHistory.create({
          data: QuoteHistoryHelper.createEvent({
            quoteId: quote.id,
            companyId: finalCompanyId,
            userId,
            userName
          }, 'CRIADO', 'ORÇAMENTO CRIADO')
        });
        const previsaoEvent = previsaoEntregaHistoryEvent(previsao, null, { quoteId: quote.id, companyId: finalCompanyId, userId, userName });
        if (previsaoEvent) await prisma.quoteHistory.create({ data: previsaoEvent });
      } catch (err) {
        console.error('Failed to log quote history on create:', err);
      }

      return res.status(201).json(quote);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: (error as any).errors });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2003') {
          return res.status(400).json({ error: 'Invalid companyId: company not found' });
        }
        console.error('Prisma error in quote.create:', error.code, error.message);
        return res.status(500).json({ error: 'Database error', code: error.code });
      }
      console.error('Error in quote.create:', error);
      return res.status(500).json({
        error: 'Internal server error',
        details: process.env.NODE_ENV !== 'production' && error instanceof Error ? error.message : undefined,
      });
    }
  },

  async show(req: Request, res: Response) {
    try {
      const id = req.params.id as string;
      // Aceita o UUID ou o número do orçamento (URLs legíveis, ex.: /orcamentos/1542/pdf).
      // A extensão de tenant do prisma restringe a busca à oficina do usuário.
      const where = /^\d{1,9}$/.test(id) ? { numeroOrcamento: Number(id) } : { id };
      const quote = await prisma.quote.findFirst({
        where,
        include: {
          items: true,
          client: true,
          company: true,
          plataformaGestao: true,
          oficina: true,
          mecanico: true,
          veiculo: QUOTE_VEHICLE_STATUS_SELECT,
          history: {
            orderBy: { createdAt: 'desc' },
            take: 1
          },
          parcelamentos: PARCELAMENTO_GARANTIA_SELECT,
        }
      });

      if (!quote) {
        return res.status(404).json({ error: 'Quote not found' });
      }

      const w = withWarranty(quote);
      return res.json({ ...w, ...effectiveVehicleStatus(w) });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        console.error('Prisma error in quote.show:', error.code, error.message);
        return res.status(500).json({ error: 'Database error', code: error.code });
      }
      console.error('Error in quote.show:', error);
      return res.status(500).json({
        error: 'Internal server error',
        details: process.env.NODE_ENV !== 'production' && error instanceof Error ? error.message : undefined,
      });
    }
  },

  async update(req: Request, res: Response) {
    try {
      const id = req.params.id as string;
      const data = createQuoteSchema.parse(req.body);

      if (!data.items || data.items.length === 0) {
        return res.status(400).json({ error: 'Quote must contain at least one item' });
      }

      if (data.condicaoPagamento === 'Parcelado') {
        const entrada = data.valorEntrada || 0;
        if (entrada > data.total) {
          return res.status(400).json({ error: 'O valor da entrada não pode ser maior que o total do orçamento.' });
        }
      }

      const existingQuote = await prisma.quote.findUnique({
        where: { id },
        include: { client: true, items: true, veiculo: QUOTE_VEHICLE_STATUS_SELECT }
      });

      if (!existingQuote) {
        return res.status(404).json({ error: 'Quote not found' });
      }

      // Administrador: permissão "Administrador" do usuário (roleAdmin) ou perfil ADMIN/ADMINISTRADOR
      const role = String((req as any).role || '').toUpperCase();
      const isAdmin = !!(req as any).roles?.admin || role === 'ADMIN' || role === 'ADMINISTRADOR';
      if (existingQuote.status === 'Pago') {
        if (!isAdmin) {
          return res.status(403).json({ error: 'Somente o administrador pode editar ou alterar o status de um orçamento Pago.' });
        }
      }

      if (existingQuote.isCloned || existingQuote.clonedFromId) {
        if (data.companyId !== existingQuote.companyId) {
          return res.status(400).json({ error: 'Não é permitido alterar a empresa de um orçamento clonado.' });
        }
      }

      const targetCompanyId = data.companyId || existingQuote.companyId;
      const company = await prisma.company.findUnique({
        where: { id: targetCompanyId }
      });
      const isCurio = company && (
        (company.razaoSocial || '').toLowerCase().includes('curio') ||
        (company.razaoSocial || '').toLowerCase().includes('curió') ||
        (company.nomeFantasia || '').toLowerCase().includes('curio') ||
        (company.nomeFantasia || '').toLowerCase().includes('curió')
      );

      // Aprovação da OS (status pendente → status de OS): previsão de entrega obrigatória
      const previsao = resolvePrevisaoEntrega(data.previsaoEntrega, {
        previousStatus: existingQuote.status,
        nextStatus: data.status,
        existing: existingQuote.previsaoEntrega,
        isCurio: !!isCurio,
      });
      if (!previsao.ok) return res.status(400).json({ error: previsao.error, code: previsao.code });

      // Cliente e veículo do cadastro. Só orçamentos antigos sem veículo vinculado podem continuar
      // no fluxo anterior (dados digitados); quem já tem veículo não pode perdê-lo.
      let manual: { client: Awaited<ReturnType<typeof resolveClientForQuote>>; vehicle: { id: string } | null } | null = null;
      if (data.clientId || data.veiculoId || existingQuote.veiculoId) {
        const resolved = await resolveCadastro(data, existingQuote);
        if ('error' in resolved) return res.status(400).json({ error: resolved.error });
        manual = resolved;
      }

      const client = manual ? manual.client : await resolveClientForQuote(data.client, existingQuote.client);

      // Resolve or create vehicle
      let veiculoId: string | null = manual ? manual.vehicle?.id ?? null : null;
      if (!manual && data.veiculoPlaca && data.veiculoPlaca.trim() !== '') {
        const cleanPlate = data.veiculoPlaca.toUpperCase().replace(/[\s-]/g, "");
        const cleanChassi = data.veiculoChassi ? data.veiculoChassi.trim() : '';

        let vehicle = await prisma.vehicle.findUnique({
          where: { placa: cleanPlate }
        });

        if (!vehicle && cleanChassi) {
          vehicle = await prisma.vehicle.findFirst({
            where: { OR: [{ chassi: cleanChassi }, { vin: cleanChassi }] }
          });
        }

        const parsedYear = data.veiculoAnoFabricacao ? (parseInt(data.veiculoAnoFabricacao) || 2020) : (data.veiculoAno ? (parseInt(data.veiculoAno) || 2020) : 2020);
        const parsedAnoModelo = data.veiculoAnoModelo ? (parseInt(data.veiculoAnoModelo) || 2020) : (data.veiculoAno ? (parseInt(data.veiculoAno) || 2020) : 2020);
        const hodometro = data.veiculoHodometro ? (parseInt(data.veiculoHodometro.replace(/\D/g, '')) || 0) : 0;

        if (vehicle) {
          vehicle = await prisma.vehicle.update({
            where: { id: vehicle.id },
            data: {
              clienteId: client.id,
              kmAtual: hodometro > vehicle.kmAtual ? hodometro : vehicle.kmAtual,
              marca: data.veiculoMarca || vehicle.marca,
              modelo: data.veiculoModelo || vehicle.modelo,
              prefixo: data.veiculoPrefixo || vehicle.prefixo,
              chassi: data.veiculoChassi || vehicle.chassi,
              vin: data.veiculoChassi || vehicle.vin,
              renavam: data.veiculoRenavam || vehicle.renavam,
              frota: data.veiculoFrota || vehicle.frota,
              subfrota: data.veiculoSubfrota || vehicle.subfrota,
              tipoVeiculo: data.veiculoTipo || vehicle.tipoVeiculo,
            }
          });
          veiculoId = vehicle.id;
        } else {
          const newVehicle = await prisma.vehicle.create({
            data: {
              placa: cleanPlate,
              marca: data.veiculoMarca || 'N/A',
              modelo: data.veiculoModelo || 'N/A',
              anoFabricacao: parsedYear,
              anoModelo: parsedAnoModelo,
              chassi: data.veiculoChassi || null,
              vin: data.veiculoChassi || null,
              renavam: data.veiculoRenavam || null,
              frota: data.veiculoFrota || null,
              subfrota: data.veiculoSubfrota || null,
              prefixo: data.veiculoPrefixo || null,
              tipoVeiculo: data.veiculoTipo || null,
              kmAtual: hodometro,
              clienteId: client.id,
              companyId: data.companyId,
              status: VEHICLE_DEFAULT_STATUS,
              observacoes: `Criado automaticamente via Edição de Orçamento`
            }
          });
          veiculoId = newVehicle.id;
          ensureVehicleStorageFolderInBackground(newVehicle.id);
        }
      }

      // Update quote & items (delete old, create new) in transaction
      const quoteItems = data.items.map(item => ({
        descricao: item.descricao,
        quantidade: item.quantidade,
        valorUnitario: item.valorUnitario,
        valorTotal: item.valorTotal,
        tipo: item.tipo,
        codigoPeca: item.codigoPeca,
        tipoPeca: item.tipoPeca,
        valorCompraFornecedor: item.valorCompraFornecedor,
      }));

      // Status do Veículo alterado no formulário: grava junto com o orçamento, com histórico
      if (data.statusVeiculo && !isVehicleStatus(data.statusVeiculo)) {
        return res.status(400).json({ error: `Status do veículo inválido. Use: ${VEHICLE_STATUSES.join(', ')}.` });
      }
      // O status é do cadastro do veículo: sem veículo vinculado (sem placa) não há onde gravar
      if (data.statusVeiculo && !veiculoId && data.statusVeiculo !== effectiveVehicleStatus(existingQuote).statusVeiculo) {
        return res.status(400).json({ error: VEHICLE_STATUS_SEM_VEICULO });
      }
      // Compara com o status oficial (o do cadastro do veículo vinculado)
      const statusAtual = effectiveVehicleStatus(existingQuote).statusVeiculo;
      const vehicleStatusChange = data.statusVeiculo && data.statusVeiculo !== statusAtual
        ? await (async () => {
            const uid = (req as any).userId as string | undefined;
            const u = uid ? await basePrisma.user.findUnique({ where: { id: uid }, select: { name: true } }) : null;
            return { status: data.statusVeiculo as string, anterior: statusAtual, userId: uid || null, userName: u?.name || (req as any).userName || 'Sistema', at: new Date() };
          })()
        : null;

      const historyUser = await historyUserName(req);
      let quote = await prisma.$transaction(async (tx) => {
        const existingReceivablesCount = await tx.financialReceivable.count({ where: { quoteId: id } });
        const financialReceivablesData = buildApprovalReceivables({
          status: data.status,
          condicaoPagamento: data.condicaoPagamento,
          valorEntrada: data.valorEntrada,
          parcelas: data.parcelas,
          total: data.total,
          clientNome: client.nome,
          companyId: data.companyId || existingQuote.companyId,
          existingReceivablesCount,
        });

        const updatedQuote = await tx.quote.update({
          where: { id },
          data: {
            clientId: client.id,
            condicaoPagamento: data.condicaoPagamento,
            parcelas: data.parcelas,
            valorParcela: data.valorParcela,
            validade: data.validade,
            garantia: data.garantia,
            prazoExecucao: data.prazoExecucao,
            previsaoEntrega: previsao.value,
            observacao: data.observacao,
            veiculoMarca: data.veiculoMarca,
            veiculoModelo: data.veiculoModelo,
            veiculoAno: data.veiculoAno,
            veiculoPlaca: data.veiculoPlaca,
            veiculoPrefixo: data.veiculoPrefixo,
            veiculoAnoFabricacao: data.veiculoAnoFabricacao,
            veiculoAnoModelo: data.veiculoAnoModelo,
            veiculoChassi: data.veiculoChassi,
            veiculoRenavam: data.veiculoRenavam,
            veiculoFrota: data.veiculoFrota,
            veiculoSubfrota: data.veiculoSubfrota,
            veiculoHodometro: data.veiculoHodometro,
            veiculoTipo: data.veiculoTipo,
            veiculoId: veiculoId,
            plataformaGestaoId: data.plataformaGestaoId || null,
            osExterna: data.osExterna,
            oficinaId: data.oficinaId || null,
            notaFiscalDescricao: data.notaFiscalDescricao || null,
            mecanicoId: data.mecanicoId || null,
            subtotal: data.subtotal,
            total: data.total,
            valorEntrada: data.valorEntrada,
            status: resolveQuoteStatus({ status: data.status, condicaoPagamento: data.condicaoPagamento, valorEntrada: data.valorEntrada, isCurio: !!isCurio }),
            items: {
              deleteMany: {},
              create: quoteItems,
            },
            financialReceivables: financialReceivablesData.length > 0 ? {
              create: financialReceivablesData
            } : undefined
          },
          include: {
            items: true,
            client: true,
            company: true,
            plataformaGestao: true,
            oficina: true,
            mecanico: true,
            veiculo: QUOTE_VEHICLE_STATUS_SELECT
          }
        });

        if (vehicleStatusChange && veiculoId && isVehicleStatus(vehicleStatusChange.status)) {
          // Grava no cadastro do veículo (fonte única); conflito desfaz a atualização inteira
          const mudou = await applyVehicleStatus(tx, veiculoId, vehicleStatusChange.status, `orçamento #${existingQuote.numeroOrcamento} — ${vehicleStatusChange.userName}`, vehicleStatusChange.userName, existingQuote.veiculoId === veiculoId ? statusAtual : undefined);
          if (mudou) await tx.quoteHistory.create({
            data: {
              quoteId: id,
              companyId: existingQuote.companyId,
              userId: vehicleStatusChange.userId,
              userName: vehicleStatusChange.userName,
              action: VEHICLE_STATUS_HISTORY_ACTION,
              description: 'STATUS DO VEÍCULO ALTERADO',
              details: JSON.stringify({ de: vehicleStatusChange.anterior || 'Não informado', para: vehicleStatusChange.status }),
              createdAt: vehicleStatusChange.at,
            },
          });
        }
        // Legado: orçamento antigo, sem veículo, que tinha status gravado nele mesmo e agora ganhou
        // veículo: leva esse status para o cadastro se for mais recente (migração pontual do valor antigo)
        else if (!existingQuote.veiculoId && veiculoId && isVehicleStatus(existingQuote.statusVeiculo)) {
          const v = await tx.vehicle.findFirst({ where: { id: veiculoId }, select: { statusAtualizadoEm: true } });
          const quoteAt = existingQuote.statusVeiculoAtualizadoEm;
          if (v && (!v.statusAtualizadoEm || (quoteAt && quoteAt > v.statusAtualizadoEm))) {
            await applyVehicleStatus(tx, veiculoId, existingQuote.statusVeiculo, `orçamento #${existingQuote.numeroOrcamento} — vínculo do veículo`, existingQuote.statusVeiculoAtualizadoPor);
          }
        }

        try {
          const userId = (req as any).userId || undefined;
          const userName = historyUser;

          const historyEvents = QuoteHistoryHelper.generateDiff(
            existingQuote as any,
            { ...data, items: quoteItems } as any,
            { quoteId: id, companyId: existingQuote.companyId, userId, userName }
          );

          const previsaoEvent = previsaoEntregaHistoryEvent(
            previsao,
            existingQuote.previsaoEntrega ? existingQuote.previsaoEntrega.toISOString().slice(0, 10) : null,
            { quoteId: id, companyId: existingQuote.companyId, userId, userName }
          );
          if (previsaoEvent) historyEvents.push(previsaoEvent);

          if (historyEvents.length > 0) {
            await tx.quoteHistory.createMany({
              data: historyEvents
            });
          }
        } catch (err) {
          console.error('Failed to log quote history on update:', err);
        }

        return updatedQuote;
      });

      if (data.companyId && data.companyId !== existingQuote.companyId) {
        const targetCompany = await basePrisma.company.findUnique({
          where: { id: data.companyId }
        });

        if (!targetCompany) {
          return res.status(400).json({ error: 'Invalid companyId: company not found' });
        }

        quote = await basePrisma.quote.update({
          where: { id },
          data: { companyId: data.companyId },
          include: {
            items: true,
            client: true,
            company: true,
            plataformaGestao: true,
            oficina: true,
            mecanico: true,
            veiculo: QUOTE_VEHICLE_STATUS_SELECT
          }
        });
      }

      console.log(`Quote updated: #${quote.numeroOrcamento} (id=${quote.id})`);

      const userId = (req as any).userId || 'SYSTEM';
      const companyId = (req as any).companyId || data.companyId;
      AuditLogger.log(
        userId,
        companyId,
        'UPDATE_QUOTE',
        `Orçamento #${quote.numeroOrcamento} atualizado por ${userId}`,
        'SUCCESS'
      );

      // Audit log for added/updated parts
      const parts = data.items.filter(item => item.tipo === 'Peça');
      if (parts.length > 0) {
        parts.forEach(part => {
          AuditLogger.log(
            userId,
            companyId,
            'ADD_PART',
            `Peça atualizada no orçamento #${quote.numeroOrcamento}: Descrição: ${part.descricao}, Código: ${part.codigoPeca}, Tipo: ${part.tipoPeca}, Qtd: ${part.quantidade}, Valor: ${part.valorUnitario}`,
            'SUCCESS'
          );
        });
      }

      return res.json({ ...quote, ...effectiveVehicleStatus(quote) });
    } catch (error) {
      if (error instanceof VehicleStatusConflictError) {
        return res.status(409).json({ error: error.message });
      }
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: (error as any).errors });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2025') {
          return res.status(404).json({ error: 'Quote not found' });
        }
        if (error.code === 'P2003') {
          return res.status(400).json({ error: 'Invalid companyId: company not found' });
        }
        console.error('Prisma error in quote.update:', error.code, error.message);
        return res.status(500).json({ error: 'Database error', code: error.code });
      }
      console.error('Error in quote.update:', error);
      return res.status(500).json({
        error: 'Internal server error',
        details: process.env.NODE_ENV !== 'production' && error instanceof Error ? error.message : undefined,
      });
    }
  },

  async delete(req: Request, res: Response) {
    try {
      const id = req.params.id as string;

      const existingQuote = await prisma.quote.findUnique({
        where: { id }
      });

      if (!existingQuote) {
        return res.status(404).json({ error: 'Quote not found' });
      }

      // Orçamento que já entrou em parcelamento fica preservado (histórico financeiro)
      const parcelamento = await prisma.parcelamentoOrcamento.findFirst({ where: { quoteId: id }, select: { parcelamento: { select: { numero: true } } } });
      if (parcelamento) {
        return res.status(409).json({ error: `Este orçamento faz parte do pagamento ${codigoParcelamento(parcelamento.parcelamento.numero)} e não pode ser excluído.`, code: 'ORCAMENTO_PARCELADO' });
      }

      await prisma.quote.delete({
        where: { id }
      });

      console.log(`Quote deleted: #${existingQuote.numeroOrcamento} (id=${existingQuote.id})`);
      return res.status(204).send();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2025') {
          return res.status(404).json({ error: 'Quote not found' });
        }
        console.error('Prisma error in quote.delete:', error.code, error.message);
        return res.status(500).json({ error: 'Database error', code: error.code });
      }
      console.error('Error in quote.delete:', error);
      return res.status(500).json({
        error: 'Internal server error',
        details: process.env.NODE_ENV !== 'production' && error instanceof Error ? error.message : undefined,
      });
    }
  },

  /**
   * Atualiza o Status do Veículo (lista em services/vehicleStatus.service.ts) e registra a
   * movimentação no histórico. Não altera status do orçamento, aprovação nem financeiro.
   */
  async updateVehicleStatus(req: Request, res: Response) {
    try {
      const id = req.params.id as string;
      const status = req.body?.status;
      if (!isVehicleStatus(status)) {
        return res.status(400).json({ error: `Status do veículo inválido. Use: ${VEHICLE_STATUSES.join(', ')}.` });
      }

      const quote = await prisma.quote.findFirst({
        where: { id },
        select: { id: true, companyId: true, numeroOrcamento: true, veiculoId: true, veiculo: QUOTE_VEHICLE_STATUS_SELECT },
      });
      if (!quote) {
        return res.status(404).json({ error: 'Orçamento não encontrado.' });
      }
      // O status é do cadastro do veículo: orçamento sem veículo vinculado não tem onde gravar
      if (!quote.veiculoId || !quote.veiculo) {
        return res.status(400).json({ error: VEHICLE_STATUS_SEM_VEICULO });
      }
      const atual = effectiveVehicleStatus(quote);
      // Mesmo status: nada muda e nenhum registro duplicado é criado
      if (atual.statusVeiculo === status) {
        return res.json(atual);
      }

      const userId = (req as any).userId as string | undefined;
      const user = userId
        ? await basePrisma.user.findUnique({ where: { id: userId }, select: { name: true } })
        : null;
      const userName = user?.name || (req as any).userName || 'Sistema';
      const now = new Date();

      try {
        await prisma.$transaction(async (tx) => {
          // Grava no cadastro do veículo só se o status ainda for o lido acima (sem sobrescrever
          // alteração feita ao mesmo tempo pela Frota, Portal, App ou outro orçamento)
          const mudou = await applyVehicleStatus(tx, quote.veiculoId!, status, `orçamento #${quote.numeroOrcamento} — ${userName}`, userName, atual.statusVeiculo);
          if (!mudou) return;
          await tx.quoteHistory.create({
            data: {
              quoteId: quote.id,
              companyId: quote.companyId,
              userId: userId || null,
              userName,
              action: VEHICLE_STATUS_HISTORY_ACTION,
              description: 'STATUS DO VEÍCULO ALTERADO',
              details: JSON.stringify({ de: atual.statusVeiculo || 'Não informado', para: status }),
              createdAt: now,
            },
          });
        });
      } catch (e) {
        if (e instanceof VehicleStatusConflictError) return res.status(409).json({ error: e.message });
        throw e;
      }

      const v = await prisma.vehicle.findFirst({ where: { id: quote.veiculoId }, select: QUOTE_VEHICLE_STATUS_SELECT.select });
      return res.json(effectiveVehicleStatus({ veiculo: v }));
    } catch (error) {
      console.error('Error in quote.updateVehicleStatus:', error);
      return res.status(500).json({ error: 'Erro ao atualizar o status do veículo.' });
    }
  },

  /** Movimentações do Status do Veículo (mais recente primeiro). */
  async getVehicleStatusHistory(req: Request, res: Response) {
    try {
      const id = req.params.id as string;
      const quote = await prisma.quote.findFirst({ where: { id }, select: { id: true } });
      if (!quote) {
        return res.status(404).json({ error: 'Orçamento não encontrado.' });
      }
      const rows = await prisma.quoteHistory.findMany({
        where: { quoteId: id, action: VEHICLE_STATUS_HISTORY_ACTION },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true, details: true, userName: true },
      });
      return res.json(toVehicleStatusHistory(rows, { incluirUsuario: true }));
    } catch (error) {
      console.error('Error in quote.getVehicleStatusHistory:', error);
      return res.status(500).json({ error: 'Erro ao carregar o histórico do status do veículo.' });
    }
  },

  async getHistory(req: Request, res: Response) {
    try {
      const id = req.params.id as string;
      // QuoteHistory não é filtrado pela extensão de tenant: confere antes que o
      // orçamento pertence à oficina do usuário (mesma regra do GET /quotes/:id)
      const quote = await prisma.quote.findFirst({ where: { id }, select: { id: true } });
      if (!quote) {
        return res.status(404).json({ error: 'Quote not found' });
      }
      const history = await prisma.quoteHistory.findMany({
        where: { quoteId: id },
        orderBy: { createdAt: 'desc' }
      });
      return res.json(history);
    } catch (error) {
      console.error('Error fetching quote history:', error);
      return res.status(500).json({ error: 'Internal server error' });
    }
  },


  async getWorkshopDashboard(req: Request, res: Response) {
    try {
      const { clientId, placa, oficinaId, status, startDate, endDate, tipoServico, subfrota } = req.query as any;

      const where: Prisma.QuoteWhereInput = {};

      if (clientId && clientId !== 'all' && clientId.trim() !== '') {
        where.clientId = clientId;
      }

      if (placa && placa !== 'all' && placa.trim() !== '') {
        where.veiculoPlaca = {
          equals: placa.trim(),
          mode: 'insensitive'
        };
      }

      if (oficinaId && oficinaId !== 'all' && oficinaId.trim() !== '') {
        where.oficinaId = oficinaId;
      }

      if (status && status !== 'all' && status.trim() !== '') {
        where.status = status;
      }

      if (subfrota && subfrota !== 'all' && subfrota.trim() !== '') {
        where.veiculoSubfrota = {
          equals: subfrota.trim(),
          mode: 'insensitive'
        };
      }

      if (tipoServico && tipoServico !== 'all' && tipoServico.trim() !== '') {
        where.items = {
          some: {
            tipo: {
              equals: tipoServico,
              mode: 'insensitive'
            }
          }
        };
      }

      if (startDate || endDate) {
        where.createdAt = {};
        if (startDate) {
          where.createdAt.gte = new Date(`${startDate}T00:00:00`);
        }
        if (endDate) {
          where.createdAt.lte = new Date(`${endDate}T23:59:59.999`);
        }
      }

      const quotes = await prisma.quote.findMany({
        where,
        include: {
          client: true,
          company: true,
          items: true,
          plataformaGestao: true,
          oficina: true,
          mecanico: true,
          history: {
            orderBy: { createdAt: 'asc' }
          }
        },
        orderBy: { createdAt: 'desc' }
      });

      return res.json(quotes);
    } catch (error) {
      console.error('Error in getWorkshopDashboard:', error);
      return res.status(500).json({ error: 'Internal server error' });
    }
  },

  async getWorkshopDashboardStats(req: Request, res: Response) {
    try {
      const companyId = (req as any).companyId;
      const {
        clientId,
        mecanicoId,
        placa,
        oficinaId,
        status,
        startDate,
        endDate,
        tipoServico,
        subfrota
      } = req.query as any;

      const where: Prisma.QuoteWhereInput = companyId ? { companyId } : {};

      if (clientId && clientId !== 'all') {
        where.clientId = clientId;
      }
      if (mecanicoId && mecanicoId !== 'all') {
        where.mecanicoId = mecanicoId;
      }
      if (placa && placa !== 'all' && placa.trim() !== '') {
        where.veiculoPlaca = {
          contains: placa.trim(),
          mode: 'insensitive'
        };
      }
      if (oficinaId && oficinaId !== 'all') {
        where.oficinaId = oficinaId;
      }
      if (status && status !== 'all') {
        if (status === 'Aguardando Aprovação') {
          where.status = { in: ['Orçamento', 'Em Andamento', 'Aguardando Aprovação'] };
        } else {
          where.status = status;
        }
      }
      if (subfrota && subfrota !== 'all' && subfrota.trim() !== '') {
        where.veiculoSubfrota = {
          contains: subfrota.trim(),
          mode: 'insensitive'
        };
      }
      if (startDate || endDate) {
        where.createdAt = {};
        if (startDate) {
          where.createdAt.gte = new Date(startDate);
        }
        if (endDate) {
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
          where.createdAt.lte = end;
        }
      }
      if (tipoServico && tipoServico !== 'all') {
        where.items = {
          some: {
            tipo: tipoServico
          }
        };
      }

      const quotes = await prisma.quote.findMany({
        where,
        include: {
          client: true,
          company: true,
          items: true,
          plataformaGestao: true,
          oficina: true,
          mecanico: true,
          history: {
            orderBy: { createdAt: 'asc' }
          }
        },
        orderBy: { createdAt: 'desc' }
      });

      const totalQuotesValue = quotes.reduce((acc, q) => acc + (q.total || 0), 0);

      const approvedStatuses = ['Aprovado', 'Aguardando Pagamento', 'Emitir Nota Fiscal', 'Pago', 'Cobertura'];
      const approvedQuotes = quotes.filter(q => approvedStatuses.includes(q.status));
      const totalApprovedCount = approvedQuotes.length;
      const totalApprovedValue = approvedQuotes.reduce((acc, q) => acc + (q.total || 0), 0);

      const paidQuotes = quotes.filter(q => q.status === 'Pago');
      const totalPaidCount = paidQuotes.length;
      const totalPaidValue = paidQuotes.reduce((acc, q) => acc + (q.total || 0), 0);

      const ticketMedio = totalApprovedCount > 0 ? totalApprovedValue / totalApprovedCount : 0;

      const uniquePlates = new Set(approvedQuotes.map(q => q.veiculoPlaca).filter(Boolean));
      const totalVehiclesCount = uniquePlates.size;

      // Cards Metrics
      const totalQuotes = quotes.length;
      const veiculosAtendidos = uniquePlates.size;

      // SLA calculations
      let totalToApproveTime = 0;
      let countToApprove = 0;
      let totalToExecuteTime = 0;
      let countToExecute = 0;
      let totalToAttendTime = 0;
      let countToAttend = 0;

      quotes.forEach(q => {
        const createDate = new Date(q.createdAt).getTime();
        let approveDate: number | null = null;
        let completeDate: number | null = null;

        q.history.forEach((h: any) => {
          let details: any = {};
          try {
            if (h.details) details = JSON.parse(h.details);
          } catch (_) {}

          const newStatus = details.para || '';
          const hDate = new Date(h.createdAt).getTime();

          if (
            newStatus === 'Aprovado' ||
            newStatus === 'Aguardando Pagamento' ||
            newStatus === 'Emitir Nota Fiscal' ||
            newStatus === 'Pago'
          ) {
            if (!approveDate || hDate < approveDate) {
              approveDate = hDate;
            }
          }

          if (newStatus === 'Emitir Nota Fiscal' || newStatus === 'Pago') {
            if (!completeDate || hDate < completeDate) {
              completeDate = hDate;
            }
          }
        });

        if (approveDate) {
          totalToApproveTime += (approveDate - createDate);
          countToApprove++;
        }

        if (approveDate && completeDate && completeDate >= approveDate) {
          totalToExecuteTime += (completeDate - approveDate);
          countToExecute++;
        }

        if (completeDate) {
          totalToAttendTime += (completeDate - createDate);
          countToAttend++;
        }
      });

      const avgApprovalTimeHours = countToApprove > 0 ? (totalToApproveTime / countToApprove) / (1000 * 60 * 60) : 0;
      const avgExecutionTimeHours = countToExecute > 0 ? (totalToExecuteTime / countToExecute) / (1000 * 60 * 60) : 0;
      const avgAttendTimeHours = countToAttend > 0 ? (totalToAttendTime / countToAttend) / (1000 * 60 * 60) : 0;

      // Main Chart: Monthly Billing (Last 12 Months)
      const currentDate = new Date();
      const monthlyBilling = Array.from({ length: 12 }, (_, i) => {
        const d = new Date(currentDate.getFullYear(), currentDate.getMonth() - 11 + i, 1);
        return {
          month: ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'][d.getMonth()],
          year: d.getFullYear(),
          valorPago: 0,
          qtdServicos: 0,
          percentualComparativo: 0
        };
      });

      quotes.forEach(q => {
        const qDate = new Date(q.createdAt);
        const isApproved = approvedStatuses.includes(q.status);
        const isPaid = q.status === 'Pago';

        const bucket = monthlyBilling.find(b => 
          b.month === ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'][qDate.getMonth()] && 
          b.year === qDate.getFullYear()
        );

        if (bucket) {
          if (isPaid) {
            bucket.valorPago += q.total || 0;
          }

          if (isApproved) {
            const serviceItems = q.items.filter(item => item.tipo !== 'Peça');
            const totalQty = serviceItems.reduce((acc, item) => acc + item.quantidade, 0);
            bucket.qtdServicos += totalQty > 0 ? totalQty : 1;
          }
        }
      });

      for (let i = 0; i < 12; i++) {
        const currentPaid = monthlyBilling[i].valorPago;
        const prevPaid = i > 0 ? monthlyBilling[i - 1].valorPago : 0;
        if (i > 0) {
          monthlyBilling[i].percentualComparativo = prevPaid > 0
            ? ((currentPaid - prevPaid) / prevPaid) * 100
            : currentPaid > 0 ? 100 : 0;
        }
      }

      // Group Client rankings & Grid data (deduplicating by name/CNPJ)
      const clientMap: Record<string, { clientId: string, name: string, totalPaid: number, countOS: number, uniqueVehicles: Set<string>, countQuotes: number, countApproved: number }> = {};

      quotes.forEach(q => {
        const clientId = q.clientId;
        const clientName = q.client?.nome || 'Cliente não identificado';
        const clientCnpj = q.client?.cnpj ? q.client.cnpj.trim().replace(/\D/g, '') : '';
        const groupKey = clientCnpj ? `cnpj_${clientCnpj}` : `nome_${clientName.trim().toLowerCase()}`;

        const isApproved = approvedStatuses.includes(q.status);
        const isPaid = q.status === 'Pago';

        if (!clientMap[groupKey]) {
          clientMap[groupKey] = {
            clientId: clientId, // store the first seen id
            name: clientName,
            totalPaid: 0,
            countOS: 0,
            uniqueVehicles: new Set(),
            countQuotes: 0,
            countApproved: 0
          };
        }

        clientMap[groupKey].countQuotes++;
        if (isApproved) {
          clientMap[groupKey].countApproved++;
          if (q.veiculoPlaca) {
            clientMap[groupKey].uniqueVehicles.add(q.veiculoPlaca.toUpperCase().trim());
          }
          clientMap[groupKey].countOS++;
        }

        if (isPaid) {
          clientMap[groupKey].totalPaid += q.total;
        }
      });

      const clientRanking = Object.values(clientMap)
        .map((data) => ({
          clientId: data.clientId,
          name: data.name,
          veiculosAtendidos: data.uniqueVehicles.size,
          orcamentos: data.countQuotes,
          aprovados: data.countApproved,
          valorPago: data.totalPaid,
          ticketMedio: data.countApproved > 0 ? data.totalPaid / data.countApproved : 0
        }))
        .sort((a, b) => b.valorPago - a.valorPago);

      const topClients = clientRanking.map(c => ({
        clientId: c.clientId,
        name: c.name,
        totalPaid: c.valorPago,
        countOS: c.aprovados
      })).slice(0, 10);

      // Grid de Serviços
      const servicesGrid = quotes.map(q => {
        const servicosList = q.items
          .filter(item => item.tipo !== 'Peça')
          .map(item => item.descricao)
          .join(', ');

        return {
          id: q.id,
          os: q.numeroOrcamento,
          cliente: q.client?.nome || 'N/A',
          oficina: q.oficina?.nome || 'N/A',
          veiculo: `${q.veiculoMarca || ''} ${q.veiculoModelo || ''} (${q.veiculoPlaca || 'N/A'})`.trim(),
          servico: servicosList || 'Apenas Peças/Outros',
          valor: q.total,
          status: q.status,
          data: q.createdAt
        };
      });

      // Strategic indicators
      // 1. Cliente que mais gera receita
      const topClientData = clientRanking[0];
      const clienteMaisReceita = topClientData ? { name: topClientData.name, value: topClientData.valorPago } : null;

      // 2. Total de Peças vs Serviços
      const serviceTypes: Record<string, { count: number, total: number }> = {
        'Peças': { count: 0, total: 0 },
        'Serviços': { count: 0, total: 0 }
      };

      quotes.forEach(q => {
        const isApproved = approvedStatuses.includes(q.status);
        if (isApproved) {
          q.items.forEach(item => {
            const group = item.tipo === 'Peça' ? 'Peças' : 'Serviços';
            serviceTypes[group].count += item.quantidade;
            serviceTypes[group].total += item.valorTotal;
          });
        }
      });
      const rankedServices = [
        { descricao: 'Peças', quantidade: serviceTypes['Peças'].count, valorTotal: serviceTypes['Peças'].total },
        { descricao: 'Serviços', quantidade: serviceTypes['Serviços'].count, valorTotal: serviceTypes['Serviços'].total }
      ].filter(r => r.quantidade > 0).sort((a, b) => b.valorTotal - a.valorTotal);
      const topService = rankedServices[0] ? { name: rankedServices[0].descricao, value: rankedServices[0].quantidade } : null;

      // 3. Mecânico com mais atendimentos & produtividade
      const mechanicFrequency: Record<string, { name: string, count: number, totalExecuteTime: number, countExecuted: number, totalPago: number }> = {};
      quotes.forEach(q => {
        if (q.mecanicoId) {
          const isApproved = approvedStatuses.includes(q.status);
          const isPaid = q.status === 'Pago';
          
          if (isApproved) {
            const name = q.mecanico?.nome || 'Mecânico não nomeado';
            if (!mechanicFrequency[q.mecanicoId]) {
              mechanicFrequency[q.mecanicoId] = { name, count: 0, totalExecuteTime: 0, countExecuted: 0, totalPago: 0 };
            }
            mechanicFrequency[q.mecanicoId].count++;

            if (isPaid) {
              mechanicFrequency[q.mecanicoId].totalPago += q.total || 0;
            }

            const createDate = new Date(q.createdAt).getTime();
            let approveDate: number | null = null;
            let completeDate: number | null = null;

            q.history.forEach((h: any) => {
              let details: any = {};
              try { if (h.details) details = JSON.parse(h.details); } catch (_) {}
              const newStatus = details.para || '';
              const hDate = new Date(h.createdAt).getTime();
              if (newStatus === 'Aprovado' || newStatus === 'Aguardando Pagamento' || newStatus === 'Emitir Nota Fiscal' || newStatus === 'Pago') {
                if (!approveDate || hDate < approveDate) approveDate = hDate;
              }
              if (newStatus === 'Emitir Nota Fiscal' || newStatus === 'Pago') {
                if (!completeDate || hDate < completeDate) completeDate = hDate;
              }
            });

            if (approveDate && completeDate && completeDate >= approveDate) {
              mechanicFrequency[q.mecanicoId].totalExecuteTime += (completeDate - approveDate);
              mechanicFrequency[q.mecanicoId].countExecuted++;
            }
          }
        }
      });
      const rankedMechanics = Object.entries(mechanicFrequency)
        .map(([id, data]) => ({
          id,
          name: data.name,
          atendimentos: data.count,
          valorFaturado: data.totalPago,
          ticketMedio: data.count > 0 ? data.totalPago / data.count : 0,
          tempoMedioExecucaoHoras: data.countExecuted > 0 ? (data.totalExecuteTime / data.countExecuted) / (1000 * 60 * 60) : 0
        }))
        .sort((a, b) => b.valorFaturado - a.valorFaturado);
      const topMechanic = rankedMechanics[0] ? { name: rankedMechanics[0].name, value: rankedMechanics[0].atendimentos } : null;

      // 4. Conversion Rate & Accumulated year faturamento
      const conversionRate = totalQuotes > 0 ? (totalApprovedCount / totalQuotes) * 100 : 0;

      // Accumulated year faturamento
      const faturamentoAcumuladoAno = monthlyBilling.reduce((acc, m) => acc + m.valorPago, 0);

      // Faturamento and Ticket Médio per month (for comparison)
      const faturamentoMesAtual = monthlyBilling[11]?.valorPago || 0;
      const faturamentoMesAnterior = monthlyBilling[10]?.valorPago || 0;

      return res.json({
        totalQuotes,
        totalApproved: totalApprovedValue,
        totalPago: totalPaidValue,
        ticketMedio,
        veiculosAtendidos,
        tempoMedioAtendimento: avgAttendTimeHours,
        tempoMedioAprovacao: avgApprovalTimeHours,
        tempoMedioExecucao: avgExecutionTimeHours,
        taxaConversao: conversionRate,
        faturamentoAcumuladoAno,
        monthlyBilling,
        topClients,
        clientsGrid: clientRanking,
        servicesGrid,
        strategicIndicators: {
          clienteMaisReceita,
          servicoMaisVendido: topService,
          mecanicoMaisAtendimentos: topMechanic,
          tempoMedioAprovacao: avgApprovalTimeHours,
          tempoMedioExecucao: avgExecutionTimeHours,
          taxaConversao: conversionRate,
          faturamentoAcumuladoAno,
          topClients,
          topServices: rankedServices.slice(0, 10),
          topMechanics: rankedMechanics,
          faturamentoMesAtual,
          faturamentoMesAnterior
        }
      });
    } catch (error) {
      console.error('Error in quote.getWorkshopDashboardStats:', error);
      return res.status(500).json({ error: 'Internal server error generating workshop stats' });

    }
  }
};
