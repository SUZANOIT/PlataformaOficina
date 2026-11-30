# App Motorista — Fase 4: Aplicativo Android (base)

Primeira versão instalável do aplicativo: login, seleção do caminhão, quilometragem e tela inicial.
O checklist em si chega nas Fases 5 e 6. O acesso do administrador da oficina (escolhe o cliente e vê todos os caminhões) está em [ADMIN-oficina.md](ADMIN-oficina.md). O código fica em [`mobile/`](../../mobile/), e as instruções de instalação e build estão em [`mobile/README.md`](../../mobile/README.md).

## Tecnologia

- **Plataforma:** React Native 0.88 + Expo SDK 58 + TypeScript. É um app nativo instalável (APK/AAB), não uma página web.
- **Navegação:** Expo Router, com rotas protegidas. As telas internas só existem com sessão ativa.
- **Sessão:** tokens guardados no `expo-secure-store` (Android Keystore). O backup do app na nuvem está desligado (`allowBackup: false`).
- **Caminhão e KM:** a escolha fica no aparelho (AsyncStorage), separada por motorista. Não é autoridade: a lista de caminhões autorizados é consultada no servidor a cada abertura da tela inicial.
- **Permissões:** nenhuma além de internet. A câmera entra na Fase 7.

## Telas

| Tela | O que faz |
|---|---|
| **Login** | Logotipo Suzano IT, CPF com máscara e validação dos dígitos, senha com "mostrar senha", botão ENTRAR e "Esqueci minha senha". Avisa quando a sessão foi encerrada pelo gestor. |
| **Escolha a empresa** | Aparece quando o CPF tem acesso em mais de uma empresa. |
| **Criar sua senha** | Primeiro acesso com a senha provisória: senha pessoal com as mesmas regras do backend (8+ caracteres, letras e números, sem o CPF). |
| **Esqueci minha senha** | Avisa o gestor da frota, que gera uma nova senha provisória no Portal. |
| **Escolha o caminhão** | Só os caminhões vinculados pelo gestor, com placa, marca, modelo, nº da frota, situação e último KM. Sem vínculo, mostra a mensagem exigida e bloqueia o avanço. |
| **Quilometragem** | KM do painel; não aceita valor menor que o último registrado e pede confirmação se o salto for maior que 3.000 km. |
| **Início** | Caminhão selecionado, placa, quilometragem, situação e último checklist. Botões NOVO CHECKLIST, CHECKLIST DE RETORNO, HISTÓRICO e MINHAS OCORRÊNCIAS aparecem **desabilitados**, com o aviso de que chegam na próxima versão. |
| **Minha conta** | Dados do motorista e da empresa, ligar para a oficina, trocar caminhão e SAIR (encerra a sessão no servidor e apaga os tokens do aparelho). |

## Comportamento da sessão

- **Renovação:** o token de acesso é renovado automaticamente um minuto antes de vencer, com uma única renovação por vez mesmo com várias requisições simultâneas.
- **Expiração:** se o servidor responder "token expirado", o app renova e repete a requisição uma vez.
- **Bloqueio:** se o gestor bloquear o acesso, redefinir a senha ou inativar o motorista, o app volta para o login com a explicação.
- **Sem internet:** a sessão **não** é apagada. A tela inicial mostra os dados salvos com o aviso de falta de conexão.
- **Caminhão desvinculado:** a escolha salva é descartada e o motorista volta para a lista de caminhões.

## KM informado

Nesta fase o KM fica só no aparelho e aparece na tela inicial. Ele vai para o sistema **junto com a inspeção** (Fase 5), quando o backend valida e atualiza o `kmAtual` do veículo. Isso evita que o motorista altere o KM do cadastro sem uma inspeção.

## Identidade visual

- **Cores:** laranja da marca `#FF8C00`, com texto escuro sobre ele (contraste acima de 7:1), e barra superior escura `#121212`, as mesmas do login web.
- **Para uso em campo:** fundo claro para leitura ao sol, botões de 60 px de altura e fontes a partir de 17 px.
- **Ícones:** ícone, ícone adaptativo (com versão monocromática) e splash gerados a partir do símbolo da tela de login da plataforma.

## Testes

```bash
cd mobile && npm test
```

São 24 testes:
- **Regras:** CPF, KM e senha.
- **Cliente da API:** login e seus desvios (senha provisória, escolha de empresa, erros, sem conexão), renovação antes de vencer, nova tentativa após expiração, renovação única em paralelo, encerramento por bloqueio e por refresh recusado, sessão preservada sem internet e logout que apaga os tokens mesmo offline.
- **Administrador da oficina:** busca e escolha do cliente, e encerramento ao perder o nível Administrador.

Typecheck (`npm run typecheck`) e lint (`npm run lint`) também passam.

## Manual básico do motorista

1. **Primeiro acesso:** peça ao gestor da frota a senha provisória (ex.: `ABCD-1234`). Abra o app, digite o CPF e essa senha, e crie a sua senha pessoal.
2. **Escolha o caminhão** que vai usar. Se nenhum aparecer, o gestor ainda não vinculou um caminhão ao seu cadastro: avise-o.
3. **Digite o KM do painel** e toque em CONFIRMAR.
4. Na **tela inicial** estão o caminhão, o KM e a situação. Para trocar de caminhão, toque em "Trocar caminhão ou KM".
5. **Esqueceu a senha?** Toque em "Esqueci minha senha". O gestor recebe o aviso e gera uma nova senha provisória.
6. **Ao terminar o turno em aparelho compartilhado:** Conta → SAIR.
