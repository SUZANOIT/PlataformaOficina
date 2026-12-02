import { Request, Response } from 'express';
import { z } from 'zod';
import { basePrisma } from '../lib/prisma';
import { registrarAuditoria } from '../appMotorista/appMotorista.auditoria';
import { AppError, handleAppError } from '../appMotorista/appMotorista.scope';
import { CATEGORIAS, GRAVIDADES, TIPOS_CHECKLIST } from './checklist.padrao';
import { nomeCategoria, obterModelo, registrarVersao } from './checklist.service';

/**
 * Sistema da oficina (usuário com nível Administrador):
 *   GET  /checklist-app/modelo?tipo=PRE_VIAGEM
 *   PUT  /checklist-app/modelo                       substitui os itens e incrementa a versão
 *   GET  /checklist-app/ocorrencias?status=ABERTA&impeditiva=1
 *   PUT  /checklist-app/ocorrencias/:id/resolver     { resolucao }
 */

function escopoOficina(req: Request) {
  const roles = (req as any).roles || {};
  const companyId = (req as any).companyId as string | undefined;
  if (!roles.admin || !companyId) throw new AppError(403, 'Apenas administradores da oficina podem configurar o checklist do aplicativo.', 'FORBIDDEN');
  return { companyId, userId: (req as any).userId as string };
}

const itemSchema = z.object({
  id: z.string().max(64).optional(),
  categoria: z.enum(Object.keys(CATEGORIAS) as [string, ...string[]]),
  descricao: z.string().trim().min(2).max(120),
  gravidade: z.enum(GRAVIDADES as [string, ...string[]]),
  impeditivo: z.boolean(),
  fotoObrigatoria: z.boolean().default(true),
  permiteNa: z.boolean().default(false),
});

const salvarSchema = z.object({
  tipo: z.enum(TIPOS_CHECKLIST).default('PRE_VIAGEM'),
  // Versão que a tela carregou: evita sobrescrever a alteração de outro administrador
  versao: z.number().int().min(1),
  itens: z.array(itemSchema).min(1).max(200),
});

const modeloView = (m: Awaited<ReturnType<typeof obterModelo>>) => ({
  id: m.id,
  tipo: m.tipo,
  versao: m.versao,
  atualizadoEm: m.updatedAt,
  categorias: CATEGORIAS,
  itens: m.itens.filter(it => it.ativo).map(it => ({
    id: it.id, categoria: it.categoria, ordem: it.ordem, descricao: it.descricao, gravidade: it.gravidade,
    impeditivo: it.impeditivo, fotoObrigatoria: it.fotoObrigatoria, permiteNa: it.permiteNa,
  })),
});

