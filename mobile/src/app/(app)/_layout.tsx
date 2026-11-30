import { router, Stack } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { cores } from '../../ui/theme';

function BotaoConta() {
  return (
    <Pressable onPress={() => router.push('/conta')} accessibilityRole="button" accessibilityLabel="Minha conta" hitSlop={12} style={{ paddingHorizontal: 8, paddingVertical: 6 }}>
      <Text style={{ color: '#FFFFFF', fontSize: 17, fontWeight: '700' }}>Conta</Text>
    </Pressable>
  );
}

export default function AppLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: cores.escuro },
        headerTintColor: '#FFFFFF',
        headerTitleStyle: { fontWeight: '800', fontSize: 20 },
        contentStyle: { backgroundColor: cores.fundo },
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Suzano IT Motorista', headerBackVisible: false, headerRight: () => <BotaoConta /> }} />
      <Stack.Screen name="clientes" options={{ title: 'Escolha o cliente' }} />
      <Stack.Screen name="veiculos" options={{ title: 'Escolha o caminhão' }} />
      <Stack.Screen name="km" options={{ title: 'Quilometragem' }} />
      <Stack.Screen name="conta" options={{ title: 'Minha conta' }} />
    </Stack>
  );
}
