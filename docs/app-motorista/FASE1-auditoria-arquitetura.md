# App Motorista (Checklist de Caminhões) — Fase 1: Auditoria e Arquitetura

> Data: 30/11/2026 · Escopo: auditoria da Plataforma Suzano IT (repositório `PlataformaOficina`) e definição da arquitetura do aplicativo Android. **Nenhum código foi escrito nesta fase.**

---

## 1. O que existe hoje (auditoria)

### 1.1 Stack e implantação

| Camada | Tecnologia | Observação |
|---|---|---|
| Backend | Node 22 · Express 5 · TypeScript · Zod 4 | Um único serviço (`backend/src/server.ts`), porta 3333/8080 |
| ORM / Banco | Prisma 5 · PostgreSQL | `backend/prisma/schema.prisma` (≈110 modelos), migrations SQL manuais |
| Web | React 19 · Vite 8 · Tailwind · Zustand · Axios | Servido pelo próprio Express (`frontend/dist`) |
| Arquivos | Storage S3-compatível (`t3.storageapi.dev`) via `@aws-sdk/client-s3` | `S3Service` com upload, presigned URL e pasta por cliente |
| Deploy | Railway (`railpack.json` / `Dockerfile`) | Pré-deploy: `prisma migrate deploy` |

### 1.2 Multi-tenancy e cadastros relevantes

```
Company (oficina = tenant)
 └── Client (cliente PJ / dono da frota)
      ├── User  (clientId preenchido → Gestor de Frota, role GESTOR_FROTA, login por CNPJ)
      ├── Vehicle (placa, marca, modelo, frota, kmAtual, status)
      ├── FleetDriver (motorista: nome, cpf, cnh, validadeCnh, status, vehicleId?)
      ├── SolicitacaoOrcamento → Quote (orçamento) → OrdemServico
      └── PortalNotificacao (notificações in-app por usuário)
```

- **Motoristas já existem** (`FleetDriver`, tabela `fleet_drivers`), cadastrados pelo gestor no Portal do Gestor (`/portal-gestor/motoristas`, tela `PortalMotoristas.tsx`). CPF único **por cliente** (`@@unique([clientId, cpf])`).
- **Vínculo motorista ↔ caminhão já existe, mas é 1:1 opcional** (`FleetDriver.vehicleId`). O requisito pede "pelo menos um" (N:N).
- **Motorista não tem login**: não há senha, sessão nem token para `FleetDriver`.
- **Não existe nada de checklist / inspeção / ocorrência** no backend nem no frontend.
- **Fluxo de manutenção existe e deve ser reaproveitado**: `SolicitacaoOrcamento` (gestor solicita) → oficina vincula um `Quote` (peças e serviços) → cliente aprova → `OrdemServico` com KM (`backend/src/manutencao/manutencao.service.ts`). Já gera histórico e notificações.

### 1.3 Autenticação

- JWT (`jsonwebtoken`) assinado com `JWT_SECRET`; `signUserToken` inclui `tv` (tokenVersion) → troca de senha/bloqueio revoga sessões (`backend/src/lib/security/session.ts`).
- `authMiddleware` (`backend/src/routes.ts:55`) busca o `User` a cada requisição; usuário com `clientId` só acessa `/portal-gestor/*`.
- Rate limit de login por IP e por conta, em memória (`loginRateLimiter.ts`).
- bcrypt, Helmet, CORS restrito (apps móveis não enviam `Origin` → já aceitos), redação de segredos nos logs.
- Login do portal: CNPJ + senha, senha inicial padrão com troca obrigatória, seleção de oficina quando o CNPJ existe em mais de um tenant (HTTP 409 `SELECT_WORKSHOP`). **Esse padrão será replicado para o motorista com CPF.**
- **Recuperação de senha não está implementada** (`AuthController.forgotPassword`/`resetPassword` são simulados).

### 1.4 Testes

- Não há test runner configurado (`"test": "echo ... && exit 1"`).
- Existem testes em scripts `ts-node` com `assert` contra um banco de teste (ex.: `manutencao.flow.test.ts`, `portalGestor.isolation.test.ts`, executados com `PORTAL_GESTOR_TEST_DB=1 DATABASE_URL=...`). Vamos seguir o mesmo padrão no backend.

### 1.5 Riscos encontrados (pré-existentes) que afetam o projeto

