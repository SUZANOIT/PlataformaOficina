/** Tipos da Gestão de Checklist (Portal do Cliente). Espelham /portal-gestor/checklist. */

export type TipoResposta = 'OK_NAO_OK' | 'SIM_NAO' | 'CONFORME' | 'BOM_REGULAR_RUIM' | 'NUMERICO' | 'TEXTO';
export type Aplicacao = 'CHECKIN' | 'CHECKOUT' | 'AMBOS';
export type Gravidade = 'CRITICA' | 'ALTA' | 'MEDIA' | 'BAIXA';

export interface Item {
  id: string;
  categoriaId: string;
  descricao: string;
  detalhe: string | null;
  tipoResposta: TipoResposta;
  obrigatorio: boolean;
  permiteObservacao: boolean;
  permiteFoto: boolean;
  permiteNa: boolean;
  aplicacao: Aplicacao;
  gravidade: Gravidade;
  impeditivo: boolean;
  ordem: number;
  ativo: boolean;
}

export interface Categoria {
  id: string;
  nome: string;
  descricao: string | null;
  ordem: number;
  ativo: boolean;
  itens: Item[];
}

export interface Configuracao {
  /** false = a frota ainda usa o checklist padrão da oficina (somente visualização) */
  personalizado: boolean;
  modelo: { id: string; versao: number; atualizadoEm: string } | null;
  categorias: Categoria[];
  opcoes: {
    tiposResposta: { codigo: TipoResposta; rotulo: string; valores: string[]; falha: string | null }[];
    aplicacoes: { codigo: Aplicacao; rotulo: string }[];
    gravidades: Gravidade[];
  };
  categoriaId?: string;
  itemId?: string;
}

export interface CategoriaForm {
  nome: string;
  descricao: string;
  ordem: number;
  ativo: boolean;
}

export type ItemForm = Omit<Item, 'id' | 'detalhe'> & { detalhe: string };

export interface Versao {
  versao: number;
  criadaEm: string;
  criadaPor: string | null;
  totalCategorias: number;
  totalItens: number;
  checklistsRealizados: number;
  atual: boolean;
}
