import { Request, Response } from 'express';
import { ensureClientStorageFolder, attachmentSubfolder } from '../services/clientStorageFolder.service';
import { prisma } from '../lib/prisma';
import { S3Service } from '../services/s3.service';
import { PENDING_QUOTE_STATUSES } from '../utils/quoteReceivables.helper';

const ALLOWED_MIME_TYPES = {
  'NF_PDF': ['application/pdf'],
  'NF_XML': ['text/xml', 'application/xml'],
  'COMPROVANTE_CIELO': ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'],
  'NF_PECA': ['application/pdf', 'text/xml', 'application/xml'],
  'NF_SERVICO': ['application/pdf', 'text/xml', 'application/xml'],
  'COMPROVANTE_POS': ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'],
  // Boleto de cobrança da OS (sem valor: o saldo da OS é dividido em parcelas em Contas a Receber)
  'BOLETO': ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg']
};

/** Data 'AAAA-MM-DD' gravada ao meio-dia UTC (mostra o mesmo dia em qualquer fuso do Brasil). */
export function parseDueDate(value: unknown): Date | null {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T12:00:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : d;
}

export const MAX_BOLETO_PARCELAS = 24;

/** Vencimento mensal da parcela i (0 = primeira), mantendo o dia ou o último dia do mês. */
function addMonths(base: Date, months: number) {
  const y = base.getUTCFullYear();
  const m = base.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(base.getUTCDate(), lastDay), 12));
}

/**
 * Divide o saldo em parcelas mensais a partir do primeiro vencimento. Os centavos
 * que sobram da divisão vão para a última parcela (soma sempre igual ao saldo).
 */
export function buildBoletoInstallments(saldo: number, parcelas: number, primeiroVencimento: Date) {
  const totalCents = Math.round(saldo * 100);
  const base = Math.floor(totalCents / parcelas);
  return Array.from({ length: parcelas }, (_, i) => ({
    numero: i + 1,
    valor: (i === parcelas - 1 ? totalCents - base * (parcelas - 1) : base) / 100,
    vencimento: addMonths(primeiroVencimento, i),
  }));
}

/** Status de conta a receber que ainda podem ser cancelados junto com o boleto. */
const OPEN_RECEIVABLE_STATUSES = ['PENDENTE', 'VENCIDA', 'EM ANÁLISE'];

/**
 * Saldo de cada OS ainda não lançado em contas a receber (mesma regra do lançamento
 * manual: ignora CANCELADA/REPROVADA; vínculos contam o valor vinculado, lançamentos
 * só com quoteId contam o valor inteiro).
 */
async function quoteReceivableBalances(quotes: { id: string; total: number }[]) {
  const ids = quotes.map(q => q.id);
  const used = new Map<string, number>(ids.map(id => [id, 0]));
  if (ids.length) {
    const receivables = await prisma.financialReceivable.findMany({
      where: {
        status: { notIn: ['CANCELADA', 'REPROVADA'] },
        OR: [{ quoteId: { in: ids } }, { linkedQuotes: { some: { quoteId: { in: ids } } } }],
      },
      select: { valor: true, quoteId: true, linkedQuotes: { select: { quoteId: true, valorVinculado: true } } },
    });
    for (const r of receivables) {
      if (r.linkedQuotes.length) {
        r.linkedQuotes.forEach(l => { if (l.quoteId && used.has(l.quoteId)) used.set(l.quoteId, used.get(l.quoteId)! + l.valorVinculado); });
      } else if (r.quoteId && used.has(r.quoteId)) {
        used.set(r.quoteId, used.get(r.quoteId)! + r.valor);
      }
    }
  }
  return new Map(quotes.map(q => [q.id, Math.max(0, Math.round((q.total - used.get(q.id)!) * 100) / 100)]));
}

/**
 * Vínculo de cada parcela com as OS do boleto: as parcelas quitam as OS em ordem
 * (a primeira da lista primeiro), sem passar do saldo de cada OS. O que o boleto
 * tiver acima da soma dos saldos (ex.: juros) fica na parcela sem vínculo.
 * Valores em centavos exatos: cada OS recebe no total min(saldo, o que coube).
 */
