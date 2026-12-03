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
  alocacao: [], anexos: [], receivable: null,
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

t('Pagamento com 1 parcela aparece como "À vista" no portal', () => {
  assert.deepStrictEqual(statusPortal(pagamento(1)), ['À vista']);
});

t('Pagamento com 2 ou mais parcelas continua "Parcelado" no portal', () => {
  assert.deepStrictEqual(statusPortal(pagamento(2)), ['Parcelado']);
  assert.deepStrictEqual(statusPortal(pagamento(12)), ['Parcelado']);
});

t('Pagamento cancelado mostra o status real do orçamento; a oficina sempre vê o status real', () => {
  assert.deepStrictEqual(statusPortal(pagamento(1, 'CANCELADO')), ['Aprovado']);
  assert.deepStrictEqual(serializeParcelamento(pagamento(1), { today: '2027-01-15' }).orcamentos.map(o => o.status), ['Aprovado']);
});

t('Pagamento com todas as parcelas pagas: orçamento aparece "Pago" no portal', () => {
  const p = pagamento(1, 'CONCLUIDO');
  p.parcelas[0].status = 'PAGO';
  assert.deepStrictEqual(statusPortal(p), ['Pago']);
  // a oficina continua vendo o status real do orçamento
  assert.deepStrictEqual(serializeParcelamento(p, { today: '2027-01-15' }).orcamentos.map(o => o.status), ['Aprovado']);
});

t('Orçamento quitado pelas parcelas que o cobram, mesmo com o pagamento ainda ativo', () => {
  const p = pagamento(2);
  p.orcamentos.push({ valor: 100, quote: quote(11) });
  p.parcelas[0].alocacao = [{ quoteId: 'q10', numeroOrcamento: 10, valor: 100 }];
  p.parcelas[1].alocacao = [{ quoteId: 'q11', numeroOrcamento: 11, valor: 100 }];
  p.parcelas[0].status = 'PAGO';
  assert.deepStrictEqual(statusPortal(p), ['Pago', 'Parcelado']);
});

t('Parcela paga parcialmente não quita: 1 de 2 pagas continua "Parcelado"', () => {
  const p = pagamento(2);
  p.parcelas.forEach((x: any) => { x.alocacao = [{ quoteId: 'q10', numeroOrcamento: 10, valor: 50 }]; });
  p.parcelas[0].status = 'PAGO';
  assert.deepStrictEqual(statusPortal(p), ['Parcelado']);
});

console.log(`\n${n} testes passaram.`);
