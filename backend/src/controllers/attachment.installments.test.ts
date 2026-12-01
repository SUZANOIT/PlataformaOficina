import assert from 'node:assert';
import { buildBoletoInstallments, parseDueDate } from './attachment.controller';
import { summarizeBoleto } from '../portalGestor/portalGestor.boletos';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log(`✔ ${name}`); };
const d = (s: string) => parseDueDate(s)!;
const day = (x: Date) => x.toISOString().slice(0, 10);

t('Parcela única = saldo inteiro', () => {
  const p = buildBoletoInstallments(1234.56, 1, d('2026-12-10'));
  assert.deepStrictEqual(p.map(x => [x.valor, day(x.vencimento)]), [[1234.56, '2026-12-10']]);
});

t('Centavos da divisão vão para a última parcela', () => {
  const p = buildBoletoInstallments(1000, 3, d('2026-12-10'));
  assert.deepStrictEqual(p.map(x => x.valor), [333.33, 333.33, 333.34]);
  assert.strictEqual(Math.round(p.reduce((s, x) => s + x.valor, 0) * 100), 100000);
});

t('Vencimentos mensais mantêm o dia (ou o último dia do mês)', () => {
  const p = buildBoletoInstallments(400, 4, d('2027-01-31'));
  assert.deepStrictEqual(p.map(x => day(x.vencimento)), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.deepStrictEqual(buildBoletoInstallments(100, 2, d('2026-12-15')).map(x => day(x.vencimento)), ['2026-12-15', '2027-01-15']);
});

const now = new Date('2027-01-20T12:00:00Z');
const parcela = (valor: number, venc: string, status = 'PENDENTE', receb: string | null = null) =>
  ({ valor, vencimento: d(venc), status, dataRecebimento: receb ? d(receb) : null });

t('Situação: vencido quando alguma parcela em aberto passou do vencimento', () => {
  const r = summarizeBoleto({ valor: 300, vencimento: d('2026-12-10') },
    [parcela(100, '2027-02-10'), parcela(100, '2026-12-10', 'RECEBIDA', '2026-12-09'), parcela(100, '2027-01-10')], now);
  assert.strictEqual(r.situacao, 'VENCIDO');
  assert.strictEqual(r.parcelasPagas, 1);
  assert.strictEqual(r.valorEmAberto, 200);
  assert.strictEqual(r.valorVencido, 100);
  assert.strictEqual(day(r.vencimento as Date), '2027-01-10');
  assert.deepStrictEqual(r.parcelas.map(p => p.numero), [1, 2, 3]);
});

t('Situação: pago quando todas as parcelas ativas foram recebidas', () => {
  const r = summarizeBoleto({ valor: 200, vencimento: null },
    [parcela(100, '2026-12-10', 'RECEBIDA', '2026-12-10'), parcela(100, '2027-01-10', 'RECEBIDA', '2027-01-11'), parcela(50, '2027-02-10', 'CANCELADA')], now);
  assert.strictEqual(r.situacao, 'PAGO');
  assert.strictEqual(r.valor, 200);
  assert.strictEqual(day(r.dataPagamento as Date), '2027-01-11');
});

t('Situação: cancelado quando todas as parcelas foram canceladas', () => {
  assert.strictEqual(summarizeBoleto({ valor: 100, vencimento: null }, [parcela(100, '2027-03-10', 'CANCELADA')], now).situacao, 'CANCELADO');
});

t('Boleto antigo sem conta a receber usa valor e vencimento do anexo', () => {
  const r = summarizeBoleto({ valor: 80, vencimento: d('2027-01-05') }, [], now);
  assert.strictEqual(r.situacao, 'VENCIDO');
  assert.strictEqual(r.valorVencido, 80);
});

console.log(`${n}/7 testes de parcelas passaram`);

// ---------------- Boleto com várias OS ----------------
import { allocateBoletoInstallments } from './attachment.controller';
let m = 0;
const t2 = (name: string, fn: () => void) => { fn(); m++; console.log(`✔ ${name}`); };
const somaPorOs = (links: { quoteId: string; valor: number }[][]) => links.flat().reduce<Record<string, number>>((acc, l) => {
  acc[l.quoteId] = Math.round(((acc[l.quoteId] || 0) + l.valor) * 100) / 100; return acc;
}, {});

t2('Duas OS em 3 parcelas: parcelas quitam as OS em ordem, centavos exatos', () => {
  const parcelas = buildBoletoInstallments(1500, 3, d('2026-12-10')); // 500 x 3
  const links = allocateBoletoInstallments(parcelas, [{ quoteId: 'A', saldo: 700 }, { quoteId: 'B', saldo: 800 }]);
  assert.deepStrictEqual(links, [
    [{ quoteId: 'A', valor: 500 }],
    [{ quoteId: 'A', valor: 200 }, { quoteId: 'B', valor: 300 }],
    [{ quoteId: 'B', valor: 500 }],
  ]);
});

t2('Boleto menor que a soma: nenhuma OS passa do saldo', () => {
  const parcelas = buildBoletoInstallments(1000, 3, d('2026-12-10'));
  const links = allocateBoletoInstallments(parcelas, [{ quoteId: 'A', saldo: 700 }, { quoteId: 'B', saldo: 800 }]);
  assert.deepStrictEqual(somaPorOs(links), { A: 700, B: 300 });
  links.forEach((l, i) => assert.ok(Math.round(l.reduce((s, x) => s + x.valor, 0) * 100) <= Math.round(parcelas[i].valor * 100)));
});

t2('Boleto maior que a soma (juros): excedente fica sem vínculo com OS', () => {
  const parcelas = buildBoletoInstallments(1100, 2, d('2026-12-10'));
  const links = allocateBoletoInstallments(parcelas, [{ quoteId: 'A', saldo: 333.33 }, { quoteId: 'B', saldo: 666.67 }]);
  assert.deepStrictEqual(somaPorOs(links), { A: 333.33, B: 666.67 });
  assert.strictEqual(Math.round(links[1].reduce((s, x) => s + x.valor, 0) * 100), 45000);
});

t2('OS sem saldo não recebe vínculo', () => {
  const links = allocateBoletoInstallments(buildBoletoInstallments(100, 1, d('2026-12-10')), [{ quoteId: 'A', saldo: 0 }, { quoteId: 'B', saldo: 100 }]);
  assert.deepStrictEqual(links, [[{ quoteId: 'B', valor: 100 }]]);
});

console.log(`${m}/4 testes de boleto com várias OS passaram`);
