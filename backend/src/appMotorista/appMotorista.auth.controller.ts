import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { basePrisma } from '../lib/prisma';
import { getJwtSecret } from '../lib/security/jwtSecret';
import { cpfValido, mascararCpf, somenteDigitos } from './cpf';
import { registrarAuditoria } from './appMotorista.auditoria';
import {
  abrirSessao, assinarTokenTrocaSenha, hashToken, revogarSessoes, rotacionarSessao, TOKEN_TROCA_SENHA,
} from './appMotorista.session';
import { AppError, bloqueioDoMotorista, getDriverScope, handleAppError } from './appMotorista.scope';
import {
  adminPorCpf, alterarSenhaAdmin, definirSenhaAdmin, loginAdmin, logoutAdmin, meAdmin, OPCAO_ADMIN, recuperarSenhaAdmin, refreshAdmin,
} from './appMotorista.admin';
import { TOKEN_TROCA_SENHA_ADMIN } from './appMotorista.session';

// Mesmo custo de comparação quando o CPF não tem acesso (evita descobrir CPFs cadastrados)
const DUMMY_HASH = bcrypt.hashSync('dummy-password-not-used', 10);
const BCRYPT_ROUNDS = 10;

const dispositivoSchema = z.string().trim().max(120).nullish();

const loginSchema = z.object({
  cpf: z.string().max(20),
  senha: z.string().min(1).max(200),
  clientId: z.string().max(64).optional(),
  dispositivo: dispositivoSchema,
});

const motoristaInclude = {
  client: { select: { id: true, nome: true, empresa: true, status: true, companyId: true } },
  company: { select: { id: true, nomeFantasia: true, razaoSocial: true, telefone: true, whatsapp: true } },
  credencial: true,
} as const;

type MotoristaCompleto = NonNullable<Awaited<ReturnType<typeof carregarMotorista>>>;

function carregarMotorista(id: string) {
  return basePrisma.fleetDriver.findUnique({ where: { id }, include: motoristaInclude });
}

/** Motoristas com acesso ao app cujo CPF (só dígitos) é o informado. */
async function motoristasPorCpf(cpf: string) {
  const rows = await basePrisma.$queryRaw<{ id: string }[]>`
    SELECT d."id" FROM "fleet_drivers" d
    JOIN "fleet_driver_credentials" c ON c."driver_id" = d."id"
    WHERE regexp_replace(COALESCE(d."cpf", ''), '\\D', '', 'g') = ${cpf}
  `;
  if (rows.length === 0) return [];
  return basePrisma.fleetDriver.findMany({ where: { id: { in: rows.map(r => r.id) } }, include: motoristaInclude });
}

const nomeEmpresa = (c: { empresa: string | null; nome: string } | null) => (c ? c.empresa || c.nome : null);

/** Dados do motorista devolvidos ao app (sem dados internos da oficina). */
export function perfilMotorista(d: MotoristaCompleto) {
  return {
    id: d.id,
    tipo: 'MOTORISTA' as const,
    nome: d.nome,
    cpf: mascararCpf(d.cpf),
    cnh: d.cnh,
    categoriaCnh: d.categoriaCnh,
    validadeCnh: d.validadeCnh,
    telefone: d.telefone,
    email: d.email,
    empresa: d.client ? { id: d.client.id, nome: nomeEmpresa(d.client) } : null,
    oficina: d.company ? {
      id: d.company.id,
      nome: d.company.nomeFantasia || d.company.razaoSocial,
      telefone: d.company.telefone,
      whatsapp: d.company.whatsapp,
    } : null,
  };
}

/** Regras da senha individual do motorista. */
export function validarNovaSenha(senha: string, cpf: string): string | null {
  if (senha.length < 8) return 'A senha deve ter pelo menos 8 caracteres.';
  if (senha.length > 72) return 'A senha deve ter no máximo 72 caracteres.';
  if (!/[A-Za-z]/.test(senha) || !/\d/.test(senha)) return 'A senha deve ter letras e números.';
  const digitosCpf = somenteDigitos(cpf);
  if (digitosCpf.length === 11 && somenteDigitos(senha).includes(digitosCpf)) return 'A senha não pode conter o CPF.';
  return null;
}

const ipDe = (req: Request) => req.ip || req.socket?.remoteAddress || null;

function auditoriaBase(d: { id: string; companyId: string; clientId: string }) {
  return { driverId: d.id, companyId: d.companyId, clientId: d.clientId };
}

