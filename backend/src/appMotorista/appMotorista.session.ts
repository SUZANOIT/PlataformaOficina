import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { basePrisma } from '../lib/prisma';
import { getJwtSecret } from '../lib/security/jwtSecret';

/** Tipos de token do App Motorista (nunca aceitos pelas rotas da oficina/portal). */
export const TOKEN_MOTORISTA = 'driver';
export const TOKEN_TROCA_SENHA = 'driver-pwd';

export const ACCESS_TTL = '1h';
export const ACCESS_TTL_SEGUNDOS = 3600;
export const TROCA_SENHA_TTL = '15m';
export const REFRESH_TTL_DIAS = 30;

export interface DriverAccessPayload {
  typ: typeof TOKEN_MOTORISTA;
  id: string;   // FleetDriver.id
  sid: string;  // FleetDriverSession.id
  tv: number;   // FleetDriverCredential.tokenVersion
}

export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export function assinarAccessToken(driverId: string, sessionId: string, tokenVersion: number): string {
  const payload: DriverAccessPayload = { typ: TOKEN_MOTORISTA, id: driverId, sid: sessionId, tv: tokenVersion };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: ACCESS_TTL } as jwt.SignOptions);
}

export function assinarTokenTrocaSenha(driverId: string, tokenVersion: number): string {
  return jwt.sign({ typ: TOKEN_TROCA_SENHA, id: driverId, tv: tokenVersion }, getJwtSecret(), { expiresIn: TROCA_SENHA_TTL } as jwt.SignOptions);
}

const novoRefreshToken = () => crypto.randomBytes(48).toString('base64url');
const expiracaoRefresh = () => new Date(Date.now() + REFRESH_TTL_DIAS * 24 * 60 * 60 * 1000);

export interface TokensMotorista {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiraEm: string;
}

/** Abre uma sessão nova (login). */
export async function abrirSessao(driverId: string, tokenVersion: number, info: { dispositivo?: string | null; ip?: string | null }): Promise<TokensMotorista> {
  const refreshToken = novoRefreshToken();
  const expiraEm = expiracaoRefresh();
  const sessao = await basePrisma.fleetDriverSession.create({
    data: { driverId, refreshHash: hashToken(refreshToken), expiraEm, dispositivo: info.dispositivo || null, ip: info.ip || null, ultimoUsoEm: new Date() },
  });
  return { accessToken: assinarAccessToken(driverId, sessao.id, tokenVersion), refreshToken, expiresIn: ACCESS_TTL_SEGUNDOS, refreshExpiraEm: expiraEm.toISOString() };
}

/** Renova a sessão trocando o refresh token (rotação: o anterior deixa de valer). */
export async function rotacionarSessao(sessionId: string, driverId: string, tokenVersion: number, ip?: string | null): Promise<TokensMotorista> {
  const refreshToken = novoRefreshToken();
  const expiraEm = expiracaoRefresh();
  await basePrisma.fleetDriverSession.update({
    where: { id: sessionId },
    data: { refreshHash: hashToken(refreshToken), expiraEm, ultimoUsoEm: new Date(), ip: ip || undefined },
  });
  return { accessToken: assinarAccessToken(driverId, sessionId, tokenVersion), refreshToken, expiresIn: ACCESS_TTL_SEGUNDOS, refreshExpiraEm: expiraEm.toISOString() };
}

/** Encerra todas as sessões abertas do motorista. */
export async function revogarSessoes(driverId: string): Promise<number> {
  const r = await basePrisma.fleetDriverSession.updateMany({ where: { driverId, revogadaEm: null }, data: { revogadaEm: new Date() } });
  return r.count;
}

/** Senha provisória legível (sem caracteres ambíguos), ex.: "K7QM-4TZ9". */
export function gerarSenhaProvisoria(): string {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  const chars = Array.from(bytes, b => alfabeto[b % alfabeto.length]);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

// ---------------------------------------------------------------------------
// Administrador da oficina no app (mesmas regras de sessão, tabelas próprias)
// ---------------------------------------------------------------------------

export const TOKEN_ADMIN = 'app-admin';
export const TOKEN_TROCA_SENHA_ADMIN = 'app-admin-pwd';

export function assinarAccessTokenAdmin(userId: string, sessionId: string, tokenVersion: number): string {
  return jwt.sign({ typ: TOKEN_ADMIN, id: userId, sid: sessionId, tv: tokenVersion }, getJwtSecret(), { expiresIn: ACCESS_TTL } as jwt.SignOptions);
}

export function assinarTokenTrocaSenhaAdmin(userId: string, tokenVersion: number): string {
  return jwt.sign({ typ: TOKEN_TROCA_SENHA_ADMIN, id: userId, tv: tokenVersion }, getJwtSecret(), { expiresIn: TROCA_SENHA_TTL } as jwt.SignOptions);
}

export async function abrirSessaoAdmin(userId: string, tokenVersion: number, info: { dispositivo?: string | null; ip?: string | null; clientId?: string | null }): Promise<TokensMotorista> {
  const refreshToken = novoRefreshToken();
  const expiraEm = expiracaoRefresh();
  const sessao = await basePrisma.appAdminSession.create({
    data: { userId, clientId: info.clientId || null, refreshHash: hashToken(refreshToken), expiraEm, dispositivo: info.dispositivo || null, ip: info.ip || null, ultimoUsoEm: new Date() },
  });
  return { accessToken: assinarAccessTokenAdmin(userId, sessao.id, tokenVersion), refreshToken, expiresIn: ACCESS_TTL_SEGUNDOS, refreshExpiraEm: expiraEm.toISOString() };
}

export async function rotacionarSessaoAdmin(sessionId: string, userId: string, tokenVersion: number, ip?: string | null): Promise<TokensMotorista> {
  const refreshToken = novoRefreshToken();
  const expiraEm = expiracaoRefresh();
  await basePrisma.appAdminSession.update({
    where: { id: sessionId },
    data: { refreshHash: hashToken(refreshToken), expiraEm, ultimoUsoEm: new Date(), ip: ip || undefined },
  });
  return { accessToken: assinarAccessTokenAdmin(userId, sessionId, tokenVersion), refreshToken, expiresIn: ACCESS_TTL_SEGUNDOS, refreshExpiraEm: expiraEm.toISOString() };
}

export async function revogarSessoesAdmin(userId: string): Promise<number> {
  const r = await basePrisma.appAdminSession.updateMany({ where: { userId, revogadaEm: null }, data: { revogadaEm: new Date() } });
  return r.count;
}
