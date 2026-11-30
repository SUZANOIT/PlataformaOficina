import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { basePrisma } from '../lib/prisma';
import { AppError, DriverScope, getDriverScope, handleAppError } from './appMotorista.scope';

/** Situações em que o caminhão não aparece para o motorista. */
export const STATUS_VEICULO_FORA_DE_USO = ['INATIVO', 'VENDIDO'];

export const MENSAGEM_SEM_VINCULO = 'Não existe caminhão vinculado ao seu cadastro. Entre em contato com o gestor da sua frota.';

/**
 * Caminhões que o motorista pode usar: vinculados pelo gestor, do mesmo cliente
 * e oficina do motorista, e em uso. Base de toda validação de vínculo do app.
 */
export function veiculosAutorizadosWhere(scope: DriverScope, extra: Prisma.VehicleWhereInput = {}): Prisma.VehicleWhereInput {
  return {
    ...extra,
    clienteId: scope.clientId,
    client: { companyId: scope.companyId },
    status: { notIn: STATUS_VEICULO_FORA_DE_USO },
    motoristasVinculados: { some: { driverId: scope.driverId } },
  };
}

const veiculoSelect = {
  id: true, placa: true, marca: true, modelo: true, versao: true, frota: true, subfrota: true, prefixo: true,
  anoFabricacao: true, anoModelo: true, cor: true, tipoVeiculo: true, combustivel: true, kmAtual: true, status: true,
} satisfies Prisma.VehicleSelect;

type VeiculoApp = Prisma.VehicleGetPayload<{ select: typeof veiculoSelect }>;

/**
 * Situação exibida no app. Nesta fase vem só do cadastro do veículo; a partir da
 * Fase 5 passa a considerar o resultado das inspeções e ocorrências impeditivas.
 */
function situacao(v: VeiculoApp) {
  if (v.status === 'EM_MANUTENCAO') return { codigo: 'EM_MANUTENCAO', descricao: 'Em manutenção' };
  return { codigo: 'DISPONIVEL', descricao: 'Disponível' };
}

const veiculoView = (v: VeiculoApp) => ({ ...v, numeroFrota: v.prefixo || v.frota || null, situacao: situacao(v) });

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
        return res.json({ veiculos: [], podeIniciarChecklist: false, codigo: 'SEM_VEICULO_VINCULADO', mensagem: MENSAGEM_SEM_VINCULO });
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
};
