import { ApiClient, ApiError } from '../api/client';
import type { SessaoArmazenada, TokenStore } from '../auth/tokenStore';

jest.mock('expo-secure-store', () => ({}));

function memoria(inicial: SessaoArmazenada | null = null): TokenStore & { atual: () => SessaoArmazenada | null } {
  let s = inicial;
  return {
    get: async () => s,
    set: async v => { s = v; },
    clear: async () => { s = null; },
    atual: () => s,
  };
}

const resposta = (status: number, body?: unknown) =>
  ({ ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) }) as unknown as Response;

const tokens = (n: number) => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresIn: 3600, refreshExpiraEm: new Date(Date.now() + 86400000).toISOString() });
const motorista = { id: 'd1', nome: 'Ana', cpf: '***.982.247-**' };

function cliente(store: TokenStore, rotas: (url: string, init: any) => Response | Promise<Response>, onSessaoEncerrada = jest.fn()) {
  const fetchImpl = jest.fn(async (url: string, init: any) => rotas(url, init)) as unknown as typeof fetch;
  return { api: new ApiClient({ baseUrl: 'http://api', store, fetchImpl, onSessaoEncerrada }), fetchImpl: fetchImpl as unknown as jest.Mock, onSessaoEncerrada };
}

describe('ApiClient — login', () => {
  it('salva os tokens no login', async () => {
    const store = memoria();
    const { api } = cliente(store, () => resposta(200, { ...tokens(1), motorista }));
    const r = await api.login('52998224725', 'x');
    expect(r).toEqual({ tipo: 'ok', motorista });
    expect(store.atual()?.accessToken).toBe('access-1');
  });

  it('senha provisória → trocarSenha, sem salvar sessão', async () => {
    const store = memoria();
    const { api } = cliente(store, () => resposta(403, { error: 'REQUIRE_PASSWORD_CHANGE', code: 'REQUIRE_PASSWORD_CHANGE', tempToken: 'tmp' }));
    expect(await api.login('52998224725', 'x')).toEqual({ tipo: 'trocarSenha', tempToken: 'tmp' });
    expect(store.atual()).toBeNull();
  });

  it('CPF em duas empresas → escolherEmpresa', async () => {
    const empresas = [{ clientId: 'a', nome: 'A', oficina: null }, { clientId: 'b', nome: 'B', oficina: null }];
    const { api } = cliente(memoria(), () => resposta(409, { error: 'SELECT_EMPRESA', code: 'SELECT_EMPRESA', empresas }));
    expect(await api.login('52998224725', 'x')).toEqual({ tipo: 'escolherEmpresa', empresas });
  });

  it('erro do servidor vira ApiError com a mensagem', async () => {
    const { api } = cliente(memoria(), () => resposta(400, { error: 'CPF ou senha inválidos.', code: 'INVALID_CREDENTIALS' }));
    await expect(api.login('52998224725', 'x')).rejects.toMatchObject({ status: 400, code: 'INVALID_CREDENTIALS', message: 'CPF ou senha inválidos.' });
  });

  it('sem conexão → ApiError status 0', async () => {
    const store = memoria();
    const fetchImpl = jest.fn(async () => { throw new TypeError('Network request failed'); }) as unknown as typeof fetch;
    const api = new ApiClient({ baseUrl: 'http://api', store, fetchImpl });
    const e = await api.login('52998224725', 'x').catch(err => err);
    expect(e).toBeInstanceOf(ApiError);
    expect(e.semConexao).toBe(true);
  });
});

