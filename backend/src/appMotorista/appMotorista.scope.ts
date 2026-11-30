import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { basePrisma } from '../lib/prisma';
import { getJwtSecret } from '../lib/security/jwtSecret';
import { TOKEN_MOTORISTA } from './appMotorista.session';

/**
 * Escopo do App Motorista. Toda consulta do app filtra por estes três campos
 * (oficina, cliente PJ e motorista), resolvidos no servidor a partir do token.
 */
export interface DriverScope {
  driverId: string;
  companyId: string;
  clientId: string;
  sessionId: string;
}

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

/**
 * Autenticação das rotas do App Motorista. Aceita somente token do tipo "driver"
 * e revalida a cada requisição: sessão aberta, versão do token, motorista ativo,
 * acesso liberado e cliente ativo.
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
  if (decoded?.typ !== TOKEN_MOTORISTA || !decoded.id || !decoded.sid) {
    return res.status(401).json({ error: 'Token inválido.', code: 'INVALID_TOKEN' });
  }

  try {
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

    (req as any).driverScope = { driverId: driver.id, companyId: driver.companyId, clientId: driver.clientId, sessionId: decoded.sid } satisfies DriverScope;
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
