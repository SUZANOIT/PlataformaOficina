import { describe, expect, it } from 'vitest';
import { addMonthsIso, condicaoPagamentoLabel, formatCondicaoOrcamento, formatCondicaoPagamento, formatDia, formatDocumento, previewCronograma, totalOrcamentos } from './parcelamento';

describe('Parcelamento — pré-visualização do cronograma', () => {
  it('divide com centavos na última parcela e soma exata', () => {
    const p = previewCronograma([{ id: 'a', numeroOrcamento: 1, valor: 100 }], 3, '2027-01-10');
    expect(p.map(x => x.valor)).toEqual([33.33, 33.33, 33.34]);
    expect(p.map(x => x.vencimento)).toEqual(['2027-01-10', '2027-02-10', '2027-03-10']);
  });

  it('trata o fim do mês (31/01 -> 28/02 -> 31/03) e ano bissexto', () => {
    expect(addMonthsIso('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonthsIso('2027-01-31', 2)).toBe('2027-03-31');
    expect(addMonthsIso('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonthsIso('2027-12-15', 1)).toBe('2028-01-15');
  });

  it('soma exata de vários orçamentos e a parte de cada orçamento por parcela', () => {
    const quotes = [{ id: 'a', numeroOrcamento: 2, valor: 0.1 }, { id: 'b', numeroOrcamento: 1, valor: 0.2 }, { id: 'c', numeroOrcamento: 3, valor: 1000 }];
    expect(totalOrcamentos(quotes)).toBe(1000.3);
    const p = previewCronograma(quotes, 2, '2027-05-05');
    expect(p.map(x => x.valor)).toEqual([500.15, 500.15]);
    // Todas as parcelas listam todos os orçamentos; somas exatas por parcela e por orçamento
    expect(p.map(x => x.orcamentos.map(o => o.numeroOrcamento))).toEqual([[1, 2, 3], [1, 2, 3]]);
    p.forEach(x => expect(Math.round(x.orcamentos.reduce((s, o) => s + o.valor * 100, 0))).toBe(Math.round(x.valor * 100)));
    expect(p.map(x => x.orcamentos[2].valor)).toEqual([500, 500]);
    expect(Math.round((p[0].orcamentos[0].valor + p[1].orcamentos[0].valor) * 100)).toBe(20);
  });

  it('entrada inválida não gera cronograma', () => {
    expect(previewCronograma([], 2, '2027-01-01')).toEqual([]);
    expect(previewCronograma([{ id: 'a', numeroOrcamento: 1, valor: 10 }], 0, '2027-01-01')).toEqual([]);
    expect(previewCronograma([{ id: 'a', numeroOrcamento: 1, valor: 10 }], 2, '2027-02-31')).toEqual([]);
  });

  it('formata datas e documentos', () => {
    expect(formatDia('2027-02-28T12:00:00.000Z')).toBe('28/02/2027');
    expect(formatDocumento('11222333000144')).toBe('11.222.333/0001-44');
    expect(formatDocumento('12345678901')).toBe('123.456.789-01');
  });
});

describe('Pagamento — condição à vista ou parcelado', () => {
  it('1 parcela é "À vista"', () => {
    expect(condicaoPagamentoLabel(1)).toBe('À vista');
    expect(formatCondicaoPagamento(1)).toBe('À vista');
  });

  it('2 ou mais parcelas é "Parcelado"', () => {
    expect(condicaoPagamentoLabel(2)).toBe('Parcelado');
    expect(formatCondicaoPagamento(2)).toBe('Parcelado em 2x');
    expect(formatCondicaoPagamento(12)).toBe('Parcelado em 12x');
  });
});

describe('Orçamento — forma de pagamento', () => {
  it('"Parcelado" em 1x vira "À vista"', () => {
    expect(formatCondicaoOrcamento('Parcelado', 1)).toBe('À vista');
    expect(formatCondicaoOrcamento('Parcelado', null)).toBe('À vista');
  });

  it('"Parcelado" em 2x ou mais mostra o número de vezes', () => {
    expect(formatCondicaoOrcamento('Parcelado', 2)).toBe('Parcelado em 2x');
    expect(formatCondicaoOrcamento('Parcelado', 4)).toBe('Parcelado em 4x');
  });

  it('outras condições aparecem como gravadas', () => {
    expect(formatCondicaoOrcamento('30 dias', 3)).toBe('30 dias');
    expect(formatCondicaoOrcamento(null, null)).toBe('');
  });
});
