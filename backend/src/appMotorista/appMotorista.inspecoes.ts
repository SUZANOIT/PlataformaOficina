import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { basePrisma } from '../lib/prisma';
import { mascararCpf } from './cpf';
import { registrarAuditoria } from './appMotorista.auditoria';
import { AppError, DriverScope, getDriverScope, handleAppError } from './appMotorista.scope';
import { buscarVeiculoAutorizado, veiculoView } from './appMotorista.veiculos';
import {
  avaliarInspecao, avaliarResposta, chaveItem, exigeAppAtualizado, hashConteudo, modeloParaApp, nomeCategoria, obterModeloVigente, ordenarRespostas,
  registrarVersao, STATUS_DESCRICAO,
} from '../checklist/checklist.service';
import { COMBUSTIVEIS, CONDICOES_GERAIS, TIPOS_CHECKLIST, VALOR_ROTULO } from '../checklist/checklist.padrao';
import { VehicleStatusConflictError, applyVehicleStatus, vehicleStatusAfterChecklist } from '../services/vehicleStatus.service';

/**
 * Inspeções do App Motorista (Fase 5: pré-viagem; Fase 6: retorno).
 *   GET  /app-motorista/checklist/modelo?tipo=PRE_VIAGEM
 *   POST /app-motorista/inspecoes            envio da inspeção finalizada (idempotente pelo id do aparelho)
 *   GET  /app-motorista/inspecoes            histórico do usuário (?vehicleId=)
 *   GET  /app-motorista/inspecoes/:id        detalhe (só do próprio autor)
 *
 * O resultado (aprovado/reprovado) é sempre calculado aqui; a inspeção recebida é imutável.
 */

const MAX_FUTURO_MS = 10 * 60 * 1000; // tolerância para o relógio do aparelho

export const localizacaoSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  precisaoMetros: z.number().min(0).max(100_000).nullish(),
});

const inspecaoSchema = z.object({
  id: z.string().uuid(),
  tipo: z.enum(TIPOS_CHECKLIST),
  vehicleId: z.string().min(1).max(64),
  km: z.number().int().min(0).max(9_999_999),
  modeloId: z.string().min(1).max(64),
  modeloVersao: z.number().int().min(1),
  iniciadaEm: z.coerce.date(),
  finalizadaEm: z.coerce.date(),
  observacoes: z.string().trim().max(2000).nullish(),
  // Checklist de retorno
  combustivel: z.enum(COMBUSTIVEIS).nullish(),
  condicaoGeral: z.enum(CONDICOES_GERAIS).nullish(),
  declaracaoAceita: z.literal(true, { message: 'Confirme a declaração para enviar a inspeção.' }),
  // Localização do aparelho ao finalizar (opcional; versões antigas do app não enviam)
  localizacao: localizacaoSchema.nullish(),
  respostas: z.array(z.object({
    itemId: z.string().min(1).max(64),
    // OK / NÃO OK / N/A (itens OK / Não OK, e N/A em qualquer tipo que permita)
    resposta: z.enum(['OK', 'NAO_OK', 'NA']).nullish(),
    // Tipos novos: SIM/NAO, CONFORME/NAO_CONFORME, BOM/REGULAR/RUIM, número ou texto
    valor: z.union([z.string().max(1000), z.number()]).nullish(),
    observacao: z.string().trim().max(1000).nullish(),
    respondidoEm: z.coerce.date().nullish(),
  })).min(1).max(300),
});

const ipDe = (req: Request) => req.ip || req.socket?.remoteAddress || null;

/** Inspeções que o usuário do app pode ver: as que ele mesmo fez. */
export function doAutor(scope: DriverScope): Prisma.InspecaoWhereInput {
  return scope.tipo === 'MOTORISTA'
    ? { driverId: scope.driverId, companyId: scope.companyId, clientId: scope.clientId }
    : { userId: scope.userId, companyId: scope.companyId };
}

export async function autorDaInspecao(scope: DriverScope) {
  if (scope.tipo === 'MOTORISTA') {
    const d = await basePrisma.fleetDriver.findUniqueOrThrow({ where: { id: scope.driverId }, select: { nome: true, cpf: true } });
    return { nome: d.nome, cpf: mascararCpf(d.cpf) };
  }
  const u = await basePrisma.user.findUniqueOrThrow({ where: { id: scope.userId }, select: { name: true, appAdminCredencial: { select: { cpf: true } } } });
  return { nome: u.name, cpf: mascararCpf(u.appAdminCredencial?.cpf || '') };
}

