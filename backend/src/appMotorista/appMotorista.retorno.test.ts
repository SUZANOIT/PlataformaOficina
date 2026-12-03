/**
 * Teste de integração do App Motorista — Fase 6 (checklist de retorno).
 *
 * Cobre: modelo de retorno, viagem aberta (saída aprovada sem retorno), dados
 * de chegada (KM, combustível, condição geral), comparação saída × retorno
 * com identificação de avarias novas, encerramento da viagem, bloqueio por
 * falha impeditiva no retorno e configuração do modelo pela oficina.
 *
 *   APP_MOTORISTA_TEST_DB=1 DATABASE_URL=postgresql://... npx ts-node --transpile-only src/appMotorista/appMotorista.retorno.test.ts
 */
import assert from 'assert';
import { AddressInfo } from 'net';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';

if (process.env.APP_MOTORISTA_TEST_DB !== '1') {
  console.error('Defina APP_MOTORISTA_TEST_DB=1 e um DATABASE_URL de teste para executar.');
  process.exit(1);
}
process.env.JWT_SECRET = process.env.JWT_SECRET || 'app-motorista-test-secret-0123456789-abcdef';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { app } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { basePrisma: db } = require('../lib/prisma');

const SFX = Math.random().toString(36).slice(2, 7).toUpperCase();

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



const SENHA = 'Estrada2026';


