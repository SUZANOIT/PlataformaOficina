/**
 * Cockpit do veículo: parcelas de um Pagamento (Financeiro > Pagamento) com orçamentos de vários veículos.
 *   npx ts-node --transpile-only src/services/vehicleDetails.parcelas.test.ts
 */
import assert from 'node:assert';
import { buildVehicleSections } from './vehicleDetails.service';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log(`✔ ${name}`); };

// PAG-00001 (antigo PARC-00001) de produção: #218 (FWU3B39) 5.418,00 + #222 2.770,20 + #223 5.785,00 em 3x de 4.657,73/74
const rec = (id: string, numero: number, valor: number, parcela: number, venc: string) => ({
  id, numeroRecebimento: numero, valor, status: 'PENDENTE', vencimento: new Date(venc), dataRecebimento: null,
  descricao: `Parcelamento PARC-00001 - Parcela ${parcela}/3 - Orç. #218, #222, #223 - MERCADAO DA CHAPA`, attachments: [],
  parcelamentoParcela: { numero: parcela, parcelamento: { numero: 1, quantidadeParcelas: 3 } },
});
const r72 = rec('r72', 72, 4657.73, 1, '2026-12-15');
const r73 = rec('r73', 73, 4657.73, 2, '2027-01-15');
const r74 = rec('r74', 74, 4657.74, 3, '2027-02-15');
const quote = (numeroOrcamento: number, links: [any, number][], status = 'Aguardando Pagamento') => ({
  id: `q${numeroOrcamento}`, numeroOrcamento, status, total: 0, items: [], financialReceivables: [], linkedPayables: [],
  linkedReceivables: links.map(([receivable, valorVinculado]) => ({ receivable, valorVinculado })),
});

t('DRE do veículo: uma linha com o valor da OS, não as parcelas do pagamento', () => {
  const { financeiro } = buildVehicleSections({}, [quote(218, [[r72, 1806], [r73, 1806], [r74, 1806]])], 'portal');
  assert.strictEqual(financeiro.length, 1);
  const os = financeiro[0];
  assert.deepStrictEqual([os.titulo, os.numero, os.valor, os.status], ['OS #218', 218, 5418, 'PENDENTE']);
  assert.strictEqual(os.descricao, 'Pagamento PAG-00001 em 3 parcelas · 0 de 3 pagas');
  assert.strictEqual(new Date(os.vencimento).toISOString().slice(0, 10), '2026-12-15', 'próximo vencimento em aberto');
});

t('Parcela paga: continua o valor da OS, andamento e próximo vencimento mudam; tudo pago vira Recebida', () => {
  const pago = (r: any, d: string) => ({ ...r, status: 'RECEBIDA', dataRecebimento: new Date(d) });
  let { financeiro } = buildVehicleSections({}, [quote(218, [[pago(r72, '2026-12-15'), 1806], [r73, 1806], [r74, 1806]])], 'portal');
  assert.deepStrictEqual([financeiro[0].valor, financeiro[0].descricao, financeiro[0].status], [5418, 'Pagamento PAG-00001 em 3 parcelas · 1 de 3 paga', 'PENDENTE']);
  assert.strictEqual(new Date(financeiro[0].vencimento).toISOString().slice(0, 10), '2027-01-15');
  ({ financeiro } = buildVehicleSections({}, [quote(218, [[pago(r72, '2026-12-15'), 1806], [pago(r73, '2027-01-15'), 1806], [pago(r74, '2027-02-14'), 1806]])], 'portal'));
  assert.deepStrictEqual([financeiro[0].valor, financeiro[0].status], [5418, 'RECEBIDA']);
  assert.strictEqual(new Date(financeiro[0].dataLiquidacao).toISOString().slice(0, 10), '2027-02-14');
});

t('Duas OS do mesmo veículo no mesmo pagamento: uma linha por OS, cada uma com o seu valor', () => {
  const { financeiro } = buildVehicleSections({}, [quote(222, [[r72, 923.4], [r73, 923.4], [r74, 923.4]]), quote(218, [[r72, 1806], [r73, 1806], [r74, 1806]])], 'admin');
  assert.deepStrictEqual(financeiro.map((f: any) => [f.titulo, f.valor]).sort(), [['OS #218', 5418], ['OS #222', 2770.2]]);
});

t('Pagamento cancelado (contas canceladas) não aparece', () => {
  const canc = (r: any) => ({ ...r, status: 'CANCELADA' });
  const { financeiro } = buildVehicleSections({}, [quote(218, [[canc(r72), 1806], [canc(r73), 1806], [canc(r74), 1806]])], 'portal');
  assert.strictEqual(financeiro.length, 0);
});

t('Conta a receber comum (sem pagamento) continua igual', () => {
  const comum = { id: 'c1', numeroRecebimento: 9, valor: 500, status: 'RECEBIDA', vencimento: new Date('2026-09-09'), dataRecebimento: null, descricao: 'Faturamento', attachments: [], parcelamentoParcela: null };
  const { financeiro } = buildVehicleSections({}, [quote(183, [[comum, 500]], 'Pago')], 'portal');
  assert.deepStrictEqual([financeiro[0].titulo, financeiro[0].numero, financeiro[0].descricao, financeiro[0].valor], [undefined, 9, 'Faturamento', 500]);
});

console.log(`\n${n} testes passaram.`);
