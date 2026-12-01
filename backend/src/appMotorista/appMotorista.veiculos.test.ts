/**
 * Teste de integração do App Motorista — Fase 3 (vínculo motorista ↔ caminhões).
 *
 * Cobre: vínculo de vários caminhões pelo Portal do Gestor (substituição,
 * formato antigo com um único vehicleId, validação de empresa), campo legado,
 * lista de motoristas por veículo, caminhões visíveis no app (somente
 * vinculados, do mesmo cliente e em uso), mensagem sem vínculo, perda imediata
 * de acesso ao desvincular e garantia no banco (trigger).
 *
 *   APP_MOTORISTA_TEST_DB=1 DATABASE_URL=postgresql://... npx ts-node --transpile-only src/appMotorista/appMotorista.veiculos.test.ts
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
const { MENSAGEM_SEM_VINCULO } = require('./appMotorista.veiculos');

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

const SENHA = 'Estrada2026';

async function liberarAcesso(driverId: string) {
  await db.fleetDriverCredential.create({ data: { driverId, senhaHash: await bcrypt.hash(SENHA, 10), mustChangePassword: false } });
}

async function main() {
  const server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // ---------------- Seed ----------------
  const pwd = await bcrypt.hash('Gestor@123', 10);
  const comp = await db.company.create({ data: { razaoSocial: `Oficina F3 ${SFX}`, cnpj: `F3${SFX}`, cnpjSemMascara: `F3${SFX}` } });
  const clientX = await db.client.create({ data: { nome: 'Transportes X', cnpj: `X3${SFX}`, companyId: comp.id } });
  const clientY = await db.client.create({ data: { nome: 'Logística Y', cnpj: `Y3${SFX}`, companyId: comp.id } });
  const gestorX = await db.user.create({ data: { name: 'Gestor X', email: `g3x.${SFX}@t.local`, password: pwd, role: 'GESTOR_FROTA', companyId: comp.id, clientId: clientX.id } });
  const gestorY = await db.user.create({ data: { name: 'Gestor Y', email: `g3y.${SFX}@t.local`, password: pwd, role: 'GESTOR_FROTA', companyId: comp.id, clientId: clientY.id } });
  const tok = (u: any) => jwt.sign({ id: u.id }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  const tgX = tok(gestorX);
  const tgY = tok(gestorY);

  const mkV = (clienteId: string, placa: string, extra: any = {}) => db.vehicle.create({
    data: { clienteId, companyId: comp.id, placa: `${placa}${SFX}`, marca: 'Volvo', modelo: 'FH 540', anoFabricacao: 2022, anoModelo: 2023, kmAtual: 120000, ...extra },
  });
  const v1 = await mkV(clientX.id, 'B1', { prefixo: '101' });
  const v2 = await mkV(clientX.id, 'A2', { frota: 'Frota Sul' });
  const v3 = await mkV(clientX.id, 'C3', { status: 'Aguardando Peça' });
  const vVendido = await mkV(clientX.id, 'D4', { status: 'Baixado' });
  const vY = await mkV(clientY.id, 'Y1');

  const cpfA = gerarCpf();
  const cpfSem = gerarCpf();
  const cpfY = gerarCpf();
  let motoristaA: any;
  let tokenA = '';

  // ---------------- Portal do Gestor ----------------
  await test('Portal: cadastra motorista com dois caminhões', async () => {
    const r = await http('POST', '/portal-gestor/motoristas', tgX, { nome: 'Ana Motorista', cpf: cpfA, vehicleIds: [v1.id, v2.id] });
    assert.strictEqual(r.status, 201, r.text);
    motoristaA = r.body;
    assert.deepStrictEqual([...r.body.vehicleIds].sort(), [v1.id, v2.id].sort());
    assert.strictEqual(r.body.veiculos.length, 2);
    assert.ok(!('companyId' in r.body) && !('clientId' in r.body));
    const legado = await db.fleetDriver.findUnique({ where: { id: motoristaA.id } });
    assert.ok([v1.id, v2.id].includes(legado.vehicleId), 'campo legado não preenchido');
  });

  await test('Portal: caminhão de outra empresa → 400 e nada muda', async () => {
    const r = await http('PUT', `/portal-gestor/motoristas/${motoristaA.id}`, tgX, { nome: 'Ana Motorista', cpf: cpfA, vehicleIds: [v1.id, vY.id] });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(await db.fleetDriverVehicle.count({ where: { driverId: motoristaA.id } }), 2);
  });

  await test('Portal: gestor de outra empresa não altera vínculos (404)', async () => {
    const r = await http('PUT', `/portal-gestor/motoristas/${motoristaA.id}`, tgY, { nome: 'Ana Motorista', cpf: cpfA, vehicleIds: [vY.id] });
    assert.ok([400, 404].includes(r.status), r.text);
    assert.strictEqual(await db.fleetDriverVehicle.count({ where: { driverId: motoristaA.id } }), 2);
  });

  await test('Portal: lista de veículos mostra o motorista nos dois caminhões', async () => {
    const r = await http('GET', '/portal-gestor/veiculos?status=all', tgX);
    assert.strictEqual(r.status, 200, r.text);
    const lista = Array.isArray(r.body) ? r.body : r.body.veiculos || r.body.items || r.body.data;
    for (const v of [v1, v2]) {
      const card = lista.find((x: any) => x.id === v.id);
      assert.ok(card?.motoristas?.some((m: any) => m.id === motoristaA.id), `motorista ausente em ${v.placa}`);
    }
  });

  // ---------------- App ----------------
  await test('App: lista somente os caminhões vinculados, ordenados por placa', async () => {
    await liberarAcesso(motoristaA.id);
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfA, senha: SENHA });
    assert.strictEqual(l.status, 200, l.text);
    tokenA = l.body.accessToken;
    const r = await http('GET', '/app-motorista/veiculos', tokenA);
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.podeIniciarChecklist, true);
    assert.deepStrictEqual(r.body.veiculos.map((v: any) => v.id), [v2.id, v1.id]);
    const b1 = r.body.veiculos.find((v: any) => v.id === v1.id);
    assert.strictEqual(b1.numeroFrota, '101');
    assert.strictEqual(b1.kmAtual, 120000);
    assert.strictEqual(b1.situacao.codigo, 'DISPONIVEL');
    assert.ok(!('clienteId' in b1) && !('companyId' in b1));
  });

  await test('App: detalhe de caminhão vinculado; não vinculado ou de outra empresa → 404', async () => {
    assert.strictEqual((await http('GET', `/app-motorista/veiculos/${v1.id}`, tokenA)).status, 200);
    const naoVinculado = await http('GET', `/app-motorista/veiculos/${v3.id}`, tokenA);
    assert.strictEqual(naoVinculado.status, 404);
    assert.strictEqual(naoVinculado.body.code, 'VEHICLE_NOT_LINKED');
    assert.strictEqual((await http('GET', `/app-motorista/veiculos/${vY.id}`, tokenA)).status, 404);
  });

  await test('Portal: vehicleIds substitui os vínculos; campo legado acompanha', async () => {
    const r = await http('PUT', `/portal-gestor/motoristas/${motoristaA.id}`, tgX, { nome: 'Ana Motorista', cpf: cpfA, vehicleIds: [v2.id] });
    assert.strictEqual(r.status, 200, r.text);
    assert.deepStrictEqual(r.body.vehicleIds, [v2.id]);
    assert.strictEqual((await db.fleetDriver.findUnique({ where: { id: motoristaA.id } })).vehicleId, v2.id);
  });

  await test('App: caminhão desvinculado some na hora', async () => {
    assert.strictEqual((await http('GET', `/app-motorista/veiculos/${v1.id}`, tokenA)).status, 404);
    const r = await http('GET', '/app-motorista/veiculos', tokenA);
    assert.deepStrictEqual(r.body.veiculos.map((v: any) => v.id), [v2.id]);
  });

  await test('Portal: formato antigo (só vehicleId) acrescenta sem remover', async () => {
    const r = await http('PUT', `/portal-gestor/motoristas/${motoristaA.id}`, tgX, { nome: 'Ana Motorista', cpf: cpfA, vehicleId: v3.id });
    assert.strictEqual(r.status, 200, r.text);
    assert.deepStrictEqual([...r.body.vehicleIds].sort(), [v2.id, v3.id].sort());
  });

  await test('Portal: edição sem campos de veículo mantém os vínculos', async () => {
    const r = await http('PUT', `/portal-gestor/motoristas/${motoristaA.id}`, tgX, { nome: 'Ana M. Motorista', cpf: cpfA });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.vehicleIds.length, 2);
    assert.strictEqual(r.body.nome, 'Ana M. Motorista');
  });

  await test('App: caminhão em manutenção aparece com a situação; vendido não aparece', async () => {
    await http('PUT', `/portal-gestor/motoristas/${motoristaA.id}`, tgX, { nome: 'Ana Motorista', cpf: cpfA, vehicleIds: [v2.id, v3.id, vVendido.id] });
    const r = await http('GET', '/app-motorista/veiculos', tokenA);
    const ids = r.body.veiculos.map((v: any) => v.id);
    assert.ok(!ids.includes(vVendido.id), 'vendido visível');
    assert.strictEqual(r.body.veiculos.find((v: any) => v.id === v3.id).situacao.codigo, 'EM_MANUTENCAO');
    assert.strictEqual((await http('GET', `/app-motorista/veiculos/${vVendido.id}`, tokenA)).status, 404);
  });

  await test('App: sem caminhão vinculado → mensagem exigida e checklist bloqueado', async () => {
    const r0 = await http('POST', '/portal-gestor/motoristas', tgX, { nome: 'Sem Caminhão', cpf: cpfSem, vehicleIds: [] });
    assert.strictEqual(r0.status, 201, r0.text);
    await liberarAcesso(r0.body.id);
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfSem, senha: SENHA });
    assert.strictEqual(l.status, 200, l.text);
    const r = await http('GET', '/app-motorista/veiculos', l.body.accessToken);
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.body.veiculos, []);
    assert.strictEqual(r.body.podeIniciarChecklist, false);
    assert.strictEqual(r.body.codigo, 'SEM_VEICULO_VINCULADO');
    assert.strictEqual(r.body.mensagem, 'Não existe caminhão vinculado ao seu cadastro. Entre em contato com o gestor da sua frota.');
    assert.strictEqual(r.body.mensagem, MENSAGEM_SEM_VINCULO);
  });

  await test('App: motorista de outra empresa não vê caminhões de X', async () => {
    const r0 = await http('POST', '/portal-gestor/motoristas', tgY, { nome: 'Motorista Y', cpf: cpfY, vehicleIds: [vY.id] });
    assert.strictEqual(r0.status, 201, r0.text);
    await liberarAcesso(r0.body.id);
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf: cpfY, senha: SENHA });
    const r = await http('GET', '/app-motorista/veiculos', l.body.accessToken);
    assert.deepStrictEqual(r.body.veiculos.map((v: any) => v.id), [vY.id]);
    assert.strictEqual((await http('GET', `/app-motorista/veiculos/${v2.id}`, l.body.accessToken)).status, 404);
  });

  await test('Banco: trigger impede vínculo com caminhão de outro cliente', async () => {
    await assert.rejects(() => db.fleetDriverVehicle.create({ data: { driverId: motoristaA.id, vehicleId: vY.id } }));
  });

  await test('Excluir caminhão remove o vínculo (cascade)', async () => {
    await db.vehicle.delete({ where: { id: v3.id } });
    const r = await http('GET', '/app-motorista/veiculos', tokenA);
    assert.deepStrictEqual(r.body.veiculos.map((v: any) => v.id), [v2.id]);
  });

  await test('Sem token / token de gestor → 401', async () => {
    assert.strictEqual((await http('GET', '/app-motorista/veiculos')).status, 401);
    assert.strictEqual((await http('GET', '/app-motorista/veiculos', tgX)).status, 401);
  });

  // ---------------- Limpeza ----------------
  await db.appAuditoria.deleteMany({ where: { companyId: comp.id } });
  await db.fleetDriver.deleteMany({ where: { companyId: comp.id } });
  await db.vehicle.deleteMany({ where: { companyId: comp.id } });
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

main().catch(e => {
  console.error(e);
  process.exit(1);
});
