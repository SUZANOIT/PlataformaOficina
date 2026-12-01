# App Motorista — Fase 3: Vínculo motorista ↔ caminhões

## Como funciona

- O gestor vincula **um ou mais caminhões** a cada motorista em **Portal do Gestor → Motoristas → Editar → Caminhões autorizados**.
  - Há busca quando a frota tem mais de 6 caminhões.
  - A coluna **Caminhões** mostra as placas vinculadas, ou **Nenhum** em destaque.
- O app só mostra os caminhões vinculados ao motorista que:
  - pertencem ao **mesmo cliente e à mesma oficina** do motorista;
  - **não** estão `INATIVO` nem `VENDIDO`. Um caminhão `EM_MANUTENCAO` aparece com essa situação.
- Desvincular um caminhão vale na hora: a próxima consulta do app já não o encontra (404).
- **Sem caminhão vinculado**, o app recebe a mensagem exigida e `podeIniciarChecklist: false`:
  > "Não existe caminhão vinculado ao seu cadastro. Entre em contato com o gestor da sua frota."
- O modal **Acesso ao app** avisa o gestor quando o motorista ainda não tem caminhão vinculado.

## Banco

- Nova tabela `fleet_driver_vehicles` (chave `driver_id` + `vehicle_id`), com exclusão em cascata pelos dois lados.
- **Migração dos dados:** os vínculos atuais (`fleet_drivers."vehicleId"`) são copiados quando o veículo é do mesmo cliente do motorista.
- **Trigger `trg_fleet_driver_vehicle_check`:** recusa no próprio banco o vínculo com caminhão de outro cliente, no mesmo padrão do `trg_fleet_driver_check` que já existia.
- **`fleet_drivers."vehicleId"` agora é legado:** guarda o primeiro caminhão vinculado, para telas antigas. Código novo deve usar `fleet_driver_vehicles`.

## API

App Motorista (token do motorista):

| Método | Rota | Resposta |
|---|---|---|
| GET | `/app-motorista/veiculos` | `{ veiculos[], podeIniciarChecklist }` ou, sem vínculo, `{ veiculos: [], podeIniciarChecklist: false, codigo: 'SEM_VEICULO_VINCULADO', mensagem }` |
| GET | `/app-motorista/veiculos/:id` | caminhão autorizado, ou `404 VEHICLE_NOT_LINKED` |

Cada caminhão traz:
- **Identificação:** `id`, `placa`, `marca`, `modelo`, `versao`, `frota`, `subfrota`, `prefixo`, `numeroFrota` (= `prefixo`, ou `frota` quando não há prefixo).
- **Dados do veículo:** `anoFabricacao`, `anoModelo`, `cor`, `tipoVeiculo`, `combustivel`, `kmAtual`, `status`.
- **Situação:** `situacao { codigo, descricao }`. Nesta fase vem do cadastro do veículo; a partir da Fase 5 passará a considerar inspeções e falhas impeditivas.

Portal do Gestor, em `POST/PUT /portal-gestor/motoristas`:

| Campo enviado | Efeito |
|---|---|
| `vehicleIds: string[]` | substitui todos os vínculos (`[]` remove todos) |
| só `vehicleId` (formato antigo) | acrescenta esse caminhão sem remover os outros |
| nenhum dos dois | mantém os vínculos |

Caminhão de outra empresa na lista → 400, e nada é alterado.

A lista de motoristas devolve `veiculos[]` e `vehicleIds[]`. A lista de veículos passa a mostrar em `motoristas` todos os motoristas ativos vinculados.

Para validar o vínculo nas próximas fases (checklist, fotos), o backend usa `buscarVeiculoAutorizado(scope, vehicleId)` / `veiculosAutorizadosWhere(scope)` em `backend/src/appMotorista/appMotorista.veiculos.ts`.

## Testes

```bash
cd backend
APP_MOTORISTA_TEST_DB=1 DATABASE_URL=postgresql://USUARIO@localhost:5432/banco_de_teste npx ts-node --transpile-only src/appMotorista/appMotorista.veiculos.test.ts
```

São 16 cenários. A Fase 2 (29) e os testes existentes (isolamento do portal 41, manutenção 13, segurança 10 + 6) continuam passando.
