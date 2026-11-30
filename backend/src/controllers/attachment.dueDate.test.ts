import assert from 'node:assert';
import { parseDueDate } from './attachment.controller';

/** Vencimento do boleto: só 'AAAA-MM-DD' válido, gravado ao meio-dia UTC. */
const casos: [unknown, string | null][] = [
  ['2026-12-10', '2026-12-10T12:00:00.000Z'],
  [' 2027-01-31 ', '2027-01-31T12:00:00.000Z'],
  ['2026-02-30', null],
  ['10/12/2026', null],
  ['', null],
  [undefined, null],
  [20261210, null],
];

let ok = 0;
for (const [entrada, esperado] of casos) {
  const r = parseDueDate(entrada);
  assert.strictEqual(r ? r.toISOString() : null, esperado, `parseDueDate(${JSON.stringify(entrada)})`);
  // Mostra o mesmo dia no fuso do Brasil
  if (r) assert.strictEqual(r.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }).split('/').reverse().join('-'), esperado!.slice(0, 10));
  ok++;
}
console.log(`${ok}/${casos.length} testes de vencimento passaram`);
