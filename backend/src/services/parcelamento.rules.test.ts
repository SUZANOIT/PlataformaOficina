/**
 * Regras do Parcelamento Financeiro (sem banco):
 *   npx ts-node --transpile-only src/services/parcelamento.rules.test.ts
 */
import assert from 'node:assert';
import {
  alocarProporcional, buildCronograma, codigoParcelamento, condicaoPagamentoLabel, conferirCronograma, rotuloParcela, dateOnly, parcelaStatusFromReceivable, parseDueDate, resumoParcelas,
  situacaoParcela, statusParcelamento, toCents,
} from './parcelamento.rules';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log(`✔ ${name}`); };
const d = (s: string) => parseDueDate(s)!;
const somaCents = (l: { valor: number }[]) => l.reduce((s, x) => s + toCents(x.valor), 0);

t('Código do parcelamento', () => {
  assert.strictEqual(codigoParcelamento(1), 'PARC-00001');
  assert.strictEqual(codigoParcelamento(123456), 'PARC-123456');
});

t('Um orçamento em 3 parcelas: centavos na última e soma exata', () => {
  const c = buildCronograma([{ id: 'a', numeroOrcamento: 10, total: 100 }], 3, d('2027-01-10'));
  assert.deepStrictEqual(c.parcelas.map(p => p.valor), [33.33, 33.33, 33.34]);
  assert.strictEqual(c.total, 100);
  assert.strictEqual(somaCents(c.parcelas), 10000);
  assert.deepStrictEqual(c.parcelas.map(p => dateOnly(p.vencimento)), ['2027-01-10', '2027-02-10', '2027-03-10']);
});

t('Vários orçamentos: total = soma exata (sem erro de ponto flutuante)', () => {
  const quotes = [
    { id: 'a', numeroOrcamento: 12, total: 0.1 },
    { id: 'b', numeroOrcamento: 11, total: 0.2 },
    { id: 'c', numeroOrcamento: 13, total: 1234.57 },
  ];
  const c = buildCronograma(quotes, 7, d('2027-03-05'));
  assert.strictEqual(c.total, 1234.87);
  assert.strictEqual(somaCents(c.parcelas), 123487);
  // Cada orçamento recebe exatamente o seu valor, cada parcela é a soma das suas partes
  for (const q of quotes) {
    const alocado = c.parcelas.flatMap(p => p.alocacao).filter(a => a.quoteId === q.id).reduce((s, a) => s + toCents(a.valor), 0);
    assert.strictEqual(alocado, toCents(q.total), `orçamento ${q.numeroOrcamento}`);
  }
  for (const p of c.parcelas) assert.strictEqual(somaCents(p.alocacao), toCents(p.valor));
  // Toda parcela cobra todos os orçamentos (proporcional ao valor de cada um)
  for (const p of c.parcelas) assert.deepStrictEqual(p.alocacao.map(a => a.numeroOrcamento), [11, 12, 13]);
});

t('Divisão proporcional: 2 orçamentos iguais em 2 parcelas', () => {
  const c = buildCronograma([{ id: 'a', numeroOrcamento: 1, total: 1000 }, { id: 'b', numeroOrcamento: 2, total: 1000 }], 2, d('2027-01-10'));
  assert.deepStrictEqual(c.parcelas.map(p => p.alocacao.map(a => a.valor)), [[500, 500], [500, 500]]);
});

t('Divisão proporcional: somas exatas e sem valores negativos (1.000 casos aleatórios)', () => {
  let seed = 42;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let k = 0; k < 1000; k++) {
    const q = Array.from({ length: 1 + rnd(6) }, () => 1 + rnd(rnd(2) ? 500 : 2000000));
    const total = q.reduce((s, x) => s + x, 0);
    const n = 1 + rnd(Math.min(48, total));
    const base = Math.floor(total / n);
    const parc = Array.from({ length: n }, (_, i) => (i === n - 1 ? total - base * (n - 1) : base));
    const m = alocarProporcional(parc, q);
    m.forEach((row, i) => { assert.strictEqual(row.reduce((s, x) => s + x, 0), parc[i]); row.forEach(v => assert.ok(v >= 0)); });
    q.forEach((qc, j) => assert.strictEqual(m.reduce((s, row) => s + row[j], 0), qc));
  }
});

