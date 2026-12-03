/**
 * Testes unitários do consumo pelo método de tanque cheio (sem banco).
 *
 *   npx ts-node --transpile-only src/gestaoVeiculos/consumo.test.ts
 */
import assert from 'assert';
import { AbastecimentoConsumo, intervalosDoVeiculo, situacaoConsumo, somarIntervalos } from './consumo';
import { baldesDoPeriodo, inicioDoBalde, lerPeriodo } from './combustivelDashboard';

const results: { name: string; ok: boolean; err?: string }[] = [];
function test(name: string, fn: () => void) {
  try { fn(); results.push({ name, ok: true }); } catch (e: any) { results.push({ name, ok: false, err: e?.message || String(e) }); }
}

let seq = 0;
const ab = (km: number, litros: number, tanqueCheio: boolean | null, extra: Partial<AbastecimentoConsumo> = {}): AbastecimentoConsumo => {
  seq += 1;
  return {
    id: `a${seq}`, vehicleId: 'v1', abastecidoEm: new Date(Date.UTC(2026, 10, 1) + seq * 3600_000), km, litros,
    valorTotal: Math.round(litros * 6 * 100) / 100, tanqueCheio, combustivel: 'DIESEL_S10', familia: 'DIESEL', ...extra,
  };
};

test('Exemplo da especificação: 1.000 km ÷ 350 L = 2,86 km/l', () => {
  const lista = [ab(100000, 500, true), ab(100300, 100, false), ab(100650, 150, false), ab(101000, 100, true)];
  const [i, ...resto] = intervalosDoVeiculo(lista);
  assert.strictEqual(resto.length, 0);
  assert.strictEqual(i.distancia, 1000);
  assert.strictEqual(i.litros, 350, 'parciais + o tanque cheio final, sem os litros da referência');
  assert.strictEqual(i.kml, 2.86);
  assert.strictEqual(i.valor, 2100);
  assert.strictEqual(i.custoKm, 2.1, 'custo/km = valor do intervalo ÷ km');
  assert.deepStrictEqual(i.abastecimentoIds, [lista[1].id, lista[2].id, lista[3].id], 'rastreabilidade');
  assert.strictEqual(i.referencia.id, lista[0].id);
  assert.strictEqual(i.valido, true);
});

test('Primeiro tanque cheio é só referência; sem o segundo não há cálculo', () => {
  const lista = [ab(1000, 50, false), ab(1100, 300, true), ab(1500, 100, false)];
  assert.deepStrictEqual(intervalosDoVeiculo(lista), []);
  assert.strictEqual(situacaoConsumo(lista, []), 'AGUARDANDO_SEGUNDO_TANQUE_CHEIO');
  assert.strictEqual(situacaoConsumo([ab(1, 10, false)], []), 'SEM_TANQUE_CHEIO');
  assert.strictEqual(situacaoConsumo([ab(1, 10, null)], []), 'SEM_TANQUE_CHEIO', 'tanque não informado conta como parcial');
});

test('Intervalos encadeados: o tanque cheio que fecha vira a nova referência', () => {
  const lista = [ab(0, 100, true), ab(300, 100, true), ab(500, 50, null), ab(800, 100, true)];
  const ints = intervalosDoVeiculo(lista);
  assert.deepStrictEqual(ints.map(i => [i.distancia, i.litros, i.kml]), [[300, 100, 3], [500, 150, 3.33]]);
  const soma = somarIntervalos(ints);
  assert.strictEqual(soma.distancia, 800);
  assert.strictEqual(soma.litrosConsumidos, 250);
  assert.strictEqual(soma.kml, 3.2, 'média ponderada (800 ÷ 250), não a média dos km/l');
});

test('Ordem pela data do abastecimento, não pela ordem de chegada', () => {
  const a1 = ab(0, 100, true);
  const a2 = ab(400, 100, true);
  const ints = intervalosDoVeiculo([a2, a1]);
  assert.strictEqual(ints.length, 1);
  assert.strictEqual(ints[0].distancia, 400);
});

test('KM decrescente: intervalo inconsistente, fora da soma, e a contagem recomeça', () => {
  const lista = [ab(10000, 100, true), ab(9000, 50, false), ab(10500, 100, true), ab(10800, 100, true)];
  const ints = intervalosDoVeiculo(lista);
  assert.strictEqual(ints[0].valido, false);
  assert.strictEqual(ints[0].motivo, 'KM_DECRESCENTE');
  assert.strictEqual(ints[0].kml, null);
  assert.strictEqual(ints[1].valido, true, 'o intervalo seguinte é válido');
  assert.strictEqual(ints[1].distancia, 300);
  assert.strictEqual(somarIntervalos(ints).distancia, 300);
});

