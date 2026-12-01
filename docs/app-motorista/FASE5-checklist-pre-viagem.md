# App Motorista — Fase 5: Checklist pré-viagem

O motorista (ou o administrador da oficina) responde o checklist no app. O servidor calcula o resultado e decide se o caminhão está **liberado** ou **bloqueado**.

## Fluxo no app

1. **Tela inicial → NOVO CHECKLIST.** Usa o caminhão e o KM escolhidos.
2. **Categorias A–F, uma por tela.** Cada item tem **OK**, **NÃO OK** e, só quando a oficina permite, **N/A**.
   - Em NÃO OK, é obrigatório **descrever o problema**. O app mostra a gravidade definida pela oficina e avisa se o item bloqueia o caminhão; o motorista não escolhe a gravidade.
   - Só avança de categoria com todos os itens respondidos.
   - Barra de progresso (ex.: 18/52).
3. **Revisar e enviar:**
   - mostra a prévia do resultado ("Tudo OK", "Aprovado com ressalvas" ou "Será REPROVADO"), os itens NÃO OK e as pendências;
   - campo de observações;
   - **declaração** obrigatória: "Declaro que fiz esta inspeção pessoalmente… e que as respostas são verdadeiras".
4. **Resultado:** o status confirmado pelo servidor (APROVADO / REPROVADO…), o motivo, os problemas, as datas do aparelho e do servidor e o código de autenticidade (hash).
5. **Tela inicial:** o aviso de liberação ("LIBERADO PARA VIAGEM", válido por 24 h; "CAMINHÃO BLOQUEADO"; ou "FAÇA O CHECKLIST") e o último checklist. Tocar no último checklist abre o resultado.
6. **HISTÓRICO:** os checklists enviados pelo próprio usuário.

O **rascunho fica salvo no celular** a cada resposta: fechar o app ou ficar sem sinal não perde nada. Se o envio falhar sem internet, basta tentar de novo. A fila automática offline chega na Fase 8.

## Regras (no servidor)

| Situação | Status da inspeção | Caminhão |
|---|---|---|
| Tudo OK / N/A | `APROVADO` | **Liberado** por 24 h |
| NÃO OK só em itens não impeditivos | `APROVADO` ("com ressalvas") | Liberado; cada NÃO OK vira ocorrência aberta para a oficina |
| NÃO OK em item **impeditivo** | `REPROVADO` | **Bloqueado** até a oficina resolver todas as falhas impeditivas |

- **Bloqueio vale mesmo com checklist novo:** com uma falha impeditiva aberta, um checklist novo todo OK não libera o caminhão.
- **Inspeção imutável:** não existe rota para alterar ou apagar uma inspeção recebida. Correção só com uma inspeção nova.
- **Envio idempotente:** o id é um UUID gerado no aparelho. Reenviar o mesmo id devolve o resultado já gravado, sem duplicar. Um id usado por outra pessoa responde 409.
- **Validações:**
  - todos os itens ativos respondidos, uma vez cada;
  - N/A só onde o item permite;
  - NÃO OK com descrição;
  - KM não menor que o cadastro;
  - data do aparelho coerente;
  - declaração aceita;
  - caminhão autorizado (vínculo para o motorista; cliente escolhido para o administrador).
- **KM:** o KM informado atualiza o `kmAtual` do veículo (só para cima) e gera um evento `KM` no histórico do veículo.
- **Modelo versionado:** se a oficina alterou o checklist enquanto o motorista respondia, o envio responde `409 MODELO_DESATUALIZADO` com o modelo novo. O app mantém as respostas dos itens que continuam e pede só os novos.
- **Confirmação eletrônica:** a inspeção grava autor (nome e CPF mascarado), datas do aparelho e do servidor, dispositivo, aceite da declaração e o **SHA-256 do conteúdo**. A reautenticação na assinatura entra na Fase 7, junto com as fotos.
- **Política padrão:** NÃO OK não impeditivo aprova com ressalvas, e o checklist aprovado vale 24 h. Ajustável por cliente na Fase 9 (`POLITICA_PADRAO` em `backend/src/checklist/checklist.padrao.ts`).