describe('ApiClient — sessão', () => {
  const valida = (): SessaoArmazenada => ({ accessToken: 'access-0', accessExpiraEm: Date.now() + 600_000, refreshToken: 'refresh-0', refreshExpiraEm: new Date(Date.now() + 86400000).toISOString() });

  it('envia o token de acesso', async () => {
    const { api, fetchImpl } = cliente(memoria(valida()), () => resposta(200, motorista));
    await api.me();
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe('Bearer access-0');
  });

  it('token vencido → renova antes da requisição', async () => {
    const store = memoria({ ...valida(), accessExpiraEm: Date.now() - 1 });
    const { api, fetchImpl } = cliente(store, url => (url.endsWith('/auth/refresh') ? resposta(200, { ...tokens(2), motorista }) : resposta(200, motorista)));
    await api.me();
    expect(fetchImpl.mock.calls.map(c => c[0])).toEqual(['http://api/app-motorista/auth/refresh', 'http://api/app-motorista/me']);
    expect(fetchImpl.mock.calls[1][1].headers.Authorization).toBe('Bearer access-2');
    expect(store.atual()?.refreshToken).toBe('refresh-2');
  });

  it('401 TOKEN_EXPIRED → renova e repete uma vez', async () => {
    let chamadasMe = 0;
    const { api } = cliente(memoria(valida()), url => {
      if (url.endsWith('/auth/refresh')) return resposta(200, { ...tokens(3), motorista });
      chamadasMe += 1;
      return chamadasMe === 1 ? resposta(401, { error: 'Sessão expirada.', code: 'TOKEN_EXPIRED' }) : resposta(200, motorista);
    });
    await expect(api.me()).resolves.toEqual(motorista);
    expect(chamadasMe).toBe(2);
  });

  it('várias requisições com token vencido fazem uma única renovação', async () => {
    const store = memoria({ ...valida(), accessExpiraEm: Date.now() - 1 });
    const { api, fetchImpl } = cliente(store, url => (url.endsWith('/auth/refresh') ? resposta(200, { ...tokens(4), motorista }) : resposta(200, motorista)));
    await Promise.all([api.me(), api.me(), api.me()]);
    expect(fetchImpl.mock.calls.filter(c => c[0].endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('gestor bloqueou o acesso → apaga a sessão e avisa a interface', async () => {
    const store = memoria(valida());
    const { api, onSessaoEncerrada } = cliente(store, () => resposta(403, { error: 'Acesso bloqueado.', code: 'APP_ACCESS_BLOCKED' }));
    await expect(api.me()).rejects.toMatchObject({ code: 'APP_ACCESS_BLOCKED' });
    expect(store.atual()).toBeNull();
    expect(onSessaoEncerrada).toHaveBeenCalledWith('APP_ACCESS_BLOCKED');
  });

  it('refresh recusado → encerra a sessão', async () => {
    const store = memoria({ ...valida(), accessExpiraEm: Date.now() - 1 });
    const { api, onSessaoEncerrada } = cliente(store, () => resposta(401, { error: 'Sessão encerrada.', code: 'REFRESH_INVALID' }));
    await expect(api.me()).rejects.toMatchObject({ code: 'REFRESH_INVALID' });
    expect(store.atual()).toBeNull();
    expect(onSessaoEncerrada).toHaveBeenCalledWith('REFRESH_INVALID');
  });

  it('sem internet não apaga a sessão', async () => {
    const store = memoria(valida());
    const fetchImpl = jest.fn(async () => { throw new TypeError('Network request failed'); }) as unknown as typeof fetch;
    const api = new ApiClient({ baseUrl: 'http://api', store, fetchImpl });
    await expect(api.veiculos()).rejects.toMatchObject({ status: 0 });
    expect(store.atual()).not.toBeNull();
  });

  it('logout apaga os tokens mesmo sem conexão', async () => {
    const store = memoria(valida());
    const fetchImpl = jest.fn(async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;
    const api = new ApiClient({ baseUrl: 'http://api', store, fetchImpl });
    await api.logout();
    expect(store.atual()).toBeNull();
  });
});

describe('ApiClient — administrador da oficina', () => {
  const valida = (): SessaoArmazenada => ({ accessToken: 'access-0', accessExpiraEm: Date.now() + 600_000, refreshToken: 'refresh-0', refreshExpiraEm: new Date(Date.now() + 86400000).toISOString() });

  it('busca clientes com o termo na URL e escolhe o cliente com PUT', async () => {
    const { api, fetchImpl } = cliente(memoria(valida()), (url, init) => (init.method === 'PUT'
      ? resposta(200, { ...motorista, tipo: 'ADMIN', empresa: { id: 'c1', nome: 'Transportes X' } })
      : resposta(200, { clientes: [{ id: 'c1', nome: 'Transportes X', cnpj: null, cidade: null, caminhoes: 3 }], clienteSelecionadoId: null })));
    const r = await api.clientes(' trans x ');
    expect(fetchImpl.mock.calls[0][0]).toBe('http://api/app-motorista/admin/clientes?busca=trans%20x');
    expect(r.clientes[0].caminhoes).toBe(3);
    const perfil = await api.selecionarCliente('c1');
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({ clientId: 'c1' });
    expect(perfil.empresa?.id).toBe('c1');
  });

  it('perder o nível Administrador encerra a sessão no aparelho', async () => {
    const store = memoria(valida());
    const { api, onSessaoEncerrada } = cliente(store, () => resposta(403, { error: 'Seu usuário não é mais administrador da oficina.', code: 'ADMIN_REVOKED' }));
    await expect(api.veiculos()).rejects.toMatchObject({ code: 'ADMIN_REVOKED' });
    expect(store.atual()).toBeNull();
    expect(onSessaoEncerrada).toHaveBeenCalledWith('ADMIN_REVOKED');
  });
});

describe('ApiClient — gestão de veículos', () => {
  const valida = (): SessaoArmazenada => ({ accessToken: 'access-0', accessExpiraEm: Date.now() + 600_000, refreshToken: 'refresh-0', refreshExpiraEm: new Date(Date.now() + 86400000).toISOString() });

  it('abastecimento vai em JSON e a foto em multipart (sem Content-Type JSON)', async () => {
    const { api, fetchImpl } = cliente(memoria(valida()), () => resposta(201, { id: 'x', duplicado: false }));
    await api.enviarAbastecimento({ id: 'a1', vehicleId: 'v1', km: 1, combustivel: 'DIESEL_S10', tanqueCheio: true, litros: 10, valorLitro: 6, valorTotal: 60, abastecidoEm: 'x', criadoEm: 'x' });
    expect(fetchImpl.mock.calls[0][0]).toBe('http://api/app-motorista/abastecimentos');
    expect(fetchImpl.mock.calls[0][1].headers['Content-Type']).toBe('application/json');
    await api.enviarArquivo({ id: 'f1', registroTipo: 'ABASTECIMENTO', registroId: 'a1', tipo: 'COMPROVANTE', uri: 'file:///f1.jpg', mimeType: 'image/jpeg' });
    const [url, init] = fetchImpl.mock.calls[1];
    expect(url).toBe('http://api/app-motorista/arquivos/f1');
    expect(init.method).toBe('PUT');
    expect(init.body).toBeInstanceOf(FormData);
    expect(init.headers['Content-Type']).toBeUndefined();
    expect(init.headers.Authorization).toBe('Bearer access-0');
  });

  const envioFoto = { id: 'f2', registroTipo: 'ABASTECIMENTO' as const, registroId: 'a1', tipo: 'COMPROVANTE' as const, uri: 'file:///f2.jpg', mimeType: 'image/jpeg' };

  it('foto vai como o arquivo do aparelho (aceito pelo expo/fetch), não como { uri }', async () => {
    const fetchImpl = jest.fn(async () => resposta(201, { id: 'f2', duplicado: false }));
    const blob = new Blob(['jpg'], { type: 'image/jpeg' });
    const arquivoLocal = jest.fn(() => blob);
    const api = new ApiClient({ baseUrl: 'http://api', store: memoria(valida()), fetchImpl: fetchImpl as unknown as typeof fetch, arquivoLocal });
    await api.enviarArquivo(envioFoto);
    expect(arquivoLocal).toHaveBeenCalledWith('file:///f2.jpg', 'f2.jpg', 'image/jpeg');
    const body = (fetchImpl.mock.calls[0] as any[])[1].body as FormData;
    expect(body.get('arquivo')).toBeInstanceOf(Blob);
  });

  it('foto que sumiu do aparelho é recusa definitiva (não fica tentando para sempre)', async () => {
    const fetchImpl = jest.fn();
    const api = new ApiClient({ baseUrl: 'http://api', store: memoria(valida()), fetchImpl: fetchImpl as unknown as typeof fetch, arquivoLocal: () => null });
    await expect(api.enviarArquivo(envioFoto)).rejects.toMatchObject({ status: 422, code: 'ARQUIVO_LOCAL_AUSENTE' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
