import type { CombustivelAbastecimento, CombustivelOpcao } from '../api/types';

/** Regras do formulário de abastecimento no aparelho (o servidor valida de novo). */

/** Lista usada quando o servidor não responde (sem sinal). A lista oficial vem do servidor. */
export const COMBUSTIVEIS_PADRAO: CombustivelOpcao[] = [
  { codigo: 'DIESEL_S10', nome: 'Diesel S10', familia: 'DIESEL' },
  { codigo: 'DIESEL_S500', nome: 'Diesel S500', familia: 'DIESEL' },
  { codigo: 'GASOLINA', nome: 'Gasolina comum', familia: 'GASOLINA' },
  { codigo: 'GASOLINA_ADITIVADA', nome: 'Gasolina aditivada', familia: 'GASOLINA' },
  { codigo: 'ETANOL', nome: 'Etanol hidratado', familia: 'ETANOL' },
  { codigo: 'GNV', nome: 'GNV', familia: 'GNV' },
  { codigo: 'BIODIESEL', nome: 'Biodiesel', familia: 'DIESEL' },
  { codigo: 'ARLA_32', nome: 'Arla 32', familia: 'ARLA' },
  { codigo: 'OUTRO', nome: 'Outro', familia: 'OUTRO' },
];

/** Data do abastecimento pode ser ajustada em até 7 dias (mesmo limite do servidor). */
export const MAX_AJUSTE_DIAS = 7;
const DIA = 86400_000;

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
  /** Como ficou o tanque (obrigatório): true = cheio, false = parcial */
  tanqueCheio?: boolean;
  /** Data ajustada pelo motorista: dias antes de hoje (0 = hoje) e hora "HH:MM". Sem ajuste = agora. */
  ajusteData?: { diasAtras: number; hora: string } | null;
}

/** Opções de dia para o ajuste: hoje, ontem e os dias anteriores até o limite. */
export function diasParaAjuste(agora: Date = new Date()) {
  return Array.from({ length: MAX_AJUSTE_DIAS + 1 }, (_, diasAtras) => {
    const d = new Date(agora.getTime() - diasAtras * DIA);
    const dataCurta = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    const rotulo = diasAtras === 0 ? 'Hoje' : diasAtras === 1 ? 'Ontem' : dataCurta;
    return { diasAtras, rotulo, dataCurta };
  });
}

/** Hora digitada ("14:30", "1430", "9:05") como [h, m]; null = inválida. */
export function lerHora(texto: string): [number, number] | null {
  const d = texto.replace(/\D/g, '');
  if (d.length < 3 || d.length > 4) return null;
  const h = Number(d.slice(0, d.length - 2));
  const m = Number(d.slice(-2));
  return h <= 23 && m <= 59 ? [h, m] : null;
}

/** Data e hora do abastecimento: agora, ou a ajustada pelo motorista (null = hora inválida). */
export function dataDoAbastecimento(f: Pick<FormAbastecimento, 'ajusteData'>, agora: Date = new Date()): Date | null {
  if (!f.ajusteData) return agora;
  const hm = lerHora(f.ajusteData.hora);
  if (!hm) return null;
  const d = new Date(agora.getTime() - f.ajusteData.diasAtras * DIA);
  d.setHours(hm[0], hm[1], 0, 0);
  return d;
}

/** Primeiro problema do formulário (null = pode enviar). */
export function problemaAbastecimento(f: FormAbastecimento, agora: Date = new Date()): string | null {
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
  if (f.tanqueCheio === undefined) return 'Informe como ficou o tanque após o abastecimento.';
  if (f.ajusteData) {
    const data = dataDoAbastecimento(f, agora);
    if (!data) return 'Informe a hora do abastecimento (ex.: 14:30).';
    if (data.getTime() > agora.getTime()) return 'A data e a hora do abastecimento não podem ser no futuro.';
    if (agora.getTime() - data.getTime() > MAX_AJUSTE_DIAS * DIA) return `A data pode ser ajustada em até ${MAX_AJUSTE_DIAS} dias.`;
  }
  if (f.postoCnpj.trim() && !cnpjValido(f.postoCnpj)) return 'CNPJ do posto inválido.';
  return null;
}
