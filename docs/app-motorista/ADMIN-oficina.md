# App Motorista — Acesso do administrador da oficina

O administrador da oficina entra no app com o **próprio CPF** e a **mesma senha do sistema web**, escolhe um **cliente** e vê **todos os caminhões em uso** desse cliente, sem precisar de vínculo. Ele pode fazer o checklist como um motorista; o registro fica no nome dele (`userId`), não de um motorista.

## Como liberar

1. No sistema da oficina, abra **Usuários**. O ícone de celular aparece nos usuários com nível **Administrador**.
2. Informe o **CPF** e clique em **Liberar acesso**. Não há senha provisória.
3. No app, o administrador entra com o CPF e a **senha que usa no sistema web**.
4. Pelo mesmo modal é possível **trocar o CPF** e **bloquear/liberar** o acesso. As duas ações desconectam o administrador de todos os aparelhos.

## Senha (a mesma do sistema web)

- **Uma senha só:** o app confere a senha do usuário web (`users.password`). A coluna `app_admin_credentials.senha_hash` não é mais usada.
- **Troca no web:** encerra as sessões do app. A versão do token do app é a soma da versão da credencial do app com a do usuário web (`versaoTokenAdmin`).
- **Troca no app** (`/conta/senha`): troca a senha do sistema web e encerra as sessões do web e dos outros aparelhos.
- **Senha inicial do web pendente** (`mustChangePassword`): o app recusa o login com `403 WEB_PASSWORD_CHANGE` e pede para definir a senha no web primeiro.
- **Esqueci minha senha:** avisa os outros administradores para redefinir a senha dele em Usuários.

Regras:
- Só um administrador **ativo**, com nível **Administrador**, da **própria oficina** pode liberar o acesso, e só para usuários que também são administradores.
- O CPF é único entre os administradores (409 `CPF_IN_USE`).
- O acesso é revalidado **a cada requisição**. Se o usuário perder o nível Administrador, for inativado ou passar a ser gestor de um cliente, o app encerra a sessão (403 `ADMIN_REVOKED`).

## No app

1. **Login:** mesmo login do motorista. Se o CPF também for de um motorista, o app pergunta como entrar: "Administrador da oficina" ou a empresa do motorista.
2. **Escolha o cliente:** lista os clientes **ativos da oficina**, com busca por nome ou CNPJ e a quantidade de caminhões em uso.
3. **Escolha o caminhão:** todos os caminhões do cliente, exceto `INATIVO` e `VENDIDO`. Há busca por placa, frota ou modelo quando o cliente tem mais de 6 caminhões.
4. **KM e tela inicial:** iguais às do motorista. A tela inicial mostra o cliente, com o botão **Trocar cliente**.

A escolha do cliente fica **na sessão do servidor** (`app_admin_sessions.client_id`), não no aparelho. Se o cliente for inativado, o app volta para a escolha de cliente.

## Banco

Migrações `20261203120000_app_admin_oficina` (idempotente) e `20261206120000_app_admin_senha_web`, que torna `senha_hash` opcional e limpa as senhas próprias do app:

| Tabela | Conteúdo |
|---|---|
| `app_admin_credentials` | `user_id` (PK), `cpf` (único, só dígitos), hash da senha (sem uso), troca obrigatória (sem uso), ativo, versão do token, último acesso, quem liberou |
| `app_admin_sessions` | sessão de cada aparelho: hash do refresh token, `client_id` escolhido, expiração, revogação |

As tabelas do motorista (`fleet_driver_*`) não mudam.

## API

App (`/app-motorista`, token do app):

| Método | Rota | Uso |
|---|---|---|
| POST | `/auth/login` | mesmo login, com a senha do sistema web; responde `motorista.tipo = 'ADMIN'` e `empresa: null` até escolher o cliente. Com dois perfis: `409 SELECT_EMPRESA` com `perfil` em cada opção; reenviar com `clientId: 'ADMIN'` ou o `clientId` do motorista |
| GET | `/admin/clientes?busca=` | clientes ativos da oficina, com `caminhoes` (em uso) |
| PUT | `/admin/cliente` | `{ clientId }`: escolhe o cliente da sessão e devolve o perfil |
| GET | `/veiculos`, `/veiculos/:id` | para o administrador, todos os caminhões em uso do cliente escolhido; sem cliente → `409 CLIENTE_NAO_SELECIONADO` |
| | `/auth/refresh`, `/auth/logout`, `/me`, `/conta/senha`, `/auth/recuperar-senha` | funcionam para os dois perfis. Para o administrador, `/conta/senha` troca a senha do web e "Esqueci minha senha" avisa os **outros** administradores da oficina. `/auth/definir-senha` é só do motorista |

Sistema da oficina (token do usuário da oficina, nível Administrador):

| Método | Rota | Uso |
|---|---|---|
| GET | `/users/:id/acesso-app` | situação, CPF, último acesso, aparelhos conectados |
| POST | `/users/:id/acesso-app` | `{ cpf }`: libera o acesso ou troca o CPF (sem senha) |
| PUT | `/users/:id/acesso-app/status` | `{ ativo: boolean }` |

Para as próximas fases: `getDriverScope(req)` devolve `tipo: 'MOTORISTA' | 'ADMIN'`, com `driverId` ou `userId`. O `buscarVeiculoAutorizado(scope, id)` já aplica a regra certa para cada perfil.

## Segurança

- **Tokens separados:** o token do app (`typ: app-admin`) não vale no sistema da oficina, e o token da oficina não vale no app.
- **Limite de tentativas e auditoria:** o mesmo limite por CPF do motorista. A auditoria (`app_auditoria` com `usuario_id`) registra `APP_LOGIN_ADMIN`, `APP_SENHA_ALTERADA`, `APP_ADMIN_CLIENTE` (cliente escolhido), `APP_LOGOUT` e `APP_ADMIN_ACESSO_CRIADO/REDEFINIDO/LIBERADO/BLOQUEADO`.
- **Isolamento:** um cliente de outra oficina ou inativo nunca pode ser escolhido (404). Caminhões de outro cliente respondem 404.

## Testes

```bash
cd backend
APP_MOTORISTA_TEST_DB=1 DATABASE_URL=postgresql://USUARIO@localhost:5432/banco_de_teste npx ts-node --transpile-only src/appMotorista/appMotorista.admin.test.ts
```

- **Backend:** 24 cenários, incluindo a senha compartilhada com o web. As Fases 2 (29) e 3 (16), o isolamento do portal (41), a manutenção (13) e a segurança (10 + 6) continuam passando.
- **App:** 24 testes (`cd mobile && npm test`).
