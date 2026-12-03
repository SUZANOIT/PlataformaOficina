import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { basePrisma } from '../lib/prisma';
import { AppError, DriverScope, getDriverScope, handleAppError } from './appMotorista.scope';
import { situacaoSelect, situacaoVeiculo } from '../checklist/checklist.service';
import { VEHICLE_INACTIVE_STATUSES } from '../services/vehicleStatus.service';
import { manutencaoDoVeiculo } from '../gestaoVeiculos/manutencaoVeiculo';

/** Status do Veículo em que o caminhão não aparece no app (Indisponível, Baixado e os códigos antigos). */
export const STATUS_VEICULO_FORA_DE_USO: string[] = [...VEHICLE_INACTIVE_STATUSES, 'INATIVO', 'VENDIDO'];

export const MENSAGEM_SEM_VINCULO = 'Não existe caminhão vinculado ao seu cadastro. Entre em contato com o gestor da sua frota.';
export const MENSAGEM_CLIENTE_SEM_CAMINHAO = 'Este cliente não tem caminhão em uso cadastrado.';

/**
 * Caminhões que o usuário do app pode usar. Base de toda validação de vínculo do app.
 * - Motorista: vinculados pelo gestor, do mesmo cliente e oficina, e em uso.
 * - Administrador da oficina: todos os caminhões em uso do cliente escolhido na sessão.
 */
export function veiculosAutorizadosWhere(scope: DriverScope, extra: Prisma.VehicleWhereInput = {}): Prisma.VehicleWhereInput {
  if (!scope.clientId) throw new AppError(409, 'Escolha o cliente para ver os caminhões.', 'CLIENTE_NAO_SELECIONADO');
  return {
    ...extra,
    clienteId: scope.clientId,
    client: { companyId: scope.companyId },
    status: { notIn: STATUS_VEICULO_FORA_DE_USO },
    ...(scope.tipo === 'MOTORISTA' ? { motoristasVinculados: { some: { driverId: scope.driverId } } } : {}),
  };
}

const veiculoSelect = {
  id: true, placa: true, marca: true, modelo: true, versao: true, frota: true, subfrota: true, prefixo: true,
  anoFabricacao: true, anoModelo: true, cor: true, tipoVeiculo: true, combustivel: true, kmAtual: true,
  ...situacaoSelect,
} satisfies Prisma.VehicleSelect;

type VeiculoApp = Prisma.VehicleGetPayload<{ select: typeof veiculoSelect }>;

/** Caminhão como o app recebe: situação calculada pelas inspeções e falhas impeditivas abertas. */
export function veiculoView(v: VeiculoApp) {
  const { ocorrencias: _o, inspecoes: _i, ...dados } = v;
  return { ...dados, numeroFrota: v.prefixo || v.frota || null, ...situacaoVeiculo(v) };
}

/** Caminhão autorizado para o motorista ou erro 404 (nunca revela caminhões de terceiros). */
export async function buscarVeiculoAutorizado(scope: DriverScope, vehicleId: string) {
  const v = await basePrisma.vehicle.findFirst({ where: veiculosAutorizadosWhere(scope, { id: vehicleId }), select: veiculoSelect });
  if (!v) throw new AppError(404, 'Caminhão não encontrado ou não vinculado ao seu cadastro.', 'VEHICLE_NOT_LINKED');
  return v;
}

export const AppMotoristaVeiculosController = {
  /** GET /app-motorista/veiculos */
  async listar(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      const veiculos = await basePrisma.vehicle.findMany({
        where: veiculosAutorizadosWhere(scope),
        select: veiculoSelect,
        orderBy: [{ placa: 'asc' }],
      });
      if (veiculos.length === 0) {
        return scope.tipo === 'ADMIN'
          ? res.json({ veiculos: [], podeIniciarChecklist: false, codigo: 'CLIENTE_SEM_CAMINHAO', mensagem: MENSAGEM_CLIENTE_SEM_CAMINHAO })
          : res.json({ veiculos: [], podeIniciarChecklist: false, codigo: 'SEM_VEICULO_VINCULADO', mensagem: MENSAGEM_SEM_VINCULO });
      }
      return res.json({ veiculos: veiculos.map(veiculoView), podeIniciarChecklist: true });
    } catch (error) {
      return handleAppError(res, error, 'veiculos.listar');
    }
  },

  /** GET /app-motorista/veiculos/:id */
  async detalhe(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      return res.json(veiculoView(await buscarVeiculoAutorizado(scope, req.params.id as string)));
    } catch (error) {
      return handleAppError(res, error, 'veiculos.detalhe');
    }
  },

  /** GET /app-motorista/veiculos/:id/manutencao — status do caminhão e OS na oficina (sem valores). */
  async manutencao(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      const v = await buscarVeiculoAutorizado(scope, req.params.id as string);
      return res.json(await manutencaoDoVeiculo(scope.companyId, v.id));
    } catch (error) {
      return handleAppError(res, error, 'veiculos.manutencao');
    }
  },
};
