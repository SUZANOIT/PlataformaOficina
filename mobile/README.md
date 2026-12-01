# Suzano IT — App Motorista (Android)

Aplicativo Android nativo (React Native + Expo SDK 58) para o checklist de caminhões, integrado à Plataforma Suzano IT pela API `/app-motorista`.
Documentação das fases: [`docs/app-motorista/`](../docs/app-motorista/).

## Estrutura

```
mobile/
├── app.config.ts        # nome, pacote, versão, ambientes (APP_ENV), permissões
├── assets/              # ícones e splash (identidade Suzano IT)
└── src/
    ├── app/             # telas (Expo Router: cada arquivo é uma rota)
    │   ├── login.tsx, definir-senha.tsx, recuperar-senha.tsx
    │   └── (app)/       # telas que exigem login: index (início), veiculos, km, conta
    ├── api/             # cliente da API (renovação de token, erros) e tipos
    ├── auth/            # sessão no SecureStore (Keystore) e contexto de login
    ├── selecao/         # caminhão escolhido + KM informado
    ├── lib/             # regras de CPF, KM e senha (testadas)
    ├── ui/              # tema e componentes (botões grandes, alto contraste)
    └── __tests__/       # testes automatizados (Jest)
```

As pastas `android/` e `ios/` são **geradas** (`expo prebuild`) e não vão para o git. Configurações nativas ficam em `app.config.ts`.

## Pré-requisitos

- Node.js 22
- **JDK 17**. O Gradle do Android não funciona com Java 24. No macOS:
  ```bash
  brew install openjdk@17
  ```
- Android SDK (Android Studio), com `ANDROID_HOME` apontando para ele (no macOS, `~/Library/Android/sdk`).

```bash
cd mobile
npm install
```

## Ambientes

O ambiente é escolhido **no build** pela variável `APP_ENV`:

| APP_ENV | API | Pacote Android | Observação |
|---|---|---|---|
| `local` (padrão) | `http://10.0.2.2:3333` | `br.com.suzanoit.motorista.local` | backend rodando no computador, visto pelo emulador; único que aceita HTTP |
| `homolog` | `https://orcamentos-dev.up.railway.app` | `br.com.suzanoit.motorista.homolog` | APK de homologação |
| `production` | `https://suzanoit-orcamentos.up.railway.app` | `br.com.suzanoit.motorista` | Google Play |

Para outra URL, use `EXPO_PUBLIC_API_URL=https://...`. Fora do ambiente `local`, o build exige HTTPS.
Os três pacotes podem ficar instalados juntos no mesmo aparelho.

## Desenvolvimento

```bash
npm test          # testes automatizados
npm run typecheck
npm run lint
npx expo run:android   # build de desenvolvimento no emulador/aparelho conectado
```

## Gerar o APK

```bash
cd mobile
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=$HOME/Library/Android/sdk
npm run apk:homolog    # ou apk:local / apk:production
```

O APK fica em `mobile/android/app/build/outputs/apk/release/app-release.apk`. Para instalar num aparelho com depuração USB ligada:

```bash
adb install -r android/app/build/outputs/apk/release/app-release.apk
```

> Os APKs (inclusive o de produção, `apk:production`) são assinados com a chave de **debug** do Android: servem para instalar direto no aparelho, não para a Google Play. Para a loja, use o AAB abaixo, assinado com a chave de upload.

## Publicação futura na Google Play

1. Criar a conta Google Play Console da Suzano IT e o app `br.com.suzanoit.motorista`.
2. Gerar a **chave de upload** (keystore) e guardá-la fora do repositório. Os arquivos `*.jks` estão no `.gitignore`. Outra opção é deixar a assinatura com o EAS (`npx eas-cli@latest credentials`).
3. Antes de cada envio, incrementar `VERSION` e `VERSION_CODE` em `app.config.ts`.
4. Gerar o pacote AAB de produção: `export APP_ENV=production && npx expo prebuild -p android --clean && cd android && ./gradlew bundleRelease` (o `APP_ENV` precisa valer também para o Gradle, que empacota a configuração do app). Outra opção é `npx eas-cli@latest build -p android --profile production`.
5. Preencher a ficha da loja: descrição, capturas de tela, política de privacidade (LGPD) e classificação do conteúdo.
