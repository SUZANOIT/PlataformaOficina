/**
 * Status do Veículo no orçamento: situação do atendimento do veículo na oficina.
 * É independente do status do orçamento (aprovação) e do financeiro: alterá-lo não aprova,
 * não fatura e não muda nenhum outro status. O histórico fica em QuoteHistory.
 */
export const VEHICLE_STATUSES = ['Disponível', 'Em Uso', 'Reservado', 'Em Manutenção', 'Aguardando Peça', 'Em Diagnóstico', 'Indisponível', 'Baixado'] as const;
export type VehicleStatus = (typeof VEHICLE_STATUSES)[number];

export const VEHICLE_STATUS_HISTORY_ACTION = 'STATUS_VEICULO_ALTERADO';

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
