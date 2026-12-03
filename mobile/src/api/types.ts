/** Tipos da API /app-motorista (ver docs/app-motorista/FASE2 e FASE3). */
export type PerfilApp = 'MOTORISTA' | 'ADMIN';

/**
 * Usuário do app. Para o administrador da oficina (`tipo: 'ADMIN'`), `empresa`
 * é o cliente escolhido na sessão (null até escolher) e os dados de CNH vêm vazios.
 */
export interface Motorista {
  id: string;
  tipo?: PerfilApp;
  nome: string;
  cpf: string; // mascarado
  cnh: string | null;
  categoriaCnh: string | null;
  validadeCnh: string | null;
  telefone: string | null;
  email: string | null;
  empresa: { id: string; nome: string | null } | null;
  oficina: { id: string; nome: string | null; telefone: string | null; whatsapp: string | null } | null;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiraEm: string;
}

export interface SessaoResposta extends Tokens {
  motorista: Motorista;
}

export interface EmpresaOpcao {
  /** clientId do cliente, ou 'ADMIN' para entrar como administrador da oficina */
  clientId: string;
  perfil?: PerfilApp;
  nome: string | null;
  oficina: string | null;
}

/** Cliente da oficina que o administrador pode escolher. */
export interface ClienteOpcao {
  id: string;
  nome: string;
  cnpj: string | null;
  cidade: string | null;
  caminhoes: number;
}

export interface Veiculo {
  id: string;
  placa: string;
  marca: string;
  modelo: string;
  versao: string | null;
  frota: string | null;
  subfrota: string | null;
  prefixo: string | null;
  numeroFrota: string | null;
  anoFabricacao: number;
  anoModelo: number;
  cor: string | null;
  tipoVeiculo: string | null;
  combustivel: string | null;
  kmAtual: number;
  status: string;
  /** DISPONIVEL, LIBERADO, BLOQUEADO, AGUARDANDO_AVALIACAO, EM_MANUTENCAO */
  situacao: { codigo: string; descricao: string };
  /** Saída aprovada ainda sem checklist de retorno */
  viagemAberta?: { inspecaoSaidaId: string; kmSaida: number; saidaEm: string; autor: string } | null;
  ultimoChecklist?: { id: string; tipo: TipoChecklist; status: StatusInspecao; descricao: string; finalizadaEm: string; recebidaEm: string; autor: string } | null;
  liberadoParaViagem?: boolean;
  liberadoAte?: string | null;
  falhasImpeditivasAbertas?: number;
}

// ------------------------------------------------------------ checklist (Fase 5)
export type Gravidade = 'CRITICA' | 'ALTA' | 'MEDIA' | 'BAIXA';
export type RespostaValor = 'OK' | 'NAO_OK' | 'NA';
export type StatusInspecao = 'APROVADO' | 'AGUARDANDO_AVALIACAO' | 'REPROVADO' | 'AGUARDANDO_MANUTENCAO';
export type TipoChecklist = 'PRE_VIAGEM' | 'RETORNO';
export type Combustivel = 'RESERVA' | 'UM_QUARTO' | 'METADE' | 'TRES_QUARTOS' | 'CHEIO';
export type CondicaoGeral = 'BOA' | 'REGULAR' | 'RUIM';

/**
 * Tipo de resposta do item. OK_NAO_OK é o checklist da oficina; os demais vêm do
 * checklist configurado pelo cliente no Portal. Servidor antigo não envia o campo (= OK_NAO_OK).
 */
export type TipoResposta = 'OK_NAO_OK' | 'SIM_NAO' | 'CONFORME' | 'BOM_REGULAR_RUIM' | 'NUMERICO' | 'TEXTO';

export interface ItemChecklist {
  id: string;
  descricao: string;
  gravidade: Gravidade;
  impeditivo: boolean;
  fotoObrigatoria: boolean;
  permiteNa: boolean;
  /** Texto de ajuda do item */
  detalhe?: string | null;
  tipoResposta?: TipoResposta;
  /** Valores possíveis (SIM/NAO, CONFORME/NAO_CONFORME, BOM/REGULAR/RUIM) */
  opcoes?: string[];
  /** Valor que conta como problema (equivale ao NÃO OK); null = nunca é problema */
  valorFalha?: string | null;
  /** false = pode ficar sem resposta (padrão: obrigatório) */
  obrigatorio?: boolean;
  /** false = o item não aceita observação (padrão: aceita) */
  permiteObservacao?: boolean;
  /** false = o item não aceita foto (padrão: aceita) */
  permiteFoto?: boolean;
}

export interface ModeloChecklist {
  modeloId: string;
  versao: number;
  tipo: TipoChecklist;
  /** OFICINA ou CLIENTE (checklist personalizado no Portal do Cliente) */
  origem?: 'OFICINA' | 'CLIENTE';
  totalItens: number;
  totalObrigatorios?: number;
  categorias: { codigo: string; nome: string; itens: ItemChecklist[] }[];
}

export interface EnvioInspecao {
  id: string;
  tipo: TipoChecklist;
  vehicleId: string;
  km: number;
  modeloId: string;
  modeloVersao: number;
  iniciadaEm: string;
  finalizadaEm: string;
  observacoes?: string | null;
  combustivel?: Combustivel | null;
  condicaoGeral?: CondicaoGeral | null;
  declaracaoAceita: true;
  respostas: { itemId: string; resposta?: RespostaValor | null; valor?: string | null; observacao?: string | null; respondidoEm?: string | null }[];
  /** Opcional: só quando o motorista permite a localização */
  localizacao?: Localizacao | null;
}