| # | Risco | Impacto no app | Recomendação |
|---|---|---|---|
| R1 | `backend/package.json` → `"start": "prisma db push --accept-data-loss && node dist/server.js"` | A cada start, o banco é forçado ao schema e **pode descartar dados**. Com novas tabelas de inspeção isso é perigoso. | Trocar por `node dist/server.js` (as migrations já rodam no pré-deploy). Fazer antes da Fase 2, em PR separado. |
| R2 | `AuditLogger` só escreve no console | Requisitos de auditoria/LGPD (registro de acesso, assinatura) não ficam persistidos | Criar tabela de auditoria do app (ver §4). |
| R3 | `listDrivers` devolve todos os campos do motorista (`...d`) | Se a senha fosse gravada em `fleet_drivers`, o hash vazaria para o portal | Credenciais em **tabela separada**. |
| R4 | Vínculo 1:1 (`FleetDriver.vehicleId`) | Não atende "um ou mais caminhões" | Tabela N:N, migrando os vínculos atuais. |
| R5 | Recuperação de senha simulada | "Recuperar senha" não funcionaria | Redefinição pelo gestor (padrão já usado no portal) + aviso ao gestor. |
| R6 | Sem push notifications | Notificações só in-app web | Firebase Cloud Messaging (FCM) para o app. |

---

## 2. Escolha da tecnologia

| Critério | **React Native + Expo** | Flutter | Kotlin nativo |
|---|---|---|---|
| Linguagem do time | **TypeScript/React (igual ao projeto)** | Dart (nova) | Kotlin (nova) |
| Reuso | Tipos, schemas Zod e regras de validação de CPF compartilhados | Nenhum | Nenhum |
| Câmera, galeria, armazenamento seguro, SQLite, push | `expo-camera`, `expo-image-picker`, `expo-secure-store` (Android Keystore), `expo-sqlite`, `expo-notifications` (FCM) | Equivalentes | Equivalentes |
| APK de homologação / AAB Google Play | `expo prebuild` + Gradle local **ou** EAS Build | Sim | Sim |
| Justificativa para nativo | — | — | Não há requisito de hardware/performance que justifique |

**Decisão recomendada: React Native com Expo (TypeScript), app nativo instalável (não é PWA/webview).**
O ambiente local já tem Android SDK e `adb`; falta apenas **JDK 17** (o instalado é Java 24, incompatível com o Gradle do Android) — ou usar EAS Build na nuvem.

---

## 3. Arquitetura proposta

```
┌──────────────── App Android (Expo / RN) ────────────────┐
│ Telas: Login · Seleção de caminhão · Início ·            │
│        Checklist (wizard por categoria) · Retorno ·      │
│        Assinatura · Histórico · Minhas ocorrências       │
│                                                          │
│ SecureStore (tokens)   SQLite (cache + rascunhos + fila) │
│ Arquivos locais (fotos) → Fila de sincronização (outbox) │
└──────────────┬───────────────────────────────────────────┘
               │ HTTPS · Bearer (token de motorista)
┌──────────────▼──────────── Backend existente ────────────┐
│ NOVO módulo  backend/src/appMotorista/                   │
│   /app-motorista/auth/*      driverAuthMiddleware        │
│   /app-motorista/*           (escopo: motorista+cliente+ │
│                               oficina, vínculo validado) │
│ Portal do Gestor  /portal-gestor/inspecoes|ocorrencias|  │
│                   vinculos  (extensão das rotas atuais)  │
│ Oficina           /oficina/ocorrencias (extensão)        │
│ Reuso: SolicitacaoOrcamento → Quote → OrdemServico,      │
│        PortalNotificacao, S3Service, rate limiter, JWT   │
└──────────────┬───────────────────────────────────────────┘
               │
        PostgreSQL (mesmo banco)      Storage S3 (bucket privado)
                                      Firebase Cloud Messaging
```

**Princípio central: o app só coleta dados. Toda regra (resultado, gravidade, bloqueio, liberação) é decidida no backend.**

### 3.1 Autenticação do motorista

- Login `POST /app-motorista/auth/login { cpf, senha, companyId? }`: CPF validado (dígitos verificadores) no app e no backend; busca `FleetDriver` ativo por CPF; se o CPF existir em mais de um cliente/oficina → 409 com a lista para escolha (mesmo padrão do portal).
- Senha individual (bcrypt), definida a partir de uma **senha provisória gerada pelo gestor** no Portal, com troca obrigatória no 1º acesso. CPF nunca é senha (validação explícita).
- Bloqueio: motorista `INATIVO`, cliente `INATIVO` ou acesso desativado → 403. Rate limit reaproveitado (`authRateLimit('cpf')`).
- Tokens: **access token curto (1h) com `typ: 'driver'`** + **refresh token rotativo (30 dias)** guardado como hash em tabela de sessões → permite "encerrar sessão" e revogação remota pelo gestor. O `authMiddleware` atual não aceita esse token (o `id` não é de `User`) e o novo middleware rejeita qualquer token sem `typ: 'driver'`.
- Registro de acesso em tabela de auditoria (login, falha, logout, dispositivo, IP).
- "Recuperar senha": envia ao gestor uma notificação "Motorista X pediu redefinição" (resposta genérica, sem revelar se o CPF existe). O gestor redefine no Portal.

