/**
 * Teste de integração: status do veículo e OS no App Motorista e no Portal do Cliente.
 *
 * Cobre: etapas (solicitada, orçamento, diagnóstico, aguardando peça, manutenção, OS aberta,
 * pronto), andamento, mesmos dados no app e no portal, nenhum valor nem nome de usuário da
 * oficina na resposta, concluídos só nos últimos 30 dias, cancelados fora, isolamento
 * (outro motorista, outro cliente, outra oficina).
 *
 *   GESTAO_VEICULOS_TEST_DB=1 DATABASE_URL=postgresql://... npx ts-node --transpile-only src/gestaoVeiculos/manutencaoVeiculo.test.ts
 */
import assert from 'assert';
import { AddressInfo } from 'net';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

if (process.env.GESTAO_VEICULOS_TEST_DB !== '1') {
  console.error('Defina GESTAO_VEICULOS_TEST_DB=1 e um DATABASE_URL de teste para executar.');
  process.exit(1);
}
process.env.JWT_SECRET = process.env.JWT_SECRET || 'manutencao-veiculo-test-secret-0123456789-abcdef';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { app } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { basePrisma: db } = require('../lib/prisma');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const M = require('./manutencaoVeiculo');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { applyVehicleStatus } = require('../services/vehicleStatus.service');

const SFX = Math.random().toString(36).slice(2, 7).toUpperCase();
const SENHA = 'Estrada2026';
const USUARIO_OFICINA = `Fulano Interno ${SFX}`;
const TOTAL_SECRETO = 98765.43;

function gerarCpf(): string {
  const n = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  const dv = (arr: number[], peso: number) => {
    const r = (arr.reduce((s, d, i) => s + d * (peso - i), 0) * 10) % 11;
    return r === 10 ? 0 : r;
  };
  n.push(dv(n, 10));
  n.push(dv(n, 11));
  const cpf = n.join('');
  return /^(\d)\1{10}$/.test(cpf) ? gerarCpf() : cpf;
}

let base = '';
const results: { name: string; ok: boolean; err?: string }[] = [];

async function http(method: string, path: string, token?: string, body?: any) {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, body: json, text };
}

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (e: any) {
    results.push({ name, ok: false, err: e?.message || String(e) });
  }
}

const DIA = 86400_000;

