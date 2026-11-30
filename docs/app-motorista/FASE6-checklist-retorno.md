# App Motorista — Fase 6: Checklist de retorno

O checklist de retorno encerra a viagem. O servidor compara as respostas com o checklist de saída e aponta as **avarias novas**.

## Viagem

- **Abertura:** um checklist pré-viagem **aprovado** (ou aguardando avaliação) abre a viagem do caminhão.
- **Encerramento:** o checklist de retorno encerra a viagem. Cada saída tem no máximo um retorno.
- **Quem pode encerrar:** qualquer pessoa autorizada no caminhão, ou seja, um motorista vinculado ou o administrador da oficina com o cliente escolhido. Quem volta não precisa ser quem saiu.
- **Saída reprovada** não abre viagem, porque o caminhão não pode sair.
- **Depois do retorno**, a próxima viagem exige um novo pré-viagem. O caminhão deixa de aparecer como "Liberado".

## No app

**Tela inicial → CHECKLIST DE RETORNO.** O botão fica habilitado só com viagem aberta e mostra a data e o KM de saída.

1. **Chegada:**
   - **quilometragem de chegada:** não pode ser menor que a de saída; o app mostra quantos km foram rodados;
   - **combustível:** Reserva, 1/4, 1/2, 3/4 ou Cheio;
   - **condição geral:** Boa, Regular ou Ruim.
2. **Itens por categoria**, com as mesmas regras do pré-viagem: OK, NÃO OK com descrição, N/A onde a oficina permite.
3. **Revisar e enviar:** mostra os dados de chegada, a prévia do resultado e a declaração.
4. **Resultado:**
   - dados da viagem: saída (data, KM e quem fez), chegada, km rodados, combustível e condição geral;
   - **"Avarias novas nesta viagem"**, em destaque;
   - "Problemas que já existiam na saída".

O rascunho do retorno é salvo separado do rascunho do pré-viagem. Depois do envio, o KM de chegada passa a ser o KM do caminhão no aparelho. O **histórico** identifica cada checklist como "Pré-viagem" ou "Retorno" e mostra as avarias novas.

## Comparação saída × retorno (no servidor)

Cada item do retorno é comparado com o item **de mesmo nome** na saída. O nome é comparado sem diferenciar acentos, maiúsculas ou espaços.

| Retorno | Saída | Resultado |
|---|---|---|
| NÃO OK | OK ou N/A | **Avaria nova** |
| NÃO OK | item não avaliado na saída | **Avaria nova** |
| NÃO OK | NÃO OK | já existia (não é nova) |
| OK / N/A | qualquer | — |

- **Onde fica gravado:**
  - cada resposta guarda `respostaSaida` e `novaAvaria`;
  - a inspeção guarda `totalNovasAvarias`;
  - a ocorrência criada para cada NÃO OK guarda `novaAvaria`.
- **Resultado do retorno:** segue a mesma regra do pré-viagem. Um NÃO OK em item impeditivo deixa o retorno **REPROVADO** e **bloqueia o caminhão** até a oficina resolver, impedindo a próxima saída.
- **KM:** o KM de chegada atualiza o `kmAtual` do veículo (só para cima) e gera o evento `KM` "checklist de retorno".

## Checklist de retorno padrão

São 21 itens, configuráveis pela oficina:
- **A. Inspeção externa:** pneus, rodas, avarias na lataria e cabine, para-brisa, retrovisores, faróis, lanternas, para-choques, vazamentos;
- **B. Mecânica:** problemas mecânicos (motor e câmbio), freios, direção, sistema pneumático;
- **D. Cabine:** painel, luzes de advertência;
- **F. Implemento e carga:** carroceria, portas e travas, engate, quinta roda, conexões pneumáticas e elétricas.

Os itens com o mesmo nome do pré-viagem entram na comparação. As fotos entram na Fase 7.

## Sistema da oficina

**Configurações → App Motorista** passou a ter três abas: **Pré-viagem**, **Retorno** e **Falhas abertas**.
- **Retorno:** os itens do checklist de retorno, editados como os do pré-viagem e com versão própria.
- **Falhas abertas:** cada falha mostra se veio do pré-viagem ou do retorno. As avarias novas aparecem com o selo **"Avaria nova na viagem"**.

## Banco

Migração `20261205120000_app_motorista_retorno` (idempotente):

| Tabela | Colunas novas |
|---|---|
| `inspecoes` | `inspecao_saida_id` (único, FK para a saída), `combustivel`, `condicao_geral`, `total_novas_avarias` |
| `inspecao_respostas` | `nova_avaria`, `resposta_saida` |
| `ocorrencias` | `nova_avaria` |

## API

| Método | Rota | Mudança |
|---|---|---|
| GET | `/app-motorista/checklist/modelo?tipo=RETORNO` | modelo de retorno |
| POST | `/app-motorista/inspecoes` | `tipo: 'RETORNO'` + `combustivel` + `condicaoGeral` obrigatórios. Sem viagem aberta (ou já encerrada) → `409 SEM_VIAGEM_ABERTA`. KM menor que a saída → `422 KM_MENOR` |
| GET | `/app-motorista/inspecoes/:id` | traz `saida`, `retorno`, `kmRodados`, `combustivel`, `condicaoGeral`, `totalNovasAvarias` e, por resposta, `novaAvaria` e `respostaSaida` |
| GET | `/app-motorista/veiculos[/:id]` | traz `viagemAberta { inspecaoSaidaId, kmSaida, saidaEm, autor }`; `ultimoChecklist.tipo` |
| GET / PUT | `/checklist-app/modelo?tipo=RETORNO` | modelo de retorno na oficina |

## Testes

```bash
cd backend
APP_MOTORISTA_TEST_DB=1 DATABASE_URL=postgresql://USUARIO@localhost:5432/banco_de_teste npx ts-node --transpile-only src/appMotorista/appMotorista.retorno.test.ts
```

- **Backend:** 12 cenários novos. As fases anteriores (29 + 16 + 22 + 24), o portal (41), a manutenção (13) e a segurança (10 + 6) continuam passando.
- **App:** 31 testes, incluindo os dados de chegada e a montagem do envio do retorno.
