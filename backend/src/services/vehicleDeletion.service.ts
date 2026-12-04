import { Prisma } from '@prisma/client';

/**
 * Regra única de exclusão de veículo (Gestão de Frota da oficina e Gestão de Veículos do Portal do Cliente).
 *
 * Um veículo só pode ser excluído enquanto não tiver histórico. Eventos automáticos (KM do cadastro e
 * ALTERACAO de status/cadastro) não contam: todo veículo recebe um evento KM ao ser cadastrado.
 * Checklists, ocorrências, abastecimentos e arquivos seriam apagados em cascata, por isso também bloqueiam.
 */
export const VEHICLE_HISTORY_COUNT_SELECT = {
  quotes: true,
  ordensServico: true,
  solicitacoesOrcamento: true,
  events: { where: { tipo: { notIn: ['KM', 'ALTERACAO'] } } },
  trocasOleoMotor: true,
  trocasOleoCambio: true,
  inspecoes: true,
  ocorrencias: true,
  abastecimentos: true,
  gestaoArquivos: true,
} satisfies Prisma.VehicleCountOutputTypeSelect;

export type VehicleHistoryCounts = Record<keyof typeof VEHICLE_HISTORY_COUNT_SELECT, number>;

const ROTULOS: [string, (c: VehicleHistoryCounts) => number][] = [
  ['orçamentos ou ordens de serviço', c => c.quotes + c.ordensServico + c.solicitacoesOrcamento],
  ['manutenções', c => c.events + c.trocasOleoMotor + c.trocasOleoCambio],
  ['checklists', c => c.inspecoes],
  ['ocorrências', c => c.ocorrencias],
  ['abastecimentos', c => c.abastecimentos],
  ['arquivos', c => c.gestaoArquivos],
];

export const CANNOT_DELETE_WITH_HISTORY = 'CANNOT_DELETE_WITH_HISTORY';

/** Mensagem que impede a exclusão, ou null quando o veículo pode ser excluído. */
export function vehicleDeletionBlock(counts: VehicleHistoryCounts): string | null {
  const vinculos = ROTULOS.filter(([, n]) => n(counts) > 0).map(([rotulo]) => rotulo);
  if (!vinculos.length) return null;
  const lista = vinculos.length === 1 ? vinculos[0] : `${vinculos.slice(0, -1).join(', ')} e ${vinculos[vinculos.length - 1]}`;
  return `Este veículo possui histórico de ${lista} e não pode ser excluído. Para tirá-lo de operação, altere o status do veículo para Baixado.`;
}
