import { Request, Response, NextFunction, Router } from 'express';
import multer from 'multer';
import { AuditLogger } from '../utils/audit.logger';
import {
  ParcelamentoError, cancelarParcelamento, criarParcelamento, editarParcelamento, enviarBoleto, excluirBoleto,
  getParcelamento, listClientes, listOrcamentosDisponiveis, listParcelamentos, registrarPagamento, resolveUserName,
  boletoUrlAdmin, empresaPdf, editarPagamentoParcela, enviarComprovantes, substituirComprovante, excluirComprovante,
  comprovanteUrlAdmin, type ArquivoBoleto, type Ctx,
} from '../services/parcelamento.service';

/** Boletos: só PDF, até 10 MB cada (o conteúdo é conferido no serviço). */
const uploadBoletos = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 48 },
});

/** Comprovantes: PDF ou imagem, até 10 MB cada, até 10 por envio (o conteúdo é conferido no serviço). */
const uploadComprovantes = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 10 },
});

/** Parcelamento é do Contas a Receber: administrador ou perfil Contas a Receber. */
export function requireRecebiveis(req: Request, res: Response, next: NextFunction) {
  const roles = (req as any).roles || {};
  if ((req as any).portalScope || !(roles.admin || roles.contasReceber)) {
    return res.status(403).json({ error: 'Acesso restrito ao administrador ou ao perfil Contas a Receber.', code: 'PARCELAMENTO_FORBIDDEN' });
  }
  return next();
}

async function ctxOf(req: Request): Promise<Ctx> {
  const userId = (req as any).userId as string | undefined;
  return {
    companyId: (req as any).companyId as string, userId: userId || null, userName: await resolveUserName(userId),
    isAdmin: !!(req as any).roles?.admin,
  };
}

export function handleParcelamentoError(res: Response, error: any, context: string) {
  if (error instanceof ParcelamentoError) return res.status(error.status).json({ error: error.message, code: error.code });
  if (error instanceof multer.MulterError) {
    return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Cada arquivo pode ter no máximo 10 MB.' : error.code === 'LIMIT_FILE_COUNT' ? 'Arquivos demais em um único envio.' : 'Envio de arquivos inválido.' });
  }
  if (error?.name === 'StorageCredentialError') return res.status(503).json({ error: error.message, code: 'STORAGE_CREDENTIALS' });
  console.error(`[Pagamento] ${context}:`, error);
  return res.status(500).json({ error: 'Erro interno no pagamento.' });
}

const asFile = (f?: Express.Multer.File): ArquivoBoleto | undefined =>
  f ? { buffer: f.buffer, originalname: f.originalname, mimetype: f.mimetype, size: f.size } : undefined;

const run = (context: string, fn: (req: Request, res: Response) => Promise<any>) =>
  async (req: Request, res: Response) => {
    try {
      return await fn(req, res);
    } catch (e) {
      return handleParcelamentoError(res, e, context);
    }
  };

/** Multer com erro tratado em JSON. */
const withUpload = (mw: any) => (req: Request, res: Response, next: NextFunction) =>
  mw(req, res, (err: any) => (err ? handleParcelamentoError(res, err, 'upload') : next()));

