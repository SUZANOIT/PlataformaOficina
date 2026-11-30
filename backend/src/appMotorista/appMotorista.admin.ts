import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { basePrisma } from '../lib/prisma';
import { clearLoginBlock } from '../lib/security/loginRateLimiter';
import { cpfValido, mascararCpf, somenteDigitos } from './cpf';
import { registrarAuditoria } from './appMotorista.auditoria';
import { appMotoristaRateLimiter } from './appMotorista.rateLimit';
import {
  abrirSessaoAdmin, assinarTokenTrocaSenhaAdmin, gerarSenhaProvisoria, revogarSessoesAdmin, rotacionarSessaoAdmin,
} from './appMotorista.session';
import { AppError, bloqueioDoAdmin, clienteValidoParaAdmin, DriverScope, getDriverScope, handleAppError } from './appMotorista.scope';
import { STATUS_VEICULO_FORA_DE_USO } from './appMotorista.veiculos';

/**
 * Administrador da oficina no App Motorista.
 *
 * Um usuário da oficina com nível Administrador recebe um CPF e uma senha do app
 * (liberados por outro administrador em Usuários). No app ele escolhe um cliente
 * da oficina e vê todos os caminhões em uso desse cliente, sem precisar de vínculo.
 */

const BCRYPT_ROUNDS = 10;
/** Valor de `clientId` no login que escolhe o acesso de administrador (CPF com os dois perfis). */
export const OPCAO_ADMIN = 'ADMIN';

const ipDe = (req: Request) => req.ip || req.socket?.remoteAddress || null;
const nomeCliente = (c: { empresa: string | null; nome: string }) => c.empresa || c.nome;

const adminInclude = {
  user: {
    select: {
      id: true, name: true, email: true, status: true, roleAdmin: true, companyId: true, clientId: true,
      company: { select: { id: true, nomeFantasia: true, razaoSocial: true, telefone: true, whatsapp: true } },
    },
  },
} as const;

export type AdminCompleto = NonNullable<Awaited<ReturnType<typeof adminPorCpf>>>;

/** Credencial de administrador cujo CPF é o informado (só dígitos). */
export function adminPorCpf(cpf: string) {
  return basePrisma.appAdminCredential.findUnique({ where: { cpf }, include: adminInclude });
}

function adminPorUsuario(userId: string) {
  return basePrisma.appAdminCredential.findUnique({ where: { userId }, include: adminInclude });
}

/** Mesmo formato do bloqueio do motorista, a partir da credencial carregada. */
export const bloqueioDaCredencial = (a: AdminCompleto) => bloqueioDoAdmin({ ...a.user, appAdminCredencial: { ativo: a.ativo } });

async function clienteDaSessao(sessionId: string, companyId: string) {
  const s = await basePrisma.appAdminSession.findUnique({
    where: { id: sessionId },
    select: { client: { select: { id: true, nome: true, empresa: true, status: true, companyId: true } } },
  });
  return s?.client && clienteValidoParaAdmin(s.client, companyId) ? s.client : null;
}

/** Perfil devolvido ao app: mesmo formato do motorista, com `tipo: 'ADMIN'` e o cliente escolhido em `empresa`. */
export function perfilAdmin(a: AdminCompleto, cliente: { id: string; nome: string; empresa: string | null } | null) {
  const c = a.user.company;
  return {
    id: a.userId,
    tipo: 'ADMIN' as const,
    nome: a.user.name,
    cpf: mascararCpf(a.cpf),
    cnh: null,
    categoriaCnh: null,
    validadeCnh: null,
    telefone: null,
    email: a.user.email,
    empresa: cliente ? { id: cliente.id, nome: nomeCliente(cliente) } : null,
    oficina: c ? { id: c.id, nome: c.nomeFantasia || c.razaoSocial, telefone: c.telefone, whatsapp: c.whatsapp } : null,
  };
}

const auditoriaAdmin = (a: AdminCompleto, clientId: string | null = null) => ({ userId: a.userId, companyId: a.user.companyId, clientId });

// ---------------------------------------------------------------------------
// Autenticação (chamadas pelo controller de autenticação do app)
// ---------------------------------------------------------------------------

