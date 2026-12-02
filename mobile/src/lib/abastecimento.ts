import type { CombustivelAbastecimento } from '../api/types';

/** Regras do formulário de abastecimento no aparelho (o servidor valida de novo). */

export const COMBUSTIVEIS: Record<CombustivelAbastecimento, string> = {
  DIESEL_S10: 'Diesel S10', DIESEL_S500: 'Diesel S500', ARLA_32: 'Arla 32', GASOLINA: 'Gasolina', ETANOL: 'Etanol', GNV: 'GNV', OUTRO: 'Outro',
};

/** Número digitado com vírgula ou ponto ("1.234,56", "6,19", "200.5"). null = inválido. */
export function lerDecimal(texto: string): number | null {
  const t = texto.trim().replace(/\s/g, '');
  if (!t) return null;
  const normal = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  if (!/^\d+(\.\d+)?$/.test(normal)) return null;
  const n = Number(normal);
  return Number.isFinite(n) ? n : null;
}

export const totalCalculado = (litros: number, valorLitro: number) => Math.round(litros * valorLitro * 100) / 100;

/** Mesma tolerância do servidor (arredondamento da bomba): 2% ou R$ 1. */
export function totalConfere(litros: number, valorLitro: number, total: number) {
  const c = litros * valorLitro;
  return Math.abs(c - total) <= Math.max(1, c * 0.02);
}

export function cnpjValido(valor: string): boolean {
  const c = valor.replace(/\D/g, '');
  if (c.length !== 14 || /^(\d)\1{13}$/.test(c)) return false;
  const dv = (base: string) => {
    const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = base.split('').reduce((s, d, i) => s + Number(d) * pesos[i], 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(c.slice(0, 12)) === Number(c[12]) && dv(c.slice(0, 13)) === Number(c[13]);
}

export interface FormAbastecimento {
  km: string; combustivel?: CombustivelAbastecimento; litros: string; valorLitro: string; valorTotal: string;
  postoNome: string; postoCnpj: string; observacoes: string;
}

/** Primeiro problema do formulário (null = pode enviar). */
export function problemaAbastecimento(f: FormAbastecimento): string | null {
  const km = Number(f.km.replace(/\D/g, ''));
  if (!f.km || !Number.isFinite(km)) return 'Informe a quilometragem.';
  if (!f.combustivel) return 'Escolha o combustível.';
  const litros = lerDecimal(f.litros);
  const valorLitro = lerDecimal(f.valorLitro);
  const total = lerDecimal(f.valorTotal);
  if (!litros || litros <= 0) return 'Informe os litros abastecidos.';
  if (!valorLitro || valorLitro <= 0) return 'Informe o valor por litro.';
  if (!total || total <= 0) return 'Informe o valor total.';
  if (!totalConfere(litros, valorLitro, total)) return `O valor total não confere com litros × valor por litro (${totalCalculado(litros, valorLitro).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}).`;
  if (f.postoCnpj.trim() && !cnpjValido(f.postoCnpj)) return 'CNPJ do posto inválido.';
  return null;
}
