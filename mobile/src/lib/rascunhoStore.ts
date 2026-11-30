import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Rascunho } from './checklist';

/**
 * Rascunho do checklist salvo a cada resposta: fechar o app ou perder a conexão
 * não apaga o que o motorista já respondeu. Separado por usuário e caminhão.
 * (A fila de envio offline completa chega na Fase 8.)
 */
const chave = (dono: string, vehicleId: string) => `suzanoit.checklist.rascunho.${dono}.${vehicleId}`;

export async function lerRascunho(dono: string, vehicleId: string): Promise<Rascunho | null> {
  try {
    const raw = await AsyncStorage.getItem(chave(dono, vehicleId));
    return raw ? (JSON.parse(raw) as Rascunho) : null;
  } catch {
    return null;
  }
}

export function salvarRascunho(dono: string, r: Rascunho) {
  return AsyncStorage.setItem(chave(dono, r.vehicleId), JSON.stringify(r)).catch(() => undefined);
}

export function apagarRascunho(dono: string, vehicleId: string) {
  return AsyncStorage.removeItem(chave(dono, vehicleId)).catch(() => undefined);
}
