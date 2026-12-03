import { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { basePrisma } from '../lib/prisma';
import { hashConteudo } from '../checklist/checklist.service';
import { registrarAuditoria } from '../appMotorista/appMotorista.auditoria';
import { AppError, DriverScope, getDriverScope, handleAppError } from '../appMotorista/appMotorista.scope';
import { buscarVeiculoAutorizado } from '../appMotorista/appMotorista.veiculos';
import { autorDaInspecao, dispositivoDaSessao, doAutor, localizacaoSchema } from '../appMotorista/appMotorista.inspecoes';
import {
  abastecimentoInclude, abastecimentoView, arquivoSelect, arquivoView, cnpjValido, dataFoiAjustada, EXTENSAO, MAX_AJUSTE_DATA_DIAS, tanqueDescricao,
  MAX_ARQUIVOS_POR_REGISTRO, MAX_TAMANHO_ARQUIVO, tipoPorAssinatura, TIPOS_ARQUIVO, totalConfere,
} from './gestaoVeiculos.common';
import { ArmazenamentoIndisponivel, descartarArquivo, salvarArquivo, sha256 } from './gestaoVeiculos.storage';

/**
 * Gestão de Veículos — API do App Motorista (montada em /app-motorista):
 *   GET  /combustiveis              lista de combustíveis ativos (mantida no banco)
 *   POST /abastecimentos            registro de abastecimento (idempotente pelo id do aparelho)
 *   GET  /abastecimentos            abastecimentos do próprio usuário (?vehicleId=)
 *   GET  /abastecimentos/:id        detalhe (só do autor)
 *   PUT  /arquivos/:id              foto do checklist ou comprovante (multipart, campo "arquivo"; idempotente)
 *
 * O motorista é o do token (CPF do login) e só registra caminhões vinculados a ele.
 * Os registros recebidos são imutáveis (sem rota de alteração; trigger no banco).
 */

const MAX_FUTURO_MS = 10 * 60 * 1000; // tolerância para o relógio do aparelho

const abastecimentoSchema = z.object({
  id: z.string().uuid(),
  vehicleId: z.string().min(1).max(64),
  km: z.number().int().min(0).max(9_999_999),
  combustivel: z.string().trim().min(1).max(40),
  // Obrigatório no app atual; versões anteriores não enviam (fica nulo = parcial)
  tanqueCheio: z.boolean().nullish(),
  litros: z.number().positive().max(5_000),
  valorLitro: z.number().positive().max(100),
  valorTotal: z.number().positive().max(1_000_000),
  postoNome: z.string().trim().max(120).nullish(),
  postoCnpj: z.string().trim().max(20).nullish(),
  observacoes: z.string().trim().max(2000).nullish(),
  abastecidoEm: z.coerce.date(),
  criadoEm: z.coerce.date(),
  localizacao: localizacaoSchema.nullish(),
});

/** A chave de idempotência é o id do registro; o cabeçalho, se enviado, precisa ser igual. */
function conferirChave(req: Request, id: string) {
  const chave = req.header('Idempotency-Key');
  if (chave && chave !== id) throw new AppError(400, 'Chave de idempotência diferente do identificador do registro.', 'CHAVE_DIVERGENTE');
}

const arredonda = (v: number, casas: number) => Math.round(v * 10 ** casas) / 10 ** casas;

function hashAbastecimento(scope: DriverScope, body: z.infer<typeof abastecimentoSchema>, postoCnpj: string | null) {
  return hashConteudo({
    id: body.id, vehicleId: body.vehicleId, km: body.km, combustivel: body.combustivel,
    litros: arredonda(body.litros, 3), valorLitro: arredonda(body.valorLitro, 3), valorTotal: arredonda(body.valorTotal, 2),
    postoNome: body.postoNome || null, postoCnpj, observacoes: body.observacoes || null,
    abastecidoEm: body.abastecidoEm.toISOString(), criadoEm: body.criadoEm.toISOString(),
    // Só entra no hash quando enviado: reenvios de versões anteriores continuam idempotentes
    ...(body.tanqueCheio != null ? { tanqueCheio: body.tanqueCheio } : {}),
    autor: { tipo: scope.tipo, id: scope.driverId || scope.userId },
    ...(body.localizacao ? { localizacao: body.localizacao } : {}),
  });
}

const doAutorAbastecimento = (scope: DriverScope): Prisma.AbastecimentoWhereInput => doAutor(scope) as Prisma.AbastecimentoWhereInput;

const ipDe = (req: Request) => req.ip || req.socket?.remoteAddress || null;

// ---------------------------------------------------------------- upload
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_TAMANHO_ARQUIVO, files: 1, fields: 10 } });

