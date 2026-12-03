import { classificar, enfileirar, espera, processar, reabrir, remover, type Armazenamento, type ItemFila, type NovoItem } from '../lib/fila';
import { cnpjValido, dataDoAbastecimento, diasParaAjuste, lerDecimal, lerHora, problemaAbastecimento, totalConfere } from '../lib/abastecimento';
import type { EnvioAbastecimento } from '../api/types';

function memoria(): Armazenamento & { itens: () => ItemFila[] } {
  let itens: ItemFila[] = [];
  return { ler: async () => itens.map(i => ({ ...i })), gravar: async v => { itens = v; }, itens: () => itens };
}

const abast = (id: string, dono = 'ana'): NovoItem => ({
  tipo: 'ABASTECIMENTO', id, dono, descricao: 'Abastecimento',
  payload: { id, vehicleId: 'v1', km: 1, combustivel: 'DIESEL_S10', litros: 10, valorLitro: 6, valorTotal: 60, abastecidoEm: '', criadoEm: '' } as EnvioAbastecimento,
});
const foto = (id: string, de: string, dono = 'ana'): NovoItem => ({
  tipo: 'ARQUIVO', id, dono, dependeDe: de, descricao: 'Comprovante',
  payload: { id, registroTipo: 'ABASTECIMENTO', registroId: de, tipo: 'COMPROVANTE', uri: 'file:///x.jpg', mimeType: 'image/jpeg' },
});
const erro = (status: number, code?: string) => Object.assign(new Error(`erro ${status}`), { status, code });