export const AppMotoristaAuthController = {
  /** POST /app-motorista/auth/login  { cpf, senha, clientId?, dispositivo? } */
  async login(req: Request, res: Response) {
    try {
      const body = loginSchema.parse(req.body);
      const cpf = somenteDigitos(body.cpf);
      if (!cpfValido(cpf)) return res.status(400).json({ error: 'CPF inválido.', code: 'INVALID_CPF' });

      const [candidatos, admin] = await Promise.all([motoristasPorCpf(cpf), adminPorCpf(cpf)]);
      const corretos: MotoristaCompleto[] = [];
      for (const d of candidatos) {
        if (d.credencial && await bcrypt.compare(body.senha, d.credencial.senhaHash)) corretos.push(d);
      }
      // Administrador da oficina (mesmo login por CPF)
      const adminOk = !!admin && await bcrypt.compare(body.senha, admin.senhaHash);
      if (candidatos.length === 0 && !admin) await bcrypt.compare(body.senha, DUMMY_HASH);

      if (adminOk && (corretos.length === 0 || body.clientId === OPCAO_ADMIN)) {
        return loginAdmin(req, res, admin!, body.dispositivo);
      }

      if (corretos.length === 0) {
        await registrarAuditoria(req, { acao: 'APP_LOGIN', resultado: 'FALHA', detalhes: `CPF ${mascararCpf(cpf)}` });
        return res.status(400).json({ error: 'CPF ou senha inválidos.', code: 'INVALID_CREDENTIALS' });
      }

      let motorista = corretos[0];
      if (corretos.length > 1 || adminOk) {
        const escolhido = body.clientId ? corretos.find(d => d.clientId === body.clientId) : undefined;
        if (!escolhido) {
          return res.status(409).json({
            error: 'SELECT_EMPRESA',
            code: 'SELECT_EMPRESA',
            message: 'Seu CPF está cadastrado em mais de uma empresa. Escolha a empresa.',
            empresas: [
              ...(adminOk ? [{
                clientId: OPCAO_ADMIN,
                perfil: 'ADMIN',
                nome: 'Administrador da oficina',
                oficina: admin!.user.company ? admin!.user.company.nomeFantasia || admin!.user.company.razaoSocial : null,
              }] : []),
              ...corretos.map(d => ({
                clientId: d.clientId,
                perfil: 'MOTORISTA',
                nome: nomeEmpresa(d.client),
                oficina: d.company ? d.company.nomeFantasia || d.company.razaoSocial : null,
              })),
            ],
          });
        }
        motorista = escolhido;
      }

      const bloqueio = bloqueioDoMotorista(motorista);
      if (bloqueio) {
        await registrarAuditoria(req, { ...auditoriaBase(motorista), acao: 'APP_LOGIN', resultado: 'BLOQUEADO', detalhes: bloqueio.code });
        return res.status(bloqueio.status).json({ error: bloqueio.error, code: bloqueio.code });
      }

      const credencial = motorista.credencial!;
      if (credencial.mustChangePassword) {
        await registrarAuditoria(req, { ...auditoriaBase(motorista), acao: 'APP_LOGIN', resultado: 'SUCESSO', detalhes: 'Senha provisória: troca obrigatória' });
        return res.status(403).json({
          error: 'REQUIRE_PASSWORD_CHANGE',
          code: 'REQUIRE_PASSWORD_CHANGE',
          message: 'Defina uma nova senha para continuar.',
          tempToken: assinarTokenTrocaSenha(motorista.id, credencial.tokenVersion),
        });
      }

      const tokens = await abrirSessao(motorista.id, credencial.tokenVersion, { dispositivo: body.dispositivo, ip: ipDe(req) });
      await basePrisma.fleetDriverCredential.update({ where: { driverId: motorista.id }, data: { ultimoAcessoEm: new Date() } });
      await registrarAuditoria(req, { ...auditoriaBase(motorista), acao: 'APP_LOGIN', resultado: 'SUCESSO', detalhes: body.dispositivo || null });
      return res.json({ ...tokens, motorista: perfilMotorista(motorista) });
    } catch (error) {
      return handleAppError(res, error, 'login');
    }
  },

  /** POST /app-motorista/auth/definir-senha  { tempToken, novaSenha, dispositivo? } — primeiro acesso / senha redefinida */
  async definirSenha(req: Request, res: Response) {
    try {
      const body = z.object({ tempToken: z.string().min(1), novaSenha: z.string().min(1).max(200), dispositivo: dispositivoSchema }).parse(req.body);
      let decoded: any;
      try {
        decoded = jwt.verify(body.tempToken, getJwtSecret());
      } catch {
        return res.status(401).json({ error: 'Prazo para definir a senha expirou. Entre novamente.', code: 'TEMP_TOKEN_INVALID' });
      }
      if (decoded?.typ === TOKEN_TROCA_SENHA_ADMIN && decoded.id) {
        return definirSenhaAdmin(req, res, decoded, body.novaSenha, body.dispositivo, validarNovaSenha);
      }
      if (decoded?.typ !== TOKEN_TROCA_SENHA || !decoded.id) {
        return res.status(401).json({ error: 'Token inválido.', code: 'TEMP_TOKEN_INVALID' });
      }

      const motorista = await carregarMotorista(decoded.id);
      if (!motorista?.credencial || motorista.credencial.tokenVersion !== (Number(decoded.tv) || 0) || !motorista.credencial.mustChangePassword) {
        return res.status(401).json({ error: 'Token inválido.', code: 'TEMP_TOKEN_INVALID' });
      }
      const bloqueio = bloqueioDoMotorista(motorista);
      if (bloqueio) return res.status(bloqueio.status).json({ error: bloqueio.error, code: bloqueio.code });

      const erro = validarNovaSenha(body.novaSenha, motorista.cpf);
      if (erro) return res.status(422).json({ error: erro, code: 'WEAK_PASSWORD' });
      if (await bcrypt.compare(body.novaSenha, motorista.credencial.senhaHash)) {
        return res.status(422).json({ error: 'A nova senha deve ser diferente da senha provisória.', code: 'WEAK_PASSWORD' });
      }

      const atualizada = await basePrisma.fleetDriverCredential.update({
        where: { driverId: motorista.id },
        data: {
          senhaHash: await bcrypt.hash(body.novaSenha, BCRYPT_ROUNDS),
          mustChangePassword: false,
          senhaAlteradaEm: new Date(),
          ultimoAcessoEm: new Date(),
          tokenVersion: { increment: 1 },
        },
      });
      await revogarSessoes(motorista.id);
      const tokens = await abrirSessao(motorista.id, atualizada.tokenVersion, { dispositivo: body.dispositivo, ip: ipDe(req) });
      await registrarAuditoria(req, { ...auditoriaBase(motorista), acao: 'APP_SENHA_DEFINIDA', resultado: 'SUCESSO' });
      return res.json({ ...tokens, motorista: perfilMotorista(motorista) });
    } catch (error) {
      return handleAppError(res, error, 'definirSenha');
    }
  },

  /** POST /app-motorista/auth/refresh  { refreshToken } */
  async refresh(req: Request, res: Response) {
    try {
      const { refreshToken } = z.object({ refreshToken: z.string().min(20).max(200) }).parse(req.body);
      const sessao = await basePrisma.fleetDriverSession.findUnique({ where: { refreshHash: hashToken(refreshToken) } });
      if (!sessao) return refreshAdmin(req, res, hashToken(refreshToken));
      if (sessao.revogadaEm || sessao.expiraEm <= new Date()) {
        return res.status(401).json({ error: 'Sessão encerrada. Entre novamente.', code: 'REFRESH_INVALID' });
      }
      const motorista = await carregarMotorista(sessao.driverId);
      if (!motorista?.credencial) return res.status(401).json({ error: 'Sessão encerrada. Entre novamente.', code: 'REFRESH_INVALID' });
      const bloqueio = bloqueioDoMotorista(motorista);
      if (bloqueio) {
        await revogarSessoes(motorista.id);
        return res.status(bloqueio.status).json({ error: bloqueio.error, code: bloqueio.code });
      }
      const tokens = await rotacionarSessao(sessao.id, motorista.id, motorista.credencial.tokenVersion, ipDe(req));
      return res.json({ ...tokens, motorista: perfilMotorista(motorista) });
    } catch (error) {
      return handleAppError(res, error, 'refresh');
    }
  },

  /**
   * POST /app-motorista/auth/recuperar-senha  { cpf }
   * Resposta sempre igual. Se o CPF tiver acesso, avisa o(s) gestor(es) da frota,
   * que geram uma nova senha provisória no Portal do Gestor.
   */
  async recuperarSenha(req: Request, res: Response) {
    const generica = {
      success: true,
      message: 'Se o CPF tiver acesso ao aplicativo, o gestor da sua frota foi avisado para gerar uma nova senha provisória.',
    };
    try {
      const cpf = somenteDigitos(String(req.body?.cpf || ''));
      if (!cpfValido(cpf)) return res.status(400).json({ error: 'CPF inválido.', code: 'INVALID_CPF' });

      const admin = await adminPorCpf(cpf);
      if (admin) await recuperarSenhaAdmin(req, admin);

      const motoristas = (await motoristasPorCpf(cpf)).filter(d => !bloqueioDoMotorista(d));
      const limite = new Date(Date.now() - 15 * 60 * 1000);
      for (const d of motoristas) {
        const recente = await basePrisma.portalNotificacao.findFirst({
          where: { referenciaId: d.id, tipoEvento: 'APP_SENHA_SOLICITADA', createdAt: { gt: limite } },
          select: { id: true },
        });
        if (recente) continue;
        const gestores = await basePrisma.user.findMany({ where: { companyId: d.companyId, clientId: d.clientId, status: 'ATIVO' }, select: { id: true } });
        if (gestores.length > 0) {
          await basePrisma.portalNotificacao.createMany({
            data: gestores.map(g => ({
              usuarioId: g.id,
              companyId: d.companyId,
              referenciaId: d.id,
              modulo: 'APP_MOTORISTA',
              tipoEvento: 'APP_SENHA_SOLICITADA',
              titulo: 'Motorista pediu nova senha do aplicativo',
              mensagem: `${d.nome} pediu uma nova senha do App Motorista. Em Motoristas, use "Acesso ao app" para gerar uma senha provisória.`,
              urlDestino: '/portal/motoristas',
              cor: 'amber',
            })),
          });
        }
        await registrarAuditoria(req, { ...auditoriaBase(d), acao: 'APP_SENHA_SOLICITADA', resultado: 'SUCESSO', detalhes: `${gestores.length} gestor(es) avisado(s)` });
      }
      return res.json(generica);
    } catch (error) {
      console.error('[AppMotorista] recuperarSenha:', (error as any)?.message || error);
      return res.json(generica);
    }
  },

  /** POST /app-motorista/auth/logout — encerra a sessão deste aparelho */
  async logout(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      if (scope.tipo === 'ADMIN') return logoutAdmin(req, res, scope);
      await basePrisma.fleetDriverSession.updateMany({ where: { id: scope.sessionId, revogadaEm: null }, data: { revogadaEm: new Date() } });
      await registrarAuditoria(req, { driverId: scope.driverId, companyId: scope.companyId, clientId: scope.clientId, acao: 'APP_LOGOUT', resultado: 'SUCESSO' });
      return res.status(204).send();
    } catch (error) {
      return handleAppError(res, error, 'logout');
    }
  },

  /** GET /app-motorista/me */
  async me(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      if (scope.tipo === 'ADMIN') return meAdmin(res, scope);
      const motorista = await carregarMotorista(scope.driverId);
      if (!motorista) throw new AppError(404, 'Motorista não encontrado.');
      return res.json(perfilMotorista(motorista));
    } catch (error) {
      return handleAppError(res, error, 'me');
    }
  },

  /** POST /app-motorista/conta/senha  { senhaAtual, novaSenha } — encerra as outras sessões */
  async alterarSenha(req: Request, res: Response) {
    try {
      const scope = getDriverScope(req);
      const body = z.object({ senhaAtual: z.string().min(1).max(200), novaSenha: z.string().min(1).max(200) }).parse(req.body);
      if (scope.tipo === 'ADMIN') return alterarSenhaAdmin(req, res, scope, body.senhaAtual, body.novaSenha, validarNovaSenha);
      const motorista = await carregarMotorista(scope.driverId);
      if (!motorista?.credencial) throw new AppError(404, 'Motorista não encontrado.');
      if (!(await bcrypt.compare(body.senhaAtual, motorista.credencial.senhaHash))) {
        await registrarAuditoria(req, { ...auditoriaBase(motorista), acao: 'APP_SENHA_ALTERADA', resultado: 'FALHA', detalhes: 'Senha atual incorreta' });
        return res.status(400).json({ error: 'Senha atual incorreta.', code: 'INVALID_CREDENTIALS' });
      }
      const erro = validarNovaSenha(body.novaSenha, motorista.cpf);
      if (erro) return res.status(422).json({ error: erro, code: 'WEAK_PASSWORD' });
      if (body.novaSenha === body.senhaAtual) return res.status(422).json({ error: 'A nova senha deve ser diferente da atual.', code: 'WEAK_PASSWORD' });

      const atualizada = await basePrisma.fleetDriverCredential.update({
        where: { driverId: motorista.id },
        data: { senhaHash: await bcrypt.hash(body.novaSenha, BCRYPT_ROUNDS), senhaAlteradaEm: new Date(), tokenVersion: { increment: 1 } },
      });
      await revogarSessoes(motorista.id);
      const dispositivo = (await basePrisma.fleetDriverSession.findUnique({ where: { id: scope.sessionId }, select: { dispositivo: true } }))?.dispositivo;
      const tokens = await abrirSessao(motorista.id, atualizada.tokenVersion, { dispositivo, ip: ipDe(req) });
      await registrarAuditoria(req, { ...auditoriaBase(motorista), acao: 'APP_SENHA_ALTERADA', resultado: 'SUCESSO' });
      return res.json(tokens);
    } catch (error) {
      return handleAppError(res, error, 'alterarSenha');
    }
  },
};
