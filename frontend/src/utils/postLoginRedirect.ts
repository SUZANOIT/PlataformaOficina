import { isPortalGestorUser } from './auth';
import type { UserProfile } from './auth';

/** Rota de origem guardada pelas guardas de rota (`<Navigate state={{ from: location }} />`). */
export type FromLocation = { pathname?: string; search?: string; hash?: string } | string | null | undefined;

const isPortalPath = (path: string) => path === '/portal' || path.startsWith('/portal/');

/** Telas de acesso: voltar para elas depois de entrar só prenderia o usuário no login. */
const isAuthScreen = (path: string) =>
  ['/login', '/force-password-change', '/session-expired', '/register', '/onboarding'].some(
    p => path === p || path.startsWith(`${p}/`),
  );

function fromToPath(from: FromLocation): string | null {
  if (!from) return null;
  const path = typeof from === 'string'
    ? from
    : `${from.pathname || ''}${from.search || ''}${from.hash || ''}`;
  // Só caminhos internos (evita redirecionar para outro site com //host ou http://)
  if (!path.startsWith('/') || path.startsWith('//')) return null;
  return path;
}

/**
 * Para onde levar o usuário com sessão válida que está na tela de login (ou acabou de entrar).
 *
 * - Cliente do Portal do Gestor: volta para a tela do portal que tentou abrir, ou /portal.
 *   Nunca vai para as telas da oficina.
 * - Usuário da oficina: volta para a tela que tentou abrir, ou /. Nunca vai para o portal.
 */
export function resolvePostLoginPath(user: UserProfile | null | undefined, from?: FromLocation): string {
  const path = fromToPath(from);
  const pathname = path ? path.split(/[?#]/)[0] : '';
  const usable = !!path && !isAuthScreen(pathname);

  if (isPortalGestorUser(user)) {
    return usable && isPortalPath(pathname) ? path! : '/portal';
  }
  return usable && !isPortalPath(pathname) ? path! : '/';
}
