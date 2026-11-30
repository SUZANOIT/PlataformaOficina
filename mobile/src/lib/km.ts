/** Quilometragem informada pelo motorista. */
export const KM_MAXIMO = 9_999_999;
/** Acima deste avanço desde o último KM registrado, o app pede confirmação. */
export const KM_SALTO_ALERTA = 3_000;

export function lerKm(texto: string): number | null {
  const d = texto.replace(/\D/g, '');
  if (!d) return null;
  const n = Number(d);
  return Number.isSafeInteger(n) ? n : null;
}

export function formatarKm(km: number | null | undefined): string {
  if (km === null || km === undefined) return '—';
  return `${km.toLocaleString('pt-BR')} km`;
}

export type ValidacaoKm =
  | { ok: false; erro: string }
  | { ok: true; aviso?: string };

/**
 * O KM não pode ser menor que o último registrado no sistema para o caminhão.
 * Um salto grande é permitido, mas exige confirmação do motorista.
 * A validação final é do backend, ao registrar a inspeção.
 */
export function validarKm(km: number | null, kmAtual: number): ValidacaoKm {
  if (km === null) return { ok: false, erro: 'Informe a quilometragem do painel.' };
  if (km > KM_MAXIMO) return { ok: false, erro: 'Quilometragem inválida.' };
  if (km < kmAtual) return { ok: false, erro: `A quilometragem não pode ser menor que a última registrada (${formatarKm(kmAtual)}).` };
  if (kmAtual > 0 && km - kmAtual > KM_SALTO_ALERTA) {
    return { ok: true, aviso: `Isto é ${formatarKm(km - kmAtual)} a mais que o último registro (${formatarKm(kmAtual)}). Confira o painel.` };
  }
  return { ok: true };
}
