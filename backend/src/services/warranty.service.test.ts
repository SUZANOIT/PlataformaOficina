import assert from 'node:assert';
import { computeWarranty, GARANTIA_DIAS, withWarranty } from './warranty.service';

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

t('Parcelamento: garantia começa na geração das parcelas, sem a OS estar Paga', () => {
  const g = computeWarranty({ status: 'Aprovado', dataPagamento: null, parcelamentoInicio: new Date('2027-01-10T15:00:00Z') }, now);
  assert.deepStrictEqual([g.status, g.origem, g.inicio, g.termino, g.diasRestantes], ['ATIVA', 'PARCELAMENTO', '2027-01-10', '2027-04-10', 80]);
});

t('Parcelada e depois Paga: vale a data do parcelamento (não reinicia)', () => {
  const g = computeWarranty({ status: 'Pago', dataPagamento: new Date('2027-01-18T15:00:00Z'), parcelamentoInicio: new Date('2027-01-10T15:00:00Z') }, now);
  assert.deepStrictEqual([g.origem, g.inicio], ['PARCELAMENTO', '2027-01-10']);
  const antes = computeWarranty({ status: 'Pago', dataPagamento: new Date('2027-01-05T15:00:00Z'), parcelamentoInicio: new Date('2027-01-10T15:00:00Z') }, now);
  assert.deepStrictEqual([antes.origem, antes.inicio], ['PAGAMENTO', '2027-01-05']);
});

t('OS cancelada não tem garantia mesmo parcelada; sem parcelamento ativo aguarda pagamento', () => {
  assert.strictEqual(computeWarranty({ status: 'Cancelado', parcelamentoInicio: new Date('2027-01-10T15:00:00Z') }, now).status, 'SEM_GARANTIA');
  assert.strictEqual(computeWarranty({ status: 'Aprovado', parcelamentoInicio: null }, now).status, 'AGUARDANDO_PAGAMENTO');
});

t('withWarranty usa o parcelamento lido do banco e não devolve o campo', () => {
  const r: any = withWarranty({ id: 'x', status: 'Aprovado', dataPagamento: null, parcelamentos: [{ createdAt: new Date('2027-01-10T15:00:00Z') }] }, now);
  assert.strictEqual(r.garantiaInfo.origem, 'PARCELAMENTO');
  assert.ok(!('parcelamentos' in r));
  assert.strictEqual(withWarranty({ status: 'Aprovado', parcelamentos: [] }, now).garantiaInfo.status, 'AGUARDANDO_PAGAMENTO');
});

console.log(`${n} testes de garantia passaram`);
