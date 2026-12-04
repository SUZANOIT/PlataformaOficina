/** Tipos das respostas da API da Gestão de Veículos (/portal-gestor/gestao-veiculos). */

export interface Situacao { codigo: string; descricao: string }
export interface VeiculoResumo { id: string; placa: string; marca: string; modelo: string; prefixo: string | null; frota: string | null }
export interface Pessoa { nome: string; cpf: string }
export interface Localizacao { latitude: number; longitude: number; precisaoMetros?: number | null }
export interface MotoristaOpcao { id: string; nome: string; status: string }

export interface ArquivoInfo {
  id: string; tipo: string; tipoDescricao: string; itemId: string | null; contentType: string; tamanho: number;
  capturadoEm: string | null; recebidoEm: string;
}

export interface VeiculoGestao {
  id: string; placa: string; marca: string; modelo: string; prefixo: string | null; frota: string | null; subfrota: string | null;
  numeroFrota: string | null; kmAtual: number; status: string; situacao: Situacao;
  anoFabricacao?: number; anoModelo?: number;
  /** Saída (check-out) do App Motorista ainda sem retorno (check-in) */
  viagemAberta?: { inspecaoSaidaId: string; kmSaida: number; saidaEm: string; autor: string } | null;
  motoristas: { id: string; nome: string }[];
  ultimoChecklist: { id: string; tipo: string; status: string; descricao: string; finalizadaEm: string; recebidaEm: string; autor: string } | null;
  ultimoAbastecimento: { id: string; abastecidoEm: string; autorNome: string } | null;
}

export interface VeiculoDetalhe extends Omit<VeiculoGestao, 'ultimoAbastecimento'> {
  versao: string | null; anoFabricacao: number; anoModelo: number; combustivel: string | null;
  totais: { checklists: number; abastecimentos: number; ocorrenciasAbertas: number; arquivos: number };
}

export interface ChecklistResumo {
  id: string; tipo: string; tipoDescricao: string; status: string; statusDescricao: string; motivo: string | null; km: number;
  finalizadaEm: string; recebidaEm: string; totalNaoOk: number; totalImpeditivos: number; totalRespostas: number; totalFotos: number;
  motorista: Pessoa; veiculo: VeiculoResumo;
}

export interface RespostaChecklist {
  itemId: string; categoria: string; categoriaNome: string; descricao: string; gravidade: string; gravidadeDescricao: string;
  impeditivo: boolean; resposta: string; observacao: string | null; respondidoEm: string | null; novaAvaria: boolean; fotos: string[];
  /** Checklist do cliente: tipo de resposta e valor informado (Sim/Não, Bom/Regular/Ruim, número, texto) */
  tipoResposta?: string; valor?: string | null; valorRotulo?: string;
}

export interface ChecklistCompleto {
  id: string; tipo: string; tipoDescricao: string; status: string; statusDescricao: string; motivo: string | null;
  veiculo: VeiculoResumo; motorista: Pessoa; km: number; iniciadaEm: string; finalizadaEm: string; sincronizadaEm: string;
  observacoes: string | null; localizacao: Localizacao | null; conteudoHash: string;
  totais: { respostas: number; aprovados: number; reprovados: number; impeditivos: number };
  aprovados: RespostaChecklist[]; reprovados: RespostaChecklist[]; naoAplicaveis: RespostaChecklist[];
  fotos: ArquivoInfo[];
}

export interface Abastecimento {
  id: string; veiculo: VeiculoResumo; subfrota: string | null; motorista: Pessoa; km: number;
  combustivel: string; combustivelDescricao: string; combustivelFamilia: string | null;
  /** true = tanque cheio, false = parcial, null = registro anterior (não informado) */
  tanqueCheio: boolean | null; tanqueDescricao: string; dataAjustada: boolean;
  litros: number; valorLitro: number; valorTotal: number;
  posto: { nome: string | null; cnpj: string | null }; observacoes: string | null; localizacao: Localizacao | null;
  abastecidoEm: string; criadoEm: string; sincronizadoEm: string; conteudoHash: string; arquivos: ArquivoInfo[];
}

export interface Ocorrencia {
  id: string; categoria: string; categoriaNome: string; item: string; observacao: string | null; gravidade: string; gravidadeDescricao: string;
  impeditiva: boolean; novaAvaria: boolean; status: string; resolucao: string | null; resolvidaEm: string | null; criadaEm: string;
  veiculo: VeiculoResumo; checklist: { id: string; tipo: string; tipoDescricao: string; km: number; finalizadaEm: string };
  motorista: Pessoa; fotos: ArquivoInfo[];
}

export type TipoEvento = 'CHECKLIST' | 'ABASTECIMENTO' | 'OCORRENCIA' | 'ARQUIVO';

export interface EventoHistorico {
  tipo: TipoEvento; id: string; data: string; sincronizadoEm: string | null; titulo: string; descricao: string;
  veiculo: VeiculoResumo | null; motorista: string | null; status?: string;
  registro?: { tipo: 'CHECKLIST' | 'ABASTECIMENTO'; id: string }; arquivos?: string[];
}

export interface RegistroRef { tipo: 'CHECKLIST' | 'ABASTECIMENTO' | 'OCORRENCIA'; id: string }

