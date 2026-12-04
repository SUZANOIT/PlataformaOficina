import { api } from './api';
import { authStorage } from '../utils/auth';
import type { EmpresaPdf, ParcelamentoDetalhe } from './parcelamento';
import type * as GV from '../pages/portalGestor/gestaoVeiculos/tipos';
import type * as CK from '../pages/portalGestor/checklist/tipos';

/** Cliente HTTP do Portal do Gestor de Frota (todas as rotas são filtradas pela empresa no backend). */
const get = async <T = any>(path: string, params?: Record<string, any>) => (await api.get<T>(`/portal-gestor${path}`, { params })).data;

export const portalGestorApi = {
  dashboard: () => get('/dashboard'),
  /** Gastos mensais por veículo (periodo: 6m | 12m | ano). */
  gastosVeiculos: (periodo: string, opts: { veiculoId?: string; de?: string; ate?: string; statusOs?: string; plataforma?: string } = {}) => get('/dashboard/gastos-veiculos', { periodo, ...opts }),
  empresa: () => get('/empresa'),
  updateEmpresa: async (data: any) => (await api.put('/portal-gestor/empresa', data)).data,

  veiculos: (params?: { status?: string; search?: string }) => get<any[]>('/veiculos', params),
  veiculo: (id: string) => get(`/veiculos/${id}`),
  /** Gestão de Veículos: cadastro e edição pelo cliente (sempre da própria empresa). */
  criarVeiculo: async (data: GV.VeiculoCadastro) => (await api.post('/portal-gestor/veiculos', data)).data,
  atualizarVeiculo: async (id: string, data: Partial<GV.VeiculoCadastro>) => (await api.put(`/portal-gestor/veiculos/${id}`, data)).data,
  excluirVeiculo: async (id: string) => api.delete(`/portal-gestor/veiculos/${id}`),
  atualizarStatusVeiculo: async (id: string, status: string) => (await api.put(`/portal-gestor/veiculos/${id}/status`, { status })).data,

  orcamento: (id: string) => get(`/orcamentos/${id}`),
  aprovar: async (id: string) => (await api.post(`/portal-gestor/orcamentos/${id}/aprovar`)).data,
  recusar: async (id: string, motivo: string) => (await api.post(`/portal-gestor/orcamentos/${id}/recusar`, { motivo })).data,

  /** Orçamentos e OS da empresa, com filtros (servico: todos|pecas|mao-de-obra, status) e paginação. */
  ordensServico: (params: { servico?: string; status?: string; veiculoId?: string; plataforma?: string; ano?: string; page?: number; pageSize?: number }) =>
    get<{ items: any[]; total: number; valorTotal: number; page: number; pageSize: number; totalPages: number; statusOptions: string[]; plataformas: { id: string; nome: string }[] }>('/ordens-servico', params),
  manutencoes: (params?: { veiculoId?: string }) => get('/manutencoes', params),

  documentos: () => get<any[]>('/documentos'),
  /** Boletos anexados pela oficina às OS da empresa. */
  boletos: () => get<{ boletos: any[]; quantidade: number; valorTotal: number; valorEmAberto: number; valorVencido: number }>('/boletos'),
  /** Parcelamentos do cliente (orçamentos vinculados, parcelas e boletos). */
  parcelamentos: () => get<{ parcelamentos: ParcelamentoDetalhe[]; empresa: EmpresaPdf | null; resumo: { quantidade: number; ativos: number; valorTotal: number; valorPago: number; valorEmAberto: number; valorVencido: number } }>('/parcelamentos'),
  download: (downloadPath: string) => api.get(downloadPath).then(r => r.data as { url: string; nome: string }),

  /** statusOs: status da OS somado nos indicadores (padrão no backend: Pago; 'todas' = toda OS aprovada). */
  financeiro: (ano: number, statusOs?: string, plataforma?: string) => get('/financeiro', { ano, statusOs, plataforma: plataforma || undefined }),

  motoristas: () => get<any[]>('/motoristas'),
  criarMotorista: async (data: any) => (await api.post('/portal-gestor/motoristas', data)).data,
  atualizarMotorista: async (id: string, data: any) => (await api.put(`/portal-gestor/motoristas/${id}`, data)).data,
  excluirMotorista: async (id: string) => api.delete(`/portal-gestor/motoristas/${id}`),
  // Acesso do motorista ao App Motorista
  acessoApp: (id: string) => get<any>(`/motoristas/${id}/acesso-app`),
  gerarAcessoApp: async (id: string) => (await api.post(`/portal-gestor/motoristas/${id}/acesso-app`)).data,
  statusAcessoApp: async (id: string, ativo: boolean) => (await api.put(`/portal-gestor/motoristas/${id}/acesso-app/status`, { ativo })).data,

  // Manutenção: solicitação de orçamento -> orçamento -> OS
  solicitacoes: () => get<any[]>('/solicitacoes'),
  solicitacao: (id: string) => get(`/solicitacoes/${id}`),
  criarSolicitacao: async (data: { vehicleId: string; descricao: string; km: number }) => (await api.post('/portal-gestor/solicitacoes', data)).data,
  gerarOrdemServico: async (id: string, km: number) => (await api.post(`/portal-gestor/solicitacoes/${id}/ordem-servico`, { km })).data,

  // Gestão de Veículos: registros do App Motorista (somente leitura)
  gestaoVeiculos: {
    veiculos: (params?: { busca?: string; motoristaId?: string }) => get<GV.VeiculoGestao[]>('/gestao-veiculos/veiculos', params),
    veiculo: (id: string) => get<GV.VeiculoDetalhe>(`/gestao-veiculos/veiculos/${id}`),
    manutencao: (id: string) => get<GV.ManutencaoVeiculo>(`/gestao-veiculos/veiculos/${id}/manutencao`),
    motoristas: () => get<GV.MotoristaOpcao[]>('/gestao-veiculos/motoristas'),
    checklists: (params: GestaoFiltros) => get<GV.ChecklistResumo[]>('/gestao-veiculos/checklists', params),
    checklist: (id: string) => get<GV.ChecklistCompleto>(`/gestao-veiculos/checklists/${id}`),
    abastecimentos: (params: GestaoFiltros & { ordem?: 'asc' | 'desc' }) =>
      get<{ abastecimentos: GV.Abastecimento[]; resumo: GV.ResumoAbastecimentos; temMais: boolean }>('/gestao-veiculos/abastecimentos', params),
    combustiveis: () => get<GV.CombustivelOpcao[]>('/gestao-veiculos/combustiveis'),
    /** Dashboard de Combustível: datas AAAA-MM-DD; veiculos = ids separados por vírgula. */
    dashboardCombustivel: (params: { de?: string; ate?: string; granularidade?: GV.GranularidadeDashboard; veiculos?: string; placa?: string; motoristaId?: string; combustivel?: string }) =>
      get<GV.DashboardCombustivel>('/gestao-veiculos/combustivel/dashboard', params),
    abastecimento: (id: string) => get<GV.Abastecimento>(`/gestao-veiculos/abastecimentos/${id}`),
    ocorrencia: (id: string) => get<GV.Ocorrencia>(`/gestao-veiculos/ocorrencias/${id}`),
    historico: (params: GestaoFiltros & { tipo?: string }) => get<{ eventos: GV.EventoHistorico[]; temMais: boolean }>('/gestao-veiculos/historico', params),
    /** Foto ou comprovante (com o token do portal) como URL local do navegador. */
    arquivoUrl: async (id: string) => {
      const r = await api.get<Blob>(`/portal-gestor/gestao-veiculos/arquivos/${id}/conteudo`, { responseType: 'blob' });
      return URL.createObjectURL(r.data);
    },
  },

  // Gestão de Checklist: checklist do App Motorista configurado pelo cliente (versionado)
  checklist: {
    configuracao: () => get<CK.Configuracao>('/checklist'),
    personalizar: async () => (await api.post<CK.Configuracao>('/portal-gestor/checklist/personalizar')).data,
    salvarCategoria: async (dados: CK.CategoriaForm & { versao: number }, id?: string) =>
      (id ? await api.put<CK.Configuracao>(`/portal-gestor/checklist/categorias/${id}`, dados) : await api.post<CK.Configuracao>('/portal-gestor/checklist/categorias', dados)).data,
    excluirCategoria: async (id: string, versao: number) => (await api.delete<CK.Configuracao>(`/portal-gestor/checklist/categorias/${id}`, { params: { versao } })).data,
    salvarItem: async (dados: CK.ItemForm & { versao: number }, id?: string) =>
      (id ? await api.put<CK.Configuracao>(`/portal-gestor/checklist/itens/${id}`, dados) : await api.post<CK.Configuracao>('/portal-gestor/checklist/itens', dados)).data,
    excluirItem: async (id: string, versao: number) => (await api.delete<CK.Configuracao>(`/portal-gestor/checklist/itens/${id}`, { params: { versao } })).data,
    versoes: () => get<{ versoes: CK.Versao[] }>('/checklist/versoes'),
  },

  meuAcesso: () => get('/meu-acesso'),
  trocarSenha: async (senhaAtual: string, novaSenha: string) => {
    const data = (await api.post('/portal-gestor/meu-acesso/senha', { senhaAtual, novaSenha })).data;
    // A troca de senha encerra as outras sessões; esta continua com o token novo
    if (data?.token) authStorage.setToken(data.token);
    return data;
  },
};

/** Filtros da Gestão de Veículos (datas em AAAA-MM-DD). */
export interface GestaoFiltros {
  vehicleId?: string;
  placa?: string;
  motoristaId?: string;
  de?: string;
  ate?: string;
  limite?: number;
  /** Abastecimentos: código do combustível */
  combustivel?: string;
  /** Abastecimentos: CHEIO ou PARCIAL (parcial inclui os registros sem a informação) */
  tanque?: string;
}

export const apiErrorMessage = (e: any, fallback = 'Não foi possível concluir a operação.') =>
  e?.response?.data?.error || e?.response?.data?.message || fallback;