/** Recebe o arquivo do formulário multipart (campo "arquivo") com erros em JSON. */
export function receberArquivo(req: Request, res: Response, next: NextFunction) {
  upload.single('arquivo')(req, res, (err: any) => {
    if (!err) return next();
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: `Arquivo maior que ${MAX_TAMANHO_ARQUIVO / 1024 / 1024} MB.`, code: 'ARQUIVO_GRANDE' });
    }
    return res.status(400).json({ error: 'Envio do arquivo inválido.', code: 'ARQUIVO_INVALIDO' });
  });
}

const arquivoSchema = z.object({
  registroTipo: z.enum(['INSPECAO', 'ABASTECIMENTO']),
  registroId: z.string().uuid(),
  tipo: z.enum(TIPOS_ARQUIVO),
  itemId: z.string().min(1).max(64).nullish(),
  capturadoEm: z.coerce.date().nullish(),
});

export const GestaoVeiculosAppController = {
  /** POST /app-motorista/abastecimentos */
  async enviarAbastecimento(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      const body = abastecimentoSchema.parse(req.body);
      conferirChave(req, body.id);

      const postoCnpj = body.postoCnpj ? body.postoCnpj.replace(/\D/g, '') : null;
      const hash = hashAbastecimento(scope, body, postoCnpj);

      // Reenvio (rede instável, fila offline): devolve o que já foi gravado, sem duplicar
      const existente = await basePrisma.abastecimento.findUnique({ where: { id: body.id }, include: abastecimentoInclude });
      if (existente) {
        const mesmoAutor = await basePrisma.abastecimento.count({ where: { id: body.id, ...doAutorAbastecimento(scope) } });
        if (!mesmoAutor || existente.conteudoHash !== hash) throw new AppError(409, 'Identificador de abastecimento já utilizado.', 'ID_EM_USO');
        return res.status(200).json({ ...abastecimentoView(existente), duplicado: true });
      }

      const veiculo = await buscarVeiculoAutorizado(scope, body.vehicleId);

      if (postoCnpj && !cnpjValido(postoCnpj)) throw new AppError(422, 'CNPJ do posto inválido.', 'CNPJ_INVALIDO');
      if (!totalConfere(body.litros, body.valorLitro, body.valorTotal)) {
        throw new AppError(422, 'O valor total não confere com litros × valor por litro.', 'VALOR_TOTAL_DIVERGENTE');
      }
      const limite = Date.now() + MAX_FUTURO_MS;
      if (body.abastecidoEm.getTime() > limite || body.criadoEm.getTime() > limite) {
        throw new AppError(422, 'Data e hora do aparelho inválidas. Ajuste o relógio do celular.', 'DATA_INVALIDA');
      }
      // Data ajustada pelo motorista: no máximo 7 dias antes do registro (o registro offline conta do momento em que foi feito)
      if (body.criadoEm.getTime() - body.abastecidoEm.getTime() > MAX_AJUSTE_DATA_DIAS * 86400_000) {
        throw new AppError(422, `A data do abastecimento pode ser ajustada em até ${MAX_AJUSTE_DATA_DIAS} dias.`, 'DATA_FORA_DO_LIMITE');
      }
      const combustivel = await basePrisma.combustivel.findUnique({ where: { codigo: body.combustivel } });
      if (!combustivel || !combustivel.ativo) throw new AppError(422, 'Combustível inválido. Atualize a lista e escolha de novo.', 'COMBUSTIVEL_INVALIDO');
      const dataAjustada = dataFoiAjustada(body.abastecidoEm, body.criadoEm);

      const autor = await autorDaInspecao(scope);
      const dispositivo = await dispositivoDaSessao(scope);

      let criado;
      try {
        criado = await basePrisma.$transaction(async tx => {
          const a = await tx.abastecimento.create({
            data: {
              id: body.id, companyId: scope.companyId, clientId: scope.clientId!, vehicleId: veiculo.id, subfrota: veiculo.subfrota || null,
              driverId: scope.driverId, userId: scope.userId, autorNome: autor.nome, autorCpf: autor.cpf,
              km: body.km, combustivel: body.combustivel, tanqueCheio: body.tanqueCheio ?? null, dataAjustada,
              litros: arredonda(body.litros, 3), valorLitro: arredonda(body.valorLitro, 3), valorTotal: arredonda(body.valorTotal, 2),
              postoNome: body.postoNome || null, postoCnpj, observacoes: body.observacoes || null,
              latitude: body.localizacao?.latitude ?? null, longitude: body.localizacao?.longitude ?? null,
              precisaoMetros: body.localizacao?.precisaoMetros ?? null,
              abastecidoEm: body.abastecidoEm, criadoEm: body.criadoEm, dispositivo: dispositivo || null, conteudoHash: hash,
            },
            include: abastecimentoInclude,
          });
          // Histórico do veículo (sem valor: o combustível não entra nos custos da oficina)
          await tx.vehicleEvent.create({
            data: {
              veiculoId: veiculo.id, tipo: 'ABASTECIMENTO', data: body.abastecidoEm, km: body.km, abastecimentoId: body.id,
              descricao: `Abastecimento pelo App Motorista: ${body.litros.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} L de ${combustivel.nome} · ${tanqueDescricao(body.tanqueCheio ?? null).toLowerCase()}${dataAjustada ? ' · data ajustada' : ''} · ${autor.nome}`,
            },
          });
          // KM informado atualiza o cadastro só para cima (mesma regra do checklist)
          if (body.km > veiculo.kmAtual) {
            const atualizado = await tx.vehicle.updateMany({ where: { id: veiculo.id, kmAtual: { lt: body.km } }, data: { kmAtual: body.km } });
            if (atualizado.count > 0) {
              await tx.vehicleEvent.create({
                data: { veiculoId: veiculo.id, tipo: 'KM', data: new Date(), km: body.km, descricao: `KM informado no abastecimento por ${autor.nome}` },
              });
            }
          }
          return a;
        });
      } catch (error) {
        // Mesmo id enviado em paralelo: a outra requisição gravou primeiro
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const gravado = await basePrisma.abastecimento.findFirst({ where: { id: body.id, ...doAutorAbastecimento(scope) }, include: abastecimentoInclude });
          if (gravado && gravado.conteudoHash === hash) return res.status(200).json({ ...abastecimentoView(gravado), duplicado: true });
          throw new AppError(409, 'Identificador de abastecimento já utilizado.', 'ID_EM_USO');
        }
        throw error;
      }

      await registrarAuditoria(req, {
        driverId: scope.driverId, userId: scope.userId, companyId: scope.companyId, clientId: scope.clientId,
        acao: 'APP_ABASTECIMENTO_ENVIADO', resultado: 'SUCESSO',
        detalhes: `${criado.id} · ${veiculo.placa} · ${body.litros} L · ip ${ipDe(req) || '-'}`,
      });
      return res.status(201).json({ ...abastecimentoView(criado), duplicado: false });
    } catch (error) {
      return handleAppError(res, error, 'abastecimentos.enviar');
    }
  },

  /** GET /app-motorista/combustiveis — combustíveis ativos, na ordem da lista. */
  async combustiveis(req: Request, res: Response) {
    try {
      getDriverScope(req);
      const lista = await basePrisma.combustivel.findMany({ where: { ativo: true }, select: { codigo: true, nome: true, familia: true }, orderBy: [{ ordem: 'asc' }, { nome: 'asc' }] });
      return res.json({ combustiveis: lista });
    } catch (error) {
      return handleAppError(res, error, 'combustiveis.listar');
    }
  },

  /** GET /app-motorista/abastecimentos?vehicleId=&limite= */
  async listarAbastecimentos(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      const vehicleId = typeof req.query.vehicleId === 'string' ? req.query.vehicleId.slice(0, 64) : undefined;
      const limite = Math.min(Math.max(Number(req.query.limite) || 30, 1), 100);
      const lista = await basePrisma.abastecimento.findMany({
        where: { ...doAutorAbastecimento(scope), ...(vehicleId ? { vehicleId } : {}) },
        orderBy: { abastecidoEm: 'desc' },
        take: limite,
        include: abastecimentoInclude,
      });
      return res.json({ abastecimentos: lista.map(abastecimentoView) });
    } catch (error) {
      return handleAppError(res, error, 'abastecimentos.listar');
    }
  },

  /** GET /app-motorista/abastecimentos/:id */
  async detalheAbastecimento(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      const a = await basePrisma.abastecimento.findFirst({ where: { id: String(req.params.id), ...doAutorAbastecimento(scope) }, include: abastecimentoInclude });
      if (!a) throw new AppError(404, 'Abastecimento não encontrado.', 'ABASTECIMENTO_NAO_ENCONTRADO');
      return res.json(abastecimentoView(a));
    } catch (error) {
      return handleAppError(res, error, 'abastecimentos.detalhe');
    }
  },

  /** PUT /app-motorista/arquivos/:id (multipart: arquivo + registroTipo, registroId, tipo, itemId?, capturadoEm?) */
  async enviarArquivo(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      const id = z.string().uuid().parse(req.params.id);
      conferirChave(req, id);
      const campos = arquivoSchema.parse(req.body || {});
      const file = (req as any).file as Express.Multer.File | undefined;
      if (!file || !file.buffer?.length) throw new AppError(400, 'Envie o arquivo no campo "arquivo".', 'ARQUIVO_AUSENTE');

      const hash = sha256(file.buffer);
      const vinculo = campos.registroTipo === 'INSPECAO' ? { inspecaoId: campos.registroId } : { abastecimentoId: campos.registroId };

      // Reenvio do mesmo arquivo: devolve o já gravado
      const existente = await basePrisma.gestaoVeiculoArquivo.findUnique({ where: { id } });
      if (existente) {
        const igual = existente.sha256 === hash && existente.inspecaoId === (vinculo.inspecaoId ?? null)
          && existente.abastecimentoId === (vinculo.abastecimentoId ?? null)
          && (scope.tipo === 'MOTORISTA' ? existente.driverId === scope.driverId : existente.userId === scope.userId);
        if (!igual) throw new AppError(409, 'Identificador de arquivo já utilizado.', 'ID_EM_USO');
        return res.status(200).json({ ...arquivoView(existente), duplicado: true });
      }

      // O registro precisa ser do próprio usuário, e o caminhão ainda vinculado a ele
      let registro: { vehicleId: string; clientId: string; itens?: Set<string> };
      if (campos.registroTipo === 'INSPECAO') {
        if (campos.tipo === 'COMPROVANTE') throw new AppError(400, 'Comprovante é do abastecimento.', 'TIPO_INVALIDO');
        const insp = await basePrisma.inspecao.findFirst({
          where: { id: campos.registroId, ...doAutor(scope) },
          select: { vehicleId: true, clientId: true, respostas: { select: { itemId: true } } },
        });
        if (!insp) throw new AppError(404, 'Checklist não encontrado. Envie o checklist antes das fotos.', 'REGISTRO_NAO_ENCONTRADO');
        registro = { vehicleId: insp.vehicleId, clientId: insp.clientId, itens: new Set(insp.respostas.map(r => r.itemId)) };
        if (campos.tipo === 'FOTO_ITEM' && (!campos.itemId || !registro.itens!.has(campos.itemId))) {
          throw new AppError(400, 'Item do checklist inválido para a foto.', 'ITEM_INVALIDO');
        }
      } else {
        if (campos.tipo !== 'COMPROVANTE') throw new AppError(400, 'No abastecimento só é aceito o comprovante.', 'TIPO_INVALIDO');
        const ab = await basePrisma.abastecimento.findFirst({ where: { id: campos.registroId, ...doAutorAbastecimento(scope) }, select: { vehicleId: true, clientId: true } });
        if (!ab) throw new AppError(404, 'Abastecimento não encontrado. Envie o abastecimento antes do comprovante.', 'REGISTRO_NAO_ENCONTRADO');
        registro = ab;
      }
      await buscarVeiculoAutorizado(scope, registro.vehicleId);

      const contentType = tipoPorAssinatura(file.buffer);
      if (!contentType || (contentType === 'application/pdf' && campos.tipo !== 'COMPROVANTE')) {
        throw new AppError(415, campos.tipo === 'COMPROVANTE' ? 'Envie uma foto (JPG, PNG, WEBP, HEIC) ou PDF.' : 'Envie uma foto (JPG, PNG, WEBP ou HEIC).', 'TIPO_ARQUIVO');
      }
      const total = await basePrisma.gestaoVeiculoArquivo.count({ where: vinculo });
      if (total >= MAX_ARQUIVOS_POR_REGISTRO) throw new AppError(422, 'Limite de arquivos deste registro atingido.', 'LIMITE_ARQUIVOS');

      const salvo = await salvarArquivo({
        clientId: registro.clientId, vehicleId: registro.vehicleId, tipo: campos.tipo, buffer: file.buffer, contentType,
        nome: `${id}.${EXTENSAO[contentType]}`,
        segmento: `${campos.registroTipo === 'INSPECAO' ? 'CHECKLIST' : 'ABASTECIMENTO'}-${campos.registroId}`,
      });

      let criado;
      try {
        criado = await basePrisma.gestaoVeiculoArquivo.create({
          data: {
            id, companyId: scope.companyId, clientId: registro.clientId, vehicleId: registro.vehicleId,
            driverId: scope.driverId, userId: scope.userId, ...vinculo,
            tipo: campos.tipo, itemId: campos.tipo === 'FOTO_ITEM' ? campos.itemId! : null,
            bucket: salvo.bucket, storageKey: salvo.key, contentType, tamanho: file.buffer.length, sha256: hash,
            capturadoEm: campos.capturadoEm || null,
          },
          select: arquivoSelect,
        });
      } catch (error) {
        await descartarArquivo(salvo.bucket, salvo.key);
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const gravado = await basePrisma.gestaoVeiculoArquivo.findUnique({ where: { id } });
          if (gravado && gravado.sha256 === hash) return res.status(200).json({ ...arquivoView(gravado), duplicado: true });
          throw new AppError(409, 'Identificador de arquivo já utilizado.', 'ID_EM_USO');
        }
        throw error;
      }
      return res.status(201).json({ ...arquivoView(criado), duplicado: false });
    } catch (error) {
      if (error instanceof ArmazenamentoIndisponivel) return res.status(503).json({ error: error.message, code: 'STORAGE_INDISPONIVEL' });
      return handleAppError(res, error, 'arquivos.enviar');
    }
  },
};
