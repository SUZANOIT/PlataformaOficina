import { Request } from 'express';
import { basePrisma } from '../lib/prisma';

export type ResultadoAuditoria = 'SUCESSO' | 'FALHA' | 'BLOQUEADO';

export interface RegistroAuditoria {
  acao: string;
  resultado: ResultadoAuditoria;
  companyId?: string | null;
  clientId?: string | null;
  driverId?: string | null;
  userId?: string | null;
  detalhes?: string | null;
}

/**
 * Grava a trilha de auditoria do App Motorista (tabela app_auditoria).
 * Nunca interrompe o fluxo: falha de gravação só gera log.
 * Não registrar senha, token ou CPF completo em `detalhes`.
 */
export async function registrarAuditoria(req: Request | null, r: RegistroAuditoria): Promise<void> {
  try {
    await basePrisma.appAuditoria.create({
      data: {
        acao: r.acao,
        resultado: r.resultado,
        companyId: r.companyId || null,
        clientId: r.clientId || null,
        driverId: r.driverId || null,
        userId: r.userId || null,
        detalhes: r.detalhes ? r.detalhes.slice(0, 2000) : null,
        ip: req ? (req.ip || req.socket?.remoteAddress || null) : null,
        userAgent: req ? String(req.headers['user-agent'] || '').slice(0, 300) || null : null,
      },
    });
  } catch (error: any) {
    console.error('[AppMotorista] Falha ao gravar auditoria:', error?.message || error);
  }
}
