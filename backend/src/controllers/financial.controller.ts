import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';

// Utility to parse YYYY-MM-DD strings as local dates without timezone shift
function parseLocalDate(val: string): Date {
  const [year, month, day] = val.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}
import { prisma } from '../lib/prisma';
import { z } from 'zod';
import { receivableBloqueadoParaExclusao, syncFromReceivable } from '../services/parcelamento.service';

/** Parcela de parcelamento acompanha a conta a receber (falha aqui não desfaz a baixa). */
async function syncParcelamento(receivableId: string, userName: string) {
  try {
    await syncFromReceivable(receivableId, { userName });
  } catch (e) {
    console.error(`[Parcelamento] Falha ao sincronizar a parcela da conta ${receivableId}:`, e);
  }
}

const attachmentSchema = z.object({
  fileName: z.string(),
  fileType: z.string(),
  fileUrl: z.string(),
});

const createPayableSchema = z.object({
  companyId: z.string(),
  fornecedor: z.string(),
  categoria: z.string(),
  centroCusto: z.string(),
  descricao: z.string(),
  valor: z.number().positive(),
  dataEmissao: z.string().transform((val) => {
    const [year, month, day] = val.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day));
  }),
  vencimento: z.string().transform((val) => {
    const [year, month, day] = val.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day));
  }),
  dataPagamento: z.string().optional().nullable().transform((val) => val ? new Date(val) : null),
  formaPagamento: z.string(),
  responsavel: z.string().optional(),
  observacoes: z.string().optional().nullable(),
  status: z.string().default('PENDENTE'),

  recorrente: z.boolean().default(false),
  tipoRecorrencia: z.string().optional().nullable(),
  quantidadeParcelas: z.number().optional().nullable(),
  pagamentoAutomatico: z.boolean().default(false),
  attachments: z.array(attachmentSchema).optional(),
  linkedQuotes: z.array(z.object({
    quoteId: z.string(),
    valorVinculado: z.number().positive()
  })).optional(),
});

const createReceivableSchema = z.object({
  companyId: z.string(),
  cliente: z.string(),
  origem_tipo: z.string().optional().nullable(),
  origem_id: z.string().optional().nullable(),
  categoria: z.string(),
  descricao: z.string(),
  valor: z.number().positive(),
  dataEmissao: z.string().transform((val) => new Date(val)),
  vencimento: z.string().transform((val) => new Date(val)),
  dataRecebimento: z.string().optional().nullable().transform((val) => val ? new Date(val) : null),
  formaRecebimento: z.string(),
  responsavel: z.string().optional(),
  observacoes: z.string().optional().nullable(),
  numeroEmpenho: z.string().optional().nullable(),
  status: z.string().default('PENDENTE'),
  quoteId: z.string().optional().nullable(),
  attachments: z.array(attachmentSchema).optional(),
  linkedQuotes: z.array(z.object({
    quoteId: z.string(),
    valorVinculado: z.number().min(0)
  })).optional(),
});

function calculateDueDate(baseDate: Date, type: string, index: number): Date {
  const date = new Date(baseDate.getTime());
  switch (type) {
    case 'DIARIA':
      date.setDate(date.getDate() + index);
      break;
    case 'SEMANAL':
      date.setDate(date.getDate() + index * 7);
      break;
    case 'QUINZENAL':
      date.setDate(date.getDate() + index * 15);
      break;
    case 'BIMESTRAL':
      date.setMonth(date.getMonth() + index * 2);
      break;
    case 'TRIMESTRAL':
      date.setMonth(date.getMonth() + index * 3);
      break;
    case 'SEMESTRAL':
      date.setMonth(date.getMonth() + index * 6);
      break;
    case 'ANUAL':
      date.setFullYear(date.getFullYear() + index);
      break;
    case 'MENSAL':
    default:
      date.setMonth(date.getMonth() + index);
      break;
  }
  return date;
}

