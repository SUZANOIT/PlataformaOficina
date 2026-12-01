import Constants from 'expo-constants';

const extra = (Constants.expoConfig?.extra || {}) as { apiUrl?: string; appEnv?: string };

/** URL do backend da Plataforma Suzano IT (definida no build por APP_ENV). */
export const API_URL = (extra.apiUrl || 'http://10.0.2.2:3333').replace(/\/+$/, '');
export const APP_ENV = extra.appEnv || 'local';
export const APP_VERSION = Constants.expoConfig?.version || '0.0.0';
