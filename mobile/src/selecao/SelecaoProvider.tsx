import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Veiculo } from '../api';
import { useAuth } from '../auth/AuthProvider';

/**
 * Caminhão escolhido e KM informado pelo motorista neste aparelho.
 * Não é dado sensível nem autoridade: a cada abertura a lista de caminhões
 * autorizados é consultada de novo no servidor, e o KM só é registrado no
 * sistema junto com a inspeção (Fase 5).
 */
export interface Selecao {
  veiculo: Veiculo;
  km: number;
  informadoEm: string;
}

interface SelecaoContexto {
  /** Dono dos dados salvos no aparelho (motorista, ou administrador + cliente). */
  dono: string | null;
  selecao: Selecao | null;
  carregada: boolean;
  escolher: (veiculo: Veiculo, km: number) => Promise<void>;
  atualizarVeiculo: (veiculo: Veiculo) => Promise<void>;
  limpar: () => Promise<void>;
}

const Ctx = createContext<SelecaoContexto | null>(null);
const chave = (driverId: string) => `suzanoit.motorista.selecao.${driverId}`;

export function SelecaoProvider({ children }: { children: ReactNode }) {
  const { motorista } = useAuth();
  // Administrador: a escolha é por cliente (trocar de cliente começa sem caminhão escolhido)
  const driverId = !motorista ? undefined
    : motorista.tipo === 'ADMIN' ? (motorista.empresa ? `${motorista.id}.${motorista.empresa.id}` : undefined)
      : motorista.id;
  // Estado sempre associado ao motorista dono: trocar de motorista nunca mostra a escolha do anterior
  const [estado, setEstado] = useState<{ dono: string | null; selecao: Selecao | null }>({ dono: null, selecao: null });
  const carregada = !!driverId && estado.dono === driverId;
  const selecao = carregada ? estado.selecao : null;

  useEffect(() => {
    if (!driverId) return;
    let ativo = true;
    AsyncStorage.getItem(chave(driverId))
      .then(raw => (raw ? (JSON.parse(raw) as Selecao) : null))
      .catch(() => null)
      .then(s => { if (ativo) setEstado({ dono: driverId, selecao: s }); });
    return () => { ativo = false; };
  }, [driverId]);

  const salvar = useCallback(async (s: Selecao | null) => {
    if (!driverId) return;
    setEstado({ dono: driverId, selecao: s });
    if (s) await AsyncStorage.setItem(chave(driverId), JSON.stringify(s));
    else await AsyncStorage.removeItem(chave(driverId));
  }, [driverId]);

  const escolher = useCallback((veiculo: Veiculo, km: number) => salvar({ veiculo, km, informadoEm: new Date().toISOString() }), [salvar]);
  const atualizarVeiculo = useCallback(async (veiculo: Veiculo) => {
    if (selecao && selecao.veiculo.id === veiculo.id) await salvar({ ...selecao, veiculo });
  }, [selecao, salvar]);
  const limpar = useCallback(() => salvar(null), [salvar]);

  const valor = useMemo(() => ({ dono: driverId || null, selecao, carregada, escolher, atualizarVeiculo, limpar }), [driverId, selecao, carregada, escolher, atualizarVeiculo, limpar]);
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

export function useSelecao() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useSelecao fora do SelecaoProvider');
  return c;
}
