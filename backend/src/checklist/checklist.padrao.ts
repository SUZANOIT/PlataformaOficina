/**
 * Checklist padrão (itens do requisito, categorias A–F). É copiado para cada
 * oficina na primeira vez que o modelo é usado; depois o administrador da
 * oficina ajusta gravidade, "impeditivo", "não se aplica" e os próprios itens.
 */

export type Gravidade = 'CRITICA' | 'ALTA' | 'MEDIA' | 'BAIXA';
export const GRAVIDADES: Gravidade[] = ['CRITICA', 'ALTA', 'MEDIA', 'BAIXA'];
export const TIPOS_CHECKLIST = ['PRE_VIAGEM', 'RETORNO'] as const;
export type TipoChecklist = (typeof TIPOS_CHECKLIST)[number];

export const CATEGORIAS: Record<string, string> = {
  A: 'Inspeção externa',
  B: 'Mecânica',
  C: 'Segurança',
  D: 'Cabine',
  E: 'Documentação',
  F: 'Implemento e carga',
};

interface ItemPadrao {
  descricao: string;
  gravidade: Gravidade;
  impeditivo?: boolean;
  permiteNa?: boolean;
}

// i = impeditivo; na = permite "Não se aplica"
const i = (descricao: string, gravidade: Gravidade, extra: Partial<ItemPadrao> = {}): ItemPadrao => ({ descricao, gravidade, impeditivo: true, ...extra });
const n = (descricao: string, gravidade: Gravidade, extra: Partial<ItemPadrao> = {}): ItemPadrao => ({ descricao, gravidade, impeditivo: false, ...extra });

export const CHECKLIST_PADRAO: Record<string, ItemPadrao[]> = {
  A: [
    i('Pneus', 'CRITICA'), n('Estepe', 'MEDIA'), i('Rodas', 'ALTA'), i('Parafusos', 'ALTA'), i('Freios', 'CRITICA'),
    i('Faróis', 'ALTA'), n('Lanternas', 'MEDIA'), i('Setas', 'ALTA'), i('Luz de freio', 'CRITICA'), n('Luz de ré', 'MEDIA'),
    n('Para-brisa', 'ALTA'), n('Limpadores', 'MEDIA'), i('Retrovisores', 'ALTA'), i('Placas', 'ALTA'), n('Para-choques', 'MEDIA'),
    i('Vazamentos', 'CRITICA'),
  ],
  B: [
    i('Óleo do motor', 'ALTA'), i('Arrefecimento', 'ALTA'), i('Sistema de freios', 'CRITICA'), i('Sistema pneumático', 'CRITICA'),
    n('Bateria', 'MEDIA'), n('Correias', 'ALTA'), n('Mangueiras', 'ALTA'), i('Direção', 'CRITICA'), i('Embreagem', 'ALTA'),
    n('Escapamento', 'MEDIA'),
  ],
  C: [
    i('Cinto de segurança', 'CRITICA'), i('Buzina', 'ALTA'), i('Triângulo', 'ALTA'), n('Macaco', 'BAIXA'), n('Chave de roda', 'BAIXA'),
    i('Extintor (quando exigido)', 'ALTA', { permiteNa: true }), i('Tacógrafo (quando aplicável)', 'ALTA', { permiteNa: true }),
    n('Equipamentos de emergência', 'MEDIA'),
  ],
  D: [
    n('Painel', 'MEDIA'), i('Luzes de advertência', 'ALTA'), n('Banco', 'MEDIA'), i('Volante', 'ALTA'), i('Pedais', 'ALTA'),
    n('Retrovisores (ajuste na cabine)', 'BAIXA'),
  ],
  E: [
    i('CNH', 'CRITICA'), i('CRLV', 'CRITICA'), i('Documentos de transporte', 'ALTA', { permiteNa: true }),
    i('Autorizações específicas', 'ALTA', { permiteNa: true }),
  ],
  F: [
    n('Carroceria', 'ALTA', { permiteNa: true }), i('Portas e travas', 'ALTA', { permiteNa: true }), i('Engate', 'CRITICA', { permiteNa: true }),
    i('Quinta roda', 'CRITICA', { permiteNa: true }), i('Conexões pneumáticas', 'CRITICA', { permiteNa: true }),
    i('Conexões elétricas', 'ALTA', { permiteNa: true }), i('Amarração da carga', 'CRITICA', { permiteNa: true }),
    i('Distribuição da carga', 'ALTA', { permiteNa: true }),
  ],
};

/**
 * Checklist de retorno (encerramento da viagem): pneus, avarias, problemas
 * mecânicos e implemento. Itens com o mesmo nome do pré-viagem são comparados
 * automaticamente com a inspeção de saída para identificar avarias novas.
 */
export const CHECKLIST_RETORNO_PADRAO: Record<string, ItemPadrao[]> = {
  A: [
    i('Pneus', 'CRITICA'), i('Rodas', 'ALTA'), n('Avarias na lataria e cabine', 'MEDIA'), n('Para-brisa', 'ALTA'),
    i('Retrovisores', 'ALTA'), i('Faróis', 'ALTA'), n('Lanternas', 'MEDIA'), n('Para-choques', 'MEDIA'), i('Vazamentos', 'CRITICA'),
  ],
  B: [
    i('Problemas mecânicos (motor e câmbio)', 'ALTA'), i('Freios', 'CRITICA'), i('Direção', 'CRITICA'), i('Sistema pneumático', 'CRITICA'),
  ],
  D: [n('Painel', 'MEDIA'), i('Luzes de advertência', 'ALTA')],
  F: [
    n('Carroceria', 'ALTA', { permiteNa: true }), i('Portas e travas', 'ALTA', { permiteNa: true }), i('Engate', 'CRITICA', { permiteNa: true }),
    i('Quinta roda', 'CRITICA', { permiteNa: true }), i('Conexões pneumáticas', 'CRITICA', { permiteNa: true }),
    i('Conexões elétricas', 'ALTA', { permiteNa: true }),
  ],
};

export const COMBUSTIVEIS = ['RESERVA', 'UM_QUARTO', 'METADE', 'TRES_QUARTOS', 'CHEIO'] as const;
export const CONDICOES_GERAIS = ['BOA', 'REGULAR', 'RUIM'] as const;

/** Itens prontos para gravar no modelo (ordem sequencial dentro de cada categoria). */
export function itensPadrao(tipo: TipoChecklist = 'PRE_VIAGEM') {
  const base = tipo === 'RETORNO' ? CHECKLIST_RETORNO_PADRAO : CHECKLIST_PADRAO;
  return Object.entries(base).flatMap(([categoria, itens]) => itens.map((it, idx) => ({
    categoria,
    ordem: idx + 1,
    descricao: it.descricao,
    gravidade: it.gravidade,
    impeditivo: !!it.impeditivo,
    permiteNa: !!it.permiteNa,
    fotoObrigatoria: true,
    ativo: true,
  })));
}

/**
 * Política de liberação. Valores padrão até a configuração por cliente (Fase 9).
 * - naoImpeditivoExigeAvaliacao: NÃO OK em item não impeditivo deixa a inspeção
 *   "Aguardando avaliação" (true) ou aprova com ressalvas (false).
 * - validadeHoras: por quanto tempo um checklist aprovado libera o caminhão.
 */
export const POLITICA_PADRAO = {
  naoImpeditivoExigeAvaliacao: false,
  validadeHoras: 24,
};
