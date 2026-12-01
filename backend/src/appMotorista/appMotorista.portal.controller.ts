import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { basePrisma } from '../lib/prisma';
import { getPortalScope, handlePortalError } from '../portalGestor/portalGestor.scope';
import { cpfValido } from './cpf';
import { registrarAuditoria } from './appMotorista.auditoria';
import { gerarSenhaProvisoria, revogarSessoes } from './appMotorista.session';
import { appMotoristaRateLimiter } from './appMotorista.rateLimit';
import { clearLoginBlock } from '../lib/security/loginRateLimiter';

/**
 * Portal do Gestor de Frota: gestão do acesso do motorista ao App Motorista.
 *   GET  /portal-gestor/motoristas/:id/acesso-app
 *   POST /portal-gestor/motoristas/:id/acesso-app          gera senha provisória (mostrada uma única vez)
 *   PUT  /portal-gestor/motoristas/:id/acesso-app/status   { ativo }  bloqueia/libera e encerra sessões
 */
async function motoristaDoEscopo(req: Request) {
  const scope = getPortalScope(req);
  const motorista = await basePrisma.fleetDriver.findFirst({
    where: { id: req.params.id as string, clientId: scope.clientId, companyId: scope.companyId },
    include: { credencial: { select: { ativo: true, mustChangePassword: true, ultimoAcessoEm: true, senhaAlteradaEm: true, createdAt: true } } },
  });
  return { scope, motorista };
}

async function visaoAcesso(driverId: string, credencial: { ativo: boolean; mustChangePassword: boolean; ultimoAcessoEm: Date | null; senhaAlteradaEm: Date | null; createdAt: Date } | null) {
  if (!credencial) return { possuiAcesso: false };
  const sessoesAtivas = await basePrisma.fleetDriverSession.count({ where: { driverId, revogadaEm: null, expiraEm: { gt: new Date() } } });
  return {
    possuiAcesso: true,
    ativo: credencial.ativo,
    aguardandoPrimeiroAcesso: credencial.mustChangePassword,
    ultimoAcessoEm: credencial.ultimoAcessoEm,
    senhaAlteradaEm: credencial.senhaAlteradaEm,
    liberadoEm: credencial.createdAt,
    sessoesAtivas,
  };
}

export const AppMotoristaPortalController = {
  async getAcesso(req: Request, res: Response) {
    try {
      const { motorista } = await motoristaDoEscopo(req);
      if (!motorista) return res.status(404).json({ error: 'Motorista não encontrado' });
      return res.json(await visaoAcesso(motorista.id, motorista.credencial));
    } catch (error) {
      return handlePortalError(res, error, 'appMotorista.getAcesso');
    }
  },

  async gerarAcesso(req: Request, res: Response) {
    try {
      const { scope, motorista } = await motoristaDoEscopo(req);
      if (!motorista) return res.status(404).json({ error: 'Motorista não encontrado' });
      if (motorista.status !== 'ATIVO') return res.status(400).json({ error: 'Ative o cadastro do motorista antes de liberar o acesso ao aplicativo.' });
      if (!cpfValido(motorista.cpf)) return res.status(400).json({ error: 'O CPF cadastrado para este motorista é inválido. Corrija o cadastro antes de liberar o acesso.' });

      const senhaProvisoria = gerarSenhaProvisoria();
      const senhaHash = await bcrypt.hash(senhaProvisoria, 10);
      const existente = !!motorista.credencial;
      const credencial = await basePrisma.fleetDriverCredential.upsert({
        where: { driverId: motorista.id },
        create: { driverId: motorista.id, senhaHash, mustChangePassword: true, ativo: true },
        update: { senhaHash, mustChangePassword: true, ativo: true, tokenVersion: { increment: 1 } },
      });
      await revogarSessoes(motorista.id);
      clearLoginBlock(motorista.cpf.replace(/\D/g, ''), appMotoristaRateLimiter);
      await registrarAuditoria(req, {
        driverId: motorista.id, companyId: scope.companyId, clientId: scope.clientId, userId: scope.userId,
        acao: existente ? 'APP_ACESSO_REDEFINIDO' : 'APP_ACESSO_CRIADO', resultado: 'SUCESSO',
      });
      return res.status(existente ? 200 : 201).json({ ...(await visaoAcesso(motorista.id, credencial)), senhaProvisoria });
    } catch (error) {
      return handlePortalError(res, error, 'appMotorista.gerarAcesso');
    }
  },

  async setStatus(req: Request, res: Response) {
    try {
      const { ativo } = z.object({ ativo: z.boolean() }).parse(req.body);
      const { scope, motorista } = await motoristaDoEscopo(req);
      if (!motorista) return res.status(404).json({ error: 'Motorista não encontrado' });
      if (!motorista.credencial) return res.status(404).json({ error: 'Este motorista ainda não possui acesso ao aplicativo.' });
      const credencial = await basePrisma.fleetDriverCredential.update({
        where: { driverId: motorista.id },
        data: { ativo, ...(ativo ? {} : { tokenVersion: { increment: 1 } }) },
      });
      if (!ativo) await revogarSessoes(motorista.id);
      await registrarAuditoria(req, {
        driverId: motorista.id, companyId: scope.companyId, clientId: scope.clientId, userId: scope.userId,
        acao: ativo ? 'APP_ACESSO_LIBERADO' : 'APP_ACESSO_BLOQUEADO', resultado: 'SUCESSO',
      });
      return res.json(await visaoAcesso(motorista.id, credencial));
    } catch (error) {
      return handlePortalError(res, error, 'appMotorista.setStatus');
    }
  },
};
