/**
 * Teste de integração do Dashboard de Combustível (Portal do Cliente):
 * indicadores do período e do anterior, consumo por tanque cheio, séries por dia/semana/mês,
 * comparativo entre veículos, análise individual com rastreabilidade, filtros e isolamento.
 *
 *   GESTAO_VEICULOS_TEST_DB=1 DATABASE_URL=postgresql://... npx ts-node --transpile-only src/gestaoVeiculos/combustivel.dashboard.test.ts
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
process.env.JWT_SECRET = process.env.JWT_SECRET || 'combustivel-dashboard-test-secret-0123456789-abcdef';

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
  const comp = await db.company.create({ data: { razaoSocial: `Oficina CD ${SFX}`, cnpj: `CD${SFX}`, cnpjSemMascara: `CD${SFX}` } });
  const cliX = await db.client.create({ data: { nome: 'Transportes X', cnpj: `DX${SFX}`, companyId: comp.id } });
  const cliY = await db.client.create({ data: { nome: 'Transportes Y', cnpj: `DY${SFX}`, companyId: comp.id } });
  const pwd = await bcrypt.hash('Gestor@123', 10);
  const tok = async (c: any, n: string) => jwt.sign({ id: (await db.user.create({ data: { name: `Gestor ${n}`, email: `gcd${n}.${SFX}@t.local`, password: pwd, role: 'GESTOR_FROTA', companyId: comp.id, clientId: c.id } })).id }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  const tx = await tok(cliX, 'x');
  const ty = await tok(cliY, 'y');

  const mkV = (c: any, placa: string) => db.vehicle.create({ data: { clienteId: c.id, companyId: comp.id, placa: `${placa}${SFX}`, marca: 'Volvo', modelo: 'FH', anoFabricacao: 2022, anoModelo: 2023, kmAtual: 1000 } });
  const v1 = await mkV(cliX, 'DA');
  const v2 = await mkV(cliX, 'DB');
  const vY = await mkV(cliY, 'DC');
  const ana = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: cliX.id, nome: 'Ana', cpf: `3${SFX}0003`.slice(0, 11) } });
  const beto = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: cliX.id, nome: 'Beto', cpf: `4${SFX}0004`.slice(0, 11) } });

  const dia = (d: string) => new Date(`${d}T12:00:00-03:00`);
  const ids: Record<string, string> = {};
  const ab = async (nome: string, v: any, cli: any, motorista: any, d: string, combustivel: string, litros: number, valorLitro: number, tanqueCheio: boolean | null, km: number) => {
    const id = crypto.randomUUID();
    ids[nome] = id;
    await db.abastecimento.create({
      data: {
        id, companyId: comp.id, clientId: cli.id, vehicleId: v.id, driverId: motorista?.id ?? null, autorNome: motorista?.nome ?? 'Admin', autorCpf: '***',
        km, combustivel, tanqueCheio, litros, valorLitro, valorTotal: Math.round(litros * valorLitro * 100) / 100,
        abastecidoEm: dia(d), criadoEm: dia(d), conteudoHash: 'h',
      },
    });
  };
  // v1 (diesel). Período anterior: referência + intervalo de 500 km / 100 L = 5 km/l
  await ab('ref', v1, cliX, ana, '2026-10-10', 'DIESEL_S10', 400, 6, true, 10000);
  await ab('out', v1, cliX, beto, '2026-10-20', 'DIESEL_S10', 100, 6, true, 10500);
  // Período (novembro): parcial + cheio = 600 km / 200 L = 3 km/l; depois KM menor (inconsistente); Arla ignorado
  await ab('parcial', v1, cliX, ana, '2026-11-05', 'DIESEL_S10', 100, 6, false, 10800);
  await ab('cheio', v1, cliX, ana, '2026-11-10', 'DIESEL_S500', 100, 6, true, 11100);
  await ab('kmMenor', v1, cliX, beto, '2026-11-20', 'DIESEL_S10', 100, 6, true, 11000);
  await ab('arla', v1, cliX, ana, '2026-11-25', 'ARLA_32', 20, 4, null, 11300);
  // v2 (gasolina): só o primeiro tanque cheio
  await ab('gas', v2, cliX, beto, '2026-11-12', 'GASOLINA', 40, 6, true, 5000);
  // Cliente Y
  await ab('y1', vY, cliY, null, '2026-11-02', 'DIESEL_S10', 300, 9, true, 1000);
  await ab('y2', vY, cliY, null, '2026-11-15', 'DIESEL_S10', 300, 9, true, 1900);

  const D = '/portal-gestor/gestao-veiculos/combustivel/dashboard';
  const NOV = 'de=2026-11-01&ate=2026-11-30';

  // ---------------- Indicadores ----------------
  await test('Indicadores: litros ABASTECIDOS do período e consumo dos intervalos que fecham nele', async () => {
    const r = await get(`${D}?${NOV}&granularidade=mes`, tx);
    assert.strictEqual(r.status, 200, r.text);
    const s = r.body.resumo;
    assert.strictEqual(s.quantidade, 5);
    assert.strictEqual(s.litros, 360, 'todos os abastecimentos do período, Arla inclusive');
    assert.strictEqual(s.valorTotal, 600 * 3 + 80 + 240);
    assert.strictEqual(s.veiculosAbastecidos, 2);
    assert.strictEqual(s.distancia, 600);
    assert.strictEqual(s.litrosConsumidos, 200, 'parcial + tanque cheio final; não os litros da referência');
    assert.strictEqual(s.kml, 3);
    assert.strictEqual(s.custoKm, 2);
    assert.strictEqual(s.intervalosValidos, 1);
    assert.strictEqual(s.intervalosInconsistentes, 1);
    assert.strictEqual(r.body.situacao.codigo, 'CALCULADO');
    assert.deepStrictEqual(r.body.familiasForaDoConsumo, ['ARLA']);
  });

  await test('Período anterior de mesma duração e variação percentual', async () => {
    const r = await get(`${D}?${NOV}`, tx);
    const a = r.body.anterior;
    assert.strictEqual(a.quantidade, 2);
    assert.strictEqual(a.litros, 500);
    assert.strictEqual(a.kml, 5, 'intervalo fechado em 20/10 com a referência de 10/10');
    assert.strictEqual(r.body.variacao.kml, -40);
    assert.strictEqual(r.body.variacao.litros, -28);
    assert.ok(new Date(r.body.periodoAnterior.ate) < new Date(r.body.periodo.de));
  });

  // ---------------- Séries ----------------
  await test('Séries por dia, semana e mês somam o mesmo total', async () => {
    for (const g of ['dia', 'semana', 'mes']) {
      const r = await get(`${D}?${NOV}&granularidade=${g}`, tx);
      assert.strictEqual(r.body.periodo.granularidade, g);
      const serie = r.body.serie;
      assert.strictEqual(serie.reduce((t: number, b: any) => t + b.abastecimentos, 0), 5, g);
      assert.strictEqual(serie.reduce((t: number, b: any) => t + b.distancia, 0), 600, g);
      if (g === 'dia') {
        assert.strictEqual(serie.length, 30);
        const d10 = serie.find((b: any) => b.rotulo === '10/11');
        assert.strictEqual(d10.kml, 3);
        assert.strictEqual(d10.litrosConsumidos, 200);
        assert.strictEqual(serie.find((b: any) => b.rotulo === '05/11').kml, null, 'parcial não fecha intervalo');
      }
      if (g === 'mes') assert.deepStrictEqual(serie.map((b: any) => b.rotulo), ['nov/26']);
    }
    const padrao = await get(`${D}?${NOV}&granularidade=hora`, tx);
    assert.strictEqual(padrao.body.periodo.granularidade, 'semana', 'granularidade inválida usa semana');
  });

  // ---------------- Comparativo e situação ----------------
  await test('Comparativo entre veículos com situação e frequência', async () => {
    const r = await get(`${D}?${NOV}`, tx);
    const [a, b] = r.body.porVeiculo;
    assert.strictEqual(a.id, v1.id);
    assert.strictEqual(a.kml, 3);
    assert.strictEqual(a.abastecimentos, 4);
    assert.strictEqual(a.situacao.codigo, 'CALCULADO');
    assert.strictEqual(a.diasEntreAbastecimentos, round2(20 / 3));
    assert.strictEqual(b.id, v2.id);
    assert.strictEqual(b.kml, null);
    assert.strictEqual(b.situacao.codigo, 'AGUARDANDO_SEGUNDO_TANQUE_CHEIO');
    assert.match(b.situacao.descricao, /Aguardando abastecimentos de referência/);
    assert.strictEqual(r.body.intervalos, undefined, 'intervalos só com um veículo escolhido');
  });

  await test('Análise individual: intervalos com rastreabilidade e motivo da inconsistência', async () => {
    const r = await get(`${D}?${NOV}&veiculos=${v1.id}`, tx);
    const [inconsistente, valido] = r.body.intervalos;
    assert.strictEqual(inconsistente.valido, false);
    assert.match(inconsistente.motivo, /Quilometragem menor/);
    assert.strictEqual(inconsistente.kml, null);
    assert.strictEqual(valido.valido, true);
    assert.strictEqual(valido.referencia.id, ids.out);
    assert.deepStrictEqual(valido.abastecimentoIds, [ids.parcial, ids.cheio]);
    assert.strictEqual(valido.kml, 3);
    assert.ok(!valido.abastecimentoIds.includes(ids.arla));
  });

  await test('Veículo com consumo, mas sem intervalo fechado no período', async () => {
    const r = await get(`${D}?de=2026-11-21&ate=2026-11-30&veiculos=${v1.id}`, tx);
    assert.strictEqual(r.body.porVeiculo[0].situacao.codigo, 'SEM_INTERVALO_NO_PERIODO');
    assert.strictEqual(r.body.situacao.codigo, 'AGUARDANDO');
    assert.strictEqual(r.body.situacao.descricao, 'Aguardando abastecimentos de referência.');
    assert.strictEqual(r.body.resumo.kml, null);
  });

  // ---------------- Filtros ----------------
  await test('Filtro por motorista: abastecimentos dele e intervalos que ele fechou', async () => {
    const r = await get(`${D}?${NOV}&motoristaId=${beto.id}`, tx);
    assert.strictEqual(r.body.resumo.quantidade, 2);
    assert.strictEqual(r.body.resumo.intervalosValidos, 0);
    assert.strictEqual(r.body.resumo.intervalosInconsistentes, 1);
    assert.strictEqual(r.body.situacao.codigo, 'AGUARDANDO');
    const ana_ = await get(`${D}?${NOV}&motoristaId=${ana.id}`, tx);
    assert.strictEqual(ana_.body.resumo.kml, 3);
  });

  await test('Filtro por combustível: volume pelo código; consumo pela família', async () => {
    const gas = await get(`${D}?${NOV}&combustivel=GASOLINA`, tx);
    assert.strictEqual(gas.body.resumo.quantidade, 1);
    assert.strictEqual(gas.body.resumo.kml, null);
    assert.strictEqual(gas.body.filtros.combustivelNome, 'Gasolina comum');
    const s10 = await get(`${D}?${NOV}&combustivel=DIESEL_S10`, tx);
    assert.strictEqual(s10.body.resumo.quantidade, 2);
    assert.strictEqual(s10.body.resumo.kml, 3, 'intervalo de diesel (S10 + S500)');
  });

  await test('Filtros por placa e por vários veículos', async () => {
    assert.strictEqual((await get(`${D}?${NOV}&placa=db${SFX.toLowerCase()}`, tx)).body.porVeiculo.length, 1);
    const r = await get(`${D}?${NOV}&veiculos=${v1.id},${v2.id}`, tx);
    assert.strictEqual(r.body.porVeiculo.length, 2);
    assert.strictEqual(r.body.intervalos, undefined);
  });

  await test('Período inválido ou longo demais: 400', async () => {
    const r = await get(`${D}?de=2026-11-30&ate=2026-11-01`, tx);
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.body.code, 'PERIODO_INVALIDO');
    assert.strictEqual((await get(`${D}?de=2020-01-01&ate=2026-11-30`, tx)).status, 400);
  });

  // ---------------- Isolamento ----------------
  await test('Isolamento: cliente Y vê só a própria frota; veículo de X pedido por Y → vazio', async () => {
    const r = await get(`${D}?${NOV}`, ty);
    assert.strictEqual(r.body.resumo.quantidade, 2);
    assert.strictEqual(r.body.resumo.kml, 3);
    assert.deepStrictEqual(r.body.porVeiculo.map((v: any) => v.id), [vY.id]);
    const x = await get(`${D}?${NOV}&veiculos=${v1.id}`, ty);
    assert.strictEqual(x.status, 200);
    assert.strictEqual(x.body.porVeiculo.length, 0);
    assert.strictEqual(x.body.resumo.quantidade, 0);
    assert.strictEqual(x.body.intervalos, undefined);
  });

  await test('Sem autenticação: 401', async () => {
    const r = await fetch(`${base}${D}`);
    assert.strictEqual(r.status, 401);
  });

  // ---------------- Limpeza ----------------
  server.close();
  await db.abastecimento.deleteMany({ where: { companyId: comp.id } });
  await db.fleetDriver.deleteMany({ where: { companyId: comp.id } });
  await db.vehicle.deleteMany({ where: { companyId: comp.id } });
  await db.user.deleteMany({ where: { companyId: comp.id } });
  await db.client.deleteMany({ where: { companyId: comp.id } });
  await db.company.delete({ where: { id: comp.id } });

  const failed = results.filter(r => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✔' : '✘'} ${r.name}${r.ok ? '' : `\n    ${r.err}`}`);
  console.log(`\n${results.length - failed.length}/${results.length} testes passaram`);
  await db.$disconnect();
  process.exit(failed.length ? 1 : 0);
}

const round2 = (v: number) => Math.round(v * 100) / 100;

main().catch(e => {
  console.error(e);
  process.exit(1);
});
