import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authStorage } from './auth';

/** Storage mínimo em memória (o projeto roda os testes sem DOM). */
class MemoryStorage {
  private data = new Map<string, string>();
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  getItem(k: string) { return this.data.has(k) ? this.data.get(k)! : null; }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}

/** Cada "aba" tem seu sessionStorage; o localStorage é compartilhado. */
const shared = new MemoryStorage();
let opened: string | null;

function useTab(href: string, session = new MemoryStorage()) {
  const location = { href };
  vi.stubGlobal('localStorage', shared);
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('window', {
    location,
    history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => { location.href = new URL(url, href).href; } },
    open: (url: string) => { opened = url; return {}; },
  });
  return { session, location };
}

const admin = { id: 'admin', nome: 'Admin', email: 'a@x' };
const client = { id: 'portal', nome: 'Cliente', email: 'c@x', impersonatedBy: 'admin' };

describe('visualização do portal pelo administrador', () => {
  beforeEach(() => {
    shared.clear();
    opened = null;
  });

  it('abre o portal em outra aba sem trocar a sessão do admin', () => {
    useTab('https://app.test/clients');
    localStorage.setItem('token', 'ADMIN_TOKEN');
    authStorage.setUser(admin);

    authStorage.openImpersonationTab('PORTAL_TOKEN', client);
    expect(authStorage.getToken()).toBe('ADMIN_TOKEN');
    expect(opened).toMatch(/^\/portal\?visualizar=[a-zA-Z0-9]+$/);

    // Nova aba: assume o token do cliente só no sessionStorage dela
    const tab = useTab(`https://app.test${opened}`);
    authStorage.initImpersonation();
    expect(authStorage.isImpersonating()).toBe(true);
    expect(authStorage.getToken()).toBe('PORTAL_TOKEN');
    expect(authStorage.getUser()?.impersonatedBy).toBe('admin');
    expect(tab.location.href).toBe('https://app.test/portal');
    expect(localStorage.getItem('token')).toBe('ADMIN_TOKEN');
    expect([...Array(shared.length)].map((_, i) => shared.key(i))).not.toContainEqual(expect.stringMatching(/^impersonation_handoff:/));

    // A aba do admin continua com a sessão dele
    useTab('https://app.test/clients');
    expect(authStorage.isImpersonating()).toBe(false);
    expect(authStorage.getToken()).toBe('ADMIN_TOKEN');
    expect(authStorage.getUser()?.id).toBe('admin');
  });

  it('repasse só pode ser usado uma vez', () => {
    useTab('https://app.test/clients');
    authStorage.openImpersonationTab('PORTAL_TOKEN', client);
    const url = `https://app.test${opened}`;
    useTab(url);
    authStorage.initImpersonation();
    useTab(url);
    authStorage.initImpersonation();
    expect(authStorage.isImpersonating()).toBe(false);
  });

  it('desfaz o estado da versão anterior (token do cliente no localStorage)', () => {
    useTab('https://app.test/clients');
    localStorage.setItem('token', 'PORTAL_TOKEN');
    localStorage.setItem('user', JSON.stringify(client));
    localStorage.setItem('impersonation_backup', JSON.stringify({ token: 'ADMIN_TOKEN', user: JSON.stringify(admin) }));
    authStorage.initImpersonation();
    expect(authStorage.getToken()).toBe('ADMIN_TOKEN');
    expect(authStorage.getUser()?.id).toBe('admin');
    expect(localStorage.getItem('impersonation_backup')).toBeNull();
  });
});
