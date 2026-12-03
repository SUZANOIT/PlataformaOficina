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
      <Stack.Screen name="checklist" options={({ route }) => ({ title: (route.params as { tipo?: string } | undefined)?.tipo === 'RETORNO' ? 'Checklist de retorno' : 'Checklist pré-viagem' })} />
      <Stack.Screen name="inspecoes/index" options={{ title: 'Histórico' }} />
      <Stack.Screen name="inspecoes/[id]" options={{ title: 'Resultado do checklist' }} />
      <Stack.Screen name="abastecimento" options={{ title: 'Abastecimento' }} />
      <Stack.Screen name="manutencao" options={{ title: 'Manutenção' }} />
      <Stack.Screen name="envios" options={{ title: 'Envios pendentes' }} />
    </Stack>
  );
}