export const FinancialController = {
  // 1. Dashboard Financeiro
  async getDashboardStats(req: Request, res: Response) {
    try {
      const { companyId, startDate, endDate } = req.query as any;

      const filterPayable: any = {};
      const filterReceivable: any = {};

      if (companyId) {
        filterPayable.companyId = companyId;
        filterReceivable.companyId = companyId;
      }

      if (startDate || endDate) {
        filterPayable.vencimento = {};
        filterReceivable.vencimento = {};
        if (startDate) {
          filterPayable.vencimento.gte = new Date(startDate);
          filterReceivable.vencimento.gte = new Date(startDate);
        }
        if (endDate) {
          filterPayable.vencimento.lte = new Date(endDate);
          filterReceivable.vencimento.lte = new Date(endDate);
        }
      }

      const payables = await prisma.financialPayable.findMany({
        where: filterPayable,
      });

      const receivables = await prisma.financialReceivable.findMany({
        where: filterReceivable,
        include: {
          quote: {
            include: {
              plataformaGestao: true,
            },
          },
        },
      });

      // Cálculo de KPIs Básicos
      const totalContasPagar = payables.reduce((sum, p) => sum + p.valor, 0);
      const totalContasReceber = receivables.reduce((sum, r) => sum + r.valor, 0);
      const despesasPagas = payables.filter(p => p.status === 'PAGA').reduce((sum, p) => sum + p.valor, 0);
      const despesasPendentes = payables.filter(p => p.status === 'PENDENTE' || p.status === 'EM ANÁLISE').reduce((sum, p) => sum + p.valor, 0);
      const recebimentosRealizados = receivables.filter(r => r.status === 'RECEBIDA').reduce((sum, r) => sum + r.valor, 0);
      const recebimentosPendentes = receivables.filter(r => r.status === 'PENDENTE' || r.status === 'EM ANÁLISE').reduce((sum, r) => sum + r.valor, 0);

      // Saldo Financeiro Líquido Realizado (Recebidos - Pagos)
      const saldoLiquido = recebimentosRealizados - despesasPagas;
      const totalMovimentado = despesasPagas + recebimentosRealizados;

      // Alertas e previsão de vencimento
      const hoje = new Date();
      const contasVencidas = [
        ...payables.filter(p => p.status === 'PENDENTE' && p.vencimento < hoje),
        ...receivables.filter(r => r.status === 'PENDENTE' && r.vencimento < hoje)
      ].length;

      // Agrupamentos e Gráficos
      // A) Despesas por categoria
      const despesasPorCategoria: Record<string, number> = {};
      payables.forEach(p => {
        despesasPorCategoria[p.categoria] = (despesasPorCategoria[p.categoria] || 0) + p.valor;
      });

      // B) Receitas por categoria
      const receitasPorCategoria: Record<string, number> = {};
      receivables.forEach(r => {
        receitasPorCategoria[r.categoria] = (receitasPorCategoria[r.categoria] || 0) + r.valor;
      });

      // C) Contas por status
      const contasPorStatus: Record<string, number> = {};
      payables.forEach(p => {
        contasPorStatus[p.status] = (contasPorStatus[p.status] || 0) + 1;
      });
      receivables.forEach(r => {
        contasPorStatus[r.status] = (contasPorStatus[r.status] || 0) + 1;
      });

      // D) Fluxo de caixa mensal (dos últimos 6 meses até os próximos 3 meses)
      const fluxoMensal: Record<string, { receitas: number; despesas: number; saldo: number }> = {};
      const meses = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

      const fillMonthBucket = (date: Date, valor: number, type: 'receita' | 'despesa') => {
        const key = `${meses[date.getMonth()]}/${date.getFullYear()}`;
        if (!fluxoMensal[key]) {
          fluxoMensal[key] = { receitas: 0, despesas: 0, saldo: 0 };
        }
        if (type === 'receita') {
          fluxoMensal[key].receitas += valor;
        } else {
          fluxoMensal[key].despesas += valor;
        }
        fluxoMensal[key].saldo = fluxoMensal[key].receitas - fluxoMensal[key].despesas;
      };

      payables.forEach(p => fillMonthBucket(p.vencimento, p.valor, 'despesa'));
      receivables.forEach(r => fillMonthBucket(r.vencimento, r.valor, 'receita'));

      // E) Contas por empresa
      const contasPorEmpresa: Record<string, { pagar: number; receber: number }> = {};
      const companies = await prisma.company.findMany({ select: { id: true, nomeFantasia: true, razaoSocial: true } });
      const companyMap = new Map(companies.map(c => [c.id, c.nomeFantasia || c.razaoSocial]));

      payables.forEach(p => {
        const name = companyMap.get(p.companyId) || 'Outra';
        if (!contasPorEmpresa[name]) contasPorEmpresa[name] = { pagar: 0, receber: 0 };
        contasPorEmpresa[name].pagar += p.valor;
      });
      receivables.forEach(r => {
        const name = companyMap.get(r.companyId) || 'Outra';
        if (!contasPorEmpresa[name]) contasPorEmpresa[name] = { pagar: 0, receber: 0 };
        contasPorEmpresa[name].receber += r.valor;
      });

      // F) Contas por centro de custo
      const contasPorCentroCusto: Record<string, number> = {};
      payables.forEach(p => {
        const center = p.centroCusto || 'Geral';
        contasPorCentroCusto[center] = (contasPorCentroCusto[center] || 0) + p.valor;
      });

      // G) Receita por plataforma de gestão
      const receitaPorPlataforma: Record<string, number> = {};
      receivables.forEach(r => {
        const platformName = r.quote?.plataformaGestao?.nomeFantasia || 'Sem plataforma';
        receitaPorPlataforma[platformName] = (receitaPorPlataforma[platformName] || 0) + r.valor;
      });

      return res.json({
        kpis: {
          totalContasPagar,
          totalContasReceber,
          despesasPagas,
          despesasPendentes,
          recebimentosRealizados,
          recebimentosPendentes,
          saldoLiquido,
          totalMovimentado,
          contasVencidas,
          totalLancamentos: payables.length + receivables.length
        },
        graficos: {
          despesasPorCategoria,
          receitasPorCategoria,
          contasPorStatus,
          contasPorEmpresa,
          contasPorCentroCusto,
          fluxoMensal,
          receitaPorPlataforma
        }
      });
    } catch (error) {
      console.error('Error in getDashboardStats:', error);
      return res.status(500).json({ error: 'Erro ao gerar dashboard financeiro' });
    }
  },

  async getApprovedQuotes(req: Request, res: Response) {
    try {
      const { type } = req.query as any;
      const approvedQuotes = await prisma.quote.findMany({
        where: {
          status: {
            in: ['Pago', 'PAGO', 'Emitir Nota Fiscal', 'EMITIR NOTA FISCAL', 'Emitido Nota Fiscal', 'EMITIDO NOTA FISCAL']
          }
        },
        include: {
          client: true,
          oficina: true,
          items: true,
          linkedPayables: {
            include: {
              payable: true
            }
          },
          linkedReceivables: {
            include: {
              receivable: true
            }
          }
        }
      });

      const approvedTowingQuotes = await prisma.towingQuote.findMany({
        where: {
          status: {
            in: ['Pago', 'PAGO', 'Emitir Nota Fiscal', 'EMITIR NOTA FISCAL', 'Emitido Nota Fiscal', 'EMITIDO NOTA FISCAL']
          }
        },
        include: {
          client: true,
          linkedPayables: {
            include: {
              payable: true
            }
          },
          linkedReceivables: {
            include: {
              receivable: true
            }
          }
        }
      });

      const resultQuotes = approvedQuotes.map(quote => {
        // Calcular o total já utilizado
        const totalUtilizado = type === 'receivable'
          ? quote.linkedReceivables
            .filter(link => link.receivable.status !== 'CANCELADA' && link.receivable.status !== 'REPROVADA')
            .reduce((sum, link) => sum + link.valorVinculado, 0)
          : quote.linkedPayables
            .filter(link => link.payable.status !== 'CANCELADA' && link.payable.status !== 'REPROVADA')
            .reduce((sum, link) => sum + link.valorVinculado, 0);

        const saldoDisponivel = Math.max(0, quote.total - totalUtilizado);
        const statusFinanceiro = saldoDisponivel === 0 ? 'Consumido' : (totalUtilizado > 0 ? 'Parcialmente Consumido' : 'Disponível');

        return {
          id: quote.id,
          tipo: 'Oficina',
          numeroOrcamento: quote.numeroOrcamento,
          numeroFormatado: `ORC-${quote.numeroOrcamento.toString().padStart(6, '0')}`,
          client: {
            id: quote.client.id,
            nome: quote.client.nome,
            empresa: quote.client.empresa || ''
          },
          clientName: quote.client.nome,
          empresa: quote.client.empresa || '',
          total: quote.total,
          totalUtilizado,
          saldoDisponivel,
          statusFinanceiro,
          status: quote.status,
          oficinaId: quote.oficinaId,
          oficina: quote.oficina,
          osExterna: quote.osExterna,
          veiculoMarca: quote.veiculoMarca,
          veiculoModelo: quote.veiculoModelo,
          veiculoAno: quote.veiculoAno,
          veiculoPlaca: quote.veiculoPlaca,
          veiculoPrefixo: quote.veiculoPrefixo,
          veiculoAnoFabricacao: quote.veiculoAnoFabricacao,
          veiculoAnoModelo: quote.veiculoAnoModelo,
          veiculoChassi: quote.veiculoChassi,
          veiculoRenavam: quote.veiculoRenavam,
          veiculoFrota: quote.veiculoFrota,
          veiculoSubfrota: quote.veiculoSubfrota,
          veiculoHodometro: quote.veiculoHodometro,
          veiculoTipo: quote.veiculoTipo,
          notaFiscalDescricao: quote.notaFiscalDescricao,
          items: quote.items
        };
      });

      const resultTowing = approvedTowingQuotes.map(quote => {
        const totalUtilizado = type === 'receivable'
          ? quote.linkedReceivables
            .filter(link => link.receivable.status !== 'CANCELADA' && link.receivable.status !== 'REPROVADA')
            .reduce((sum, link) => sum + link.valorVinculado, 0)
          : quote.linkedPayables
            .filter(link => link.payable.status !== 'CANCELADA' && link.payable.status !== 'REPROVADA')
            .reduce((sum, link) => sum + link.valorVinculado, 0);

        const saldoDisponivel = Math.max(0, quote.valorTotal - totalUtilizado);
        const statusFinanceiro = saldoDisponivel === 0 ? 'Consumido' : (totalUtilizado > 0 ? 'Parcialmente Consumido' : 'Disponível');

        return {
          id: quote.id,
          tipo: 'Guincho',
          numeroOrcamento: quote.numeroOrcamento,
          numeroFormatado: quote.numeroFormatado || `GUI-${quote.numeroOrcamento.toString().padStart(6, '0')}`,
          client: quote.client ? {
            id: quote.client.id,
            nome: quote.client.nome,
            empresa: quote.client.empresa || ''
          } : {
            id: 'avulso',
            nome: quote.clienteNome || 'Cliente Avulso',
            empresa: quote.clienteEmpresa || ''
          },
          clientName: quote.client?.nome || quote.clienteNome || 'Cliente Avulso',
          empresa: quote.client?.empresa || quote.clienteEmpresa || '',
          total: quote.valorTotal,
          totalUtilizado,
          saldoDisponivel,
          statusFinanceiro,
          status: quote.status,
          oficinaId: null,
          oficina: null,
          osExterna: null,
          veiculoMarca: quote.veiculoMarca,
          veiculoModelo: quote.veiculoModelo,
          veiculoAno: quote.veiculoAno,
          veiculoPlaca: quote.veiculoPlaca,
          items: []
        };
      });

      const result = [...resultQuotes, ...resultTowing].sort((a, b) => b.numeroOrcamento - a.numeroOrcamento);

      return res.json(result);
    } catch (error) {
      console.error('Error fetching approved quotes:', error);
      return res.status(500).json({ error: 'Erro ao buscar orçamentos aprovados' });
    }
  },

  // 2. Contas a Pagar
  async listPayables(req: Request, res: Response) {
    try {
      const { companyId, status, category, costCenter, search, startDate, endDate, clientId, page = 1, limit = 10 } = req.query as any;

      const whereClause: any = {};
      // Cliente: despesas vinculadas a orçamentos desse cliente
      if (clientId) whereClause.AND = [{ linkedQuotes: { some: { quote: { clientId: String(clientId) } } } }];

      if (companyId) whereClause.companyId = companyId as string;
      if (status) {
        const statusStr = status as string;
        if (statusStr.includes(',')) {
          whereClause.status = { in: statusStr.split(',') };
        } else {
          whereClause.status = statusStr;
        }
      }
      if (category) whereClause.categoria = category as string;
      if (costCenter) whereClause.centroCusto = costCenter as string;
      if (req.query.quoteId) {
        whereClause.linkedQuotes = {
          some: {
            quoteId: req.query.quoteId as string
          }
        };
      }
      if (search) {
        whereClause.OR = [
          { fornecedor: { contains: search as string, mode: 'insensitive' } },
          { descricao: { contains: search as string, mode: 'insensitive' } },
          { responsavel: { contains: search as string, mode: 'insensitive' } },
        ];
      }

      if (startDate || endDate) {
        whereClause.vencimento = {};
        if (startDate) {
          whereClause.vencimento.gte = new Date(startDate);
        }
        if (endDate) {
          const end = new Date(endDate);
          end.setUTCHours(23, 59, 59, 999);
          whereClause.vencimento.lte = end;
        }
      }

      const skip = (Number(page) - 1) * Number(limit);

      const [payables, totalCount] = await prisma.$transaction([
        prisma.financialPayable.findMany({
          where: whereClause,
          include: {
            company: true,
            attachments: true,
            linkedQuotes: {
              include: {
                quote: {
                  include: {
                    client: true,
                    oficina: true,
                    items: true
                  }
                }
              }
            }
          },
          orderBy: { vencimento: 'asc' },
          skip,
          take: Number(limit)
        }),
        prisma.financialPayable.count({ where: whereClause })
      ]);

      return res.json({ payables, totalCount, page: Number(page), limit: Number(limit) });
    } catch (error) {
      console.error('Error listing payables:', error);
      return res.status(500).json({ error: 'Erro ao buscar contas a pagar' });
    }
  },

  async createPayable(req: Request, res: Response) {
    try {
      const body = createPayableSchema.parse(req.body);

      // Validar saldos dos orçamentos se houver vinculação
      if (body.linkedQuotes && body.linkedQuotes.length > 0) {
        for (const link of body.linkedQuotes) {
          let quote: any = await prisma.quote.findUnique({
            where: { id: link.quoteId },
            include: {
              linkedPayables: {
                include: { payable: true }
              }
            }
          });

          let isTowing = false;
          if (!quote) {
            quote = await prisma.towingQuote.findUnique({
              where: { id: link.quoteId },
              include: {
                linkedPayables: {
                  include: { payable: true }
                }
              }
            });
            isTowing = true;
          }

          (link as any).isTowing = isTowing;

          if (!quote) {
            return res.status(404).json({ error: `Orçamento de ID ${link.quoteId} não encontrado.` });
          }

          // Calcular o total já utilizado (desconsiderando CANCELADA ou REPROVADA)
          const totalUtilizado = quote.linkedPayables
            .filter((l: any) => l.payable.status !== 'CANCELADA' && l.payable.status !== 'REPROVADA')
            .reduce((sum: number, l: any) => sum + l.valorVinculado, 0);

          const totalOrcamento = isTowing ? quote.valorTotal : quote.total;
          const saldoDisponivel = Math.max(0, totalOrcamento - totalUtilizado);

          if (link.valorVinculado > saldoDisponivel) {
            return res.status(400).json({
              error: `Saldo insuficiente no orçamento #${quote.numeroOrcamento}. Saldo disponível: R$ ${saldoDisponivel.toFixed(2)}, tentou lançar: R$ ${link.valorVinculado.toFixed(2)}.`
            });
          }
        }
      }

      const createdPayables = [];

      const installments = body.recorrente && body.quantidadeParcelas ? body.quantidadeParcelas : 1;

      // Obter nome de usuário logado
      const executor = req.headers['x-user-email'] as string || 'Usuário';
      const userId = (req as any).userId;
      const creatorUser = userId ? await prisma.user.findUnique({
        where: { id: userId },
        select: { name: true }
      }) : null;
      const responsavelNome = creatorUser?.name || executor || 'Sistema';

      let actualParentId = '';

      for (let i = 0; i < installments; i++) {
        const dueDate = calculateDueDate(body.vencimento, body.tipoRecorrencia || 'MENSAL', i);
        const issueDate = calculateDueDate(body.dataEmissao, body.tipoRecorrencia || 'MENSAL', i);

        // Se pagamento automático está ativo e a conta deve ser salva como paga
        let finalStatus = body.status;
        let payDate = body.dataPagamento;
        if (body.pagamentoAutomatico && body.status === 'APROVADA') {
          finalStatus = 'PAGA';
          payDate = payDate || new Date();
        }

        const payable = await prisma.financialPayable.create({
          data: {
            companyId: body.companyId,
            fornecedor: body.fornecedor,
            categoria: body.categoria,
            centroCusto: body.centroCusto,
            descricao: `${body.descricao}${body.recorrente ? ` (${i + 1}/${installments})` : ''}`,
            valor: body.valor,
            dataEmissao: issueDate,
            vencimento: dueDate,
            dataPagamento: payDate,
            formaPagamento: body.formaPagamento,
            responsavel: responsavelNome,
            observacoes: body.observacoes,
            status: finalStatus,
            recorrente: body.recorrente,
            tipoRecorrencia: body.tipoRecorrencia,
            quantidadeParcelas: body.quantidadeParcelas,
            parcelaAtual: i + 1,
            pagamentoAutomatico: body.pagamentoAutomatico,
            parentRecurrenceId: i === 0 ? undefined : actualParentId,
            responsavel_lancamento_id: userId || null,
            responsavel_lancamento_nome: responsavelNome,
            data_criacao: new Date(),
            attachments: {
              create: body.attachments?.map(att => ({
                fileName: att.fileName,
                fileType: att.fileType,
                fileUrl: att.fileUrl,
              })) || [],
            },
            linkedQuotes: body.linkedQuotes && body.linkedQuotes.length > 0 ? {
              create: body.linkedQuotes.map((l: any) => ({
                quoteId: l.isTowing ? null : l.quoteId,
                towingQuoteId: l.isTowing ? l.quoteId : null,
                valorVinculado: l.valorVinculado
              }))
            } : undefined,
          },
        });

        if (i === 0 && body.recorrente) {
          actualParentId = payable.id;
          // Atualiza a primeira para guardar o ID agrupador
          await prisma.financialPayable.update({
            where: { id: payable.id },
            data: { parentRecurrenceId: actualParentId }
          });
        }

        const quoteNumbers = [];
        if (body.linkedQuotes && body.linkedQuotes.length > 0) {
          for (const l of body.linkedQuotes as any[]) {
            if (l.isTowing) {
              const qRecord = await prisma.towingQuote.findUnique({ where: { id: l.quoteId }, select: { numeroOrcamento: true } });
              if (qRecord) quoteNumbers.push(qRecord.numeroOrcamento);
            } else {
              const qRecord = await prisma.quote.findUnique({ where: { id: l.quoteId }, select: { numeroOrcamento: true } });
              if (qRecord) quoteNumbers.push(qRecord.numeroOrcamento);
            }
          }
        }
        const origemText = quoteNumbers.length > 0
          ? `Orçamento #${quoteNumbers.join(', #')}`
          : 'Lançamento Manual';

        const auditChanges = [
          `Data/Hora: ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`,
          `Usuário: ${responsavelNome}`,
          `Operação: Criação de Conta a Pagar`,
          `Origem: ${origemText}`,
          `Valor: R$ ${body.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        ].join('\n');

        // Criar log de auditoria
        await prisma.financialAudit.create({
          data: {
            payableId: payable.id,
            action: 'CREATE',
            newStatus: finalStatus,
            user: responsavelNome,
            changes: auditChanges,
          }
        });

        createdPayables.push(payable);
      }

      return res.status(201).json(createdPayables[0]);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: (error as any).errors || error.message });
      }
      console.error('Error creating payable:', error);
      return res.status(500).json({ error: 'Erro ao criar lançamento de conta a pagar' });
    }
  },

  async updatePayable(req: Request, res: Response) {
    try {
      const id = req.params.id as string;
      const { editMode, ...updateFields } = req.body; // editMode: 'CURRENT' ou 'SEQUENCE'

      const executor = req.headers['x-user-email'] as string || 'Usuário';

      const original = await prisma.financialPayable.findUnique({
        where: { id },
      });

      if (!original) {
        return res.status(404).json({ error: 'Lançamento não encontrado' });
      }

      // Validar saldos dos orçamentos se houver vinculação no update
      if (updateFields.linkedQuotes !== undefined) {
        if (updateFields.linkedQuotes && updateFields.linkedQuotes.length > 0) {
          for (const link of updateFields.linkedQuotes) {
            let quote: any = await prisma.quote.findUnique({
              where: { id: link.quoteId },
              include: {
                linkedPayables: {
                  include: { payable: true }
                }
              }
            });

            let isTowing = false;
            if (!quote) {
              quote = await prisma.towingQuote.findUnique({
                where: { id: link.quoteId },
                include: {
                  linkedPayables: {
                    include: { payable: true }
                  }
                }
              });
              isTowing = true;
            }

            (link as any).isTowing = isTowing;

            if (!quote) {
              return res.status(404).json({ error: `Orçamento de ID ${link.quoteId} não encontrado.` });
            }

            // Calcular o saldo desconsiderando este payable
            const totalUtilizado = quote.linkedPayables
              .filter((l: any) => l.payable.status !== 'CANCELADA' && l.payable.status !== 'REPROVADA' && l.payableId !== id)
              .reduce((sum: number, l: any) => sum + l.valorVinculado, 0);

            const totalOrcamento = isTowing ? quote.valorTotal : quote.total;
            const saldoDisponivel = Math.max(0, totalOrcamento - totalUtilizado);

            if (link.valorVinculado > saldoDisponivel) {
              return res.status(400).json({
                error: `Saldo insuficiente no orçamento #${quote.numeroOrcamento}. Saldo disponível: R$ ${saldoDisponivel.toFixed(2)}, tentou lançar: R$ ${link.valorVinculado.toFixed(2)}.`
              });
            }
          }
        }

        // Se a validação passou, limpar os links antigos e criar os novos
        await prisma.payableQuoteLink.deleteMany({
          where: { payableId: id }
        });

        if (updateFields.linkedQuotes && updateFields.linkedQuotes.length > 0) {
          await prisma.payableQuoteLink.createMany({
            data: updateFields.linkedQuotes.map((l: any) => ({
              payableId: id,
              quoteId: l.isTowing ? null : l.quoteId,
              towingQuoteId: l.isTowing ? l.quoteId : null,
              valorVinculado: Number(l.valorVinculado)
            }))
          });
        }
      }

      const updateData: any = {
        fornecedor: updateFields.fornecedor,
        categoria: updateFields.categoria,
        centroCusto: updateFields.centroCusto,
        descricao: updateFields.descricao,
        valor: updateFields.valor ? Number(updateFields.valor) : undefined,
        dataEmissao: updateFields.dataEmissao ? parseLocalDate(updateFields.dataEmissao) : undefined,
        vencimento: updateFields.vencimento ? parseLocalDate(updateFields.vencimento) : undefined,
        dataPagamento: updateFields.dataPagamento ? new Date(updateFields.dataPagamento) : null,
        formaPagamento: updateFields.formaPagamento,
        responsavel: updateFields.responsavel,
        observacoes: updateFields.observacoes,
        status: updateFields.status,
      };

      if (updateFields.attachments && Array.isArray(updateFields.attachments)) {
        updateData.attachments = {
          deleteMany: {},
          create: updateFields.attachments.map((att: any) => ({
            fileName: att.fileName,
            fileType: att.fileType,
            fileUrl: att.fileUrl,
          })),
        };
      }

      if (editMode === 'SEQUENCE' && original.parentRecurrenceId) {
        // Atualizar toda a sequência das pendentes futuras
        const related = await prisma.financialPayable.findMany({
          where: {
            parentRecurrenceId: original.parentRecurrenceId,
            status: { in: ['PENDENTE', 'EM ANÁLISE'] },
          }
        });

        for (const item of related) {
          await prisma.financialPayable.update({
            where: { id: item.id },
            data: {
              ...updateData,
              // Mantém as datas calculadas
              dataEmissao: undefined,
              vencimento: undefined,
            }
          });

          await prisma.financialAudit.create({
            data: {
              payableId: item.id,
              action: 'UPDATE_SEQUENCE',
              previousStatus: item.status,
              newStatus: updateFields.status || item.status,
              user: executor,
              changes: 'Atualização da sequência recorrente',
            }
          });
        }
      }

      const updated = await prisma.financialPayable.update({
        where: { id },
        data: updateData,
        include: {
          company: true,
          attachments: true,
          linkedQuotes: {
            include: {
              quote: {
                include: {
                  client: true
                }
              }
            }
          }
        }
      });

      await prisma.financialAudit.create({
        data: {
          payableId: id,
          action: 'UPDATE',
          previousStatus: original.status,
          newStatus: updated.status,
          user: executor,
          changes: `Conta editada (${editMode === 'SEQUENCE' ? 'Toda a sequência' : 'Apenas esta parcela'})`,
        }
      });

      return res.json(updated);
    } catch (error) {
      console.error('Error updating payable:', error);
      return res.status(500).json({ error: 'Erro ao atualizar conta a pagar' });
    }
  },

  async deletePayable(req: Request, res: Response) {
    try {
      const id = req.params.id as string;
      const { deleteMode } = req.query; // 'CURRENT' ou 'SEQUENCE'

      const original = await prisma.financialPayable.findUnique({ 
        where: { id },
        include: { salaryAdvance: true }
      });
      if (!original) {
        return res.status(404).json({ error: 'Lançamento não encontrado' });
      }

      if (deleteMode === 'SEQUENCE' && original.parentRecurrenceId) {
        await prisma.financialPayable.deleteMany({
          where: {
            parentRecurrenceId: original.parentRecurrenceId,
          }
        });
      } else {
        // If there is a linked SalaryAdvance, delete it first
        if (original.salaryAdvance) {
          await prisma.salaryAdvance.delete({ where: { id: original.salaryAdvance.id } });
        }
        await prisma.financialPayable.delete({ where: { id } });
      }

      return res.status(204).send();
    } catch (error) {
      console.error('Error deleting payable:', error);
      return res.status(500).json({ error: 'Erro ao deletar conta a pagar' });
    }
  },

  // 3. Contas a Receber
  async listReceivables(req: Request, res: Response) {
    try {
      const { companyId, status, category, search, startDate, endDate, origemTipo, origemId, clientId, page = 1, limit = 10 } = req.query as any;

      const whereClause: any = {};
      const and: any[] = [];
      if (clientId) {
        // Cliente: origem Cliente, parcelas dos parcelamentos dele e lançamentos ligados a orçamentos dele
        const id = String(clientId);
        and.push({ OR: [
          { origem_tipo: 'CLIENTE', origem_id: id },
          { parcelamentoParcela: { parcelamento: { clientId: id } } },
          { quote: { clientId: id } },
          { linkedQuotes: { some: { quote: { clientId: id } } } },
        ] });
      }

      if (companyId) whereClause.companyId = companyId as string;
      if (status) {
        const statusStr = status as string;
        if (statusStr.includes(',')) {
          whereClause.status = { in: statusStr.split(',') };
        } else {
          whereClause.status = statusStr;
        }
      }
      if (category) whereClause.categoria = category as string;
      if (origemTipo === 'CLIENTE' && origemId) {
        // Cliente: lançamentos de origem Cliente e parcelas dos parcelamentos desse cliente
        and.push({ OR: [
          { origem_tipo: 'CLIENTE', origem_id: origemId as string },
          { parcelamentoParcela: { parcelamento: { clientId: origemId as string } } },
        ] });
      } else {
        if (origemTipo) whereClause.origem_tipo = origemTipo as string;
        if (origemId) whereClause.origem_id = origemId as string;
      }
      if (and.length) whereClause.AND = and;
      if (search) {
        whereClause.OR = [
          { cliente: { contains: search as string, mode: 'insensitive' } },
          { descricao: { contains: search as string, mode: 'insensitive' } },
          { responsavel: { contains: search as string, mode: 'insensitive' } },
        ];
      }

      if (startDate || endDate) {
        whereClause.vencimento = {};
        if (startDate) {
          whereClause.vencimento.gte = new Date(startDate);
        }
        if (endDate) {
          const end = new Date(endDate);
          end.setUTCHours(23, 59, 59, 999);
          whereClause.vencimento.lte = end;
        }
      }

      const skip = (Number(page) - 1) * Number(limit);

      const [receivables, totalCount] = await prisma.$transaction([
        prisma.financialReceivable.findMany({
          where: whereClause,
          include: {
            company: true,
            attachments: true,
            quote: true,
            linkedQuotes: {
              include: {
                quote: {
                  include: {
                    client: true
                  }
                }
              }
            },
            // Parcela de parcelamento: número da parcela, parcelamento e cliente de origem
            parcelamentoParcela: {
              select: {
                numero: true,
                parcelamento: { select: { id: true, numero: true, quantidadeParcelas: true, clientId: true } },
              },
            },
          },
          orderBy: { vencimento: 'asc' },
          skip,
          take: Number(limit)
        }),
        prisma.financialReceivable.count({ where: whereClause })
      ]);

      return res.json({ receivables, totalCount, page: Number(page), limit: Number(limit) });
    } catch (error) {
      console.error('Error listing receivables:', error);
      return res.status(500).json({ error: 'Erro ao buscar contas a receber' });
    }
  },

  async createReceivable(req: Request, res: Response) {
    try {
      const body = createReceivableSchema.parse(req.body);
      const executor = req.headers['x-user-email'] as string || 'Usuário';

      const userId = (req as any).userId;
      const creatorUser = userId ? await prisma.user.findUnique({
        where: { id: userId },
        select: { name: true }
      }) : null;
      const responsavelNome = creatorUser?.name || executor || 'Sistema';

      // Validar saldos dos orçamentos se houver vinculação
      if (body.linkedQuotes && body.linkedQuotes.length > 0) {
        for (const link of body.linkedQuotes) {
          let quote: any = await prisma.quote.findUnique({
            where: { id: link.quoteId },
            include: {
              linkedReceivables: {
                include: { receivable: true }
              }
            }
          });

          let isTowing = false;
          if (!quote) {
            quote = await prisma.towingQuote.findUnique({
              where: { id: link.quoteId },
              include: {
                linkedReceivables: {
                  include: { receivable: true }
                }
              }
            });
            isTowing = true;
          }

          (link as any).isTowing = isTowing;

          if (!quote) {
            return res.status(404).json({ error: `Orçamento de ID ${link.quoteId} não encontrado.` });
          }

          // Calcular o total já utilizado (desconsiderando CANCELADA ou REPROVADA)
          const totalUtilizado = quote.linkedReceivables
            .filter((l: any) => l.receivable.status !== 'CANCELADA' && l.receivable.status !== 'REPROVADA')
            .reduce((sum: number, l: any) => sum + l.valorVinculado, 0);

          const totalOrcamento = isTowing ? quote.valorTotal : quote.total;
          const saldoDisponivel = Math.max(0, totalOrcamento - totalUtilizado);

          if (link.valorVinculado > saldoDisponivel) {
            return res.status(400).json({
              error: `Saldo restante a receber insuficiente no orçamento #${quote.numeroOrcamento}. Saldo restante a receber: R$ ${saldoDisponivel.toFixed(2)}, tentou lançar: R$ ${link.valorVinculado.toFixed(2)}.`
            });
          }
        }
      }

      const receivable = await prisma.financialReceivable.create({
        data: {
          companyId: body.companyId,
          cliente: body.cliente,
          origem_tipo: body.origem_tipo,
          origem_id: body.origem_id,
          categoria: body.categoria,
          descricao: body.descricao,
          valor: body.valor,
          dataEmissao: body.dataEmissao,
          vencimento: body.vencimento,
          dataRecebimento: body.dataRecebimento,
          formaRecebimento: body.formaRecebimento,
          responsavel: responsavelNome,
          observacoes: body.observacoes,
          numeroEmpenho: body.numeroEmpenho,
          status: body.status || 'PENDENTE',
          quoteId: body.quoteId || (body.linkedQuotes && body.linkedQuotes.length > 0 ? body.linkedQuotes[0].quoteId : null),
          responsavel_lancamento_id: userId || null,
          responsavel_lancamento_nome: responsavelNome,
          data_criacao: new Date(),
          attachments: {
            create: body.attachments?.map(att => ({
              fileName: att.fileName,
              fileType: att.fileType,
              fileUrl: att.fileUrl,
            })) || [],
          },
          linkedQuotes: body.linkedQuotes && body.linkedQuotes.length > 0 ? {
            create: body.linkedQuotes.map((l: any) => ({
              quoteId: l.isTowing ? null : l.quoteId,
              towingQuoteId: l.isTowing ? l.quoteId : null,
              valorVinculado: l.valorVinculado
            }))
          } : undefined,
        },
        include: {
          company: true,
          attachments: true,
          linkedQuotes: {
            include: {
              quote: {
                include: {
                  client: true
                }
              }
            }
          }
        }
      });

      const quoteNumbers = [];
      if (body.linkedQuotes && body.linkedQuotes.length > 0) {
        for (const l of body.linkedQuotes as any[]) {
          if (l.isTowing) {
            const qRecord = await prisma.towingQuote.findUnique({ where: { id: l.quoteId }, select: { numeroOrcamento: true } });
            if (qRecord) quoteNumbers.push(qRecord.numeroOrcamento);
          } else {
            const qRecord = await prisma.quote.findUnique({ where: { id: l.quoteId }, select: { numeroOrcamento: true } });
            if (qRecord) quoteNumbers.push(qRecord.numeroOrcamento);
          }
        }
      }
      const origemText = quoteNumbers.length > 0
        ? `Orçamento #${quoteNumbers.join(', #')}`
        : 'Lançamento Manual';

      const auditChanges = [
        `Data/Hora: ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`,
        `Usuário: ${responsavelNome}`,
        `Operação: Criação de Conta a Receber`,
        `Origem: ${origemText}`,
        `Valor: R$ ${body.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      ].join('\n');

      await prisma.financialAudit.create({
        data: {
          receivableId: receivable.id,
          action: 'CREATE',
          newStatus: body.status,
          user: responsavelNome,
          changes: auditChanges,
        }
      });

      return res.status(201).json(receivable);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: (error as any).errors || error.message });
      }
      console.error('Error creating receivable:', error);
      return res.status(500).json({ error: 'Erro ao criar conta a receber' });
    }
  },

  async updateReceivable(req: Request, res: Response) {
    try {
      const id = req.params.id as string;
      const updateFields = req.body;
      const executor = req.headers['x-user-email'] as string || 'Usuário';

      const original = await prisma.financialReceivable.findUnique({ where: { id } });
      if (!original) {
        return res.status(404).json({ error: 'Lançamento não encontrado' });
      }

      // Parcela de parcelamento: valor, origem e vínculos com os orçamentos são do parcelamento
      if (original.origem_tipo === 'PARCELAMENTO') {
        if (updateFields.valor !== undefined && updateFields.valor !== null && updateFields.valor !== '' &&
          Math.round(Number(updateFields.valor) * 100) !== Math.round(original.valor * 100)) {
          return res.status(409).json({ error: 'O valor desta parcela é definido pelo parcelamento e não pode ser alterado aqui.', code: 'PARCELAMENTO_VALOR' });
        }
        delete updateFields.linkedQuotes;
        updateFields.origem_tipo = original.origem_tipo;
        updateFields.origem_id = original.origem_id;
        updateFields.quoteId = original.quoteId;
      }

      // Validar saldos dos orçamentos se houver vinculação no update
      if (updateFields.linkedQuotes !== undefined) {
        if (updateFields.linkedQuotes && updateFields.linkedQuotes.length > 0) {
          for (const link of updateFields.linkedQuotes) {
            let quote: any = await prisma.quote.findUnique({
              where: { id: link.quoteId },
              include: {
                linkedReceivables: {
                  include: { receivable: true }
                }
              }
            });

            let isTowing = false;
            if (!quote) {
              quote = await prisma.towingQuote.findUnique({
                where: { id: link.quoteId },
                include: {
                  linkedReceivables: {
                    include: { receivable: true }
                  }
                }
              });
              isTowing = true;
            }

            (link as any).isTowing = isTowing;

            if (!quote) {
              return res.status(404).json({ error: `Orçamento de ID ${link.quoteId} não encontrado.` });
            }

            // Calcular o saldo desconsiderando este receivable
            const totalUtilizado = quote.linkedReceivables
              .filter((l: any) => l.receivable.status !== 'CANCELADA' && l.receivable.status !== 'REPROVADA' && l.receivableId !== id)
              .reduce((sum: number, l: any) => sum + l.valorVinculado, 0);

            const totalOrcamento = isTowing ? quote.valorTotal : quote.total;
            const saldoDisponivel = Math.max(0, totalOrcamento - totalUtilizado);

            if (link.valorVinculado > saldoDisponivel) {
              return res.status(400).json({
                error: `Saldo restante a receber insuficiente no orçamento #${quote.numeroOrcamento}. Saldo restante a receber: R$ ${saldoDisponivel.toFixed(2)}, tentou lançar: R$ ${link.valorVinculado.toFixed(2)}.`
              });
            }
          }
        }

        // Se a validação passou, limpar os links antigos e criar os novos
        await prisma.receivableQuoteLink.deleteMany({
          where: { receivableId: id }
        });

        if (updateFields.linkedQuotes && updateFields.linkedQuotes.length > 0) {
          await prisma.receivableQuoteLink.createMany({
            data: updateFields.linkedQuotes.map((l: any) => ({
              receivableId: id,
              quoteId: l.isTowing ? null : l.quoteId,
              towingQuoteId: l.isTowing ? l.quoteId : null,
              valorVinculado: Number(l.valorVinculado)
            }))
          });
        }
      }

      const updateData: any = {
        cliente: updateFields.cliente,
        origem_tipo: updateFields.origem_tipo,
        origem_id: updateFields.origem_id,
        categoria: updateFields.categoria,
        descricao: updateFields.descricao,
        valor: updateFields.valor ? Number(updateFields.valor) : undefined,
        dataEmissao: updateFields.dataEmissao ? new Date(updateFields.dataEmissao) : undefined,
        vencimento: updateFields.vencimento ? new Date(updateFields.vencimento) : undefined,
        dataRecebimento: updateFields.dataRecebimento ? new Date(updateFields.dataRecebimento) : null,
        formaRecebimento: updateFields.formaRecebimento,
        responsavel: updateFields.responsavel,
        observacoes: updateFields.observacoes,
        numeroEmpenho: updateFields.numeroEmpenho,
        status: updateFields.status,
        quoteId: updateFields.quoteId !== undefined ? updateFields.quoteId : (updateFields.linkedQuotes && updateFields.linkedQuotes.length > 0 ? updateFields.linkedQuotes[0].quoteId : undefined),
      };

      if (updateFields.attachments && Array.isArray(updateFields.attachments)) {
        updateData.attachments = {
          deleteMany: {},
          create: updateFields.attachments.map((att: any) => ({
            fileName: att.fileName,
            fileType: att.fileType,
            fileUrl: att.fileUrl,
          })),
        };
      }

      const updated = await prisma.financialReceivable.update({
        where: { id },
        data: updateData,
        include: {
          company: true,
          attachments: true,
          linkedQuotes: {
            include: {
              quote: {
                include: {
                  client: true
                }
              }
            }
          }
        }
      });

      await prisma.financialAudit.create({
        data: {
          receivableId: id,
          action: 'UPDATE',
          previousStatus: original.status,
          newStatus: updated.status,
          user: executor,
          changes: 'Lançamento de conta a receber atualizado',
        }
      });

      // ----------------------------------------------------
      // REGRA: Orçamento Parcialmente Pago -> Pago
      // ----------------------------------------------------
      const qId = updated.quoteId || (updated.linkedQuotes && updated.linkedQuotes.length > 0 ? updated.linkedQuotes[0].quoteId : null);
      
      // Parcela de parcelamento não quita o orçamento inteiro (o parcelamento controla os recebíveis)
      if (qId && updated.origem_tipo !== 'PARCELAMENTO' && (updated.status === 'RECEBIDA' || updated.status === 'LIQUIDADO' || updated.status === 'PAGA')) {
        const allReceivables = await prisma.financialReceivable.findMany({
          where: {
            OR: [
              { quoteId: qId },
              { linkedQuotes: { some: { quoteId: qId } } }
            ]
          }
        });

        const hasPending = allReceivables.some(r => 
          r.status === 'PENDENTE' || 
          r.status === 'EM ANÁLISE' || 
          r.status === 'ATRASADA' || 
          r.status === 'VENCIDA'
        );
        
        if (!hasPending) {
          const quoteToUpdate = await prisma.quote.findUnique({ where: { id: qId } });
          if (quoteToUpdate && quoteToUpdate.status === 'Parcialmente Pago') {
            await prisma.quote.update({
              where: { id: qId },
              data: { status: 'Pago' }
            });
            console.log(`Orçamento #${quoteToUpdate.numeroOrcamento} alterado para Pago pois todos os recebimentos foram liquidados.`);
          }
        }
      }
      // ----------------------------------------------------

      if (updated.origem_tipo === 'PARCELAMENTO') await syncParcelamento(id, executor);

      return res.json(updated);
    } catch (error) {
      console.error('Error updating receivable:', error);
      return res.status(500).json({ error: 'Erro ao atualizar conta a receber' });
    }
  },

  async deleteReceivable(req: Request, res: Response) {
    try {
      const id = req.params.id as string;
      const original = await prisma.financialReceivable.findUnique({ where: { id } });
      if (!original) {
        return res.status(404).json({ error: 'Lançamento não encontrado' });
      }

      const parcelamento = await receivableBloqueadoParaExclusao(id);
      if (parcelamento) {
        return res.status(409).json({ error: `Esta conta é uma parcela do parcelamento ${parcelamento}. Para removê-la, cancele o parcelamento em Gestão Financeira > Parcelamento.`, code: 'PARCELAMENTO_ATIVO' });
      }

      await prisma.financialReceivable.delete({ where: { id } });
      return res.status(204).send();
    } catch (error) {
      console.error('Error deleting receivable:', error);
      return res.status(500).json({ error: 'Erro ao deletar conta a receber' });
    }
  },

  // 4. Workflow de Aprovação Financeira
  async approveTransaction(req: Request, res: Response) {
    try {
      const id = req.params.id as string;
      const { type, action, comments } = req.body; // type: 'PAGAR' | 'RECEBER', action: 'APPROVE' | 'REJECT'
      const executor = req.headers['x-user-email'] as string || 'Usuário';

      let newStatus = action === 'APPROVE' ? 'APROVADA' : 'REPROVADA';

      if (type === 'PAGAR') {
        const original = await prisma.financialPayable.findUnique({ where: { id } });
        if (!original) return res.status(404).json({ error: 'Lançamento não encontrado' });

        // Se foi aprovado e tem pagamento automático
        if (original.pagamentoAutomatico && newStatus === 'APROVADA') {
          newStatus = 'PAGA';
        }

        const updated = await prisma.financialPayable.update({
          where: { id },
          data: {
            status: newStatus,
            dataPagamento: newStatus === 'PAGA' ? new Date() : null,
          },
          include: { company: true, attachments: true }
        });

        await prisma.financialAudit.create({
          data: {
            payableId: id,
            action: action === 'APPROVE' ? 'APPROVAL' : 'REJECTION',
            previousStatus: original.status,
            newStatus,
            user: executor,
            changes: `Fluxo de Aprovação: ${action === 'APPROVE' ? 'Aprovado' : 'Reprovado'}`,
            comments: comments || '',
          }
        });

        return res.json(updated);
      } else {
        const original = await prisma.financialReceivable.findUnique({ where: { id } });
        if (!original) return res.status(404).json({ error: 'Lançamento não encontrado' });

        const updated = await prisma.financialReceivable.update({
          where: { id },
          data: { status: newStatus },
          include: { company: true, attachments: true }
        });

        await prisma.financialAudit.create({
          data: {
            receivableId: id,
            action: action === 'APPROVE' ? 'APPROVAL' : 'REJECTION',
            previousStatus: original.status,
            newStatus,
            user: executor,
            changes: `Fluxo de Aprovação: ${action === 'APPROVE' ? 'Aprovado' : 'Reprovado'}`,
            comments: comments || '',
          }
        });

        if (original.origem_tipo === 'PARCELAMENTO') await syncParcelamento(id, executor);

        return res.json(updated);
      }
    } catch (error) {
      console.error('Error in approveTransaction:', error);
      return res.status(500).json({ error: 'Erro ao processar aprovação' });
    }
  },

  // 5. Histórico de Auditoria & Recorrência
  async getAuditHistory(req: Request, res: Response) {
    try {
      const { payableId, receivableId } = req.query as any;
      const whereClause: any = {};
      if (payableId) whereClause.payableId = payableId as string;
      if (receivableId) whereClause.receivableId = receivableId as string;

      const audits = await prisma.financialAudit.findMany({
        where: whereClause,
        orderBy: { createdAt: 'desc' }
      });

      return res.json(audits);
    } catch (error) {
      console.error('Error listing audits:', error);
      return res.status(500).json({ error: 'Erro ao buscar histórico de auditoria' });
    }
  },

  async getRecurrentHistory(req: Request, res: Response) {
    try {
      const { parentRecurrenceId } = req.query as any;
      if (!parentRecurrenceId) {
        return res.status(400).json({ error: 'parentRecurrenceId é obrigatório' });
      }

      const installments = await prisma.financialPayable.findMany({
        where: { parentRecurrenceId: parentRecurrenceId as string },
        orderBy: { parcelaAtual: 'asc' },
        include: { company: true }
      });

      return res.json(installments);
    } catch (error) {
      console.error('Error listing recurrences:', error);
      return res.status(500).json({ error: 'Erro ao carregar histórico de recorrência' });
    }
  }
};