export const ChecklistOficinaController = {
  async modelo(req: Request, res: Response) {
    try {
      const { companyId } = escopoOficina(req);
      const tipo = z.enum(TIPOS_CHECKLIST).catch('PRE_VIAGEM').parse(req.query.tipo);
      return res.json(modeloView(await obterModelo(companyId, tipo)));
    } catch (error) {
      return handleAppError(res, error, 'checklistOficina.modelo');
    }
  },

  async salvar(req: Request, res: Response) {
    try {
      const { companyId, userId } = escopoOficina(req);
      const body = salvarSchema.parse(req.body);
      const atual = await obterModelo(companyId, body.tipo);
      if (atual.versao !== body.versao) {
        throw new AppError(409, 'O checklist foi alterado por outra pessoa. Recarregue a página para ver a versão atual.', 'VERSAO_DESATUALIZADA');
      }
      const idsAtuais = new Set(atual.itens.map(it => it.id));
      const enviados = body.itens.filter(it => it.id && idsAtuais.has(it.id)).map(it => it.id!);
      const contagem: Record<string, number> = {};
      const ordem = (cat: string) => (contagem[cat] = (contagem[cat] || 0) + 1);

      await basePrisma.$transaction(async tx => {
        await registrarVersao(tx, atual.id);
        // Itens removidos ficam inativos: inspeções antigas guardam a cópia do item
        await tx.checklistModeloItem.updateMany({ where: { modeloId: atual.id, id: { notIn: enviados } }, data: { ativo: false } });
        for (const it of body.itens) {
          const dados = {
            categoria: it.categoria, ordem: ordem(it.categoria), descricao: it.descricao, gravidade: it.gravidade,
            impeditivo: it.impeditivo, fotoObrigatoria: it.fotoObrigatoria, permiteNa: it.permiteNa, ativo: true,
          };
          if (it.id && idsAtuais.has(it.id)) await tx.checklistModeloItem.update({ where: { id: it.id }, data: dados });
          else await tx.checklistModeloItem.create({ data: { ...dados, modeloId: atual.id } });
        }
        const r = await tx.checklistModelo.updateMany({ where: { id: atual.id, versao: atual.versao }, data: { versao: { increment: 1 }, atualizadoPor: userId } });
        if (r.count === 0) throw new AppError(409, 'O checklist foi alterado por outra pessoa. Recarregue a página para ver a versão atual.', 'VERSAO_DESATUALIZADA');
        // Cópia da versão anterior (se ainda não existia) e da nova
        await registrarVersao(tx, atual.id, userId);
      });

      await registrarAuditoria(req, { userId, companyId, acao: 'CHECKLIST_MODELO_ALTERADO', resultado: 'SUCESSO', detalhes: `${body.tipo} v${atual.versao + 1} · ${body.itens.length} itens` });
      return res.json(modeloView(await obterModelo(companyId, body.tipo)));
    } catch (error) {
      return handleAppError(res, error, 'checklistOficina.salvar');
    }
  },

  async ocorrencias(req: Request, res: Response) {
    try {
      const { companyId } = escopoOficina(req);
      const status = req.query.status === 'RESOLVIDA' ? 'RESOLVIDA' : 'ABERTA';
      const lista = await basePrisma.ocorrencia.findMany({
        where: { companyId, status, ...(req.query.impeditiva === '1' ? { impeditiva: true } : {}) },
        orderBy: [{ impeditiva: 'desc' }, { createdAt: 'desc' }],
        take: 200,
        select: {
          id: true, categoria: true, categoriaNome: true, item: true, observacao: true, gravidade: true, impeditiva: true, novaAvaria: true, status: true,
          resolucao: true, resolvidaEm: true, createdAt: true,
          vehicle: { select: { id: true, placa: true, marca: true, modelo: true } },
          client: { select: { id: true, nome: true, empresa: true } },
          inspecao: { select: { id: true, tipo: true, autorNome: true, finalizadaEm: true, km: true } },
        },
      });
      return res.json({
        ocorrencias: lista.map(o => ({ ...o, categoriaNome: nomeCategoria(o), client: { id: o.client.id, nome: o.client.empresa || o.client.nome } })),
      });
    } catch (error) {
      return handleAppError(res, error, 'checklistOficina.ocorrencias');
    }
  },

  async resolver(req: Request, res: Response) {
    try {
      const { companyId, userId } = escopoOficina(req);
      const { resolucao } = z.object({ resolucao: z.string().trim().min(3, 'Descreva o que foi feito.').max(1000) }).parse(req.body);
      const r = await basePrisma.ocorrencia.updateMany({
        where: { id: String(req.params.id), companyId, status: 'ABERTA' },
        data: { status: 'RESOLVIDA', resolucao, resolvidaEm: new Date(), resolvidaPor: userId },
      });
      if (r.count === 0) throw new AppError(404, 'Ocorrência não encontrada ou já resolvida.', 'OCORRENCIA_NAO_ENCONTRADA');
      const o = await basePrisma.ocorrencia.findUniqueOrThrow({ where: { id: String(req.params.id) }, select: { clientId: true, vehicleId: true, item: true } });
      await registrarAuditoria(req, { userId, companyId, clientId: o.clientId, acao: 'OCORRENCIA_RESOLVIDA', resultado: 'SUCESSO', detalhes: `${o.item} · veículo ${o.vehicleId}` });
      return res.json({ success: true });
    } catch (error) {
      return handleAppError(res, error, 'checklistOficina.resolver');
    }
  },
};