export async function loginAdmin(req: Request, res: Response, admin: AdminCompleto, dispositivo?: string | null) {
  const bloqueio = bloqueioDaCredencial(admin);
  if (bloqueio) {
    await registrarAuditoria(req, { ...auditoriaAdmin(admin), acao: 'APP_LOGIN_ADMIN', resultado: 'BLOQUEADO', detalhes: bloqueio.code });
    return res.status(bloqueio.status).json({ error: bloqueio.error, code: bloqueio.code });
  }
  if (admin.mustChangePassword) {
    await registrarAuditoria(req, { ...auditoriaAdmin(admin), acao: 'APP_LOGIN_ADMIN', resultado: 'SUCESSO', detalhes: 'Senha provisória: troca obrigatória' });
    return res.status(403).json({
      error: 'REQUIRE_PASSWORD_CHANGE',
      code: 'REQUIRE_PASSWORD_CHANGE',
      message: 'Defina uma nova senha para continuar.',
      tempToken: assinarTokenTrocaSenhaAdmin(admin.userId, admin.tokenVersion),
    });
  }
  const tokens = await abrirSessaoAdmin(admin.userId, admin.tokenVersion, { dispositivo, ip: ipDe(req) });
  await basePrisma.appAdminCredential.update({ where: { userId: admin.userId }, data: { ultimoAcessoEm: new Date() } });
  await registrarAuditoria(req, { ...auditoriaAdmin(admin), acao: 'APP_LOGIN_ADMIN', resultado: 'SUCESSO', detalhes: dispositivo || null });
  return res.json({ ...tokens, motorista: perfilAdmin(admin, null) });
}

export async function definirSenhaAdmin(
  req: Request, res: Response, decoded: any, novaSenha: string, dispositivo: string | null | undefined,
  validarNovaSenha: (senha: string, cpf: string) => string | null,
) {
  const admin = await adminPorUsuario(decoded.id);
  if (!admin || admin.tokenVersion !== (Number(decoded.tv) || 0) || !admin.mustChangePassword) {
    return res.status(401).json({ error: 'Token inválido.', code: 'TEMP_TOKEN_INVALID' });
  }
  const bloqueio = bloqueioDaCredencial(admin);
  if (bloqueio) return res.status(bloqueio.status).json({ error: bloqueio.error, code: bloqueio.code });

  const erro = validarNovaSenha(novaSenha, admin.cpf);
  if (erro) return res.status(422).json({ error: erro, code: 'WEAK_PASSWORD' });
  if (await bcrypt.compare(novaSenha, admin.senhaHash)) {
    return res.status(422).json({ error: 'A nova senha deve ser diferente da senha provisória.', code: 'WEAK_PASSWORD' });
  }
  const atualizada = await basePrisma.appAdminCredential.update({
    where: { userId: admin.userId },
    data: {
      senhaHash: await bcrypt.hash(novaSenha, BCRYPT_ROUNDS), mustChangePassword: false,
      senhaAlteradaEm: new Date(), ultimoAcessoEm: new Date(), tokenVersion: { increment: 1 },
    },
  });
  await revogarSessoesAdmin(admin.userId);
  const tokens = await abrirSessaoAdmin(admin.userId, atualizada.tokenVersion, { dispositivo, ip: ipDe(req) });
  await registrarAuditoria(req, { ...auditoriaAdmin(admin), acao: 'APP_SENHA_DEFINIDA', resultado: 'SUCESSO' });
  return res.json({ ...tokens, motorista: perfilAdmin(admin, null) });
}

/** Renovação de sessão de administrador (refresh token não encontrado entre as sessões de motorista). */
export async function refreshAdmin(req: Request, res: Response, refreshHash: string) {
  const sessao = await basePrisma.appAdminSession.findUnique({ where: { refreshHash } });
  if (!sessao || sessao.revogadaEm || sessao.expiraEm <= new Date()) {
    return res.status(401).json({ error: 'Sessão encerrada. Entre novamente.', code: 'REFRESH_INVALID' });
  }
  const admin = await adminPorUsuario(sessao.userId);
  if (!admin) return res.status(401).json({ error: 'Sessão encerrada. Entre novamente.', code: 'REFRESH_INVALID' });
  const bloqueio = bloqueioDaCredencial(admin);
  if (bloqueio) {
    await revogarSessoesAdmin(admin.userId);
    return res.status(bloqueio.status).json({ error: bloqueio.error, code: bloqueio.code });
  }
  const tokens = await rotacionarSessaoAdmin(sessao.id, admin.userId, admin.tokenVersion, ipDe(req));
  return res.json({ ...tokens, motorista: perfilAdmin(admin, await clienteDaSessao(sessao.id, admin.user.companyId!)) });
}

