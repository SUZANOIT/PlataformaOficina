/**
 * Teste de integração do App Motorista — Fase 2 (acesso por CPF).
 *
 * Cobre: liberação do acesso pelo gestor, login por CPF, troca obrigatória da
 * senha provisória, regras de senha, refresh rotativo, logout, bloqueios
 * (acesso, motorista, empresa), CPF em mais de uma empresa, isolamento entre
 * empresas, separação dos tokens (app x sistema web), recuperação de senha,
 * auditoria e limite de tentativas.
 *
 * Cria dados próprios e remove ao final. Exige um banco de TESTE sinalizado:
 *
 *   APP_MOTORISTA_TEST_DB=1 DATABASE_URL=postgresql://... npx ts-node --transpile-only src/appMotorista/appMotorista.auth.test.ts
 */
import assert from 'assert';
import { AddressInfo } from 'net';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

if (process.env.APP_MOTORISTA_TEST_DB !== '1') {
  console.error('Defina APP_MOTORISTA_TEST_DB=1 e um DATABASE_URL de teste para executar.');
  process.exit(1);
}
process.env.JWT_SECRET = process.env.JWT_SECRET || 'app-motorista-test-secret-0123456789-abcdef';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { app } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { basePrisma: db } = require('../lib/prisma');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { cpfValido, mascararCpf } = require('./cpf');

const SFX = Math.random().toString(36).slice(2, 8);

/** Gera um CPF válido aleatório (só dígitos). */
function gerarCpf(): string {
  const n = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  const dv = (arr: number[], peso: number) => {
    const r = (arr.reduce((s, d, i) => s + d * (peso - i), 0) * 10) % 11;
    return r === 10 ? 0 : r;
  };
  n.push(dv(n, 10));
  n.push(dv(n, 11));
  const cpf = n.join('');
  return /^(\d)\1{10}$/.test(cpf) ? gerarCpf() : cpf;
}
const mascarar = (c: string) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;

let base = '';
const results: { name: string; ok: boolean; err?: string }[] = [];

async function http(method: string, path: string, token?: string, body?: any) {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, body: json, text };
}

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (e: any) {
    results.push({ name, ok: false, err: e?.message || String(e) });
  }
}

