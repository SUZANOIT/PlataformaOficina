/**
 * Formatação do pagamento para o Portal do Cliente (sem banco):
 *   npx ts-node --transpile-only src/services/parcelamento.serialize.test.ts
 */
import assert from 'node:assert';
import { serializeParcelamento } from './parcelamento.service';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log(`✔ ${name}`); };

const quote = (numero: number) => ({
  id: `q${numero}`, numeroOrcamento: numero, total: 100, status: 'Aprovado', createdAt: new Date('2027-01-01T12:00:00Z'),
  clientId: 'c', companyId: 'co', veiculoPlaca: 'AAA1A11', veiculoMarca: 'VW', veiculoModelo: 'Gol', veiculoPrefixo: null,
});

const parcela = (numero: number) => ({
  id: `p${numero}`, numero, valor: 100, vencimento: new Date('2027-02-10T12:00:00Z'), status: 'AGUARDANDO', dataPagamento: null,
  alocacao: [] as any[], anexos: [], receivable: null,
});

function pagamento(quantidadeParcelas: number, status = 'ATIVO') {
  return {
    id: 'parc', numero: 1, status, modalidade: 'PIX', modalidadeDescricao: null, valorTotal: 100 * quantidadeParcelas,
    quantidadeParcelas, dataPrimeiraParcela: new Date('2027-02-10T12:00:00Z'), observacoes: null,
    createdAt: new Date('2027-01-02T12:00:00Z'), concluidoEm: null, canceladoEm: null, motivoCancelamento: null,
    criadoPorNome: 'Admin', canceladoPorNome: null,
    client: { id: 'c', nome: 'Cliente', empresa: null, cnpj: null },
    orcamentos: [{ valor: 100, quote: quote(10) }],
    parcelas: Array.from({ length: quantidadeParcelas }, (_, i) => parcela(i + 1)),
  } as any;
}

const statusPortal = (p: any) => serializeParcelamento(p, { portal: true, today: '2027-01-15' }).orcamentos.map(o => o.status);
const statusOficina = (p: any) => serializeParcelamento(p, { today: '2027-01-15' }).orcamentos.map(o => o.status);

t('Pagamento em aberto: orçamento aparece "Parcelado" no portal', () => {
  assert.deepStrictEqual(statusPortal(pagamento(2)), ['Parcelado']);
});

t('Pagamento concluído: orçamento aparece "Pago" no portal; a oficina vê o status real', () => {
  const p = pagamento(1, 'CONCLUIDO');
  p.parcelas[0].status = 'PAGO';
  assert.deepStrictEqual(statusPortal(p), ['Pago']);
  assert.deepStrictEqual(statusOficina(p), ['Aprovado']);
});

t('Orçamento quitado pelas parcelas que o cobram, mesmo com o pagamento ainda ativo', () => {
  const p = pagamento(2);
  p.orcamentos.push({ valor: 100, quote: quote(11) });
  p.parcelas[0].alocacao = [{ quoteId: 'q10', numeroOrcamento: 10, valor: 100 }];
  p.parcelas[1].alocacao = [{ quoteId: 'q11', numeroOrcamento: 11, valor: 100 }];
  p.parcelas[0].status = 'PAGO';
  assert.deepStrictEqual(statusPortal(p), ['Pago', 'Parcelado']);
});

t('1 de 2 parcelas pagas não quita o orçamento', () => {
  const p = pagamento(2);
  p.parcelas.forEach((x: any) => { x.alocacao = [{ quoteId: 'q10', numeroOrcamento: 10, valor: 50 }]; });
  p.parcelas[0].status = 'PAGO';
  assert.deepStrictEqual(statusPortal(p), ['Parcelado']);
});

t('Pagamento cancelado mostra o status real do orçamento', () => {
  assert.deepStrictEqual(statusPortal(pagamento(1, 'CANCELADO')), ['Aprovado']);
});

console.log(`\n${n} testes passaram.`);
