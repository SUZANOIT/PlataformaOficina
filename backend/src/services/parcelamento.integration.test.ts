/**
 * Teste de integração do Parcelamento Financeiro (HTTP + banco). O armazenamento de
 * arquivos é simulado em memória. Exige um banco de TESTE explicitamente sinalizado:
 *
 *   PARCELAMENTO_TEST_DB=1 DATABASE_URL=postgresql://... npx ts-node --transpile-only src/services/parcelamento.integration.test.ts
 */
import assert from 'assert';
import { AddressInfo } from 'net';
import jwt from 'jsonwebtoken';

if (process.env.PARCELAMENTO_TEST_DB !== '1') {
  console.error('Defina PARCELAMENTO_TEST_DB=1 e um DATABASE_URL de teste para executar.');
  process.exit(1);
}
process.env.JWT_SECRET = process.env.JWT_SECRET || 'parcelamento-test-secret';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { app } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { basePrisma: db } = require('../lib/prisma');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const svc = require('./parcelamento.service');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { todaySaoPaulo } = require('./parcelamento.rules');

// Armazenamento simulado
const stored = new Map<string, { name: string; size: number }>();
let seq = 0;
const memStorage = {
  async upload(file: any, clientId: string, pasta: string) {
    const key = `clientes/${clientId}/boletos/${pasta}/${++seq}-${file.originalname}`;
    stored.set(key, { name: file.originalname, size: file.size });
    return { bucket: 'test', key, contentType: file.mimetype, size: file.size, etag: 'e' };
  },
  async remove(key: string) { stored.delete(key); },
  async downloadUrl(key: string) {
    if (!stored.has(key)) throw new svc.ParcelamentoError(404, 'Arquivo do boleto indisponível no armazenamento.');
    return `https://storage.test/${key}?sig=1`;
  },
};
svc.setParcelamentoStorage(memStorage);

const SFX = Math.random().toString(36).slice(2, 8);
let base = '';
const results: { name: string; ok: boolean; err?: string }[] = [];

