# Checklist parametrizável pelo cliente (Gestão de Checklist)

O gestor da frota configura no **Portal do Cliente → Gestão de Veículos → Gestão de Checklist** as perguntas que o motorista responde no App Motorista ao **sair (check-in)** e ao **voltar (check-out)**.

## Como funciona

- **Ponto de partida:** enquanto o cliente não personaliza, a frota usa o checklist da oficina, como antes.
  - A tela mostra esse checklist e o botão **Personalizar checklist**.
  - Ao personalizar, o checklist da oficina é copiado (pré-viagem e retorno num modelo só) e passa a ser do cliente.
  - Itens com o mesmo nome no pré-viagem e no retorno viram "check-in e check-out".
- **A oficina não perde nada:** **Configurações → App Motorista** continua valendo para os clientes que não personalizaram. As regras de bloqueio, ocorrências e retorno são as mesmas.

### Categorias

| Campo | Observação |
|---|---|
| **Nome** | |
| **Descrição** | |
| **Ordem de exibição** | Menor aparece primeiro no app |
| **Ativa / inativa** | Inativa não aparece no app |

### Itens

| Campo | Observação |
|---|---|
| **Categoria** | |
| **Nome** | A pergunta, escrita de forma positiva ("Faróis funcionando") |
| **Descrição** | Texto de ajuda que aparece abaixo da pergunta no app |
| **Tipo de resposta** | Ver a tabela abaixo |
| **Obrigatório** | |
| **Permitir observação** | |
| **Permitir fotografia** | |
| **Permitir "Não se aplica"** | |
| **Aplicação** | Check-in, Check-out ou os dois |
| **Gravidade e impeditivo** | Impeditivo com problema reprova o checklist e bloqueia o caminhão |
| **Ordem** | |
| **Ativo / inativo** | |

### Tipos de resposta

| Tipo | Valores | Conta como problema |
|---|---|---|
| OK / Não OK | OK, NÃO OK | NÃO OK (checklist da oficina) |
| Sim / Não | SIM, NÃO | NÃO |
| Conforme / Não conforme | CONFORME, NÃO CONFORME | NÃO CONFORME |
| Bom / Regular / Ruim | BOM, REGULAR, RUIM | RUIM |
| Numérico | número (aceita `1.234,5`) | nunca |
| Texto livre | até 1000 caracteres | nunca |

- **Um problema conta como NÃO OK:**
  - gera ocorrência;
  - se o item for impeditivo, reprova o checklist e bloqueia o caminhão até a oficina resolver.
- **Numérico e texto são informativos:** não podem ser impeditivos.
- **Descrição do problema:**
  - itens OK / Não OK: continua obrigatória, como sempre;
  - tipos novos: obrigatória só quando o item permite observação.

### Exclusão lógica e versões

- **Nada é apagado:**
  - excluir uma categoria ou um item preenche `excluido_em`;
  - o registro some da configuração e dos próximos checklists;
  - excluir uma categoria exclui os itens dela.
- **Cada alteração cria uma nova versão**, e a cópia completa de cada versão (categorias e itens) fica em `checklist_modelo_versoes`.
- **Checklist realizado:**
  - guarda `modelo_id` + `modelo_versao`;
  - cada resposta guarda a cópia da pergunta: nome, categoria, gravidade, impeditivo, tipo e valor.
  - Por isso os checklists antigos mostram sempre as perguntas da época.
- **Botão Versões:** lista as versões, quem publicou e quantos checklists foram feitos com cada uma.
- **Duas pessoas editando:** a gravação usa a versão que a tela carregou. Se outra pessoa salvou antes, a resposta é `409 VERSAO_DESATUALIZADA` e a tela recarrega.

## App Motorista

- **Renderização por tipo:**
  - botões grandes para Sim/Não, Conforme e Bom/Regular/Ruim (vermelho = problema, amarelo = regular);
  - campo numérico ou de texto;
  - selo **OPCIONAL** nos itens não obrigatórios.
- **Categorias:** uma por tela, na ordem do cliente, com progresso.
- **Envio:** só os itens obrigatórios impedem o envio, e itens opcionais em branco não são enviados.
- **Check-in e check-out:** o pré-viagem mostra os itens de check-in e o retorno os de check-out (mais os de "ambos").
- **Fotos:**
  - em problema;
  - nos tipos novos, também como registro opcional, quando o item permite.
