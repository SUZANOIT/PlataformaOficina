/**
 * Teste de integração do Histórico de Abastecimento (Portal do Cliente):
 * filtros (período, veículo, placa, motorista, combustível, tanque), indicadores
 * (quantidade, litros, total, valor médio por litro, veículos abastecidos), opções de
 * combustível e isolamento entre clientes.
 *
 *   GESTAO_VEICULOS_TEST_DB=1 DATABASE_URL=postgresql://... npx ts-node --transpile-only src/gestaoVeiculos/abastecimento.historico.test.ts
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
process.env.JWT_SECRET = process.env.JWT_SECRET || 'abastecimento-historico-test-secret-0123456789-abcdef';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { app } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { basePrisma: db } = require('../lib/prisma');

const SFX = Math.random().toString(36).slice(2, 7).toUpperCase();
let base = '';
const results: { name: string; ok: boolean; err?: string }[] = [];

async function get(path: string, token: string) {
  const r = await fetch(base + path, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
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
  const comp = await db.company.create({ data: { razaoSocial: `Oficina AH ${SFX}`, cnpj: `AH${SFX}`, cnpjSemMascara: `AH${SFX}` } });
  const cliX = await db.client.create({ data: { nome: 'Transportes X', cnpj: `HX${SFX}`, companyId: comp.id } });
  const cliY = await db.client.create({ data: { nome: 'Transportes Y', cnpj: `HY${SFX}`, companyId: comp.id } });
  const pwd = await bcrypt.hash('Gestor@123', 10);
  const tok = async (c: any, n: string) => jwt.sign({ id: (await db.user.create({ data: { name: `Gestor ${n}`, email: `gah${n}.${SFX}@t.local`, password: pwd, role: 'GESTOR_FROTA', companyId: comp.id, clientId: c.id } })).id }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  const tx = await tok(cliX, 'x');
  const ty = await tok(cliY, 'y');

  const mkV = (c: any, placa: string) => db.vehicle.create({ data: { clienteId: c.id, companyId: comp.id, placa: `${placa}${SFX}`, marca: 'Volvo', modelo: 'FH', anoFabricacao: 2022, anoModelo: 2023, kmAtual: 1000 } });
  const v1 = await mkV(cliX, 'HA');
  const v2 = await mkV(cliX, 'HB');
  const vY = await mkV(cliY, 'HC');
  const ana = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: cliX.id, nome: 'Ana', cpf: `1${SFX}0001`.slice(0, 11) } });
  const beto = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: cliX.id, nome: 'Beto', cpf: `2${SFX}0002`.slice(0, 11) } });

  const INATIVO = `TESTE_DESATIVADO_${SFX}`;
  await db.combustivel.create({ data: { codigo: INATIVO, nome: 'Combustível antigo', familia: 'OUTRO', ordem: 998, ativo: true } });

  const dia = (d: string) => new Date(`${d}T12:00:00-03:00`);
  const ab = (v: any, cli: any, motorista: any, d: string, combustivel: string, litros: number, valorLitro: number, tanqueCheio: boolean | null, km: number) => db.abastecimento.create({
    data: {
      id: crypto.randomUUID(), companyId: comp.id, clientId: cli.id, vehicleId: v.id, driverId: motorista?.id ?? null, autorNome: motorista?.nome ?? 'Admin', autorCpf: '***',
      km, combustivel, tanqueCheio, litros, valorLitro, valorTotal: Math.round(litros * valorLitro * 100) / 100,
      abastecidoEm: dia(d), criadoEm: dia(d), conteudoHash: 'h',
    },
  });
  await ab(v1, cliX, ana, '2026-11-01', 'DIESEL_S10', 400, 6, true, 10000);
  await ab(v1, cliX, ana, '2026-11-05', 'DIESEL_S10', 100, 6.5, false, 10500);
  await ab(v1, cliX, ana, '2026-11-10', 'DIESEL_S10', 200, 6.2, null, 11000);
  await ab(v2, cliX, beto, '2026-11-20', 'DIESEL_S500', 300, 5.8, true, 5000);
  await ab(v2, cliX, beto, '2026-12-01', INATIVO, 10, 4, false, 5200);
  await ab(vY, cliY, null, '2026-11-15', 'DIESEL_S10', 999, 9, true, 777);
  await db.combustivel.update({ where: { codigo: INATIVO }, data: { ativo: false } });

  const H = '/portal-gestor/gestao-veiculos/abastecimentos';

  // ---------------- Indicadores ----------------
  await test('Indicadores da frota: quantidade, litros, total, valor médio ponderado e veículos', async () => {
    const r = await get(H, tx);
    assert.strictEqual(r.status, 200, r.text);
    const s = r.body.resumo;
    assert.strictEqual(s.quantidade, 5);
    assert.strictEqual(s.litros, 1010);
    const total = 2400 + 650 + 1240 + 1740 + 40;
    assert.strictEqual(s.valorTotal, total);
    assert.strictEqual(s.valorMedioLitro, Math.round((total / 1010) * 1000) / 1000, 'média ponderada (total ÷ litros)');
    assert.strictEqual(s.veiculos, 2);
    assert.strictEqual(s.tanquesCheios, 2);
    assert.strictEqual(r.body.temMais, false);
    assert.ok(!r.body.abastecimentos.some((a: any) => a.veiculo.id === vY.id), 'registro de outro cliente');
  });

  await test('Ordem do mais recente para o mais antigo; limite com indicadores de todos', async () => {
    const r = await get(`${H}?limite=2`, tx);
    assert.deepStrictEqual(r.body.abastecimentos.map((a: any) => a.km), [5200, 5000]);
    assert.strictEqual(r.body.temMais, true);
    assert.strictEqual(r.body.resumo.quantidade, 5);
  });

  // ---------------- Filtros ----------------
  await test('Filtro por combustível', async () => {
    const r = await get(`${H}?combustivel=DIESEL_S10`, tx);
    assert.strictEqual(r.body.resumo.quantidade, 3);
    assert.strictEqual(r.body.resumo.veiculos, 1);
    assert.strictEqual(r.body.resumo.litros, 700);
  });

  await test('Filtro por tanque: cheio; parcial inclui os não informados', async () => {
    const cheio = await get(`${H}?tanque=CHEIO`, tx);
    assert.strictEqual(cheio.body.resumo.quantidade, 2);
    assert.ok(cheio.body.abastecimentos.every((a: any) => a.tanqueCheio === true));
    const parcial = await get(`${H}?tanque=PARCIAL`, tx);
    assert.strictEqual(parcial.body.resumo.quantidade, 3);
    assert.ok(parcial.body.abastecimentos.every((a: any) => a.tanqueCheio !== true));
    assert.strictEqual((await get(`${H}?tanque=QUALQUER`, tx)).body.resumo.quantidade, 5, 'valor inválido é ignorado');
  });

  await test('Filtros por período, veículo, placa e motorista (combinados)', async () => {
    assert.strictEqual((await get(`${H}?de=2026-11-05&ate=2026-11-20`, tx)).body.resumo.quantidade, 3);
    assert.strictEqual((await get(`${H}?vehicleId=${v2.id}`, tx)).body.resumo.quantidade, 2);
    assert.strictEqual((await get(`${H}?placa=HA${SFX}`, tx)).body.resumo.quantidade, 3);
    assert.strictEqual((await get(`${H}?motoristaId=${beto.id}`, tx)).body.resumo.quantidade, 2);
    const r = await get(`${H}?vehicleId=${v1.id}&combustivel=DIESEL_S10&tanque=PARCIAL&de=2026-11-06`, tx);
    assert.strictEqual(r.body.resumo.quantidade, 1);
    assert.strictEqual(r.body.abastecimentos[0].km, 11000);
  });

  await test('Sem resultado: indicadores zerados e valor médio vazio', async () => {
    const r = await get(`${H}?combustivel=GNV`, tx);
    assert.deepStrictEqual(r.body.resumo, { quantidade: 0, litros: 0, valorTotal: 0, valorMedioLitro: null, veiculos: 0, tanquesCheios: 0 });
  });

  // ---------------- Opções e isolamento ----------------
  await test('Opções de combustível: ativos e os desativados já usados pelo cliente', async () => {
    const x = await get('/portal-gestor/gestao-veiculos/combustiveis', tx);
    assert.strictEqual(x.status, 200, x.text);
    const codigos = x.body.map((c: any) => c.codigo);
    assert.ok(codigos.includes('DIESEL_S10') && codigos.includes('GASOLINA_ADITIVADA'));
    assert.ok(codigos.includes(INATIVO), 'desativado usado pelo cliente X');
    assert.strictEqual(x.body.find((c: any) => c.codigo === INATIVO).ativo, false);
    const y = await get('/portal-gestor/gestao-veiculos/combustiveis', ty);
    assert.ok(!y.body.map((c: any) => c.codigo).includes(INATIVO), 'cliente Y nunca usou');
  });

  await test('Isolamento: cliente Y só vê o próprio abastecimento; veículo de X filtrado por Y → vazio', async () => {
    const r = await get(H, ty);
    assert.strictEqual(r.body.resumo.quantidade, 1);
    assert.strictEqual(r.body.resumo.litros, 999);
    assert.strictEqual((await get(`${H}?vehicleId=${v1.id}`, ty)).body.resumo.quantidade, 0);
  });

  // ---------------- Limpeza ----------------
  server.close();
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