async function main() {
  const server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // ---------------- Seed ----------------
  const pwd = await bcrypt.hash('Gestor@123', 10);
  const comp = await db.company.create({ data: { razaoSocial: `Oficina MV ${SFX}`, cnpj: `MV${SFX}`, cnpjSemMascara: `MV${SFX}` } });
  const comp2 = await db.company.create({ data: { razaoSocial: `Outra Oficina ${SFX}`, cnpj: `MO${SFX}`, cnpjSemMascara: `MO${SFX}` } });
  const clientX = await db.client.create({ data: { nome: 'Transportes X', cnpj: `XM${SFX}`, companyId: comp.id } });
  const clientY = await db.client.create({ data: { nome: 'Logística Y', cnpj: `YM${SFX}`, companyId: comp.id } });
  const clientOutra = await db.client.create({ data: { nome: 'Cliente da outra oficina', cnpj: `OM${SFX}`, companyId: comp2.id } });
  const gestorX = await db.user.create({ data: { name: 'Gestor X', email: `gmx.${SFX}@t.local`, password: pwd, role: 'GESTOR_FROTA', companyId: comp.id, clientId: clientX.id } });
  const gestorY = await db.user.create({ data: { name: 'Gestor Y', email: `gmy.${SFX}@t.local`, password: pwd, role: 'GESTOR_FROTA', companyId: comp.id, clientId: clientY.id } });
  const tok = (u: any) => jwt.sign({ id: u.id }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  const tgX = tok(gestorX);
  const tgY = tok(gestorY);

  const mkV = (clienteId: string, placa: string, extra: any = {}) => db.vehicle.create({
    data: { clienteId, companyId: comp.id, placa: `${placa}${SFX}`, marca: 'Scania', modelo: 'R 450', anoFabricacao: 2021, anoModelo: 2022, kmAtual: 200000, ...extra },
  });
  const v1 = await mkV(clientX.id, 'M1', { prefixo: '77' });
  const v2 = await mkV(clientX.id, 'M2');
  const vY = await mkV(clientY.id, 'MY');

  const cpf = gerarCpf();
  const cad = await http('POST', '/portal-gestor/motoristas', tgX, { nome: 'Bruno Motorista', cpf, vehicleIds: [v1.id] });
  assert.strictEqual(cad.status, 201, cad.text);
  await db.fleetDriverCredential.create({ data: { driverId: cad.body.id, senhaHash: await bcrypt.hash(SENHA, 10), mustChangePassword: false } });
  const login = await http('POST', '/app-motorista/auth/login', undefined, { cpf, senha: SENHA });
  assert.strictEqual(login.status, 200, login.text);
  const tm = login.body.accessToken;

  const mkQuote = (status: string, extra: any = {}) => db.quote.create({
    data: {
      companyId: comp.id, clientId: clientX.id, veiculoId: v1.id, veiculoPlaca: v1.placa, condicaoPagamento: 'À vista', validade: '7 dias',
      subtotal: TOTAL_SECRETO, total: TOTAL_SECRETO, status, prazoExecucao: '3 dias úteis',
      items: { create: [
        { descricao: 'Troca do embreagem', quantidade: 1, valorUnitario: 1500, valorTotal: 1500, tipo: 'Mão de Obra' },
        { descricao: 'Kit embreagem', quantidade: 1, valorUnitario: 4321.09, valorTotal: 4321.09, tipo: 'Peça' },
      ] },
      ...extra,
    },
  });
  const historico = (quoteId: string, action: string, de: string, para: string, quando: Date) => db.quoteHistory.create({
    data: { quoteId, companyId: comp.id, userName: USUARIO_OFICINA, action, description: action, details: JSON.stringify({ de, para }), createdAt: quando },
  });
  const app_ = () => http('GET', `/app-motorista/veiculos/${v1.id}/manutencao`, tm);
  const portal = () => http('GET', `/portal-gestor/gestao-veiculos/veiculos/${v1.id}/manutencao`, tgX);

  // ---------------- Regras puras ----------------
  await test('Etapas: status da OS + Status do Veículo', async () => {
    assert.strictEqual(M.etapaDoAtendimento('Aguardando Aprovação', null), 'ORCAMENTO');
    assert.strictEqual(M.etapaDoAtendimento('Orçamento', 'Em Diagnóstico'), 'DIAGNOSTICO');
    assert.strictEqual(M.etapaDoAtendimento('Aprovado', 'Aguardando Peça'), 'AGUARDANDO_PECA');
    assert.strictEqual(M.etapaDoAtendimento('Aprovado', 'EM_MANUTENCAO'), 'MANUTENCAO');
    assert.strictEqual(M.etapaDoAtendimento('Aprovado', 'Disponível'), 'OS_ABERTA');
    assert.strictEqual(M.etapaDoAtendimento('Cobertura', null), 'OS_ABERTA');
    for (const s of ['Aguardando Pagamento', 'Parcialmente Pago', 'Emitir Nota Fiscal', 'Pago']) {
      assert.strictEqual(M.etapaDoAtendimento(s, 'Em Manutenção'), 'PRONTO', s);
    }
  });

  await test('Andamento: só mudanças relevantes, sem financeiro', async () => {
    const t = (n: number) => new Date(2026, 0, n);
    const a = M.andamentoDoHistorico([
      { action: 'STATUS_ALTERADO', details: JSON.stringify({ de: 'Aguardando Aprovação', para: 'Aprovado' }), createdAt: t(1) },
      { action: 'STATUS_VEICULO_ALTERADO', details: JSON.stringify({ de: 'Disponível', para: 'Aguardando Peça' }), createdAt: t(2) },
      { action: 'STATUS_ALTERADO', details: JSON.stringify({ de: 'Aprovado', para: 'Aguardando Pagamento' }), createdAt: t(3) },
      { action: 'STATUS_ALTERADO', details: JSON.stringify({ de: 'Aguardando Pagamento', para: 'Pago' }), createdAt: t(4) },
      { action: 'VALOR_ALTERADO', details: JSON.stringify({ de: 1, para: 2 }), createdAt: t(5) },
      { action: 'STATUS_ALTERADO', details: 'json inválido', createdAt: t(6) },
    ]);
    assert.deepStrictEqual(a.map((x: any) => x.descricao), ['Orçamento aprovado', 'Status do veículo: Aguardando Peça', 'Serviço concluído']);
  });

  // ---------------- Sem atendimento ----------------
  await test('App: caminhão sem manutenção', async () => {
    const r = await app_();
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.situacao.codigo, 'SEM_MANUTENCAO');
    assert.deepStrictEqual(r.body.atendimentos, []);
    assert.strictEqual(r.body.veiculo.placa, v1.placa);
    assert.strictEqual(r.body.veiculo.numeroFrota, '77');
    assert.strictEqual(r.body.veiculo.status, 'Disponível');
  });

  // ---------------- Solicitação ----------------
  const sol = await db.solicitacaoOrcamento.create({
    data: {
      companyId: comp.id, clientId: clientX.id, vehicleId: v1.id, descricao: 'Embreagem patinando na subida', km: 200100, status: 'RECEBIDA',
      historico: { create: [
        { responsavel: 'Gestor X', perfil: 'CLIENTE', statusNovo: 'AGUARDANDO_ANALISE', descricao: 'Solicitação criada' },
        { responsavel: USUARIO_OFICINA, perfil: 'OFICINA', statusAnterior: 'AGUARDANDO_ANALISE', statusNovo: 'RECEBIDA', descricao: 'Recebida' },
      ] },
    },
  });

  await test('Solicitação aberta: etapa, problema e andamento', async () => {
    const r = await app_();
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.atendimentos.length, 1);
    const a = r.body.atendimentos[0];
    assert.strictEqual(a.tipo, 'SOLICITACAO');
    assert.strictEqual(a.etapa.codigo, 'SOLICITADA');
    assert.strictEqual(a.etapa.descricao, 'Recebido pela oficina');
    assert.strictEqual(a.problema, 'Embreagem patinando na subida');
    assert.deepStrictEqual(a.andamento.map((x: any) => x.descricao), [`Manutenção solicitada (protocolo ${sol.protocolo})`, 'Recebido pela oficina']);
    assert.strictEqual(r.body.situacao.codigo, 'SOLICITADA');
  });

  // ---------------- OS em andamento ----------------
  const q = await mkQuote('Aguardando Aprovação');
  await db.solicitacaoOrcamento.update({ where: { id: sol.id }, data: { quoteId: q.id, status: 'ORCAMENTO_DISPONIVEL' } });
  await db.solicitacaoHistorico.create({ data: { solicitacaoId: sol.id, responsavel: USUARIO_OFICINA, perfil: 'OFICINA', statusAnterior: 'RECEBIDA', statusNovo: 'ORCAMENTO_DISPONIVEL', descricao: 'Orçamento vinculado' } });

  await test('Orçamento com veículo em diagnóstico → Em diagnóstico; solicitação vira o orçamento', async () => {
    await applyVehicleStatus(db, v1.id, 'Em Diagnóstico', 'oficina', USUARIO_OFICINA);
    const r = await app_();
    assert.strictEqual(r.body.atendimentos.length, 1, JSON.stringify(r.body.atendimentos));
    const a = r.body.atendimentos[0];
    assert.strictEqual(a.tipo, 'ORCAMENTO');
    assert.strictEqual(a.etapa.codigo, 'DIAGNOSTICO');
    assert.strictEqual(a.problema, 'Embreagem patinando na subida');
    assert.strictEqual(r.body.veiculo.naOficina, true);
  });

  await test('OS aprovada, aguardando peça: número da OS, serviços sem peças e andamento', async () => {
    await db.quote.update({ where: { id: q.id }, data: { status: 'Aprovado' } });
    await historico(q.id, 'STATUS_ALTERADO', 'Aguardando Aprovação', 'Aprovado', new Date());
    const os = await db.ordemServico.create({ data: { quoteId: q.id, companyId: comp.id, clientId: clientX.id, vehicleId: v1.id, km: 200150 } });
    await applyVehicleStatus(db, v1.id, 'Aguardando Peça', 'oficina', USUARIO_OFICINA);
    await historico(q.id, 'STATUS_VEICULO_ALTERADO', 'Em Diagnóstico', 'Aguardando Peça', new Date(Date.now() + 1000));
    const r = await app_();
    const a = r.body.atendimentos[0];
    assert.strictEqual(a.tipo, 'OS');
    assert.strictEqual(a.rotulo, `OS nº ${os.numero}`);
    assert.strictEqual(a.etapa.codigo, 'AGUARDANDO_PECA');
    assert.strictEqual(r.body.situacao.codigo, 'AGUARDANDO_PECA');
    assert.deepStrictEqual(a.servicos, ['Troca do embreagem']);
    assert.strictEqual(a.prazoExecucao, '3 dias úteis');
    const passos = a.andamento.map((x: any) => x.descricao);
    for (const p of ['Orçamento disponível', 'Orçamento aprovado', `Ordem de serviço nº ${os.numero} aberta`, 'Status do veículo: Aguardando Peça']) {
      assert.ok(passos.includes(p), `faltou "${p}" em ${JSON.stringify(passos)}`);
    }
    assert.ok(r.body.historicoStatus.some((h: any) => h.status === 'Aguardando Peça'));
  });

  await test('Nenhum valor nem nome de usuário da oficina (app e portal)', async () => {
    for (const r of [await app_(), await portal()]) {
      const txt = JSON.stringify(r.body);
      for (const proibido of [String(TOTAL_SECRETO), '4321.09', '1500', USUARIO_OFICINA, '"total"', '"valor', '"subtotal"']) {
        assert.ok(!txt.includes(proibido), `resposta contém ${proibido}`);
      }
    }
  });

  await test('Portal mostra os mesmos dados do app, mais o status da OS', async () => {
    const [a, p] = [await app_(), await portal()];
    assert.strictEqual(p.status, 200, p.text);
    assert.strictEqual(p.body.atendimentos[0].statusOs, 'Aprovado');
    assert.ok(!('statusOs' in a.body.atendimentos[0]));
    const semStatusOs = (x: any) => x.atendimentos.map(({ statusOs: _s, ...resto }: any) => resto);
    assert.deepStrictEqual(semStatusOs(p.body), semStatusOs(a.body));
    assert.deepStrictEqual(p.body.situacao, a.body.situacao);
    assert.deepStrictEqual(p.body.veiculo, a.body.veiculo);
  });

  await test('Oficina muda o Status do Veículo → app e portal acompanham na hora', async () => {
    await applyVehicleStatus(db, v1.id, 'Em Manutenção', 'oficina', USUARIO_OFICINA);
    assert.strictEqual((await app_()).body.situacao.codigo, 'MANUTENCAO');
    assert.strictEqual((await portal()).body.situacao.codigo, 'MANUTENCAO');
    await applyVehicleStatus(db, v1.id, 'Disponível', 'oficina', USUARIO_OFICINA);
    assert.strictEqual((await app_()).body.atendimentos[0].etapa.codigo, 'OS_ABERTA');
  });

  await test('Serviço concluído → Pronto, depois dos atendimentos em andamento', async () => {
    const outra = await mkQuote('Aprovado');
    await db.quote.update({ where: { id: q.id }, data: { status: 'Aguardando Pagamento' } });
    await historico(q.id, 'STATUS_ALTERADO', 'Aprovado', 'Aguardando Pagamento', new Date(Date.now() + 2000));
    const r = await app_();
    assert.deepStrictEqual(r.body.atendimentos.map((a: any) => a.id), [outra.id, q.id]);
    const pronto = r.body.atendimentos[1];
    assert.strictEqual(pronto.etapa.codigo, 'PRONTO');
    assert.strictEqual(pronto.concluido, true);
    assert.ok(pronto.andamento.some((x: any) => x.descricao === 'Serviço concluído'));
    assert.strictEqual(r.body.situacao.codigo, 'OS_ABERTA');
    await db.quote.update({ where: { id: outra.id }, data: { status: 'Cancelado' } });
    const s = await app_();
    assert.deepStrictEqual(s.body.atendimentos.map((a: any) => a.id), [q.id], 'cancelado não aparece');
    assert.strictEqual(s.body.situacao.codigo, 'SEM_MANUTENCAO');
  });

  await test('Aprovação aparece uma vez só quando veio da solicitação', async () => {
    await db.solicitacaoHistorico.create({ data: { solicitacaoId: sol.id, responsavel: 'Gestor X', perfil: 'CLIENTE', statusAnterior: 'ORCAMENTO_DISPONIVEL', statusNovo: 'APROVADA', descricao: 'Aprovado' } });
    const passos = (await app_()).body.atendimentos.find((a: any) => a.id === q.id).andamento.map((x: any) => x.descricao);
    assert.ok(passos.includes('Aprovado pelo cliente'));
    assert.ok(!passos.includes('Orçamento aprovado'), JSON.stringify(passos));
  });

  await test('Concluídos há mais de 30 dias não aparecem', async () => {
    await db.$executeRaw`UPDATE "Quote" SET "status" = 'Pago', "updatedAt" = ${new Date(Date.now() - 40 * DIA)} WHERE "id" = ${q.id}`;
    assert.deepStrictEqual((await app_()).body.atendimentos, []);
  });

  // ---------------- Isolamento ----------------
  await test('OS de outra oficina para o mesmo veículo não aparece', async () => {
    await db.quote.create({
      data: { companyId: comp2.id, clientId: clientOutra.id, veiculoId: v1.id, condicaoPagamento: 'À vista', validade: '7 dias', subtotal: 1, total: 1, status: 'Aprovado' },
    });
    assert.deepStrictEqual((await app_()).body.atendimentos, []);
  });

  await test('Isolamento: caminhão não vinculado, outro cliente, sem token', async () => {
    assert.strictEqual((await http('GET', `/app-motorista/veiculos/${v2.id}/manutencao`, tm)).status, 404);
    assert.strictEqual((await http('GET', `/app-motorista/veiculos/${vY.id}/manutencao`, tm)).status, 404);
    assert.strictEqual((await http('GET', `/portal-gestor/gestao-veiculos/veiculos/${v1.id}/manutencao`, tgY)).status, 404);
    assert.strictEqual((await http('GET', `/portal-gestor/gestao-veiculos/veiculos/${vY.id}/manutencao`, tgY)).status, 200);
    assert.strictEqual((await http('GET', `/app-motorista/veiculos/${v1.id}/manutencao`)).status, 401);
    assert.strictEqual((await http('GET', `/app-motorista/veiculos/${v1.id}/manutencao`, tgX)).status, 401);
  });

  // ---------------- Limpeza ----------------
  for (const c of [comp, comp2]) {
    await db.quote.deleteMany({ where: { companyId: c.id } });
    await db.solicitacaoOrcamento.deleteMany({ where: { companyId: c.id } });
    await db.appAuditoria.deleteMany({ where: { companyId: c.id } });
    await db.fleetDriver.deleteMany({ where: { companyId: c.id } });
    await db.vehicle.deleteMany({ where: { companyId: c.id } });
    await db.user.deleteMany({ where: { companyId: c.id } });
    await db.client.deleteMany({ where: { companyId: c.id } });
    await db.company.delete({ where: { id: c.id } });
  }
  server.close();

  const failed = results.filter(r => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✔' : '✘'} ${r.name}${r.ok ? '' : `\n    ${r.err}`}`);
  console.log(`\n${results.length - failed.length}/${results.length} testes passaram`);
  await db.$disconnect();
  process.exit(failed.length ? 1 : 0);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
