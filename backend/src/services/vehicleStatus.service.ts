/**
 * Status do Veículo: um único status oficial por veículo, gravado no cadastro (Vehicle.status) e
 * compartilhado por Gestão de Frota, Portal do Cliente, orçamentos/OS e App Motorista (checklist).
 * É independente do status do orçamento (aprovação) e do financeiro: alterá-lo não aprova,
 * não fatura e não muda nenhum outro status. Histórico oficial: VehicleEvent (tipo ALTERACAO);
 * alterações feitas pelo orçamento também ficam no QuoteHistory do orçamento.
 */
export const VEHICLE_STATUSES = ['Disponível', 'Em Uso', 'Reservado', 'Em Manutenção', 'Aguardando Peça', 'Em Diagnóstico', 'Indisponível', 'Baixado'] as const;
export type VehicleStatus = (typeof VEHICLE_STATUSES)[number];

export const VEHICLE_STATUS_HISTORY_ACTION = 'STATUS_VEICULO_ALTERADO';

export const VEHICLE_STATUS_SEM_VEICULO = 'Informe a placa do veículo no orçamento para definir o Status do Veículo (o status é do cadastro do veículo).';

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

/** O status do veículo mudou depois da leitura (outro usuário ou processo gravou antes). */
export class VehicleStatusConflictError extends Error {
  constructor() {
    super('O status do veículo foi alterado por outro usuário. Recarregue a página.');
    this.name = 'VehicleStatusConflictError';
  }
}

/**
 * Único ponto que grava o Status do Veículo: o cadastro do veículo (Vehicle.status), com data e
 * autor, e o registro da alteração nos eventos do veículo (histórico oficial). Orçamento, Gestão de
 * Frota, Portal do Cliente e checklist do App Motorista passam todos por aqui.
 * `db` é o cliente Prisma (ou a transação) no escopo da oficina. Sem mudança, não grava nada (false).
 * A gravação só acontece se o status ainda for o lido (`esperado`, ou o atual do banco): se outro
 * processo alterou antes, lança VehicleStatusConflictError, sem sobrescrever.
 */
export async function applyVehicleStatus(
  db: { vehicle: any; vehicleEvent: any },
  vehicleId: string,
  status: VehicleStatus,
  origem: string,
  por?: string | null,
  esperado?: string | null,
) {
  const current = await db.vehicle.findFirst({ where: { id: vehicleId }, select: { id: true, status: true } });
  if (!current || normalizeVehicleStatus(current.status) === status) return false;
  if (esperado !== undefined && normalizeVehicleStatus(current.status) !== normalizeVehicleStatus(esperado)) {
    throw new VehicleStatusConflictError();
  }
  const now = new Date();
  const updated = await db.vehicle.updateMany({
    where: { id: vehicleId, status: current.status },
    data: { status, statusAtualizadoEm: now, statusAtualizadoPor: por || null },
  });
  if (updated.count === 0) {
    const agora = await db.vehicle.findFirst({ where: { id: vehicleId }, select: { status: true } });
    if (agora && normalizeVehicleStatus(agora.status) === status) return false;
    throw new VehicleStatusConflictError();
  }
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

/**
 * Status automático pelo checklist do App Motorista (check-out = pré-viagem; check-in = retorno).
 * Só muda status de uso: nunca tira o veículo de um status da oficina (Em Manutenção, Aguardando
 * Peça, Em Diagnóstico) nem de Indisponível/Baixado, definidos por outro processo.
 * - Saída não reprovada (viagem aberta): Disponível/Reservado → Em Uso.
 * - Retorno: Em Uso → Disponível.
 * Retorna o novo status ou null quando não deve mudar.
 */
export function vehicleStatusAfterChecklist(
  tipo: string,
  resultado: string,
  atual: string | null | undefined,
): VehicleStatus | null {
  const s = normalizeVehicleStatus(atual);
  if (tipo === 'PRE_VIAGEM') {
    return resultado !== 'REPROVADO' && (s === 'Disponível' || s === 'Reservado') ? 'Em Uso' : null;
  }
  if (tipo === 'RETORNO') return s === 'Em Uso' ? 'Disponível' : null;
  return null;
}

type QuoteVehicleStatusFields = {
  veiculo?: { status: string | null; statusAtualizadoEm: Date | null; statusAtualizadoPor: string | null } | null;
};

/** Campos do veículo usados para o status do orçamento (incluir em `select`/`include` do orçamento). */
export const QUOTE_VEHICLE_STATUS_SELECT = {
  select: { status: true, statusAtualizadoEm: true, statusAtualizadoPor: true },
} as const;

/**
 * Status do Veículo exibido para um orçamento: sempre o do cadastro do veículo vinculado (o mesmo
 * da Frota, do Portal do Cliente e do App Motorista). Orçamento sem veículo (sem placa) não tem
 * status do veículo. As colunas Quote.statusVeiculo* são legado: não são mais lidas nem gravadas.
 */
export function effectiveVehicleStatus(q: QuoteVehicleStatusFields) {
  return {
    statusVeiculo: q.veiculo ? normalizeVehicleStatus(q.veiculo.status) : null,
    statusVeiculoAtualizadoEm: q.veiculo?.statusAtualizadoEm ?? null,
    statusVeiculoAtualizadoPor: q.veiculo?.statusAtualizadoPor ?? null,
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