### 3.2 Vínculo motorista ↔ caminhão

- Nova tabela N:N `fleet_driver_vehicles`; migration copia os vínculos atuais de `fleet_drivers.vehicle_id`. O campo antigo continua existindo (compatibilidade) até a tela do portal migrar.
- Portal do Gestor (`PortalMotoristas.tsx`): seleção múltipla de caminhões + botão "Gerar/redefinir acesso ao app".
- App: `GET /app-motorista/veiculos` devolve **somente** veículos vinculados e ativos (placa, marca, modelo, frota, kmAtual, situação). Sem vínculo → mensagem exigida e checklist bloqueado.
- **Toda escrita revalida o vínculo no backend** (não confia no app).

### 3.3 Checklist configurável (gravidade definida pelo administrador)

- Modelo de checklist (`checklist_modelos` + `checklist_modelo_itens`) por oficina, com sobrescrita opcional por cliente; tipo `PRE_VIAGEM` / `RETORNO`; **versionado** (inspeção guarda a versão usada).
- Cada item define: categoria (A–F do requisito), descrição, **gravidade padrão (Crítica/Alta/Média/Baixa)**, **impeditivo (sim/não)**, foto obrigatória quando NÃO OK, aplicabilidade ("quando exigido/aplicável").
- Um modelo-padrão com todos os itens do requisito é criado por seed para cada oficina.
- O motorista responde OK / NÃO OK / NÃO SE APLICA; em NÃO OK: descrição, ≥1 foto, data/hora. **A gravidade vem do item; o motorista não a escolhe.** Gestor/oficina pode reclassificar na avaliação (com histórico).

### 3.4 Status e bloqueio de liberação (máquina de estados no servidor)

```
EM_PREENCHIMENTO (só no aparelho)
      │ envio + assinatura
      ▼
 servidor avalia ──► APROVADO               (sem NÃO OK, ou só itens não impeditivos e política permite)
                 ──► AGUARDANDO_AVALIACAO   (NÃO OK não impeditivo e política exige avaliação do gestor)
                 ──► REPROVADO              (≥1 item impeditivo NÃO OK)
REPROVADO ──(ocorrência enviada à oficina)──► AGUARDANDO_MANUTENCAO
AGUARDANDO_MANUTENCAO ──(todas as ocorrências impeditivas resolvidas)──► liberação (nova inspeção ou aprovação do gestor, conforme política)
```

- Inspeção finalizada é **imutável** (backend rejeita alteração; correções só por nova inspeção).
- Situação do veículo ("Liberado / Bloqueado / Em manutenção") é **calculada** a partir de ocorrências impeditivas abertas — não é um campo que o app grava.
- Política por cliente (`checklist_politicas`): permitir foto da galeria, auto-aprovação sem falhas, exigir confirmação do servidor para liberar, validade do checklist (horas).

### 3.5 Checklist de retorno

- Tipo `RETORNO`, ligado à inspeção de saída (`inspecao_saida_id`). Campos extras: KM de chegada (≥ KM de saída), combustível, condição geral, observações.
- Comparação feita no backend: itens OK na saída e NÃO OK no retorno = **nova avaliação/avaria**, marcada na ocorrência e exibida ao gestor.
- KM de chegada atualiza `Vehicle.kmAtual` (somente se maior) e gera `VehicleEvent` tipo `KM` — reaproveita o histórico existente.

### 3.6 Fotos

- Captura pela câmera; galeria somente se a política permitir. Compressão no aparelho (~1600 px, JPEG) e hash SHA-256.
- Upload via backend (`multipart`) → `S3Service`, bucket privado, chave `clientes/<pasta do cliente>/inspecoes/<inspecaoId>/<fotoId>.jpg`. Visualização apenas por URL pré-assinada de curta duração, sempre após checar o escopo.
- Cada foto liga-se a oficina, cliente, veículo, motorista, inspeção e item (resposta).

