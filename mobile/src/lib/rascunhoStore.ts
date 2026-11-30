import AsyncStorage from '@react-native-async-storage/async-storage';
import type { TipoChecklist } from '../api/types';
import type { Rascunho } from './checklist';

/**
 * Rascunho do checklist salvo a cada resposta: fechar o app ou perder a conexão
 * não apaga o que o motorista já respondeu. Separado por usuário e caminhão.
 * (A fila de envio offline completa chega na Fase 8.)
 */
const chave = (dono: string, vehicleId: string, tipo: TipoChecklist) => `suzanoit.checklist.rascunho.${dono}.${vehicleId}${tipo === 'RETORNO' ? '.retorno' : ''}`;

export async function lerRascunho(dono: string, vehicleId: string, tipo: TipoChecklist): Promise<Rascunho | null> {
  try {
    const raw = await AsyncStorage.getItem(chave(dono, vehicleId, tipo));
    // Rascunhos salvos antes do checklist de retorno não têm "tipo"
    return raw ? ({ tipo, ...JSON.parse(raw) } as Rascunho) : null;
  } catch {
    return null;
  }
}

export function salvarRascunho(dono: string, r: Rascunho) {
  return AsyncStorage.setItem(chave(dono, r.vehicleId, r.tipo), JSON.stringify(r)).catch(() => undefined);
}

export function apagarRascunho(dono: string, vehicleId: string, tipo: TipoChecklist) {
  return AsyncStorage.removeItem(chave(dono, vehicleId, tipo)).catch(() => undefined);
}