t('Último dia do mês: 31/01 -> 28/02 -> 31/03 -> 30/04', () => {
  const c = buildCronograma([{ id: 'a', numeroOrcamento: 1, total: 400 }], 4, d('2027-01-31'));
  assert.deepStrictEqual(c.parcelas.map(p => dateOnly(p.vencimento)), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
});

t('Ano bissexto: 31/01/2028 -> 29/02/2028; virada de ano', () => {
  const c = buildCronograma([{ id: 'a', numeroOrcamento: 1, total: 200 }], 2, d('2028-01-31'));
  assert.deepStrictEqual(c.parcelas.map(p => dateOnly(p.vencimento)), ['2028-01-31', '2028-02-29']);
  const v = buildCronograma([{ id: 'a', numeroOrcamento: 1, total: 300 }], 3, d('2027-11-30'));
  assert.deepStrictEqual(v.parcelas.map(p => dateOnly(p.vencimento)), ['2027-11-30', '2027-12-30', '2028-01-30']);
});

t('Parcela única e limites de quantidade', () => {
  const c = buildCronograma([{ id: 'a', numeroOrcamento: 1, total: 99.99 }], 1, d('2027-05-01'));
  assert.deepStrictEqual(c.parcelas.map(p => p.valor), [99.99]);
  assert.throws(() => buildCronograma([{ id: 'a', numeroOrcamento: 1, total: 100 }], 0, d('2027-05-01')));
  assert.throws(() => buildCronograma([{ id: 'a', numeroOrcamento: 1, total: 100 }], 49, d('2027-05-01')));
  assert.throws(() => buildCronograma([{ id: 'a', numeroOrcamento: 1, total: 0.02 }], 3, d('2027-05-01')));
});

t('Vencido é calculado: aguardando com vencimento anterior a hoje', () => {
  const today = '2027-02-10';
  assert.strictEqual(situacaoParcela({ status: 'AGUARDANDO', vencimento: d('2027-02-09') }, today), 'VENCIDO');
  assert.strictEqual(situacaoParcela({ status: 'AGUARDANDO', vencimento: d('2027-02-10') }, today), 'AGUARDANDO');
  assert.strictEqual(situacaoParcela({ status: 'PAGO', vencimento: d('2027-01-01') }, today), 'PAGO');
  assert.strictEqual(situacaoParcela({ status: 'CANCELADO', vencimento: d('2027-01-01') }, today), 'CANCELADO');
});

t('Status da parcela vem da conta a receber', () => {
  assert.strictEqual(parcelaStatusFromReceivable('RECEBIDA'), 'PAGO');
  assert.strictEqual(parcelaStatusFromReceivable('LIQUIDADO'), 'PAGO');
  assert.strictEqual(parcelaStatusFromReceivable('PENDENTE'), 'AGUARDANDO');
  assert.strictEqual(parcelaStatusFromReceivable('VENCIDA'), 'AGUARDANDO');
  assert.strictEqual(parcelaStatusFromReceivable('CANCELADA'), 'CANCELADO');
});

t('Concluído só quando todas as parcelas estão pagas; cancelado não muda', () => {
  assert.strictEqual(statusParcelamento('ATIVO', [{ status: 'PAGO' }, { status: 'AGUARDANDO' }]), 'ATIVO');
  assert.strictEqual(statusParcelamento('ATIVO', [{ status: 'PAGO' }, { status: 'PAGO' }]), 'CONCLUIDO');
  assert.strictEqual(statusParcelamento('CONCLUIDO', [{ status: 'PAGO' }, { status: 'AGUARDANDO' }]), 'ATIVO');
  assert.strictEqual(statusParcelamento('CANCELADO', [{ status: 'PAGO' }]), 'CANCELADO');
});

t('Resumo: pago, em aberto, vencido e próximo vencimento', () => {
  const r = resumoParcelas([
    { valor: 33.33, status: 'PAGO', vencimento: d('2027-01-10') },
    { valor: 33.33, status: 'AGUARDANDO', vencimento: d('2027-02-10') },
    { valor: 33.34, status: 'AGUARDANDO', vencimento: d('2027-03-10') },
  ], '2027-02-15');
  assert.deepStrictEqual([r.valorPago, r.valorEmAberto, r.valorVencido, r.parcelasPagas, r.parcelasVencidas], [33.33, 66.67, 33.33, 1, 1]);
  assert.strictEqual(dateOnly(r.proximoVencimento!), '2027-02-10');
});

t('Número da parcela com dois dígitos (01/05)', () => {
  assert.deepStrictEqual([rotuloParcela(1, 5), rotuloParcela(5, 5), rotuloParcela(12, 48)], ['01/05', '05/05', '12/48']);
});

t('Conferência de consistência antes de gravar', () => {
  const quotes = [{ id: 'a', numeroOrcamento: 1, total: 100 }, { id: 'b', numeroOrcamento: 2, total: 50.01 }];
  const c = buildCronograma(quotes, 3, d('2027-01-10'));
  assert.strictEqual(conferirCronograma(c, quotes, 3), null);
  assert.match(conferirCronograma(c, quotes, 4)!, /pedidas 4/);
  const somaErrada = { ...c, parcelas: c.parcelas.map((p, i) => (i === 2 ? { ...p, valor: p.valor + 0.01 } : p)) };
  assert.match(conferirCronograma(somaErrada, quotes, 3)!, /não confere/);
  assert.match(conferirCronograma(c, [{ id: 'a', numeroOrcamento: 1, total: 100 }, { id: 'b', numeroOrcamento: 2, total: 50 }], 3)!, /não confere/);
});

t('Condição do pagamento: 1 parcela é À vista, 2 ou mais é Parcelado', () => {
  assert.strictEqual(condicaoPagamentoLabel(1), 'À vista');
  assert.strictEqual(condicaoPagamentoLabel(0), 'À vista');
  assert.strictEqual(condicaoPagamentoLabel(2), 'Parcelado');
  assert.strictEqual(condicaoPagamentoLabel(12), 'Parcelado');
});

console.log(`\n${n} testes passaram.`);
