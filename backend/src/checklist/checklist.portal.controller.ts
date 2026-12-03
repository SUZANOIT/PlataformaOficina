import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { basePrisma } from '../lib/prisma';
import { registrarAuditoria } from '../appMotorista/appMotorista.auditoria';
import { AppError } from '../appMotorista/appMotorista.scope';
import { getPortalScope, handlePortalError, PortalScope } from '../portalGestor/portalGestor.scope';
import {
  APLICACOES, CATEGORIAS, GRAVIDADES, TIPO_MODELO_CLIENTE, TIPOS_RESPOSTA, TIPOS_RESPOSTA_LISTA,
} from './checklist.padrao';
import { buscarModeloCliente, chaveItem, ModeloCliente, obterModelo, registrarVersao, vigenteDaOficina } from './checklist.service';

/**
 * Portal do Cliente → Gestão de Checklist (montado em /portal-gestor/checklist).
 *
 *   GET    /checklist                       configuração atual (personalizada ou a da oficina)
 *   POST   /checklist/personalizar          cria o checklist do cliente a partir do da oficina
 *   POST   /checklist/categorias            { versao, nome, descricao?, ordem?, ativo? }
 *   PUT    /checklist/categorias/:id        { versao, ... }
 *   DELETE /checklist/categorias/:id?versao exclusão lógica
 *   POST   /checklist/itens                 { versao, categoriaId, descricao, ... }
 *   PUT    /checklist/itens/:id             { versao, ... }
 *   DELETE /checklist/itens/:id?versao      exclusão lógica
 *   GET    /checklist/versoes               versões publicadas
 *   GET    /checklist/versoes/:versao       cópia completa de uma versão
 *
 * Cada alteração gera uma nova versão. `versao` é a versão que a tela carregou: se outra
 * pessoa alterou antes, a gravação é recusada (409) para não sobrescrever.
 * Nada é apagado: categoria e item excluídos ficam com excluidoEm, e os checklists já
 * feitos guardam a cópia do item e a versão usada.
 */

const texto = (max: number) => z.string().trim().max(max);
const opcional = (max: number) => texto(max).nullish().transform(v => v || null);
const versaoSchema = z.coerce.number().int().min(1);

const categoriaSchema = z.object({
  versao: versaoSchema,
  nome: texto(80).min(2, 'Informe o nome da categoria.'),
  descricao: opcional(300),
  ordem: z.coerce.number().int().min(0).max(9999).optional(),
  ativo: z.boolean().optional(),
});

const itemSchema = z.object({
  versao: versaoSchema,
  categoriaId: z.string().min(1).max(64),
  descricao: texto(120).min(2, 'Informe o nome do item.'),
  detalhe: opcional(300),
  tipoResposta: z.enum(TIPOS_RESPOSTA_LISTA),
  obrigatorio: z.boolean().default(true),
  permiteObservacao: z.boolean().default(true),
  permiteFoto: z.boolean().default(true),
  permiteNa: z.boolean().default(false),
  aplicacao: z.enum(APLICACOES).default('AMBOS'),
  gravidade: z.enum(GRAVIDADES as [string, ...string[]]).default('MEDIA'),
  impeditivo: z.boolean().default(false),
  ordem: z.coerce.number().int().min(0).max(9999).optional(),
  ativo: z.boolean().optional(),
});

/** Gravação: o administrador da oficina visualizando o portal não altera (o authMiddleware já bloqueia). */
function escopo(req: Request) {
  return getPortalScope(req);
}

function erro(res: Response, error: any, contexto: string) {
  if (error instanceof AppError) return res.status(error.status).json({ error: error.message, code: error.code });
  return handlePortalError(res, error, `checklist.${contexto}`);
}

const VERSAO_DESATUALIZADA = () =>
  new AppError(409, 'O checklist foi alterado por outra pessoa. Recarregue a página para ver a versão atual.', 'VERSAO_DESATUALIZADA');

async function modeloOuErro(scope: PortalScope) {
  const m = await buscarModeloCliente(scope.companyId, scope.clientId);
  if (!m) throw new AppError(409, 'Personalize o checklist antes de alterar.', 'CHECKLIST_NAO_PERSONALIZADO');
  return m;
}

/**
 * Executa uma alteração e publica uma nova versão (tudo ou nada). A versão anterior
 * fica guardada antes da alteração.
 */
