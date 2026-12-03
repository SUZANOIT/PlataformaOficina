import type { EtapaManutencao } from '../api/types';

export type TomEtapa = 'sucesso' | 'alerta' | 'erro' | 'info' | 'neutro';

/** Cor de cada etapa: pronto em verde, parado na oficina em amarelo, recusado em vermelho. */
export function tomDaEtapa(codigo: EtapaManutencao): TomEtapa {
  switch (codigo) {
    case 'PRONTO': return 'sucesso';
    case 'DIAGNOSTICO':
    case 'AGUARDANDO_PECA':
    case 'MANUTENCAO': return 'alerta';
    case 'RECUSADA': return 'erro';
    case 'SEM_MANUTENCAO': return 'neutro';
    default: return 'info';
  }
}

/** Frase curta para o motorista sobre o que fazer. */
export function orientacaoDaEtapa(codigo: EtapaManutencao): string {
  switch (codigo) {
    case 'PRONTO': return 'O serviço foi concluído. Confirme com o gestor antes de retirar o caminhão.';
    case 'DIAGNOSTICO': return 'A oficina está avaliando o caminhão.';
    case 'AGUARDANDO_PECA': return 'A oficina aguarda a chegada de peça para continuar o serviço.';
    case 'MANUTENCAO': return 'O caminhão está em manutenção na oficina.';
    case 'ORCAMENTO': return 'A oficina preparou o orçamento, que aguarda aprovação do gestor.';
    case 'OS_ABERTA': return 'A ordem de serviço está aberta na oficina.';
    case 'SOLICITADA': return 'A manutenção foi solicitada e aguarda a oficina.';
    case 'RECUSADA': return 'A oficina recusou a solicitação. Fale com o gestor da frota.';
    default: return 'Nenhuma manutenção em andamento para este caminhão.';
  }
}