async function http(method: string, path: string, token?: string, body?: any) {
  const isForm = body instanceof FormData;
  const r = await fetch(base + path, {
    method,
    headers: { ...(isForm ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const text = await r.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, body: json };
}

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (e: any) {
    results.push({ name, ok: false, err: e?.stack || e?.message || String(e) });
  }
}

const pdf = (name: string) => new File([Buffer.from(`%PDF-1.4\n% boleto ${name}\n%%EOF`)], name, { type: 'application/pdf' });
const addDays = (iso: string, days: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);

async function main() {
  const server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const today = todaySaoPaulo();

  // ---------------- Seed ----------------
  const compA = await db.company.create({ data: { razaoSocial: `Oficina A ${SFX}`, cnpj: `PA${SFX}`, cnpjSemMascara: `PA${SFX}` } });
  const compB = await db.company.create({ data: { razaoSocial: `Oficina B ${SFX}`, cnpj: `PB${SFX}`, cnpjSemMascara: `PB${SFX}` } });
  const mkUser = (data: any) => db.user.create({ data: { password: 'x', status: 'ATIVO', ...data, email: `${data.name.replace(/\W/g, '').toLowerCase()}.${SFX}@t.local` } });
  const adminA = await mkUser({ name: 'Admin A', roleAdmin: true, companyId: compA.id });
  const receberA = await mkUser({ name: 'Receber A', roleContasReceber: true, companyId: compA.id });
  const pagarA = await mkUser({ name: 'Pagar A', roleContasPagar: true, companyId: compA.id });
  const adminB = await mkUser({ name: 'Admin B', roleAdmin: true, companyId: compB.id });
  const tok = (u: any, extra: any = {}) => jwt.sign({ ...extra, id: u.id, tv: 0 }, process.env.JWT_SECRET!, { expiresIn: '1h' });

  const clientX = await db.client.create({ data: { nome: 'Transportes X', empresa: 'Transportes X LTDA', cnpj: '11.222.333/0001-44', companyId: compA.id } });
  const clientY = await db.client.create({ data: { nome: 'Logística Y', cnpj: '55666777000188', companyId: compA.id } });
  const clientB = await db.client.create({ data: { nome: 'Cliente B', companyId: compB.id } });
  const portalX = await mkUser({ name: 'Gestor X', role: 'GESTOR_FROTA', companyId: compA.id, clientId: clientX.id });
  const portalY = await mkUser({ name: 'Gestor Y', role: 'GESTOR_FROTA', companyId: compA.id, clientId: clientY.id });

  const mkQuote = (companyId: string, clientId: string, total: number, status = 'Aprovado', placa = 'ABC1D23') => db.quote.create({
    data: { companyId, clientId, condicaoPagamento: 'À vista', validade: '7 dias', subtotal: total, total, status, veiculoPlaca: placa, veiculoMarca: 'VW', veiculoModelo: 'Delivery' },
  });
  const q1 = await mkQuote(compA.id, clientX.id, 1000, 'Aprovado', 'AAA1A11');
  const q2 = await mkQuote(compA.id, clientX.id, 500.5, 'Aguardando Pagamento', 'BBB2B22');
  const q3 = await mkQuote(compA.id, clientX.id, 0.01 + 99.99, 'Emitir Nota Fiscal');
  const qPago = await mkQuote(compA.id, clientX.id, 300, 'Pago');
  const qComLancamento = await mkQuote(compA.id, clientX.id, 800, 'Aprovado');
  const qY = await mkQuote(compA.id, clientY.id, 700, 'Aprovado');
  const qY2 = await mkQuote(compA.id, clientY.id, 1000, 'Aprovado');
  const qB = await mkQuote(compB.id, clientB.id, 900, 'Aprovado');
  await db.financialReceivable.create({ data: {
    companyId: compA.id, cliente: 'Transportes X', categoria: 'Serviços', descricao: 'Lançamento manual', valor: 200,
    dataEmissao: new Date(), vencimento: new Date(), formaRecebimento: 'PIX', responsavel: 'x', quoteId: qComLancamento.id,
  } });

  const A = tok(adminA);
  const R = tok(receberA);
  let parc1: any = null; // q1 + q2, boleto, 3 parcelas
  let parcY: any = null; // qY, PIX, 2 parcelas (1ª vencida)

  await test('Permissão: só admin ou Contas a Receber; portal e outra oficina não acessam', async () => {
    assert.strictEqual((await http('GET', '/financial/parcelamentos', tok(pagarA))).status, 403);
    assert.strictEqual((await http('GET', '/financial/parcelamentos', R)).status, 200);
    assert.strictEqual((await http('GET', '/financial/parcelamentos', tok(portalX))).status, 403);
    const r = await http('GET', `/financial/parcelamentos/orcamentos-disponiveis?clientId=${clientX.id}`, tok(adminB));
    assert.strictEqual(r.status, 404);
  });

  await test('Orçamentos disponíveis: sem pagos; com lançamento aparece desabilitado', async () => {
    const r = await http('GET', `/financial/parcelamentos/orcamentos-disponiveis?clientId=${clientX.id}`, A);
    assert.strictEqual(r.status, 200);
    const ids = r.body.map((q: any) => q.id);
    assert.ok(!ids.includes(qPago.id), 'orçamento pago não aparece');
    assert.ok(!ids.includes(qY.id), 'orçamento de outro cliente não aparece');
    const lanc = r.body.find((q: any) => q.id === qComLancamento.id);
    assert.strictEqual(lanc.elegivel, false);
    assert.match(lanc.motivo, /Contas a Receber/);
    assert.ok(r.body.find((q: any) => q.id === q1.id).elegivel);
  });

  await test('Recusa: orçamento pago, clientes misturados, com lançamento, sem modalidade, boleto em PIX', async () => {
    const baseBody = { clientId: clientX.id, modalidade: 'PIX', quantidadeParcelas: 2, dataPrimeiraParcela: addDays(today, 10) };
    let r = await http('POST', '/financial/parcelamentos', A, { ...baseBody, quoteIds: [qPago.id] });
    assert.strictEqual(r.status, 400); assert.strictEqual(r.body.code, 'ORCAMENTO_PAGO');
    r = await http('POST', '/financial/parcelamentos', A, { ...baseBody, quoteIds: [q1.id, qY.id] });
    assert.strictEqual(r.status, 400); assert.strictEqual(r.body.code, 'CLIENTE_DIFERENTE');
    r = await http('POST', '/financial/parcelamentos', A, { ...baseBody, quoteIds: [qComLancamento.id] });
    assert.strictEqual(r.status, 409); assert.strictEqual(r.body.code, 'ORCAMENTO_COM_LANCAMENTO');
    r = await http('POST', '/financial/parcelamentos', A, { ...baseBody, modalidade: '', quoteIds: [q1.id] });
    assert.strictEqual(r.status, 400);
    r = await http('POST', '/financial/parcelamentos', A, { ...baseBody, quoteIds: [qB.id] });
    assert.strictEqual(r.status, 404, 'orçamento de outra oficina');
    const fd = new FormData();
    fd.append('dados', JSON.stringify({ ...baseBody, quoteIds: [q1.id] }));
    fd.append('boleto_1', pdf('b1.pdf'));
    r = await http('POST', '/financial/parcelamentos', A, fd);
    assert.strictEqual(r.status, 400);
    const fd2 = new FormData();
    fd2.append('dados', JSON.stringify({ ...baseBody, modalidade: 'BOLETO', quoteIds: [q1.id] }));
    fd2.append('boleto_1', new File([Buffer.from('não é pdf')], 'falso.pdf', { type: 'application/pdf' }));
    r = await http('POST', '/financial/parcelamentos', A, fd2);
    assert.strictEqual(r.status, 400); assert.strictEqual(r.body.code, 'BOLETO_PDF');
    assert.strictEqual(await db.parcelamento.count({ where: { companyId: compA.id } }), 0);
    assert.strictEqual(stored.size, 0, 'nenhum arquivo órfão');
  });

  await test('Cria parcelamento com vários orçamentos, boleto e 31 -> fim do mês', async () => {
    const fd = new FormData();
    fd.append('dados', JSON.stringify({
      clientId: clientX.id, quoteIds: [q2.id, q1.id], modalidade: 'BOLETO', quantidadeParcelas: 3,
      dataPrimeiraParcela: '2099-01-31', observacoes: 'Acordo comercial',
    }));
    fd.append('boleto_1', pdf('boleto-parcela-1.pdf'));
    fd.append('boleto_3', pdf('boleto-parcela-3.pdf'));
    const r = await http('POST', '/financial/parcelamentos', R, fd);
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    parc1 = r.body;
    assert.match(parc1.codigo, /^PAG-\d{5,}$/);
    assert.strictEqual(parc1.valorTotal, 1500.5);
    assert.deepStrictEqual(parc1.parcelas.map((p: any) => p.valor), [500.16, 500.16, 500.18]);
    assert.deepStrictEqual(parc1.parcelas.map((p: any) => p.vencimento.slice(0, 10)), ['2099-01-31', '2099-02-28', '2099-03-31']);
    assert.deepStrictEqual(parc1.parcelas.map((p: any) => !!p.boleto), [true, false, true]);
    assert.ok(parc1.parcelas.every((p: any) => p.status === 'AGUARDANDO'));
    assert.strictEqual(parc1.status, 'ATIVO');
    assert.strictEqual(parc1.cliente.documento, '11.222.333/0001-44');
    // Orçamentos sem alteração de valor/status
    const [a, b] = await Promise.all([db.quote.findUnique({ where: { id: q1.id } }), db.quote.findUnique({ where: { id: q2.id } })]);
    assert.deepStrictEqual([a.total, a.status, b.total, b.status], [1000, 'Aprovado', 500.5, 'Aguardando Pagamento']);
    // Uma conta a receber por parcela, vinculada aos orçamentos (soma = valor do orçamento)
    const recs = await db.financialReceivable.findMany({ where: { origem_tipo: 'PARCELAMENTO', origem_id: parc1.id }, include: { linkedQuotes: true } });
    assert.strictEqual(recs.length, 3);
    assert.ok(recs.every((x: any) => x.formaRecebimento === 'Boleto' && x.status === 'PENDENTE' && x.quoteId === null));
    const vinc = (qid: string) => Math.round(recs.flatMap((x: any) => x.linkedQuotes).filter((l: any) => l.quoteId === qid).reduce((s: number, l: any) => s + l.valorVinculado, 0) * 100);
    assert.strictEqual(vinc(q1.id), 100000);
    assert.strictEqual(vinc(q2.id), 50050);
    const hist = await db.quoteHistory.findMany({ where: { quoteId: q1.id, action: 'PARCELAMENTO_VINCULADO' } });
    assert.strictEqual(hist.length, 1);
    assert.strictEqual(stored.size, 2);
  });

  await test('Orçamento já parcelado é recusado e some da lista de disponíveis', async () => {
    const r = await http('POST', '/financial/parcelamentos', A, { clientId: clientX.id, quoteIds: [q1.id, q3.id], modalidade: 'PIX', quantidadeParcelas: 1, dataPrimeiraParcela: addDays(today, 5) });
    assert.strictEqual(r.status, 409); assert.strictEqual(r.body.code, 'ORCAMENTO_JA_PARCELADO');
    const disp = await http('GET', `/financial/parcelamentos/orcamentos-disponiveis?clientId=${clientX.id}`, A);
    const ids = disp.body.map((q: any) => q.id);
    assert.ok(!ids.includes(q1.id) && !ids.includes(q2.id) && ids.includes(q3.id));
  });

  await test('Banco impede o mesmo orçamento em dois parcelamentos ativos', async () => {
    const other = await db.parcelamento.create({ data: { companyId: compA.id, clientId: clientX.id, modalidade: 'PIX', valorTotal: 1, quantidadeParcelas: 1, dataPrimeiraParcela: new Date(), criadoPorNome: 't' } });
    await assert.rejects(db.parcelamentoOrcamento.create({ data: { parcelamentoId: other.id, quoteId: q1.id, valor: 1000, quoteAtivoId: q1.id } }), /Unique constraint/);
    await db.parcelamento.delete({ where: { id: other.id } });
  });

  await test('Sem lançar duas vezes: Contas a Receber manual recusa valor de orçamento parcelado', async () => {
    const r = await http('POST', '/financial/receivables', A, {
      companyId: compA.id, cliente: 'X', categoria: 'Serviços', descricao: 'dup', valor: 10, dataEmissao: today, vencimento: today,
      formaRecebimento: 'PIX', linkedQuotes: [{ quoteId: q1.id, valorVinculado: 10 }],
    });
    assert.strictEqual(r.status, 400);
    assert.match(r.body.error, /Saldo restante/);
  });

  await test('Boleto: baixar, substituir (histórico) e excluir', async () => {
    const p1 = parc1.parcelas[0];
    let r = await http('GET', `/financial/parcelamentos/${parc1.id}/parcelas/${p1.id}/boleto`, A);
    assert.strictEqual(r.status, 200); assert.match(r.body.url, /boleto-parcela-1\.pdf/);
    const fd = new FormData(); fd.append('file', pdf('boleto-parcela-1-v2.pdf'));
    r = await http('POST', `/financial/parcelamentos/${parc1.id}/parcelas/${p1.id}/boleto`, A, fd);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.parcelas[0].boleto.nome, 'boleto-parcela-1-v2.pdf');
    assert.ok(r.body.historico.some((h: any) => h.acao === 'BOLETO_SUBSTITUIDO'));
    assert.strictEqual(await db.parcelamentoAnexo.count({ where: { parcelaId: p1.id } }), 2, 'registro antigo mantido');
    assert.strictEqual(stored.size, 2, 'arquivo substituído removido do armazenamento');
    const p2 = parc1.parcelas[1];
    const fd2 = new FormData(); fd2.append('file', pdf('boleto-parcela-2.pdf'));
    r = await http('POST', `/financial/parcelamentos/${parc1.id}/parcelas/${p2.id}/boleto`, A, fd2);
    assert.strictEqual(r.status, 200);
    r = await http('DELETE', `/financial/parcelamentos/${parc1.id}/parcelas/${p2.id}/boleto`, A);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.parcelas[1].boleto, null);
    assert.ok(r.body.historico.some((h: any) => h.acao === 'BOLETO_EXCLUIDO'));
    r = await http('GET', `/financial/parcelamentos/${parc1.id}/parcelas/${p2.id}/boleto`, A);
    assert.strictEqual(r.status, 404);
    r = await http('GET', `/financial/parcelamentos/${parc1.id}/parcelas/${p1.id}/boleto`, tok(adminB));
    assert.strictEqual(r.status, 404, 'outra oficina não baixa');
  });

  await test('Parcelamento PIX com 1ª parcela vencida: status Vencido automático e filtro', async () => {
    const r = await http('POST', '/financial/parcelamentos', A, { clientId: clientY.id, quoteIds: [qY.id], modalidade: 'PIX', quantidadeParcelas: 2, dataPrimeiraParcela: addDays(today, -20) });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    parcY = r.body;
    assert.strictEqual(parcY.parcelas[0].status, 'VENCIDO');
    assert.strictEqual(parcY.parcelas[0].statusLabel, 'Vencido');
    assert.strictEqual(parcY.resumo.valorVencido, 350);
    const l = await http('GET', '/financial/parcelamentos?status=VENCIDO', A);
    assert.deepStrictEqual(l.body.items.map((x: any) => x.id), [parcY.id]);
    const byClient = await http('GET', `/financial/parcelamentos?clientId=${clientX.id}&modalidade=BOLETO`, A);
    assert.deepStrictEqual(byClient.body.items.map((x: any) => x.id), [parc1.id]);
    const outra = await http('GET', '/financial/parcelamentos', tok(adminB));
    assert.strictEqual(outra.body.total, 0, 'outra oficina não vê');
  });

  await test('Portal: só os parcelamentos do cliente, orçamentos "Parcelado" e boleto só onde existe', async () => {
    const r = await http('GET', '/portal-gestor/parcelamentos', tok(portalX));
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.body.parcelamentos.map((p: any) => p.id), [parc1.id]);
    const p = r.body.parcelamentos[0];
    assert.deepStrictEqual(p.orcamentos.map((o: any) => [o.numeroOrcamento, o.placa, o.valor, o.status]),
      [[q1.numeroOrcamento, 'AAA1A11', 1000, 'Parcelado'], [q2.numeroOrcamento, 'BBB2B22', 500.5, 'Parcelado']]);
    assert.deepStrictEqual(p.parcelas.map((x: any) => !!x.boleto), [true, false, true]);
    assert.ok(!('receivable' in p.parcelas[0]) && !('criadoPorNome' in p), 'sem dados internos');
    assert.strictEqual(r.body.resumo.valorTotal, 1500.5);
    assert.ok(r.body.empresa.razaoSocial.startsWith('Oficina A'));
    const d = await http('GET', `/portal-gestor/parcelamentos/${parc1.id}/parcelas/${p.parcelas[0].id}/boleto`, tok(portalX));
    assert.strictEqual(d.status, 200); assert.match(d.body.url, /^https:\/\/storage\.test\//);
  });

  await test('Portal: isolamento entre clientes e somente leitura', async () => {
    const y = await http('GET', '/portal-gestor/parcelamentos', tok(portalY));
    assert.deepStrictEqual(y.body.parcelamentos.map((p: any) => p.id), [parcY.id]);
    const d = await http('GET', `/portal-gestor/parcelamentos/${parc1.id}/parcelas/${parc1.parcelas[0].id}/boleto`, tok(portalY));
    assert.strictEqual(d.status, 404, 'cliente Y não baixa boleto de X');
    const imp = tok(portalX, { portal: true, impersonatedBy: adminA.id, atv: 0 });
    assert.strictEqual((await http('GET', '/portal-gestor/parcelamentos', imp)).status, 200);
    assert.strictEqual((await http('POST', `/portal-gestor/parcelamentos/${parc1.id}/parcelas/${parc1.parcelas[0].id}/boleto`, imp)).status, 403);
  });

  await test('Pagar parcela pelo parcelamento: baixa em Contas a Receber, orçamento não vira Pago', async () => {
    const p1 = parc1.parcelas[0];
    let r = await http('POST', `/financial/parcelamentos/${parc1.id}/parcelas/${p1.id}/pagamento`, R, { dataPagamento: addDays(today, 1) });
    assert.strictEqual(r.status, 400, 'data futura');
    r = await http('POST', `/financial/parcelamentos/${parc1.id}/parcelas/${p1.id}/pagamento`, R, { dataPagamento: today });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.parcelas[0].status, 'PAGO');
    assert.strictEqual(r.body.status, 'ATIVO');
    const rec = await db.financialReceivable.findUnique({ where: { id: p1.receivable.id } });
    assert.strictEqual(rec.status, 'RECEBIDA');
    assert.strictEqual(await db.financialAudit.count({ where: { receivableId: rec.id, newStatus: 'RECEBIDA' } }), 1);
    const q = await db.quote.findUnique({ where: { id: q1.id } });
    assert.strictEqual(q.status, 'Aprovado');
    r = await http('POST', `/financial/parcelamentos/${parc1.id}/parcelas/${p1.id}/pagamento`, R, {});
    assert.strictEqual(r.status, 400, 'já paga');
  });

  await test('Pagar pelo Contas a Receber sincroniza; valor da parcela não pode ser alterado lá', async () => {
    const p2 = parc1.parcelas[1];
    let r = await http('PUT', `/financial/receivables/${p2.receivable.id}`, A, { valor: 1 });
    assert.strictEqual(r.status, 409);
    r = await http('PUT', `/financial/receivables/${p2.receivable.id}`, A, {
      valor: p2.valor, status: 'RECEBIDA', dataRecebimento: today, quoteId: q1.id, origem_tipo: 'CLIENTE', linkedQuotes: [{ quoteId: q1.id, valorVinculado: p2.valor }],
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const rec = await db.financialReceivable.findUnique({ where: { id: p2.receivable.id }, include: { linkedQuotes: true } });
    assert.deepStrictEqual([rec.origem_tipo, rec.quoteId, rec.linkedQuotes.length > 0], ['PARCELAMENTO', null, true], 'origem e vínculos preservados');
    const d = await http('GET', `/financial/parcelamentos/${parc1.id}`, A);
    assert.strictEqual(d.body.parcelas[1].status, 'PAGO');
    assert.strictEqual(d.body.status, 'ATIVO');
  });

  await test('Conta da parcela e orçamento parcelado não podem ser excluídos', async () => {
    assert.strictEqual((await http('DELETE', `/financial/receivables/${parc1.parcelas[2].receivable.id}`, A)).status, 409);
    assert.strictEqual((await http('DELETE', `/quotes/${q1.id}`, A)).status, 409);
  });

  await test('Editar: vencimento só de parcela em aberto, acompanha Contas a Receber', async () => {
    const p3 = parc1.parcelas[2];
    let r = await http('PUT', `/financial/parcelamentos/${parc1.id}`, A, { vencimentos: [{ parcelaId: parc1.parcelas[0].id, vencimento: '2099-05-05' }] });
    assert.strictEqual(r.status, 400, 'parcela paga');
    r = await http('PUT', `/financial/parcelamentos/${parc1.id}`, A, { observacoes: 'Novo acordo', vencimentos: [{ parcelaId: p3.id, vencimento: '2099-04-15' }] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.parcelas[2].vencimento.slice(0, 10), '2099-04-15');
    const rec = await db.financialReceivable.findUnique({ where: { id: p3.receivable.id } });
    assert.strictEqual(rec.vencimento.toISOString().slice(0, 10), '2099-04-15');
  });

  await test('Última parcela paga: parcelamento Concluído', async () => {
    const p3 = parc1.parcelas[2];
    const r = await http('POST', `/financial/parcelamentos/${parc1.id}/parcelas/${p3.id}/pagamento`, A, {});
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.status, 'CONCLUIDO');
    assert.strictEqual(r.body.resumo.valorEmAberto, 0);
    assert.ok(r.body.historico.some((h: any) => h.acao === 'CONCLUIDO'));
    const q = await db.quote.findUnique({ where: { id: q2.id } });
    assert.strictEqual(q.status, 'Aguardando Pagamento', 'status do orçamento não é alterado');
    const portal = await http('GET', '/portal-gestor/parcelamentos', tok(portalX));
    assert.strictEqual(portal.body.parcelamentos[0].status, 'CONCLUIDO');
    // Estorno no financeiro reabre
    await http('PUT', `/financial/receivables/${p3.receivable.id}`, A, { status: 'PENDENTE' });
    const d = await http('GET', `/financial/parcelamentos/${parc1.id}`, A);
    assert.strictEqual(d.body.status, 'ATIVO');
    await http('POST', `/financial/parcelamentos/${parc1.id}/parcelas/${p3.id}/pagamento`, A, {});
  });

  await test('Cancelamento: preserva histórico e parcelas pagas, cancela contas em aberto, libera orçamentos', async () => {
    // paga a 1ª parcela de Y antes de cancelar
    await http('POST', `/financial/parcelamentos/${parcY.id}/parcelas/${parcY.parcelas[0].id}/pagamento`, A, {});
    let r = await http('POST', `/financial/parcelamentos/${parcY.id}/cancelar`, A, { motivo: '' });
    assert.strictEqual(r.status, 400, 'motivo obrigatório');
    r = await http('POST', `/financial/parcelamentos/${parcY.id}/cancelar`, A, { motivo: 'Cliente renegociou' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.status, 'CANCELADO');
    assert.deepStrictEqual(r.body.parcelas.map((p: any) => p.status), ['PAGO', 'CANCELADO']);
    const recs = await db.financialReceivable.findMany({ where: { origem_id: parcY.id }, orderBy: { vencimento: 'asc' } });
    assert.deepStrictEqual(recs.map((x: any) => x.status), ['RECEBIDA', 'CANCELADA']);
    assert.ok(await db.quoteHistory.findFirst({ where: { quoteId: qY.id, action: 'PARCELAMENTO_CANCELADO' } }));
    assert.ok(r.body.historico.length >= 3);
    // Orçamento liberado: volta à lista (com o valor já recebido aparecendo como lançado)
    const disp = await http('GET', `/financial/parcelamentos/orcamentos-disponiveis?clientId=${clientY.id}`, A);
    const qy = disp.body.find((q: any) => q.id === qY.id);
    assert.ok(qy, 'orçamento liberado');
    assert.strictEqual(qy.elegivel, false, 'a parcela já recebida continua contando');
    // Portal não mostra parcelamento cancelado e não baixa boletos dele
    const portal = await http('GET', '/portal-gestor/parcelamentos', tok(portalY));
    assert.strictEqual(portal.body.parcelamentos.length, 0);
    assert.strictEqual((await http('POST', `/financial/parcelamentos/${parcY.id}/cancelar`, A, { motivo: 'de novo' })).status, 400);
    // Outro orçamento do cliente pode ser parcelado depois
    r = await http('POST', '/financial/parcelamentos', A, { clientId: clientY.id, quoteIds: [qY2.id], modalidade: 'TRANSFERENCIA', quantidadeParcelas: 3, dataPrimeiraParcela: addDays(today, 3) });
    assert.strictEqual(r.status, 201);
    assert.deepStrictEqual(r.body.parcelas.map((p: any) => p.valor), [333.33, 333.33, 333.34]);
  });

  await test('Geração automática: uma conta por parcela, 01/03, pendente, cliente e parcelamento; sem duplicar', async () => {
    const qA = await mkQuote(compA.id, clientX.id, 1000.01, 'Aprovado');
    const body = { clientId: clientX.id, quoteIds: [qA.id], modalidade: 'PIX', quantidadeParcelas: 3, dataPrimeiraParcela: addDays(today, 10), chaveConfirmacao: `chave-${SFX}-0001` };
    const r1 = await http('POST', '/financial/parcelamentos', A, body);
    assert.strictEqual(r1.status, 201, JSON.stringify(r1.body));
    const recs = await db.financialReceivable.findMany({ where: { origem_id: r1.body.id }, orderBy: { vencimento: 'asc' } });
    assert.strictEqual(recs.length, 3);
    assert.deepStrictEqual(recs.map((x: any) => x.valor), [333.33, 333.33, 333.35]);
    assert.ok(recs.every((x: any) => x.status === 'PENDENTE' && x.formaRecebimento === 'PIX' && x.cliente === 'Transportes X LTDA'));
    assert.deepStrictEqual(recs.map((x: any) => (x.descricao.match(/Parcela (\d\d\/\d\d)/) || [])[1]), ['01/03', '02/03', '03/03']);
    assert.deepStrictEqual(recs.map((x: any) => x.vencimento.toISOString().slice(0, 10)), r1.body.parcelas.map((p: any) => p.vencimento.slice(0, 10)));
    assert.strictEqual(await db.financialAudit.count({ where: { receivableId: { in: recs.map((x: any) => x.id) }, action: 'CREATE' } }), 3);
    // Confirmar de novo (mesma chave): devolve o mesmo parcelamento, nada é gerado de novo
    const r2 = await http('POST', '/financial/parcelamentos', A, body);
    assert.strictEqual(r2.status, 200);
    assert.strictEqual(r2.body.id, r1.body.id);
    assert.strictEqual(r2.body.jaGerado, true);
    assert.strictEqual(await db.financialReceivable.count({ where: { origem_tipo: 'PARCELAMENTO', linkedQuotes: { some: { quoteId: qA.id } } } }), 3);
    assert.strictEqual(await db.parcelamento.count({ where: { orcamentos: { some: { quoteId: qA.id } } } }), 1);
    // Duas confirmações simultâneas com outra chave e outro orçamento: só uma gera
    const qB = await mkQuote(compA.id, clientX.id, 300, 'Aprovado');
    const b2 = { ...body, quoteIds: [qB.id], chaveConfirmacao: `chave-${SFX}-0002` };
    const [s1, s2] = await Promise.all([http('POST', '/financial/parcelamentos', A, b2), http('POST', '/financial/parcelamentos', A, b2)]);
    assert.deepStrictEqual([s1.status, s2.status].sort(), [200, 201]);
    assert.strictEqual(s1.body.id, s2.body.id);
    assert.strictEqual(await db.financialReceivable.count({ where: { origem_id: s1.body.id } }), 3);
    // Outra oficina não recupera o parcelamento pela chave
    const outra = await http('POST', '/financial/parcelamentos', tok(adminB), { ...body, clientId: clientB.id, quoteIds: [qB.id] });
    assert.notStrictEqual(outra.status, 200);
    // Contas a Receber: filtro pelo cliente traz as parcelas; cada uma mostra o parcelamento e o número
    const list = await http('GET', `/financial/receivables?origemTipo=CLIENTE&origemId=${clientX.id}&limit=100`, A);
    assert.strictEqual(list.status, 200);
    const doParc = list.body.receivables.filter((x: any) => x.parcelamentoParcela?.parcelamento.id === r1.body.id);
    assert.deepStrictEqual(doParc.map((x: any) => x.parcelamentoParcela.numero), [1, 2, 3]);
    assert.ok(!list.body.receivables.some((x: any) => x.parcelamentoParcela && x.parcelamentoParcela.parcelamento.clientId !== clientX.id));
    const porTipo = await http('GET', '/financial/receivables?origemTipo=PARCELAMENTO&limit=100', A);
    assert.ok(porTipo.body.receivables.length >= 6 && porTipo.body.receivables.every((x: any) => x.origem_tipo === 'PARCELAMENTO'));
  });

  await test('Transacional: falha no meio da geração não deixa parcelamento, contas nem boletos', async () => {
    const qF = await mkQuote(compA.id, clientX.id, 900, 'Aprovado');
    const contar = async () => ({
      parc: await db.parcelamento.count({ where: { orcamentos: { some: { quoteId: qF.id } } } }),
      contas: await db.financialReceivable.count({ where: { linkedQuotes: { some: { quoteId: qF.id } } } }),
    });
    const form = () => {
      const f = new FormData();
      f.append('dados', JSON.stringify({ clientId: clientX.id, quoteIds: [qF.id], modalidade: 'BOLETO', quantidadeParcelas: 3, dataPrimeiraParcela: addDays(today, 5) }));
      f.append('boleto_1', pdf('b1.pdf'));
      f.append('boleto_2', pdf('b2.pdf'));
      return f;
    };
    const arquivosAntes = stored.size;
    // 1) O banco recusa a 2ª conta a receber: nada fica gravado e os boletos enviados são apagados
    await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION parc_test_falha() RETURNS trigger AS $$ BEGIN
      IF NEW.descricao LIKE '%Parcela 02/03%' AND NEW.valor = 300 THEN RAISE EXCEPTION 'falha simulada'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`CREATE TRIGGER parc_test_falha BEFORE INSERT ON "FinancialReceivable" FOR EACH ROW EXECUTE FUNCTION parc_test_falha()`);
    try {
      const r = await http('POST', '/financial/parcelamentos', A, form());
      assert.strictEqual(r.status, 500, JSON.stringify(r.body));
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS parc_test_falha ON "FinancialReceivable"`);
      await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS parc_test_falha()`);
    }
    assert.deepStrictEqual(await contar(), { parc: 0, contas: 0 });
    assert.strictEqual(stored.size, arquivosAntes, 'boletos enviados devem ser removidos');
    // 2) Falha no envio do 2º boleto: nada é gerado e o 1º boleto é apagado
    let envios = 0;
    svc.setParcelamentoStorage({
      async upload(file: any, clientId: string, pasta: string) {
        if (++envios === 2) throw new Error('armazenamento indisponível');
        const key = `clientes/${clientId}/boletos/${pasta}/${++seq}-${file.originalname}`;
        stored.set(key, { name: file.originalname, size: file.size });
        return { bucket: 'test', key, contentType: file.mimetype, size: file.size };
      },
      async remove(key: string) { stored.delete(key); },
      async downloadUrl(key: string) { return key; },
    });
    try {
      const r = await http('POST', '/financial/parcelamentos', A, form());
      assert.strictEqual(r.status, 500);
    } finally {
      svc.setParcelamentoStorage(memStorage);
    }
    assert.deepStrictEqual(await contar(), { parc: 0, contas: 0 });
    assert.strictEqual(stored.size, arquivosAntes);
    // 3) Depois da falha, a mesma operação funciona e gera as 3 contas
    const ok = await http('POST', '/financial/parcelamentos', A, form());
    assert.strictEqual(ok.status, 201, JSON.stringify(ok.body));
    assert.deepStrictEqual(await contar(), { parc: 1, contas: 3 });
    assert.strictEqual(await db.financialReceivable.aggregate({ where: { origem_id: ok.body.id }, _sum: { valor: true } }).then((x: any) => Math.round(x._sum.valor * 100)), 90000);
  });

  await test('Garantia da OS começa ao gerar as parcelas e deixa de contar se o parcelamento for cancelado', async () => {
    const qG = await mkQuote(compA.id, clientX.id, 600, 'Aprovado');
    const antes = await http('GET', `/quotes/${qG.id}`, A);
    assert.strictEqual(antes.status, 200, JSON.stringify(antes.body));
    assert.strictEqual(antes.body.garantiaInfo.status, 'AGUARDANDO_PAGAMENTO');
    const r = await http('POST', '/financial/parcelamentos', A, { clientId: clientX.id, quoteIds: [qG.id], modalidade: 'PIX', quantidadeParcelas: 2, dataPrimeiraParcela: addDays(today, 30) });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    const depois = await http('GET', `/quotes/${qG.id}`, A);
    assert.deepStrictEqual([depois.body.garantiaInfo.status, depois.body.garantiaInfo.origem, depois.body.garantiaInfo.inicio, depois.body.garantiaInfo.diasRestantes], ['ATIVA', 'PARCELAMENTO', today, 90]);
    assert.strictEqual(depois.body.status, 'Aprovado', 'status da OS não muda');
    assert.ok(!('parcelamentos' in depois.body));
    const lista = await http('GET', '/quotes', A);
    assert.strictEqual(lista.body.find((x: any) => x.id === qG.id).garantiaInfo.origem, 'PARCELAMENTO');
    const c = await http('POST', `/financial/parcelamentos/${r.body.id}/cancelar`, A, { motivo: 'teste garantia' });
    assert.strictEqual(c.status, 200, JSON.stringify(c.body));
    assert.strictEqual((await http('GET', `/quotes/${qG.id}`, A)).body.garantiaInfo.status, 'AGUARDANDO_PAGAMENTO');
  });

  await test('Filtro por cliente: Contas a Receber e Contas a Pagar', async () => {
    const rxManual = await db.financialReceivable.create({ data: {
      companyId: compA.id, cliente: 'Logística Y', categoria: 'Serviços', descricao: 'Manual Y origem', valor: 10,
      dataEmissao: new Date(), vencimento: new Date(), formaRecebimento: 'PIX', responsavel: 'x', origem_tipo: 'CLIENTE', origem_id: clientY.id,
    } });
    const rxQuote = await db.financialReceivable.create({ data: {
      companyId: compA.id, cliente: 'Avulso', categoria: 'Serviços', descricao: 'Ligado ao orçamento Y', valor: 11,
      dataEmissao: new Date(), vencimento: new Date(), formaRecebimento: 'PIX', responsavel: 'x', linkedQuotes: { create: [{ quoteId: qY2.id, valorVinculado: 11 }] },
    } });
    const rec = await http('GET', `/financial/receivables?clientId=${clientY.id}&limit=200`, A);
    assert.strictEqual(rec.status, 200, JSON.stringify(rec.body));
    const ids = rec.body.receivables.map((x: any) => x.id);
    assert.ok(ids.includes(rxManual.id) && ids.includes(rxQuote.id), 'origem Cliente e orçamento vinculado');
    assert.ok(rec.body.receivables.some((x: any) => x.parcelamentoParcela?.parcelamento.clientId === clientY.id), 'parcelas do parcelamento do cliente');
    assert.ok(!rec.body.receivables.some((x: any) => x.parcelamentoParcela && x.parcelamentoParcela.parcelamento.clientId !== clientY.id));
    assert.ok(!rec.body.receivables.some((x: any) => x.descricao === 'Lançamento manual'), 'lançamento do cliente X não aparece');
    // Combina com outros filtros (origem Parcelamento + cliente)
    const comb = await http('GET', `/financial/receivables?clientId=${clientY.id}&origemTipo=PARCELAMENTO&limit=200`, A);
    assert.ok(comb.body.receivables.length > 0 && comb.body.receivables.every((x: any) => x.origem_tipo === 'PARCELAMENTO'));

    const mkPay = (descricao: string, quoteId: string) => db.financialPayable.create({ data: {
      companyId: compA.id, fornecedor: 'Peças SA', categoria: 'Peças', centroCusto: 'Oficina', descricao, valor: 50,
      dataEmissao: new Date(), vencimento: new Date(), formaPagamento: 'Pix', responsavel: 'x', linkedQuotes: { create: [{ quoteId, valorVinculado: 50 }] },
    } });
    const pY = await mkPay('Peça do orçamento Y', qY2.id);
    const pX = await mkPay('Peça do orçamento X', q1.id);
    const pag = await http('GET', `/financial/payables?clientId=${clientY.id}&limit=200`, A);
    assert.strictEqual(pag.status, 200, JSON.stringify(pag.body));
    const pids = (pag.body.payables || []).map((x: any) => x.id);
    assert.ok(pids.includes(pY.id) && !pids.includes(pX.id), JSON.stringify(pids));
    await db.financialPayable.deleteMany({ where: { id: { in: [pY.id, pX.id] } } });
  });

  await test('Um orçamento em 1 parcela, modalidade Outro com descrição', async () => {
    const r = await http('POST', '/financial/parcelamentos', A, { clientId: clientX.id, quoteIds: [q3.id], modalidade: 'OUTRO', modalidadeDescricao: 'Cheque', quantidadeParcelas: 1, dataPrimeiraParcela: today });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.modalidadeLabel, 'Outro (Cheque)');
    assert.strictEqual(r.body.parcelas[0].valor, 100);
    assert.strictEqual(r.body.parcelas[0].status, 'AGUARDANDO', 'vence hoje: ainda não vencido');
  });

  await test('Pagamento pago: registra dados da baixa; só o admin edita, com histórico, sem mudar status', async () => {
    const qE = await mkQuote(compA.id, clientX.id, 250, 'Aprovado', 'EEE5E55');
    let r = await http('POST', '/financial/parcelamentos', R, { clientId: clientX.id, quoteIds: [qE.id], modalidade: 'PIX', quantidadeParcelas: 1, dataPrimeiraParcela: today });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    const pid = r.body.id;
    const parcelaId = r.body.parcelas[0].id;
    const ontem = addDays(today, -1);
    r = await http('POST', `/financial/parcelamentos/${pid}/parcelas/${parcelaId}/pagamento`, R, { dataPagamento: ontem, valorPago: 249.9, formaPagamento: 'TRANSFERENCIA', contaOrigem: 'Itaú 1234-5', observacao: 'Desconto de 10 centavos' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.status, 'CONCLUIDO');
    let x = r.body.parcelas[0];
    assert.deepStrictEqual([x.status, x.valorPago, x.formaPagamento, x.contaOrigem, x.observacaoPagamento, x.dataPagamento.slice(0, 10)],
      ['PAGO', 249.9, 'TRANSFERENCIA', 'Itaú 1234-5', 'Desconto de 10 centavos', ontem]);
    let rec = await db.financialReceivable.findUnique({ where: { id: x.receivable.id } });
    assert.deepStrictEqual([rec.status, rec.formaRecebimento, rec.valor], ['RECEBIDA', 'Transferência', 250]);

    // Pagar de novo é recusado; Contas a Receber não edita parcela paga
    r = await http('POST', `/financial/parcelamentos/${pid}/parcelas/${parcelaId}/pagamento`, R, {});
    assert.strictEqual(r.status, 400);
    r = await http('PUT', `/financial/parcelamentos/${pid}/parcelas/${parcelaId}/pagamento`, R, { valorPago: 250 });
    assert.strictEqual(r.status, 403); assert.strictEqual(r.body.code, 'PAGAMENTO_PAGO_SEM_PERMISSAO');
    // Validações
    r = await http('PUT', `/financial/parcelamentos/${pid}/parcelas/${parcelaId}/pagamento`, A, { dataPagamento: addDays(today, 2) });
    assert.strictEqual(r.status, 400);
    r = await http('PUT', `/financial/parcelamentos/${pid}/parcelas/${parcelaId}/pagamento`, A, { valorPago: 0 });
    assert.strictEqual(r.status, 400);
    r = await http('PUT', `/financial/parcelamentos/${pid}/parcelas/${parcelaId}/pagamento`, A, { formaPagamento: 'BITCOIN' });
    assert.strictEqual(r.status, 400);

    // Admin edita: data, valor, forma, conta e observação
    r = await http('PUT', `/financial/parcelamentos/${pid}/parcelas/${parcelaId}/pagamento`, A, { dataPagamento: today, valorPago: 250, formaPagamento: 'PIX', contaOrigem: '', observacao: 'Valor corrigido', motivo: 'Lançado errado' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.status, 'CONCLUIDO', 'status do pagamento não muda');
    x = r.body.parcelas[0];
    assert.deepStrictEqual([x.status, x.valorPago, x.formaPagamento, x.contaOrigem, x.observacaoPagamento, x.dataPagamento.slice(0, 10)],
      ['PAGO', 250, 'PIX', null, 'Valor corrigido', today]);
    rec = await db.financialReceivable.findUnique({ where: { id: x.receivable.id } });
    assert.deepStrictEqual([rec.status, rec.formaRecebimento, rec.dataRecebimento.toISOString().slice(0, 10)], ['RECEBIDA', 'PIX', today]);
    const h = await db.parcelamentoHistorico.findFirst({ where: { parcelamentoId: pid, acao: 'PAGAMENTO_EDITADO' } });
    assert.ok(h, 'histórico registrado');
    assert.strictEqual(h.usuarioNome, 'Admin A');
    assert.deepStrictEqual([h.dadosAnteriores.valorPago, h.dadosAnteriores.formaPagamento, h.dadosAnteriores.contaOrigem, h.dadosAnteriores.dataPagamento],
      [249.9, 'TRANSFERENCIA', 'Itaú 1234-5', ontem]);
    assert.deepStrictEqual([h.dadosNovos.valorPago, h.dadosNovos.motivo], [250, 'Lançado errado']);
    assert.match(h.descricao, /Motivo: Lançado errado/);
    const audit = await db.financialAudit.findFirst({ where: { receivableId: rec.id, action: 'UPDATE' } });
    assert.ok(audit && audit.newStatus === 'RECEBIDA');
    // Sem mudanças: nada registrado
    r = await http('PUT', `/financial/parcelamentos/${pid}/parcelas/${parcelaId}/pagamento`, A, { valorPago: 250 });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(await db.parcelamentoHistorico.count({ where: { parcelamentoId: pid, acao: 'PAGAMENTO_EDITADO' } }), 1);

    // Pagamento concluído: observações só pelo admin; continua concluído
    r = await http('PUT', `/financial/parcelamentos/${pid}`, R, { observacoes: 'nova' });
    assert.strictEqual(r.status, 403);
    r = await http('PUT', `/financial/parcelamentos/${pid}`, A, { observacoes: 'Quitado com ajuste', modalidade: 'TRANSFERENCIA' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual([r.body.status, r.body.observacoes, r.body.modalidade], ['CONCLUIDO', 'Quitado com ajuste', 'TRANSFERENCIA']);
    const ed = await db.parcelamentoHistorico.findFirst({ where: { parcelamentoId: pid, acao: 'EDITADO' } });
    assert.deepStrictEqual([ed.dadosAnteriores.modalidade, ed.dadosNovos.modalidade], ['PIX', 'TRANSFERENCIA']);
  });

  await test('Comprovantes: inclui vários (PDF/imagem), recusa outros tipos, substitui e exclui mantendo o arquivo', async () => {
    const qC = await mkQuote(compA.id, clientX.id, 400, 'Aprovado', 'CCC3C33');
    let r = await http('POST', '/financial/parcelamentos', R, { clientId: clientX.id, quoteIds: [qC.id], modalidade: 'PIX', quantidadeParcelas: 2, dataPrimeiraParcela: addDays(today, 30) });
    assert.strictEqual(r.status, 201);
    const pid = r.body.id;
    const [p1] = r.body.parcelas;
    const png = new File([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], 'pix.png', { type: 'image/png' });
    const url = `/financial/parcelamentos/${pid}/parcelas/${p1.id}/comprovantes`;

    let fd = new FormData();
    fd.append('files', new File([Buffer.from('texto')], 'nota.txt', { type: 'text/plain' }));
    r = await http('POST', url, R, fd);
    assert.strictEqual(r.status, 400); assert.strictEqual(r.body.code, 'COMPROVANTE_TIPO');

    const antes = stored.size;
    fd = new FormData();
    fd.append('files', pdf('comprovante-ted.pdf'));
    fd.append('files', png);
    r = await http('POST', url, R, fd);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    let comp = r.body.parcelas[0].comprovantes;
    assert.deepStrictEqual(comp.map((c: any) => [c.nome, c.contentType, c.enviadoPor]), [['comprovante-ted.pdf', 'application/pdf', 'Receber A'], ['pix.png', 'image/png', 'Receber A']]);
    assert.strictEqual(r.body.parcelas[0].boleto, null, 'comprovante não vira boleto');
    assert.strictEqual(stored.size, antes + 2);

    const dl = await http('GET', `${url}/${comp[1].id}`, R);
    assert.strictEqual(dl.status, 200); assert.match(dl.body.url, /^https:\/\/storage\.test\//); assert.strictEqual(dl.body.contentType, 'image/png');

    // Parcela paga: Contas a Receber inclui, mas só o admin substitui/exclui
    r = await http('POST', `/financial/parcelamentos/${pid}/parcelas/${p1.id}/pagamento`, R, {});
    assert.strictEqual(r.body.parcelas[0].status, 'PAGO');
    assert.strictEqual(r.body.status, 'ATIVO', 'falta a 2ª parcela');
    r = await http('DELETE', `${url}/${comp[0].id}`, R);
    assert.strictEqual(r.status, 403);
    fd = new FormData(); fd.append('files', pdf('outro.pdf'));
    r = await http('POST', url, R, fd);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.parcelas[0].comprovantes.length, 3);

    fd = new FormData(); fd.append('file', pdf('ted-correto.pdf'));
    r = await http('PUT', `${url}/${comp[0].id}`, A, fd);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    comp = r.body.parcelas[0].comprovantes;
    assert.deepStrictEqual(comp.map((c: any) => c.nome).sort(), ['outro.pdf', 'pix.png', 'ted-correto.pdf']);
    assert.deepStrictEqual(r.body.parcelas[0].comprovantesRemovidos.map((c: any) => [c.nome, c.removidoPor]), [['comprovante-ted.pdf', 'Admin A']]);
    const removido = r.body.parcelas[0].comprovantesRemovidos[0];
    assert.strictEqual((await http('GET', `${url}/${removido.id}`, A)).status, 200, 'arquivo anterior consultável');

    const outro = comp.find((c: any) => c.nome === 'outro.pdf');
    r = await http('DELETE', `${url}/${outro.id}`, A);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.parcelas[0].comprovantes.length, 2);
    assert.strictEqual(r.body.parcelas[0].comprovantesRemovidos.length, 2);
    assert.strictEqual((await http('DELETE', `${url}/${outro.id}`, A)).status, 404, 'já excluído');
    const acoes = (await db.parcelamentoHistorico.findMany({ where: { parcelamentoId: pid }, select: { acao: true } })).map((h: any) => h.acao);
    for (const a of ['COMPROVANTE_ANEXADO', 'COMPROVANTE_SUBSTITUIDO', 'COMPROVANTE_EXCLUIDO']) assert.ok(acoes.includes(a), a);
    assert.strictEqual(stored.size, antes + 4, 'nenhum arquivo apagado do armazenamento');

    // Outra oficina não acessa; portal não vê comprovantes
    assert.strictEqual((await http("GET", `${url}/${comp[0].id}`, tok(adminB))).status, 404);
    const portal = svc.serializeParcelamento(await db.parcelamento.findUnique({ where: { id: pid }, include: { client: true, orcamentos: { include: { quote: true } }, parcelas: { include: { receivable: true, anexos: true } } } }), { portal: true });
    assert.strictEqual(portal.parcelas[0].comprovantes, undefined);
  });

  // ---------------- Limpeza ----------------
  server.close();
  const companyIds = [compA.id, compB.id];
  await db.parcelamento.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.financialReceivable.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.financialPayable.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.quoteHistory.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.quote.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.user.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.client.deleteMany({ where: { companyId: { in: companyIds } } });
  await db.company.deleteMany({ where: { id: { in: companyIds } } });
  await db.$disconnect();

  for (const r of results) console.log(`${r.ok ? '✔' : '✘'} ${r.name}${r.ok ? '' : `\n   ${r.err}`}`);
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} testes passaram.`);
  process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
