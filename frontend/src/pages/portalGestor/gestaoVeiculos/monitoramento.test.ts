import { describe, expect, it } from 'vitest';
import { duracaoTexto, viagens } from './monitoramento';
import type { ChecklistResumo } from './tipos';

let seq = 0;
const ck = (tipo: 'PRE_VIAGEM' | 'RETORNO', quando: string, km: number, status = 'APROVADO') => ({
  id: `c${++seq}`, tipo, tipoDescricao: tipo, status, statusDescricao: status, motivo: null, km,
  finalizadaEm: quando, recebidaEm: quando, totalNaoOk: 0, totalImpeditivos: 0, totalRespostas: 10, totalFotos: 0,
  motorista: { nome: 'João', cpf: '***' }, veiculo: { id: 'v', placa: 'ABC1D23', marca: 'Volvo', modelo: 'FH', prefixo: null, frota: null },
}) as ChecklistResumo;

describe('Gestão de Veículos — monitoramento (check-out/check-in)', () => {
  it('pareia saída e retorno, com KM inicial/final, distância e duração', () => {
    const r = viagens([
      ck('RETORNO', '2026-12-01T18:30:00Z', 1250),
      ck('PRE_VIAGEM', '2026-12-01T08:00:00Z', 1000),
    ]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kmInicial: 1000, kmFinal: 1250, distancia: 250, duracaoMin: 630, emAndamento: false });
    expect(duracaoTexto(r[0].duracaoMin)).toBe('10h30');
  });
  it('saída sem retorno é a viagem em andamento (mais recente primeiro)', () => {
    const r = viagens([
      ck('PRE_VIAGEM', '2026-12-01T08:00:00Z', 1000),
      ck('RETORNO', '2026-12-01T18:00:00Z', 1200),
      ck('PRE_VIAGEM', '2026-12-02T07:00:00Z', 1200),
    ]);
    expect(r[0]).toMatchObject({ kmInicial: 1200, retorno: null, emAndamento: true });
    expect(r[1].distancia).toBe(200);
  });
  it('nova saída sem retorno da anterior não vira viagem em andamento', () => {
    const r = viagens([
      ck('PRE_VIAGEM', '2026-12-01T08:00:00Z', 1000),
      ck('PRE_VIAGEM', '2026-12-02T08:00:00Z', 1100, 'REPROVADO'),
    ]);
    expect(r.map(v => v.emAndamento)).toEqual([false, false]);
    expect(r[1].retorno).toBeNull();
  });
  it('retorno sem saída registrada aparece só com o check-in', () => {
    const r = viagens([ck('RETORNO', '2026-12-01T18:00:00Z', 900)]);
    expect(r[0]).toMatchObject({ saida: null, kmFinal: 900, distancia: null });
  });
});
