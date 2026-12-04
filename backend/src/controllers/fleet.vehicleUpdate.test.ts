/**
 * Testes unitários (sem banco) da edição de veículo na Gestão de Frota (PUT /fleet/vehicles/:id).
 * A KM só muda quando informada, e cada mudança gera um VehicleEvent tipo KM.
 *   npx ts-node --transpile-only src/controllers/fleet.vehicleUpdate.test.ts
 */
import assert from 'assert';
import { updateVehicleSchema, kmMudou } from './fleet.controller';

const results: [string, boolean, string?][] = [];
const test = (name: string, fn: () => void) => {
  try { fn(); results.push([name, true]); } catch (e: any) { results.push([name, false, e.message]); }
};

test('PUT sem kmAtual não inclui kmAtual nos dados (não zera a KM)', () => {
  const data = updateVehicleSchema.parse({ cor: 'Branco' });
  assert.ok(!('kmAtual' in data), `kmAtual não deveria estar presente: ${JSON.stringify(data)}`);
  assert.strictEqual(data.kmAtual, undefined);
});

test('PUT vazio não preenche kmAtual nem status', () => {
  const data = updateVehicleSchema.parse({});
  assert.strictEqual(data.kmAtual, undefined);
  assert.strictEqual(data.status, undefined);
});

test('PUT com kmAtual mantém o valor informado', () => {
  assert.strictEqual(updateVehicleSchema.parse({ kmAtual: 12345 }).kmAtual, 12345);
  assert.strictEqual(updateVehicleSchema.parse({ kmAtual: 0 }).kmAtual, 0);
});

test('PUT com kmAtual negativo ou fracionado é rejeitado', () => {
  assert.throws(() => updateVehicleSchema.parse({ kmAtual: -1 }));
  assert.throws(() => updateVehicleSchema.parse({ kmAtual: 10.5 }));
});

test('evento de KM só quando a KM foi informada e mudou', () => {
  assert.strictEqual(kmMudou(undefined, 5000), false);
  assert.strictEqual(kmMudou(5000, 5000), false);
  assert.strictEqual(kmMudou(6000, 5000), true);
  assert.strictEqual(kmMudou(0, 5000), true);
});

for (const [name, ok, msg] of results) console.log(`${ok ? 'OK  ' : 'FALHOU'} ${name}${msg ? ` — ${msg}` : ''}`);
const failed = results.filter(r => !r[1]).length;
console.log(`\n${results.length - failed}/${results.length} testes passaram`);
process.exit(failed ? 1 : 0);
