import { VEHICLE_STATUS_OPTIONS, isVehicleInShop, isVehicleInactive, normalizeVehicleStatus } from '../../../utils/vehicleStatus';
import type { VeiculoGestao } from './tipos';

/**
 * Indicadores e filtros da tela Gestão de Veículos. Tudo é derivado do Status do Veículo
 * (Vehicle.status, fonte única) e dos vínculos e checklists já devolvidos pela API:
 * nenhum status paralelo é criado.
 *   Ativos       = fora de Indisponível/Baixado
 *   Inativos     = Indisponível ou Baixado
 *   Em operação  = ativo, fora da oficina, e Em Uso ou com viagem aberta no App Motorista
 *   Em manutenção= Em Manutenção, Aguardando Peça ou Em Diagnóstico
 */
type Veiculo = Pick<VeiculoGestao, 'placa' | 'prefixo' | 'frota' | 'subfrota' | 'marca' | 'modelo' | 'status' | 'motoristas'> & { viagemAberta?: unknown };

export const emOperacao = (v: Veiculo) =>
  !isVehicleInactive(v.status) && !isVehicleInShop(v.status) && (normalizeVehicleStatus(v.status) === 'Em Uso' || !!v.viagemAberta);

export interface Indicadores { total: number; ativos: number; inativos: number; emOperacao: number; emManutencao: number; semMotorista: number }

export function indicadores(lista: Veiculo[]): Indicadores {
  const r: Indicadores = { total: lista.length, ativos: 0, inativos: 0, emOperacao: 0, emManutencao: 0, semMotorista: 0 };
  for (const v of lista) {
    if (isVehicleInactive(v.status)) r.inativos++; else r.ativos++;
    if (emOperacao(v)) r.emOperacao++;
    if (isVehicleInShop(v.status)) r.emManutencao++;
    if (!v.motoristas.length) r.semMotorista++;
  }
  return r;
}

/** Grupos dos cards (clicáveis) + cada Status do Veículo. */
export const GRUPOS_STATUS = [
  { value: '', label: 'Todos os status' },
  { value: 'ATIVOS', label: 'Ativos' },
  { value: 'INATIVOS', label: 'Inativos' },
  { value: 'OPERACAO', label: 'Em operação' },
  { value: 'MANUTENCAO', label: 'Em manutenção' },
  { value: 'SEM_MOTORISTA', label: 'Sem motorista vinculado' },
] as const;
export const OPCOES_STATUS = [...GRUPOS_STATUS.map(g => ({ value: g.value as string, label: g.label as string })), ...VEHICLE_STATUS_OPTIONS.map(s => ({ value: s as string, label: s as string }))];

function passaStatus(v: Veiculo, filtro: string) {
  switch (filtro) {
    case '': return true;
    case 'ATIVOS': return !isVehicleInactive(v.status);
    case 'INATIVOS': return isVehicleInactive(v.status);
    case 'OPERACAO': return emOperacao(v);
    case 'MANUTENCAO': return isVehicleInShop(v.status);
    case 'SEM_MOTORISTA': return !v.motoristas.length;
    default: return normalizeVehicleStatus(v.status) === filtro;
  }
}

/** Contrato = subfrota do veículo (o mesmo campo da Gestão de Frota). */
export const SEM_CONTRATO = '__sem__';
export const contratos = (lista: Veiculo[]) =>
  [...new Set(lista.map(v => (v.subfrota || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));

export interface FiltroVeiculos { busca?: string; status?: string; contrato?: string; motoristaId?: string }

const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const placaNorm = (s: string) => s.replace(/[^a-z0-9]/gi, '').toLowerCase();

/** Busca por placa (com ou sem hífen), prefixo, motorista, marca, modelo ou frota. */
export function filtrarVeiculos<T extends Veiculo>(lista: T[], f: FiltroVeiculos): T[] {
  const termo = normalizar((f.busca || '').trim());
  const termoPlaca = placaNorm(termo);
  return lista.filter(v =>
    passaStatus(v, f.status || '')
    && (!f.contrato || (f.contrato === SEM_CONTRATO ? !(v.subfrota || '').trim() : (v.subfrota || '').trim() === f.contrato))
    && (!f.motoristaId || v.motoristas.some(m => m.id === f.motoristaId))
    && (!termo
      || (!!termoPlaca && placaNorm(v.placa).includes(termoPlaca))
      || [v.prefixo, v.frota, v.marca, v.modelo, ...v.motoristas.map(m => m.nome)].some(x => normalizar(x || '').includes(termo))));
}
