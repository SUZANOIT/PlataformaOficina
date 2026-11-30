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
/** Sessão do administrador guardada enquanto ele visualiza o portal como cliente. */
export const IMPERSONATION_BACKUP_KEY = 'impersonation_backup';

export const authStorage = {
  getToken(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  },

  setToken(token: string): void {
    localStorage.setItem(TOKEN_KEY, token);
  },

  removeToken(): void {
    localStorage.removeItem(TOKEN_KEY);
  },

  getUser(): UserProfile | null {
    const user = localStorage.getItem(USER_KEY);
    if (!user) return null;
    try {
      return JSON.parse(user);
    } catch {
      return null;
    }
  },

  setUser(user: UserProfile): void {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },

  removeUser(): void {
    localStorage.removeItem(USER_KEY);
  },

  clearSession(): void {
    this.removeToken();
    this.removeUser();
  },

  /** Guarda a sessão atual (admin) e entra no portal com o token do cliente. */
  startImpersonation(token: string, user: UserProfile): void {
    const current = { token: this.getToken(), user: localStorage.getItem(USER_KEY) };
    if (current.token && !localStorage.getItem(IMPERSONATION_BACKUP_KEY)) {
      localStorage.setItem(IMPERSONATION_BACKUP_KEY, JSON.stringify(current));
    }
    this.setToken(token);
    this.setUser(user);
  },

  /** Restaura a sessão do administrador. Retorna false se não havia sessão guardada. */
  endImpersonation(): boolean {
    const raw = localStorage.getItem(IMPERSONATION_BACKUP_KEY);
    localStorage.removeItem(IMPERSONATION_BACKUP_KEY);
    if (!raw) return false;
    try {
      const backup = JSON.parse(raw) as { token: string | null; user: string | null };
      if (!backup.token || this.isTokenExpired(backup.token)) return false;
      this.setToken(backup.token);
      if (backup.user) localStorage.setItem(USER_KEY, backup.user);
      else this.removeUser();
      return true;
    } catch {
      return false;
    }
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
