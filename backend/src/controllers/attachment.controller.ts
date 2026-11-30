import { Request, Response } from 'express';
import { ensureClientStorageFolder, attachmentSubfolder } from '../services/clientStorageFolder.service';
import { prisma } from '../lib/prisma';
import { S3Service } from '../services/s3.service';

const ALLOWED_MIME_TYPES = {
  'NF_PDF': ['application/pdf'],
  'NF_XML': ['text/xml', 'application/xml'],
  'COMPROVANTE_CIELO': ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'],
  'NF_PECA': ['application/pdf', 'text/xml', 'application/xml'],
  'NF_SERVICO': ['application/pdf', 'text/xml', 'application/xml'],
  'COMPROVANTE_POS': ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'],
  // Boleto de cobrança da OS (pode haver mais de um, ex.: parcelas; valor não precisa bater com o total)
  'BOLETO': ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg']
};

/** Data 'AAAA-MM-DD' gravada ao meio-dia UTC (mostra o mesmo dia em qualquer fuso do Brasil). */
export function parseDueDate(value: unknown): Date | null {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T12:00:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : d;
}

/** Status de conta a receber que ainda podem ser cancelados junto com o boleto. */
const OPEN_RECEIVABLE_STATUSES = ['PENDENTE', 'VENCIDA', 'EM ANÁLISE'];

/**
 * Saldo da OS ainda não lançado em contas a receber (mesma regra do lançamento manual:
 * ignora CANCELADA/REPROVADA; vínculos contam o valor vinculado, lançamentos só com
 * quoteId contam o valor inteiro).
 */
async function quoteReceivableBalance(quoteId: string, total: number) {
  const receivables = await prisma.financialReceivable.findMany({
    where: {
      status: { notIn: ['CANCELADA', 'REPROVADA'] },
      OR: [{ quoteId }, { linkedQuotes: { some: { quoteId } } }],
    },
    select: { valor: true, linkedQuotes: { where: { quoteId }, select: { valorVinculado: true } } },
  });
  const used = receivables.reduce((acc, r) =>
    acc + (r.linkedQuotes.length ? r.linkedQuotes.reduce((s, l) => s + l.valorVinculado, 0) : r.valor), 0);
  return Math.max(0, total - used);
}

export const AttachmentController = {
  async upload(req: Request, res: Response) {
    try {
      const quoteId = req.params.id as string;
      const { tipo, valor, comentario } = req.body;
      const isBoleto = tipo === 'BOLETO';
      const vencimento = isBoleto ? parseDueDate(req.body.vencimento) : null;
      // Boleto entra em Contas a Receber, salvo se a oficina desmarcar a opção
      const lancarReceber = isBoleto && String(req.body.lancarReceber ?? 'true') !== 'false';
      const file = req.file;
      const parsedValor = valor ? parseFloat(valor.toString().replace(',', '.')) : null;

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

      if (isBoleto) {
        if (!vencimento) {
          return res.status(400).json({ error: 'Informe a data de vencimento do boleto.' });
        }
        if (parsedValor === null || !(parsedValor > 0)) {
          return res.status(400).json({ error: 'Informe o valor do boleto.' });
        }
        if (lancarReceber) {
          const saldo = await quoteReceivableBalance(quote.id, quote.total);
          if (parsedValor > saldo + 0.01) {
            return res.status(400).json({
              error: `O valor do boleto (R$ ${parsedValor.toFixed(2).replace('.', ',')}) é maior que o saldo da OS ainda não lançado em Contas a Receber (R$ ${saldo.toFixed(2).replace('.', ',')}). Ajuste o valor ou desmarque "Lançar em Contas a Receber".`,
              code: 'SALDO_INSUFICIENTE',
            });
          }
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
        valor: parsedValor,
        comentario: comentario || null,
        vencimento,
        etag: uploadResult.etag,
        usuarioUpload: userName,
      };
      let anexo;
      try {
        anexo = await prisma.$transaction(async (tx) => {
          let receivableId: string | null = null;
          if (lancarReceber && vencimento && parsedValor) {
            const clienteNome = quote.client?.empresa || quote.client?.nome || 'Cliente';
            const receivable = await tx.financialReceivable.create({
              data: {
                companyId: quote.companyId,
                cliente: clienteNome,
                origem_tipo: 'CLIENTE',
                origem_id: quote.clientId,
                categoria: 'Serviços Oficina',
                descricao: `Boleto - OS #${quote.numeroOrcamento ?? ''} - ${clienteNome}`,
                valor: parsedValor,
                dataEmissao: new Date(),
                vencimento,
                formaRecebimento: 'Boleto',
                responsavel: userName,
                observacoes: [comentario, `Boleto anexado na OS: ${file.originalname}`].filter(Boolean).join(' | '),
                status: 'PENDENTE',
                quoteId: quote.id,
                responsavel_lancamento_id: userId !== 'Sistema' ? userId : null,
                responsavel_lancamento_nome: userName,
                data_criacao: new Date(),
                linkedQuotes: { create: [{ quoteId: quote.id, valorVinculado: parsedValor }] },
              },
            });
            receivableId = receivable.id;
          }
          return tx.anexoNF.create({ data: { ...anexoData, receivableId } });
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
          description: `Anexo ${tipo} adicionado: ${file.originalname} (${uploadResult.key}). Tamanho: ${uploadResult.size} bytes.${anexo.receivableId ? ` Lançado em Contas a Receber (vencimento ${vencimento!.toISOString().slice(0, 10)}).` : ''} IP: ${ip}`,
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

      // Remove do Banco
      await prisma.anexoNF.delete({ where: { id: attachmentId } });

      // Boleto excluído: cancela a conta a receber lançada com ele, se ainda estiver em aberto
      let receivableNote = '';
      if (anexo.receivableId) {
        const cancelled = await prisma.financialReceivable.updateMany({
          where: { id: anexo.receivableId, status: { in: OPEN_RECEIVABLE_STATUSES } },
          data: { status: 'CANCELADA' },
        });
        receivableNote = cancelled.count
          ? ' Conta a receber do boleto cancelada.'
          : ' Conta a receber do boleto mantida (já baixada ou alterada no financeiro).';
      }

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

  async list(req: Request, res: Response) {
    try {
      const quoteId = req.params.id as string;

      // AnexoNF não é filtrado pela extensão de tenant: o orçamento precisa ser da oficina do usuário
      if (!(await prisma.quote.findFirst({ where: { id: quoteId }, select: { id: true } }))) {
        return res.status(404).json({ error: 'Orçamento não encontrado.' });
      }

      const anexos = await prisma.anexoNF.findMany({
        where: { quoteId },
        orderBy: { createdAt: 'desc' },
        include: { receivable: { select: { id: true, numeroRecebimento: true, status: true } } },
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
