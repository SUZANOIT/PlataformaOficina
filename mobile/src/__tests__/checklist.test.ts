import type { ModeloChecklist } from '../api/types';
import { chegadaPendente, montarEnvio, novoRascunho, pendencias, progresso, reconciliar, resumo, type Rascunho } from '../lib/checklist';

const item = (id: string, extra: Partial<ModeloChecklist['categorias'][0]['itens'][0]> = {}) => ({
  id, descricao: id, gravidade: 'MEDIA' as const, impeditivo: false, fotoObrigatoria: true, permiteNa: false, ...extra,
});

const modelo: ModeloChecklist = {
  modeloId: 'm1', versao: 1, tipo: 'PRE_VIAGEM', totalItens: 3,
  categorias: [
    { codigo: 'A', nome: 'Inspeção externa', itens: [item('Pneus', { gravidade: 'CRITICA', impeditivo: true }), item('Estepe')] },
    { codigo: 'C', nome: 'Segurança', itens: [item('Extintor', { permiteNa: true })] },
  ],
};

const agora = new Date('2026-12-01T10:00:00Z');
const responder = (r: Rascunho, itemId: string, resposta: 'OK' | 'NAO_OK' | 'NA', observacao?: string): Rascunho =>
  ({ ...r, respostas: { ...r.respostas, [itemId]: { resposta, observacao, respondidoEm: agora.toISOString() } } });

describe('checklist no aparelho', () => {
  it('rascunho novo começa sem respostas e com o id do aparelho', () => {
    const r = novoRascunho('uuid-1', 'v1', 1000, modelo, agora);
    expect(r).toMatchObject({ id: 'uuid-1', vehicleId: 'v1', km: 1000, modeloVersao: 1, respostas: {} });
    expect(progresso(modelo, r)).toEqual({ total: 3, feitos: 0, completo: false });
  });

  it('NÃO OK sem descrição continua pendente', () => {
    let r = novoRascunho('u', 'v1', 1000, modelo, agora);
    r = responder(r, 'Pneus', 'NAO_OK', 'ab');
    expect(pendencias(modelo, r).map(i => i.id)).toEqual(['Pneus', 'Estepe', 'Extintor']);
    r = responder(r, 'Pneus', 'NAO_OK', 'Careca');
    expect(pendencias(modelo, r).map(i => i.id)).toEqual(['Estepe', 'Extintor']);
  });

  it('prévia: impeditivo NÃO OK → REPROVADO; não impeditivo → ressalvas; tudo OK → APROVADO', () => {
    let r = novoRascunho('u', 'v1', 1000, modelo, agora);
    r = responder(responder(responder(r, 'Pneus', 'OK'), 'Estepe', 'OK'), 'Extintor', 'NA');
    expect(resumo(modelo, r).previsao).toBe('APROVADO');
    expect(resumo(modelo, r).na).toBe(1);
    r = responder(r, 'Estepe', 'NAO_OK', 'Murcho');
    expect(resumo(modelo, r).previsao).toBe('APROVADO_COM_RESSALVAS');
    r = responder(r, 'Pneus', 'NAO_OK', 'Careca');
    const s = resumo(modelo, r);
    expect(s.previsao).toBe('REPROVADO');
    expect(s.impeditivos.map(i => i.id)).toEqual(['Pneus']);
  });

  it('envio: todas as respostas, descrição só em NÃO OK/N/A, declaração aceita', () => {
    let r = novoRascunho('u', 'v1', 1000, modelo, agora);
    r = responder(responder(responder(r, 'Pneus', 'OK', 'sobrou'), 'Estepe', 'NAO_OK', '  Murcho '), 'Extintor', 'NA');
    const e = montarEnvio(modelo, { ...r, observacoes: '  ' }, agora);
    expect(e).toMatchObject({ id: 'u', tipo: 'PRE_VIAGEM', km: 1000, modeloVersao: 1, declaracaoAceita: true, observacoes: null, finalizadaEm: agora.toISOString() });
    expect(e.respostas).toEqual([
      { itemId: 'Pneus', resposta: 'OK', observacao: null, respondidoEm: agora.toISOString() },
      { itemId: 'Estepe', resposta: 'NAO_OK', observacao: 'Murcho', respondidoEm: agora.toISOString() },
      { itemId: 'Extintor', resposta: 'NA', observacao: null, respondidoEm: agora.toISOString() },
    ]);
  });

  it('modelo alterado: mantém respostas dos itens que continuam e descarta N/A não permitido', () => {
    let r = novoRascunho('u', 'v1', 1000, modelo, agora);
    r = responder(responder(responder(r, 'Pneus', 'OK'), 'Estepe', 'NAO_OK', 'Murcho'), 'Extintor', 'NA');
    const novo: ModeloChecklist = {
      ...modelo, versao: 2, totalItens: 2,
      categorias: [{ codigo: 'A', nome: 'A', itens: [item('Pneus'), item('Extintor', { permiteNa: false })] }],
    };
    const x = reconciliar(r, novo);
    expect(x.modeloVersao).toBe(2);
    expect(Object.keys(x.respostas)).toEqual(['Pneus']);
    expect(x.id).toBe('u');
  });

  it('retorno: exige KM de chegada (não menor que a saída), combustível e condição geral', () => {
    const m = { ...modelo, tipo: 'RETORNO' as const };
    let r = novoRascunho('u', 'v1', 0, m, agora);
    expect(r.tipo).toBe('RETORNO');
    expect(chegadaPendente(r, 1000)).toMatch(/quilometragem de chegada/i);
    r = { ...r, km: 900 };
    expect(chegadaPendente(r, 1000)).toMatch(/menor que a de saída/);
    r = { ...r, km: 1650 };
    expect(chegadaPendente(r, 1000)).toMatch(/combustível/);
    r = { ...r, combustivel: 'METADE' };
    expect(chegadaPendente(r, 1000)).toMatch(/condição geral/);
    r = { ...r, condicaoGeral: 'BOA' };
    expect(chegadaPendente(r, 1000)).toBeNull();
    expect(chegadaPendente(novoRascunho('p', 'v1', 0, modelo, agora), 1000)).toBeNull();
  });

  it('envio do retorno leva tipo, KM de chegada, combustível e condição; pré-viagem não', () => {
    const m = { ...modelo, tipo: 'RETORNO' as const };
    let r: Rascunho = { ...novoRascunho('u', 'v1', 1650, m, agora), combustivel: 'METADE', condicaoGeral: 'REGULAR' };
    r = responder(responder(responder(r, 'Pneus', 'OK'), 'Estepe', 'OK'), 'Extintor', 'NA');
    expect(montarEnvio(m, r, agora)).toMatchObject({ tipo: 'RETORNO', km: 1650, combustivel: 'METADE', condicaoGeral: 'REGULAR' });
    const pre = responder(responder(responder(novoRascunho('p', 'v1', 1000, modelo, agora), 'Pneus', 'OK'), 'Estepe', 'OK'), 'Extintor', 'NA');
    const e = montarEnvio(modelo, pre, agora);
    expect(e.tipo).toBe('PRE_VIAGEM');
    expect('combustivel' in e).toBe(false);
  });
});