## Sistema da oficina: Configurações → App Motorista

Somente usuários com nível **Administrador**.

- **Itens do checklist:**
  - por categoria, é possível editar a descrição, a **gravidade** (Crítica/Alta/Média/Baixa), o **impeditivo** e o "**Não se aplica**";
  - é possível adicionar e remover itens;
  - cada gravação incrementa a versão. Itens removidos ficam inativos, e as inspeções antigas guardam a cópia do item;
  - se outro administrador salvou antes, a gravação é recusada (409) para não sobrescrever.
- **Falhas abertas:** as ocorrências, com as impeditivas primeiro ("Caminhão bloqueado"). **Resolver** pede a descrição do que foi feito e libera o caminhão quando não restar falha impeditiva aberta.

O checklist padrão tem 52 itens (35 impeditivos), copiado para a oficina no primeiro uso. Ele está em `backend/src/checklist/checklist.padrao.ts`.

> A resolução de falhas nesta fase é simples (texto livre). O fluxo completo com Portal do Gestor, "Enviar para manutenção", solicitação/OS e notificações está nas Fases 9 e 10.

## Banco

Migração `20261204120000_app_motorista_checklist` (idempotente):

| Tabela | Conteúdo |
|---|---|
| `checklist_modelos` | um por oficina e tipo, com `versao` |
| `checklist_modelo_itens` | categoria, ordem, descrição, gravidade, impeditivo, foto obrigatória, permite N/A, ativo |
| `inspecoes` | autor (motorista **ou** administrador), veículo, cliente, KM, status, motivo, versão do modelo, datas do aparelho/servidor, hash, dispositivo |
| `inspecao_respostas` | resposta por item, com cópia do item (descrição, gravidade, impeditivo) |
| `ocorrencias` | cada NÃO OK; `impeditiva` + `ABERTA` = caminhão bloqueado; resolução, quem resolveu e quando |

## API

App (`/app-motorista`, token do app):

| Método | Rota | Uso |
|---|---|---|
| GET | `/checklist/modelo?tipo=PRE_VIAGEM` | modelo agrupado por categoria (só itens ativos) |
| POST | `/inspecoes` | envio (201; reenvio do mesmo id → 200 com `duplicada: true`) |
| GET | `/inspecoes?vehicleId=` | histórico do próprio usuário |
| GET | `/inspecoes/:id` | detalhe (só do próprio autor) |
| GET | `/veiculos`, `/veiculos/:id` | agora com `situacao` (`LIBERADO`, `BLOQUEADO`, `AGUARDANDO_AVALIACAO`, `EM_MANUTENCAO`, `DISPONIVEL`), `liberadoParaViagem`, `liberadoAte`, `ultimoChecklist`, `falhasImpeditivasAbertas` |

Oficina (token da oficina, nível Administrador):

| Método | Rota | Uso |
|---|---|---|
| GET / PUT | `/checklist-app/modelo` | ler / salvar itens (`{ versao, itens[] }`) |
| GET | `/checklist-app/ocorrencias?status=ABERTA&impeditiva=1` | falhas da oficina |
| PUT | `/checklist-app/ocorrencias/:id/resolver` | `{ resolucao }` |

## Fotos

Os itens já têm `fotoObrigatoria`. A **captura e o envio das fotos** chegam na **Fase 7** e passarão a ser exigidos em NÃO OK.

## Testes

```bash
cd backend
APP_MOTORISTA_TEST_DB=1 DATABASE_URL=postgresql://USUARIO@localhost:5432/banco_de_teste npx ts-node --transpile-only src/appMotorista/appMotorista.inspecoes.test.ts
```

- **Backend:** 24 cenários novos. As Fases 2–4 e o acesso do administrador (29 + 16 + 22), o isolamento do portal (41), a manutenção (13) e a segurança (10 + 6) continuam passando.
- **App:** 29 testes (`cd mobile && npm test`), incluindo as regras do checklist (pendências, prévia do resultado, montagem do envio e checklist atualizado pela oficina).

> Rode os testes num **banco separado**. As limpezas dos testes podem apagar dados de demonstração do banco de desenvolvimento.
