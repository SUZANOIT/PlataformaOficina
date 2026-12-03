/**
 * Consumo médio pelo método de tanque cheio (regras puras, sem banco).
 *
 * Por veículo, na ordem dos abastecimentos:
 *   1. Um abastecimento com tanque cheio é a REFERÊNCIA (o primeiro só serve de referência).
 *   2. Abastecimentos parciais (ou sem a informação do tanque) entram no intervalo.
 *   3. No próximo tanque cheio fecha-se o INTERVALO:
 *        distância = KM do tanque cheio final − KM da referência
 *        litros    = soma dos parciais + o tanque cheio final (não os litros da referência)
 *        valor     = soma dos valores desses abastecimentos
 *        km/l      = distância ÷ litros          custo/km = valor ÷ distância
 *      e esse tanque cheio vira a nova referência.
 *
 * Inconsistências (o intervalo é guardado com o motivo e NÃO entra nos indicadores):
 *   - KM menor que o do abastecimento anterior (quilometragem não crescente);
 *   - distância zero;
 *   - combustível de outra família no intervalo (ex.: gasolina num intervalo de etanol);
 *   - consumo fora da faixa plausível (erro de digitação de KM ou litros).
 * Arla 32 não é combustível do motor: é ignorado no cálculo.
 */

export interface AbastecimentoConsumo {
  id: string;
  vehicleId: string;
  abastecidoEm: Date;
  km: number;
  litros: number;
  valorTotal: number;
  /** true = cheio; false ou null = parcial (registro antigo sem a informação conta como parcial) */
  tanqueCheio: boolean | null;
  combustivel: string;
  familia: string;
  driverId?: string | null;
}

export type MotivoInconsistencia = 'KM_DECRESCENTE' | 'DISTANCIA_ZERO' | 'COMBUSTIVEL_MISTURADO' | 'CONSUMO_IMPLAUSIVEL';

export const MOTIVO_DESCRICAO: Record<MotivoInconsistencia, string> = {
  KM_DECRESCENTE: 'Quilometragem menor que a do abastecimento anterior',
  DISTANCIA_ZERO: 'Quilometragem igual à do tanque cheio de referência',
  COMBUSTIVEL_MISTURADO: 'Combustível de outro tipo no intervalo',
  CONSUMO_IMPLAUSIVEL: 'Consumo fora da faixa esperada (confira KM e litros)',
};

/** Famílias que não entram no consumo do motor. */
export const FAMILIAS_FORA_DO_CONSUMO = ['ARLA'];
/** Faixa plausível de km/l (caminhão carregado ~1,5; carro ~15; GNV em m³ ~13). Fora dela: inconsistente. */
export const KML_MINIMO = 0.5;
export const KML_MAXIMO = 40;

export interface IntervaloConsumo {
  vehicleId: string;
  familia: string;
  referencia: { id: string; km: number; data: Date };
  fechamento: { id: string; km: number; data: Date; driverId: string | null };
  /** Abastecimentos somados no intervalo (parciais + tanque cheio final), em ordem: rastreabilidade */
  abastecimentoIds: string[];
  distancia: number;
  litros: number;
  valor: number;
  kml: number | null;
  custoKm: number | null;
  valido: boolean;
  motivo: MotivoInconsistencia | null;
}

export type SituacaoConsumo = 'CALCULADO' | 'SEM_INTERVALO_NO_PERIODO' | 'SEM_TANQUE_CHEIO' | 'AGUARDANDO_SEGUNDO_TANQUE_CHEIO' | 'SEM_INTERVALO_VALIDO';

export const SITUACAO_DESCRICAO: Record<SituacaoConsumo, string> = {
  CALCULADO: 'Consumo calculado',
  SEM_INTERVALO_NO_PERIODO: 'Nenhum intervalo de tanque cheio a tanque cheio fechado no período',
  SEM_TANQUE_CHEIO: 'Aguardando abastecimentos de referência: nenhum abastecimento com tanque cheio',
  AGUARDANDO_SEGUNDO_TANQUE_CHEIO: 'Aguardando abastecimentos de referência: falta um segundo tanque cheio',
  SEM_INTERVALO_VALIDO: 'Aguardando abastecimentos de referência: os intervalos encontrados têm inconsistências',
};

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Ordem do cálculo: data do abastecimento; empate pela quilometragem. */
export const ordemCronologica = (a: AbastecimentoConsumo, b: AbastecimentoConsumo) =>
  a.abastecidoEm.getTime() - b.abastecidoEm.getTime() || a.km - b.km;