/** Aparelho da sessão atual (gravado nos registros enviados). */
export async function dispositivoDaSessao(scope: DriverScope) {
  return scope.tipo === 'MOTORISTA'
    ? (await basePrisma.fleetDriverSession.findUnique({ where: { id: scope.sessionId }, select: { dispositivo: true } }))?.dispositivo
    : (await basePrisma.appAdminSession.findUnique({ where: { id: scope.sessionId }, select: { dispositivo: true } }))?.dispositivo;
}

const detalheInclude = {
  respostas: { orderBy: [{ categoria: 'asc' }, { ordem: 'asc' }] },
  vehicle: { select: { id: true, placa: true, marca: true, modelo: true } },
  inspecaoSaida: { select: { id: true, km: true, finalizadaEm: true, autorNome: true, status: true } },
  retorno: { select: { id: true, km: true, finalizadaEm: true, status: true } },
} satisfies Prisma.InspecaoInclude;

type InspecaoDetalhe = Prisma.InspecaoGetPayload<{ include: typeof detalheInclude }>;

function inspecaoView(i: InspecaoDetalhe) {
  return {
    id: i.id,
    tipo: i.tipo,
    status: i.status,
    statusDescricao: STATUS_DESCRICAO[i.status] || i.status,
    motivo: i.motivo,
    km: i.km,
    veiculo: i.vehicle,
    autor: { nome: i.autorNome, cpf: i.autorCpf },
    iniciadaEm: i.iniciadaEm,
    finalizadaEm: i.finalizadaEm,
    recebidaEm: i.recebidaEm,
    modeloVersao: i.modeloVersao,
    totalNaoOk: i.totalNaoOk,
    totalImpeditivos: i.totalImpeditivos,
    observacoes: i.observacoes,
    conteudoHash: i.conteudoHash,
    localizacao: i.latitude != null && i.longitude != null ? { latitude: i.latitude, longitude: i.longitude, precisaoMetros: i.precisaoMetros } : null,
    // Retorno: dados da chegada e comparação com a saída
    combustivel: i.combustivel,
    condicaoGeral: i.condicaoGeral,
    totalNovasAvarias: i.totalNovasAvarias,
    saida: i.inspecaoSaida ? { ...i.inspecaoSaida, autor: i.inspecaoSaida.autorNome } : null,
    kmRodados: i.inspecaoSaida ? i.km - i.inspecaoSaida.km : null,
    retorno: i.retorno,
    respostas: ordenarRespostas(i.respostas).map(r => ({
      itemId: r.itemId, categoria: r.categoria, categoriaNome: nomeCategoria(r), descricao: r.descricao,
      gravidade: r.gravidade, impeditivo: r.impeditivo, resposta: r.resposta, observacao: r.observacao,
      tipoResposta: r.tipoResposta, valor: r.valor, valorRotulo: r.valor ? VALOR_ROTULO[r.valor] || r.valor : VALOR_ROTULO[r.resposta] || r.resposta,
      novaAvaria: r.novaAvaria, respostaSaida: r.respostaSaida,
    })),
  };
}

async function respostaComVeiculo(scope: DriverScope, inspecao: InspecaoDetalhe, duplicada: boolean) {
  // Situação atual do caminhão (null se ele não estiver mais autorizado para este usuário)
  const veiculo = await buscarVeiculoAutorizado(scope, inspecao.vehicleId).then(veiculoView).catch(() => null);
  return { ...inspecaoView(inspecao), duplicada, veiculoAtual: veiculo };
}

const appDesatualizado = () =>
  new AppError(409, 'O checklist da sua empresa foi atualizado. Atualize o aplicativo para continuar.', 'APP_DESATUALIZADO');