### 3.7 Assinatura eletrônica

- Tela de resumo → motorista confirma com **reautenticação (senha ou PIN do app)** e aceite do texto de declaração.
- Gravado: motorista, CPF, data/hora do aparelho e do servidor, resultado, versão do modelo, **hash SHA-256 do conteúdo da inspeção**, dispositivo. (Assinatura eletrônica simples, Lei 14.063/2020; o hash permite provar que o conteúdo não mudou.)

### 3.8 Funcionamento offline

- SQLite local: veículos vinculados, modelo de checklist, últimas inspeções, ocorrências.
- Inspeção nasce com **UUID gerado no aparelho** (chave de idempotência). Rascunho salvo a cada resposta.
- Fila de envio (outbox): 1) inspeção (`PUT /app-motorista/inspecoes/:uuid` — upsert idempotente), 2) cada foto (`PUT .../fotos/:fotoUuid`), 3) `POST .../finalizar`. Reenvio com backoff; servidor responde a mesma coisa para envio repetido → sem duplicidade.
- Conflitos: servidor é a fonte de verdade. Se o vínculo foi removido, o modelo mudou ou a KM é inválida, o servidor rejeita com código e o app mostra "Rejeitada — procure o gestor" mantendo os dados.
- Indicador de status por inspeção: *Rascunho · Aguardando envio · Enviando · Enviada · Rejeitada*.
- **Inspeção offline nunca libera a viagem**: o app mostra "Pendente de confirmação do servidor" até receber o status do backend (salvo se a política da empresa disser o contrário).

### 3.9 Portal do Cliente (Gestor de Frota) — extensões

- Novas telas: Inspeções (filtros por veículo, motorista, status, período), detalhe com fotos e assinatura, Ocorrências, Veículos aprovados/reprovados, histórico de KM.
- Ações: avaliar inspeção (aprovar/reprovar), reclassificar gravidade, **"Enviar para manutenção"** = cria `SolicitacaoOrcamento` existente já com veículo, KM e descrição da ocorrência.
- Gestão de vínculos e acesso do motorista ao app.

### 3.10 Portal da Oficina — extensões

- Lista de ocorrências dos clientes da oficina (com fotos), diagnóstico, vincular a solicitação/orçamento/OS existentes (peças e serviços continuam no `Quote`), registrar reparo e resolver a ocorrência.
- Resolver todas as ocorrências impeditivas → veículo volta a "Liberado" → notificação ao motorista e ao gestor.

### 3.11 Notificações

- In-app: reaproveita `PortalNotificacao` para gestor e oficina.
- Push para o motorista: FCM via `expo-notifications`; tokens de dispositivo em `driver_devices`. Eventos: aprovado, reprovado, falha crítica, manutenção pendente, veículo liberado.
- Envio pelo backend com a API HTTP v1 do FCM (conta de serviço em variável de ambiente).

### 3.12 Segurança e LGPD

- HTTPS obrigatório; tokens no SecureStore (Android Keystore); sem dados sensíveis em logs (redação já existe).
- Escopo em todas as consultas: `companyId` + `clientId` + `driverId` + vínculo ativo (mesmo modelo de `portalGestor.scope.ts`), 404 para recursos fora do escopo.
- Fotos privadas, URL temporária; CPF exibido mascarado fora do próprio cadastro.
- Auditoria persistida (acessos, envio, assinatura, avaliação, reclassificação, resolução).
- LGPD: finalidade (segurança veicular e obrigação legal), retenção configurável das fotos, exclusão/anonimização do motorista desligado sem apagar o histórico da inspeção.

---

## 4. Banco de dados — somente o que falta

Nada é duplicado: motoristas (`fleet_drivers`), clientes, veículos, solicitações, orçamentos e OS continuam onde estão. Novas tabelas (migrations SQL no padrão atual, `snake_case`):