export const ParcelamentoController = {
  list: run('list', async (req, res) => {
    const q = req.query as Record<string, string>;
    return res.json(await listParcelamentos((req as any).companyId, {
      clientId: q.clientId, de: q.de, ate: q.ate, modalidade: q.modalidade, status: q.status, search: q.search,
      page: Number(q.page) || 1, limit: Number(q.limit) || 20,
    }));
  }),

  clientes: run('clientes', async (req, res) =>
    res.json(await listClientes((req as any).companyId, String(req.query.search || '')))),

  empresa: run('empresa', async (req, res) => res.json(await empresaPdf((req as any).companyId))),

  orcamentosDisponiveis: run('orcamentosDisponiveis', async (req, res) =>
    res.json(await listOrcamentosDisponiveis((req as any).companyId, String(req.query.clientId || '')))),

  /**
   * POST multipart: campo "dados" (JSON) + arquivos "boleto_<n>" (PDF da parcela n).
   * Também aceita JSON puro quando não há boletos.
   */
  create: run('create', async (req, res) => {
    let dados: any = req.body;
    if (typeof req.body?.dados === 'string') {
      try { dados = JSON.parse(req.body.dados); } catch { return res.status(400).json({ error: 'Dados do pagamento inválidos.' }); }
    }
    const boletos = new Map<number, ArquivoBoleto>();
    for (const f of (req.files as Express.Multer.File[] | undefined) || []) {
      const m = /^boleto_(\d{1,2})$/.exec(f.fieldname);
      if (!m) return res.status(400).json({ error: `Arquivo inesperado: ${f.fieldname}.` });
      if (boletos.has(Number(m[1]))) return res.status(400).json({ error: `Mais de um boleto para a parcela ${m[1]}.` });
      boletos.set(Number(m[1]), asFile(f)!);
    }
    const ctx = await ctxOf(req);
    const parc = await criarParcelamento(ctx, {
      clientId: String(dados?.clientId || ''),
      quoteIds: Array.isArray(dados?.quoteIds) ? dados.quoteIds.map(String) : [],
      modalidade: String(dados?.modalidade || ''),
      modalidadeDescricao: dados?.modalidadeDescricao ?? null,
      quantidadeParcelas: Number(dados?.quantidadeParcelas),
      dataPrimeiraParcela: String(dados?.dataPrimeiraParcela || ''),
      observacoes: dados?.observacoes ?? null,
      boletos,
      chaveConfirmacao: dados?.chaveConfirmacao ?? null,
    });
    if (parc.jaGerado) {
      AuditLogger.log(ctx.userId || 'Sistema', ctx.companyId, 'PARCELAMENTO_CRIADO', `Confirmação repetida do pagamento ${parc.id}: nada gerado de novo`, 'DUPLICATE_ATTEMPT');
      return res.status(200).json({ ...(await getParcelamento(ctx.companyId, parc.id)), jaGerado: true });
    }
    AuditLogger.log(ctx.userId || 'Sistema', ctx.companyId, 'PARCELAMENTO_CRIADO', `Pagamento ${parc.id} criado com ${parc.quantidadeParcelas} conta(s) a receber`, 'SUCCESS');
    return res.status(201).json(await getParcelamento(ctx.companyId, parc.id));
  }),

  show: run('show', async (req, res) => res.json(await getParcelamento((req as any).companyId, String(req.params.id)))),

  update: run('update', async (req, res) => {
    const b = req.body || {};
    return res.json(await editarParcelamento(await ctxOf(req), String(req.params.id), {
      modalidade: b.modalidade, modalidadeDescricao: b.modalidadeDescricao, observacoes: b.observacoes,
      vencimentos: Array.isArray(b.vencimentos) ? b.vencimentos : undefined,
    }));
  }),

  cancel: run('cancel', async (req, res) =>
    res.json(await cancelarParcelamento(await ctxOf(req), String(req.params.id), String(req.body?.motivo || '')))),

  pay: run('pay', async (req, res) =>
    res.json(await registrarPagamento(await ctxOf(req), String(req.params.id), String(req.params.parcelaId), req.body || {}))),

  /** Edição de parcela já paga (somente administrador; conferido também no serviço). */
  editPayment: run('editPayment', async (req, res) => {
    const ctx = await ctxOf(req);
    const r = await editarPagamentoParcela(ctx, String(req.params.id), String(req.params.parcelaId), req.body || {});
    AuditLogger.log(ctx.userId || 'Sistema', ctx.companyId, 'PAGAMENTO_EDITADO', `Pagamento ${r.codigo}: dados da parcela ${req.params.parcelaId} já paga editados`, 'SUCCESS');
    return res.json(r);
  }),

  uploadComprovantes: run('uploadComprovantes', async (req, res) =>
    res.json(await enviarComprovantes(await ctxOf(req), String(req.params.id), String(req.params.parcelaId),
      ((req.files as Express.Multer.File[] | undefined) || []).map(f => asFile(f)!)))),

  replaceComprovante: run('replaceComprovante', async (req, res) =>
    res.json(await substituirComprovante(await ctxOf(req), String(req.params.id), String(req.params.parcelaId), String(req.params.anexoId), asFile(req.file)))),

  deleteComprovante: run('deleteComprovante', async (req, res) =>
    res.json(await excluirComprovante(await ctxOf(req), String(req.params.id), String(req.params.parcelaId), String(req.params.anexoId)))),

  downloadComprovante: run('downloadComprovante', async (req, res) =>
    res.json(await comprovanteUrlAdmin((req as any).companyId, String(req.params.id), String(req.params.parcelaId), String(req.params.anexoId)))),

  uploadBoleto: run('uploadBoleto', async (req, res) =>
    res.json(await enviarBoleto(await ctxOf(req), String(req.params.id), String(req.params.parcelaId), asFile(req.file)))),

  deleteBoleto: run('deleteBoleto', async (req, res) =>
    res.json(await excluirBoleto(await ctxOf(req), String(req.params.id), String(req.params.parcelaId)))),

  downloadBoleto: run('downloadBoleto', async (req, res) => {
    const r = await boletoUrlAdmin((req as any).companyId, String(req.params.id), String(req.params.parcelaId));
    return res.json({ url: r.url, nome: r.nome });
  }),
};

