/**
 * Status do Veículo no orçamento: situação do atendimento do veículo na oficina.
 * É independente do status do orçamento (aprovação) e do financeiro: alterá-lo não aprova,
 * não fatura e não muda nenhum outro status. O histórico fica em QuoteHistory.
 */
export const VEHICLE_STATUSES = ['Disponível', 'Em Uso', 'Reservado', 'Em Manutenção', 'Aguardando Peça', 'Em Diagnóstico', 'Indisponível', 'Baixado'] as const;
export type VehicleStatus = (typeof VEHICLE_STATUSES)[number];

export const VEHICLE_STATUS_HISTORY_ACTION = 'STATUS_VEICULO_ALTERADO';

/**
 * O mesmo Status do Veículo é o status do cadastro do veículo (Vehicle.status).
 * Fora de uso: não contam como frota ativa. Na oficina: veículo parado em atendimento.
 */
export const VEHICLE_DEFAULT_STATUS: VehicleStatus = 'Disponível';
export const VEHICLE_INACTIVE_STATUSES: VehicleStatus[] = ['Indisponível', 'Baixado'];
export const VEHICLE_IN_SHOP_STATUSES: VehicleStatus[] = ['Em Manutenção', 'Aguardando Peça', 'Em Diagnóstico'];

/** Códigos antigos do cadastro (ATIVO, EM_MANUTENCAO, INATIVO, VENDIDO), aceitos pela API e convertidos. */
const LEGACY_VEHICLE_STATUS: Record<string, VehicleStatus> = {
  ATIVO: 'Disponível',
  EM_MANUTENCAO: 'Em Manutenção',
  INATIVO: 'Indisponível',
  VENDIDO: 'Baixado',
};

/** Status válido (aceita os códigos antigos); null se inválido. */
export function normalizeVehicleStatus(value: unknown): VehicleStatus | null {
  if (isVehicleStatus(value)) return value;
  if (typeof value === 'string' && LEGACY_VEHICLE_STATUS[value.toUpperCase()]) return LEGACY_VEHICLE_STATUS[value.toUpperCase()];
  return null;
}

export const isVehicleInactive = (status?: string | null) => VEHICLE_INACTIVE_STATUSES.includes(normalizeVehicleStatus(status) as VehicleStatus);
export const isVehicleInShop = (status?: string | null) => VEHICLE_IN_SHOP_STATUSES.includes(normalizeVehicleStatus(status) as VehicleStatus);

export function isVehicleStatus(value: unknown): value is VehicleStatus {
  return typeof value === 'string' && (VEHICLE_STATUSES as readonly string[]).includes(value);
}

export type VehicleStatusHistoryEntry = {
  data: Date;
  statusAnterior: string | null;
  status: string;
  usuario?: string;
};

/** Converte os registros de QuoteHistory (ação STATUS_VEICULO_ALTERADO) em movimentações. */
export function toVehicleStatusHistory(
  rows: { createdAt: Date; details: string | null; userName?: string | null }[],
  { incluirUsuario }: { incluirUsuario: boolean }
): VehicleStatusHistoryEntry[] {
  const entries: VehicleStatusHistoryEntry[] = [];
  for (const row of rows) {
    let details: { de?: string | null; para?: string } = {};
    try {
      details = row.details ? JSON.parse(row.details) : {};
    } catch {
      continue;
    }
    if (!details.para) continue;
    entries.push({
      data: row.createdAt,
      statusAnterior: details.de || null,
      status: details.para,
      ...(incluirUsuario ? { usuario: row.userName || undefined } : {}),
    });
  }
  return entries;
}

/**
 * Grava o Status do Veículo no cadastro do veículo e registra a alteração nos eventos dele.
 * `db` é o cliente Prisma (ou a transação) já no escopo da oficina; sem mudança, não grava nada.
 */
export async function applyVehicleStatus(
  db: { vehicle: any; vehicleEvent: any },
  vehicleId: string,
  status: VehicleStatus,
  origem: string,
) {
  const current = await db.vehicle.findFirst({ where: { id: vehicleId }, select: { id: true, status: true } });
  if (!current || current.status === status) return false;
  await db.vehicle.update({ where: { id: vehicleId }, data: { status } });
  await db.vehicleEvent.create({
    data: {
      veiculoId: vehicleId,
      tipo: 'ALTERACAO',
      data: new Date(),
      descricao: `Alteração de status do veículo: de "${normalizeVehicleStatus(current.status) || current.status}" para "${status}" (${origem})`,
    },
  });
  return true;
}
