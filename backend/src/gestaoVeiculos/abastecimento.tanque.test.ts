/**
 * Teste de integração do abastecimento: tanque cheio/parcial, lista de combustíveis no banco,
 * data ajustada (até 7 dias) e evento no histórico do veículo.
 *
 *   GESTAO_VEICULOS_TEST_DB=1 DATABASE_URL=postgresql://... npx ts-node --transpile-only src/gestaoVeiculos/abastecimento.tanque.test.ts
 */
import assert from 'assert';
import { AddressInfo } from 'net';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

if (process.env.GESTAO_VEICULOS_TEST_DB !== '1') {
  console.error('Defina GESTAO_VEICULOS_TEST_DB=1 e um DATABASE_URL de teste para executar.');
  process.exit(1);
}
process.env.JWT_SECRET = process.env.JWT_SECRET || 'abastecimento-tanque-test-secret-0123456789-abcdef';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { app } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { basePrisma: db } = require('../lib/prisma');

const SFX = Math.random().toString(36).slice(2, 7).toUpperCase();
const SENHA = 'Estrada2026';
const DIA = 86400_000;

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
  const comp = await db.company.create({ data: { razaoSocial: `Oficina AT ${SFX}`, cnpj: `AT${SFX}`, cnpjSemMascara: `AT${SFX}` } });
  const cli = await db.client.create({ data: { nome: 'Transportes T', cnpj: `TT${SFX}`, companyId: comp.id } });
  const gestor = await db.user.create({ data: { name: 'Gestor T', email: `gat.${SFX}@t.local`, password: await bcrypt.hash('Gestor@123', 10), role: 'GESTOR_FROTA', companyId: comp.id, clientId: cli.id } });
  const tg = jwt.sign({ id: gestor.id }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  const v = await db.vehicle.create({ data: { clienteId: cli.id, companyId: comp.id, placa: `AT1${SFX}`, marca: 'Volvo', modelo: 'FH 540', anoFabricacao: 2022, anoModelo: 2023, kmAtual: 100000 } });
  const cpf = gerarCpf();
  const d = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: cli.id, nome: 'Carla Motorista', cpf } });
  await db.fleetDriverVehicle.create({ data: { driverId: d.id, vehicleId: v.id } });
  await db.fleetDriverCredential.create({ data: { driverId: d.id, senhaHash: await bcrypt.hash(SENHA, 10), mustChangePassword: false } });
  const login = await http('POST', '/app-motorista/auth/login', undefined, { cpf, senha: SENHA });
  assert.strictEqual(login.status, 200, login.text);
  const tm = login.body.accessToken;

  const INATIVO = `TESTE_INATIVO_${SFX}`;
  await db.combustivel.create({ data: { codigo: INATIVO, nome: 'Combustível desativado', familia: 'OUTRO', ordem: 999, ativo: false } });

  let km = 100000;
  const novo = (extra: any = {}) => {
    km += 500;
    const agora = Date.now();
    return {
      id: crypto.randomUUID(), vehicleId: v.id, km, combustivel: 'DIESEL_S10', litros: 300, valorLitro: 6.2, valorTotal: 1860,
      postoNome: 'Posto Rota', abastecidoEm: new Date(agora - 5 * 60_000).toISOString(), criadoEm: new Date(agora - 6 * 60_000).toISOString(),
      tanqueCheio: true, ...extra,
    };
  };

  // ---------------- Combustíveis ----------------
  await test('Lista de combustíveis vem do banco, na ordem, sem os inativos', async () => {
    const r = await http('GET', '/app-motorista/combustiveis', tm);
    assert.strictEqual(r.status, 200, r.text);
    const codigos = r.body.combustiveis.map((c: any) => c.codigo);
    for (const c of ['DIESEL_S10', 'DIESEL_S500', 'GASOLINA', 'GASOLINA_ADITIVADA', 'ETANOL', 'GNV', 'BIODIESEL', 'OUTRO']) assert.ok(codigos.includes(c), c);
    assert.ok(!codigos.includes(INATIVO));
    assert.ok(codigos.indexOf('DIESEL_S10') < codigos.indexOf('GASOLINA_ADITIVADA'));
    assert.strictEqual(r.body.combustiveis.find((c: any) => c.codigo === 'ETANOL').nome, 'Etanol hidratado');
    assert.strictEqual(r.body.combustiveis.find((c: any) => c.codigo === 'DIESEL_S500').familia, 'DIESEL');
    assert.strictEqual((await http('GET', '/app-motorista/combustiveis')).status, 401);
  });

  await test('Combustível inexistente ou inativo → 422 e nada gravado', async () => {
    for (const combustivel of ['QUEROSENE', INATIVO]) {
      const a = novo({ combustivel });
      const r = await http('POST', '/app-motorista/abastecimentos', tm, a);
      assert.strictEqual(r.status, 422, r.text);
      assert.strictEqual(r.body.code, 'COMBUSTIVEL_INVALIDO');
      assert.strictEqual(await db.abastecimento.count({ where: { id: a.id } }), 0);
    }
  });

  // ---------------- Tanque e evento ----------------
  let cheio: any;
  await test('Tanque cheio: gravado e registrado no histórico do veículo, sem valor', async () => {
    cheio = novo({ combustivel: 'GASOLINA_ADITIVADA', litros: 50, valorLitro: 6.5, valorTotal: 325 });
    const r = await http('POST', '/app-motorista/abastecimentos', tm, cheio);
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.tanqueCheio, true);
    assert.strictEqual(r.body.tanqueDescricao, 'Tanque cheio');
    assert.strictEqual(r.body.dataAjustada, false);
    assert.strictEqual(r.body.combustivelDescricao, 'Gasolina aditivada');
    assert.strictEqual(r.body.combustivelFamilia, 'GASOLINA');
    const ev = await db.vehicleEvent.findMany({ where: { abastecimentoId: cheio.id } });
    assert.strictEqual(ev.length, 1);
    assert.strictEqual(ev[0].tipo, 'ABASTECIMENTO');
    assert.strictEqual(ev[0].valor, null, 'evento não pode ter valor (custos da oficina)');
    assert.strictEqual(ev[0].km, cheio.km);
    assert.strictEqual(ev[0].veiculoId, v.id);
    assert.ok(ev[0].descricao.includes('Gasolina aditivada') && ev[0].descricao.includes('tanque cheio'), ev[0].descricao);
  });

  await test('Reenvio idêntico não duplica o abastecimento nem o evento', async () => {
    const r = await http('POST', '/app-motorista/abastecimentos', tm, cheio);
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.duplicado, true);
    assert.strictEqual(await db.vehicleEvent.count({ where: { abastecimentoId: cheio.id } }), 1);
  });

  await test('Mesmo id com o tanque trocado → 409 (conteúdo diferente)', async () => {
    const r = await http('POST', '/app-motorista/abastecimentos', tm, { ...cheio, tanqueCheio: false });
    assert.strictEqual(r.status, 409, r.text);
    assert.strictEqual(r.body.code, 'ID_EM_USO');
  });

  await test('Parcial gravado como parcial', async () => {
    const r = await http('POST', '/app-motorista/abastecimentos', tm, novo({ tanqueCheio: false }));
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.tanqueCheio, false);
    assert.strictEqual(r.body.tanqueDescricao, 'Abastecimento parcial');
  });

  await test('App anterior (sem o campo tanque) continua aceito: tanque não informado', async () => {
    const a = novo();
    delete (a as any).tanqueCheio;
    const r = await http('POST', '/app-motorista/abastecimentos', tm, a);
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.tanqueCheio, null);
    assert.strictEqual(r.body.tanqueDescricao, 'Não informado');
    assert.strictEqual((await http('POST', '/app-motorista/abastecimentos', tm, a)).body.duplicado, true);
  });

  await test('Tanque com valor inválido → 400', async () => {
    const r = await http('POST', '/app-motorista/abastecimentos', tm, novo({ tanqueCheio: 'sim' }));
    assert.strictEqual(r.status, 400, r.text);
  });

  // ---------------- Data ajustada ----------------
  await test('Data ajustada 3 dias para trás: aceita e marcada', async () => {
    const quando = new Date(Date.now() - 3 * DIA);
    const a = novo({ abastecidoEm: quando.toISOString(), criadoEm: new Date().toISOString() });
    const r = await http('POST', '/app-motorista/abastecimentos', tm, a);
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.dataAjustada, true);
    assert.strictEqual(new Date(r.body.abastecidoEm).getTime(), quando.getTime());
    const ev = await db.vehicleEvent.findFirst({ where: { abastecimentoId: a.id } });
    assert.strictEqual(ev.data.getTime(), quando.getTime(), 'evento na data do abastecimento');
    assert.ok(ev.descricao.includes('data ajustada'));
  });

  await test('Data mais de 7 dias antes do registro → 422', async () => {
    const a = novo({ abastecidoEm: new Date(Date.now() - 8 * DIA).toISOString(), criadoEm: new Date().toISOString() });
    const r = await http('POST', '/app-motorista/abastecimentos', tm, a);
    assert.strictEqual(r.status, 422, r.text);
    assert.strictEqual(r.body.code, 'DATA_FORA_DO_LIMITE');
  });

  await test('Registro feito sem internet há 10 dias e enviado agora: aceito, data não ajustada', async () => {
    const quando = Date.now() - 10 * DIA;
    const a = novo({ abastecidoEm: new Date(quando + 60_000).toISOString(), criadoEm: new Date(quando).toISOString() });
    const r = await http('POST', '/app-motorista/abastecimentos', tm, a);
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.dataAjustada, false);
  });

  await test('Data no futuro continua recusada', async () => {
    const r = await http('POST', '/app-motorista/abastecimentos', tm, novo({ abastecidoEm: new Date(Date.now() + DIA).toISOString() }));
    assert.strictEqual(r.status, 422, r.text);
    assert.strictEqual(r.body.code, 'DATA_INVALIDA');
  });

  // ---------------- Portal ----------------
  await test('Portal mostra tanque, data ajustada e o nome do combustível', async () => {
    const r = await http('GET', `/portal-gestor/gestao-veiculos/abastecimentos?vehicleId=${v.id}`, tg);
    assert.strictEqual(r.status, 200, r.text);
    const a = r.body.abastecimentos.find((x: any) => x.id === cheio.id);
    assert.strictEqual(a.tanqueCheio, true);
    assert.strictEqual(a.combustivelDescricao, 'Gasolina aditivada');
    assert.ok(r.body.abastecimentos.some((x: any) => x.dataAjustada === true));
    const h = await http('GET', `/portal-gestor/gestao-veiculos/historico?vehicleId=${v.id}&tipo=ABASTECIMENTO`, tg);
    assert.strictEqual(h.status, 200, h.text);
    assert.ok(h.body.eventos.some((e: any) => e.descricao.includes('Gasolina aditivada (tanque cheio)')), JSON.stringify(h.body.eventos.map((e: any) => e.descricao)));
  });

  await test('Abastecimento continua imutável no banco', async () => {
    await assert.rejects(db.$executeRaw`UPDATE "abastecimentos" SET "tanque_cheio" = false WHERE "id" = ${cheio.id}`);
  });

  // ---------------- Limpeza ----------------
  server.close();
  await db.appAuditoria.deleteMany({ where: { companyId: comp.id } });
  await db.abastecimento.deleteMany({ where: { companyId: comp.id } });
  await db.fleetDriver.deleteMany({ where: { companyId: comp.id } });
  await db.vehicle.deleteMany({ where: { companyId: comp.id } });
  await db.user.deleteMany({ where: { companyId: comp.id } });
  await db.client.deleteMany({ where: { companyId: comp.id } });
  await db.company.delete({ where: { id: comp.id } });
  await db.combustivel.delete({ where: { codigo: INATIVO } });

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