async function alterar(scope: PortalScope, versaoEsperada: number, fn: (tx: Prisma.TransactionClient, m: ModeloCliente) => Promise<void>) {
  const m = await modeloOuErro(scope);
  if (m.versao !== versaoEsperada) throw VERSAO_DESATUALIZADA();
  await basePrisma.$transaction(async tx => {
    await registrarVersao(tx, m.id);
    await fn(tx, m);
    const r = await tx.checklistModelo.updateMany({
      where: { id: m.id, versao: versaoEsperada },
      data: { versao: { increment: 1 }, atualizadoPor: scope.userId },
    });
    if (r.count === 0) throw VERSAO_DESATUALIZADA();
    await registrarVersao(tx, m.id, scope.userId);
  });
  return m.versao + 1;
}

function itemView(it: ModeloCliente['itens'][number]) {
  return {
    id: it.id, categoriaId: it.categoriaId, descricao: it.descricao, detalhe: it.detalhe, tipoResposta: it.tipoResposta,
    obrigatorio: it.obrigatorio, permiteObservacao: it.permiteObservacao, permiteFoto: it.permiteFoto, permiteNa: it.permiteNa,
    aplicacao: it.aplicacao, gravidade: it.gravidade, impeditivo: it.impeditivo, ordem: it.ordem, ativo: it.ativo,
  };
}

function configuracaoView(m: ModeloCliente) {
  const itens = m.itens.filter(it => !it.excluidoEm);
  return {
    personalizado: true,
    modelo: { id: m.id, versao: m.versao, atualizadoEm: m.updatedAt },
    categorias: m.categorias.filter(c => !c.excluidoEm).map(c => ({
      id: c.id, nome: c.nome, descricao: c.descricao, ordem: c.ordem, ativo: c.ativo,
      itens: itens.filter(it => it.categoriaId === c.id).map(itemView),
    })),
  };
}

const opcoesView = {
  tiposResposta: Object.entries(TIPOS_RESPOSTA).map(([codigo, t]) => ({ codigo, rotulo: t.rotulo, valores: t.valores, falha: t.falha })),
  aplicacoes: [
    { codigo: 'CHECKIN', rotulo: 'Check-in (saída)' },
    { codigo: 'CHECKOUT', rotulo: 'Check-out (retorno)' },
    { codigo: 'AMBOS', rotulo: 'Check-in e check-out' },
  ],
  gravidades: GRAVIDADES,
};

/** Checklist da oficina (pré-viagem + retorno) unificado: item com o mesmo nome nos dois vale nos dois. */
async function padraoDaOficina(companyId: string) {
  const [pre, ret] = await Promise.all([obterModelo(companyId, 'PRE_VIAGEM'), obterModelo(companyId, 'RETORNO')]);
  const preItens = vigenteDaOficina(pre).itens;
  const retItens = vigenteDaOficina(ret).itens;
  const noRetorno = new Map(retItens.map(it => [chaveItem(it.descricao), it]));
  const usados = new Set<string>();
  const itens = preItens.map(it => {
    const chave = chaveItem(it.descricao);
    const r = noRetorno.get(chave);
    if (r) usados.add(chave);
    return { ...it, aplicacao: r ? 'AMBOS' : 'CHECKIN' };
  });
  for (const it of retItens) if (!usados.has(chaveItem(it.descricao))) itens.push({ ...it, aplicacao: 'CHECKOUT' });
  const categorias = Object.entries(CATEGORIAS)
    .map(([codigo, nome], i) => ({ codigo, nome, ordem: i + 1, itens: itens.filter(it => it.categoria === codigo) }))
    .filter(c => c.itens.length > 0);
  return { versaoPre: pre.versao, versaoRetorno: ret.versao, categorias };
}