export const AppMotoristaInspecoesController = {
  /**
   * GET /app-motorista/checklist/modelo?tipo=PRE_VIAGEM&formato=2
   * formato=2: app que entende os tipos de resposta do checklist do cliente. O app antigo
   * recebe 409 APP_DESATUALIZADO quando o checklist do cliente usa tipos que ele não conhece.
   */
  async modelo(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      const tipo = z.enum(TIPOS_CHECKLIST).catch('PRE_VIAGEM').parse(req.query.tipo);
      const modelo = await obterModeloVigente(scope.companyId, scope.clientId, tipo);
      if (Number(req.query.formato || 1) < 2 && exigeAppAtualizado(modelo)) throw appDesatualizado();
      return res.json(modeloParaApp(modelo));
    } catch (error) {
      return handleAppError(res, error, 'checklist.modelo');
    }
  },

  /** POST /app-motorista/inspecoes */
  async enviar(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      const body = inspecaoSchema.parse(req.body);

      // Envio repetido (rede instável): devolve o que já foi gravado, sem duplicar
      const existente = await basePrisma.inspecao.findUnique({ where: { id: body.id }, include: detalheInclude });
      if (existente) {
        const mesmoAutor = await basePrisma.inspecao.count({ where: { id: body.id, ...doAutor(scope) } });
        if (!mesmoAutor || existente.vehicleId !== body.vehicleId) throw new AppError(409, 'Identificador de inspeção já utilizado.', 'ID_EM_USO');
        return res.status(200).json(await respostaComVeiculo(scope, existente, true));
      }

      const veiculo = await buscarVeiculoAutorizado(scope, body.vehicleId);
      const modelo = await obterModeloVigente(scope.companyId, scope.clientId, body.tipo);
      if (modelo.id !== body.modeloId || modelo.versao !== body.modeloVersao) {
        if (Number(req.query.formato || 1) < 2 && exigeAppAtualizado(modelo)) throw appDesatualizado();
        return res.status(409).json({
          error: 'O checklist foi atualizado. Abra o checklist de novo para responder a versão atual.',
          code: 'MODELO_DESATUALIZADO',
          modelo: modeloParaApp(modelo),
        });
      }

      const agora = Date.now();
      if (body.finalizadaEm.getTime() > agora + MAX_FUTURO_MS || body.iniciadaEm.getTime() > body.finalizadaEm.getTime()) {
        throw new AppError(422, 'Data e hora do aparelho inválidas. Ajuste o relógio do celular.', 'DATA_INVALIDA');
      }
      if (body.km < veiculo.kmAtual) {
        throw new AppError(422, `A quilometragem não pode ser menor que a última registrada (${veiculo.kmAtual.toLocaleString('pt-BR')} km).`, 'KM_MENOR');
      }

      // Retorno: encerra a viagem aberta do caminhão (última saída sem retorno)
      let saida: { id: string; km: number; respostas: { descricao: string; resposta: string }[] } | null = null;
      if (body.tipo === 'RETORNO') {
        if (!body.combustivel || !body.condicaoGeral) {
          throw new AppError(422, 'Informe o nível de combustível e a condição geral do caminhão.', 'DADOS_CHEGADA');
        }
        const ultimaSaida = await basePrisma.inspecao.findFirst({
          where: { vehicleId: veiculo.id, clientId: scope.clientId!, tipo: 'PRE_VIAGEM' },
          orderBy: { recebidaEm: 'desc' },
          select: { id: true, km: true, status: true, retorno: { select: { id: true } }, respostas: { select: { descricao: true, resposta: true } } },
        });
        if (!ultimaSaida || ultimaSaida.retorno || ultimaSaida.status === 'REPROVADO') {
          throw new AppError(409, 'Não há viagem aberta para este caminhão. O checklist de retorno é feito depois de um checklist pré-viagem aprovado.', 'SEM_VIAGEM_ABERTA');
        }
        if (body.km < ultimaSaida.km) {
          throw new AppError(422, `A quilometragem de chegada não pode ser menor que a de saída (${ultimaSaida.km.toLocaleString('pt-BR')} km).`, 'KM_MENOR');
        }
        saida = ultimaSaida;
      } else if (body.combustivel || body.condicaoGeral) {
        throw new AppError(400, 'Combustível e condição geral são do checklist de retorno.', 'CAMPO_INVALIDO');
      }

      // Perguntas respondidas uma vez cada, com as regras do item; obrigatórias não podem faltar
      const itens = new Map(modelo.itens.map(it => [it.id, it]));
      const avaliadas = new Map<string, ReturnType<typeof avaliarResposta>>();
      for (const r of body.respostas) {
        const item = itens.get(r.itemId);
        if (!item) throw new AppError(400, 'Resposta para item inexistente no checklist.', 'ITEM_INVALIDO');
        if (avaliadas.has(r.itemId)) throw new AppError(400, `Item respondido mais de uma vez: ${item.descricao}.`, 'ITEM_REPETIDO');
        avaliadas.set(r.itemId, avaliarResposta(item, r));
      }
      const faltando = [...itens.values()].filter(it => it.obrigatorio && !avaliadas.has(it.id));
      if (faltando.length > 0) {
        throw new AppError(422, `Faltam ${faltando.length} item(ns) sem resposta: ${faltando.slice(0, 5).map(it => it.descricao).join(', ')}${faltando.length > 5 ? '…' : ''}.`, 'RESPOSTAS_INCOMPLETAS');
      }

      // Comparação saída × retorno pelo nome do item: NÃO OK agora e não NÃO OK na saída = avaria nova
      const naSaida = new Map((saida?.respostas || []).map(r => [chaveItem(r.descricao), r.resposta]));
      const respostas = body.respostas.map(r => {
        const it = itens.get(r.itemId)!;
        const av = avaliadas.get(r.itemId)!;
        const respostaSaida = saida ? naSaida.get(chaveItem(it.descricao)) ?? null : null;
        return {
          itemId: it.id, categoria: it.categoria, categoriaNome: it.categoriaNome, categoriaOrdem: it.categoriaOrdem, ordem: it.ordem,
          descricao: it.descricao, gravidade: it.gravidade, impeditivo: it.impeditivo, tipoResposta: it.tipoResposta,
          resposta: av.resposta, valor: av.valor, observacao: av.observacao,
          respondidoEm: r.respondidoEm || null,
          respostaSaida,
          novaAvaria: !!saida && av.resposta === 'NAO_OK' && respostaSaida !== 'NAO_OK',
        };
      });
      const totalNovasAvarias = respostas.filter(r => r.novaAvaria).length;
      const resultado = avaliarInspecao(respostas);
      const autor = await autorDaInspecao(scope);
      const conteudoHash = hashConteudo({
        id: body.id, tipo: body.tipo, vehicleId: body.vehicleId, km: body.km,
        modeloId: modelo.id, modeloVersao: modelo.versao,
        autor: { tipo: scope.tipo, id: scope.driverId || scope.userId, nome: autor.nome, cpf: autor.cpf },
        iniciadaEm: body.iniciadaEm.toISOString(), finalizadaEm: body.finalizadaEm.toISOString(),
        observacoes: body.observacoes || null, declaracaoAceita: true,
        inspecaoSaidaId: saida?.id || null, combustivel: body.combustivel || null, condicaoGeral: body.condicaoGeral || null,
        // O valor só entra quando existe (mantém o hash das inspeções OK / NÃO OK)
        respostas: [...respostas].sort((a, b) => a.itemId.localeCompare(b.itemId)).map(r => ({
          itemId: r.itemId, descricao: r.descricao, resposta: r.resposta, observacao: r.observacao, ...(r.valor != null ? { valor: r.valor } : {}),
        })),
        // Só entra no hash quando enviada (mantém o hash das versões antigas do app)
        ...(body.localizacao ? { localizacao: body.localizacao } : {}),
      });
      const dispositivo = await dispositivoDaSessao(scope);

      let criada: InspecaoDetalhe;
      try {
        criada = await basePrisma.$transaction(async tx => {
          // Garante a cópia da versão do checklist usada nesta execução
          await registrarVersao(tx, modelo.id);
          const insp = await tx.inspecao.create({
            data: {
              id: body.id, companyId: scope.companyId, clientId: scope.clientId!, vehicleId: veiculo.id,
              driverId: scope.driverId, userId: scope.userId, autorNome: autor.nome, autorCpf: autor.cpf,
              tipo: body.tipo, status: resultado.status, motivo: resultado.motivo,
              modeloId: modelo.id, modeloVersao: modelo.versao, km: body.km, observacoes: body.observacoes || null,
              iniciadaEm: body.iniciadaEm, finalizadaEm: body.finalizadaEm, declaracaoAceita: true, conteudoHash,
              dispositivo: dispositivo || null, totalNaoOk: resultado.totalNaoOk, totalImpeditivos: resultado.totalImpeditivos,
              inspecaoSaidaId: saida?.id || null, combustivel: body.combustivel || null, condicaoGeral: body.condicaoGeral || null,
              totalNovasAvarias,
              latitude: body.localizacao?.latitude ?? null,
              longitude: body.localizacao?.longitude ?? null,
              precisaoMetros: body.localizacao?.precisaoMetros ?? null,
              respostas: { create: respostas },
            },
            include: detalheInclude,
          });
          // Cada NÃO OK vira uma ocorrência; as impeditivas bloqueiam o caminhão até serem resolvidas
          const naoOk = insp.respostas.filter(r => r.resposta === 'NAO_OK');
          if (naoOk.length > 0) {
            await tx.ocorrencia.createMany({
              data: naoOk.map(r => ({
                companyId: scope.companyId, clientId: scope.clientId!, vehicleId: veiculo.id, inspecaoId: insp.id, respostaId: r.id,
                categoria: r.categoria, categoriaNome: r.categoriaNome, item: r.descricao, observacao: r.observacao, gravidade: r.gravidade, impeditiva: r.impeditivo,
                novaAvaria: r.novaAvaria,
              })),
            });
          }
          // KM informado na inspeção atualiza o cadastro (só para cima) e fica no histórico do veículo
          if (body.km > veiculo.kmAtual) {
            const atualizado = await tx.vehicle.updateMany({ where: { id: veiculo.id, kmAtual: { lt: body.km } }, data: { kmAtual: body.km } });
            if (atualizado.count > 0) {
              await tx.vehicleEvent.create({
                data: { veiculoId: veiculo.id, tipo: 'KM', data: new Date(), km: body.km, descricao: `KM informado no checklist ${body.tipo === 'RETORNO' ? 'de retorno' : 'pré-viagem'} por ${autor.nome}` },
              });
            }
          }
          // Check-out (pré-viagem não reprovada) põe o caminhão Em Uso; check-in (retorno) o devolve
          // para Disponível. Mesmo status oficial da Frota e do Portal; status definidos pela oficina
          // ou pelo gestor (Em Manutenção, Indisponível...) não são sobrescritos.
          const atual = await tx.vehicle.findFirst({ where: { id: veiculo.id }, select: { status: true } });
          const novoStatus = vehicleStatusAfterChecklist(body.tipo, resultado.status, atual?.status);
          if (novoStatus) {
            try {
              await applyVehicleStatus(tx, veiculo.id, novoStatus, `checklist ${body.tipo === 'RETORNO' ? 'de retorno (check-in)' : 'pré-viagem (check-out)'} no App Motorista — ${autor.nome}`, `${autor.nome} (App Motorista)`, atual?.status);
            } catch (e) {
              // Outro processo mudou o status ao mesmo tempo: prevalece o dele, a inspeção segue gravada
              if (!(e instanceof VehicleStatusConflictError)) throw e;
            }
          }
          return insp;
        });
      } catch (error) {
        // Mesmo id enviado em paralelo: a outra requisição gravou primeiro
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          // Outro retorno encerrou a mesma viagem ao mesmo tempo
          if (String(error.meta?.target || '').includes('inspecao_saida_id')) {
            throw new AppError(409, 'Esta viagem já foi encerrada por outro checklist de retorno.', 'SEM_VIAGEM_ABERTA');
          }
          const gravada = await basePrisma.inspecao.findFirst({ where: { id: body.id, ...doAutor(scope) }, include: detalheInclude });
          if (gravada) return res.status(200).json(await respostaComVeiculo(scope, gravada, true));
          throw new AppError(409, 'Identificador de inspeção já utilizado.', 'ID_EM_USO');
        }
        throw error;
      }

      await registrarAuditoria(req, {
        driverId: scope.driverId, userId: scope.userId, companyId: scope.companyId, clientId: scope.clientId,
        acao: 'APP_INSPECAO_ENVIADA', resultado: 'SUCESSO',
        detalhes: `${body.tipo} ${criada.id} · ${veiculo.placa} · ${resultado.status}${saida ? ` · ${totalNovasAvarias} avaria(s) nova(s)` : ''} · ip ${ipDe(req) || '-'}`,
      });
      return res.status(201).json(await respostaComVeiculo(scope, criada, false));
    } catch (error) {
      return handleAppError(res, error, 'inspecoes.enviar');
    }
  },

  /** GET /app-motorista/inspecoes?vehicleId=&limite= */
  async listar(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      const vehicleId = typeof req.query.vehicleId === 'string' ? req.query.vehicleId.slice(0, 64) : undefined;
      const limite = Math.min(Math.max(Number(req.query.limite) || 30, 1), 100);
      const lista = await basePrisma.inspecao.findMany({
        where: { ...doAutor(scope), ...(vehicleId ? { vehicleId } : {}) },
        orderBy: { recebidaEm: 'desc' },
        take: limite,
        select: {
          id: true, tipo: true, status: true, motivo: true, km: true, finalizadaEm: true, recebidaEm: true,
          totalNaoOk: true, totalImpeditivos: true, totalNovasAvarias: true, vehicle: { select: { id: true, placa: true, marca: true, modelo: true } },
        },
      });
      return res.json({
        inspecoes: lista.map(({ vehicle, ...i }) => ({ ...i, statusDescricao: STATUS_DESCRICAO[i.status] || i.status, veiculo: vehicle })),
      });
    } catch (error) {
      return handleAppError(res, error, 'inspecoes.listar');
    }
  },

  /** GET /app-motorista/inspecoes/:id */
  async detalhe(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      const i = await basePrisma.inspecao.findFirst({ where: { id: String(req.params.id), ...doAutor(scope) }, include: detalheInclude });
      if (!i) throw new AppError(404, 'Inspeção não encontrada.', 'INSPECAO_NAO_ENCONTRADA');
      return res.json(inspecaoView(i));
    } catch (error) {
      return handleAppError(res, error, 'inspecoes.detalhe');
    }
  },
};