type EscopoAdmin = Extract<DriverScope, { tipo: 'ADMIN' }>;

export async function logoutAdmin(req: Request, res: Response, scope: EscopoAdmin) {
  await basePrisma.appAdminSession.updateMany({ where: { id: scope.sessionId, revogadaEm: null }, data: { revogadaEm: new Date() } });
  await registrarAuditoria(req, { userId: scope.userId, companyId: scope.companyId, clientId: scope.clientId, acao: 'APP_LOGOUT', resultado: 'SUCESSO' });
  return res.status(204).send();
}

export async function meAdmin(res: Response, scope: EscopoAdmin) {
  const admin = await adminPorUsuario(scope.userId);
  if (!admin) throw new AppError(404, 'Usuário não encontrado.');
  return res.json(perfilAdmin(admin, await clienteDaSessao(scope.sessionId, scope.companyId)));
}

export async function alterarSenhaAdmin(
  req: Request, res: Response, scope: EscopoAdmin, senhaAtual: string, novaSenha: string,
  validarNovaSenha: (senha: string, cpf: string) => string | null,
) {
  const admin = await adminPorUsuario(scope.userId);
  if (!admin) throw new AppError(404, 'Usuário não encontrado.');
  if (!(await bcrypt.compare(senhaAtual, admin.senhaHash))) {
    await registrarAuditoria(req, { ...auditoriaAdmin(admin), acao: 'APP_SENHA_ALTERADA', resultado: 'FALHA', detalhes: 'Senha atual incorreta' });
    return res.status(400).json({ error: 'Senha atual incorreta.', code: 'INVALID_CREDENTIALS' });
  }
  const erro = validarNovaSenha(novaSenha, admin.cpf);
  if (erro) return res.status(422).json({ error: erro, code: 'WEAK_PASSWORD' });
  if (novaSenha === senhaAtual) return res.status(422).json({ error: 'A nova senha deve ser diferente da atual.', code: 'WEAK_PASSWORD' });

  const atualizada = await basePrisma.appAdminCredential.update({
    where: { userId: admin.userId },
    data: { senhaHash: await bcrypt.hash(novaSenha, BCRYPT_ROUNDS), senhaAlteradaEm: new Date(), tokenVersion: { increment: 1 } },
  });
  const atual = await basePrisma.appAdminSession.findUnique({ where: { id: scope.sessionId }, select: { dispositivo: true, clientId: true } });
  await revogarSessoesAdmin(admin.userId);
  const tokens = await abrirSessaoAdmin(admin.userId, atualizada.tokenVersion, { dispositivo: atual?.dispositivo, clientId: scope.clientId, ip: ipDe(req) });
  await registrarAuditoria(req, { ...auditoriaAdmin(admin), acao: 'APP_SENHA_ALTERADA', resultado: 'SUCESSO' });
  return res.json(tokens);
}

/** "Esqueci minha senha" do administrador: avisa os outros administradores da oficina. */
export async function recuperarSenhaAdmin(req: Request, admin: AdminCompleto) {
  if (bloqueioDaCredencial(admin)) return;
  const limite = new Date(Date.now() - 15 * 60 * 1000);
  const recente = await basePrisma.portalNotificacao.findFirst({
    where: { referenciaId: admin.userId, tipoEvento: 'APP_SENHA_SOLICITADA', createdAt: { gt: limite } },
    select: { id: true },
  });
  if (recente) return;
  const outros = await basePrisma.user.findMany({
    where: { companyId: admin.user.companyId, clientId: null, status: 'ATIVO', roleAdmin: true, id: { not: admin.userId } },
    select: { id: true },
  });
  if (outros.length > 0) {
    await basePrisma.portalNotificacao.createMany({
      data: outros.map(u => ({
        usuarioId: u.id,
        companyId: admin.user.companyId!,
        referenciaId: admin.userId,
        modulo: 'APP_MOTORISTA',
        tipoEvento: 'APP_SENHA_SOLICITADA',
        titulo: 'Administrador pediu nova senha do aplicativo',
        mensagem: `${admin.user.name} pediu uma nova senha do App Motorista. Em Usuários, use "Acesso ao app" para gerar uma senha provisória.`,
        urlDestino: '/users',
        cor: 'amber',
      })),
    });
  }
  await registrarAuditoria(req, { ...auditoriaAdmin(admin), acao: 'APP_SENHA_SOLICITADA', resultado: 'SUCESSO', detalhes: `${outros.length} administrador(es) avisado(s)` });
}