export function allocateBoletoInstallments(installments: { valor: number }[], saldos: { quoteId: string; saldo: number }[]) {
  const restante = saldos.map(s => ({ quoteId: s.quoteId, cents: Math.max(0, Math.round(s.saldo * 100)) }));
  let i = 0;
  return installments.map(p => {
    let livre = Math.round(p.valor * 100);
    const links: { quoteId: string; valor: number }[] = [];
    while (livre > 0 && i < restante.length) {
      const os = restante[i];
      const take = Math.min(livre, os.cents);
      if (take > 0) {
        const last = links[links.length - 1];
        if (last && last.quoteId === os.quoteId) last.valor = (Math.round(last.valor * 100) + take) / 100;
        else links.push({ quoteId: os.quoteId, valor: take / 100 });
        os.cents -= take;
        livre -= take;
      }
      if (os.cents === 0) i++;
    }
    return links;
  });
}

/** Lê os ids das OS do boleto enviados pelo formulário (JSON ou lista separada por vírgula). */
function parseQuoteIds(value: unknown): string[] {
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string' && !!v);
  } catch { /* lista simples */ }
  return value.split(',').map(v => v.trim()).filter(Boolean);
}

/** Status de OS que podem entrar em um boleto (já aprovadas e não canceladas). */
const BOLETO_EXCLUDED_STATUSES = [...PENDING_QUOTE_STATUSES, 'Cancelado'];

