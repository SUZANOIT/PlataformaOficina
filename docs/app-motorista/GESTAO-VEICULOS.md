# Gestão de Veículos (Portal do Cliente + App Motorista)

O gestor da frota acompanha no **Portal do Cliente → Gestão de Veículos** o que os motoristas enviam pelo App Motorista: checklists, abastecimentos, ocorrências, fotos e comprovantes.

## O que já existia e foi reaproveitado

| Item | Origem |
|---|---|
| Checklist (pré-viagem e retorno), respostas e ocorrências | `inspecoes`, `inspecao_respostas`, `ocorrencias` (Fases 5 e 6) |
| Identificação do motorista pelo CPF do login | `driverAuthMiddleware` (token do app) |
| Vínculo motorista ↔ caminhão | `fleet_driver_vehicles` e `buscarVeiculoAutorizado` |
| Escopo do portal (oficina + cliente), admin impersonando = somente leitura | `getPortalScope`, `vehicleWhere`, `authMiddleware` |
| Armazenamento de arquivos | `S3Service`, na pasta do cliente (`clientes/<cliente>/gestao-veiculos/...`) |

Não existe cadastro de "contrato" separado: o contrato do cliente é o vínculo **oficina (empresa_id) + cliente (cliente_id)**. Cada registro grava os dois, além do veículo, e o abastecimento guarda uma cópia da **subfrota** do veículo no momento do registro.

## Banco (migração `20261213120000_gestao_veiculos`)

- `abastecimentos`: novo. Id gerado no aparelho, que é a chave de idempotência. Guarda motorista (nome e CPF mascarado), KM, combustível, litros, R$/litro, total, posto, CNPJ do posto, observações, localização, `abastecido_em` (data do abastecimento), `criado_em` (registro criado no aparelho), `recebido_em` (sincronização) e o SHA-256 do conteúdo.
- `gestao_veiculo_arquivos`: novo. Fotos do checklist (gerais e por item) e comprovantes. Cada arquivo pertence a exatamente um registro (CHECK). Guarda o SHA-256 do arquivo.
- `inspecoes`: ganhou `latitude`, `longitude` e `precisao_metros`, todos opcionais.
- **Imutabilidade:** um trigger recusa `UPDATE` em `abastecimentos` e `gestao_veiculo_arquivos`. A exclusão só acontece em cascata, ao excluir o veículo ou o cliente, igual às inspeções.

### Abastecimento: tanque, combustíveis e data (migração `20261215120000_abastecimento_tanque`)

Detalhes em [ABASTECIMENTO.md](ABASTECIMENTO.md).

## API do app (`/app-motorista`, token do motorista)

| Método | Rota | Observação |
|---|---|---|
| POST | `/abastecimentos` | Idempotente pelo `id`. O cabeçalho `Idempotency-Key`, opcional, precisa ser igual ao `id`. Reenvio igual devolve 200 com `duplicado: true`. Mesmo id com conteúdo diferente devolve 409 `ID_EM_USO`. |
| GET | `/abastecimentos?vehicleId=` | Lista os registros do próprio autor. |
| GET | `/abastecimentos/:id` | Detalhe de um registro do próprio autor. |
| PUT | `/arquivos/:id` | Multipart: campo `arquivo` + `registroTipo` (`INSPECAO`/`ABASTECIMENTO`), `registroId`, `tipo` (`FOTO_CHECKLIST`, `FOTO_ITEM`, `COMPROVANTE`), `itemId?`, `capturadoEm?`. Aceita JPG, PNG, WEBP e HEIC; PDF só no comprovante. Limite de 12 MB. O tipo é conferido pelos bytes do arquivo. Idempotente pelo `id`. |
| POST | `/inspecoes` | Inalterado. Aceita o campo opcional `localizacao: { latitude, longitude, precisaoMetros }`. |

Regras: o motorista só registra caminhões vinculados a ele (404 `VEHICLE_NOT_LINKED`). A foto só é aceita depois do registro a que pertence, e só do próprio autor. O total precisa conferir com litros × R$/litro (tolerância de 2% ou R$ 1). O CNPJ do posto é validado. O KM atualiza o cadastro só para cima, como no checklist. Versões antigas do app continuam funcionando: nenhum campo novo é obrigatório.

## App Android

- **Fila de envio offline** (`src/lib/fila.ts`, `src/sync/FilaProvider.tsx`):
  - Sem sinal, o checklist, o abastecimento e as fotos ficam no celular.
  - O envio é automático ao abrir o app, quando a conexão volta, quando o app volta para a frente e a cada minuto enquanto houver pendências.
  - Erro de conexão ou 5xx tenta de novo, com espera crescente até 30 minutos.
  - Uma recusa (4xx) fica visível em **Envios pendentes**. Se a recusa for de um checklist, as respostas voltam para o rascunho.
  - Só a sessão do dono envia os registros dele.
- **Fotos:** em cada item NÃO OK e fotos gerais do caminhão, copiadas para a pasta do app até o envio.
- **Localização opcional:** se o motorista negar, o envio segue sem ela.
- **Tela Abastecimento:** litros, valor, posto e foto do comprovante (câmera ou galeria).

## Portal (`/portal-gestor/gestao-veiculos`, somente leitura)

Rotas: `veiculos`, `veiculos/:id`, `motoristas`, `checklists`, `checklists/:id`, `abastecimentos`, `abastecimentos/:id`, `ocorrencias/:id`, `historico`, `arquivos/:id/conteudo`.

Filtros: `vehicleId`, `placa`, `motoristaId`, `de`, `ate` (AAAA-MM-DD, horário de Brasília) e `tipo` (`CHECKLIST`, `ABASTECIMENTO`, `OCORRENCIA`, `ARQUIVO`).

Todo registro é filtrado pela oficina e pelo cliente gravados nele, e o veículo precisa ainda ser do cliente. Um registro fora do escopo devolve 404. Os arquivos só saem pelo backend, depois da checagem de escopo.

Telas: `/portal/gestao-veiculos` (veículos), `/veiculos/:id` (abas Checklist, Abastecimento e Histórico), `/checklists`, `/abastecimentos` e `/historico`. Cada registro abre individualmente pelo link `?registro=TIPO:id`.

## Testes

- Backend: `GESTAO_VEICULOS_TEST_DB=1 DATABASE_URL=... npx ts-node --transpile-only src/gestaoVeiculos/gestaoVeiculos.test.ts`. Cobre isolamento entre clientes e oficinas, idempotência (reenvio, paralelo, chave divergente), vínculo motorista × veículo, imutabilidade e consultas do portal.
- App: `npm test` em `mobile/`, incluindo `fila.test.ts` (fila offline e regras do abastecimento).