describe('fila de envio', () => {
  it('envia em ordem e a foto só depois do registro', async () => {
    const s = memoria();
    await enfileirar(s, [abast('a1'), foto('f1', 'a1')]);
    const ordem: string[] = [];
    const r = await processar(s, 'ana', async i => { ordem.push(i.id); });
    expect(ordem).toEqual(['a1', 'f1']);
    expect(r.enviados).toHaveLength(2);
    expect(s.itens()).toHaveLength(0);
  });

  it('sem conexão: mantém tudo na fila e para de tentar', async () => {
    const s = memoria();
    await enfileirar(s, [abast('a1'), abast('a2')]);
    const enviar = jest.fn(async () => { throw erro(0); });
    const r = await processar(s, 'ana', enviar);
    expect(r.semConexao).toBe(true);
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(s.itens().map(i => i.id)).toEqual(['a1', 'a2']);
    // conexão voltou: envia tudo
    const ok = await processar(s, 'ana', async () => undefined);
    expect(ok.enviados.map(i => i.id)).toEqual(['a1', 'a2']);
  });

  it('mesmo registro enfileirado duas vezes fica uma vez (idempotência no aparelho)', async () => {
    const s = memoria();
    await enfileirar(s, [abast('a1')]);
    await enfileirar(s, [abast('a1')]);
    expect(s.itens()).toHaveLength(1);
  });

  it('erro do servidor (5xx) tenta de novo mais tarde; recusa (4xx) marca e bloqueia as fotos', async () => {
    const s = memoria();
    await enfileirar(s, [abast('a1'), abast('a2'), foto('f2', 'a2')]);
    let agora = 1000;
    const r = await processar(s, 'ana', async i => {
      if (i.id === 'a1') throw erro(503);
      if (i.id === 'a2') throw erro(404, 'VEHICLE_NOT_LINKED');
    }, () => agora);
    expect(r.recusados.map(i => i.id)).toEqual(['a2', 'f2']);
    const a1 = s.itens().find(i => i.id === 'a1')!;
    expect(a1.estado).toBe('PENDENTE');
    expect(a1.proximaEm).toBe(1000 + espera(1));
    expect(s.itens().find(i => i.id === 'f2')!.estado).toBe('FALHOU');
    // antes do prazo não tenta
    const enviar = jest.fn(async () => undefined);
    await processar(s, 'ana', enviar, () => agora);
    expect(enviar).not.toHaveBeenCalled();
    agora += espera(1);
    await processar(s, 'ana', enviar, () => agora);
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  it('sessão encerrada: não descarta nada', async () => {
    const s = memoria();
    await enfileirar(s, [abast('a1')]);
    const r = await processar(s, 'ana', async () => { throw erro(401, 'TOKEN_REVOKED'); });
    expect(r.sessaoEncerrada).toBe(true);
    expect(s.itens()[0].estado).toBe('PENDENTE');
  });

  it('só a sessão do dono envia os registros dele', async () => {
    const s = memoria();
    await enfileirar(s, [abast('a1', 'ana'), abast('b1', 'beto')]);
    const enviados: string[] = [];
    await processar(s, 'beto', async i => { enviados.push(i.id); });
    expect(enviados).toEqual(['b1']);
    expect(s.itens().map(i => i.id)).toEqual(['a1']);
  });

  it('item recusado é substituído ao reenviar e pode ser reaberto ou descartado', async () => {
    const s = memoria();
    await enfileirar(s, [abast('a1'), foto('f1', 'a1')]);
    await processar(s, 'ana', async () => { throw erro(422); });
    expect(s.itens().every(i => i.estado === 'FALHOU')).toBe(true);
    await reabrir(s, 'ana');
    expect(s.itens().every(i => i.estado === 'PENDENTE')).toBe(true);
    await processar(s, 'ana', async () => { throw erro(422); });
    await enfileirar(s, [abast('a1')]);
    expect(s.itens().find(i => i.id === 'a1')!.estado).toBe('PENDENTE');
    const fora = await remover(s, 'a1');
    expect(fora.map(i => i.id).sort()).toEqual(['a1', 'f1']);
    expect(s.itens()).toHaveLength(0);
  });

  it('classifica os erros', () => {
    expect(classificar(erro(0))).toBe('SEM_CONEXAO');
    expect(classificar(erro(500))).toBe('TENTAR_DEPOIS');
    expect(classificar(erro(429))).toBe('TENTAR_DEPOIS');
    expect(classificar(erro(401, 'TOKEN_EXPIRED'))).toBe('SESSAO');
    expect(classificar(erro(409, 'ID_EM_USO'))).toBe('RECUSADO');
  });
});

describe('abastecimento (regras do formulário)', () => {
  it('lê números com vírgula ou ponto', () => {
    expect(lerDecimal('6,19')).toBe(6.19);
    expect(lerDecimal('1.234,5')).toBe(1234.5);
    expect(lerDecimal('200.5')).toBe(200.5);
    expect(lerDecimal('abc')).toBeNull();
  });

  it('confere o total e o CNPJ', () => {
    expect(totalConfere(200, 6.19, 1238)).toBe(true);
    expect(totalConfere(200, 6.19, 500)).toBe(false);
    expect(cnpjValido('11.222.333/0001-81')).toBe(true);
    expect(cnpjValido('11222333000100')).toBe(false);
  });

  it('aponta o que falta antes de enviar', () => {
    const base = { km: '100500', combustivel: 'DIESEL_S10', litros: '200', valorLitro: '6,19', valorTotal: '1238,00', postoNome: '', postoCnpj: '', observacoes: '', tanqueCheio: true };
    expect(problemaAbastecimento(base)).toBeNull();
    expect(problemaAbastecimento({ ...base, tanqueCheio: undefined })).toMatch(/tanque/);
    expect(problemaAbastecimento({ ...base, tanqueCheio: false })).toBeNull();
    expect(problemaAbastecimento({ ...base, combustivel: undefined })).toMatch(/combustível/);
    expect(problemaAbastecimento({ ...base, valorTotal: '10' })).toMatch(/não confere/);
    expect(problemaAbastecimento({ ...base, postoCnpj: '123' })).toMatch(/CNPJ/);
  });
});

describe('abastecimento (data ajustada)', () => {
  const agora = new Date(2026, 11, 10, 15, 0);
  const base = { km: '100500', combustivel: 'DIESEL_S10', litros: '200', valorLitro: '6,19', valorTotal: '1238,00', postoNome: '', postoCnpj: '', observacoes: '', tanqueCheio: true };

  it('sem ajuste usa agora', () => {
    expect(dataDoAbastecimento({ ajusteData: null }, agora)).toEqual(agora);
  });
  it('lê a hora digitada', () => {
    expect(lerHora('14:30')).toEqual([14, 30]);
    expect(lerHora('0905')).toEqual([9, 5]);
    expect(lerHora('25:00')).toBeNull();
    expect(lerHora('7')).toBeNull();
  });
  it('monta a data pelo dia e hora escolhidos', () => {
    const d = dataDoAbastecimento({ ajusteData: { diasAtras: 2, hora: '08:15' } }, agora)!;
    expect([d.getDate(), d.getHours(), d.getMinutes()]).toEqual([8, 8, 15]);
  });
  it('oferece hoje, ontem e até 7 dias antes', () => {
    const dias = diasParaAjuste(agora);
    expect(dias).toHaveLength(8);
    expect(dias[0].rotulo).toBe('Hoje');
    expect(dias[1].rotulo).toBe('Ontem');
    expect(dias[7].dataCurta).toBe('03/12');
  });
  it('não aceita futuro, mais de 7 dias nem hora inválida', () => {
    expect(problemaAbastecimento({ ...base, ajusteData: { diasAtras: 0, hora: '18:00' } }, agora)).toMatch(/futuro/);
    expect(problemaAbastecimento({ ...base, ajusteData: { diasAtras: 7, hora: '14:00' } }, agora)).toMatch(/7 dias/);
    expect(problemaAbastecimento({ ...base, ajusteData: { diasAtras: 7, hora: '16:00' } }, agora)).toBeNull();
    expect(problemaAbastecimento({ ...base, ajusteData: { diasAtras: 1, hora: 'xx' } }, agora)).toMatch(/hora/);
  });
});