export const AttachmentController = {
  async upload(req: Request, res: Response) {
    try {
      const quoteId = req.params.id as string;
      const { tipo, valor, comentario } = req.body;
      const isBoleto = tipo === 'BOLETO';
      const vencimento = isBoleto ? parseDueDate(req.body.vencimento) : null;
      // O lançamento do boleto em Contas a Receber foi retirado da tela: só acontece se pedido explicitamente
      const lancarReceber = isBoleto && String(req.body.lancarReceber ?? 'false') === 'true';
      const parcelas = isBoleto ? Number(req.body.parcelas ?? 1) : 1;
      const file = req.file;
      // Boleto não tem valor informado: o valor vem do saldo da OS dividido nas parcelas
      const parsedValor = !isBoleto && valor ? parseFloat(valor.toString().replace(',', '.')) : null;

      if (!file) {
        return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
      }

      if (!Object.keys(ALLOWED_MIME_TYPES).includes(tipo)) {
        return res.status(400).json({ error: 'Tipo de anexo inválido.' });
      }

      const allowedMimes = ALLOWED_MIME_TYPES[tipo as keyof typeof ALLOWED_MIME_TYPES];
      if (!allowedMimes.includes(file.mimetype)) {
        return res.status(400).json({ error: 'Formato de arquivo não suportado para este tipo.' });
      }

      const quote = await prisma.quote.findUnique({ 
        where: { id: quoteId },
        include: { items: true, client: { select: { nome: true, empresa: true } } }
      });
      if (!quote) {
        return res.status(404).json({ error: 'Orçamento não encontrado.' });
      }

      let installments: ReturnType<typeof buildBoletoInstallments> = [];
      let parcelLinks: { quoteId: string; valor: number }[][] = [];
      let boletoQuotes: { id: string; numeroOrcamento: number | null }[] = [];
      let valorBoleto: number | null = null;
      if (isBoleto) {
        if (!vencimento) {
          return res.status(400).json({ error: 'Informe a data de vencimento do boleto.' });
        }
        if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > MAX_BOLETO_PARCELAS) {
          return res.status(400).json({ error: `Informe de 1 a ${MAX_BOLETO_PARCELAS} parcelas.` });
        }
        if (lancarReceber) {
          // OS do boleto: a desta tela + outras OS do mesmo cliente (já aprovadas, da mesma oficina)
          const extraIds = parseQuoteIds(req.body.boletoQuoteIds).filter(id => id !== quote.id);
          const extras = extraIds.length ? await prisma.quote.findMany({
            where: { id: { in: extraIds }, clientId: quote.clientId, companyId: quote.companyId, status: { notIn: BOLETO_EXCLUDED_STATUSES } },
            select: { id: true, numeroOrcamento: true, total: true },
          }) : [];
          if (extras.length !== new Set(extraIds).size) {
            return res.status(400).json({ error: 'Só é possível juntar no boleto OS aprovadas do mesmo cliente.' });
          }
          // Ordem de quitação: a OS desta tela e depois as demais, da mais antiga para a mais nova
          const all = [{ id: quote.id, numeroOrcamento: quote.numeroOrcamento, total: quote.total },
            ...extras.sort((x, y) => (x.numeroOrcamento ?? 0) - (y.numeroOrcamento ?? 0))];
          const saldos = await quoteReceivableBalances(all);
          const somaSaldos = Math.round(all.reduce((s, q) => s + saldos.get(q.id)!, 0) * 100) / 100;

          // Valor total do boleto ('1234.56'); vazio = soma dos saldos das OS escolhidas
          const informado = req.body.valorTotal ? Number(String(req.body.valorTotal).replace(',', '.')) : NaN;
          valorBoleto = Number.isFinite(informado) ? Math.round(informado * 100) / 100 : somaSaldos;
          if (!(valorBoleto > 0)) {
            return res.status(400).json({
              error: somaSaldos > 0 ? 'Informe o valor total do boleto.'
                : 'As OS escolhidas já estão todas lançadas em Contas a Receber. Informe o valor total do boleto ou desmarque "Lançar em Contas a Receber".',
              code: 'SALDO_INSUFICIENTE',
            });
          }
          installments = buildBoletoInstallments(valorBoleto, parcelas, vencimento);
          parcelLinks = allocateBoletoInstallments(installments, all.map(q => ({ quoteId: q.id, saldo: saldos.get(q.id)! })));
          boletoQuotes = all;
        }
      }

      // Validação do Valor da NF com o Valor da OS
      if (parsedValor !== null && parsedValor !== undefined) {
        if (tipo === 'NF_PECA') {
          const totalPecas = quote.items.filter(i => i.tipo === 'Peça').reduce((acc, i) => acc + i.valorTotal, 0);
          if (Math.abs(totalPecas - parsedValor) > 0.1) {
            return res.status(400).json({ error: `Valor divergente. O total de Peças na OS é R$ ${totalPecas.toFixed(2).replace('.', ',')}` });
          }
        } else if (tipo === 'NF_SERVICO') {
          const totalServicos = quote.items.filter(i => i.tipo === 'Mão de Obra').reduce((acc, i) => acc + i.valorTotal, 0);
          if (Math.abs(totalServicos - parsedValor) > 0.1) {
            return res.status(400).json({ error: `Valor divergente. O total de Serviços na OS é R$ ${totalServicos.toFixed(2).replace('.', ',')}` });
          }
        } else if (tipo === 'COMPROVANTE_POS') {
          if (Math.abs(quote.total - parsedValor) > 0.1) {
            return res.status(400).json({ error: `Valor divergente. O total da OS é R$ ${quote.total.toFixed(2).replace('.', ',')}` });
          }
        }
      }

      const userId = (req as any).userId || 'Sistema';
      const userName = (req as any).userName || 'Sistema';
      const ip = req.ip || req.connection.remoteAddress || 'Desconhecido';

      // Se for comprovante Cielo ou POS, deve haver apenas um. Apagamos o antigo.
      if (tipo === 'COMPROVANTE_CIELO' || tipo === 'COMPROVANTE_POS') {
        const oldComprovante = await prisma.anexoNF.findFirst({
          where: { quoteId, tipo: { in: ['COMPROVANTE_CIELO', 'COMPROVANTE_POS'] } }
        });

        if (oldComprovante) {
          try {
            await S3Service.deleteFile(oldComprovante.arquivo);
            await prisma.anexoNF.delete({ where: { id: oldComprovante.id } });
            
            await prisma.quoteHistory.create({
              data: {
                quoteId,
                companyId: quote.companyId,
                userId,
                userName,
                action: 'ANEXO_EXCLUIDO',
                description: `Comprovante Cielo antigo substituído: ${oldComprovante.nomeOriginal}. IP: ${ip}`,
              }
            });
          } catch (e) {
            console.error('Erro ao substituir comprovante antigo:', e);
          }
        }
      }

      // Faz upload para o S3, dentro da pasta do cliente (notas-fiscais/ ou comprovantes/)
      const clientFolder = quote.clientId ? await ensureClientStorageFolder(quote.clientId) : null;
      const uploadResult = await S3Service.uploadFile(
        file.buffer,
        file.originalname,
        file.mimetype,
        quote.numeroOrcamento || quote.id,
        clientFolder ? `${clientFolder}${attachmentSubfolder(tipo)}` : undefined
      );

      // Salva no banco de dados (boleto: anexo + conta a receber na mesma transação)
      const anexoData = {
        quoteId,
        tipo,
        nomeOriginal: file.originalname,
        arquivo: uploadResult.key,
        bucket: uploadResult.bucket,
        contentType: uploadResult.contentType,
        tamanho: uploadResult.size,
        // Boleto: total lançado nas parcelas (sem lançamento, fica sem valor)
        valor: isBoleto ? valorBoleto : parsedValor,
        comentario: comentario || null,
        vencimento,
        etag: uploadResult.etag,
        usuarioUpload: userName,
      };
      let anexo;
      try {
        anexo = await prisma.$transaction(async (tx) => {
          const created = await tx.anexoNF.create({ data: anexoData });
          if (!installments.length) return created;

          const clienteNome = quote.client?.empresa || quote.client?.nome || 'Cliente';
          const total = installments.length;
          const osLabel = boletoQuotes.map(q => `#${q.numeroOrcamento ?? ''}`).join(', ');
          let firstId: string | null = null;
          for (const [idx, parcela] of installments.entries()) {
            const links = parcelLinks[idx] || [];
            const receivable = await tx.financialReceivable.create({
              data: {
                companyId: quote.companyId,
                cliente: clienteNome,
                origem_tipo: 'CLIENTE',
                origem_id: quote.clientId,
                categoria: 'Serviços Oficina',
                descricao: `Boleto${total > 1 ? ` - Parcela ${parcela.numero}/${total}` : ''} - OS ${osLabel} - ${clienteNome}`,
                valor: parcela.valor,
                dataEmissao: new Date(),
                vencimento: parcela.vencimento,
                formaRecebimento: 'Boleto',
                responsavel: userName,
                observacoes: [comentario, `Boleto anexado na OS: ${file.originalname}`].filter(Boolean).join(' | '),
                status: 'PENDENTE',
                quoteId: quote.id,
                boletoAnexoId: created.id,
                responsavel_lancamento_id: userId !== 'Sistema' ? userId : null,
                responsavel_lancamento_nome: userName,
                data_criacao: new Date(),
                linkedQuotes: links.length ? { create: links.map(l => ({ quoteId: l.quoteId, valorVinculado: l.valor })) } : undefined,
              },
            });
            firstId = firstId || receivable.id;
          }
          return tx.anexoNF.update({ where: { id: created.id }, data: { receivableId: firstId } });
        });
      } catch (dbError) {
        // Não deixa arquivo órfão no storage se o lançamento falhar
        await S3Service.deleteFile(uploadResult.key).catch(() => undefined);
        throw dbError;
      }

      // Registra Auditoria
      await prisma.quoteHistory.create({
        data: {
          quoteId,
          companyId: quote.companyId,
          userId,
          userName,
          action: 'ANEXO_ADICIONADO',
          description: `Anexo ${tipo} adicionado: ${file.originalname} (${uploadResult.key}). Tamanho: ${uploadResult.size} bytes.${installments.length ? ` Lançado em Contas a Receber: ${installments.length} parcela(s), total R$ ${valorBoleto!.toFixed(2)}, OS ${boletoQuotes.map(q => `#${q.numeroOrcamento ?? ''}`).join(', ')}, 1º vencimento ${vencimento!.toISOString().slice(0, 10)}.` : ''} IP: ${ip}`,
        }
      });

      return res.status(201).json(anexo);
    } catch (error: any) {
      console.error('Erro no upload de anexo:', error);
      if (error?.name === 'StorageCredentialError') {
        return res.status(503).json({ error: error.message, code: 'STORAGE_CREDENTIALS' });
      }
      return res.status(500).json({ error: error.message || 'Erro interno ao realizar upload.' });
    }
  },

  async delete(req: Request, res: Response) {
    try {
      const quoteId = req.params.id as string;
      const attachmentId = req.params.attachmentId as string;

      // AnexoNF não é filtrado pela extensão de tenant: o orçamento precisa ser da oficina do usuário
      if (!(await prisma.quote.findFirst({ where: { id: quoteId }, select: { id: true } }))) {
        return res.status(404).json({ error: 'Anexo não encontrado.' });
      }

      const anexo = await prisma.anexoNF.findUnique({
        where: { id: attachmentId, quoteId }
      });

      if (!anexo) {
        return res.status(404).json({ error: 'Anexo não encontrado.' });
      }

      // Deleta do S3
      await S3Service.deleteFile(anexo.arquivo);

      // Boleto excluído: cancela as parcelas em aberto lançadas com ele (antes de apagar o vínculo)
      let receivableNote = '';
      if (anexo.tipo === 'BOLETO') {
        const linked = { OR: [{ boletoAnexoId: anexo.id }, ...(anexo.receivableId ? [{ id: anexo.receivableId }] : [])] };
        const [cancelled, total] = await Promise.all([
          prisma.financialReceivable.updateMany({ where: { ...linked, status: { in: OPEN_RECEIVABLE_STATUSES } }, data: { status: 'CANCELADA' } }),
          prisma.financialReceivable.count({ where: linked }),
        ]);
        if (total) {
          receivableNote = ` Contas a receber do boleto: ${cancelled.count} de ${total} cancelada(s)` +
            (cancelled.count < total ? ' (as já baixadas ou alteradas no financeiro foram mantidas).' : '.');
        }
      }

      // Remove do Banco
      await prisma.anexoNF.delete({ where: { id: attachmentId } });

      const quote = await prisma.quote.findUnique({ where: { id: quoteId } });
      const userId = (req as any).userId || 'Sistema';
      const userName = (req as any).userName || 'Sistema';
      const ip = req.ip || req.connection.remoteAddress || 'Desconhecido';

      if (quote) {
        await prisma.quoteHistory.create({
          data: {
            quoteId,
            companyId: quote.companyId,
            userId,
            userName,
            action: 'ANEXO_EXCLUIDO',
            description: `Anexo ${anexo.tipo} excluído: ${anexo.nomeOriginal} (${anexo.arquivo}).${receivableNote} IP: ${ip}`,
          }
        });
      }

      return res.status(204).send();
    } catch (error: any) {
      console.error('Erro ao excluir anexo:', error);
      return res.status(500).json({ error: 'Erro interno ao excluir anexo.' });
    }
  },

  /**
   * GET /quotes/:id/boleto-candidates
   * OS do mesmo cliente que podem entrar no boleto desta OS, com o saldo ainda não
   * lançado em Contas a Receber (a OS atual vem primeiro).
   */
  async boletoCandidates(req: Request, res: Response) {
    try {
      const quote = await prisma.quote.findFirst({
        where: { id: req.params.id as string },
        select: { id: true, clientId: true, companyId: true, numeroOrcamento: true, total: true, status: true, veiculoPlaca: true },
      });
      if (!quote) return res.status(404).json({ error: 'Orçamento não encontrado.' });

      const others = await prisma.quote.findMany({
        where: { id: { not: quote.id }, clientId: quote.clientId, companyId: quote.companyId, status: { notIn: BOLETO_EXCLUDED_STATUSES } },
        select: { id: true, numeroOrcamento: true, total: true, status: true, veiculoPlaca: true },
        orderBy: { numeroOrcamento: 'desc' },
        take: 200,
      });
      const all = [quote, ...others];
      const saldos = await quoteReceivableBalances(all);
      return res.json(all
        .map(q => ({ id: q.id, numeroOrcamento: q.numeroOrcamento, placa: q.veiculoPlaca, status: q.status, total: q.total, saldo: saldos.get(q.id)!, atual: q.id === quote.id }))
        // Outras OS só aparecem se ainda tiverem saldo a lançar
        .filter(q => q.atual || q.saldo > 0));
    } catch (error: any) {
      console.error('Erro ao listar OS para o boleto:', error);
      return res.status(500).json({ error: 'Erro interno ao listar as OS do cliente.' });
    }
  },

  async list(req: Request, res: Response) {
    try {
      const quoteId = req.params.id as string;

      // AnexoNF não é filtrado pela extensão de tenant: o orçamento precisa ser da oficina do usuário
      if (!(await prisma.quote.findFirst({ where: { id: quoteId }, select: { id: true } }))) {
        return res.status(404).json({ error: 'Orçamento não encontrado.' });
      }

      // Inclui boletos anexados em outra OS que também cobram esta (parcelas vinculadas a ela)
      const anexos = await prisma.anexoNF.findMany({
        where: {
          OR: [
            { quoteId },
            { tipo: 'BOLETO', parcelasReceber: { some: { linkedQuotes: { some: { quoteId } } } } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        include: {
          receivable: { select: { id: true, numeroRecebimento: true, status: true } },
          parcelasReceber: {
            select: {
              id: true, numeroRecebimento: true, status: true, valor: true, vencimento: true,
              linkedQuotes: { select: { quoteId: true, valorVinculado: true, quote: { select: { numeroOrcamento: true } } } },
            },
            orderBy: { vencimento: 'asc' },
          },
          quote: { select: { numeroOrcamento: true } },
        },
      });

      const anexosComUrl = await Promise.all(anexos.map(async (anexo) => {
        let presignedUrl = '';
        try {
          presignedUrl = await S3Service.getPresignedUrl(anexo.arquivo);
        } catch (e) {
          console.error(`Erro gerando pre-signed URL para ${anexo.arquivo}`, e);
        }

        return {
          ...anexo,
          url: presignedUrl || `${process.env.STORAGE_ENDPOINT || 'https://t3.storageapi.dev'}/${process.env.STORAGE_BUCKET || 'adaptable-room-82ltb57u7j'}/${anexo.arquivo}`
        };
      }));

      return res.json(anexosComUrl);
    } catch (error: any) {
      console.error('Erro ao listar anexos:', error);
      return res.status(500).json({ error: 'Erro interno ao listar anexos.' });
    }
  }
};