export const ChecklistPortalController = {
  async configuracao(req: Request, res: Response) {
    try {
      const scope = escopo(req);
      const m = await buscarModeloCliente(scope.companyId, scope.clientId);
      if (m) return res.json({ ...configuracaoView(m), opcoes: opcoesView });
      // Ainda usa o checklist da oficina: mostra como ele fica ao personalizar
      const padrao = await padraoDaOficina(scope.companyId);
      return res.json({
        personalizado: false,
        modelo: null,
        categorias: padrao.categorias.map(c => ({
          id: c.codigo, nome: c.nome, descricao: null, ordem: c.ordem, ativo: true,
          itens: c.itens.map(it => ({
            id: it.id, categoriaId: c.codigo, descricao: it.descricao, detalhe: it.detalhe, tipoResposta: it.tipoResposta,
            obrigatorio: it.obrigatorio, permiteObservacao: it.permiteObservacao, permiteFoto: it.permiteFoto, permiteNa: it.permiteNa,
            aplicacao: it.aplicacao, gravidade: it.gravidade, impeditivo: it.impeditivo, ordem: it.ordem, ativo: true,
          })),
        })),
        opcoes: opcoesView,
      });
    } catch (error) {
      return erro(res, error, 'configuracao');
    }
  },

  /** Cria o checklist do cliente copiando o da oficina (pré-viagem e retorno num modelo só). */
  async personalizar(req: Request, res: Response) {
    try {
      const scope = escopo(req);
      if (await buscarModeloCliente(scope.companyId, scope.clientId)) {
        throw new AppError(409, 'O checklist da empresa já está personalizado.', 'JA_PERSONALIZADO');
      }
      const padrao = await padraoDaOficina(scope.companyId);
      try {
        await basePrisma.$transaction(async tx => {
          const modelo = await tx.checklistModelo.create({
            data: { companyId: scope.companyId, clientId: scope.clientId, escopo: scope.clientId, tipo: TIPO_MODELO_CLIENTE, atualizadoPor: scope.userId },
          });
          for (const c of padrao.categorias) {
            const cat = await tx.checklistCategoria.create({ data: { modeloId: modelo.id, nome: c.nome, ordem: c.ordem } });
            await tx.checklistModeloItem.createMany({
              data: c.itens.map((it, i) => ({
                modeloId: modelo.id, categoria: cat.id, categoriaId: cat.id, ordem: i + 1, descricao: it.descricao, detalhe: it.detalhe,
                gravidade: it.gravidade, impeditivo: it.impeditivo, fotoObrigatoria: it.fotoObrigatoria, permiteNa: it.permiteNa,
                tipoResposta: it.tipoResposta, obrigatorio: it.obrigatorio, permiteObservacao: it.permiteObservacao, permiteFoto: it.permiteFoto,
                aplicacao: it.aplicacao,
              })),
            });
          }
          await registrarVersao(tx, modelo.id, scope.userId);
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new AppError(409, 'O checklist da empresa já está personalizado.', 'JA_PERSONALIZADO');
        }
        throw error;
      }
      await auditar(req, scope, 'CHECKLIST_PERSONALIZADO', `a partir do checklist da oficina (pré-viagem v${padrao.versaoPre}, retorno v${padrao.versaoRetorno})`);
      return res.status(201).json({ ...configuracaoView((await buscarModeloCliente(scope.companyId, scope.clientId))!), opcoes: opcoesView });
    } catch (error) {
      return erro(res, error, 'personalizar');
    }
  },

  async criarCategoria(req: Request, res: Response) {
    try {
      const scope = escopo(req);
      const body = categoriaSchema.parse(req.body);
      let id = '';
      const versao = await alterar(scope, body.versao, async (tx, m) => {
        const ordem = body.ordem ?? Math.max(0, ...m.categorias.filter(c => !c.excluidoEm).map(c => c.ordem)) + 1;
        id = (await tx.checklistCategoria.create({
          data: { modeloId: m.id, nome: body.nome, descricao: body.descricao, ordem, ativo: body.ativo ?? true },
        })).id;
      });
      await auditar(req, scope, 'CHECKLIST_CATEGORIA_CRIADA', `${body.nome} · v${versao}`);
      return res.status(201).json(await respostaAtual(scope, { categoriaId: id }));
    } catch (error) {
      return erro(res, error, 'criarCategoria');
    }
  },

  async atualizarCategoria(req: Request, res: Response) {
    try {
      const scope = escopo(req);
      const body = categoriaSchema.parse(req.body);
      const id = String(req.params.id);
      const versao = await alterar(scope, body.versao, async (tx, m) => {
        const c = m.categorias.find(x => x.id === id && !x.excluidoEm);
        if (!c) throw new AppError(404, 'Categoria não encontrada.', 'CATEGORIA_NAO_ENCONTRADA');
        await tx.checklistCategoria.update({
          where: { id },
          data: { nome: body.nome, descricao: body.descricao, ordem: body.ordem ?? c.ordem, ativo: body.ativo ?? c.ativo },
        });
      });
      await auditar(req, scope, 'CHECKLIST_CATEGORIA_ALTERADA', `${body.nome} · v${versao}`);
      return res.json(await respostaAtual(scope));
    } catch (error) {
      return erro(res, error, 'atualizarCategoria');
    }
  },

  /** Exclusão lógica: a categoria e os itens dela saem da configuração; o histórico continua. */
  async excluirCategoria(req: Request, res: Response) {
    try {
      const scope = escopo(req);
      const versaoEsperada = versaoSchema.parse(req.query.versao);
      const id = String(req.params.id);
      let nome = '';
      const versao = await alterar(scope, versaoEsperada, async (tx, m) => {
        const c = m.categorias.find(x => x.id === id && !x.excluidoEm);
        if (!c) throw new AppError(404, 'Categoria não encontrada.', 'CATEGORIA_NAO_ENCONTRADA');
        nome = c.nome;
        const agora = new Date();
        await tx.checklistCategoria.update({ where: { id }, data: { excluidoEm: agora, ativo: false } });
        await tx.checklistModeloItem.updateMany({ where: { modeloId: m.id, categoriaId: id, excluidoEm: null }, data: { excluidoEm: agora, ativo: false } });
      });
      await auditar(req, scope, 'CHECKLIST_CATEGORIA_EXCLUIDA', `${nome} · v${versao}`);
      return res.json(await respostaAtual(scope));
    } catch (error) {
      return erro(res, error, 'excluirCategoria');
    }
  },

  async criarItem(req: Request, res: Response) {
    try {
      const scope = escopo(req);
      const body = itemSchema.parse(req.body);
      let id = '';
      const versao = await alterar(scope, body.versao, async (tx, m) => {
        categoriaValida(m, body.categoriaId);
        const ordem = body.ordem ?? Math.max(0, ...m.itens.filter(it => it.categoriaId === body.categoriaId && !it.excluidoEm).map(it => it.ordem)) + 1;
        id = (await tx.checklistModeloItem.create({ data: { modeloId: m.id, ...dadosItem(body), ordem, ativo: body.ativo ?? true } })).id;
      });
      await auditar(req, scope, 'CHECKLIST_ITEM_CRIADO', `${body.descricao} · v${versao}`);
      return res.status(201).json(await respostaAtual(scope, { itemId: id }));
    } catch (error) {
      return erro(res, error, 'criarItem');
    }
  },

  async atualizarItem(req: Request, res: Response) {
    try {
      const scope = escopo(req);
      const body = itemSchema.parse(req.body);
      const id = String(req.params.id);
      const versao = await alterar(scope, body.versao, async (tx, m) => {
        const it = m.itens.find(x => x.id === id && !x.excluidoEm);
        if (!it) throw new AppError(404, 'Item não encontrado.', 'ITEM_NAO_ENCONTRADO');
        categoriaValida(m, body.categoriaId);
        // O id do item continua o mesmo: rascunhos no aparelho e a comparação saída × retorno seguem valendo.
        // A versão anterior (com a configuração antiga) já está guardada.
        await tx.checklistModeloItem.update({ where: { id }, data: { ...dadosItem(body), ordem: body.ordem ?? it.ordem, ativo: body.ativo ?? it.ativo } });
      });
      await auditar(req, scope, 'CHECKLIST_ITEM_ALTERADO', `${body.descricao} · v${versao}`);
      return res.json(await respostaAtual(scope));
    } catch (error) {
      return erro(res, error, 'atualizarItem');
    }
  },

  /** Exclusão lógica: o item não aparece em novos checklists; respostas e fotos antigas continuam. */
  async excluirItem(req: Request, res: Response) {
    try {
      const scope = escopo(req);
      const versaoEsperada = versaoSchema.parse(req.query.versao);
      const id = String(req.params.id);
      let nome = '';
      const versao = await alterar(scope, versaoEsperada, async (tx, m) => {
        const it = m.itens.find(x => x.id === id && !x.excluidoEm);
        if (!it) throw new AppError(404, 'Item não encontrado.', 'ITEM_NAO_ENCONTRADO');
        nome = it.descricao;
        await tx.checklistModeloItem.update({ where: { id }, data: { excluidoEm: new Date(), ativo: false } });
      });
      await auditar(req, scope, 'CHECKLIST_ITEM_EXCLUIDO', `${nome} · v${versao}`);
      return res.json(await respostaAtual(scope));
    } catch (error) {
      return erro(res, error, 'excluirItem');
    }
  },

  async versoes(req: Request, res: Response) {
    try {
      const scope = escopo(req);
      const m = await buscarModeloCliente(scope.companyId, scope.clientId);
      if (!m) return res.json({ versoes: [] });
      const lista = await basePrisma.checklistModeloVersao.findMany({
        where: { modeloId: m.id },
        orderBy: { versao: 'desc' },
        select: { versao: true, createdAt: true, criadoPor: true, conteudo: true },
      });
      const autores = await nomesDeUsuarios(lista.map(v => v.criadoPor));
      const usos = await basePrisma.inspecao.groupBy({ by: ['modeloVersao'], where: { modeloId: m.id, clientId: scope.clientId }, _count: { _all: true } });
      return res.json({
        versoes: lista.map(v => {
          const c = v.conteudo as any;
          return {
            versao: v.versao, criadaEm: v.createdAt, criadaPor: v.criadoPor ? autores.get(v.criadoPor) || null : null,
            totalCategorias: (c?.categorias || []).length, totalItens: (c?.itens || []).filter((it: any) => it.ativo).length,
            checklistsRealizados: usos.find(u => u.modeloVersao === v.versao)?._count._all || 0,
            atual: v.versao === m.versao,
          };
        }),
      });
    } catch (error) {
      return erro(res, error, 'versoes');
    }
  },

  async versao(req: Request, res: Response) {
    try {
      const scope = escopo(req);
      const m = await buscarModeloCliente(scope.companyId, scope.clientId);
      const v = m && await basePrisma.checklistModeloVersao.findUnique({
        where: { modeloId_versao: { modeloId: m.id, versao: versaoSchema.parse(req.params.versao) } },
      });
      if (!v) throw new AppError(404, 'Versão não encontrada.', 'VERSAO_NAO_ENCONTRADA');
      return res.json({ versao: v.versao, criadaEm: v.createdAt, conteudo: v.conteudo });
    } catch (error) {
      return erro(res, error, 'versao');
    }
  },
};

function categoriaValida(m: ModeloCliente, categoriaId: string) {
  if (!m.categorias.some(c => c.id === categoriaId && !c.excluidoEm)) {
    throw new AppError(422, 'Categoria inválida.', 'CATEGORIA_INVALIDA');
  }
}

/** Campos do item. Itens que nunca geram falha (numérico, texto) não podem ser impeditivos. */
function dadosItem(body: z.infer<typeof itemSchema>) {
  const geraFalha = TIPOS_RESPOSTA[body.tipoResposta].falha != null;
  return {
    categoria: body.categoriaId, categoriaId: body.categoriaId, descricao: body.descricao, detalhe: body.detalhe,
    tipoResposta: body.tipoResposta, obrigatorio: body.obrigatorio, permiteObservacao: body.permiteObservacao,
    permiteFoto: body.permiteFoto, fotoObrigatoria: false, permiteNa: body.permiteNa, aplicacao: body.aplicacao,
    gravidade: body.gravidade, impeditivo: geraFalha && body.impeditivo,
  };
}

async function respostaAtual(scope: PortalScope, criado?: { categoriaId?: string; itemId?: string }) {
  const m = await modeloOuErro(scope);
  return { ...configuracaoView(m), opcoes: opcoesView, ...(criado || {}) };
}

async function nomesDeUsuarios(ids: (string | null)[]) {
  const unicos = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unicos.length) return new Map<string, string>();
  const users = await basePrisma.user.findMany({ where: { id: { in: unicos } }, select: { id: true, name: true } });
  return new Map(users.map(u => [u.id, u.name]));
}

function auditar(req: Request, scope: PortalScope, acao: string, detalhes: string) {
  return registrarAuditoria(req, { userId: scope.userId, companyId: scope.companyId, clientId: scope.clientId, acao, resultado: 'SUCESSO', detalhes });
}

