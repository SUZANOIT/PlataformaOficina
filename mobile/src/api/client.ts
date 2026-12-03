import type { AbastecimentoResposta, CombustivelOpcao, EnvioAbastecimento, EnvioArquivo, ClienteOpcao, EmpresaOpcao, EnvioInspecao, InspecaoDetalhe, InspecaoResumo, ManutencaoVeiculo, ModeloChecklist, Motorista, TipoChecklist, SessaoResposta, Tokens, VeiculosResposta, Veiculo } from './types';
import { sessaoDeTokens, type TokenStore } from '../auth/tokenStore';

/** Erro padronizado da API (status 0 = sem conexão / tempo esgotado). */
export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public data?: any) {
    super(message);
    this.name = 'ApiError';
  }
  get semConexao() {
    return this.status === 0;
  }
}

/** Códigos em que a sessão acabou de vez: o app volta para o login. */
/**
 * Formato do checklist que este app entende. 2 = tipos de resposta do checklist do cliente
 * (Sim/Não, Conforme, Bom/Regular/Ruim, numérico, texto) e itens opcionais.
 */
export const FORMATO_CHECKLIST = 2;

const FIM_DE_SESSAO = new Set([
  'TOKEN_REVOKED', 'REFRESH_INVALID', 'INVALID_TOKEN', 'NO_SESSION',
  'APP_ACCESS_BLOCKED', 'APP_ACCESS_MISSING', 'DRIVER_INACTIVE', 'CLIENT_BLOCKED', 'ADMIN_REVOKED',
]);

export type ResultadoLogin =
  | { tipo: 'ok'; motorista: Motorista }
  | { tipo: 'trocarSenha'; tempToken: string }
  | { tipo: 'escolherEmpresa'; empresas: EmpresaOpcao[] };

interface Opcoes {
  baseUrl: string;
  store: TokenStore;
  /** Chamado quando a sessão termina (revogada, bloqueada, refresh inválido). */
  onSessaoEncerrada?: (motivo: string) => void;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  dispositivo?: string;
  /**
   * Parte do FormData com o arquivo local. O fetch do Expo (expo/fetch, o fetch
   * global do app) não aceita o objeto { uri, name, type } do React Native:
   * o app passa o File do expo-file-system. null = arquivo não existe mais no aparelho.
   */
  arquivoLocal?: (uri: string, nome: string, mimeType: string) => Blob | null;
}

