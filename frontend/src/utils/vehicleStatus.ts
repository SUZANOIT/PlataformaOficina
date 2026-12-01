/**
 * Status do Veículo no orçamento (mesma lista do backend: services/vehicleStatus.service.ts).
 * Independente do status do orçamento e do financeiro.
 */
export const VEHICLE_STATUS_OPTIONS = ['Diagnóstico', 'Manutenção', 'Aguardando Peça', 'Pronto'] as const;
export type VehicleStatus = (typeof VEHICLE_STATUS_OPTIONS)[number];

export type VehicleStatusHistoryEntry = {
  data: string;
  statusAnterior: string | null;
  status: string;
  usuario?: string;
};

/** Cores: Diagnóstico azul, Manutenção laranja, Aguardando Peça amarelo, Pronto verde. */
export const VEHICLE_STATUS_STYLES: Record<string, { badge: string; dot: string }> = {
  'Diagnóstico': { badge: 'bg-blue-500/10 text-blue-700 border-blue-500/30 dark:text-blue-300', dot: 'bg-blue-500' },
  'Manutenção': { badge: 'bg-orange-500/10 text-orange-700 border-orange-500/30 dark:text-orange-300', dot: 'bg-orange-500' },
  'Aguardando Peça': { badge: 'bg-yellow-400/15 text-yellow-800 border-yellow-500/40 dark:text-yellow-200', dot: 'bg-yellow-400' },
  'Pronto': { badge: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-300', dot: 'bg-emerald-500' },
};

export const formatDateTime = (value?: string | Date | null) =>
  value
    ? new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';
