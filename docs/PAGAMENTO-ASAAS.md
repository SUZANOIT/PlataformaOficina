# Pagamento da assinatura pelo Asaas

Fase 1 do plano de precificação: o pagamento simulado (`handleMockPaymentSuccess`, rota pública
`/webhooks/payment`) foi substituído pelo gateway Asaas.

## Fluxo

1. **Cadastro** (`/onboarding`): CNPJ, plano e senha do administrador.
2. **Checkout** (`POST /api/onboarding/checkout`): cria ou reaproveita o cliente no Asaas pelo CNPJ,
   cria a assinatura (`billingType: UNDEFINED`, ciclo mensal ou anual) e devolve o link da primeira fatura.
   O cliente escolhe Pix, boleto ou cartão na página do Asaas; dados de cartão não passam pelo sistema.
3. **Webhook** (`POST /api/webhooks/asaas`): o Asaas avisa o pagamento e a oficina é criada.
4. **Tela de espera**: consulta `GET /api/onboarding/status/:preTenantId` a cada 5 s até a oficina existir.

| Evento do Asaas | Efeito |
|---|---|
| `PAYMENT_RECEIVED` (Pix, boleto) ou `PAYMENT_CONFIRMED` (cartão), 1ª cobrança | Cria Company, usuário admin e colaborador; assinatura `Ativa` |
| Os mesmos eventos nas renovações | Mantém `Ativa` e atualiza `dataVencimento` |
| `PAYMENT_OVERDUE` | `statusAssinatura = Atrasada` |
| `SUBSCRIPTION_DELETED` / `SUBSCRIPTION_INACTIVATED` | `statusAssinatura = Cancelada` |
| Qualquer outro | Ignorado (responde 200) |

Erro de banco responde 500 para o Asaas reenviar o evento. O provisionamento é idempotente.

## Variáveis de ambiente (Railway)

| Variável | Valor |
|---|---|
| `ASAAS_API_KEY` | Chave da API (Asaas > Integrações > Chave de API) |
| `ASAAS_BASE_URL` | Sandbox (padrão): `https://api-sandbox.asaas.com/v3`. Produção: `https://api.asaas.com/v3` |
| `ASAAS_WEBHOOK_TOKEN` | Token de autenticação definido ao cadastrar o webhook no Asaas |

Sem `ASAAS_API_KEY` o checkout responde 503. Sem `ASAAS_WEBHOOK_TOKEN` o webhook recusa tudo (401).

## Configurar o webhook no Asaas

Asaas > Integrações > Webhooks > Adicionar:

- URL: `https://<domínio>/api/webhooks/asaas`
- Token de autenticação: o mesmo valor de `ASAAS_WEBHOOK_TOKEN`
- Eventos: `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED`, `PAYMENT_OVERDUE`, `SUBSCRIPTION_DELETED`, `SUBSCRIPTION_INACTIVATED`
- Tipo de envio: sequencial

## Senha do administrador

O cliente define a senha no cadastro; ela fica só como hash no `PreTenant` e é apagada depois do
provisionamento. A senha anterior (`<cnpj>@Suzano2026`) era previsível, porque o CNPJ é público.

## Testes

```bash
cd backend
npx ts-node --transpile-only src/services/asaas.webhook.test.ts
```

## Ainda não coberto (próximas fases)

- `statusAssinatura` Atrasada/Cancelada é registrado, mas ainda não bloqueia o acesso (fase 2: licença na API).
- Unificar `Plan/Subscription` e `SaaSTenant/SaaSPlan/SaaSSubscription` (o checkout usa `SaaSPlan`).
- Cobrança do Plano Gestão de Frota direto da empresa cliente (PJ).
