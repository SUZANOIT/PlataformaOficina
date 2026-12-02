/**
 * Teste de integração da Gestão de Veículos (App Motorista → Portal do Cliente).
 *
 * Cobre: envio de abastecimento e de arquivos pelo app, idempotência (reenvio,
 * envio em paralelo, chave divergente), vínculo do motorista com o caminhão,
 * imutabilidade no banco, localização do checklist, consultas do portal
 * (lista, detalhe, histórico, filtros) e isolamento entre clientes e oficinas.
 *
 *   GESTAO_VEICULOS_TEST_DB=1 DATABASE_URL=postgresql://... npx ts-node --transpile-only src/gestaoVeiculos/gestaoVeiculos.test.ts
 */
import assert from 'assert';
import { AddressInfo } from 'net';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import fs from 'fs';
import jwt from 'jsonwebtoken';
import os from 'os';
import path from 'path';

if (process.env.GESTAO_VEICULOS_TEST_DB !== '1') {
  console.error('Defina GESTAO_VEICULOS_TEST_DB=1 e um DATABASE_URL de teste para executar.');
  process.exit(1);
}
process.env.JWT_SECRET = process.env.JWT_SECRET || 'gestao-veiculos-test-secret-0123456789-abcdef';
// Arquivos em pasta local temporária (sem storage S3 no teste)
process.env.STORAGE_ACCESS_KEY = '';
process.env.STORAGE_SECRET_KEY = '';
process.env.GUIA_IMPOSTO_STORAGE_ACCESS_KEY = '';
process.env.GUIA_IMPOSTO_STORAGE_SECRET_KEY = '';
const DIR_LOCAL = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-test-'));
process.env.GESTAO_VEICULOS_LOCAL_DIR = DIR_LOCAL;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { app } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { basePrisma: db } = require('../lib/prisma');

const SFX = Math.random().toString(36).slice(2, 7).toUpperCase();
const SENHA = 'Estrada2026';
const CNPJ_POSTO = '11222333000181'; // CNPJ válido (dígitos verificadores)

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

async function http(method: string, p: string, token?: string, body?: any, headers: Record<string, string> = {}) {
  const r = await fetch(base + p, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, body: json, text };
}

// JPEG mínimo (assinatura FF D8 FF) com conteúdo variável
const jpeg = (marca: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`foto-${marca}-${SFX}`), Buffer.from([0xff, 0xd9])]);