/** Montado em /financial/parcelamentos (depois do authMiddleware de /financial). */
export const parcelamentoRoutes = Router();
parcelamentoRoutes.use(requireRecebiveis);
parcelamentoRoutes.get('/', ParcelamentoController.list);
parcelamentoRoutes.get('/clientes', ParcelamentoController.clientes);
parcelamentoRoutes.get('/empresa', ParcelamentoController.empresa);
parcelamentoRoutes.get('/orcamentos-disponiveis', ParcelamentoController.orcamentosDisponiveis);
parcelamentoRoutes.post('/', withUpload(uploadBoletos.any()), ParcelamentoController.create);
parcelamentoRoutes.get('/:id', ParcelamentoController.show);
parcelamentoRoutes.put('/:id', ParcelamentoController.update);
parcelamentoRoutes.post('/:id/cancelar', ParcelamentoController.cancel);
parcelamentoRoutes.post('/:id/parcelas/:parcelaId/pagamento', ParcelamentoController.pay);
parcelamentoRoutes.put('/:id/parcelas/:parcelaId/pagamento', ParcelamentoController.editPayment);
parcelamentoRoutes.post('/:id/parcelas/:parcelaId/comprovantes', withUpload(uploadComprovantes.array('files', 10)), ParcelamentoController.uploadComprovantes);
parcelamentoRoutes.get('/:id/parcelas/:parcelaId/comprovantes/:anexoId', ParcelamentoController.downloadComprovante);
parcelamentoRoutes.put('/:id/parcelas/:parcelaId/comprovantes/:anexoId', withUpload(uploadComprovantes.single('file')), ParcelamentoController.replaceComprovante);
parcelamentoRoutes.delete('/:id/parcelas/:parcelaId/comprovantes/:anexoId', ParcelamentoController.deleteComprovante);
parcelamentoRoutes.get('/:id/parcelas/:parcelaId/boleto', ParcelamentoController.downloadBoleto);
parcelamentoRoutes.post('/:id/parcelas/:parcelaId/boleto', withUpload(uploadBoletos.single('file')), ParcelamentoController.uploadBoleto);
parcelamentoRoutes.delete('/:id/parcelas/:parcelaId/boleto', ParcelamentoController.deleteBoleto);
