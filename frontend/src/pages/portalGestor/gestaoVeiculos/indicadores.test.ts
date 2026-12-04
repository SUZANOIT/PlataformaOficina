import { describe, expect, it } from 'vitest';
import { SEM_CONTRATO, contratos, filtrarVeiculos, indicadores } from './indicadores';

const v = (placa: string, status: string, extra: Record<string, unknown> = {}) => ({
  placa, status, prefixo: null, frota: null, subfrota: null, marca: 'Volvo', modelo: 'FH', motoristas: [] as { id: string; nome: string }[], viagemAberta: null, ...extra,
});

const frota = [
  v('ABC1D23', 'Disponível', { prefixo: 'P-01', subfrota: 'Contrato Sul', motoristas: [{ id: 'm1', nome: 'João Silva' }] }),
  v('DEF4G56', 'Em Uso', { subfrota: 'Contrato Norte', motoristas: [{ id: 'm2', nome: 'Ana Souza' }] }),
  v('GHI7J89', 'Disponível', { viagemAberta: { inspecaoSaidaId: 'x' }, motoristas: [{ id: 'm1', nome: 'João Silva' }] }),
  v('JKL0M12', 'Em Manutenção', { subfrota: 'Contrato Sul' }),
  v('NOP3Q45', 'Aguardando Peça'),
  v('RST6U78', 'Baixado'),
  v('UVW9X01', 'INATIVO'), // código antigo = Indisponível
];

describe('Gestão de Veículos — indicadores', () => {
  it('conta pelo Status do Veículo (fonte única) e pelos vínculos', () => {
    expect(indicadores(frota)).toEqual({ total: 7, ativos: 5, inativos: 2, emOperacao: 2, emManutencao: 2, semMotorista: 4 });
  });
  it('ativos + inativos = total (nenhum veículo some ou duplica)', () => {
    const r = indicadores(frota);
    expect(r.ativos + r.inativos).toBe(r.total);
  });
  it('veículo na oficina não conta como em operação, mesmo com viagem aberta', () => {
    expect(indicadores([v('A', 'Em Diagnóstico', { viagemAberta: {} })]).emOperacao).toBe(0);
  });
});

describe('Gestão de Veículos — filtros', () => {
  const placas = (l: { placa: string }[]) => l.map(x => x.placa);
  it('busca por placa com ou sem hífen, prefixo e motorista (sem acento)', () => {
    expect(placas(filtrarVeiculos(frota, { busca: 'abc-1d' }))).toEqual(['ABC1D23']);
    expect(placas(filtrarVeiculos(frota, { busca: 'p-01' }))).toEqual(['ABC1D23']);
    expect(placas(filtrarVeiculos(frota, { busca: 'joao' }))).toEqual(['ABC1D23', 'GHI7J89']);
  });
  it('filtra por grupo e por status', () => {
    expect(placas(filtrarVeiculos(frota, { status: 'OPERACAO' }))).toEqual(['DEF4G56', 'GHI7J89']);
    expect(placas(filtrarVeiculos(frota, { status: 'INATIVOS' }))).toEqual(['RST6U78', 'UVW9X01']);
    expect(placas(filtrarVeiculos(frota, { status: 'Indisponível' }))).toEqual(['UVW9X01']);
    expect(placas(filtrarVeiculos(frota, { status: 'SEM_MOTORISTA' }))).toHaveLength(4);
  });
  it('filtra por contrato (subfrota) e motorista', () => {
    expect(contratos(frota)).toEqual(['Contrato Norte', 'Contrato Sul']);
    expect(placas(filtrarVeiculos(frota, { contrato: 'Contrato Sul' }))).toEqual(['ABC1D23', 'JKL0M12']);
    expect(filtrarVeiculos(frota, { contrato: SEM_CONTRATO })).toHaveLength(4);
    expect(placas(filtrarVeiculos(frota, { motoristaId: 'm2' }))).toEqual(['DEF4G56']);
  });
  it('sem filtro devolve todos', () => {
    expect(filtrarVeiculos(frota, {})).toHaveLength(frota.length);
  });
});