async function enviarArquivo(token: string, id: string, campos: Record<string, string>, conteudo: Buffer, mime = 'image/jpeg') {
  const form = new FormData();
  for (const [k, v] of Object.entries(campos)) form.append(k, v);
  form.append('arquivo', new Blob([new Uint8Array(conteudo)], { type: mime }), 'foto.jpg');
  const r = await fetch(`${base}/app-motorista/arquivos/${id}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: form });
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

async function main() {
  const server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // ---------------- Seed ----------------
  const pwd = await bcrypt.hash('Oficina@123', 10);
  const comp = await db.company.create({ data: { razaoSocial: `Oficina GV ${SFX}`, cnpj: `GV${SFX}`, cnpjSemMascara: `GV${SFX}` } });
  const outra = await db.company.create({ data: { razaoSocial: `Outra GV ${SFX}`, cnpj: `OG${SFX}`, cnpjSemMascara: `OG${SFX}` } });
  const clientX = await db.client.create({ data: { nome: 'Transportes X', cnpj: `GX${SFX}`, companyId: comp.id } });
  const clientY = await db.client.create({ data: { nome: 'Transportes Y', cnpj: `GY${SFX}`, companyId: comp.id } });
  const clientZ = await db.client.create({ data: { nome: 'Transportes Z', cnpj: `GZ${SFX}`, companyId: outra.id } });
  const tok = (u: any) => jwt.sign({ id: u.id }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  const portalUser = async (c: any, comp: any, n: string) => tok(await db.user.create({
    data: { name: `Gestor ${n}`, email: `g${n}.${SFX}@t.local`, password: pwd, companyId: comp.id, clientId: c.id },
  }));
  const gestorX = await portalUser(clientX, comp, 'x');
  const gestorY = await portalUser(clientY, comp, 'y');
  const gestorZ = await portalUser(clientZ, outra, 'z');

  const mkV = (c: any, co: any, placa: string, extra: any = {}) => db.vehicle.create({
    data: { clienteId: c.id, companyId: co.id, placa: `${placa}${SFX}`, marca: 'Volvo', modelo: 'FH 540', anoFabricacao: 2022, anoModelo: 2023, kmAtual: 100000, ...extra },
  });
  const v1 = await mkV(clientX, comp, 'GA', { prefixo: 'F-101', subfrota: 'Contrato Norte' });
  const v2 = await mkV(clientX, comp, 'GB');
  const vY = await mkV(clientY, comp, 'GC');
  const vZ = await mkV(clientZ, outra, 'GD');

  async function motorista(c: any, co: any, nome: string, veiculos: string[]) {
    const cpf = gerarCpf();
    const d = await db.fleetDriver.create({ data: { companyId: co.id, clientId: c.id, nome, cpf } });
    if (veiculos.length) await db.fleetDriverVehicle.createMany({ data: veiculos.map(vehicleId => ({ driverId: d.id, vehicleId })) });
    await db.fleetDriverCredential.create({ data: { driverId: d.id, senhaHash: await bcrypt.hash(SENHA, 10), mustChangePassword: false } });
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf, senha: SENHA });
    assert.strictEqual(l.status, 200, l.text);
    return { d, cpf, token: l.body.accessToken as string };
  }
  const ana = await motorista(clientX, comp, 'Ana', [v1.id]);
  const beto = await motorista(clientX, comp, 'Beto', [v2.id]);
  const yuri = await motorista(clientY, comp, 'Yuri', [vY.id]);
  const zeca = await motorista(clientZ, outra, 'Zeca', [vZ.id]);

  const abastecimento = (vehicleId: string, extra: any = {}) => ({
    id: crypto.randomUUID(), vehicleId, km: 100500, combustivel: 'DIESEL_S10', litros: 200, valorLitro: 6.19, valorTotal: 1238,
    postoNome: 'Posto Estrada', postoCnpj: CNPJ_POSTO, observacoes: 'Tanque cheio',
    abastecidoEm: new Date(Date.now() - 60 * 60 * 1000).toISOString(), criadoEm: new Date(Date.now() - 55 * 60 * 1000).toISOString(),
    localizacao: { latitude: -23.55, longitude: -46.63, precisaoMetros: 12 },
    ...extra,
  });

  // ---------------- Abastecimento: envio e idempotência ----------------
  const ab1 = abastecimento(v1.id);
  await test('Abastecimento: motorista vinculado registra (201) com cliente, contrato e datas', async () => {
    const r = await http('POST', '/app-motorista/abastecimentos', ana.token, ab1, { 'Idempotency-Key': ab1.id });
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.duplicado, false);
    assert.strictEqual(r.body.litros, 200);
    assert.strictEqual(r.body.posto.cnpj, '11.222.333/0001-81');
    assert.ok(r.body.sincronizadoEm && r.body.criadoEm);
    const row = await db.abastecimento.findUnique({ where: { id: ab1.id } });
    assert.strictEqual(row.clientId, clientX.id);
    assert.strictEqual(row.companyId, comp.id);
    assert.strictEqual(row.vehicleId, v1.id);
    assert.strictEqual(row.driverId, ana.d.id);
    assert.strictEqual(row.subfrota, 'Contrato Norte');
    assert.ok(!row.autorCpf.includes(ana.cpf.slice(0, 3)), 'CPF gravado mascarado');
    const v = await db.vehicle.findUnique({ where: { id: v1.id } });
    assert.strictEqual(v.kmAtual, 100500, 'KM do abastecimento atualiza o cadastro (só para cima)');
  });

  await test('Idempotência: reenvio do mesmo abastecimento devolve 200 sem duplicar', async () => {
    const r = await http('POST', '/app-motorista/abastecimentos', ana.token, ab1);
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.duplicado, true);
    assert.strictEqual(await db.abastecimento.count({ where: { id: ab1.id } }), 1);
  });

  await test('Idempotência: 6 envios em paralelo com a mesma chave gravam um registro', async () => {
    const ab = abastecimento(v1.id, { km: 100600 });
    const rs = await Promise.all(Array.from({ length: 6 }, () => http('POST', '/app-motorista/abastecimentos', ana.token, ab)));
    const status = rs.map(r => r.status).sort();
    assert.ok(status.every(s => s === 200 || s === 201), JSON.stringify(status));
    assert.strictEqual(status.filter(s => s === 201).length, 1, JSON.stringify(status));
    assert.strictEqual(await db.abastecimento.count({ where: { id: ab.id } }), 1);
  });

  await test('Idempotência: mesma chave com conteúdo diferente → 409', async () => {
    const r = await http('POST', '/app-motorista/abastecimentos', ana.token, { ...ab1, litros: 150, valorTotal: 928.5 });
    assert.strictEqual(r.status, 409, r.text);
    assert.strictEqual(r.body.code, 'ID_EM_USO');
  });

  await test('Idempotência: chave de outro motorista → 409 (não revela o registro)', async () => {
    const r = await http('POST', '/app-motorista/abastecimentos', beto.token, { ...ab1, vehicleId: v2.id });
    assert.strictEqual(r.status, 409, r.text);
    assert.ok(!JSON.stringify(r.body).includes('Ana'));
  });

  await test('Idempotência: cabeçalho Idempotency-Key diferente do id → 400', async () => {
    const ab = abastecimento(v1.id);
    const r = await http('POST', '/app-motorista/abastecimentos', ana.token, ab, { 'Idempotency-Key': crypto.randomUUID() });
    assert.strictEqual(r.status, 400, r.text);
    assert.strictEqual(r.body.code, 'CHAVE_DIVERGENTE');
  });

  // ---------------- Vínculo motorista × veículo ----------------
  await test('Vínculo: motorista não envia abastecimento de caminhão não vinculado (mesmo cliente)', async () => {
    const r = await http('POST', '/app-motorista/abastecimentos', ana.token, abastecimento(v2.id));
    assert.strictEqual(r.status, 404, r.text);
    assert.strictEqual(r.body.code, 'VEHICLE_NOT_LINKED');
  });

  await test('Vínculo: motorista não envia para caminhão de outro cliente ou oficina', async () => {
    for (const vid of [vY.id, vZ.id]) {
      const r = await http('POST', '/app-motorista/abastecimentos', ana.token, abastecimento(vid));
      assert.strictEqual(r.status, 404, r.text);
    }
    assert.strictEqual(await db.abastecimento.count({ where: { vehicleId: { in: [vY.id, vZ.id] } } }), 0);
  });

  await test('Vínculo: abastecimento sem veículo é recusado', async () => {
    const { vehicleId: _v, ...sem } = abastecimento(v1.id);
    const r = await http('POST', '/app-motorista/abastecimentos', ana.token, sem);
    assert.strictEqual(r.status, 400, r.text);
  });

  await test('Validação: valor total divergente e CNPJ inválido → 422', async () => {
    const a = await http('POST', '/app-motorista/abastecimentos', ana.token, abastecimento(v1.id, { valorTotal: 500 }));
    assert.strictEqual(a.status, 422, a.text);
    assert.strictEqual(a.body.code, 'VALOR_TOTAL_DIVERGENTE');
    const b = await http('POST', '/app-motorista/abastecimentos', ana.token, abastecimento(v1.id, { postoCnpj: '11222333000100' }));
    assert.strictEqual(b.status, 422, b.text);
    assert.strictEqual(b.body.code, 'CNPJ_INVALIDO');
  });

  // ---------------- Checklist com localização e fotos ----------------
  let modelo: any;
  let insp: any;
  await test('Checklist: envio com localização (campo opcional) é gravado', async () => {
    modelo = (await http('GET', '/app-motorista/checklist/modelo', ana.token)).body;
    const itens = modelo.categorias.flatMap((c: any) => c.itens);
    const naoOk = itens.find((it: any) => !it.impeditivo);
    insp = {
      id: crypto.randomUUID(), tipo: 'PRE_VIAGEM', vehicleId: v1.id, km: 100700, modeloId: modelo.modeloId, modeloVersao: modelo.versao,
      iniciadaEm: new Date(Date.now() - 20 * 60 * 1000).toISOString(), finalizadaEm: new Date().toISOString(), declaracaoAceita: true,
      observacoes: 'Saída para Campinas', localizacao: { latitude: -22.9, longitude: -47.06, precisaoMetros: 8 },
      respostas: itens.map((it: any) => it.id === naoOk.id ? { itemId: it.id, resposta: 'NAO_OK', observacao: 'Lanterna trincada' } : { itemId: it.id, resposta: 'OK' }),
    };
    insp.itemNaoOk = naoOk.id;
    const { itemNaoOk: _x, ...envio } = insp;
    const r = await http('POST', '/app-motorista/inspecoes', ana.token, envio);
    assert.strictEqual(r.status, 201, r.text);
    assert.deepStrictEqual(r.body.localizacao, { latitude: -22.9, longitude: -47.06, precisaoMetros: 8 });
  });

  await test('Checklist: envio sem localização (app antigo) continua aceito', async () => {
    const itens = modelo.categorias.flatMap((c: any) => c.itens);
    const r = await http('POST', '/app-motorista/inspecoes', beto.token, {
      id: crypto.randomUUID(), tipo: 'PRE_VIAGEM', vehicleId: v2.id, km: 100100, modeloId: modelo.modeloId, modeloVersao: modelo.versao,
      iniciadaEm: new Date(Date.now() - 600000).toISOString(), finalizadaEm: new Date().toISOString(), declaracaoAceita: true,
      respostas: itens.map((it: any) => ({ itemId: it.id, resposta: 'OK' })),
    });
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.localizacao, null);
  });

  const fotoId = crypto.randomUUID();
  await test('Arquivos: foto do item e comprovante gravados; reenvio idempotente', async () => {
    const campos = { registroTipo: 'INSPECAO', registroId: insp.id, tipo: 'FOTO_ITEM', itemId: insp.itemNaoOk, capturadoEm: new Date().toISOString() };
    const a = await enviarArquivo(ana.token, fotoId, campos, jpeg('item'));
    assert.strictEqual(a.status, 201, a.text);
    const b = await enviarArquivo(ana.token, fotoId, campos, jpeg('item'));
    assert.strictEqual(b.status, 200, b.text);
    assert.strictEqual(b.body.duplicado, true);
    assert.strictEqual(await db.gestaoVeiculoArquivo.count({ where: { id: fotoId } }), 1);
    const c = await enviarArquivo(ana.token, fotoId, campos, jpeg('outra'));
    assert.strictEqual(c.status, 409, c.text);
    const comp = await enviarArquivo(ana.token, crypto.randomUUID(), { registroTipo: 'ABASTECIMENTO', registroId: ab1.id, tipo: 'COMPROVANTE' }, Buffer.from('%PDF-1.4 nota fiscal'), 'application/pdf');
    assert.strictEqual(comp.status, 201, comp.text);
    assert.strictEqual(comp.body.contentType, 'application/pdf');
  });

  await test('Arquivos: tipo falso (não é imagem) → 415; registro de outro motorista → 404', async () => {
    const a = await enviarArquivo(ana.token, crypto.randomUUID(), { registroTipo: 'INSPECAO', registroId: insp.id, tipo: 'FOTO_CHECKLIST' }, Buffer.from('<html>oi</html>'));
    assert.strictEqual(a.status, 415, a.text);
    const b = await enviarArquivo(beto.token, crypto.randomUUID(), { registroTipo: 'INSPECAO', registroId: insp.id, tipo: 'FOTO_CHECKLIST' }, jpeg('b'));
    assert.strictEqual(b.status, 404, b.text);
    const c = await enviarArquivo(yuri.token, crypto.randomUUID(), { registroTipo: 'ABASTECIMENTO', registroId: ab1.id, tipo: 'COMPROVANTE' }, jpeg('c'));
    assert.strictEqual(c.status, 404, c.text);
  });

  // ---------------- Imutabilidade ----------------
  await test('Imutabilidade: o banco recusa alterar abastecimento e arquivo do app', async () => {
    await assert.rejects(() => db.abastecimento.update({ where: { id: ab1.id }, data: { litros: 1 } }), /imutável/);
    await assert.rejects(() => db.gestaoVeiculoArquivo.update({ where: { id: fotoId }, data: { tipo: 'FOTO_CHECKLIST' } }), /imutável/);
    const r = await http('PUT', `/app-motorista/abastecimentos/${ab1.id}`, ana.token, ab1);
    assert.strictEqual(r.status, 404, 'sem rota de alteração no app');
  });

  await test('Vínculo: após o gestor desvincular, o motorista não envia mais arquivos do caminhão', async () => {
    await db.fleetDriverVehicle.deleteMany({ where: { driverId: ana.d.id, vehicleId: v1.id } });
    const r = await enviarArquivo(ana.token, crypto.randomUUID(), { registroTipo: 'INSPECAO', registroId: insp.id, tipo: 'FOTO_CHECKLIST' }, jpeg('d'));
    assert.strictEqual(r.status, 404, r.text);
    await db.fleetDriverVehicle.create({ data: { driverId: ana.d.id, vehicleId: v1.id } });
  });

  // Registros de Y e Z (para o isolamento)
  const abY = abastecimento(vY.id);
  assert.strictEqual((await http('POST', '/app-motorista/abastecimentos', yuri.token, abY)).status, 201);
  const abZ = abastecimento(vZ.id);
  assert.strictEqual((await http('POST', '/app-motorista/abastecimentos', zeca.token, abZ)).status, 201);

  // ---------------- Portal ----------------
  await test('Portal: lista os veículos do cliente com motorista, último checklist e abastecimento', async () => {
    const r = await http('GET', '/portal-gestor/gestao-veiculos/veiculos', gestorX);
    assert.strictEqual(r.status, 200, r.text);
    assert.deepStrictEqual(r.body.map((v: any) => v.id).sort(), [v1.id, v2.id].sort());
    const a = r.body.find((v: any) => v.id === v1.id);
    assert.strictEqual(a.numeroFrota, 'F-101');
    assert.ok(a.motoristas.some((m: any) => m.nome === 'Ana'));
    assert.ok(a.ultimoChecklist?.finalizadaEm);
    assert.ok(a.ultimoAbastecimento?.abastecidoEm);
  });

  await test('Portal: checklist completo separa aprovados e reprovados, com fotos e localização', async () => {
    const lista = await http('GET', `/portal-gestor/gestao-veiculos/checklists?vehicleId=${v1.id}`, gestorX);
    assert.strictEqual(lista.status, 200, lista.text);
    assert.strictEqual(lista.body.length, 1);
    const r = await http('GET', `/portal-gestor/gestao-veiculos/checklists/${insp.id}`, gestorX);
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.reprovados.length, 1);
    assert.strictEqual(r.body.reprovados[0].fotos[0], fotoId);
    assert.strictEqual(r.body.aprovados.length, r.body.totais.respostas - 1);
    assert.strictEqual(r.body.localizacao.latitude, -22.9);
    assert.strictEqual(r.body.motorista.nome, 'Ana');
    assert.ok(r.body.motorista.cpf.startsWith('***'));
    assert.strictEqual(r.body.observacoes, 'Saída para Campinas');
    const foto = await fetch(`${base}/portal-gestor/gestao-veiculos/arquivos/${fotoId}/conteudo`, { headers: { Authorization: `Bearer ${gestorX}` } });
    assert.strictEqual(foto.status, 200);
    assert.strictEqual(foto.headers.get('content-type'), 'image/jpeg');
    assert.ok(Buffer.from(await foto.arrayBuffer()).equals(jpeg('item')));
  });

  await test('Portal: abastecimentos em ordem cronológica com resumo', async () => {
    const r = await http('GET', `/portal-gestor/gestao-veiculos/abastecimentos?vehicleId=${v1.id}&ordem=asc`, gestorX);
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.abastecimentos.length, 2);
    const datas = r.body.abastecimentos.map((a: any) => new Date(a.abastecidoEm).getTime());
    assert.ok(datas[0] <= datas[1]);
    assert.strictEqual(r.body.resumo.quantidade, 2);
    const d = await http('GET', `/portal-gestor/gestao-veiculos/abastecimentos/${ab1.id}`, gestorX);
    assert.strictEqual(d.status, 200, d.text);
    assert.strictEqual(d.body.arquivos.length, 1);
    assert.strictEqual(d.body.arquivos[0].tipo, 'COMPROVANTE');
  });

  await test('Portal: histórico reúne checklist, abastecimento, ocorrência e arquivos; filtros por tipo, motorista, placa e período', async () => {
    const r = await http('GET', `/portal-gestor/gestao-veiculos/historico?vehicleId=${v1.id}`, gestorX);
    assert.strictEqual(r.status, 200, r.text);
    const tipos = new Set(r.body.eventos.map((e: any) => e.tipo));
    for (const t of ['CHECKLIST', 'ABASTECIMENTO', 'OCORRENCIA', 'ARQUIVO']) assert.ok(tipos.has(t), `falta ${t}`);
    const datas = r.body.eventos.map((e: any) => new Date(e.data).getTime());
    assert.deepStrictEqual(datas, [...datas].sort((a, b) => b - a), 'mais recente primeiro');

    const so = await http('GET', '/portal-gestor/gestao-veiculos/historico?tipo=OCORRENCIA', gestorX);
    assert.ok(so.body.eventos.length >= 1 && so.body.eventos.every((e: any) => e.tipo === 'OCORRENCIA'));
    const oc = await http('GET', `/portal-gestor/gestao-veiculos/ocorrencias/${so.body.eventos[0].id}`, gestorX);
    assert.strictEqual(oc.status, 200, oc.text);
    assert.strictEqual(oc.body.fotos[0].id, fotoId);

    const beto = await http('GET', `/portal-gestor/gestao-veiculos/historico?motoristaId=${(await db.fleetDriver.findFirst({ where: { nome: 'Beto', clientId: clientX.id } })).id}`, gestorX);
    assert.ok(beto.body.eventos.length >= 1 && beto.body.eventos.every((e: any) => e.veiculo.id === v2.id));

    const placa = await http('GET', `/portal-gestor/gestao-veiculos/historico?placa=GB${SFX}`, gestorX);
    assert.ok(placa.body.eventos.length >= 1 && placa.body.eventos.every((e: any) => e.veiculo.id === v2.id));

    const futuro = await http('GET', '/portal-gestor/gestao-veiculos/historico?de=2099-01-01', gestorX);
    assert.strictEqual(futuro.body.eventos.length, 0);
  });

  // ---------------- Isolamento entre clientes ----------------
  await test('Isolamento: cliente Y não vê veículos nem registros do cliente X', async () => {
    const lista = await http('GET', '/portal-gestor/gestao-veiculos/veiculos', gestorY);
    assert.deepStrictEqual(lista.body.map((v: any) => v.id), [vY.id]);
    for (const p of [
      `/gestao-veiculos/veiculos/${v1.id}`,
      `/gestao-veiculos/checklists/${insp.id}`,
      `/gestao-veiculos/abastecimentos/${ab1.id}`,
      `/gestao-veiculos/arquivos/${fotoId}/conteudo`,
    ]) {
      const r = await http('GET', `/portal-gestor${p}`, gestorY);
      assert.strictEqual(r.status, 404, `${p}: ${r.status}`);
    }
    for (const p of [`/checklists?vehicleId=${v1.id}`, `/abastecimentos?vehicleId=${v1.id}`]) {
      const r = await http('GET', `/portal-gestor/gestao-veiculos${p}`, gestorY);
      assert.strictEqual(r.status, 200, r.text);
      assert.strictEqual((r.body.abastecimentos || r.body).length, 0, p);
    }
    const h = await http('GET', `/portal-gestor/gestao-veiculos/historico?vehicleId=${v1.id}`, gestorY);
    assert.strictEqual(h.body.eventos.length, 0);
    const hy = await http('GET', '/portal-gestor/gestao-veiculos/historico', gestorY);
    assert.ok(hy.body.eventos.every((e: any) => e.veiculo.id === vY.id));
    const mot = await http('GET', '/portal-gestor/gestao-veiculos/motoristas', gestorY);
    assert.deepStrictEqual(mot.body.map((m: any) => m.nome), ['Yuri']);
  });

  await test('Isolamento: cliente de outra oficina não vê nada da oficina', async () => {
    const lista = await http('GET', '/portal-gestor/gestao-veiculos/veiculos', gestorZ);
    assert.deepStrictEqual(lista.body.map((v: any) => v.id), [vZ.id]);
    const r = await http('GET', `/portal-gestor/gestao-veiculos/abastecimentos/${abY.id}`, gestorZ);
    assert.strictEqual(r.status, 404);
    const x = await http('GET', `/portal-gestor/gestao-veiculos/abastecimentos/${abZ.id}`, gestorX);
    assert.strictEqual(x.status, 404);
  });

  await test('Portal: usuário da oficina (não portal) não acessa a Gestão de Veículos do portal', async () => {
    const admin = await db.user.create({ data: { name: 'Admin', email: `adm.${SFX}@t.local`, password: pwd, roleAdmin: true, companyId: comp.id } });
    const r = await http('GET', '/portal-gestor/gestao-veiculos/veiculos', tok(admin));
    assert.strictEqual(r.status, 403, r.text);
  });

  // ---------------- Limpeza ----------------
  server.close();
  for (const c of [comp, outra]) {
    await db.appAuditoria.deleteMany({ where: { companyId: c.id } });
    await db.gestaoVeiculoArquivo.deleteMany({ where: { companyId: c.id } });
    await db.abastecimento.deleteMany({ where: { companyId: c.id } });
    await db.inspecao.deleteMany({ where: { companyId: c.id } });
    await db.checklistModelo.deleteMany({ where: { companyId: c.id } });
    await db.fleetDriver.deleteMany({ where: { companyId: c.id } });
    await db.vehicle.deleteMany({ where: { companyId: c.id } });
    await db.user.deleteMany({ where: { companyId: c.id } });
    await db.client.deleteMany({ where: { companyId: c.id } });
    await db.company.delete({ where: { id: c.id } });
  }
  fs.rmSync(DIR_LOCAL, { recursive: true, force: true });
  await db.$disconnect();

  const failed = results.filter(r => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✔' : '✘'} ${r.name}${r.ok ? '' : `\n    ${r.err}`}`);
  console.log(`\n${results.length - failed.length}/${results.length} testes passaram`);
  process.exit(failed.length ? 1 : 0);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