test('Distância zero e consumo implausível são inconsistências', () => {
  assert.strictEqual(intervalosDoVeiculo([ab(500, 100, true), ab(500, 100, true)])[0].motivo, 'DISTANCIA_ZERO');
  assert.strictEqual(intervalosDoVeiculo([ab(0, 100, true), ab(50000, 100, true)])[0].motivo, 'CONSUMO_IMPLAUSIVEL', '500 km/l');
  assert.strictEqual(intervalosDoVeiculo([ab(0, 100, true), ab(10, 100, true)])[0].motivo, 'CONSUMO_IMPLAUSIVEL', '0,1 km/l');
});

test('Combustíveis: S10 e S500 juntos; gasolina e etanol nunca no mesmo intervalo; Arla ignorado', () => {
  const s500 = intervalosDoVeiculo([ab(0, 100, true), ab(150, 50, false, { combustivel: 'DIESEL_S500' }), ab(300, 50, true)]);
  assert.strictEqual(s500[0].valido, true);
  const flex = intervalosDoVeiculo([
    ab(0, 40, true, { familia: 'GASOLINA' }), ab(200, 20, false, { familia: 'ETANOL' }), ab(400, 30, true, { familia: 'GASOLINA' }),
  ]);
  assert.strictEqual(flex[0].motivo, 'COMBUSTIVEL_MISTURADO');
  const arla = intervalosDoVeiculo([ab(0, 100, true), ab(100, 40, true, { familia: 'ARLA', combustivel: 'ARLA_32' }), ab(300, 100, true)]);
  assert.strictEqual(arla.length, 1);
  assert.strictEqual(arla[0].litros, 100, 'Arla não soma litros');
  assert.ok(!arla[0].abastecimentoIds.some(id => id.length && arla[0].referencia.id === id));
});

test('Sem intervalo válido: situação explica e somatório fica vazio', () => {
  const lista = [ab(500, 100, true), ab(400, 100, true)];
  const ints = intervalosDoVeiculo(lista);
  assert.strictEqual(situacaoConsumo(lista, ints), 'SEM_INTERVALO_VALIDO');
  const s = somarIntervalos(ints);
  assert.deepStrictEqual([s.distancia, s.kml, s.custoKm], [0, null, null]);
});

test('Baldes: dia, semana (segunda-feira) e mês no fuso de Brasília', () => {
  // 01/12/2026 00:30 em Brasília = 03:30 UTC
  const d = new Date('2026-12-01T03:30:00Z');
  assert.strictEqual(inicioDoBalde(d, 'dia').toISOString(), '2026-12-01T03:00:00.000Z');
  assert.strictEqual(inicioDoBalde(d, 'mes').toISOString(), '2026-12-01T03:00:00.000Z');
  assert.strictEqual(inicioDoBalde(d, 'semana').toISOString(), '2026-11-30T03:00:00.000Z', 'segunda-feira 30/11');
  // 23:30 de 30/11 em Brasília ainda é novembro
  assert.strictEqual(inicioDoBalde(new Date('2026-12-01T02:30:00Z'), 'mes').toISOString(), '2026-11-01T03:00:00.000Z');
  const p = lerPeriodo('2026-11-01', '2026-11-30')!;
  assert.strictEqual(baldesDoPeriodo(p.de, p.ate, 'dia').baldes.length, 30);
  assert.strictEqual(baldesDoPeriodo(p.de, p.ate, 'mes').baldes.length, 1);
  assert.strictEqual(baldesDoPeriodo(p.de, p.ate, 'semana').baldes[0].rotulo, 'sem. 26/10');
  const longo = lerPeriodo('2025-01-01', '2026-11-30')!;
  assert.strictEqual(baldesDoPeriodo(longo.de, longo.ate, 'dia').granularidade, 'semana', 'período longo sobe para semana');
});

test('Período: padrão de 90 dias; inválido ou maior que 2 anos é recusado', () => {
  const agora = new Date('2026-12-02T15:00:00Z');
  const p = lerPeriodo(undefined, undefined, agora)!;
  assert.strictEqual(Math.round((p.ate.getTime() - p.de.getTime()) / 86400_000), 90);
  assert.strictEqual(lerPeriodo('2026-12-10', '2026-12-01'), null);
  assert.strictEqual(lerPeriodo('2020-01-01', '2026-12-01'), null);
});

const failed = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? '✔' : '✘'} ${r.name}${r.ok ? '' : `\n    ${r.err}`}`);
console.log(`\n${results.length - failed.length}/${results.length} testes passaram`);
process.exit(failed.length ? 1 : 0);
