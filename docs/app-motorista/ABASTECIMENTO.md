# Abastecimento: tanque cheio/parcial, combustíveis e data ajustada

Continuação do abastecimento da [Gestão de Veículos](GESTAO-VEICULOS.md). Ele prepara o cálculo de consumo de tanque cheio a tanque cheio.

## Formulário no App Motorista

| Campo | Regra |
|---|---|
| Caminhão, cliente e motorista | Automáticos (caminhão selecionado e login) |
| **Data do abastecimento** | Vem preenchida com agora. **Ajustar data:** hoje, ontem ou até 7 dias antes, mais a hora. Não aceita data no futuro |
| Quilometragem | Obrigatória. Só atualiza o KM do cadastro para cima |
| **Combustível** | Botões com a lista do servidor |
| Litros e R$ por litro | Decimais com vírgula ou ponto |
| Valor total | Calculado (litros × preço). Pode ser corrigido para o valor do cupom, com tolerância de 2% ou R$ 1. O servidor valida de novo |
| **Como ficou o tanque após o abastecimento?** | Obrigatório: **Tanque cheio** ou **Parcial** |
| Posto, CNPJ e observações | Opcionais |
| Comprovante | Opcional: câmera ou galeria, com visualização antes do envio. Dá para tirar outra foto ou remover |

- **Sem internet:** o registro fica na fila do celular e é enviado depois, como antes.

## Combustíveis mantidos no banco

A tabela `combustiveis` tem `codigo`, `nome`, `familia`, `ordem` e `ativo`.

| Código | Nome | Família |
|---|---|---|
| DIESEL_S10 | Diesel S10 | DIESEL |
| DIESEL_S500 | Diesel S500 | DIESEL |
| GASOLINA | Gasolina comum | GASOLINA |
| GASOLINA_ADITIVADA | Gasolina aditivada | GASOLINA |
| ETANOL | Etanol hidratado | ETANOL |
| GNV | GNV | GNV |
| BIODIESEL | Biodiesel | DIESEL |
| ARLA_32 | Arla 32 | ARLA |
| OUTRO | Outro | OUTRO |

- **Arla 32:** já existia e foi mantido para não quebrar registros e apps instalados. A família `ARLA` não entra no consumo.
- **Mudar a lista:**
  - incluir, renomear ou desativar (`ativo = false`) é feito no banco, sem nova versão do app;
  - um combustível desativado some do app e é recusado (`422 COMBUSTIVEL_INVALIDO`);
  - os registros antigos continuam com o código gravado (há chave estrangeira).
- **Família:** combustíveis equivalentes têm a mesma família (S10 e S500 = DIESEL). O consumo só compara abastecimentos da mesma família.
- **Sem internet:** o app usa a última lista recebida (guardada no celular) ou a lista padrão.

## Regras no servidor

- **`tanque_cheio`:** `true` (cheio), `false` (parcial) ou nulo.
  - Nulo = registro anterior a esta versão, ou de um app antigo que não envia o campo.
  - O app antigo continua aceito, para não travar a fila offline. No consumo, nulo conta como parcial.
- **Limite da data:** a data pode ser até 7 dias anterior ao momento em que o registro foi criado no celular (`criado_em`). Fora disso: `422 DATA_FORA_DO_LIMITE`.
  - Por isso um registro feito sem internet há 10 dias e enviado hoje continua aceito.
- **`data_ajustada`:** marcada pelo servidor quando a data informada está mais de 1 hora antes do `criado_em`.
  - O portal mostra o selo "data ajustada".
- **Idempotência:** o tanque entra no hash do conteúdo. Reenviar o mesmo id com o tanque trocado dá `409 ID_EM_USO`.
- **Histórico do veículo:** cada abastecimento gera um evento `ABASTECIMENTO` em `VehicleEvent`.
  - O evento tem `abastecimento_id`, data do abastecimento, KM e descrição.
  - O evento é gravado **sem valor**, para o combustível não entrar nos custos mensais da Gestão de Frotas da oficina, que somam eventos com valor.
- **Imutabilidade:** o abastecimento continua imutável. A migração só acrescenta colunas.