async function main() {
  const server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // ---------------- Seed ----------------
  const pwd = await bcrypt.hash('Gestor@123', 10);
  const comp = await db.company.create({ data: { razaoSocial: `Oficina App ${SFX}`, nomeFantasia: `Oficina App ${SFX}`, cnpj: `M${SFX}`, cnpjSemMascara: `M${SFX}` } });
  const clientX = await db.client.create({ data: { nome: 'Transportes X', empresa: `Transportes X ${SFX}`, cnpj: `X${SFX}`, companyId: comp.id } });
  const clientY = await db.client.create({ data: { nome: 'Logística Y', empresa: `Logística Y ${SFX}`, cnpj: `Y${SFX}`, companyId: comp.id } });
  const gestorX = await db.user.create({ data: { name: 'Gestor X', email: `gx.${SFX}@t.local`, password: pwd, role: 'GESTOR_FROTA', companyId: comp.id, clientId: clientX.id } });
  const gestorY = await db.user.create({ data: { name: 'Gestor Y', email: `gy.${SFX}@t.local`, password: pwd, role: 'GESTOR_FROTA', companyId: comp.id, clientId: clientY.id } });
  const tok = (u: any) => jwt.sign({ id: u.id }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  const tgX = tok(gestorX);
  const tgY = tok(gestorY);

  const cpfA = gerarCpf();
  const cpfDup = gerarCpf();
  const cpfInativo = gerarCpf();
  const motoristaA = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: clientX.id, nome: 'Ana Motorista', cpf: cpfA } });
  const inativo = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: clientX.id, nome: 'Inativo', cpf: cpfInativo, status: 'INATIVO' } });
  const dupX = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: clientX.id, nome: 'Duplo em X', cpf: cpfDup } });
  const dupY = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: clientY.id, nome: 'Duplo em Y', cpf: cpfDup } });

  let senhaProvisoria = '';
  let tempToken = '';
  const SENHA = 'Caminhao2026';
  let access = '';
  let refresh = '';

  // ---------------- Utilitários ----------------
  await test('CPF: valida dígitos verificadores e mascara', async () => {
    assert.ok(cpfValido(cpfA));
    assert.ok(cpfValido(mascarar(cpfA)));
    assert.ok(!cpfValido('11111111111'));
    assert.ok(!cpfValido('12345678900'));
    assert.strictEqual(mascararCpf('12345678901'), '***.456.789-**');
  });

  // ---------------- Portal do Gestor ----------------
  await test('Portal: lista de motoristas não expõe hash de senha', async () => {
    const r = await http('GET', '/portal-gestor/motoristas', tgX);
    assert.strictEqual(r.status, 200);
    assert.ok(!/senhaHash|senha_hash/.test(r.text), 'hash exposto');
    assert.strictEqual(r.body.find((d: any) => d.id === motoristaA.id).credencial, null);
  });

  await test('Portal: gestor de outra empresa não libera acesso (404)', async () => {
    const r = await http('POST', `/portal-gestor/motoristas/${motoristaA.id}/acesso-app`, tgY);
    assert.strictEqual(r.status, 404);
  });

  await test('Portal: motorista inativo não recebe acesso', async () => {
    const r = await http('POST', `/portal-gestor/motoristas/${inativo.id}/acesso-app`, tgX);
    assert.strictEqual(r.status, 400);
  });

  await test('Portal: gestor gera senha provisória (mostrada uma vez)', async () => {
    const r = await http('POST', `/portal-gestor/motoristas/${motoristaA.id}/acesso-app`, tgX);
    assert.strictEqual(r.status, 201, r.text);
    assert.match(r.body.senhaProvisoria, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.strictEqual(r.body.aguardandoPrimeiroAcesso, true);
    senhaProvisoria = r.body.senhaProvisoria;
    const g = await http('GET', `/portal-gestor/motoristas/${motoristaA.id}/acesso-app`, tgX);
    assert.strictEqual(g.status, 200);
    assert.strictEqual(g.body.senhaProvisoria, undefined);
    assert.strictEqual(g.body.possuiAcesso, true);
  });

  // ---------------- Login ----------------
  await test('Login: CPF inválido → 400 INVALID_CPF', async () => {
    const r = await http('POST', '/app-motorista/auth/login', undefined, { cpf: '123.456.789-00', senha: 'x' });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.body.code, 'INVALID_CPF');
  });

  await test('Login: senha errada → 400 genérico e auditoria de falha', async () => {
    const r = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfA, senha: 'errada' });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.body.code, 'INVALID_CREDENTIALS');
    const falha = await db.appAuditoria.findFirst({ where: { acao: 'APP_LOGIN', resultado: 'FALHA', detalhes: { contains: mascararCpf(cpfA) } } });
    assert.ok(falha, 'auditoria de falha não gravada');
    assert.ok(!falha.detalhes.includes(cpfA), 'CPF completo na auditoria');
  });

  await test('Login: CPF sem acesso liberado → mesmo erro genérico', async () => {
    const r = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfInativo, senha: 'qualquer1' });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.body.code, 'INVALID_CREDENTIALS');
  });

  await test('Login: senha provisória exige troca (403 + tempToken)', async () => {
    const r = await http('POST', '/app-motorista/auth/login', undefined, { cpf: mascarar(cpfA), senha: senhaProvisoria });
    assert.strictEqual(r.status, 403, r.text);
    assert.strictEqual(r.body.code, 'REQUIRE_PASSWORD_CHANGE');
    assert.ok(!r.body.accessToken);
    tempToken = r.body.tempToken;
  });

  await test('tempToken não acessa o app nem o sistema web', async () => {
    assert.strictEqual((await http('GET', '/app-motorista/me', tempToken)).status, 401);
    assert.strictEqual((await http('GET', '/portal-gestor/motoristas', tempToken)).status, 401);
  });

  await test('Definir senha: rejeita CPF, senha só com letras e a própria provisória', async () => {
    for (const novaSenha of [`a${cpfA}`, 'abcdefghij', 'curta1', senhaProvisoria]) {
      const r = await http('POST', '/app-motorista/auth/definir-senha', undefined, { tempToken, novaSenha });
      assert.strictEqual(r.status, 422, `${novaSenha}: ${r.text}`);
    }
  });

  await test('Definir senha: válida → sessão aberta', async () => {
    const r = await http('POST', '/app-motorista/auth/definir-senha', undefined, { tempToken, novaSenha: SENHA, dispositivo: 'Teste Android 14' });
    assert.strictEqual(r.status, 200, r.text);
    assert.ok(r.body.accessToken && r.body.refreshToken);
    assert.strictEqual(r.body.motorista.cpf, mascararCpf(cpfA));
  });

  await test('Definir senha: tempToken não pode ser reutilizado', async () => {
    const r = await http('POST', '/app-motorista/auth/definir-senha', undefined, { tempToken, novaSenha: 'OutraSenha99' });
    assert.strictEqual(r.status, 401);
  });

  await test('Login: CPF com máscara + senha nova → tokens e perfil', async () => {
    const r = await http('POST', '/app-motorista/auth/login', undefined, { cpf: mascarar(cpfA), senha: SENHA, dispositivo: 'Pixel' });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.expiresIn, 3600);
    assert.strictEqual(r.body.motorista.nome, 'Ana Motorista');
    assert.strictEqual(r.body.motorista.empresa.id, clientX.id);
    assert.ok(!/senhaHash|tokenVersion/.test(JSON.stringify(r.body)));
    access = r.body.accessToken;
    refresh = r.body.refreshToken;
  });

  // ---------------- Sessão ----------------
  await test('GET /me com token do motorista', async () => {
    const r = await http('GET', '/app-motorista/me', access);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.id, motoristaA.id);
  });

  await test('Token do motorista é recusado no sistema web e no portal', async () => {
    assert.strictEqual((await http('GET', '/auth/me', access)).status, 401);
    assert.strictEqual((await http('GET', '/portal-gestor/motoristas', access)).status, 401);
    assert.strictEqual((await http('GET', '/api/saas/admin/dashboard', access)).status, 403);
  });

  await test('Token do gestor é recusado no app', async () => {
    assert.strictEqual((await http('GET', '/app-motorista/me', tgX)).status, 401);
  });

  await test('Rota inexistente do app → 404 JSON', async () => {
    const r = await http('GET', '/app-motorista/nao-existe', access);
    assert.strictEqual(r.status, 404);
    assert.ok(r.body.error);
  });

  await test('Refresh rotativo: novo par vale, refresh antigo não', async () => {
    const r = await http('POST', '/app-motorista/auth/refresh', undefined, { refreshToken: refresh });
    assert.strictEqual(r.status, 200, r.text);
    const antigo = await http('POST', '/app-motorista/auth/refresh', undefined, { refreshToken: refresh });
    assert.strictEqual(antigo.status, 401);
    access = r.body.accessToken;
    refresh = r.body.refreshToken;
    assert.strictEqual((await http('GET', '/app-motorista/me', access)).status, 200);
  });

  await test('Gestor bloqueia acesso → sessões encerradas e login 403', async () => {
    const b = await http('PUT', `/portal-gestor/motoristas/${motoristaA.id}/acesso-app/status`, tgX, { ativo: false });
    assert.strictEqual(b.status, 200, b.text);
    assert.strictEqual(b.body.ativo, false);
    assert.strictEqual(b.body.sessoesAtivas, 0);
    assert.strictEqual((await http('GET', '/app-motorista/me', access)).status, 401);
    assert.strictEqual((await http('POST', '/app-motorista/auth/refresh', undefined, { refreshToken: refresh })).status, 401);
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfA, senha: SENHA });
    assert.strictEqual(l.status, 403);
    assert.strictEqual(l.body.code, 'APP_ACCESS_BLOCKED');
  });

  await test('Gestor libera acesso → login volta a funcionar', async () => {
    const b = await http('PUT', `/portal-gestor/motoristas/${motoristaA.id}/acesso-app/status`, tgX, { ativo: true });
    assert.strictEqual(b.status, 200);
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfA, senha: SENHA });
    assert.strictEqual(l.status, 200, l.text);
    access = l.body.accessToken;
    refresh = l.body.refreshToken;
  });

  await test('Motorista inativado no cadastro → 403 DRIVER_INACTIVE', async () => {
    await db.fleetDriver.update({ where: { id: motoristaA.id }, data: { status: 'INATIVO' } });
    try {
      const r = await http('GET', '/app-motorista/me', access);
      assert.strictEqual(r.status, 403);
      assert.strictEqual(r.body.code, 'DRIVER_INACTIVE');
      const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfA, senha: SENHA });
      assert.strictEqual(l.body.code, 'DRIVER_INACTIVE');
    } finally {
      await db.fleetDriver.update({ where: { id: motoristaA.id }, data: { status: 'ATIVO' } });
    }
  });

  await test('Empresa (cliente) inativa → 403 CLIENT_BLOCKED', async () => {
    await db.client.update({ where: { id: clientX.id }, data: { status: 'INATIVO' } });
    try {
      const r = await http('GET', '/app-motorista/me', access);
      assert.strictEqual(r.status, 403);
      assert.strictEqual(r.body.code, 'CLIENT_BLOCKED');
    } finally {
      await db.client.update({ where: { id: clientX.id }, data: { status: 'ATIVO' } });
    }
  });

  await test('Alterar senha: exige a atual e encerra as outras sessões', async () => {
    const outra = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfA, senha: SENHA });
    assert.strictEqual(outra.status, 200);
    const errada = await http('POST', '/app-motorista/conta/senha', access, { senhaAtual: 'nao-e', novaSenha: 'NovaSenha77' });
    assert.strictEqual(errada.status, 400);
    const r = await http('POST', '/app-motorista/conta/senha', access, { senhaAtual: SENHA, novaSenha: 'NovaSenha77' });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual((await http('GET', '/app-motorista/me', outra.body.accessToken)).status, 401);
    assert.strictEqual((await http('GET', '/app-motorista/me', r.body.accessToken)).status, 200);
    assert.strictEqual((await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfA, senha: SENHA })).status, 400);
    access = r.body.accessToken;
  });

  await test('Logout encerra a sessão do aparelho', async () => {
    const r = await http('POST', '/app-motorista/auth/logout', access);
    assert.strictEqual(r.status, 204);
    assert.strictEqual((await http('GET', '/app-motorista/me', access)).status, 401);
    const audit = await db.appAuditoria.findFirst({ where: { driverId: motoristaA.id, acao: 'APP_LOGOUT' } });
    assert.ok(audit);
  });

  await test('Gestor redefine o acesso → sessões caem e volta a troca obrigatória', async () => {
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfA, senha: 'NovaSenha77' });
    assert.strictEqual(l.status, 200);
    const g = await http('POST', `/portal-gestor/motoristas/${motoristaA.id}/acesso-app`, tgX);
    assert.strictEqual(g.status, 200);
    assert.strictEqual((await http('GET', '/app-motorista/me', l.body.accessToken)).status, 401);
    const p = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfA, senha: g.body.senhaProvisoria });
    assert.strictEqual(p.body.code, 'REQUIRE_PASSWORD_CHANGE');
  });

  // ---------------- CPF em mais de uma empresa ----------------
  await test('Mesmo CPF em duas empresas → 409 SELECT_EMPRESA e escolha por clientId', async () => {
    for (const [d, t] of [[dupX, tgX], [dupY, tgY]] as const) {
      const g = await http('POST', `/portal-gestor/motoristas/${d.id}/acesso-app`, t);
      const p = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfDup, senha: g.body.senhaProvisoria, clientId: d.clientId });
      assert.strictEqual(p.status, 403, p.text);
      const s = await http('POST', '/app-motorista/auth/definir-senha', undefined, { tempToken: p.body.tempToken, novaSenha: 'Mesma2026x' });
      assert.strictEqual(s.status, 200, s.text);
    }
    const r = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfDup, senha: 'Mesma2026x' });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.empresas.length, 2);
    const y = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfDup, senha: 'Mesma2026x', clientId: clientY.id });
    assert.strictEqual(y.status, 200);
    assert.strictEqual(y.body.motorista.id, dupY.id);
    assert.strictEqual(y.body.motorista.empresa.id, clientY.id);
  });

  // ---------------- Recuperar senha ----------------
  await test('Recuperar senha: resposta genérica e aviso único ao gestor', async () => {
    const desconhecido = await http('POST', '/app-motorista/auth/recuperar-senha', undefined, { cpf: gerarCpf() });
    assert.strictEqual(desconhecido.status, 200);
    const r1 = await http('POST', '/app-motorista/auth/recuperar-senha', undefined, { cpf: mascarar(cpfA) });
    assert.strictEqual(r1.status, 200);
    assert.strictEqual(r1.body.message, desconhecido.body.message);
    await http('POST', '/app-motorista/auth/recuperar-senha', undefined, { cpf: cpfA });
    const notifs = await db.portalNotificacao.findMany({ where: { referenciaId: motoristaA.id, tipoEvento: 'APP_SENHA_SOLICITADA' } });
    assert.strictEqual(notifs.length, 1);
    assert.strictEqual(notifs[0].usuarioId, gestorX.id);
    const doGestorY = await db.portalNotificacao.count({ where: { usuarioId: gestorY.id, referenciaId: motoristaA.id } });
    assert.strictEqual(doGestorY, 0);
  });

  // ---------------- Limite de tentativas ----------------
  await test('Limite: 5 falhas no mesmo CPF bloqueiam (429), com ou sem máscara', async () => {
    const cpf = gerarCpf();
    for (let i = 0; i < 5; i++) {
      const r = await http('POST', '/app-motorista/auth/login', undefined, { cpf: i % 2 ? mascarar(cpf) : cpf, senha: 'errada' });
      assert.strictEqual(r.status, 400);
    }
    const r = await http('POST', '/app-motorista/auth/login', undefined, { cpf, senha: 'errada' });
    assert.strictEqual(r.status, 429);
  });

  // ---------------- Limpeza ----------------
  await db.appAuditoria.deleteMany({ where: { companyId: comp.id } });
  await db.appAuditoria.deleteMany({ where: { companyId: null, detalhes: { contains: '***.' } , createdAt: { gt: new Date(Date.now() - 10 * 60 * 1000) } } });
  await db.portalNotificacao.deleteMany({ where: { companyId: comp.id } });
  await db.fleetDriver.deleteMany({ where: { companyId: comp.id } });
  await db.user.deleteMany({ where: { companyId: comp.id } });
  await db.client.deleteMany({ where: { companyId: comp.id } });
  await db.company.delete({ where: { id: comp.id } });
  server.close();

  const failed = results.filter(r => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✔' : '✘'} ${r.name}${r.ok ? '' : `\n    ${r.err}`}`);
  console.log(`\n${results.length - failed.length}/${results.length} testes passaram`);
  await db.$disconnect();
  process.exit(failed.length ? 1 : 0);
}

main().catch(async e => {
  console.error(e);
  process.exit(1);
});
