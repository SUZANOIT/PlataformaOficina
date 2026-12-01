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
 * Grava o Status do Veículo no cadastro do veículo (fonte única do status), com data e autor,
 * e registra a alteração nos eventos do veículo. `db` é o cliente Prisma (ou a transação) no
 * escopo da oficina; sem mudança, não grava nada.
 */
export async function applyVehicleStatus(
  db: { vehicle: any; vehicleEvent: any },
  vehicleId: string,
  status: VehicleStatus,
  origem: string,
  por?: string | null,
) {
  const current = await db.vehicle.findFirst({ where: { id: vehicleId }, select: { id: true, status: true } });
  if (!current || normalizeVehicleStatus(current.status) === status) return false;
  const now = new Date();
  await db.vehicle.update({
    where: { id: vehicleId },
    data: { status, statusAtualizadoEm: now, statusAtualizadoPor: por || null },
  });
  await db.vehicleEvent.create({
    data: {
      veiculoId: vehicleId,
      tipo: 'ALTERACAO',
      data: now,
      descricao: `Alteração de status do veículo: de "${normalizeVehicleStatus(current.status) || current.status}" para "${status}" (${origem})`,
    },
  });
  return true;
}

type QuoteVehicleStatusFields = {
  veiculoId?: string | null;
  statusVeiculo?: string | null;
  statusVeiculoAtualizadoEm?: Date | null;
  statusVeiculoAtualizadoPor?: string | null;
  veiculo?: { status: string | null; statusAtualizadoEm: Date | null; statusAtualizadoPor: string | null } | null;
};

/** Campos do veículo usados para o status efetivo (incluir em `select`/`include` do orçamento). */
export const QUOTE_VEHICLE_STATUS_SELECT = {
  select: { status: true, statusAtualizadoEm: true, statusAtualizadoPor: true },
} as const;

/**
 * Status do Veículo exibido para um orçamento: com veículo vinculado, é sempre o do cadastro do
 * veículo (o mesmo da Frota e do Portal do Cliente); sem veículo, o gravado no orçamento.
 */
export function effectiveVehicleStatus(q: QuoteVehicleStatusFields) {
  if (q.veiculo) {
    return {
      statusVeiculo: normalizeVehicleStatus(q.veiculo.status),
      statusVeiculoAtualizadoEm: q.veiculo.statusAtualizadoEm,
      statusVeiculoAtualizadoPor: q.veiculo.statusAtualizadoPor,
    };
  }
  return {
    statusVeiculo: q.statusVeiculo ?? null,
    statusVeiculoAtualizadoEm: q.statusVeiculoAtualizadoEm ?? null,
    statusVeiculoAtualizadoPor: q.statusVeiculoAtualizadoPor ?? null,
  };
}

/** Movimentações do status a partir dos eventos do veículo (sem a origem, que pode citar usuários). */
export function vehicleStatusHistoryFromEvents(events: { data: Date; descricao: string }[]): VehicleStatusHistoryEntry[] {
  const out: VehicleStatusHistoryEntry[] = [];
  for (const e of events) {
    const m = /de "([^"]*)" para "([^"]*)"/.exec(e.descricao || '');
    if (!m) continue;
    out.push({ data: e.data, statusAnterior: normalizeVehicleStatus(m[1]) || m[1] || null, status: normalizeVehicleStatus(m[2]) || m[2] });
  }
  return out;
}
