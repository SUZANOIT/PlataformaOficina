import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { SelecaoProvider } from '../selecao/SelecaoProvider';
import { FilaProvider } from '../sync/FilaProvider';
import { Carregando } from '../ui/componentes';
import { cores } from '../ui/theme';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

function Navegacao() {
  const { estado } = useAuth();

  useEffect(() => {
    if (estado !== 'carregando') SplashScreen.hideAsync().catch(() => undefined);
  }, [estado]);

  if (estado === 'carregando') return <Carregando texto="Abrindo…" />;

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: cores.escuro },
        headerTintColor: '#FFFFFF',
        headerTitleStyle: { fontWeight: '800', fontSize: 20 },
        contentStyle: { backgroundColor: cores.fundo },
      }}
    >
      <Stack.Protected guard={estado === 'deslogado'}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="definir-senha" options={{ title: 'Criar sua senha' }} />
        <Stack.Screen name="recuperar-senha" options={{ title: 'Esqueci minha senha' }} />
      </Stack.Protected>
      <Stack.Protected guard={estado === 'logado'}>
        <Stack.Screen name="(app)" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <AuthProvider>
        <SelecaoProvider>
          <FilaProvider>
            <Navegacao />
          </FilaProvider>
        </SelecaoProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
