# Consumo de combustível e Dashboard de Combustível

Portal do Cliente → Gestão de Veículos → **Dashboard de Combustível**
(`/portal/gestao-veiculos/dashboard-combustivel`).

Não há tabela nova: o cálculo é feito na hora a partir dos abastecimentos do App Motorista
(`abastecimentos`, com `tanque_cheio` e a família de cada combustível em `combustiveis`).

## Método de tanque cheio (`backend/src/gestaoVeiculos/consumo.ts`)

Por veículo, na ordem da data do abastecimento (empate pela quilometragem):

1. O primeiro abastecimento com **tanque cheio** é só a **referência**. Antes dele nada é calculado.
2. Abastecimentos **parciais** entram no intervalo. Um registro antigo, sem a informação do tanque, conta como parcial.
3. O próximo tanque cheio **fecha o intervalo** e passa a ser a nova referência:
   - distância = KM do tanque cheio final − KM da referência
   - litros consumidos = parciais + tanque cheio final (os litros da referência **não** entram)
   - valor = soma desses abastecimentos
   - km/l = distância ÷ litros; custo/km = valor ÷ distância

Exemplo da especificação: referência em 100.000 km, parciais de 100 L e 150 L, e tanque cheio de 100 L
em 101.000 km. O resultado é 1.000 km ÷ 350 L = **2,86 km/l**.

Médias de vários intervalos (período, veículo, frota) são **ponderadas**: soma das distâncias ÷ soma
dos litros, e não a média dos km/l de cada intervalo.

### Inconsistências

O intervalo continua aparecendo na análise individual, mas com o motivo, e **fica fora das médias**:

| Motivo | Quando |
|---|---|
| Quilometragem menor que a do abastecimento anterior | algum KM do intervalo diminuiu |
| Quilometragem igual à do tanque cheio de referência | distância zero |
| Combustível de outro tipo no intervalo | famílias diferentes (ex.: gasolina e etanol) |
| Consumo fora da faixa esperada | km/l abaixo de 0,5 ou acima de 40 (erro de digitação de KM ou litros) |

Depois de um intervalo inconsistente, o tanque cheio que o fechou vira a nova referência, então a contagem recomeça sozinha.

### Combustíveis

- O consumo é comparado por **família**: Diesel S10, S500 e biodiesel são DIESEL; gasolina comum e
  aditivada são GASOLINA.
- **Arla 32** não é combustível do motor. Ele aparece nos litros e no valor abastecidos, mas é ignorado no consumo.

### Situações sem consumo

Sem intervalo válido, o portal mostra **"Aguardando abastecimentos de referência."** e a causa:
- nenhum tanque cheio;
- falta um segundo tanque cheio;
- os intervalos encontrados têm inconsistências;
- nenhum intervalo fechou no período escolhido.

## Dashboard (`backend/src/gestaoVeiculos/combustivelDashboard.ts`)

São duas grandezas, que nunca se misturam:

| Abastecido no período | Consumo (tanque cheio a tanque cheio) |
|---|---|
| quantidade, litros abastecidos, valor total, valor médio por litro | km percorridos, litros consumidos, km/l, custo/km |
| pela data do abastecimento | pelo período em que o intervalo **fecha** |

- **Histórico usado no cálculo:** todos os abastecimentos do veículo, inclusive os anteriores ao
  período (até 1 ano antes do período anterior) e os de qualquer motorista. Assim o primeiro intervalo
  do período tem a sua referência.
- **Filtros:**
  - período: padrão de 90 dias, máximo de 2 anos;
  - agrupamento por dia, semana (começa na segunda) ou mês, no fuso de Brasília;
  - veículos (vários);
  - placa;
  - motorista: os abastecimentos dele e os intervalos que **ele fechou**;
  - combustível: o volume usa o código exato; o consumo usa a família do combustível.
- **Período anterior:** mesma duração, imediatamente antes. Cada indicador mostra a variação em %.
- **Gráficos:** cada gráfico mostra uma grandeza, sem eixo duplo, e tem uma versão em tabela.
  - consumo médio (km/l);
  - litros abastecidos × consumidos;
  - gastos;
  - quantidade de abastecimentos;
  - comparativo entre veículos: consumo, gastos, litros, custo/km ou frequência.
- **Análise individual:** com um único veículo escolhido (ou "Analisar" no comparativo), o portal lista os intervalos
  com referência, fechamento, distância, litros, valor, km/l, custo/km e situação. Cada intervalo abre
  os abastecimentos que somou (rastreabilidade).

## API

`GET /portal-gestor/gestao-veiculos/combustivel/dashboard`

| Parâmetro | |
|---|---|
| `de`, `ate` | `AAAA-MM-DD` (Brasília). Período inválido ou maior que 2 anos → 400 `PERIODO_INVALIDO` |
| `granularidade` | `dia` \| `semana` (padrão) \| `mes`. Período longo demais para o agrupamento sobe para o próximo |
| `veiculos` | ids separados por vírgula (até 200) |
| `placa`, `motoristaId`, `combustivel` | opcionais |

A resposta traz:
- `periodo` e `periodoAnterior`;
- `situacao` (`CALCULADO` | `AGUARDANDO`);
- `resumo`, `anterior` e `variacao`;
- `serie` (um ponto por dia, semana ou mês);
- `porVeiculo`;
- `intervalos`, só com um único veículo;
- `familiasForaDoConsumo`.

Isolamento: só os veículos do cliente logado (`vehicleWhere`). O veículo de outro cliente some do resultado.

## Testes

```bash
npx ts-node --transpile-only src/gestaoVeiculos/consumo.test.ts
GESTAO_VEICULOS_TEST_DB=1 DATABASE_URL=... npx ts-node --transpile-only src/gestaoVeiculos/combustivel.dashboard.test.ts
```

- `consumo.test.ts` (10, sem banco) cobre:
  - o exemplo da especificação;
  - a referência;
  - intervalos encadeados e a média ponderada;
  - a ordem pela data;
  - KM decrescente, distância zero e consumo implausível;
  - famílias e Arla;
  - os baldes no fuso de Brasília;
  - o período.
- `combustivel.dashboard.test.ts` (12) cobre:
  - indicadores e período anterior;
  - séries por dia, semana e mês;
  - comparativo e situação;
  - análise individual;
  - filtros de motorista, combustível, placa e veículos;
  - 400, isolamento e 401.
