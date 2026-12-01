import assert from 'node:assert';
import { computeWarranty, GARANTIA_DIAS } from './warranty.service';

/** Garantia da OS: cenários do sistema da oficina e do Portal do Cliente (mesma função). */
let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log(`✔ ${name}`); };
// "Agora" fixo: 20/01/2027 10:00 em São Paulo
const now = new Date('2027-01-20T13:00:00Z');
const pago = (iso: string) => ({ status: 'Pago', dataPagamento: new Date(iso) });

t('Prazo fixo de 90 dias', () => assert.strictEqual(GARANTIA_DIAS, 90));

t('Garantia ativa: início, término e dias restantes', () => {
  const g = computeWarranty(pago('2027-01-05T15:00:00Z'), now);
  assert.deepStrictEqual([g.status, g.inicio, g.termino, g.diasRestantes, g.proximaDoVencimento], ['ATIVA', '2027-01-05', '2027-04-05', 75, false]);
  assert.strictEqual(g.descricao, 'Garantia de 75 dias restantes');
});

t('Paga hoje: 90 dias restantes', () => {
  const g = computeWarranty(pago('2027-01-20T12:00:00Z'), now);
  assert.strictEqual(g.diasRestantes, 90);
  assert.strictEqual(g.descricao, 'Garantia de 90 dias restantes');
});

t('Próxima do vencimento (≤ 15 dias): 10 dias restantes', () => {
  const g = computeWarranty(pago('2026-10-31T15:00:00Z'), now); // término 29/01/2027
  assert.deepStrictEqual([g.status, g.termino, g.diasRestantes, g.proximaDoVencimento], ['ATIVA', '2027-01-29', 9, true]);
  const g10 = computeWarranty(pago('2026-11-01T15:00:00Z'), now);
  assert.strictEqual(g10.descricao, 'Garantia de 10 dias restantes');
});

t('Último dia e expirada', () => {
  assert.strictEqual(computeWarranty(pago('2026-10-22T15:00:00Z'), now).descricao, 'Garantia termina hoje');
  const g = computeWarranty(pago('2026-10-21T15:00:00Z'), now);
  assert.deepStrictEqual([g.status, g.diasRestantes, g.descricao], ['EXPIRADA', 0, 'Garantia expirada']);
});

t('Pagamento à noite conta no dia de São Paulo (não no dia UTC)', () => {
  // 22:30 em SP de 05/01 = 01:30 UTC de 06/01
  assert.strictEqual(computeWarranty(pago('2027-01-06T01:30:00Z'), now).inicio, '2027-01-05');
});

t('OS não paga: aguardando pagamento', () => {
  for (const status of ['Aprovado', 'Aguardando Pagamento', 'Parcialmente Pago', 'Emitir Nota Fiscal', 'Aguardando Aprovação']) {
    const g = computeWarranty({ status, dataPagamento: null }, now);
    assert.deepStrictEqual([g.status, g.inicio, g.descricao], ['AGUARDANDO_PAGAMENTO', null, 'Aguardando pagamento – garantia ainda não iniciada']);
  }
  // Status "Pago" sem data gravada (não deveria ocorrer com o gatilho) também aguarda
  assert.strictEqual(computeWarranty({ status: 'Pago', dataPagamento: null }, now).status, 'AGUARDANDO_PAGAMENTO');
});

t('OS cancelada: sem garantia', () => {
  assert.strictEqual(computeWarranty({ status: 'Cancelado', dataPagamento: null }, now).status, 'SEM_GARANTIA');
});

console.log(`${n}/8 testes de garantia passaram`);
