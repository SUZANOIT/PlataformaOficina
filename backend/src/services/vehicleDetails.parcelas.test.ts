/**
 * Cockpit do veículo: parcelas de um Pagamento (Financeiro > Pagamento) com orçamentos de vários veículos.
 *   npx ts-node --transpile-only src/services/vehicleDetails.parcelas.test.ts
 */
import assert from 'node:assert';
import { buildVehicleSections } from './vehicleDetails.service';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log(`✔ ${name}`); };

// PARC-00001 de produção: #218 (FWU3B39) 5.418,00 + #222 2.770,20 + #223 5.785,00 em 3x de 4.657,73/74
const rec = (id: string, numero: number, valor: number, parcela: number, venc: string) => ({
  id, numeroRecebimento: numero, valor, status: 'PENDENTE', vencimento: new Date(venc), dataRecebimento: null,
  descricao: `Parcelamento PARC-00001 - Parcela ${parcela}/3 - Orç. #218, #222, #223 - MERCADAO DA CHAPA`, attachments: [],
  parcelamentoParcela: { numero: parcela, parcelamento: { numero: 1, quantidadeParcelas: 3, orcamentos: [218, 222, 223].map(numeroOrcamento => ({ quote: { numeroOrcamento } })) } },
});
const r72 = rec('r72', 72, 4657.73, 1, '2026-12-15');
const r73 = rec('r73', 73, 4657.73, 2, '2027-01-15');
const r74 = rec('r74', 74, 4657.74, 3, '2027-02-15');
const quote = (numeroOrcamento: number, links: [any, number][], status = 'Aguardando Pagamento') => ({
  id: `q${numeroOrcamento}`, numeroOrcamento, status, total: 0, items: [], financialReceivables: [], linkedPayables: [],
  linkedReceivables: links.map(([receivable, valorVinculado]) => ({ receivable, valorVinculado })),
});

const sp = (x: string) => x.replace(/\s/g, ' ');

t('Veículo mostra o valor da parcela do pagamento (soma dos orçamentos) e a parte do veículo na descrição', () => {
  const { financeiro } = buildVehicleSections({}, [quote(218, [[r72, 1806], [r73, 1806], [r74, 1806]])], 'portal');
  assert.deepStrictEqual(financeiro.map((f: any) => f.valor), [4657.74, 4657.73, 4657.73]);
  assert.deepStrictEqual(financeiro.map((f: any) => f.parteVeiculo), [1806, 1806, 1806]);
  assert.deepStrictEqual(financeiro.map((f: any) => f.titulo), [
    'Parcela 03/03 do pagamento PARC-00001',
    'Parcela 02/03 do pagamento PARC-00001',
    'Parcela 01/03 do pagamento PARC-00001',
  ]);
  assert.strictEqual(sp(financeiro[2].descricao), 'Orçamentos #218, #222, #223 · deste veículo: #218 (R$ 1.806,00)');
});

t('Dois orçamentos do mesmo veículo na mesma parcela: uma linha só, valor da parcela', () => {
  const { financeiro } = buildVehicleSections({}, [quote(222, [[r72, 923.4]]), quote(218, [[r72, 1806]])], 'portal');
  assert.strictEqual(financeiro.length, 1);
  assert.strictEqual(financeiro[0].valor, 4657.73);
  assert.strictEqual(financeiro[0].parteVeiculo, 2729.4);
  assert.strictEqual(sp(financeiro[0].descricao), 'Orçamentos #218, #222, #223 · deste veículo: #218, #222 (R$ 2.729,40)');
});

t('Todos os orçamentos no mesmo veículo: só a lista de orçamentos', () => {
  const { financeiro } = buildVehicleSections({}, [quote(218, [[r72, 1806]]), quote(222, [[r72, 923.4]]), quote(223, [[r72, 1928.33]])], 'admin');
  assert.strictEqual(financeiro.length, 1);
  assert.strictEqual(financeiro[0].valor, 4657.73);
  assert.strictEqual(financeiro[0].descricao, 'Orçamentos #218, #222, #223');
});

t('Conta a receber comum (sem pagamento) continua igual', () => {
  const comum = { id: 'c1', numeroRecebimento: 9, valor: 500, status: 'RECEBIDA', vencimento: new Date('2026-09-09'), dataRecebimento: null, descricao: 'Faturamento', attachments: [], parcelamentoParcela: null };
  const { financeiro } = buildVehicleSections({}, [quote(183, [[comum, 500]], 'Pago')], 'portal');
  assert.deepStrictEqual([financeiro[0].titulo, financeiro[0].numero, financeiro[0].descricao, financeiro[0].valor], [undefined, 9, 'Faturamento', 500]);
});

console.log(`\n${n} testes passaram.`);
