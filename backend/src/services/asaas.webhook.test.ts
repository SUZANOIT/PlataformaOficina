import assert from 'node:assert';
import { asaasDate, interpretAsaasEvent, isValidWebhookToken, subscriptionValue } from './asaas.webhook';

// Rodar: npx ts-node --transpile-only src/services/asaas.webhook.test.ts
let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✔ ${name}`);
}

test('token correto é aceito', () => {
  assert.strictEqual(isValidWebhookToken('segredo-123', 'segredo-123'), true);
});

test('token errado, vazio, ausente ou sem configuração é recusado', () => {
  assert.strictEqual(isValidWebhookToken('segredo-124', 'segredo-123'), false);
  assert.strictEqual(isValidWebhookToken('segredo', 'segredo-123'), false);
  assert.strictEqual(isValidWebhookToken('', 'segredo-123'), false);
  assert.strictEqual(isValidWebhookToken(undefined, 'segredo-123'), false);
  assert.strictEqual(isValidWebhookToken('segredo-123', undefined), false);
  assert.strictEqual(isValidWebhookToken('qualquer', ''), false);
});

test('Pix ou boleto recebido ativa a assinatura', () => {
  const action = interpretAsaasEvent({
    event: 'PAYMENT_RECEIVED',
    payment: { id: 'pay_1', subscription: 'sub_1', dueDate: '2027-01-04' },
  });
  assert.deepStrictEqual(action, { kind: 'ACTIVATE', subscriptionId: 'sub_1', paymentId: 'pay_1', nextDueDate: '2027-01-04' });
});

test('cartão confirmado ativa a assinatura', () => {
  const action = interpretAsaasEvent({ event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_2', subscription: 'sub_1' } });
  assert.strictEqual(action.kind, 'ACTIVATE');
});

test('cobrança vencida marca atraso', () => {
  const action = interpretAsaasEvent({ event: 'PAYMENT_OVERDUE', payment: { id: 'pay_3', subscription: 'sub_1' } });
  assert.deepStrictEqual(action, { kind: 'OVERDUE', subscriptionId: 'sub_1', paymentId: 'pay_3' });
});

test('assinatura removida ou inativada cancela', () => {
  assert.deepStrictEqual(interpretAsaasEvent({ event: 'SUBSCRIPTION_DELETED', subscription: { id: 'sub_1' } }), {
    kind: 'CANCEL',
    subscriptionId: 'sub_1',
  });
  assert.strictEqual(interpretAsaasEvent({ event: 'SUBSCRIPTION_INACTIVATED', subscription: { id: 'sub_9' } }).kind, 'CANCEL');
});

test('cobrança avulsa, evento desconhecido ou corpo vazio são ignorados', () => {
  assert.strictEqual(interpretAsaasEvent({ event: 'PAYMENT_RECEIVED', payment: { id: 'pay_4' } }).kind, 'IGNORE');
  assert.strictEqual(interpretAsaasEvent({ event: 'PAYMENT_CREATED', payment: { id: 'p', subscription: 's' } }).kind, 'IGNORE');
  assert.strictEqual(interpretAsaasEvent({}).kind, 'IGNORE');
  assert.strictEqual(interpretAsaasEvent(null).kind, 'IGNORE');
  assert.strictEqual(interpretAsaasEvent({ event: 'SUBSCRIPTION_DELETED' }).kind, 'IGNORE');
});

test('valor cobrado segue o ciclo e arredonda em centavos', () => {
  const plan = { valorMensal: 397, valorAnual: 3970.004 };
  assert.strictEqual(subscriptionValue(plan, 'MONTHLY'), 397);
  assert.strictEqual(subscriptionValue(plan, 'YEARLY'), 3970);
});

test('plano sem valor não gera cobrança', () => {
  assert.throws(() => subscriptionValue({ valorMensal: 0, valorAnual: 0 }, 'MONTHLY'));
  assert.throws(() => subscriptionValue({ valorMensal: NaN, valorAnual: 10 }, 'MONTHLY'));
});

test('data do Asaas usa o dia de São Paulo', () => {
  // 02:00 UTC de 5/12 ainda é 4/12 em São Paulo (UTC-3)
  assert.strictEqual(asaasDate(new Date('2026-12-05T02:00:00Z')), '2026-12-04');
  assert.strictEqual(asaasDate(new Date('2026-12-05T04:00:00Z')), '2026-12-05');
});

console.log(`${passed} testes do gateway Asaas passaram`);