/** Intervalos de tanque cheio a tanque cheio de UM veículo. */
export function intervalosDoVeiculo(lista: AbastecimentoConsumo[]): IntervaloConsumo[] {
  const fila = lista.filter(a => !FAMILIAS_FORA_DO_CONSUMO.includes(a.familia)).sort(ordemCronologica);
  const out: IntervaloConsumo[] = [];
  let ref: AbastecimentoConsumo | null = null;
  let meio: AbastecimentoConsumo[] = [];
  let anterior: AbastecimentoConsumo | null = null;
  let kmQuebrado = false;

  for (const a of fila) {
    if (anterior && a.km < anterior.km) kmQuebrado = true;
    anterior = a;
    if (!ref) {
      // Antes do primeiro tanque cheio nada é calculado
      if (a.tanqueCheio === true) { ref = a; meio = []; kmQuebrado = false; }
      continue;
    }
    if (a.tanqueCheio !== true) { meio.push(a); continue; }

    const doIntervalo = [...meio, a];
    const distancia = a.km - ref.km;
    const litros = r3(doIntervalo.reduce((s, x) => s + x.litros, 0));
    const valor = r2(doIntervalo.reduce((s, x) => s + x.valorTotal, 0));
    let motivo: MotivoInconsistencia | null = null;
    if (kmQuebrado || distancia < 0) motivo = 'KM_DECRESCENTE';
    else if (distancia === 0) motivo = 'DISTANCIA_ZERO';
    else if (doIntervalo.some(x => x.familia !== ref!.familia)) motivo = 'COMBUSTIVEL_MISTURADO';
    else {
      const kml = litros > 0 ? distancia / litros : 0;
      if (kml < KML_MINIMO || kml > KML_MAXIMO) motivo = 'CONSUMO_IMPLAUSIVEL';
    }
    const valido = motivo === null;
    out.push({
      vehicleId: a.vehicleId,
      familia: ref.familia,
      referencia: { id: ref.id, km: ref.km, data: ref.abastecidoEm },
      fechamento: { id: a.id, km: a.km, data: a.abastecidoEm, driverId: a.driverId ?? null },
      abastecimentoIds: doIntervalo.map(x => x.id),
      distancia,
      litros,
      valor,
      kml: valido ? r2(distancia / litros) : null,
      custoKm: valido ? r3(valor / distancia) : null,
      valido,
      motivo,
    });
    // O tanque cheio que fechou o intervalo é a nova referência
    ref = a;
    meio = [];
    kmQuebrado = false;
  }
  return out;
}

/** Situação do consumo de um veículo (para "Aguardando abastecimentos de referência"). */
export function situacaoConsumo(lista: AbastecimentoConsumo[], intervalos: IntervaloConsumo[]): SituacaoConsumo {
  if (intervalos.some(i => i.valido)) return 'CALCULADO';
  const cheios = lista.filter(a => a.tanqueCheio === true && !FAMILIAS_FORA_DO_CONSUMO.includes(a.familia)).length;
  if (cheios === 0) return 'SEM_TANQUE_CHEIO';
  if (intervalos.length === 0) return 'AGUARDANDO_SEGUNDO_TANQUE_CHEIO';
  return 'SEM_INTERVALO_VALIDO';
}

/** Soma de intervalos VÁLIDOS: km percorridos, litros consumidos, valor, km/l e custo/km. */
export function somarIntervalos(intervalos: IntervaloConsumo[]) {
  const validos = intervalos.filter(i => i.valido);
  const distancia = validos.reduce((s, i) => s + i.distancia, 0);
  const litros = r3(validos.reduce((s, i) => s + i.litros, 0));
  const valor = r2(validos.reduce((s, i) => s + i.valor, 0));
  return {
    intervalos: validos.length,
    distancia,
    litrosConsumidos: litros,
    valor,
    // Média ponderada pelo total do período (não a média dos km/l de cada intervalo)
    kml: litros > 0 && distancia > 0 ? r2(distancia / litros) : null,
    custoKm: distancia > 0 ? r3(valor / distancia) : null,
  };
}
