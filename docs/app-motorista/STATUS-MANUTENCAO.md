# Status do veículo e ordem de serviço (App Motorista e Portal do Cliente)

O motorista vê no app em que pé está a manutenção do caminhão. O gestor vê as mesmas informações no **Portal do Cliente → Gestão de Veículos → veículo → aba Manutenção**.

## Sem status paralelo

Nada é gravado por esta função. Tudo é lido do sistema da oficina, e por isso app e portal mostram sempre a mesma coisa, no mesmo momento.

| Informação | Fonte |
|---|---|
| Status do veículo | Cadastro do veículo (`Vehicle.status`), alterado pela oficina |
| Ordem de serviço | Orçamento/OS do veículo (`Quote` + `ordens_servico`) |
| Problema informado | Solicitação de manutenção do gestor (`solicitacoes_orcamento`) |
| Andamento | Histórico da solicitação, histórico da OS (`QuoteHistory`) e mudanças do Status do Veículo |
| Problemas do checklist | Ocorrências abertas |

## Etapas

A etapa de cada atendimento é calculada assim:

| Etapa | Quando |
|---|---|
| **Manutenção solicitada** | Solicitação do gestor ainda sem orçamento (mostra o status da solicitação, ex.: "Recebido pela oficina") |
| **Orçamento em análise** | Orçamento aguardando aprovação e veículo fora da oficina |
| **Em diagnóstico / Aguardando peça / Em manutenção** | Status do Veículo da oficina |
| **OS aberta** | OS aprovada e veículo ainda não está na oficina |
| **Pronto** | OS em Aguardando Pagamento, Parcialmente Pago, Emitir Nota Fiscal ou Pago (o serviço terminou) |
| **Solicitação recusada** | Recusada pela oficina (aparece por 30 dias) |

- **Em andamento:** aparecem primeiro.
- **Concluídos:** aparecem por 30 dias.
- **Cancelados:** não aparecem.

## O que nunca aparece

- **Valores:** total, itens com preço e financeiro.
- **Peças:** só os serviços são listados.
- **Usuários:** nomes de usuários da oficina.
- **Status da OS como a oficina registra** (ex.: "Aguardando Pagamento"): só no portal, para o gestor. O motorista vê apenas a etapa.

## API

| Ambiente | Rota |
|---|---|
| App | `GET /app-motorista/veiculos/:id/manutencao`. Só caminhões vinculados ao motorista; os demais respondem 404 |
| Portal | `GET /portal-gestor/gestao-veiculos/veiculos/:id/manutencao`. Só veículos do cliente; acrescenta `statusOs` |

Resposta: `veiculo` (placa, status, desde quando, se está na oficina), `situacao` (etapa atual), `atendimentos` (rótulo da OS, etapa, data de abertura, problema, serviços, oficina, prazo, andamento), `ocorrenciasAbertas` e `historicoStatus`.

## App

- **Início:** botão **MANUTENÇÃO**. Quando o caminhão está na oficina, o botão mostra a etapa.
- **Tela Manutenção:**
  - destaque colorido com a situação e uma orientação ao motorista;
  - problemas informados no checklist;
  - cartões das OS com a linha do tempo do andamento.
- **Atualizar:** puxe a tela para baixo.

## Testes

```bash
cd backend
GESTAO_VEICULOS_TEST_DB=1 DATABASE_URL=postgresql://USUARIO@localhost:5432/banco_de_teste npx ts-node --transpile-only src/gestaoVeiculos/manutencaoVeiculo.test.ts
```

São 14 cenários:
- etapas e andamento;
- mesmos dados no app e no portal;
- nenhum valor nem nome de usuário da oficina;
- mudança de status refletida na hora;
- concluídos por 30 dias;
- cancelados fora;
- isolamento entre oficinas, clientes e motoristas.

No app, as regras de cor e orientação estão em `mobile/src/__tests__/regras.test.ts`.
