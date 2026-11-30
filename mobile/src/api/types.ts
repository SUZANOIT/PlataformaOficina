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
  situacao: { codigo: string; descricao: string };
}

export interface VeiculosResposta {
  veiculos: Veiculo[];
  podeIniciarChecklist: boolean;
  codigo?: string;
  mensagem?: string;
}