| Tabela | Finalidade |
|---|---|
| `fleet_driver_vehicles` | Vínculo N:N motorista ↔ caminhão (migra `fleet_drivers.vehicle_id`) |
| `fleet_driver_credentials` | Hash da senha, troca obrigatória, `token_version`, último acesso (separada para não vazar no portal) |
| `fleet_driver_sessions` | Refresh tokens (hash), dispositivo, revogação |
| `fleet_driver_devices` | Tokens FCM |
| `app_auditoria` | Trilha de auditoria persistida do app e das avaliações |
| `checklist_politicas` | Política de liberação por cliente |
| `checklist_modelos` / `checklist_modelo_itens` | Modelo versionado, categorias, gravidade, impeditivo |
| `inspecoes` | Cabeçalho: tipo, veículo, motorista, KM, combustível, status, resultado, assinatura (hash), datas aparelho/servidor, `inspecao_saida_id` |
| `inspecao_respostas` | Resposta por item, descrição, gravidade efetiva (snapshot) |
| `inspecao_fotos` | Foto: chave no storage, hash, origem câmera/galeria, data de captura |
| `ocorrencias` / `ocorrencia_historico` | Irregularidade, status (ABERTA → EM_DIAGNOSTICO → EM_REPARO → RESOLVIDA), `solicitacao_id` → `solicitacoes_orcamento` |

---

## 5. Estrutura no repositório

```
PlataformaOficina/
├── backend/src/appMotorista/        # NOVO: auth, scope, controllers, services, testes
├── backend/src/checklist/           # NOVO: modelos, avaliação, ocorrências (usado por app, portal e oficina)
├── backend/prisma/migrations/2026120x_*  # NOVAS migrations
├── frontend/src/pages/portalGestor/ # + PortalInspecoes, PortalOcorrencias (+ vínculo N:N em PortalMotoristas)
├── frontend/src/pages/oficina/      # + Ocorrencias
├── mobile/                          # NOVO: app Expo (TypeScript)
│   ├── app/            (telas, expo-router)
│   ├── src/api|db|sync|auth|components
│   ├── app.config.ts   (ambientes homolog/prod, package id, versões)
│   └── eas.json        (perfis preview=APK, production=AAB)
└── docs/app-motorista/              # este documento, instalação, geração de APK, manual do motorista
```

---

## 6. Plano por fases (cada fase entrega algo testável)

| Fase | Entrega | Como será verificado |
|---|---|---|
| 0 (pré) | Corrigir R1 (`db push --accept-data-loss`) | Deploy em homologação sem alteração de schema no start |
| 2 | Migrations de credenciais/sessões/auditoria; login CPF, troca de senha, refresh, logout; geração de acesso no Portal | Testes de integração: CPF inválido, inativo, CPF como senha, multi-cliente, revogação, rate limit, isolamento |
| 3 | Vínculo N:N + migração dos dados; `GET /app-motorista/veiculos`; UI de vínculo no portal | Motorista só vê veículos vinculados; sem vínculo → bloqueio |
| 4 | Projeto `mobile/`: login, seleção de caminhão, KM, tela inicial, logout; APK debug | APK instalado em emulador/aparelho autenticando contra homologação |
| 5 | Modelos de checklist + seed; envio de pré-viagem; avaliação e status no servidor | Testes de regra (impeditivo → reprovado; imutabilidade) + fluxo no app |
| 6 | Retorno, comparação saída × retorno, KM de chegada | Testes de comparação e de KM |
| 7 | Câmera/galeria, upload, assinatura com hash | Fotos no storage e visíveis só no escopo certo |
| 8 | SQLite, outbox, idempotência, conflitos, indicador de sincronização | Teste em modo avião + reenvio duplicado sem duplicar |
| 9 | Telas de inspeções/ocorrências no Portal do Gestor + "Enviar para manutenção" | Teste de isolamento entre clientes (padrão `portalGestor.isolation.test.ts`) |
| 10 | Ocorrências na oficina, vínculo com solicitação/OS, resolução e liberação; push FCM | Fluxo completo ocorrência → OS → liberação → push |
| 11 | Testes do app (Jest + React Native Testing Library), APK de homologação, AAB, docs e manual | Build assinado gerado e instalado; checklist de aceite do item 21 |

Critério de conclusão (item 21): app compilando, autenticando, listando veículos, registrando inspeções e sincronizando com o backend real de **homologação**.

---

## 7. Decisões que dependem de você

1. **Tecnologia**: confirmar React Native + Expo.
2. **Ambiente de homologação**: o APK de homologação precisa de um backend + banco de homologação (ex.: ambiente "staging" no Railway). Existe? Se não, criar antes da Fase 4.
3. **Recuperação de senha**: redefinição pelo gestor (recomendado, já é o padrão do portal) ou também e-mail/SMS?
4. **Política padrão de liberação**: sem falhas = aprovado automaticamente? NÃO OK não impeditivo exige avaliação do gestor?
5. **Firebase**: alguém da Suzano IT precisa criar o projeto Firebase e a conta Google Play Console (contas e termos são da empresa).
6. **Correção R1** em PR separado antes de qualquer migration nova.
