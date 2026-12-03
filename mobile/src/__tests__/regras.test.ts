import { orientacaoDaEtapa, tomDaEtapa } from '../lib/manutencao';
import { cpfValido, formatarCpf, somenteDigitos } from '../lib/cpf';
import { formatarKm, lerKm, validarKm, KM_SALTO_ALERTA } from '../lib/km';
import { erroNovaSenha } from '../lib/senha';

describe('CPF', () => {
  it('valida dígitos verificadores', () => {
    expect(cpfValido('529.982.247-25')).toBe(true);
    expect(cpfValido('52998224725')).toBe(true);
    expect(cpfValido('52998224724')).toBe(false);
    expect(cpfValido('111.111.111-11')).toBe(false);
    expect(cpfValido('123')).toBe(false);
  });
  it('aplica a máscara enquanto digita', () => {
    expect(formatarCpf('529')).toBe('529');
    expect(formatarCpf('5299822')).toBe('529.982.2');
    expect(formatarCpf('52998224725999')).toBe('529.982.247-25');
    expect(somenteDigitos('529.982.247-25')).toBe('52998224725');
  });
});

describe('Quilometragem', () => {
  it('lê só números', () => {
    expect(lerKm('120.500')).toBe(120500);
    expect(lerKm('')).toBeNull();
  });
  it('não aceita KM menor que o último registrado', () => {
    const r = validarKm(99_000, 100_000);
    expect(r.ok).toBe(false);
  });
  it('exige o KM', () => {
    expect(validarKm(null, 0).ok).toBe(false);
  });
  it('aceita igual ou maior; pede confirmação em salto grande', () => {
    expect(validarKm(100_000, 100_000)).toEqual({ ok: true });
    expect(validarKm(100_500, 100_000)).toEqual({ ok: true });
    const salto = validarKm(100_000 + KM_SALTO_ALERTA + 1, 100_000);
    expect(salto.ok).toBe(true);
    expect(salto.ok && salto.aviso).toBeTruthy();
  });
  it('caminhão sem KM registrado não gera alerta', () => {
    expect(validarKm(350_000, 0)).toEqual({ ok: true });
  });
  it('formata em pt-BR', () => {
    expect(formatarKm(120500)).toMatch(/120.500 km/);
    expect(formatarKm(null)).toBe('—');
  });
});

describe('Senha pessoal', () => {
  it('aplica as mesmas regras do backend', () => {
    expect(erroNovaSenha('curta1', 'curta1')).toMatch(/8 caracteres/);
    expect(erroNovaSenha('somenteletras', 'somenteletras')).toMatch(/letras e números/);
    expect(erroNovaSenha('a52998224725', 'a52998224725', '529.982.247-25')).toMatch(/CPF/);
    expect(erroNovaSenha('Caminhao2026', 'Caminhao2025')).toMatch(/não conferem/);
    expect(erroNovaSenha('Caminhao2026', 'Caminhao2026', '52998224725')).toBeNull();
  });
});

describe('Manutenção', () => {
  it('pronto é verde e parado na oficina é amarelo', () => {
    expect(tomDaEtapa('PRONTO')).toBe('sucesso');
    expect(tomDaEtapa('AGUARDANDO_PECA')).toBe('alerta');
    expect(tomDaEtapa('DIAGNOSTICO')).toBe('alerta');
    expect(tomDaEtapa('RECUSADA')).toBe('erro');
    expect(tomDaEtapa('SEM_MANUTENCAO')).toBe('neutro');
    expect(tomDaEtapa('OS_ABERTA')).toBe('info');
  });
  it('tem orientação para todas as etapas', () => {
    for (const e of ['SOLICITADA', 'ORCAMENTO', 'OS_ABERTA', 'DIAGNOSTICO', 'AGUARDANDO_PECA', 'MANUTENCAO', 'PRONTO', 'RECUSADA', 'SEM_MANUTENCAO'] as const) {
      expect(orientacaoDaEtapa(e).length).toBeGreaterThan(10);
    }
  });
});
