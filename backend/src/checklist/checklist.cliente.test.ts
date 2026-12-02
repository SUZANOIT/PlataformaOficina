/**
 * Teste de integração — Checklist parametrizável pelo cliente (Portal do Cliente → Gestão de Checklist).
 *
 * Cobre: personalização a partir do checklist da oficina, categorias e itens (criar, alterar,
 * excluir logicamente), tipos de resposta, obrigatoriedade, aplicação check-in/check-out,
 * versionamento (cópia de cada versão, execução ligada à versão usada), preservação do
 * histórico, compatibilidade com o app antigo, conflito de versão e isolamento entre clientes.
 *
 *   CHECKLIST_TEST_DB=1 DATABASE_URL=postgresql://... npx ts-node --transpile-only src/checklist/checklist.cliente.test.ts
 */
import assert from 'assert';
import { AddressInfo } from 'net';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';

if (process.env.CHECKLIST_TEST_DB !== '1') {
  console.error('Defina CHECKLIST_TEST_DB=1 e um DATABASE_URL de teste para executar.');
  process.exit(1);
}
process.env.JWT_SECRET = process.env.JWT_SECRET || 'checklist-cliente-test-secret-0123456789-abcdef';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { app } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { basePrisma: db } = require('../lib/prisma');

const SFX = Math.random().toString(36).slice(2, 7).toUpperCase();
const SENHA = 'Estrada2026';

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

/** Resposta válida e sem falha para cada tipo. */
const respostaOk = (it: any) => {
  switch (it.tipoResposta) {
    case 'SIM_NAO': return { valor: 'SIM' };
    case 'CONFORME': return { valor: 'CONFORME' };
    case 'BOM_REGULAR_RUIM': return { valor: 'BOM' };
    case 'NUMERICO': return { valor: '12,5' };
    case 'TEXTO': return { valor: 'Sem observações' };
    default: return { resposta: 'OK' };
  }
};

