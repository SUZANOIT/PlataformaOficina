import type { ExpoConfig } from 'expo/config';

/**
 * App Motorista — Suzano IT.
 *
 * O ambiente é escolhido no build pela variável APP_ENV:
 *   local       backend local (emulador: http://10.0.2.2:3333) — permite HTTP
 *   homolog     ambiente DEV/homologação no Railway (HTTPS)
 *   production  produção (HTTPS)
 * A URL pode ser sobrescrita com EXPO_PUBLIC_API_URL.
 */
type AppEnv = 'local' | 'homolog' | 'production';

const APP_ENV = (process.env.APP_ENV as AppEnv) || 'local';

const API_URLS: Record<AppEnv, string> = {
  local: 'http://10.0.2.2:3333',
  homolog: 'https://orcamentos-dev.up.railway.app',
  production: 'https://suzanoit-orcamentos.up.railway.app',
};

const apiUrl = process.env.EXPO_PUBLIC_API_URL || API_URLS[APP_ENV];
if (APP_ENV !== 'local' && !apiUrl.startsWith('https://')) {
  throw new Error(`APP_ENV=${APP_ENV} exige API em HTTPS (recebido: ${apiUrl})`);
}

const sufixo = APP_ENV === 'production' ? '' : `.${APP_ENV}`;
const nome = APP_ENV === 'production' ? 'Suzano IT Motorista' : `Suzano IT Motorista (${APP_ENV === 'local' ? 'Local' : 'Homolog'})`;

/** Incrementar a cada versão publicada na Google Play. */
const VERSION = '0.1.0';
const VERSION_CODE = 1;

const BRAND_DARK = '#121212';

const config: ExpoConfig = {
  name: nome,
  slug: 'suzanoit-app-motorista',
  scheme: 'suzanoitmotorista',
  version: VERSION,
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  backgroundColor: '#F4F4F5',
  android: {
    // Instalações de ambientes diferentes convivem no mesmo aparelho
    package: `br.com.suzanoit.motorista${sufixo}`,
    versionCode: VERSION_CODE,
    adaptiveIcon: {
      backgroundColor: BRAND_DARK,
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    // Câmera (fotos do checklist e comprovante) e localização aproximada/precisa em uso (opcional).
    // Microfone, janelas sobrepostas e armazenamento externo continuam bloqueados.
    blockedPermissions: [
      'android.permission.RECORD_AUDIO',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
    // Tokens ficam no Keystore (SecureStore) e não devem ir para backup na nuvem
    allowBackup: false,
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    [
      'expo-image-picker',
      {
        cameraPermission: 'O app usa a câmera para fotografar problemas do caminhão no checklist e o comprovante de abastecimento.',
        microphonePermission: false,
      },
    ],
    [
      'expo-location',
      { locationWhenInUsePermission: 'O app registra onde o checklist e o abastecimento foram feitos, se você permitir.' },
    ],
    [
      'expo-splash-screen',
      { backgroundColor: BRAND_DARK, image: './assets/splash-icon.png', imageWidth: 160 },
    ],
    [
      'expo-build-properties',
      {
        android: {
          // HTTP só no build local (backend no computador); demais ambientes só HTTPS
          usesCleartextTraffic: APP_ENV === 'local',
        },
      },
    ],
  ],
  extra: { appEnv: APP_ENV, apiUrl },
};

export default config;
