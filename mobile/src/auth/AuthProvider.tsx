import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, aoEncerrarSessao, ApiError, type Motorista } from '../api';

type Estado = 'carregando' | 'deslogado' | 'logado';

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
    setMotorista(null);
    setEstado('deslogado');
    setAvisoSessao(MENSAGENS_FIM[motivo] || 'Sua sessão terminou. Entre novamente.');
  }), []);

  // Restaura a sessão ao abrir o app
  useEffect(() => {
    (async () => {
      if (!(await api.temSessao())) { setEstado('deslogado'); return; }
      try {
        setMotorista(await api.me());
        setEstado('logado');
      } catch (e) {
        // Sem internet: mantém a sessão salva; os dados aparecem quando a conexão voltar
        if (e instanceof ApiError && e.semConexao) setEstado('logado');
        else setEstado('deslogado');
      }
    })();
  }, []);

  const entrou = useCallback((m: Motorista) => {
    setMotorista(m);
    setAvisoSessao(null);
    setEstado('logado');
  }, []);

  const sair = useCallback(async () => {
    await api.logout();
    setMotorista(null);
    setEstado('deslogado');
  }, []);

  const atualizarPerfil = useCallback(async () => {
    setMotorista(await api.me());
  }, []);

  const valor = useMemo(() => ({
    estado, motorista, avisoSessao, limparAviso: () => setAvisoSessao(null), entrou, sair, atualizarPerfil, definirPerfil: setMotorista,
  }), [estado, motorista, avisoSessao, entrou, sair, atualizarPerfil]);

  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth fora do AuthProvider');
  return c;
}
