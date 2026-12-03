import { useSearchParams } from 'react-router-dom';
import type { GestaoFiltros } from '../../../services/portalGestor';
import type { RegistroRef, VeiculoResumo } from './tipos';

/** Formatação, filtros e navegação da Gestão de Veículos (sem componentes). */

export const BASE_GESTAO = '/portal/gestao-veiculos';

export const GESTAO_VEICULOS_SUBMENU = [
  { to: BASE_GESTAO, label: 'Veículos', end: true },
  { to: `${BASE_GESTAO}/checklists`, label: 'Checklist de Veículos' },
  { to: `${BASE_GESTAO}/abastecimentos`, label: 'Histórico de Abastecimento' },
  { to: `${BASE_GESTAO}/dashboard-combustivel`, label: 'Dashboard de Combustível' },
  { to: `${BASE_GESTAO}/historico`, label: 'Histórico de Veículos' },
  { to: `${BASE_GESTAO}/gestao-checklist`, label: 'Gestão de Checklist' },
];

export const kmTexto = (v: unknown) => `${Number(v || 0).toLocaleString('pt-BR')} km`;
export const litrosTexto = (v: unknown) => `${Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} L`;
export const precoLitro = (v: unknown) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 3, maximumFractionDigits: 3 });
export const veiculoTexto = (v?: VeiculoResumo | null) => (v ? `${v.placa} · ${v.marca} ${v.modelo}` : '—');

export interface FiltrosTela extends GestaoFiltros { tipo?: string }

export const TIPOS_REGISTRO = [
  { value: '', label: 'Todos os tipos' },
  { value: 'CHECKLIST', label: 'Checklist' },
  { value: 'ABASTECIMENTO', label: 'Abastecimento' },
  { value: 'OCORRENCIA', label: 'Ocorrência' },
  { value: 'ARQUIVO', label: 'Fotos e anexos' },
];

export const TITULO_REGISTRO: Record<RegistroRef['tipo'], string> = { CHECKLIST: 'Checklist', ABASTECIMENTO: 'Abastecimento', OCORRENCIA: 'Ocorrência' };

/**
 * Registro aberto na URL (?registro=TIPO:id): cada checklist, abastecimento ou
 * ocorrência pode ser aberto individualmente e o link compartilhado.
 */
export function useRegistroAberto() {
  const [params, setParams] = useSearchParams();
  const [tipo, id] = (params.get('registro') || '').split(':');
  const atual: RegistroRef | null = tipo in TITULO_REGISTRO && id ? { tipo: tipo as RegistroRef['tipo'], id } : null;
  const abrir = (r: RegistroRef) => setParams(p => { const n = new URLSearchParams(p); n.set('registro', `${r.tipo}:${r.id}`); return n; });
  const fechar = () => setParams(p => { const n = new URLSearchParams(p); n.delete('registro'); return n; }, { replace: true });
  return { atual, abrir, fechar };
}

const CHAVES_FILTRO = ['vehicleId', 'placa', 'motoristaId', 'de', 'ate', 'tipo', 'combustivel', 'tanque'] as const;

export const TANQUE_OPCOES = [
  { value: '', label: 'Tanque: todos' },
  { value: 'CHEIO', label: 'Tanque cheio' },
  { value: 'PARCIAL', label: 'Parcial / não informado' },
];

/** Filtros guardados na URL (o link mantém a consulta). */
export function useFiltrosUrl(): [FiltrosTela, (f: FiltrosTela) => void] {
  const [params, setParams] = useSearchParams();
  const filtros: FiltrosTela = {};
  for (const k of CHAVES_FILTRO) {
    const v = params.get(k);
    if (v) filtros[k] = v;
  }
  const set = (f: FiltrosTela) => setParams(p => {
    const n = new URLSearchParams();
    const registro = p.get('registro');
    if (registro) n.set('registro', registro);
    for (const k of CHAVES_FILTRO) { const v = f[k]; if (v) n.set(k, String(v)); }
    return n;
  }, { replace: true });
  return [filtros, set];
}
