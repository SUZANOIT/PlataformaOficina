/**
 * Teste de integração do App Motorista — acesso do administrador da oficina.
 *
 * Cobre: liberação do acesso em Usuários (permissão, CPF, unicidade), login com a
 * senha do sistema web (troca no web encerra o app; troca no app vale no web),
 * escolha do cliente (só da própria oficina e ativo),
 * todos os caminhões em uso do cliente sem vínculo, refresh, separação de tokens,
 * CPF com perfil de motorista e de administrador, esqueci a senha, perda do nível
 * Administrador, bloqueio e logout.
 *
 *   APP_MOTORISTA_TEST_DB=1 DATABASE_URL=postgresql://... npx ts-node --transpile-only src/appMotorista/appMotorista.admin.test.ts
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

const SFX = Math.random().toString(36).slice(2, 7).toUpperCase();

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
  const pwd = await bcrypt.hash('Oficina@123', 10);
  const comp = await db.company.create({ data: { razaoSocial: `Oficina ADM ${SFX}`, cnpj: `AD${SFX}`, cnpjSemMascara: `AD${SFX}` } });
  const outra = await db.company.create({ data: { razaoSocial: `Outra Oficina ${SFX}`, cnpj: `OU${SFX}`, cnpjSemMascara: `OU${SFX}` } });
  const clientX = await db.client.create({ data: { nome: 'Transportes X', cnpj: `XA${SFX}`, companyId: comp.id } });
  const clientY = await db.client.create({ data: { nome: 'Logística Y', empresa: 'Logística Y Ltda', cnpj: `YA${SFX}`, companyId: comp.id } });
  const clientInativo = await db.client.create({ data: { nome: 'Antiga Z', cnpj: `ZA${SFX}`, companyId: comp.id, status: 'INATIVO' } });
  const clientOutra = await db.client.create({ data: { nome: 'Cliente da outra', cnpj: `OC${SFX}`, companyId: outra.id } });

  const SENHA = 'Oficina2026x';
  // A senha do app do administrador é a senha do sistema web
  const admin1 = await db.user.create({ data: { name: 'Admin Um', email: `adm1.${SFX}@t.local`, password: await bcrypt.hash(SENHA, 10), roleAdmin: true, companyId: comp.id } });
  const admin2 = await db.user.create({ data: { name: 'Admin Dois', email: `adm2.${SFX}@t.local`, password: pwd, roleAdmin: true, companyId: comp.id } });
  const comum = await db.user.create({ data: { name: 'Atendente', email: `at.${SFX}@t.local`, password: pwd, roleAdmin: false, roleOrcamentista: true, companyId: comp.id } });
  const adminOutra = await db.user.create({ data: { name: 'Admin Outra', email: `ado.${SFX}@t.local`, password: pwd, roleAdmin: true, companyId: outra.id } });
  const gestorX = await db.user.create({ data: { name: 'Gestor X', email: `gx.${SFX}@t.local`, password: pwd, role: 'GESTOR_FROTA', companyId: comp.id, clientId: clientX.id } });
  const tok = (u: any) => jwt.sign({ id: u.id }, process.env.JWT_SECRET!, { expiresIn: '1h' });

  const mkV = (companyId: string, clienteId: string, placa: string, extra: any = {}) => db.vehicle.create({
    data: { clienteId, companyId, placa: `${placa}${SFX}`, marca: 'Scania', modelo: 'R 450', anoFabricacao: 2021, anoModelo: 2022, kmAtual: 90000, ...extra },
  });
  const x1 = await mkV(comp.id, clientX.id, 'XB1');
  const x2 = await mkV(comp.id, clientX.id, 'XA2', { status: 'Em Manutenção' });
  await mkV(comp.id, clientX.id, 'XC3', { status: 'Indisponível' });
  const y1 = await mkV(comp.id, clientY.id, 'YA1');
  const o1 = await mkV(outra.id, clientOutra.id, 'OA1');

  const cpfAdm = gerarCpf();
  let access = '';
  let refresh = '';

  // ---------------- Sistema da oficina: liberar acesso ----------------
  await test('Oficina: usuário sem nível Administrador não libera acesso (403)', async () => {
    const r = await http('POST', `/users/${admin1.id}/acesso-app`, tok(comum), { cpf: cpfAdm });
    assert.strictEqual(r.status, 403, r.text);
  });

  await test('Oficina: não libera para usuário que não é administrador (400)', async () => {
    const r = await http('POST', `/users/${comum.id}/acesso-app`, tok(admin2), { cpf: gerarCpf() });
    assert.strictEqual(r.status, 400, r.text);
  });

  await test('Oficina: administrador de outra oficina não enxerga o usuário (404)', async () => {
    const r = await http('GET', `/users/${admin1.id}/acesso-app`, tok(adminOutra));
    assert.strictEqual(r.status, 404, r.text);
  });

  await test('Oficina: CPF inválido → 400', async () => {
    const r = await http('POST', `/users/${admin1.id}/acesso-app`, tok(admin2), { cpf: '11111111111' });
    assert.strictEqual(r.status, 400, r.text);
  });

  await test('Oficina: libera acesso com CPF, sem senha própria do app', async () => {
    const r = await http('POST', `/users/${admin1.id}/acesso-app`, tok(admin2), { cpf: cpfAdm });
    assert.strictEqual(r.status, 201, r.text);
    assert.ok(!('senhaProvisoria' in r.body));
    assert.strictEqual(r.body.cpf, cpfAdm);
    assert.strictEqual(r.body.aguardandoPrimeiroAcesso, true);
    const c = await db.appAdminCredential.findUnique({ where: { userId: admin1.id } });
    assert.strictEqual(c.senhaHash, null);
    const g = await http('GET', `/users/${admin1.id}/acesso-app`, tok(admin2));
    assert.strictEqual(g.body.possuiAcesso, true);
  });

  await test('Oficina: o mesmo CPF não pode ir para outro administrador (409)', async () => {
    const r = await http('POST', `/users/${admin2.id}/acesso-app`, tok(admin1), { cpf: cpfAdm });
    assert.strictEqual(r.status, 409, r.text);
  });

  // ---------------- App: login ----------------
  await test('App: senha inicial do web pendente → 403 WEB_PASSWORD_CHANGE', async () => {
    await db.user.update({ where: { id: admin1.id }, data: { mustChangePassword: true } });
    const r = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfAdm, senha: SENHA });
    assert.strictEqual(r.status, 403, r.text);
    assert.strictEqual(r.body.code, 'WEB_PASSWORD_CHANGE');
    assert.ok(!r.body.tempToken);
    await db.user.update({ where: { id: admin1.id }, data: { mustChangePassword: false } });
  });

  await test('App: entra com CPF e a senha do sistema web, como ADMIN sem cliente', async () => {
    const d = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfAdm, senha: SENHA });
    assert.strictEqual(d.status, 200, d.text);
    assert.strictEqual(d.body.motorista.tipo, 'ADMIN');
    assert.strictEqual(d.body.motorista.empresa, null);
    assert.ok(d.body.motorista.cpf.includes('*'), 'CPF deve vir mascarado');
    access = d.body.accessToken;
    refresh = d.body.refreshToken;
  });

  await test('App: senha errada → 400 INVALID_CREDENTIALS', async () => {
    const r = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfAdm, senha: 'Errada1234' });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.body.code, 'INVALID_CREDENTIALS');
  });

  await test('App: sem cliente escolhido, veículos → 409 CLIENTE_NAO_SELECIONADO', async () => {
    const r = await http('GET', '/app-motorista/veiculos', access);
    assert.strictEqual(r.status, 409, r.text);
    assert.strictEqual(r.body.code, 'CLIENTE_NAO_SELECIONADO');
  });

  await test('App: lista só os clientes ativos da própria oficina, com caminhões em uso', async () => {
    const r = await http('GET', '/app-motorista/admin/clientes', access);
    assert.strictEqual(r.status, 200, r.text);
    const ids = r.body.clientes.map((c: any) => c.id);
    assert.deepStrictEqual(ids, [clientY.id, clientX.id]);
    assert.ok(!ids.includes(clientInativo.id) && !ids.includes(clientOutra.id));
    assert.strictEqual(r.body.clientes.find((c: any) => c.id === clientX.id).caminhoes, 2);
    assert.strictEqual(r.body.clientes[0].nome, 'Logística Y Ltda');
    const b = await http('GET', '/app-motorista/admin/clientes?busca=transp', access);
    assert.deepStrictEqual(b.body.clientes.map((c: any) => c.id), [clientX.id]);
  });

  await test('App: não escolhe cliente de outra oficina nem inativo (404)', async () => {
    assert.strictEqual((await http('PUT', '/app-motorista/admin/cliente', access, { clientId: clientOutra.id })).status, 404);
    assert.strictEqual((await http('PUT', '/app-motorista/admin/cliente', access, { clientId: clientInativo.id })).status, 404);
  });

  await test('App: escolhe o cliente X e vê todos os caminhões em uso dele, sem vínculo', async () => {
    const s = await http('PUT', '/app-motorista/admin/cliente', access, { clientId: clientX.id });
    assert.strictEqual(s.status, 200, s.text);
    assert.strictEqual(s.body.empresa.id, clientX.id);
    const r = await http('GET', '/app-motorista/veiculos', access);
    assert.strictEqual(r.status, 200, r.text);
    assert.deepStrictEqual(r.body.veiculos.map((v: any) => v.id), [x2.id, x1.id]);
    assert.strictEqual(r.body.podeIniciarChecklist, true);
    assert.strictEqual((await http('GET', `/app-motorista/veiculos/${x1.id}`, access)).status, 200);
  });

  await test('App: caminhão de outro cliente ou de outra oficina → 404', async () => {
    assert.strictEqual((await http('GET', `/app-motorista/veiculos/${y1.id}`, access)).status, 404);
    assert.strictEqual((await http('GET', `/app-motorista/veiculos/${o1.id}`, access)).status, 404);
  });

  await test('App: troca para o cliente Y e a lista muda', async () => {
    await http('PUT', '/app-motorista/admin/cliente', access, { clientId: clientY.id });
    const r = await http('GET', '/app-motorista/veiculos', access);
    assert.deepStrictEqual(r.body.veiculos.map((v: any) => v.id), [y1.id]);
    const me = await http('GET', '/app-motorista/me', access);
    assert.strictEqual(me.body.empresa.id, clientY.id);
    assert.strictEqual(me.body.tipo, 'ADMIN');
  });

  await test('App: refresh mantém o cliente escolhido e rotaciona o token', async () => {
    const r = await http('POST', '/app-motorista/auth/refresh', undefined, { refreshToken: refresh });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.motorista.empresa.id, clientY.id);
    assert.strictEqual((await http('POST', '/app-motorista/auth/refresh', undefined, { refreshToken: refresh })).status, 401);
    access = r.body.accessToken;
    refresh = r.body.refreshToken;
  });

  await test('Tokens: token de admin do app não vale no sistema; token da oficina não vale no app', async () => {
    assert.strictEqual((await http('GET', '/users', access)).status, 401);
    assert.strictEqual((await http('GET', '/app-motorista/veiculos', tok(admin1))).status, 401);
    assert.strictEqual((await http('GET', '/app-motorista/veiculos', tok(gestorX))).status, 401);
  });

  await test('Motorista não usa as rotas de administrador (403)', async () => {
    const cpfM = gerarCpf();
    const m = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: clientX.id, nome: 'Moto', cpf: cpfM } });
    await db.fleetDriverCredential.create({ data: { driverId: m.id, senhaHash: await bcrypt.hash(SENHA, 10), mustChangePassword: false } });
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfM, senha: SENHA });
    assert.strictEqual(l.status, 200, l.text);
    assert.strictEqual(l.body.motorista.tipo, 'MOTORISTA');
    assert.strictEqual((await http('GET', '/app-motorista/admin/clientes', l.body.accessToken)).status, 403);
  });

  await test('CPF com os dois perfis: pede escolha e entra no perfil escolhido', async () => {
    const m = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: clientX.id, nome: 'Admin Um (motorista)', cpf: cpfAdm } });
    await db.fleetDriverCredential.create({ data: { driverId: m.id, senhaHash: await bcrypt.hash(SENHA, 10), mustChangePassword: false } });
    const r = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfAdm, senha: SENHA });
    assert.strictEqual(r.status, 409, r.text);
    assert.deepStrictEqual(r.body.empresas.map((e: any) => e.perfil), ['ADMIN', 'MOTORISTA']);
    const a = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfAdm, senha: SENHA, clientId: 'ADMIN' });
    assert.strictEqual(a.body.motorista.tipo, 'ADMIN');
    const d = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfAdm, senha: SENHA, clientId: clientX.id });
    assert.strictEqual(d.body.motorista.tipo, 'MOTORISTA');
    await db.fleetDriver.delete({ where: { id: m.id } });
  });

  await test('Esqueci a senha: avisa os outros administradores, não o próprio', async () => {
    const r = await http('POST', '/app-motorista/auth/recuperar-senha', undefined, { cpf: cpfAdm });
    assert.strictEqual(r.status, 200);
    const n = await db.portalNotificacao.findMany({ where: { referenciaId: admin1.id, tipoEvento: 'APP_SENHA_SOLICITADA' } });
    assert.deepStrictEqual(n.map((x: any) => x.usuarioId), [admin2.id]);
  });

  await test('Perder o nível Administrador encerra o acesso na hora (403 ADMIN_REVOKED)', async () => {
    await db.user.update({ where: { id: admin1.id }, data: { roleAdmin: false } });
    const r = await http('GET', '/app-motorista/veiculos', access);
    assert.strictEqual(r.status, 403, r.text);
    assert.strictEqual(r.body.code, 'ADMIN_REVOKED');
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfAdm, senha: SENHA });
    assert.strictEqual(l.status, 403);
    await db.user.update({ where: { id: admin1.id }, data: { roleAdmin: true } });
  });

  await test('Bloquear pela oficina derruba a sessão; liberar volta a permitir login', async () => {
    const b = await http('PUT', `/users/${admin1.id}/acesso-app/status`, tok(admin2), { ativo: false });
    assert.strictEqual(b.status, 200, b.text);
    assert.strictEqual(b.body.sessoesAtivas, 0);
    assert.strictEqual((await http('GET', '/app-motorista/veiculos', access)).status, 401);
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfAdm, senha: SENHA });
    assert.strictEqual(l.body.code, 'APP_ACCESS_BLOCKED');
    await http('PUT', `/users/${admin1.id}/acesso-app/status`, tok(admin2), { ativo: true });
    const ok = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfAdm, senha: SENHA });
    assert.strictEqual(ok.status, 200, ok.text);
    access = ok.body.accessToken;
  });

  await test('Trocar a senha no web encerra a sessão do app; a nova senha passa a valer no app', async () => {
    const nova = 'WebNova2026y';
    await db.user.update({ where: { id: admin1.id }, data: { password: await bcrypt.hash(nova, 10), tokenVersion: { increment: 1 } } });
    assert.strictEqual((await http('GET', '/app-motorista/me', access)).status, 401);
    const velha = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfAdm, senha: SENHA });
    assert.strictEqual(velha.status, 400, velha.text);
    const ok = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfAdm, senha: nova });
    assert.strictEqual(ok.status, 200, ok.text);
    access = ok.body.accessToken;
    // Volta a senha original pelo app: vale também no web
    const t = await http('POST', '/app-motorista/conta/senha', access, { senhaAtual: nova, novaSenha: SENHA });
    assert.strictEqual(t.status, 200, t.text);
    access = t.body.accessToken;
    assert.strictEqual((await http('GET', '/app-motorista/me', access)).status, 200);
    const web = await http('POST', '/auth/login', undefined, { email: `adm1.${SFX}@t.local`, password: SENHA });
    assert.strictEqual(web.status, 200, web.text);
  });

  await test('Logout encerra a sessão e fica na auditoria', async () => {
    assert.strictEqual((await http('POST', '/app-motorista/auth/logout', access)).status, 204);
    assert.strictEqual((await http('GET', '/app-motorista/me', access)).status, 401);
    const acoes = (await db.appAuditoria.findMany({ where: { userId: admin1.id }, select: { acao: true } })).map((a: any) => a.acao);
    for (const a of ['APP_LOGIN_ADMIN', 'APP_SENHA_ALTERADA', 'APP_ADMIN_CLIENTE', 'APP_LOGOUT']) assert.ok(acoes.includes(a), `auditoria sem ${a}`);
  });

  // ---------------- Limpeza ----------------
  for (const c of [comp, outra]) {
    await db.appAuditoria.deleteMany({ where: { companyId: c.id } });
    await db.portalNotificacao.deleteMany({ where: { companyId: c.id } });
    await db.fleetDriver.deleteMany({ where: { companyId: c.id } });
    await db.vehicle.deleteMany({ where: { companyId: c.id } });
    await db.user.deleteMany({ where: { companyId: c.id } });
    await db.client.deleteMany({ where: { companyId: c.id } });
    await db.company.delete({ where: { id: c.id } });
  }
  server.close();

  const failed = results.filter(r => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✔' : '✘'} ${r.name}${r.ok ? '' : `\n    ${r.err}`}`);
  console.log(`\n${results.length - failed.length}/${results.length} testes passaram`);
  await db.$disconnect();
  process.exit(failed.length ? 1 : 0);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