async function main() {
  const server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // ---------------- Seed ----------------
  const pwd = await bcrypt.hash('Oficina@123', 10);
  const comp = await db.company.create({ data: { razaoSocial: `Oficina CK ${SFX}`, cnpj: `CK${SFX}`, cnpjSemMascara: `CK${SFX}` } });
  const clientX = await db.client.create({ data: { nome: 'Transportes X', cnpj: `CX${SFX}`, companyId: comp.id } });
  const clientY = await db.client.create({ data: { nome: 'Transportes Y', cnpj: `CY${SFX}`, companyId: comp.id } });
  const tok = (u: any) => jwt.sign({ id: u.id }, process.env.JWT_SECRET!, { expiresIn: '1h' });
  const gestor = async (c: any, n: string) => tok(await db.user.create({
    data: { name: `Gestor ${n}`, email: `ck${n}.${SFX}@t.local`, password: pwd, companyId: comp.id, clientId: c.id },
  }));
  const gestorX = await gestor(clientX, 'x');
  const gestorY = await gestor(clientY, 'y');
  const adminOf = tok(await db.user.create({ data: { name: 'Admin', email: `cka.${SFX}@t.local`, password: pwd, roleAdmin: true, companyId: comp.id } }));

  const mkV = (c: any, placa: string) => db.vehicle.create({
    data: { clienteId: c.id, companyId: comp.id, placa: `${placa}${SFX}`, marca: 'Volvo', modelo: 'FH 540', anoFabricacao: 2022, anoModelo: 2023, kmAtual: 100000 },
  });
  const v1 = await mkV(clientX, 'CKA');
  const v2 = await mkV(clientX, 'CKB');
  const vY = await mkV(clientY, 'CKC');

  async function motorista(c: any, nome: string, veiculos: string[]) {
    const cpf = gerarCpf();
    const d = await db.fleetDriver.create({ data: { companyId: comp.id, clientId: c.id, nome, cpf } });
    await db.fleetDriverVehicle.createMany({ data: veiculos.map(vehicleId => ({ driverId: d.id, vehicleId })) });
    await db.fleetDriverCredential.create({ data: { driverId: d.id, senhaHash: await bcrypt.hash(SENHA, 10), mustChangePassword: false } });
    const l = await http('POST', '/app-motorista/auth/login', undefined, { cpf, senha: SENHA });
    assert.strictEqual(l.status, 200, l.text);
    return l.body.accessToken as string;
  }
  const ana = await motorista(clientX, 'Ana', [v1.id, v2.id]);
  const yuri = await motorista(clientY, 'Yuri', [vY.id]);

  const modeloApp = async (token: string, tipo = 'PRE_VIAGEM') => http('GET', `/app-motorista/checklist/modelo?tipo=${tipo}&formato=2`, token);
  const itensDe = (m: any) => m.categorias.flatMap((c: any) => c.itens);
  const envio = (m: any, vehicleId: string, km: number, respostas: any[], extra: any = {}) => ({
    id: crypto.randomUUID(), tipo: m.tipo, vehicleId, km, modeloId: m.modeloId, modeloVersao: m.versao,
    iniciadaEm: new Date(Date.now() - 10 * 60 * 1000).toISOString(), finalizadaEm: new Date().toISOString(),
    declaracaoAceita: true, respostas, ...extra,
  });
  const todasOk = (m: any, ajustes: Record<string, any> = {}, pular: string[] = []) => itensDe(m)
    .filter((it: any) => !pular.includes(it.descricao))
    .map((it: any) => ({ itemId: it.id, ...respostaOk(it), ...(ajustes[it.descricao] || {}) }));

  let cfg: any; // configuração do cliente X no portal
  let eletrica: any;
  const item = (nome: string) => cfg.categorias.flatMap((c: any) => c.itens).find((it: any) => it.descricao === nome);

  // ---------------- Antes de personalizar ----------------
  await test('Portal: sem personalização mostra o checklist da oficina unificado (check-in/check-out)', async () => {
    const r = await http('GET', '/portal-gestor/checklist', gestorX);
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.personalizado, false);
    const itens = r.body.categorias.flatMap((c: any) => c.itens);
    assert.strictEqual(itens.find((it: any) => it.descricao === 'Pneus').aplicacao, 'AMBOS');
    assert.strictEqual(itens.find((it: any) => it.descricao === 'CNH').aplicacao, 'CHECKIN');
    assert.strictEqual(itens.find((it: any) => it.descricao === 'Avarias na lataria e cabine').aplicacao, 'CHECKOUT');
    assert.ok(r.body.opcoes.tiposResposta.some((t: any) => t.codigo === 'SIM_NAO'));
  });

  await test('App: cliente sem personalização continua com o checklist da oficina (app antigo também)', async () => {
    const r = await http('GET', '/app-motorista/checklist/modelo', ana);
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.origem, 'OFICINA');
    assert.strictEqual(r.body.totalItens, 52);
  });

  await test('Portal: alterar antes de personalizar → 409', async () => {
    const r = await http('POST', '/portal-gestor/checklist/categorias', gestorX, { versao: 1, nome: 'Elétrica' });
    assert.strictEqual(r.status, 409, r.text);
    assert.strictEqual(r.body.code, 'CHECKLIST_NAO_PERSONALIZADO');
  });

  // ---------------- Personalizar ----------------
  await test('Personalizar: copia o checklist da oficina (versão 1, cópia da versão gravada)', async () => {
    const r = await http('POST', '/portal-gestor/checklist/personalizar', gestorX);
    assert.strictEqual(r.status, 201, r.text);
    cfg = r.body;
    assert.strictEqual(cfg.personalizado, true);
    assert.strictEqual(cfg.modelo.versao, 1);
    assert.deepStrictEqual(cfg.categorias.map((c: any) => c.nome), ['Inspeção externa', 'Mecânica', 'Segurança', 'Cabine', 'Documentação', 'Implemento e carga']);
    assert.ok(await db.checklistModeloVersao.findFirst({ where: { modeloId: cfg.modelo.id, versao: 1 } }));
    const again = await http('POST', '/portal-gestor/checklist/personalizar', gestorX);
    assert.strictEqual(again.status, 409);
  });

  await test('App: pré-viagem só com itens de check-in; retorno só com itens de check-out', async () => {
    const pre = (await modeloApp(ana)).body;
    const ret = (await modeloApp(ana, 'RETORNO')).body;
    assert.strictEqual(pre.origem, 'CLIENTE');
    assert.strictEqual(pre.modeloId, ret.modeloId, 'um modelo só para o cliente');
    const nomesPre = itensDe(pre).map((it: any) => it.descricao);
    const nomesRet = itensDe(ret).map((it: any) => it.descricao);
    assert.ok(nomesPre.includes('CNH') && !nomesRet.includes('CNH'));
    assert.ok(nomesRet.includes('Avarias na lataria e cabine') && !nomesPre.includes('Avarias na lataria e cabine'));
    assert.ok(nomesPre.includes('Pneus') && nomesRet.includes('Pneus'));
  });

  await test('Isolamento: outro cliente da mesma oficina continua com o checklist da oficina', async () => {
    const r = await http('GET', '/portal-gestor/checklist', gestorY);
    assert.strictEqual(r.body.personalizado, false);
    const app = await http('GET', '/app-motorista/checklist/modelo', yuri);
    assert.strictEqual(app.body.origem, 'OFICINA');
    assert.strictEqual(app.body.totalItens, 52);
  });

  // ---------------- Categorias e itens ----------------
  await test('Categoria: criar "Elétrica" gera a versão 2', async () => {
    const r = await http('POST', '/portal-gestor/checklist/categorias', gestorX, { versao: 1, nome: 'Elétrica', descricao: 'Sistema elétrico', ordem: 0 });
    assert.strictEqual(r.status, 201, r.text);
    cfg = r.body;
    eletrica = cfg.categorias.find((c: any) => c.id === r.body.categoriaId);
    assert.strictEqual(eletrica.nome, 'Elétrica');
    assert.strictEqual(cfg.modelo.versao, 2);
  });

  await test('Versão desatualizada na tela → 409 sem alterar nada', async () => {
    const r = await http('POST', '/portal-gestor/checklist/categorias', gestorX, { versao: 1, nome: 'Motor' });
    assert.strictEqual(r.status, 409, r.text);
    assert.strictEqual(r.body.code, 'VERSAO_DESATUALIZADA');
    const atual = await http('GET', '/portal-gestor/checklist', gestorX);
    assert.strictEqual(atual.body.modelo.versao, 2);
    assert.ok(!atual.body.categorias.some((c: any) => c.nome === 'Motor'));
  });

  const novoItem = async (dados: any) => {
    const r = await http('POST', '/portal-gestor/checklist/itens', gestorX, { versao: cfg.modelo.versao, categoriaId: eletrica.id, ...dados });
    assert.strictEqual(r.status, 201, r.text);
    cfg = r.body;
    return r.body.itemId;
  };

  await test('Itens: Sim/Não, Conforme, Bom/Regular/Ruim, numérico (opcional) e texto', async () => {
    await novoItem({ descricao: 'Faróis funcionando', tipoResposta: 'SIM_NAO', impeditivo: true, gravidade: 'ALTA', aplicacao: 'AMBOS' });
    await novoItem({ descricao: 'Setas funcionando', tipoResposta: 'CONFORME', aplicacao: 'CHECKIN', permiteObservacao: false });
    await novoItem({ descricao: 'Estado da bateria', tipoResposta: 'BOM_REGULAR_RUIM', aplicacao: 'CHECKIN' });
    await novoItem({ descricao: 'Tensão da bateria (V)', tipoResposta: 'NUMERICO', obrigatorio: false, impeditivo: true, aplicacao: 'CHECKIN' });
    await novoItem({ descricao: 'Comentário do motorista', tipoResposta: 'TEXTO', obrigatorio: false, aplicacao: 'CHECKIN' });
    assert.strictEqual(cfg.modelo.versao, 7);
    assert.strictEqual(item('Tensão da bateria (V)').impeditivo, false, 'numérico nunca gera falha, então não pode ser impeditivo');
    assert.strictEqual(item('Faróis funcionando').impeditivo, true);
  });

  await test('Item com categoria de outro cliente/inexistente → 422', async () => {
    const r = await http('POST', '/portal-gestor/checklist/itens', gestorX, { versao: cfg.modelo.versao, categoriaId: 'A', descricao: 'Teste', tipoResposta: 'SIM_NAO' });
    assert.strictEqual(r.status, 422, r.text);
  });

  await test('App antigo com checklist que usa tipos novos → 409 APP_DESATUALIZADO', async () => {
    const r = await http('GET', '/app-motorista/checklist/modelo', ana);
    assert.strictEqual(r.status, 409, r.text);
    assert.strictEqual(r.body.code, 'APP_DESATUALIZADO');
  });

  let pre: any;
  await test('App: categoria nova primeiro, tipos e opções de cada item', async () => {
    pre = (await modeloApp(ana)).body;
    assert.strictEqual(pre.categorias[0].nome, 'Elétrica');
    const farol = itensDe(pre).find((it: any) => it.descricao === 'Faróis funcionando');
    assert.deepStrictEqual(farol.opcoes, ['SIM', 'NAO']);
    assert.strictEqual(farol.valorFalha, 'NAO');
    assert.strictEqual(pre.totalObrigatorios, pre.totalItens - 2);
  });

  // ---------------- Execução ----------------
  await test('Envio: item obrigatório sem resposta → 422; opcional pode ficar em branco', async () => {
    const semSetas = await http('POST', '/app-motorista/inspecoes', ana, envio(pre, v1.id, 100100, todasOk(pre, {}, ['Setas funcionando'])));
    assert.strictEqual(semSetas.status, 422, semSetas.text);
    assert.strictEqual(semSetas.body.code, 'RESPOSTAS_INCOMPLETAS');
  });

  await test('Envio: valor fora das opções → 422; número inválido → 422', async () => {
    const r1 = await http('POST', '/app-motorista/inspecoes', ana, envio(pre, v1.id, 100100, todasOk(pre, { 'Faróis funcionando': { valor: 'TALVEZ' } })));
    assert.strictEqual(r1.status, 422, r1.text);
    const r2 = await http('POST', '/app-motorista/inspecoes', ana, envio(pre, v1.id, 100100, todasOk(pre, { 'Tensão da bateria (V)': { valor: 'doze' } })));
    assert.strictEqual(r2.status, 422, r2.text);
  });

  await test('Envio: "Não" em item impeditivo exige descrição', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana, envio(pre, v1.id, 100100, todasOk(pre, { 'Faróis funcionando': { valor: 'NAO' } })));
    assert.strictEqual(r.status, 422, r.text);
    assert.strictEqual(r.body.code, 'DESCRICAO_OBRIGATORIA');
  });

  await test('Envio: "Não conforme" em item sem observação dispensa a descrição (ressalva, não bloqueia)', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana, envio(pre, v2.id, 100100,
      todasOk(pre, { 'Setas funcionando': { valor: 'NAO_CONFORME', observacao: 'ignorada' } }, ['Tensão da bateria (V)', 'Comentário do motorista'])));
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.status, 'APROVADO');
    assert.strictEqual(r.body.totalNaoOk, 1);
    const setas = r.body.respostas.find((x: any) => x.descricao === 'Setas funcionando');
    assert.strictEqual(setas.resposta, 'NAO_OK');
    assert.strictEqual(setas.valor, 'NAO_CONFORME');
    assert.strictEqual(setas.observacao, null);
    assert.strictEqual(r.body.respostas.filter((x: any) => x.descricao === 'Tensão da bateria (V)').length, 0);
  });

  let reprovada: any;
  await test('Envio: "Não" em impeditivo reprova e bloqueia; valores e categoria gravados', async () => {
    const r = await http('POST', '/app-motorista/inspecoes', ana, envio(pre, v1.id, 100100, todasOk(pre, {
      'Faróis funcionando': { valor: 'NAO', observacao: 'Farol esquerdo queimado' },
      'Estado da bateria': { valor: 'REGULAR' },
      'Tensão da bateria (V)': { valor: '1.234,5' },
    })));
    assert.strictEqual(r.status, 201, r.text);
    reprovada = r.body;
    assert.strictEqual(r.body.status, 'REPROVADO');
    assert.strictEqual(r.body.modeloVersao, 7);
    assert.strictEqual(r.body.veiculoAtual.situacao.codigo, 'BLOQUEADO');
    const tensao = r.body.respostas.find((x: any) => x.descricao === 'Tensão da bateria (V)');
    assert.strictEqual(tensao.valor, '1234.5');
    assert.strictEqual(tensao.resposta, 'OK');
    const bateria = r.body.respostas.find((x: any) => x.descricao === 'Estado da bateria');
    assert.strictEqual(bateria.resposta, 'OK', 'Regular não é falha');
    assert.strictEqual(bateria.valorRotulo, 'Regular');
    assert.strictEqual(r.body.respostas[0].categoriaNome, 'Elétrica', 'categorias na ordem do cliente');
    const oc = await db.ocorrencia.findFirst({ where: { inspecaoId: r.body.id } });
    assert.strictEqual(oc.categoriaNome, 'Elétrica');
    assert.strictEqual(oc.impeditiva, true);
    assert.ok(await db.checklistModeloVersao.findFirst({ where: { modeloId: pre.modeloId, versao: 7 } }), 'execução tem a cópia da versão usada');
  });

  // ---------------- Alteração, exclusão lógica e histórico ----------------
  await test('Alterar item: nova versão; app com versão antiga recebe 409 MODELO_DESATUALIZADO', async () => {
    const it = item('Estado da bateria');
    const r = await http('PUT', `/portal-gestor/checklist/itens/${it.id}`, gestorX, { ...it, versao: cfg.modelo.versao, descricao: 'Estado geral da bateria' });
    assert.strictEqual(r.status, 200, r.text);
    cfg = r.body;
    assert.strictEqual(cfg.modelo.versao, 8);
    const env = await http('POST', '/app-motorista/inspecoes?formato=2', ana, envio(pre, v2.id, 100200, todasOk(pre)));
    assert.strictEqual(env.status, 409, env.text);
    assert.strictEqual(env.body.code, 'MODELO_DESATUALIZADO');
    assert.ok(itensDe(env.body.modelo).some((x: any) => x.descricao === 'Estado geral da bateria'));
  });

  await test('Excluir item: some da configuração e do app; registro e respostas antigas continuam', async () => {
    const it = item('Faróis funcionando');
    const r = await http('DELETE', `/portal-gestor/checklist/itens/${it.id}?versao=${cfg.modelo.versao}`, gestorX);
    assert.strictEqual(r.status, 200, r.text);
    cfg = r.body;
    assert.strictEqual(item('Faróis funcionando'), undefined);
    const app = (await modeloApp(ana)).body;
    assert.ok(!itensDe(app).some((x: any) => x.descricao === 'Faróis funcionando'));
    const row = await db.checklistModeloItem.findUnique({ where: { id: it.id } });
    assert.ok(row && row.excluidoEm, 'exclusão lógica');
    const det = await http('GET', `/portal-gestor/gestao-veiculos/checklists/${reprovada.id}`, gestorX);
    assert.strictEqual(det.status, 200, det.text);
    const farol = det.body.reprovados.find((x: any) => x.descricao === 'Faróis funcionando');
    assert.ok(farol, 'checklist antigo mostra a pergunta da época');
    assert.strictEqual(farol.valorRotulo, 'Não');
    assert.strictEqual(farol.observacao, 'Farol esquerdo queimado');
  });

  await test('Excluir categoria: a categoria e os itens dela saem; dados ficam no banco', async () => {
    const r = await http('DELETE', `/portal-gestor/checklist/categorias/${eletrica.id}?versao=${cfg.modelo.versao}`, gestorX);
    assert.strictEqual(r.status, 200, r.text);
    cfg = r.body;
    assert.ok(!cfg.categorias.some((c: any) => c.id === eletrica.id));
    const app = (await modeloApp(ana)).body;
    assert.ok(!app.categorias.some((c: any) => c.nome === 'Elétrica'));
    assert.ok(!itensDe(app).some((x: any) => x.descricao === 'Setas funcionando'));
    const cat = await db.checklistCategoria.findUnique({ where: { id: eletrica.id } });
    assert.ok(cat && cat.excluidoEm);
    assert.strictEqual(await db.checklistModeloItem.count({ where: { categoriaId: eletrica.id, excluidoEm: null } }), 0);
    assert.strictEqual(await db.inspecaoResposta.count({ where: { inspecaoId: reprovada.id } }), reprovada.respostas.length, 'respostas preservadas');
  });

  await test('Versões: lista com checklists por versão; a versão 7 guarda o item excluído depois', async () => {
    const r = await http('GET', '/portal-gestor/checklist/versoes', gestorX);
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.versoes[0].versao, cfg.modelo.versao);
    assert.ok(r.body.versoes[0].atual);
    assert.strictEqual(r.body.versoes.find((v: any) => v.versao === 7).checklistsRealizados, 2);
    const v7 = await http('GET', '/portal-gestor/checklist/versoes/7', gestorX);
    assert.strictEqual(v7.status, 200, v7.text);
    assert.ok(v7.body.conteudo.itens.some((it: any) => it.descricao === 'Faróis funcionando'));
    assert.ok(v7.body.conteudo.categorias.some((c: any) => c.nome === 'Elétrica'));
  });

  await test('Inativar item: não aparece no app, continua na configuração', async () => {
    const it = item('Estepe');
    const r = await http('PUT', `/portal-gestor/checklist/itens/${it.id}`, gestorX, { ...it, versao: cfg.modelo.versao, ativo: false });
    assert.strictEqual(r.status, 200, r.text);
    cfg = r.body;
    assert.strictEqual(item('Estepe').ativo, false);
    assert.ok(!itensDe((await modeloApp(ana)).body).some((x: any) => x.descricao === 'Estepe'));
  });

  // ---------------- Check-out ----------------
  await test('Check-out com o checklist do cliente: avaria nova comparada com a saída', async () => {
    // Saída aprovada no v2 com o modelo atual
    const atual = (await modeloApp(ana)).body;
    const s = await http('POST', '/app-motorista/inspecoes', ana, envio(atual, v2.id, 100300, todasOk(atual)));
    assert.strictEqual(s.status, 201, s.text);
    assert.strictEqual(s.body.status, 'APROVADO');
    const ret = (await modeloApp(ana, 'RETORNO')).body;
    const r = await http('POST', '/app-motorista/inspecoes', ana, envio(ret, v2.id, 100800,
      todasOk(ret, { Rodas: { resposta: 'NAO_OK', observacao: 'Roda amassada' } }), { combustivel: 'METADE', condicaoGeral: 'BOA' }));
    assert.strictEqual(r.status, 201, r.text);
    assert.strictEqual(r.body.tipo, 'RETORNO');
    assert.strictEqual(r.body.totalNovasAvarias, 1);
    assert.ok(!r.body.respostas.some((x: any) => x.descricao === 'CNH'), 'item só de check-in não entra no retorno');
  });

  // ---------------- Isolamento e permissões ----------------
  await test('Isolamento: gestor de outro cliente não altera nem vê o checklist de X', async () => {
    const it = item('Pneus');
    const r = await http('PUT', `/portal-gestor/checklist/itens/${it.id}`, gestorY, { ...it, versao: cfg.modelo.versao, descricao: 'Invadido' });
    assert.strictEqual(r.status, 409, r.text); // Y não tem checklist personalizado
    await http('POST', '/portal-gestor/checklist/personalizar', gestorY);
    const y = (await http('GET', '/portal-gestor/checklist', gestorY)).body;
    const r2 = await http('PUT', `/portal-gestor/checklist/itens/${it.id}`, gestorY, { ...it, versao: y.modelo.versao, categoriaId: y.categorias[0].id, descricao: 'Invadido' });
    assert.strictEqual(r2.status, 404, r2.text);
    const r3 = await http('GET', '/portal-gestor/checklist/versoes/7', gestorY);
    assert.strictEqual(r3.status, 404, r3.text);
    assert.strictEqual(item('Pneus').descricao, 'Pneus');
  });

  await test('Usuário da oficina não usa as rotas do portal', async () => {
    const r = await http('GET', '/portal-gestor/checklist', adminOf);
    assert.strictEqual(r.status, 403, r.text);
  });

  await test('Checklist da oficina não muda com a personalização do cliente', async () => {
    const r = await http('GET', '/checklist-app/modelo?tipo=PRE_VIAGEM', adminOf);
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.body.itens.length, 52);
    assert.ok(!r.body.itens.some((it: any) => it.descricao === 'Faróis funcionando'));
  });

  // ---------------- Limpeza ----------------
  await db.appAuditoria.deleteMany({ where: { companyId: comp.id } });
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