/** GET /gestao-veiculos/veiculos/:id/manutencao — os mesmos dados do App Motorista, mais o status da OS. */
export interface AtendimentoManutencao {
  id: string;
  tipo: 'SOLICITACAO' | 'ORCAMENTO' | 'OS';
  numero: number;
  rotulo: string;
  etapa: { codigo: string; descricao: string };
  concluido: boolean;
  abertoEm: string;
  atualizadoEm: string;
  problema: string | null;
  servicos: string[];
  oficina: string | null;
  prazoExecucao: string | null;
  statusOs: string | null;
  andamento: { data: string; descricao: string }[];
}

export interface ManutencaoVeiculo {
  veiculo: { id: string; placa: string; status: string; statusAtualizadoEm: string | null; naOficina: boolean };
  situacao: { codigo: string; descricao: string };
  atendimentos: AtendimentoManutencao[];
  ocorrenciasAbertas: { id: string; item: string; categoria: string; gravidade: string; impeditiva: boolean; observacao: string | null; criadaEm: string }[];
  historicoStatus: { data: string; statusAnterior: string | null; status: string }[];
  atualizadoEm: string;
}

/** Indicadores do Histórico de Abastecimento (todos os registros do filtro). */
export interface ResumoAbastecimentos {
  quantidade: number; litros: number; valorTotal: number;
  /** Total gasto ÷ litros (null sem litros) */
  valorMedioLitro: number | null;
  veiculos: number; tanquesCheios: number;
}

export interface CombustivelOpcao { codigo: string; nome: string; familia: string; ativo: boolean }

/** GET /gestao-veiculos/combustivel/dashboard — consumo pelo método de tanque cheio. */
export type GranularidadeDashboard = 'dia' | 'semana' | 'mes';

export interface ResumoCombustivel {
  /** Abastecimentos feitos no período (litros ABASTECIDOS) */
  quantidade: number; litros: number; valorTotal: number; valorMedioLitro: number | null; veiculosAbastecidos: number;
  /** Intervalos válidos de tanque cheio a tanque cheio que fecham no período (litros CONSUMIDOS) */
  distancia: number; litrosConsumidos: number; valorConsumido: number; kml: number | null; custoKm: number | null;
  intervalosValidos: number; intervalosInconsistentes: number;
}

export interface PontoSerieCombustivel {
  rotulo: string; inicio: string;
  abastecimentos: number; litrosAbastecidos: number; valor: number;
  distancia: number; litrosConsumidos: number; kml: number | null; custoKm: number | null;
}

export interface VeiculoCombustivel {
  id: string; placa: string; descricao: string; numeroFrota: string | null;
  abastecimentos: number; litros: number; valor: number; valorMedioLitro: number | null;
  distancia: number; litrosConsumidos: number; kml: number | null; custoKm: number | null;
  intervalosValidos: number; intervalosInconsistentes: number;
  abastecimentosPor30Dias: number; diasEntreAbastecimentos: number | null;
  situacao: { codigo: string; descricao: string };
}

export interface IntervaloCombustivel {
  referencia: { id: string; km: number; data: string };
  fechamento: { id: string; km: number; data: string };
  abastecimentos: number; abastecimentoIds: string[];
  distancia: number; litros: number; valor: number; kml: number | null; custoKm: number | null;
  familia: string; valido: boolean; motivo: string | null;
}

export interface DashboardCombustivel {
  periodo: { de: string; ate: string; granularidade: GranularidadeDashboard };
  periodoAnterior: { de: string; ate: string };
  filtros: { vehicleIds: string[]; placa: string | null; motoristaId: string | null; combustivel: string | null; combustivelNome: string | null };
  situacao: { codigo: 'CALCULADO' | 'AGUARDANDO'; descricao: string };
  resumo: ResumoCombustivel;
  anterior: ResumoCombustivel;
  variacao: Record<'litros' | 'valorTotal' | 'kml' | 'custoKm' | 'distancia' | 'quantidade', number | null>;
  serie: PontoSerieCombustivel[];
  porVeiculo: VeiculoCombustivel[];
  /** Só quando um único veículo é escolhido */
  intervalos?: IntervaloCombustivel[];
  familiasForaDoConsumo: string[];
}

/** Cadastro do veículo (POST/PUT /portal-gestor/veiculos). Status pelo endpoint próprio. */
export interface VeiculoCadastro {
  placa: string; prefixo: string; marca: string; modelo: string; versao?: string | null;
  anoFabricacao: number; anoModelo: number; kmAtual?: number;
  frota?: string | null; subfrota?: string | null; chassi?: string | null; renavam?: string | null; vin?: string | null;
  cor?: string | null; combustivel?: string | null; tipoVeiculo?: string | null; observacoes?: string | null;
}

/** GET /portal-gestor/veiculos/:id (cockpit do portal): cadastro completo + eventos do veículo. */
export interface CadastroCompleto extends VeiculoCadastro {
  id: string; kmAtual: number; status: string; statusAtualizadoEm: string | null;
  motoristas: { id: string; nome: string }[];
}
export interface EventoVeiculo { id: string; tipo: string; data: string; km: number | null; descricao: string; valor: number | null }
export interface CockpitVeiculo { infoCadastral: CadastroCompleto; manutencoes: EventoVeiculo[]; [secao: string]: unknown }

/** GET /portal-gestor/motoristas */
export interface MotoristaPortal {
  id: string; nome: string; cpf: string; telefone: string | null; cnh: string | null; categoriaCnh: string | null; status: string;
  vehicleIds: string[]; veiculos: { id: string; placa: string; vinculadoEm?: string }[];
}