// ---------------------------------------------------------------------------
// Rotas do app exclusivas do administrador: escolha do cliente
// ---------------------------------------------------------------------------

function escopoAdmin(req: Request): EscopoAdmin {
  const scope = getDriverScope(req);
  if (scope.tipo !== 'ADMIN') throw new AppError(403, 'Disponível apenas para o administrador da oficina.', 'ADMIN_ONLY');
  return scope;
}

export const AppMotoristaAdminController = {
  /** GET /app-motorista/admin/clientes?busca= — clientes ativos da oficina com a quantidade de caminhões em uso */
  async clientes(req: Request, res: Response) {
    try {
      const scope = escopoAdmin(req);
      const busca = String(req.query.busca || '').trim().slice(0, 80);
      const clientes = await basePrisma.client.findMany({
        where: {
          companyId: scope.companyId,
          status: { not: 'INATIVO' },
          ...(busca ? {
            OR: [
              { nome: { contains: busca, mode: 'insensitive' } },
              { empresa: { contains: busca, mode: 'insensitive' } },
              { cnpj: { contains: busca } },
            ],
          } : {}),
        },
        select: {
          id: true, nome: true, empresa: true, cnpj: true, cidade: true,
          _count: { select: { veiculos: { where: { status: { notIn: STATUS_VEICULO_FORA_DE_USO } } } } },
        },
        orderBy: [{ empresa: 'asc' }, { nome: 'asc' }],
        take: 200,
      });
      const lista = clientes
        .map(c => ({ id: c.id, nome: nomeCliente(c), cnpj: c.cnpj, cidade: c.cidade, caminhoes: c._count.veiculos }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
      return res.json({ clientes: lista, clienteSelecionadoId: scope.clientId });
    } catch (error) {
      return handleAppError(res, error, 'admin.clientes');
    }
  },

  /** PUT /app-motorista/admin/cliente  { clientId } — escolhe o cliente da sessão; devolve o perfil atualizado */
  async selecionarCliente(req: Request, res: Response) {
    try {
      const scope = escopoAdmin(req);
      const { clientId } = z.object({ clientId: z.string().min(1).max(64) }).parse(req.body);
      const cliente = await basePrisma.client.findFirst({
        where: { id: clientId, companyId: scope.companyId, status: { not: 'INATIVO' } },
        select: { id: true, nome: true, empresa: true },
      });
      if (!cliente) throw new AppError(404, 'Cliente não encontrado.', 'CLIENT_NOT_FOUND');
      await basePrisma.appAdminSession.update({ where: { id: scope.sessionId }, data: { clientId: cliente.id } });
      await registrarAuditoria(req, { userId: scope.userId, companyId: scope.companyId, clientId: cliente.id, acao: 'APP_ADMIN_CLIENTE', resultado: 'SUCESSO' });
      const admin = await adminPorUsuario(scope.userId);
      return res.json(perfilAdmin(admin!, cliente));
    } catch (error) {
      return handleAppError(res, error, 'admin.selecionarCliente');
    }
  },
};

// ---------------------------------------------------------------------------
// Sistema da oficina (Usuários): liberar o acesso de um administrador ao app
//   GET  /users/:id/acesso-app
//   POST /users/:id/acesso-app          { cpf }  grava o CPF e gera senha provisória (mostrada uma vez)
//   PUT  /users/:id/acesso-app/status   { ativo }
// Exige que quem chama seja administrador da mesma oficina.
// ---------------------------------------------------------------------------

async function usuarioDaOficina(req: Request) {
  const roles = (req as any).roles || {};
  const companyId = (req as any).companyId as string | undefined;
  if (!roles.admin || !companyId) throw new AppError(403, 'Apenas administradores podem gerenciar o acesso ao aplicativo.', 'FORBIDDEN');
  const user = await basePrisma.user.findFirst({
    where: { id: req.params.id as string, companyId, clientId: null },
    select: { id: true, name: true, status: true, roleAdmin: true, companyId: true, appAdminCredencial: true },
  });
  if (!user) throw new AppError(404, 'Usuário não encontrado.');
  return { user, companyId, autorId: (req as any).userId as string };
}

async function visaoAcessoAdmin(userId: string, c: { cpf: string; ativo: boolean; mustChangePassword: boolean; ultimoAcessoEm: Date | null; createdAt: Date } | null, user: { status: string; roleAdmin: boolean }) {
  const elegivel = user.status === 'ATIVO' && user.roleAdmin;
  if (!c) return { possuiAcesso: false, elegivel };
  const sessoesAtivas = await basePrisma.appAdminSession.count({ where: { userId, revogadaEm: null, expiraEm: { gt: new Date() } } });
  return {
    possuiAcesso: true,
    elegivel,
    cpf: c.cpf,
    ativo: c.ativo,
    aguardandoPrimeiroAcesso: c.mustChangePassword,
    ultimoAcessoEm: c.ultimoAcessoEm,
    liberadoEm: c.createdAt,
    sessoesAtivas,
  };
}

export const AppAdminOficinaController = {
  async getAcesso(req: Request, res: Response) {
    try {
      const { user } = await usuarioDaOficina(req);
      return res.json(await visaoAcessoAdmin(user.id, user.appAdminCredencial, user));
    } catch (error) {
      return handleAppError(res, error, 'adminOficina.getAcesso');
    }
  },

  async gerarAcesso(req: Request, res: Response) {
    try {
      const { user, companyId, autorId } = await usuarioDaOficina(req);
      const body = z.object({ cpf: z.string().max(20).optional() }).parse(req.body || {});
      if (user.status !== 'ATIVO') return res.status(400).json({ error: 'Ative o usuário antes de liberar o acesso ao aplicativo.' });
      if (!user.roleAdmin) return res.status(400).json({ error: 'Só usuários com nível Administrador podem acessar o aplicativo como administrador.' });

      const cpf = somenteDigitos(body.cpf || user.appAdminCredencial?.cpf || '');
      if (!cpfValido(cpf)) return res.status(400).json({ error: 'Informe um CPF válido.', code: 'INVALID_CPF' });
      const emUso = await basePrisma.appAdminCredential.findUnique({ where: { cpf }, select: { userId: true } });
      if (emUso && emUso.userId !== user.id) return res.status(409).json({ error: 'Este CPF já é usado por outro administrador.', code: 'CPF_IN_USE' });

      const senhaProvisoria = gerarSenhaProvisoria();
      const senhaHash = await bcrypt.hash(senhaProvisoria, BCRYPT_ROUNDS);
      const existente = !!user.appAdminCredencial;
      const credencial = await basePrisma.appAdminCredential.upsert({
        where: { userId: user.id },
        create: { userId: user.id, cpf, senhaHash, mustChangePassword: true, ativo: true, createdById: autorId },
        update: { cpf, senhaHash, mustChangePassword: true, ativo: true, tokenVersion: { increment: 1 } },
      });
      await revogarSessoesAdmin(user.id);
      clearLoginBlock(cpf, appMotoristaRateLimiter);
      await registrarAuditoria(req, {
        userId: autorId, companyId, acao: existente ? 'APP_ADMIN_ACESSO_REDEFINIDO' : 'APP_ADMIN_ACESSO_CRIADO', resultado: 'SUCESSO',
        detalhes: `Usuário ${user.id} · CPF ${mascararCpf(cpf)}`,
      });
      return res.status(existente ? 200 : 201).json({ ...(await visaoAcessoAdmin(user.id, credencial, user)), senhaProvisoria });
    } catch (error) {
      return handleAppError(res, error, 'adminOficina.gerarAcesso');
    }
  },

  async setStatus(req: Request, res: Response) {
    try {
      const { ativo } = z.object({ ativo: z.boolean() }).parse(req.body);
      const { user, companyId, autorId } = await usuarioDaOficina(req);
      if (!user.appAdminCredencial) return res.status(404).json({ error: 'Este usuário ainda não possui acesso ao aplicativo.' });
      const credencial = await basePrisma.appAdminCredential.update({
        where: { userId: user.id },
        data: { ativo, ...(ativo ? {} : { tokenVersion: { increment: 1 } }) },
      });
      if (!ativo) await revogarSessoesAdmin(user.id);
      await registrarAuditoria(req, {
        userId: autorId, companyId, acao: ativo ? 'APP_ADMIN_ACESSO_LIBERADO' : 'APP_ADMIN_ACESSO_BLOQUEADO', resultado: 'SUCESSO',
        detalhes: `Usuário ${user.id}`,
      });
      return res.json(await visaoAcessoAdmin(user.id, credencial, user));
    } catch (error) {
      return handleAppError(res, error, 'adminOficina.setStatus');
    }
  },
};
