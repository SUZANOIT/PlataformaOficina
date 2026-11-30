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
