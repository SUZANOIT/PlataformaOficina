# App Motorista — Acesso do administrador da oficina

O administrador da oficina entra no app com o **próprio CPF**, escolhe um **cliente** e vê **todos os caminhões em uso** desse cliente, sem precisar de vínculo. Ele pode fazer o checklist como um motorista; o registro fica no nome dele (`userId`), não de um motorista.

## Como liberar

1. No sistema da oficina, abra **Usuários**. O ícone de celular aparece nos usuários com nível **Administrador**.
2. Informe o **CPF** e clique em **Liberar acesso e gerar senha**. A senha provisória (ex.: `K7QM-4TZ9`) aparece **uma única vez**.
3. No app, o administrador entra com CPF + senha provisória e cria a senha pessoal (mesmas regras do motorista).
4. Pelo mesmo modal é possível **gerar nova senha** (pode trocar o CPF) e **bloquear/liberar**. As duas ações desconectam o administrador de todos os aparelhos.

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

Migração `20261203120000_app_admin_oficina` (idempotente):

| Tabela | Conteúdo |
|---|---|
| `app_admin_credentials` | `user_id` (PK), `cpf` (único, só dígitos), hash da senha, troca obrigatória, ativo, versão do token, último acesso, quem liberou |
| `app_admin_sessions` | sessão de cada aparelho: hash do refresh token, `client_id` escolhido, expiração, revogação |

As tabelas do motorista (`fleet_driver_*`) não mudam.

## API

App (`/app-motorista`, token do app):

| Método | Rota | Uso |
|---|---|---|
| POST | `/auth/login` | mesmo login; responde `motorista.tipo = 'ADMIN'` e `empresa: null` até escolher o cliente. Com dois perfis: `409 SELECT_EMPRESA` com `perfil` em cada opção; reenviar com `clientId: 'ADMIN'` ou o `clientId` do motorista |
| GET | `/admin/clientes?busca=` | clientes ativos da oficina, com `caminhoes` (em uso) |
| PUT | `/admin/cliente` | `{ clientId }`: escolhe o cliente da sessão e devolve o perfil |
| GET | `/veiculos`, `/veiculos/:id` | para o administrador, todos os caminhões em uso do cliente escolhido; sem cliente → `409 CLIENTE_NAO_SELECIONADO` |
| | `/auth/definir-senha`, `/auth/refresh`, `/auth/logout`, `/me`, `/conta/senha`, `/auth/recuperar-senha` | funcionam para os dois perfis. "Esqueci minha senha" do administrador avisa os **outros** administradores da oficina |

Sistema da oficina (token do usuário da oficina, nível Administrador):

| Método | Rota | Uso |
|---|---|---|
| GET | `/users/:id/acesso-app` | situação, CPF, último acesso, aparelhos conectados |
| POST | `/users/:id/acesso-app` | `{ cpf }`: libera/redefine e devolve `senhaProvisoria` |
| PUT | `/users/:id/acesso-app/status` | `{ ativo: boolean }` |

Para as próximas fases: `getDriverScope(req)` devolve `tipo: 'MOTORISTA' | 'ADMIN'`, com `driverId` ou `userId`. O `buscarVeiculoAutorizado(scope, id)` já aplica a regra certa para cada perfil.

## Segurança

- **Tokens separados:** o token do app (`typ: app-admin`) não vale no sistema da oficina, e o token da oficina não vale no app.
- **Limite de tentativas e auditoria:** o mesmo limite por CPF do motorista. A auditoria (`app_auditoria` com `usuario_id`) registra `APP_LOGIN_ADMIN`, `APP_SENHA_DEFINIDA`, `APP_ADMIN_CLIENTE` (cliente escolhido), `APP_LOGOUT` e `APP_ADMIN_ACESSO_CRIADO/REDEFINIDO/LIBERADO/BLOQUEADO`.
- **Isolamento:** um cliente de outra oficina ou inativo nunca pode ser escolhido (404). Caminhões de outro cliente respondem 404.

## Testes

```bash
cd backend
APP_MOTORISTA_TEST_DB=1 DATABASE_URL=postgresql://USUARIO@localhost:5432/banco_de_teste npx ts-node --transpile-only src/appMotorista/appMotorista.admin.test.ts
```

- **Backend:** 22 cenários novos. As Fases 2 (29) e 3 (16), o isolamento do portal (41), a manutenção (13) e a segurança (10 + 6) continuam passando.
- **App:** 24 testes (`cd mobile && npm test`).
