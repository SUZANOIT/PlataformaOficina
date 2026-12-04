import assert from 'node:assert';
import {
  PREVISAO_ENTREGA_INVALIDA, PREVISAO_ENTREGA_OBRIGATORIA, PREVISAO_ENTREGA_PASSADA,
  isApprovalTransition, parseIsoDate, resolvePrevisaoEntrega, todayIso,
} from './previsaoEntrega';

/** Previsão de Entrega obrigatória na aprovação da OS pela oficina. */
let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log(`✔ ${name}`); };
// "Agora": 10/12/2026 01:00 em São Paulo (04:00 UTC)
const now = new Date('2026-12-10T04:00:00Z');
const err = (r: ReturnType<typeof resolvePrevisaoEntrega>) => (r.ok ? null : r.error);

t('Hoje no fuso de São Paulo', () => {
  assert.strictEqual(todayIso(now), '2026-12-10');
  assert.strictEqual(todayIso(new Date('2026-12-10T02:00:00Z')), '2026-12-09');
});

t('Datas válidas e inválidas', () => {
  assert.strictEqual(parseIsoDate('2026-12-15'), '2026-12-15');
  assert.strictEqual(parseIsoDate('2026-12-15T00:00:00.000Z'), '2026-12-15');
  assert.strictEqual(parseIsoDate('2026-02-30'), null);
  assert.strictEqual(parseIsoDate('15/12/2026'), null);
  assert.strictEqual(parseIsoDate('abc'), null);
});

t('Transição de aprovação', () => {
  assert.strictEqual(isApprovalTransition('Aguardando Aprovação', 'Aprovado'), true);
  assert.strictEqual(isApprovalTransition('Orçamento', 'Aguardando Pagamento'), true);
  assert.strictEqual(isApprovalTransition(null, 'Aprovado'), true);
  assert.strictEqual(isApprovalTransition(null, 'Aguardando Aprovação'), false);
  assert.strictEqual(isApprovalTransition('Aguardando Aprovação', 'Aguardando Aprovação'), false);
  assert.strictEqual(isApprovalTransition('Aguardando Aprovação', 'Cancelado'), false);
  assert.strictEqual(isApprovalTransition('Aprovado', 'Pago'), false);
});

t('Aprovar sem previsão é bloqueado (inclusive chamada direta à API)', () => {
  for (const input of [undefined, null, '', '   ']) {
    assert.strictEqual(err(resolvePrevisaoEntrega(input, { previousStatus: 'Aguardando Aprovação', nextStatus: 'Aprovado', now })), PREVISAO_ENTREGA_OBRIGATORIA);
  }
  assert.strictEqual(err(resolvePrevisaoEntrega(undefined, { previousStatus: null, nextStatus: 'Aprovado', now })), PREVISAO_ENTREGA_OBRIGATORIA);
});

t('Aprovar com previsão válida grava a data', () => {
  const r = resolvePrevisaoEntrega('2026-12-15', { previousStatus: 'Aguardando Aprovação', nextStatus: 'Aprovado', now });
  assert.ok(r.ok);
  assert.deepStrictEqual([r.aprovacao, r.iso, r.changed, r.value?.toISOString()], [true, '2026-12-15', true, '2026-12-15T00:00:00.000Z']);
  assert.ok(resolvePrevisaoEntrega('2026-12-10', { previousStatus: 'Aguardando Aprovação', nextStatus: 'Aprovado', now }).ok, 'hoje é aceito');
});

t('Data inválida ou passada é recusada', () => {
  assert.strictEqual(err(resolvePrevisaoEntrega('2026-13-01', { previousStatus: 'Aguardando Aprovação', nextStatus: 'Aprovado', now })), PREVISAO_ENTREGA_INVALIDA);
  assert.strictEqual(err(resolvePrevisaoEntrega('2026-12-09', { previousStatus: 'Aguardando Aprovação', nextStatus: 'Aprovado', now })), PREVISAO_ENTREGA_PASSADA);
});

t('Sem aprovação: campo opcional e vazio não apaga o valor gravado', () => {
  const pend = resolvePrevisaoEntrega(undefined, { previousStatus: 'Aguardando Aprovação', nextStatus: 'Aguardando Aprovação', now });
  assert.ok(pend.ok && pend.value === undefined && !pend.aprovacao);
  const existing = new Date('2026-12-01T00:00:00.000Z');
  const keep = resolvePrevisaoEntrega('', { previousStatus: 'Aprovado', nextStatus: 'Pago', existing, now });
  assert.ok(keep.ok && keep.value === undefined && keep.iso === '2026-12-01' && !keep.changed);
  // Mesma data já gravada (mesmo passada) não bloqueia a edição da OS
  assert.ok(resolvePrevisaoEntrega('2026-12-01', { previousStatus: 'Aprovado', nextStatus: 'Pago', existing, now }).ok);
  // Alterar para uma data passada não é permitido
  assert.strictEqual(err(resolvePrevisaoEntrega('2026-12-05', { previousStatus: 'Aprovado', nextStatus: 'Aprovado', existing, now })), PREVISAO_ENTREGA_PASSADA);
});

t('Curió (Cobertura) segue fora da regra', () => {
  assert.ok(resolvePrevisaoEntrega(undefined, { previousStatus: null, nextStatus: 'Cobertura', isCurio: true, now }).ok);
});

console.log(`\n${n} cenários OK`);
