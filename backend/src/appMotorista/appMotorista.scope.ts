import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { basePrisma } from '../lib/prisma';
import { getJwtSecret } from '../lib/security/jwtSecret';
import { TOKEN_ADMIN, TOKEN_MOTORISTA } from './appMotorista.session';

/**
 * Escopo do App Motorista, resolvido no servidor a partir do token.
 * - MOTORISTA: oficina, cliente e motorista fixos; vê só os caminhões vinculados.
 * - ADMIN: administrador da oficina; vê todos os caminhões do cliente escolhido
 *   na sessão (clientId null = ainda não escolheu).
 */
export type DriverScope =
  | { tipo: 'MOTORISTA'; driverId: string; userId: null; companyId: string; clientId: string; sessionId: string }
  | { tipo: 'ADMIN'; driverId: null; userId: string; companyId: string; clientId: string | null; sessionId: string };

export class AppError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export function getDriverScope(req: Request): DriverScope {
  const scope = (req as any).driverScope as DriverScope | undefined;
  if (!scope) throw new AppError(401, 'Sessão do motorista não encontrada.', 'NO_SESSION');
  return scope;
}

/** Situação que impede o uso do app (null = liberado). */
export function bloqueioDoMotorista(driver: {
  status: string;
  client: { status: string; companyId: string | null } | null;
  companyId: string;
  credencial: { ativo: boolean } | null;
}): { status: number; error: string; code: string } | null {
  if (!driver.credencial) return { status: 403, error: 'Acesso ao aplicativo não liberado. Procure o gestor da sua frota.', code: 'APP_ACCESS_MISSING' };
  if (driver.status !== 'ATIVO') return { status: 403, error: 'Motorista inativo. Procure o gestor da sua frota.', code: 'DRIVER_INACTIVE' };
  if (!driver.credencial.ativo) return { status: 403, error: 'Acesso ao aplicativo bloqueado. Procure o gestor da sua frota.', code: 'APP_ACCESS_BLOCKED' };
  if (!driver.client || driver.client.status === 'INATIVO' || driver.client.companyId !== driver.companyId) {
    return { status: 403, error: 'Empresa sem acesso ao aplicativo. Procure o gestor da sua frota.', code: 'CLIENT_BLOCKED' };
  }
  return null;
}

/** Usuário da oficina que pode usar o app como administrador (null = liberado). */
export function bloqueioDoAdmin(user: {
  status: string;
  roleAdmin: boolean;
  companyId: string | null;
  clientId: string | null;
  appAdminCredencial: { ativo: boolean } | null;
}): { status: number; error: string; code: string } | null {
  if (!user.appAdminCredencial) return { status: 403, error: 'Acesso ao aplicativo não liberado. Procure o administrador da oficina.', code: 'APP_ACCESS_MISSING' };
  if (user.status !== 'ATIVO') return { status: 403, error: 'Usuário inativo. Procure o administrador da oficina.', code: 'DRIVER_INACTIVE' };
  if (!user.appAdminCredencial.ativo) return { status: 403, error: 'Acesso ao aplicativo bloqueado. Procure o administrador da oficina.', code: 'APP_ACCESS_BLOCKED' };
  if (!user.roleAdmin || !user.companyId || user.clientId) {
    return { status: 403, error: 'Seu usuário não é mais administrador da oficina.', code: 'ADMIN_REVOKED' };
  }
  return null;
}

/** Cliente da sessão do administrador só vale se for da mesma oficina e estiver ativo. */
export const clienteValidoParaAdmin = (client: { companyId: string | null; status: string } | null, companyId: string) =>
  !!client && client.companyId === companyId && client.status !== 'INATIVO';