## Portal do Cliente: Histórico de Abastecimento

**Gestão de Veículos → Histórico de Abastecimento** (`/portal/gestao-veiculos/abastecimentos`; antes se chamava "Abastecimentos").

### Indicadores

Os indicadores consideram todos os abastecimentos do filtro, mesmo quando a tabela mostra só os 500 mais recentes.

| Indicador | Cálculo |
|---|---|
| Quantidade de abastecimentos | Inclui quantos foram com tanque cheio |
| Total de litros | Soma dos litros |
| Valor total gasto | Soma dos totais |
| Valor médio por litro | Total gasto ÷ litros (média ponderada, não a média simples dos preços) |
| Veículos abastecidos | Veículos distintos |

### Filtros

- **Período, veículo, placa e motorista.**
- **Combustível:** ativos e também os desativados que o cliente já usou.
- **Tanque:** cheio ou parcial. "Parcial" inclui os registros antigos sem a informação, como no cálculo de consumo.
- **Na URL:** os filtros ficam no endereço, então o link mantém a consulta.

### Tabela

- **Ordem:** do mais recente para o mais antigo.
- **Colunas:** Data (com selo "data ajustada"), Veículo, Placa, Motorista, Combustível, Litros, R$/litro, Total, Quilometragem, Tanque e Comprovante.
- **Comprovante:** o botão **Visualizar** abre o detalhe com a foto.
- **Detalhe:** abre ao clicar na linha, e o link pode ser compartilhado.
- **Detalhe do veículo:** a aba Abastecimento usa a mesma tabela e os mesmos filtros de combustível e tanque.

### Histórico de Veículos

Os abastecimentos aparecem com "(tanque cheio)" quando é o caso.

## Consumo médio

O consumo (km/l, custo/km) pelo método de tanque cheio e o Dashboard de Combustível estão em
[CONSUMO-COMBUSTIVEL.md](CONSUMO-COMBUSTIVEL.md).

## API

| Método | Rota | Observação |
|---|---|---|
| GET | `/app-motorista/combustiveis` | Combustíveis ativos, na ordem |
| POST | `/app-motorista/abastecimentos` | Novo campo `tanqueCheio` (boolean). `combustivel` precisa existir e estar ativo |
| GET | `/portal-gestor/gestao-veiculos/abastecimentos` | Filtros `de`, `ate`, `vehicleId`, `placa`, `motoristaId`, `combustivel`, `tanque` (CHEIO/PARCIAL) e `limite` (máx. 500). Devolve `resumo` (quantidade, litros, valorTotal, valorMedioLitro, veiculos, tanquesCheios) e `temMais` |
| GET | `/portal-gestor/gestao-veiculos/combustiveis` | Opções do filtro de combustível |

As respostas (app e portal) trazem `tanqueCheio`, `tanqueDescricao`, `dataAjustada`, `combustivelDescricao` e `combustivelFamilia`.

## Reversão

`backend/prisma/sql/rollback/20261215120000_abastecimento_tanque_rollback.sql` devolve o schema ao anterior (verificado com `prisma migrate diff`).

## Testes

```bash
cd backend
GESTAO_VEICULOS_TEST_DB=1 DATABASE_URL=postgresql://USUARIO@localhost:5432/banco_de_teste npx ts-node --transpile-only src/gestaoVeiculos/abastecimento.tanque.test.ts
```

São 14 cenários:
- lista do banco e combustíveis inativos;
- tanque cheio, parcial e app antigo;
- evento sem valor e sem duplicar;
- hash;
- data ajustada, limite de 7 dias, registro offline e data no futuro;
- portal;
- imutabilidade.

`src/gestaoVeiculos/abastecimento.historico.test.ts` tem 8 cenários:
- indicadores e média ponderada;
- limite com indicadores de todos;
- filtros de combustível, tanque, período, veículo, placa e motorista;
- resultado vazio;
- opções de combustível;
- isolamento entre clientes.

A suíte anterior da Gestão de Veículos continua passando. No app, os testes cobrem o tanque obrigatório e o ajuste de data: dias, hora, futuro e limite.
