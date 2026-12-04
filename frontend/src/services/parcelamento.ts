import { api } from './api';

/** Parcelamento Financeiro (Gestão Financeira > Parcelamento). */
export type Modalidade = 'BOLETO' | 'PIX' | 'TRANSFERENCIA' | 'OUTRO';
export type StatusParcelamento = 'ATIVO' | 'CONCLUIDO' | 'CANCELADO';
export type StatusParcela = 'AGUARDANDO' | 'VENCIDO' | 'PAGO' | 'CANCELADO';

export const MODALIDADES: { value: Modalidade; label: string }[] = [
  { value: 'BOLETO', label: 'Boleto bancário' },
  { value: 'PIX', label: 'PIX' },
  { value: 'TRANSFERENCIA', label: 'Transferência bancária' },
  { value: 'OUTRO', label: 'Outro' },
];
/** Forma usada na baixa de uma parcela. */
export type FormaPagamento = 'PIX' | 'BOLETO' | 'TRANSFERENCIA' | 'DINHEIRO' | 'CARTAO' | 'CHEQUE' | 'OUTRO';
export const FORMAS_PAGAMENTO: { value: FormaPagamento; label: string }[] = [
  { value: 'PIX', label: 'PIX' },
  { value: 'BOLETO', label: 'Boleto bancário' },
  { value: 'TRANSFERENCIA', label: 'Transferência bancária' },
  { value: 'DINHEIRO', label: 'Dinheiro' },
  { value: 'CARTAO', label: 'Cartão' },
  { value: 'CHEQUE', label: 'Cheque' },
  { value: 'OUTRO', label: 'Outro' },
];
export const formaPagamentoLabel = (f?: string | null) => FORMAS_PAGAMENTO.find(x => x.value === f)?.label || f || '—';
/** Forma sugerida na baixa a partir da modalidade do pagamento. */
export const formaPadrao = (m: Modalidade): FormaPagamento => (FORMAS_PAGAMENTO.some(f => f.value === m) ? m as FormaPagamento : 'OUTRO');

export interface Comprovante {
  id: string; nome: string; tamanho: number; contentType: string; enviadoEm: string; enviadoPor: string;
  removidoEm?: string; removidoPor?: string | null;
}

/** Dados da baixa enviados ao registrar ou editar o pagamento de uma parcela. */
export interface DadosPagamento {
  dataPagamento: string; valorPago: number; formaPagamento: FormaPagamento; contaOrigem?: string | null; observacao?: string | null;
}

export const modalidadeLabel = (m?: string | null) => MODALIDADES.find(x => x.value === m)?.label || m || '—';

export interface OrcamentoDisponivel {
  id: string; numeroOrcamento: number; veiculo: string | null; placa: string | null; data: string;
  valor: number; status: string; elegivel: boolean; motivo: string | null;
}

export interface ParcelaDetalhe {
  id: string; numero: number; valor: number; vencimento: string; status: StatusParcela; statusLabel: string;
  dataPagamento: string | null;
  valorPago: number | null; formaPagamento: FormaPagamento | null; formaPagamentoLabel: string | null;
  contaOrigem?: string | null; observacaoPagamento?: string | null;
  comprovantes?: Comprovante[]; comprovantesRemovidos?: Comprovante[];
  orcamentos: { quoteId: string; numeroOrcamento: number; valor: number }[];
  boleto: { id: string; nome: string; tamanho: number; enviadoEm?: string; enviadoPor?: string } | null;
  receivable?: { id: string; numeroRecebimento: number; status: string; dataRecebimento: string | null } | null;
}

export interface Resumo {
  valorPago: number; valorEmAberto: number; valorVencido: number; parcelasPagas: number; parcelasVencidas: number; proximoVencimento: string | null;
}

export interface EmpresaPdf {
  razaoSocial: string; nomeFantasia?: string | null; cnpj?: string | null; inscricaoEstadual?: string | null; endereco?: string | null;
  telefone?: string | null; email?: string | null; logo?: string | null;
}

export interface ParcelamentoDetalhe {
  id: string; numero: number; codigo: string; status: StatusParcelamento;
  modalidade: Modalidade; modalidadeLabel: string; modalidadeDescricao: string | null;
  valorTotal: number; quantidadeParcelas: number; dataPrimeiraParcela: string; observacoes: string | null;
  createdAt: string; concluidoEm: string | null; canceladoEm: string | null; motivoCancelamento: string | null;
  criadoPorNome?: string; canceladoPorNome?: string | null;
  cliente: { nome: string; empresa?: string | null; documento: string | null; email?: string | null; telefone?: string | null; cidade?: string | null; estado?: string | null };
  orcamentos: { id: string; numeroOrcamento: number; veiculo: string | null; placa: string | null; data: string; valor: number; status: string }[];
  parcelas: ParcelaDetalhe[];
  resumo: Resumo;
  empresa?: EmpresaPdf | null;
  historico?: { id: string; acao: string; descricao: string; usuarioNome: string; createdAt: string; dadosAnteriores?: Record<string, unknown> | null; dadosNovos?: Record<string, unknown> | null }[];
}

