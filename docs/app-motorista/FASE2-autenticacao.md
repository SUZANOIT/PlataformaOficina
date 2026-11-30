# App Motorista — Fase 2: Autenticação do motorista

## Como funciona

1. O gestor cadastra o motorista em **Portal do Gestor → Motoristas** (como já era feito).
2. No ícone de celular da linha, o gestor clica em **Liberar acesso e gerar senha**. O portal mostra uma senha provisória (ex.: `RVF5-UMB5`) **uma única vez**.
3. No app, o motorista entra com **CPF + senha provisória** e precisa definir uma **senha pessoal**: 8 a 72 caracteres, com letras e números, e não pode conter o CPF.
4. A sessão usa um token de acesso de 1 hora, renovado com um refresh token rotativo de 30 dias guardado no aparelho.
5. Pelo mesmo modal, o gestor pode **gerar nova senha provisória** ou **bloquear/liberar** o acesso. As duas ações desconectam o motorista de todos os aparelhos.
6. **Esqueci a senha:** o app avisa o(s) gestor(es) da empresa por notificação no portal (no máximo 1 aviso a cada 15 minutos). A resposta ao app é sempre a mesma, exista ou não o CPF.

Bloqueiam o acesso (HTTP 403): acesso não liberado, motorista `INATIVO`, acesso bloqueado pelo gestor e empresa (cliente) inativa.
Essas regras são revalidadas **a cada requisição**, não só no login.

## API — `/app-motorista`

| Método | Rota | Auth | Corpo / Resposta |
|---|---|---|---|
| POST | `/auth/login` | — | `{ cpf, senha, clientId?, dispositivo? }` → `{ accessToken, refreshToken, expiresIn, refreshExpiraEm, motorista }` |
| | | | `403 REQUIRE_PASSWORD_CHANGE` + `tempToken` (15 min) quando a senha é provisória |
| | | | `409 SELECT_EMPRESA` + `empresas[]` quando o CPF tem acesso em mais de uma empresa; reenviar com `clientId` |
| POST | `/auth/definir-senha` | — | `{ tempToken, novaSenha, dispositivo? }` → mesmo retorno do login |
| POST | `/auth/refresh` | — | `{ refreshToken }` → novo par de tokens; o refresh anterior deixa de valer |
| POST | `/auth/recuperar-senha` | — | `{ cpf }` → resposta genérica |
| POST | `/auth/logout` | motorista | encerra a sessão do aparelho (204) |
| GET | `/me` | motorista | perfil (CPF mascarado, empresa, oficina) |
| POST | `/conta/senha` | motorista | `{ senhaAtual, novaSenha }` → novos tokens; encerra as outras sessões |

Códigos de erro (`code`): `INVALID_CPF`, `INVALID_CREDENTIALS`, `WEAK_PASSWORD` (422), `TOKEN_EXPIRED`, `TOKEN_REVOKED`, `REFRESH_INVALID`, `APP_ACCESS_MISSING`, `APP_ACCESS_BLOCKED`, `DRIVER_INACTIVE`, `CLIENT_BLOCKED`, `TOO_MANY_ATTEMPTS` (429).

Portal do Gestor (token do gestor):

| Método | Rota | Uso |
|---|---|---|
| GET | `/portal-gestor/motoristas/:id/acesso-app` | situação, último acesso, aparelhos conectados |
| POST | `/portal-gestor/motoristas/:id/acesso-app` | libera/redefine e devolve `senhaProvisoria` |
| PUT | `/portal-gestor/motoristas/:id/acesso-app/status` | `{ ativo: boolean }` |

## Segurança

- **Senha:** o hash fica em `fleet_driver_credentials`, fora de `fleet_drivers`, e a lista do portal nunca o devolve.
- **Refresh token:** guardado apenas como hash SHA-256 (`fleet_driver_sessions`).
- **Tokens separados:** o token do motorista (`typ: driver`) é recusado pelas rotas da oficina, do portal e do SaaS, e tokens desses sistemas são recusados no app.
- **Limite de tentativas próprio:** 5 falhas por CPF em 15 minutos; o teto por IP é maior porque frotas costumam sair pela mesma rede da operadora. Ajustável por `APP_MOTORISTA_RATE_LIMIT_CPF_MAX` / `APP_MOTORISTA_RATE_LIMIT_IP_MAX`.
- **Auditoria persistida** em `app_auditoria`: login (sucesso/falha/bloqueio), definição e troca de senha, logout, pedido de nova senha, liberação/bloqueio/redefinição pelo gestor. O CPF é gravado sempre mascarado.

## Testes

```bash
cd backend
APP_MOTORISTA_TEST_DB=1 DATABASE_URL=postgresql://USUARIO@localhost:5432/banco_de_teste npx ts-node --transpile-only src/appMotorista/appMotorista.auth.test.ts
```

São 29 cenários. Os testes já existentes (isolamento do portal, fluxo de manutenção e segurança) continuam passando.
