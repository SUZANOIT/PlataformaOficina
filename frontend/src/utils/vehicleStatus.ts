/**
 * Status do Veículo: status oficial e único do veículo (cadastro do veículo), o mesmo em Gestão de Frota,
 * Portal do Cliente, orçamentos/OS e App Motorista. Mesma lista do backend (services/vehicleStatus.service.ts).
 * Independente do status do orçamento e do financeiro.
 */
export const VEHICLE_STATUS_OPTIONS = ['Disponível', 'Em Uso', 'Reservado', 'Em Manutenção', 'Aguardando Peça', 'Em Diagnóstico', 'Indisponível', 'Baixado'] as const;
export type VehicleStatus = (typeof VEHICLE_STATUS_OPTIONS)[number];

/** O Status do Veículo é também o status do cadastro do veículo. */
export const VEHICLE_DEFAULT_STATUS: VehicleStatus = 'Disponível';
export const VEHICLE_INACTIVE_STATUSES: string[] = ['Indisponível', 'Baixado'];
export const VEHICLE_IN_SHOP_STATUSES: string[] = ['Em Manutenção', 'Aguardando Peça', 'Em Diagnóstico'];
const LEGACY: Record<string, VehicleStatus> = { ATIVO: 'Disponível', EM_MANUTENCAO: 'Em Manutenção', INATIVO: 'Indisponível', VENDIDO: 'Baixado' };

/** Converte códigos antigos (ATIVO, INATIVO...) para o status atual. */
export function normalizeVehicleStatus(status?: string | null): string | null {
  if (!status) return null;
  return LEGACY[status.toUpperCase()] || status;
}
export const isVehicleInactive = (s?: string | null) => VEHICLE_INACTIVE_STATUSES.includes(normalizeVehicleStatus(s) || '');
export const isVehicleInShop = (s?: string | null) => VEHICLE_IN_SHOP_STATUSES.includes(normalizeVehicleStatus(s) || '');

export type VehicleStatusHistoryEntry = {
  data: string;
  statusAnterior: string | null;
  status: string;
  usuario?: string;
};

const style = (badge: string, dot: string) => ({ badge, dot });

/** Cores por status. Os nomes antigos (Diagnóstico, Manutenção, Pronto) seguem coloridos no histórico. */
export const VEHICLE_STATUS_STYLES: Record<string, { badge: string; dot: string }> = {
  'Disponível': style('bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-300', 'bg-emerald-500'),
  'Em Uso': style('bg-sky-500/10 text-sky-700 border-sky-500/30 dark:text-sky-300', 'bg-sky-500'),
  'Reservado': style('bg-violet-500/10 text-violet-700 border-violet-500/30 dark:text-violet-300', 'bg-violet-500'),
  'Em Manutenção': style('bg-orange-500/10 text-orange-700 border-orange-500/30 dark:text-orange-300', 'bg-orange-500'),
  'Aguardando Peça': style('bg-yellow-400/15 text-yellow-800 border-yellow-500/40 dark:text-yellow-200', 'bg-yellow-400'),
  'Em Diagnóstico': style('bg-blue-500/10 text-blue-700 border-blue-500/30 dark:text-blue-300', 'bg-blue-500'),
  'Indisponível': style('bg-rose-500/10 text-rose-700 border-rose-500/30 dark:text-rose-300', 'bg-rose-500'),
  'Baixado': style('bg-slate-500/10 text-slate-700 border-slate-500/30 dark:text-slate-300', 'bg-slate-500'),
  // Nomes anteriores (registros do histórico)
  'Diagnóstico': style('bg-blue-500/10 text-blue-700 border-blue-500/30 dark:text-blue-300', 'bg-blue-500'),
  'Manutenção': style('bg-orange-500/10 text-orange-700 border-orange-500/30 dark:text-orange-300', 'bg-orange-500'),
  'Pronto': style('bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-300', 'bg-emerald-500'),
};

export const formatDateTime = (value?: string | Date | null) =>
  value
    ? new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';
