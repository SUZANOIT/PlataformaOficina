import { Request, Response, NextFunction } from 'express';
import { authRateLimit, LoginRateLimiter } from '../lib/security/loginRateLimiter';
import { somenteDigitos } from './cpf';

/**
 * Limitador próprio do app: motoristas de uma frota costumam sair pela mesma rede
 * da operadora (CGNAT), por isso o teto por IP é maior que o do sistema web.
 * A proteção principal é por CPF (5 falhas em 15 minutos).
 */
export const appMotoristaRateLimiter = new LoginRateLimiter({
  windowMs: 15 * 60 * 1000,
  ipMax: Number(process.env.APP_MOTORISTA_RATE_LIMIT_IP_MAX) || 600,
  accountMaxFailures: Number(process.env.APP_MOTORISTA_RATE_LIMIT_CPF_MAX) || 5,
});

/** Normaliza o CPF do corpo (só dígitos) para o limitador contar a mesma conta com ou sem máscara. */
export function normalizarCpfNoCorpo(req: Request, _res: Response, next: NextFunction) {
  if (req.body && typeof req.body.cpf === 'string') req.body.cpf = somenteDigitos(req.body.cpf);
  next();
}

export const limitarPorCpf = authRateLimit('cpf', appMotoristaRateLimiter);
export const limitarPorIp = authRateLimit(null, appMotoristaRateLimiter);