async function escopoAdmin(decoded: any, res: Response): Promise<DriverScope | null> {
  const [user, sessao] = await Promise.all([
    basePrisma.user.findUnique({
      where: { id: decoded.id },
      select: {
        id: true, status: true, roleAdmin: true, companyId: true, clientId: true, tokenVersion: true,
        appAdminCredencial: { select: { ativo: true, tokenVersion: true } },
      },
    }),
    basePrisma.appAdminSession.findUnique({
      where: { id: decoded.sid },
      select: { userId: true, revogadaEm: true, expiraEm: true, clientId: true, client: { select: { companyId: true, status: true } } },
    }),
  ]);
  if (!user || !sessao || sessao.userId !== user.id || sessao.revogadaEm || sessao.expiraEm <= new Date()
    || !user.appAdminCredencial
    // Versão = credencial do app + usuário web (ver versaoTokenAdmin): trocar a senha no web encerra o app
    || (Number(decoded.tv) || 0) !== user.appAdminCredencial.tokenVersion + (user.tokenVersion || 0)) {
    res.status(401).json({ error: 'Sessão encerrada. Entre novamente.', code: 'TOKEN_REVOKED' });
    return null;
  }
  const bloqueio = bloqueioDoAdmin(user);
  if (bloqueio) {
    res.status(bloqueio.status).json({ error: bloqueio.error, code: bloqueio.code });
    return null;
  }
  const clientId = sessao.clientId && clienteValidoParaAdmin(sessao.client, user.companyId!) ? sessao.clientId : null;
  return { tipo: 'ADMIN', driverId: null, userId: user.id, companyId: user.companyId!, clientId, sessionId: decoded.sid };
}

/**
 * Autenticação das rotas do App Motorista. Aceita somente tokens do app (motorista
 * ou administrador da oficina) e revalida a cada requisição: sessão aberta, versão
 * do token, cadastro ativo, acesso liberado e cliente ativo.
 */
export async function driverAuthMiddleware(req: Request, res: Response, next: NextFunction) {
  const [scheme, token] = String(req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) return res.status(401).json({ error: 'Token não informado.', code: 'NO_TOKEN' });

  let decoded: any;
  try {
    decoded = jwt.verify(token, getJwtSecret());
  } catch (error: any) {
    if (error?.name === 'TokenExpiredError') return res.status(401).json({ error: 'Sessão expirada.', code: 'TOKEN_EXPIRED' });
    return res.status(401).json({ error: 'Token inválido.', code: 'INVALID_TOKEN' });
  }
  if ((decoded?.typ !== TOKEN_MOTORISTA && decoded?.typ !== TOKEN_ADMIN) || !decoded.id || !decoded.sid) {
    return res.status(401).json({ error: 'Token inválido.', code: 'INVALID_TOKEN' });
  }

  try {
    if (decoded.typ === TOKEN_ADMIN) {
      const scope = await escopoAdmin(decoded, res);
      if (!scope) return;
      (req as any).driverScope = scope;
      return next();
    }

    const [driver, sessao] = await Promise.all([
      basePrisma.fleetDriver.findUnique({
        where: { id: decoded.id },
        select: {
          id: true, status: true, companyId: true, clientId: true,
          client: { select: { status: true, companyId: true } },
          credencial: { select: { ativo: true, tokenVersion: true } },
        },
      }),
      basePrisma.fleetDriverSession.findUnique({ where: { id: decoded.sid }, select: { driverId: true, revogadaEm: true, expiraEm: true } }),
    ]);

    if (!driver || !sessao || sessao.driverId !== driver.id || sessao.revogadaEm || sessao.expiraEm <= new Date()) {
      return res.status(401).json({ error: 'Sessão encerrada. Entre novamente.', code: 'TOKEN_REVOKED' });
    }
    if ((Number(decoded.tv) || 0) !== (driver.credencial?.tokenVersion ?? -1)) {
      return res.status(401).json({ error: 'Sessão encerrada. Entre novamente.', code: 'TOKEN_REVOKED' });
    }
    const bloqueio = bloqueioDoMotorista(driver);
    if (bloqueio) return res.status(bloqueio.status).json({ error: bloqueio.error, code: bloqueio.code });

    (req as any).driverScope = { tipo: 'MOTORISTA', driverId: driver.id, userId: null, companyId: driver.companyId, clientId: driver.clientId, sessionId: decoded.sid } satisfies DriverScope;
    return next();
  } catch (error) {
    console.error('[AppMotorista] Erro na autenticação:', error);
    return res.status(500).json({ error: 'Erro interno na autenticação.' });
  }
}

export function handleAppError(res: Response, error: any, contexto: string) {
  if (error instanceof AppError) return res.status(error.status).json({ error: error.message, code: error.code });
  if (error?.name === 'ZodError') return res.status(400).json({ error: 'Dados inválidos.', code: 'INVALID_DATA', details: error.issues });
  console.error(`[AppMotorista] ${contexto}:`, error);
  return res.status(500).json({ error: 'Erro interno no App Motorista.' });
}
