import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, aoEncerrarSessao, ApiError, type Motorista } from '../api';

type Estado = 'carregando' | 'deslogado' | 'logado';

/**
 * Último perfil recebido do servidor, para abrir o app sem internet mostrando
 * os dados salvos (nome, empresa, cliente). Não contém token nem senha.
 */
const CHAVE_PERFIL = 'suzanoit.motorista.perfil';
const guardarPerfil = (m: Motorista | null) =>
  (m ? AsyncStorage.setItem(CHAVE_PERFIL, JSON.stringify(m)) : AsyncStorage.removeItem(CHAVE_PERFIL)).catch(() => undefined);
const perfilGuardado = () => AsyncStorage.getItem(CHAVE_PERFIL).then(r => (r ? (JSON.parse(r) as Motorista) : null)).catch(() => null);

const MENSAGENS_FIM: Record<string, string> = {
  APP_ACCESS_BLOCKED: 'Seu acesso ao aplicativo foi bloqueado pelo gestor da frota.',
  APP_ACCESS_MISSING: 'Seu acesso ao aplicativo não está liberado. Procure o gestor da frota.',
  DRIVER_INACTIVE: 'Seu cadastro está inativo. Procure o gestor da frota.',
  CLIENT_BLOCKED: 'A empresa está sem acesso ao aplicativo. Procure o gestor da frota.',
  ADMIN_REVOKED: 'Seu usuário não é mais administrador da oficina.',
};

interface AuthContexto {
  estado: Estado;
  motorista: Motorista | null;
  /** Mensagem exibida no login quando a sessão terminou sem o motorista sair. */
  avisoSessao: string | null;
  limparAviso: () => void;
  entrou: (m: Motorista) => void;
  sair: () => Promise<void>;
  atualizarPerfil: () => Promise<void>;
  /** Perfil devolvido pelo servidor (ex.: depois de o administrador escolher o cliente). */
  definirPerfil: (m: Motorista) => void;
}

const Ctx = createContext<AuthContexto | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [estado, setEstado] = useState<Estado>('carregando');
  const [motorista, setMotorista] = useState<Motorista | null>(null);
  const [avisoSessao, setAvisoSessao] = useState<string | null>(null);

  // Sessão encerrada pelo servidor (bloqueio, senha redefinida, refresh vencido)
  useEffect(() => aoEncerrarSessao(motivo => {
    guardarPerfil(null);
    setMotorista(null);
    setEstado('deslogado');
    setAvisoSessao(MENSAGENS_FIM[motivo] || 'Sua sessão terminou. Entre novamente.');
  }), []);

  // Restaura a sessão ao abrir o app
  useEffect(() => {
    (async () => {
      if (!(await api.temSessao())) { setEstado('deslogado'); return; }
      try {
        const m = await api.me();
        guardarPerfil(m);
        setMotorista(m);
        setEstado('logado');
      } catch (e) {
        // Sem internet: mantém a sessão e mostra o último perfil salvo
        const salvo = e instanceof ApiError && e.semConexao ? await perfilGuardado() : null;
        if (salvo) {
          setMotorista(salvo);
          setEstado('logado');
        } else {
          setEstado('deslogado');
        }
      }
    })();
  }, []);

  const entrou = useCallback((m: Motorista) => {
    guardarPerfil(m);
    setMotorista(m);
    setAvisoSessao(null);
    setEstado('logado');
  }, []);

  const sair = useCallback(async () => {
    await api.logout();
    await guardarPerfil(null);
    setMotorista(null);
    setEstado('deslogado');
  }, []);

  const atualizarPerfil = useCallback(async () => {
    const m = await api.me();
    guardarPerfil(m);
    setMotorista(m);
  }, []);

  const definirPerfil = useCallback((m: Motorista) => {
    guardarPerfil(m);
    setMotorista(m);
  }, []);

  const valor = useMemo(() => ({
    estado, motorista, avisoSessao, limparAviso: () => setAvisoSessao(null), entrou, sair, atualizarPerfil, definirPerfil,
  }), [estado, motorista, avisoSessao, entrou, sair, atualizarPerfil, definirPerfil]);

  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth fora do AuthProvider');
  return c;
}
