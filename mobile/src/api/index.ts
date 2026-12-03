import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import { API_URL, APP_VERSION } from '../config';
import { criarSecureTokenStore } from '../auth/tokenStore';
import { ApiClient } from './client';

type Ouvinte = (motivo: string) => void;
const ouvintes = new Set<Ouvinte>();

/** Avisa a interface quando a sessão termina (revogada pelo gestor, bloqueio etc.). */
export function aoEncerrarSessao(fn: Ouvinte) {
  ouvintes.add(fn);
  return () => { ouvintes.delete(fn); };
}

const modelo = (Platform.constants as { Model?: string } | undefined)?.Model || Platform.OS;

export const api = new ApiClient({
  baseUrl: API_URL,
  store: criarSecureTokenStore(),
  onSessaoEncerrada: motivo => ouvintes.forEach(fn => fn(motivo)),
  dispositivo: `${modelo} · Android ${Platform.Version} · app ${APP_VERSION}`.slice(0, 120),
  // O File do expo-file-system é lido pelo expo/fetch (o nome do arquivo já é <id>.<ext>)
  arquivoLocal: uri => {
    const arquivo = new File(uri);
    return arquivo.exists ? (arquivo as unknown as Blob) : null;
  },
});

export { ApiError } from './client';
export type * from './types';