export interface ParcelamentoListItem {
  id: string; codigo: string; cliente: { id: string; nome: string; documento: string | null };
  quantidadeOrcamentos: number; orcamentos: number[]; valorTotal: number; modalidade: Modalidade; modalidadeLabel: string;
  quantidadeParcelas: number; dataPrimeiraParcela: string; status: StatusParcelamento; createdAt: string; resumo: Resumo;
}

export interface CriarParcelamento {
  clientId: string; quoteIds: string[]; modalidade: Modalidade; modalidadeDescricao?: string;
  quantidadeParcelas: number; dataPrimeiraParcela: string; observacoes?: string;
  /** Mesma chave nas tentativas de confirmar: o servidor devolve o parcelamento já gerado. */
  chaveConfirmacao?: string;
}

const BASE = '/financial/parcelamentos';

export const parcelamentoApi = {
  list: async (params: Record<string, string | number | undefined>) =>
    (await api.get<{ items: ParcelamentoListItem[]; total: number; page: number; limit: number }>(BASE, { params })).data,
  clientes: async (search?: string) =>
    (await api.get<{ id: string; nome: string; empresa: string | null; cnpj: string | null }[]>(`${BASE}/clientes`, { params: { search } })).data,
  empresa: async () => (await api.get<EmpresaPdf | null>(`${BASE}/empresa`)).data,
  orcamentosDisponiveis: async (clientId: string) =>
    (await api.get<OrcamentoDisponivel[]>(`${BASE}/orcamentos-disponiveis`, { params: { clientId } })).data,
  /** Cria o parcelamento com os boletos (PDF) de cada parcela em uma única requisição. */
  create: async (dados: CriarParcelamento, boletos: Record<number, File>) => {
    const fd = new FormData();
    fd.append('dados', JSON.stringify(dados));
    Object.entries(boletos).forEach(([n, f]) => fd.append(`boleto_${n}`, f));
    return (await api.post<ParcelamentoDetalhe & { jaGerado?: boolean }>(BASE, fd, { headers: { 'Content-Type': 'multipart/form-data' } })).data;
  },
  get: async (id: string) => (await api.get<ParcelamentoDetalhe>(`${BASE}/${id}`)).data,
  update: async (id: string, data: { modalidade?: Modalidade; modalidadeDescricao?: string | null; observacoes?: string | null; vencimentos?: { parcelaId: string; vencimento: string }[] }) =>
    (await api.put<ParcelamentoDetalhe>(`${BASE}/${id}`, data)).data,
  cancel: async (id: string, motivo: string) => (await api.post<ParcelamentoDetalhe>(`${BASE}/${id}/cancelar`, { motivo })).data,
  pay: async (id: string, parcelaId: string, dados: DadosPagamento) =>
    (await api.post<ParcelamentoDetalhe>(`${BASE}/${id}/parcelas/${parcelaId}/pagamento`, dados)).data,
  /** Edita os dados de uma parcela já paga (somente administrador). */
  editPayment: async (id: string, parcelaId: string, dados: DadosPagamento & { motivo?: string }) =>
    (await api.put<ParcelamentoDetalhe>(`${BASE}/${id}/parcelas/${parcelaId}/pagamento`, dados)).data,
  uploadComprovantes: async (id: string, parcelaId: string, files: File[]) => {
    const fd = new FormData();
    files.forEach(f => fd.append('files', f));
    return (await api.post<ParcelamentoDetalhe>(`${BASE}/${id}/parcelas/${parcelaId}/comprovantes`, fd, { headers: { 'Content-Type': 'multipart/form-data' } })).data;
  },
  replaceComprovante: async (id: string, parcelaId: string, anexoId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return (await api.put<ParcelamentoDetalhe>(`${BASE}/${id}/parcelas/${parcelaId}/comprovantes/${anexoId}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } })).data;
  },
  deleteComprovante: async (id: string, parcelaId: string, anexoId: string) =>
    (await api.delete<ParcelamentoDetalhe>(`${BASE}/${id}/parcelas/${parcelaId}/comprovantes/${anexoId}`)).data,
  comprovanteUrl: async (id: string, parcelaId: string, anexoId: string) =>
    (await api.get<{ url: string; nome: string; contentType: string }>(`${BASE}/${id}/parcelas/${parcelaId}/comprovantes/${anexoId}`)).data,
  uploadBoleto: async (id: string, parcelaId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return (await api.post<ParcelamentoDetalhe>(`${BASE}/${id}/parcelas/${parcelaId}/boleto`, fd, { headers: { 'Content-Type': 'multipart/form-data' } })).data;
  },
  deleteBoleto: async (id: string, parcelaId: string) => (await api.delete<ParcelamentoDetalhe>(`${BASE}/${id}/parcelas/${parcelaId}/boleto`)).data,
  boletoUrl: async (id: string, parcelaId: string) => (await api.get<{ url: string; nome: string }>(`${BASE}/${id}/parcelas/${parcelaId}/boleto`)).data,
};

export const apiError = (e: unknown, fallback = 'Não foi possível concluir a operação.') => {
  const data = (e as { response?: { data?: { error?: string; message?: string } } })?.response?.data;
  return data?.error || data?.message || fallback;
};
