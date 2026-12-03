import { describe, expect, it } from 'vitest';
import { resolvePostLoginPath } from './postLoginRedirect';
import type { UserProfile } from './auth';

const cliente: UserProfile = { id: 'u1', nome: 'Frota', email: 'g@portal', role: 'GESTOR_FROTA', isPortalGestor: true, clientId: 'c1' };
const oficina: UserProfile = { id: 'u2', nome: 'Admin', email: 'a@oficina', role: 'ADMIN' };

describe('resolvePostLoginPath', () => {
  it('cliente logado que acessa /login vai para o portal', () => {
    expect(resolvePostLoginPath(cliente)).toBe('/portal');
  });

  it('cliente volta para a tela do portal que tentou abrir (F5 / URL digitada)', () => {
    expect(resolvePostLoginPath(cliente, { pathname: '/portal/veiculos' })).toBe('/portal/veiculos');
    expect(resolvePostLoginPath(cliente, { pathname: '/portal/ordens-servico', search: '?abrir=12' })).toBe('/portal/ordens-servico?abrir=12');
    expect(resolvePostLoginPath(cliente, '/portal')).toBe('/portal');
  });

  it('cliente nunca é levado para as telas da oficina', () => {
    expect(resolvePostLoginPath(cliente, { pathname: '/quotes' })).toBe('/portal');
    expect(resolvePostLoginPath(cliente, { pathname: '/' })).toBe('/portal');
    expect(resolvePostLoginPath(cliente, { pathname: '/portalzinho' })).toBe('/portal');
  });

  it('cliente identificado só pelo clientId também vai para o portal', () => {
    expect(resolvePostLoginPath({ id: 'u3', nome: 'X', email: 'x', clientId: 'c9' })).toBe('/portal');
  });

  it('usuário da oficina volta para a tela que tentou abrir, nunca para o portal', () => {
    expect(resolvePostLoginPath(oficina)).toBe('/');
    expect(resolvePostLoginPath(oficina, { pathname: '/quotes/view/1' })).toBe('/quotes/view/1');
    expect(resolvePostLoginPath(oficina, { pathname: '/portal' })).toBe('/');
  });

  it('não volta para telas de acesso nem para endereços externos', () => {
    expect(resolvePostLoginPath(cliente, { pathname: '/login' })).toBe('/portal');
    expect(resolvePostLoginPath(cliente, { pathname: '/force-password-change' })).toBe('/portal');
    expect(resolvePostLoginPath(oficina, '//evil.example/portal')).toBe('/');
    expect(resolvePostLoginPath(oficina, 'https://evil.example')).toBe('/');
  });
});