export interface InspecaoResumo {
  id: string;
  tipo: TipoChecklist;
  status: StatusInspecao;
  statusDescricao: string;
  motivo: string | null;
  km: number;
  finalizadaEm: string;
  recebidaEm: string;
  totalNaoOk: number;
  totalImpeditivos: number;
  totalNovasAvarias?: number;
  veiculo: { id: string; placa: string; marca: string; modelo: string };
}

export interface InspecaoDetalhe extends InspecaoResumo {
  autor: { nome: string; cpf: string };
  iniciadaEm: string;
  modeloVersao: number;
  observacoes: string | null;
  conteudoHash: string;
  combustivel: Combustivel | null;
  condicaoGeral: CondicaoGeral | null;
  /** Retorno: inspeção de saída e comparação */
  saida: { id: string; km: number; finalizadaEm: string; autor: string; status: StatusInspecao } | null;
  kmRodados: number | null;
  retorno: { id: string; km: number; finalizadaEm: string; status: StatusInspecao } | null;
  respostas: {
    itemId: string; categoria: string; categoriaNome: string; descricao: string; gravidade: Gravidade; impeditivo: boolean;
    resposta: RespostaValor; observacao: string | null; novaAvaria: boolean; respostaSaida: RespostaValor | null;
    tipoResposta?: TipoResposta; valor?: string | null; valorRotulo?: string;
  }[];
  /** Só no envio: situação do caminhão logo depois da inspeção */
  veiculoAtual?: Veiculo | null;
  duplicada?: boolean;
}

export interface VeiculosResposta {
  veiculos: Veiculo[];
  podeIniciarChecklist: boolean;
  codigo?: string;
  mensagem?: string;
}

// ------------------------------------------------------------ Gestão de Veículos
export interface Localizacao {
  latitude: number;
  longitude: number;
  precisaoMetros?: number | null;
}

/** Código do combustível (lista mantida no servidor: GET /app-motorista/combustiveis). */
export type CombustivelAbastecimento = string;

export interface CombustivelOpcao { codigo: string; nome: string; familia: string }

export interface EnvioAbastecimento {
  id: string; // UUID gerado no aparelho (chave de idempotência)
  vehicleId: string;
  km: number;
  combustivel: CombustivelAbastecimento;
  /** Como ficou o tanque: true = cheio, false = parcial (usado no cálculo de consumo) */
  tanqueCheio: boolean;
  litros: number;
  valorLitro: number;
  valorTotal: number;
  postoNome?: string | null;
  postoCnpj?: string | null;
  observacoes?: string | null;
  abastecidoEm: string;
  criadoEm: string;
  localizacao?: Localizacao | null;
}

export interface AbastecimentoResposta {
  id: string;
  veiculo: { id: string; placa: string; marca: string; modelo: string };
  km: number;
  combustivel: CombustivelAbastecimento;
  combustivelDescricao: string;
  tanqueCheio: boolean | null;
  tanqueDescricao: string;
  dataAjustada: boolean;
  litros: number;
  valorLitro: number;
  valorTotal: number;
  posto: { nome: string | null; cnpj: string | null };
  abastecidoEm: string;
  sincronizadoEm: string;
  duplicado?: boolean;
}

export type TipoArquivo = 'FOTO_CHECKLIST' | 'FOTO_ITEM' | 'COMPROVANTE';

/** Foto/comprovante guardado no aparelho até o envio. */
export interface EnvioArquivo {
  id: string; // UUID gerado no aparelho (chave de idempotência)
  registroTipo: 'INSPECAO' | 'ABASTECIMENTO';
  registroId: string;
  tipo: TipoArquivo;
  itemId?: string | null;
  capturadoEm?: string | null;
  uri: string; // arquivo local (pasta do app)
  mimeType: string;
}

/** Etapa do caminhão na oficina, calculada pelo servidor a partir do sistema da oficina. */
export type EtapaManutencao =
  | 'SOLICITADA' | 'ORCAMENTO' | 'OS_ABERTA' | 'DIAGNOSTICO' | 'AGUARDANDO_PECA' | 'MANUTENCAO' | 'PRONTO' | 'RECUSADA' | 'SEM_MANUTENCAO';

export interface AtendimentoManutencao {
  id: string;
  tipo: 'SOLICITACAO' | 'ORCAMENTO' | 'OS';
  numero: number;
  rotulo: string;
  etapa: { codigo: EtapaManutencao; descricao: string };
  concluido: boolean;
  abertoEm: string;
  atualizadoEm: string;
  problema: string | null;
  servicos: string[];
  oficina: string | null;
  prazoExecucao: string | null;
  andamento: { data: string; descricao: string }[];
}

/** GET /app-motorista/veiculos/:id/manutencao — sem valores. */
export interface ManutencaoVeiculo {
  veiculo: { id: string; placa: string; marca: string; modelo: string; numeroFrota: string | null; status: string; statusAtualizadoEm: string | null; naOficina: boolean };
  situacao: { codigo: EtapaManutencao; descricao: string };
  atendimentos: AtendimentoManutencao[];
  ocorrenciasAbertas: { id: string; item: string; categoria: string; gravidade: Gravidade; impeditiva: boolean; observacao: string | null; criadaEm: string }[];
  historicoStatus: { data: string; statusAnterior: string | null; status: string }[];
  atualizadoEm: string;
}
