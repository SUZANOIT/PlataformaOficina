/**
 * Teste de integração do App Motorista — Fase 5 (checklist pré-viagem).
 *
 * Cobre: checklist padrão A–F criado por oficina, validações do envio,
 * resultado calculado no servidor (aprovado, ressalvas, reprovado por falha
 * impeditiva), bloqueio do caminhão até a oficina resolver, idempotência do
 * envio, imutabilidade, KM, versão do modelo, configuração pela oficina,
 * histórico por autor e isolamento entre oficinas.
 *
 *   APP_MOTORISTA_TEST_DB=1 DATABASE_URL=postgresql://... npx ts-node --transpile-only src/appMotorista/appMotorista.inspecoes.test.ts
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

  // ---------------- Seed ----------------
  const pwd = await bcrypt.hash('Oficina@123', 10);
  const comp = await db.company.create({ data: { razaoSocial: `Oficina F5 ${SFX}`, cnpj: `F5${SFX}`, cnpjSemMascara: `F5${SFX}` } });
  const outra = await db.company.create({ data: { razaoSocial: `Outra F5 ${SFX}`, cnpj: `O5${SFX}`, cnpjSemMascara: `O5${SFX}` } });
  const clientX = await db.client.create({ data: { nome: 'Transportes X', cnpj: `X5${SFX}`, companyId: comp.id } });
  const adminOf = await db.user.create({ data: { name: 'Admin Oficina', email: `a5.${SFX}@t.local`, password: pwd, roleAdmin: true, companyId: comp.id } });
  const atendente = await db.user.create({ data: { name: 'Atendente', email: `t5.${SFX}@t.local`, password: pwd, roleOrcamentista: true, companyId: comp.id } });
  const adminOutra = await db.user.create({ data: { name: 'Admin Outra', email: `o5.${SFX}@t.local`, password: pwd, roleAdmin: true, companyId: outra.id } });
  const tok = (u: any) => jwt.sign({ id: u.id }, process.env.JWT_SECRET!, { expiresIn: '1h' });

  const mkV = (placa: string, km = 100000) => db.vehicle.create({
    data: { clienteId: clientX.id, companyId: comp.id, placa: `${placa}${SFX}`, marca: 'Volvo', modelo: 'FH 540', anoFabricacao: 2022, anoModelo: 2023, kmAtual: km },
  });
  const v1 = await mkV('F5A');
  const v2 = await mkV('F5B');
  const vSemVinculo = await mkV('F5C');

  async function motorista(nome: string, veiculos: string[]) {
    const cpf = gerarCpf();
    const d = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: clientX.id, nome, cpf } });
    await db.fleetDriverVehicle.createMany({ data: veiculos.map(vehicleId => ({ driverId: d.id, vehicleId })) });
    await db.fleetDriverCredential.create({ data: { driverId: d.id, senhaHash: await bcrypt.hash(SENHA, 10), mustChangePassword: false } });
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf, senha: SENHA });
    assert.strictEqual(l.status, 200, l.text);
    return { d, token: l.body.accessToken as string };
  }
  const ana = await motorista('Ana', [v1.id, v2.id]);
  const beto = await motorista('Beto', [v1.id]);

  let modelo: any;
  const itens = () => modelo.categorias.flatMap((c: any) => c.itens);
  const respostasOk = (ajustes: Record<string, { resposta: string; observacao?: string }> = {}) => itens().map((it: any) => ({
    itemId: it.id, resposta: 'OK', respondidoEm: new Date().toISOString(), ...((ajustes[it.descricao] || {}) as object),
  }));
  const inspecao = (vehicleId: string, km: number, respostas = respostasOk(), extra: any = {}) => ({
    id: crypto.randomUUID(), tipo: 'PRE_VIAGEM', vehicleId, km, modeloId: modelo.modeloId, modeloVersao: modelo.versao,
    iniciadaEm: new Date(Date.now() - 15 * 60 * 1000).toISOString(), finalizadaEm: new Date().toISOString(),
    declaracaoAceita: true, respostas, ...extra,
  });
  const veiculoNoApp = async (token: string, id: string) => (await http('GET', `/app-motorista/veiculos/${id}`, token)).body;

  // ---------------- Modelo ----------------
  await test('Modelo: primeira consulta cria o checklist padrão A–F', async () => {
    const r = await http('GET', '/app-motorista/checklist/modelo', ana.token);
    assert.strictEqual(r.status, 200, r.text);
    modelo = r.body;
    assert.deepStrictEqual(modelo.categorias.map((c: any) => c.codigo), ['A', 'B', 'C', 'D', 'E', 'F']);
    assert.strictEqual(modelo.totalItens, 52);
    const freios = itens().find((it: any) => it.descricao === 'Freios');
    assert.strictEqual(freios.gravidade, 'CRITICA');
    assert.strictEqual(freios.impeditivo, true);
    const r2 = await http('GET', '/app-motorista/checklist/modelo', beto.token);
    assert.strictEqual(r2.body.modeloId, modelo.modeloId, 'não deve criar outro modelo');
  });

  await test('Veículo sem inspeção: Disponível e não liberado para viagem', async () => {
    const v = await veiculoNoApp(ana.token, v1.id);
    assert.strictEqual(v.situacao.codigo, 'DISPONIVEL');
    assert.strictEqual(v.liberadoParaViagem, false);
    assert.strictEqual(v.ultimoChecklist, null);
  });

  // ---------------- Validações ----------------
  await test('Validação: respostas incompletas → 422', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana.token, inspecao(v1.id, 100100, respostasOk().slice(1)));
    assert.strictEqual(r.status, 422, r.text);
    assert.strictEqual(r.body.code, 'RESPOSTAS_INCOMPLETAS');
  });

  await test('Validação: NÃO OK sem descrição → 422', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana.token, inspecao(v1.id, 100100, respostasOk({ Pneus: { resposta: 'NAO_OK' } })));
    assert.strictEqual(r.body.code, 'DESCRICAO_OBRIGATORIA', r.text);
  });

  await test('Validação: "Não se aplica" só onde o item permite', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana.token, inspecao(v1.id, 100100, respostasOk({ Pneus: { resposta: 'NA' } })));
    assert.strictEqual(r.body.code, 'NA_NAO_PERMITIDO', r.text);
  });

  await test('Validação: item inexistente ou repetido → 400', async () => {
    const extra = [...respostasOk(), { itemId: 'nao-existe', resposta: 'OK' }];
    assert.strictEqual((await http('POST', '/app-motorista/inspecoes', ana.token, inspecao(v1.id, 100100, extra))).body.code, 'ITEM_INVALIDO');
    const rep = [...respostasOk(), respostasOk()[0]];
    assert.strictEqual((await http('POST', '/app-motorista/inspecoes', ana.token, inspecao(v1.id, 100100, rep))).body.code, 'ITEM_REPETIDO');
  });

  await test('Validação: KM menor que o cadastro → 422; sem declaração → 400', async () => {
    assert.strictEqual((await http('POST', '/app-motorista/inspecoes', ana.token, inspecao(v1.id, 99999))).body.code, 'KM_MENOR');
    assert.strictEqual((await http('POST', '/app-motorista/inspecoes', ana.token, inspecao(v1.id, 100100, undefined, { declaracaoAceita: false }))).status, 400);
  });

  await test('Validação: caminhão não vinculado → 404', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana.token, inspecao(vSemVinculo.id, 100100));
    assert.strictEqual(r.status, 404, r.text);
    assert.strictEqual(await db.inspecao.count({ where: { vehicleId: vSemVinculo.id } }), 0);
  });

  // ---------------- Envio ----------------
  let aprovada: any;
  await test('Tudo OK → APROVADO, hash, KM atualizado e caminhão Liberado', async () => {
    const corpo = inspecao(v1.id, 100250);
    const r = await http('POST', '/app-motorista/inspecoes', ana.token, corpo);
    assert.strictEqual(r.status, 201, r.text);
    aprovada = r.body;
    assert.strictEqual(r.body.status, 'APROVADO');
    assert.match(r.body.conteudoHash, /^[0-9a-f]{64}$/);
    assert.strictEqual(r.body.respostas.length, 52);
    assert.strictEqual(r.body.veiculoAtual.situacao.codigo, 'LIBERADO');
    assert.strictEqual(r.body.veiculoAtual.liberadoParaViagem, true);
    assert.strictEqual(r.body.veiculoAtual.kmAtual, 100250);
    const ev = await db.vehicleEvent.findFirst({ where: { veiculoId: v1.id, tipo: 'KM' } });
    assert.strictEqual(ev?.km, 100250);
  });

  await test('Reenvio do mesmo id (rede instável) → 200, sem duplicar', async () => {
    const corpo = inspecao(v2.id, 100010);
    const a = await http('POST', '/app-motorista/inspecoes', ana.token, corpo);
    const b = await http('POST', '/app-motorista/inspecoes', ana.token, corpo);
    assert.strictEqual(a.status, 201, a.text);
    assert.strictEqual(b.status, 200, b.text);
    assert.strictEqual(b.body.duplicada, true);
    assert.strictEqual(b.body.conteudoHash, a.body.conteudoHash);
    assert.strictEqual(await db.inspecao.count({ where: { id: corpo.id } }), 1);
    assert.strictEqual(await db.inspecaoResposta.count({ where: { inspecaoId: corpo.id } }), 52);
  });

  await test('Mesmo id usado por outro motorista → 409', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', beto.token, { ...inspecao(v1.id, 100300), id: aprovada.id });
    assert.strictEqual(r.status, 409, r.text);
    assert.strictEqual(r.body.code, 'ID_EM_USO');
  });

  await test('Inspeção finalizada é imutável (sem rota de alteração)', async () => {
    for (const m of ['PUT', 'PATCH', 'DELETE']) {
      const r = await http(m, `/app-motorista/inspecoes/${aprovada.id}`, ana.token, { status: 'REPROVADO' });
      assert.strictEqual(r.status, 404, `${m} → ${r.status}`);
    }
    assert.strictEqual((await db.inspecao.findUnique({ where: { id: aprovada.id } })).status, 'APROVADO');
  });

  await test('NÃO OK não impeditivo → aprovado com ressalvas e ocorrência aberta', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana.token, inspecao(v1.id, 100260, respostasOk({ Estepe: { resposta: 'NAO_OK', observacao: 'Estepe murcho' } })));
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.status, 'APROVADO');
    assert.match(r.body.motivo, /ressalva/);
    assert.strictEqual(r.body.veiculoAtual.situacao.codigo, 'LIBERADO');
    const o = await db.ocorrencia.findFirst({ where: { inspecaoId: r.body.id } });
    assert.strictEqual(o.impeditiva, false);
    assert.strictEqual(o.gravidade, 'MEDIA');
    assert.strictEqual(o.observacao, 'Estepe murcho');
  });

  let ocorrenciaImpeditiva = '';
  await test('NÃO OK impeditivo → REPROVADO e caminhão Bloqueado', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', beto.token, inspecao(v1.id, 100270, respostasOk({ Freios: { resposta: 'NAO_OK', observacao: 'Pedal baixo' } })));
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.status, 'REPROVADO');
    assert.strictEqual(r.body.totalImpeditivos, 1);
    assert.match(r.body.motivo, /Freios/);
    assert.strictEqual(r.body.veiculoAtual.situacao.codigo, 'BLOQUEADO');
    assert.strictEqual(r.body.veiculoAtual.liberadoParaViagem, false);
    const o = await db.ocorrencia.findFirst({ where: { inspecaoId: r.body.id } });
    assert.strictEqual(o.impeditiva, true);
    assert.strictEqual(o.gravidade, 'CRITICA');
    ocorrenciaImpeditiva = o.id;
  });

  await test('Novo checklist todo OK não libera enquanto a falha impeditiva estiver aberta', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana.token, inspecao(v1.id, 100280));
    assert.strictEqual(r.body.status, 'APROVADO');
    assert.strictEqual(r.body.veiculoAtual.situacao.codigo, 'BLOQUEADO');
    assert.strictEqual(r.body.veiculoAtual.falhasImpeditivasAbertas, 1);
  });

  // ---------------- Oficina ----------------
  await test('Oficina: lista ocorrências impeditivas abertas só da própria oficina', async () => {
    const r = await http('GET', '/checklist-app/ocorrencias?impeditiva=1', tok(adminOf));
    assert.strictEqual(r.status, 200, r.text);
    assert.deepStrictEqual(r.body.ocorrencias.map((o: any) => o.id), [ocorrenciaImpeditiva]);
    const o = await http('GET', '/checklist-app/ocorrencias', tok(adminOutra));
    assert.strictEqual(o.body.ocorrencias.length, 0);
    assert.strictEqual((await http('PUT', `/checklist-app/ocorrencias/${ocorrenciaImpeditiva}/resolver`, tok(adminOutra), { resolucao: 'x reparo' })).status, 404);
  });

  await test('Oficina: usuário sem nível Administrador não acessa (403)', async () => {
    assert.strictEqual((await http('GET', '/checklist-app/modelo', tok(atendente))).status, 403);
    assert.strictEqual((await http('GET', '/checklist-app/modelo', ana.token)).status, 401);
  });

  await test('Oficina: resolver a falha impeditiva libera o caminhão (último checklist aprovado)', async () => {
    const r = await http('PUT', `/checklist-app/ocorrencias/${ocorrenciaImpeditiva}/resolver`, tok(adminOf), { resolucao: 'Pastilhas trocadas' });
    assert.strictEqual(r.status, 200, r.text);
    const v = await veiculoNoApp(ana.token, v1.id);
    assert.strictEqual(v.situacao.codigo, 'LIBERADO');
    assert.strictEqual((await http('PUT', `/checklist-app/ocorrencias/${ocorrenciaImpeditiva}/resolver`, tok(adminOf), { resolucao: 'de novo' })).status, 404);
  });

  await test('Oficina: altera gravidade/impeditivo e remove item; versão sobe', async () => {
    const m = (await http('GET', '/checklist-app/modelo', tok(adminOf))).body;
    const novos = m.itens
      .filter((it: any) => it.descricao !== 'Macaco')
      .map((it: any) => (it.descricao === 'Estepe' ? { ...it, gravidade: 'ALTA', impeditivo: true } : it));
    novos.push({ categoria: 'C', descricao: 'Kit de primeiros socorros', gravidade: 'BAIXA', impeditivo: false, permiteNa: true });
    const r = await http('PUT', '/checklist-app/modelo', tok(adminOf), { versao: m.versao, itens: novos });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.versao, m.versao + 1);
    const app2 = (await http('GET', '/app-motorista/checklist/modelo', ana.token)).body;
    const descr = app2.categorias.flatMap((c: any) => c.itens.map((i: any) => i.descricao));
    assert.ok(!descr.includes('Macaco') && descr.includes('Kit de primeiros socorros'));
    assert.strictEqual(app2.categorias.flatMap((c: any) => c.itens).find((i: any) => i.descricao === 'Estepe').impeditivo, true);
    const conflito = await http('PUT', '/checklist-app/modelo', tok(adminOf), { versao: m.versao, itens: novos });
    assert.strictEqual(conflito.status, 409);
  });

  await test('Modelo alterado: envio com a versão antiga → 409 com o modelo novo', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana.token, inspecao(v2.id, 100020));
    assert.strictEqual(r.status, 409, r.text);
    assert.strictEqual(r.body.code, 'MODELO_DESATUALIZADO');
    modelo = r.body.modelo;
    const ok = await http('POST', '/app-motorista/inspecoes', ana.token, inspecao(v2.id, 100020));
    assert.strictEqual(ok.status, 201, ok.text);
  });

  await test('Inspeção antiga mantém a cópia do item removido', async () => {
    const d = await http('GET', `/app-motorista/inspecoes/${aprovada.id}`, ana.token);
    assert.ok(d.body.respostas.some((r: any) => r.descricao === 'Macaco'));
  });

  // ---------------- Histórico e isolamento ----------------
  await test('Histórico: cada motorista vê só as próprias inspeções', async () => {
    const a = await http('GET', '/app-motorista/inspecoes', ana.token);
    const b = await http('GET', '/app-motorista/inspecoes', beto.token);
    assert.strictEqual(a.body.inspecoes.length, 5);
    assert.strictEqual(b.body.inspecoes.length, 1);
    assert.strictEqual(b.body.inspecoes[0].status, 'REPROVADO');
    assert.strictEqual((await http('GET', `/app-motorista/inspecoes/${aprovada.id}`, beto.token)).status, 404);
    const f = await http('GET', `/app-motorista/inspecoes?vehicleId=${v2.id}`, ana.token);
    assert.ok(f.body.inspecoes.every((i: any) => i.veiculo.id === v2.id));
  });

  await test('Último checklist aparece no caminhão', async () => {
    const v = await veiculoNoApp(ana.token, v2.id);
    assert.strictEqual(v.ultimoChecklist.status, 'APROVADO');
    assert.strictEqual(v.ultimoChecklist.autor, 'Ana');
  });

  await test('Administrador da oficina no app: inspeciona caminhão sem vínculo do cliente escolhido', async () => {
    const cpf = gerarCpf();
    // O administrador entra no app com a senha do sistema web
    await db.user.update({ where: { id: adminOf.id }, data: { password: await bcrypt.hash(SENHA, 10) } });
    await db.appAdminCredential.create({ data: { userId: adminOf.id, cpf } });
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf, senha: SENHA });
    await http('PUT', '/app-motorista/admin/cliente', l.body.accessToken, { clientId: clientX.id });
    const r = await http('POST', '/app-motorista/inspecoes', l.body.accessToken, inspecao(vSemVinculo.id, 100000));
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.autor.nome, 'Admin Oficina');
    const i = await db.inspecao.findUnique({ where: { id: r.body.id } });
    assert.strictEqual(i.userId, adminOf.id);
    assert.strictEqual(i.driverId, null);
  });

  // ---------------- Limpeza ----------------
  for (const c of [comp, outra]) {
    await db.appAuditoria.deleteMany({ where: { companyId: c.id } });
    await db.inspecao.deleteMany({ where: { companyId: c.id } });
    await db.checklistModelo.deleteMany({ where: { companyId: c.id } });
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
