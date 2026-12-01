import * as SecureStore from 'expo-secure-store';
import type { Tokens } from '../api/types';

/**
 * Sessão do motorista guardada no armazenamento seguro do Android (Keystore).
 * Nunca em AsyncStorage nem em logs.
 */
export interface SessaoArmazenada {
  accessToken: string;
  /** Epoch ms em que o access token expira (com margem). */
  accessExpiraEm: number;
  refreshToken: string;
  refreshExpiraEm: string;
}

export interface TokenStore {
  get(): Promise<SessaoArmazenada | null>;
  set(s: SessaoArmazenada): Promise<void>;
  clear(): Promise<void>;
}

const CHAVE = 'suzanoit.motorista.sessao';
/** Renova um minuto antes de expirar, para não falhar no meio de uma requisição. */
const MARGEM_MS = 60_000;

export function sessaoDeTokens(t: Tokens, agora = Date.now()): SessaoArmazenada {
  return {
    accessToken: t.accessToken,
    accessExpiraEm: agora + t.expiresIn * 1000 - MARGEM_MS,
    refreshToken: t.refreshToken,
    refreshExpiraEm: t.refreshExpiraEm,
  };
}

/** Implementação real, com cache em memória. */
export function criarSecureTokenStore(): TokenStore {
  let cache: SessaoArmazenada | null | undefined;
  return {
    async get() {
      if (cache !== undefined) return cache;
      const raw = await SecureStore.getItemAsync(CHAVE);
      try {
        cache = raw ? (JSON.parse(raw) as SessaoArmazenada) : null;
      } catch {
        cache = null;
      }
      return cache;
    },
    async set(s) {
      cache = s;
      await SecureStore.setItemAsync(CHAVE, JSON.stringify(s));
    },
    async clear() {
      cache = null;
      await SecureStore.deleteItemAsync(CHAVE);
    },
  };
}