async function main() {
  const server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const pwd = await bcrypt.hash('Oficina@123', 10);
  const comp = await db.company.create({ data: { razaoSocial: `Oficina F6 ${SFX}`, cnpj: `F6${SFX}`, cnpjSemMascara: `F6${SFX}` } });
  const clientX = await db.client.create({ data: { nome: 'Transportes X', cnpj: `X6${SFX}`, companyId: comp.id } });
  const adminOf = await db.user.create({ data: { name: 'Admin', email: `a6.${SFX}@t.local`, password: pwd, roleAdmin: true, companyId: comp.id } });
  const tok = (u: any) => jwt.sign({ id: u.id }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  const v1 = await db.vehicle.create({ data: { clienteId: clientX.id, companyId: comp.id, placa: `F6A${SFX}`, marca: 'Volvo', modelo: 'FH', anoFabricacao: 2022, anoModelo: 2023, kmAtual: 50000 } });

  async function motorista(nome: string) {
    const cpf = gerarCpf();
    const d = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: clientX.id, nome, cpf } });
    await db.fleetDriverVehicle.create({ data: { driverId: d.id, vehicleId: v1.id } });
    await db.fleetDriverCredential.create({ data: { driverId: d.id, senhaHash: await bcrypt.hash(SENHA, 10), mustChangePassword: false } });
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf, senha: SENHA });
    return l.body.accessToken as string;
  }
  const ana = await motorista('Ana');
  const beto = await motorista('Beto');

  const modelos: Record<string, any> = {};
  const respostas = (tipo: string, ajustes: Record<string, any> = {}) => modelos[tipo].categorias.flatMap((c: any) => c.itens).map((it: any) => ({
    itemId: it.id, resposta: 'OK', ...((ajustes[it.descricao] || {}) as object),
  }));
  const envio = (tipo: string, km: number, ajustes: Record<string, any> = {}, extra: any = {}) => ({
    id: crypto.randomUUID(), tipo, vehicleId: v1.id, km, modeloId: modelos[tipo].modeloId, modeloVersao: modelos[tipo].versao,
    iniciadaEm: new Date(Date.now() - 600000).toISOString(), finalizadaEm: new Date().toISOString(), declaracaoAceita: true,
    respostas: respostas(tipo, ajustes),
    ...(tipo === 'RETORNO' ? { combustivel: 'METADE', condicaoGeral: 'BOA' } : {}),
    ...extra,
  });
  const naoOk = (observacao: string) => ({ resposta: 'NAO_OK', observacao });
  const veiculo = async (t: string) => (await http('GET', `/app-motorista/veiculos/${v1.id}`, t)).body;

  await test('Modelo de retorno padrão: pneus, avarias, mecânica e implemento', async () => {
    for (const tipo of ['PRE_VIAGEM', 'RETORNO']) modelos[tipo] = (await http('GET', `/app-motorista/checklist/modelo?tipo=${tipo}`, ana)).body;
    assert.strictEqual(modelos.RETORNO.tipo, 'RETORNO');
    assert.strictEqual(modelos.RETORNO.totalItens, 21);
    assert.deepStrictEqual(modelos.RETORNO.categorias.map((c: any) => c.codigo), ['A', 'B', 'D', 'F']);
    assert.notStrictEqual(modelos.RETORNO.modeloId, modelos.PRE_VIAGEM.modeloId);
  });

  await test('Retorno sem viagem aberta → 409', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana, envio('RETORNO', 50100));
    assert.strictEqual(r.status, 409, r.text);
    assert.strictEqual(r.body.code, 'SEM_VIAGEM_ABERTA');
  });

  let saida: any;
  await test('Saída aprovada abre a viagem', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana, envio('PRE_VIAGEM', 50200, { 'Para-choques': naoOk('Amassado leve') }));
    assert.strictEqual(r.status, 201, r.text);
    saida = r.body;
    assert.strictEqual(r.body.veiculoAtual.situacao.codigo, 'LIBERADO');
    assert.strictEqual(r.body.veiculoAtual.viagemAberta.inspecaoSaidaId, saida.id);
    assert.strictEqual(r.body.veiculoAtual.viagemAberta.kmSaida, 50200);
  });

  await test('Validações do retorno: dados de chegada e KM', async () => {
    const semComb = await http('POST', '/app-motorista/inspecoes', ana, envio('RETORNO', 50300, {}, { combustivel: null }));
    assert.strictEqual(semComb.body.code, 'DADOS_CHEGADA', semComb.text);
    const kmMenor = await http('POST', '/app-motorista/inspecoes', ana, envio('RETORNO', 50199));
    assert.strictEqual(kmMenor.body.code, 'KM_MENOR');
    const preComComb = await http('POST', '/app-motorista/inspecoes', ana, envio('PRE_VIAGEM', 50200, {}, { combustivel: 'CHEIO' }));
    assert.strictEqual(preComComb.status, 400, preComComb.text);
  });

  let retorno: any;
  await test('Retorno compara com a saída e identifica avarias novas', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', beto, envio('RETORNO', 50850, {
      Pneus: naoOk('Pneu traseiro cortado'),
      'Para-choques': naoOk('Amassado continua'),
      'Avarias na lataria e cabine': naoOk('Risco na porta'),
    }, { combustivel: 'UM_QUARTO', condicaoGeral: 'REGULAR', observacoes: 'Chuva forte na volta' }));
    assert.strictEqual(r.status, 201, r.text);
    retorno = r.body;
    assert.strictEqual(r.body.tipo, 'RETORNO');
    assert.strictEqual(r.body.saida.id, saida.id);
    assert.strictEqual(r.body.kmRodados, 650);
    assert.strictEqual(r.body.combustivel, 'UM_QUARTO');
    assert.strictEqual(r.body.condicaoGeral, 'REGULAR');
    const por = (d: string) => r.body.respostas.find((x: any) => x.descricao === d);
    assert.strictEqual(por('Pneus').novaAvaria, true);
    assert.strictEqual(por('Pneus').respostaSaida, 'OK');
    assert.strictEqual(por('Para-choques').novaAvaria, false, 'já estava NÃO OK na saída');
    assert.strictEqual(por('Para-choques').respostaSaida, 'NAO_OK');
    assert.strictEqual(por('Avarias na lataria e cabine').novaAvaria, true, 'não avaliado na saída conta como novo');
    assert.strictEqual(por('Avarias na lataria e cabine').respostaSaida, null);
    assert.strictEqual(r.body.totalNovasAvarias, 2);
    assert.strictEqual(r.body.status, 'REPROVADO', 'pneu é impeditivo');
  });

  await test('Retorno encerra a viagem: caminhão bloqueado, sem viagem aberta, KM atualizado', async () => {
    const v = await veiculo(ana);
    assert.strictEqual(v.viagemAberta, null);
    assert.strictEqual(v.situacao.codigo, 'BLOQUEADO');
    assert.strictEqual(v.kmAtual, 50850);
    assert.strictEqual(v.ultimoChecklist.tipo, 'RETORNO');
    const o = await db.ocorrencia.findMany({ where: { inspecaoId: retorno.id }, orderBy: { item: 'asc' } });
    assert.deepStrictEqual(o.map((x: any) => [x.item, x.novaAvaria]), [['Avarias na lataria e cabine', true], ['Para-choques', false], ['Pneus', true]]);
  });

  await test('Mesma viagem não pode ter dois retornos', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana, envio('RETORNO', 50900));
    assert.strictEqual(r.status, 409, r.text);
    assert.strictEqual(r.body.code, 'SEM_VIAGEM_ABERTA');
  });

  await test('Saída mostra o retorno que a encerrou', async () => {
    const d = await http('GET', `/app-motorista/inspecoes/${saida.id}`, ana);
    assert.strictEqual(d.body.retorno.id, retorno.id);
  });

  await test('Oficina vê as avarias novas', async () => {
    const r = await http('GET', '/checklist-app/ocorrencias', tok(adminOf));
    const pneu = r.body.ocorrencias.find((o: any) => o.item === 'Pneus');
    assert.strictEqual(pneu.novaAvaria, true);
    assert.strictEqual(pneu.inspecao.tipo, 'RETORNO');
    for (const o of r.body.ocorrencias.filter((x: any) => x.impeditiva)) {
      await http('PUT', `/checklist-app/ocorrencias/${o.id}/resolver`, tok(adminOf), { resolucao: 'Pneu trocado' });
    }
  });

  await test('Nova saída e retorno sem problemas: caminhão volta a Disponível', async () => {
    const s = await http('POST', '/app-motorista/inspecoes', ana, envio('PRE_VIAGEM', 50900));
    assert.strictEqual(s.body.veiculoAtual.situacao.codigo, 'LIBERADO');
    // Status oficial do veículo (o mesmo da Frota e do Portal): check-out põe Em Uso
    assert.strictEqual((await db.vehicle.findUnique({ where: { id: v1.id } }))!.status, 'Em Uso');
    const r = await http('POST', '/app-motorista/inspecoes', ana, envio('RETORNO', 51000));
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.status, 'APROVADO');
    assert.strictEqual(r.body.totalNovasAvarias, 0);
    assert.strictEqual(r.body.veiculoAtual.situacao.codigo, 'DISPONIVEL');
    // Check-in devolve o status oficial para Disponível
    assert.strictEqual((await db.vehicle.findUnique({ where: { id: v1.id } }))!.status, 'Disponível');
    assert.strictEqual(r.body.veiculoAtual.liberadoParaViagem, false, 'próxima viagem exige novo pré-viagem');
  });

  await test('Saída reprovada não abre viagem', async () => {
    const s = await http('POST', '/app-motorista/inspecoes', ana, envio('PRE_VIAGEM', 51000, { Freios: naoOk('Sem freio') }));
    assert.strictEqual(s.body.status, 'REPROVADO');
    assert.strictEqual(s.body.veiculoAtual.viagemAberta, null);
    const r = await http('POST', '/app-motorista/inspecoes', ana, envio('RETORNO', 51010));
    assert.strictEqual(r.body.code, 'SEM_VIAGEM_ABERTA');
  });

  await test('Oficina configura o modelo de retorno separado do pré-viagem', async () => {
    const m = (await http('GET', '/checklist-app/modelo?tipo=RETORNO', tok(adminOf))).body;
    assert.strictEqual(m.tipo, 'RETORNO');
    const r = await http('PUT', '/checklist-app/modelo', tok(adminOf), { tipo: 'RETORNO', versao: m.versao, itens: m.itens.filter((it: any) => it.descricao !== 'Painel') });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.itens.length, 20);
    const pre = (await http('GET', '/checklist-app/modelo', tok(adminOf))).body;
    assert.strictEqual(pre.itens.length, 52);
  });

  // ---------------- Limpeza ----------------
  await db.appAuditoria.deleteMany({ where: { companyId: comp.id } });
  await db.inspecao.updateMany({ where: { companyId: comp.id }, data: { inspecaoSaidaId: null } });
  await db.inspecao.deleteMany({ where: { companyId: comp.id } });
  await db.checklistModelo.deleteMany({ where: { companyId: comp.id } });
  await db.fleetDriver.deleteMany({ where: { companyId: comp.id } });
  await db.vehicle.deleteMany({ where: { companyId: comp.id } });
  await db.user.deleteMany({ where: { companyId: comp.id } });
  await db.client.deleteMany({ where: { companyId: comp.id } });
  await db.company.delete({ where: { id: comp.id } });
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