export class ApiClient {
  private refreshEmAndamento: Promise<void> | null = null;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: Opcoes) {
    this.fetchImpl = opts.fetchImpl || fetch;
  }

  // ------------------------------------------------------------ transporte
  private async http<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
    const controller = new AbortController();
    const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
    // Fotos em rede móvel fraca precisam de mais tempo
    const timer = setTimeout(() => controller.abort(), multipart ? 120_000 : this.opts.timeoutMs ?? 20_000);
    let resp: Response;
    try {
      resp = await this.fetchImpl(`${this.opts.baseUrl}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          // FormData (envio de foto): o fetch define o Content-Type multipart com o boundary
          ...(body !== undefined && !multipart ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : multipart ? (body as FormData) : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      throw new ApiError(0, 'Sem conexão com o servidor. Verifique a internet e tente novamente.', 'NETWORK');
    } finally {
      clearTimeout(timer);
    }
    if (resp.status === 204) return undefined as T;
    const texto = await resp.text();
    let data: any = null;
    try { data = texto ? JSON.parse(texto) : null; } catch { data = null; }
    if (!resp.ok) {
      const msg = data?.message || (data?.error && !/^[A-Z_]+$/.test(data.error) ? data.error : null) || 'Não foi possível concluir. Tente novamente.';
      throw new ApiError(resp.status, msg, data?.code || data?.error, data);
    }
    return data as T;
  }

  private async salvarTokens(t: Tokens) {
    await this.opts.store.set(sessaoDeTokens(t));
  }

  private async encerrar(motivo: string) {
    await this.opts.store.clear();
    this.opts.onSessaoEncerrada?.(motivo);
  }

  /** Renova o access token. Uma única renovação por vez, compartilhada pelas requisições. */
  async renovar(): Promise<void> {
    if (!this.refreshEmAndamento) {
      this.refreshEmAndamento = (async () => {
        const sessao = await this.opts.store.get();
        if (!sessao) throw new ApiError(401, 'Entre novamente.', 'NO_SESSION');
        try {
          const r = await this.http<SessaoResposta>('POST', '/app-motorista/auth/refresh', { refreshToken: sessao.refreshToken });
          await this.salvarTokens(r);
        } catch (e) {
          if (e instanceof ApiError && (e.status === 401 || e.status === 403)) await this.encerrar(e.code || 'REFRESH_INVALID');
          throw e;
        }
      })().finally(() => { this.refreshEmAndamento = null; });
    }
    return this.refreshEmAndamento;
  }

  /** Requisição autenticada: renova antes de expirar e repete uma vez após 401 de expiração. */
  async autenticado<T>(method: string, path: string, body?: unknown): Promise<T> {
    let sessao = await this.opts.store.get();
    if (!sessao) throw new ApiError(401, 'Entre novamente.', 'NO_SESSION');
    if (sessao.accessExpiraEm <= Date.now()) {
      await this.renovar();
      sessao = await this.opts.store.get();
    }
    try {
      return await this.http<T>(method, path, body, sessao!.accessToken);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.status === 401 && e.code === 'TOKEN_EXPIRED') {
        await this.renovar();
        const nova = await this.opts.store.get();
        return this.http<T>(method, path, body, nova!.accessToken);
      }
      if ((e.status === 401 || e.status === 403) && e.code && FIM_DE_SESSAO.has(e.code)) await this.encerrar(e.code);
      throw e;
    }
  }

  // ------------------------------------------------------------ autenticação
  async login(cpf: string, senha: string, clientId?: string): Promise<ResultadoLogin> {
    try {
      const r = await this.http<SessaoResposta>('POST', '/app-motorista/auth/login', { cpf, senha, clientId, dispositivo: this.opts.dispositivo });
      await this.salvarTokens(r);
      return { tipo: 'ok', motorista: r.motorista };
    } catch (e) {
      if (e instanceof ApiError && e.code === 'REQUIRE_PASSWORD_CHANGE') return { tipo: 'trocarSenha', tempToken: e.data.tempToken };
      if (e instanceof ApiError && e.code === 'SELECT_EMPRESA') return { tipo: 'escolherEmpresa', empresas: e.data.empresas || [] };
      throw e;
    }
  }

  async definirSenha(tempToken: string, novaSenha: string): Promise<Motorista> {
    const r = await this.http<SessaoResposta>('POST', '/app-motorista/auth/definir-senha', { tempToken, novaSenha, dispositivo: this.opts.dispositivo });
    await this.salvarTokens(r);
    return r.motorista;
  }

  async recuperarSenha(cpf: string): Promise<string> {
    const r = await this.http<{ message: string }>('POST', '/app-motorista/auth/recuperar-senha', { cpf });
    return r.message;
  }

  /** Encerra a sessão no servidor (se houver conexão) e sempre apaga os tokens do aparelho. */
  async logout(): Promise<void> {
    try {
      await this.autenticado('POST', '/app-motorista/auth/logout');
    } catch {
      // sem conexão ou sessão já encerrada: o aparelho é limpo de qualquer forma
    } finally {
      await this.opts.store.clear();
    }
  }

  async alterarSenha(senhaAtual: string, novaSenha: string): Promise<void> {
    const r = await this.autenticado<Tokens>('POST', '/app-motorista/conta/senha', { senhaAtual, novaSenha });
    await this.salvarTokens(r);
  }

  async temSessao(): Promise<boolean> {
    const s = await this.opts.store.get();
    return !!s && new Date(s.refreshExpiraEm).getTime() > Date.now();
  }

  // ------------------------------------------------------------ dados
  me() {
    return this.autenticado<Motorista>('GET', '/app-motorista/me');
  }

  veiculos() {
    return this.autenticado<VeiculosResposta>('GET', '/app-motorista/veiculos');
  }

  // ------------------------------------------------------------ checklist
  modeloChecklist(tipo: TipoChecklist = 'PRE_VIAGEM') {
    return this.autenticado<ModeloChecklist>('GET', `/app-motorista/checklist/modelo?tipo=${tipo}&formato=${FORMATO_CHECKLIST}`);
  }

  /** Envia a inspeção finalizada. É idempotente pelo id: reenviar devolve o mesmo resultado. */
  enviarInspecao(inspecao: EnvioInspecao) {
    return this.autenticado<InspecaoDetalhe>('POST', `/app-motorista/inspecoes?formato=${FORMATO_CHECKLIST}`, inspecao);
  }

  inspecoes(vehicleId?: string) {
    const q = vehicleId ? `?vehicleId=${encodeURIComponent(vehicleId)}` : '';
    return this.autenticado<{ inspecoes: InspecaoResumo[] }>('GET', `/app-motorista/inspecoes${q}`);
  }

  inspecao(id: string) {
    return this.autenticado<InspecaoDetalhe>('GET', `/app-motorista/inspecoes/${encodeURIComponent(id)}`);
  }

  // ------------------------------------------------------------ gestão de veículos
  /** Registra o abastecimento. Idempotente pelo id: reenviar devolve o mesmo registro. */
  enviarAbastecimento(a: EnvioAbastecimento) {
    return this.autenticado<AbastecimentoResposta>('POST', '/app-motorista/abastecimentos', a);
  }

  /** Combustíveis ativos (a lista é mantida no servidor). */
  combustiveis() {
    return this.autenticado<{ combustiveis: CombustivelOpcao[] }>('GET', '/app-motorista/combustiveis');
  }

  abastecimentos(vehicleId?: string) {
    const q = vehicleId ? `?vehicleId=${encodeURIComponent(vehicleId)}` : '';
    return this.autenticado<{ abastecimentos: AbastecimentoResposta[] }>('GET', `/app-motorista/abastecimentos${q}`);
  }

  /** Envia uma foto/comprovante do registro (multipart). Idempotente pelo id do arquivo. */
  enviarArquivo(a: EnvioArquivo) {
    const form = new FormData();
    form.append('registroTipo', a.registroTipo);
    form.append('registroId', a.registroId);
    form.append('tipo', a.tipo);
    if (a.itemId) form.append('itemId', a.itemId);
    if (a.capturadoEm) form.append('capturadoEm', a.capturadoEm);
    const ext = a.mimeType === 'application/pdf' ? 'pdf' : a.mimeType === 'image/png' ? 'png' : 'jpg';
    const nome = `${a.id}.${ext}`;
    const parte = this.opts.arquivoLocal
      ? this.opts.arquivoLocal(a.uri, nome, a.mimeType)
      : ({ uri: a.uri, name: nome, type: a.mimeType } as unknown as Blob);
    if (!parte) {
      // Erro definitivo (4xx): fica em Envios com o motivo, em vez de tentar para sempre
      return Promise.reject(new ApiError(422, 'A foto não foi encontrada no celular. Descarte este envio e tire a foto novamente.', 'ARQUIVO_LOCAL_AUSENTE'));
    }
    form.append('arquivo', parte);
    return this.autenticado<{ id: string; duplicado: boolean }>('PUT', `/app-motorista/arquivos/${encodeURIComponent(a.id)}`, form);
  }

  // ------------------------------------------------------------ administrador da oficina
  clientes(busca?: string) {
    const q = busca?.trim() ? `?busca=${encodeURIComponent(busca.trim())}` : '';
    return this.autenticado<{ clientes: ClienteOpcao[]; clienteSelecionadoId: string | null }>('GET', `/app-motorista/admin/clientes${q}`);
  }

  /** Escolhe o cliente cujas frotas o administrador vai ver; devolve o perfil atualizado. */
  selecionarCliente(clientId: string) {
    return this.autenticado<Motorista>('PUT', '/app-motorista/admin/cliente', { clientId });
  }

  veiculo(id: string) {
    return this.autenticado<Veiculo>('GET', `/app-motorista/veiculos/${encodeURIComponent(id)}`);
  }

  /** Status do caminhão e OS na oficina (os mesmos dados que o gestor vê no portal). */
  manutencao(vehicleId: string) {
    return this.autenticado<ManutencaoVeiculo>('GET', `/app-motorista/veiculos/${encodeURIComponent(vehicleId)}/manutencao`);
  }
}
