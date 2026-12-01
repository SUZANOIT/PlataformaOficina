export interface PlanInfo {
  id: string;
  nome: string;
  limiteUsuarios: number;
  limiteOsMes: number;
  preco: number;
}

export interface CompanyInfo {
  id: string;
  nome?: string;
  plano?: string;
  statusAssinatura?: string;
  activeModules?: string[];
  [key: string]: unknown;
}

export interface UserProfile {
  id: string;
  nome: string;
  email: string;
  role?: string;
  companyId?: string;
  statusAssinatura?: string;
  plano?: PlanInfo | null;
  activeModules?: string[];
  company?: CompanyInfo | null;
  roleAdmin?: boolean;
  roleContabilidade?: boolean;
  roleContasPagar?: boolean;
  roleContasReceber?: boolean;
  /** Portal do Gestor de Frota */
  isPortalGestor?: boolean;
  clientId?: string;
  /** Preenchido quando um administrador da oficina visualiza o portal como o cliente. */
  impersonatedBy?: string;
  cliente?: { id: string; nome: string; empresa?: string | null; cnpj?: string | null } | null;
  oficina?: { id: string; nome: string; telefone?: string | null; whatsapp?: string | null; email?: string | null; logo?: string | null } | null;
}

export const isPortalGestorUser = (user?: UserProfile | null) =>
  !!user && (user.isPortalGestor === true || user.role === 'GESTOR_FROTA' || !!user.clientId);

export const TOKEN_KEY = 'token';
export const USER_KEY = 'user';
/**
 * Visualização do portal pelo administrador: roda numa aba própria, com o token
 * do cliente só no sessionStorage dessa aba. As demais abas (e o localStorage)
 * continuam com a sessão do administrador.
 */
const IMP_TOKEN_KEY = 'impersonation_token';
const IMP_USER_KEY = 'impersonation_user';
const IMP_HANDOFF_PREFIX = 'impersonation_handoff:';
const IMP_HANDOFF_PARAM = 'visualizar';
/** Versão anterior guardava a sessão do admin aqui e trocava o token de todas as abas. */
const LEGACY_BACKUP_KEY = 'impersonation_backup';

const isImpersonatingTab = () => !!sessionStorage.getItem(IMP_TOKEN_KEY);

export const authStorage = {
  getToken(): string | null {
    return sessionStorage.getItem(IMP_TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
  },

  setToken(token: string): void {
    if (isImpersonatingTab()) sessionStorage.setItem(IMP_TOKEN_KEY, token);
    else localStorage.setItem(TOKEN_KEY, token);
  },

  removeToken(): void {
    if (isImpersonatingTab()) sessionStorage.removeItem(IMP_TOKEN_KEY);
    else localStorage.removeItem(TOKEN_KEY);
  },

  getUser(): UserProfile | null {
    const user = isImpersonatingTab() ? sessionStorage.getItem(IMP_USER_KEY) : localStorage.getItem(USER_KEY);
    if (!user) return null;
    try {
      return JSON.parse(user);
    } catch {
      return null;
    }
  },

  setUser(user: UserProfile): void {
    if (isImpersonatingTab()) sessionStorage.setItem(IMP_USER_KEY, JSON.stringify(user));
    else localStorage.setItem(USER_KEY, JSON.stringify(user));
  },

  removeUser(): void {
    if (isImpersonatingTab()) sessionStorage.removeItem(IMP_USER_KEY);
    else localStorage.removeItem(USER_KEY);
  },

  clearSession(): void {
    this.removeToken();
    this.removeUser();
  },

  /** Esta aba está visualizando o portal como cliente (sessão do admin intacta nas outras). */
  isImpersonating(): boolean {
    return isImpersonatingTab();
  },

  /**
   * Abre o portal do cliente em outra aba. O token passa por uma chave de uso único
   * no localStorage (o sessionStorage não é compartilhado entre abas) e é removido
   * assim que a nova aba o lê.
   */
  openImpersonationTab(token: string, user: UserProfile): void {
    const nonce = (crypto.randomUUID?.() || `${Date.now()}${Math.random()}`).replace(/[^a-zA-Z0-9]/g, '');
    localStorage.setItem(IMP_HANDOFF_PREFIX + nonce, JSON.stringify({ token, user, at: Date.now() }));
    const win = window.open(`/portal?${IMP_HANDOFF_PARAM}=${nonce}`, '_blank');
    if (!win) {
      localStorage.removeItem(IMP_HANDOFF_PREFIX + nonce);
      throw new Error('POPUP_BLOCKED');
    }
  },

  /**
   * Executar antes de renderizar o app: assume a sessão de visualização recebida pela
   * URL, descarta repasses antigos e desfaz o estado deixado pela versão anterior.
   */
  initImpersonation(): void {
    try {
      // Versão anterior: token do cliente no localStorage e sessão do admin no backup
      const legacy = localStorage.getItem(LEGACY_BACKUP_KEY);
      if (legacy) {
        localStorage.removeItem(LEGACY_BACKUP_KEY);
        const backup = JSON.parse(legacy) as { token: string | null; user: string | null };
        if (backup.token) localStorage.setItem(TOKEN_KEY, backup.token);
        else localStorage.removeItem(TOKEN_KEY);
        if (backup.user) localStorage.setItem(USER_KEY, backup.user);
        else localStorage.removeItem(USER_KEY);
      }

      const url = new URL(window.location.href);
      const nonce = url.searchParams.get(IMP_HANDOFF_PARAM);
      if (nonce) {
        const raw = localStorage.getItem(IMP_HANDOFF_PREFIX + nonce);
        localStorage.removeItem(IMP_HANDOFF_PREFIX + nonce);
        url.searchParams.delete(IMP_HANDOFF_PARAM);
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
        if (raw) {
          const { token, user, at } = JSON.parse(raw);
          if (token && Date.now() - Number(at) < 60_000) {
            sessionStorage.setItem(IMP_TOKEN_KEY, token);
            sessionStorage.setItem(IMP_USER_KEY, JSON.stringify(user));
          }
        }
      }

      // Repasses que nenhuma aba consumiu (aba bloqueada/fechada) não ficam guardados
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (!key?.startsWith(IMP_HANDOFF_PREFIX)) continue;
        try {
          if (Date.now() - Number(JSON.parse(localStorage.getItem(key) || '{}').at) < 60_000) continue;
        } catch { /* inválido: remove */ }
        localStorage.removeItem(key);
      }
    } catch (error) {
      console.error('Falha ao iniciar a visualização do portal:', error);
    }
  },

  /** Encerra a visualização nesta aba (fecha a aba ou volta para a sessão do admin). */
  endImpersonation(): void {
    sessionStorage.removeItem(IMP_TOKEN_KEY);
    sessionStorage.removeItem(IMP_USER_KEY);
    window.close();
    // Se o navegador não permitir fechar, segue nesta aba com a sessão do admin
    setTimeout(() => { window.location.href = '/clients'; }, 150);
  },

  isAuthenticated(): boolean {
    const token = this.getToken();
    if (!token) return false;
    return !this.isTokenExpired(token);
  },

  isTokenExpired(token: string): boolean {
    if (!token) return true;
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return true;
      
      // Decodes base64 payload safely
      const payloadBase64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const payloadJson = JSON.parse(atob(payloadBase64));
      
      if (!payloadJson.exp) return false;
      const now = Math.floor(Date.now() / 1000);
      return payloadJson.exp < now;
    } catch {
      return true;
    }
  }
};