- **Configuração sem nova versão na Play Store:** o app lê a configuração a cada checklist (`formato=2`).
  - Se o gestor alterar o checklist durante o preenchimento, o envio responde `409 MODELO_DESATUALIZADO`.
  - O app mantém as respostas que continuam válidas e pede as novas.
- **App antigo** (sem `formato=2`):
  - continua funcionando com o checklist da oficina e com checklists de cliente que só usam OK / Não OK obrigatórios;
  - se o cliente usar tipos novos ou itens opcionais, recebe `409 APP_DESATUALIZADO` ("Atualize o aplicativo").

## Banco (migração `20261214120000_checklist_cliente`, idempotente)

| Tabela | Mudança |
|---|---|
| `checklist_modelos` | `cliente_id` e `escopo` (`OFICINA` ou o id do cliente). A chave única passa a ser `empresa_id + escopo + tipo`. O modelo do cliente tem `tipo = CLIENTE` |
| `checklist_categorias` | nova: nome, descrição, ordem, ativo, `excluido_em` |
| `checklist_modelo_itens` | `categoria_id`, `detalhe`, `tipo_resposta`, `obrigatorio`, `permite_observacao`, `permite_foto`, `aplicacao`, `excluido_em` |
| `checklist_modelo_versoes` | nova: cópia (JSON) de cada versão do modelo |
| `inspecao_respostas` | `tipo_resposta`, `valor`, `categoria_nome`, `categoria_ordem` |
| `ocorrencias` | `categoria_nome` |

Os valores padrão reproduzem o comportamento anterior. Os modelos existentes ficam com o escopo `OFICINA`.

**Reversão:** `backend/prisma/sql/rollback/20261214120000_checklist_cliente_rollback.sql` apaga os checklists de clientes e devolve o schema exatamente ao anterior (verificado com `prisma migrate diff`). Depois de rodar, remova a linha da migração em `_prisma_migrations`.

## API

Portal do Cliente (`/portal-gestor`, token do gestor; o administrador da oficina visualizando o portal só lê):

| Método | Rota | Uso |
|---|---|---|
| GET | `/checklist` | configuração (personalizada ou a da oficina) + opções |
| POST | `/checklist/personalizar` | cria o checklist do cliente a partir do da oficina |
| POST / PUT | `/checklist/categorias[/:id]` | `{ versao, nome, descricao?, ordem?, ativo? }` |
| DELETE | `/checklist/categorias/:id?versao=` | exclusão lógica |
| POST / PUT | `/checklist/itens[/:id]` | `{ versao, categoriaId, descricao, detalhe?, tipoResposta, obrigatorio, permiteObservacao, permiteFoto, permiteNa, aplicacao, gravidade, impeditivo, ordem?, ativo? }` |
| DELETE | `/checklist/itens/:id?versao=` | exclusão lógica |
| GET | `/checklist/versoes`, `/checklist/versoes/:versao` | histórico de versões |

App (`/app-motorista`):

| Método | Rota | Mudança |
|---|---|---|
| GET | `/checklist/modelo?tipo=&formato=2` | Modelo do cliente (ou da oficina) e `origem`. Cada item traz `tipoResposta`, `opcoes`, `valorFalha`, `obrigatorio`, `permiteObservacao`, `permiteFoto` e `detalhe` |
| POST | `/inspecoes?formato=2` | Cada resposta envia `valor` (tipos novos) ou `resposta` (OK / NAO_OK / NA). O servidor calcula o resultado |

## Testes

```bash
cd backend
CHECKLIST_TEST_DB=1 DATABASE_URL=postgresql://USUARIO@localhost:5432/banco_de_teste npx ts-node --transpile-only src/checklist/checklist.cliente.test.ts
```

- **Backend:** 26 cenários:
  - personalização;
  - categorias e itens;
  - tipos de resposta e obrigatoriedade;
  - check-in e check-out;
  - versões e preservação do histórico;
  - exclusão lógica;
  - app antigo;
  - conflito de versão;
  - isolamento entre clientes.

  As suítes do App Motorista, da Gestão de Veículos, do Portal e de segurança continuam passando.
- **App:** 49 testes (`cd mobile && npm test`), incluindo as regras dos tipos novos.
