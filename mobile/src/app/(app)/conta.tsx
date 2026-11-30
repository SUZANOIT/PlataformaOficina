import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, Text, View } from 'react-native';
import { useAuth } from '../../auth/AuthProvider';
import { APP_ENV, APP_VERSION } from '../../config';
import { useSelecao } from '../../selecao/SelecaoProvider';
import { Botao, Cartao, Tela } from '../../ui/componentes';
import { cores, espaco, fonte } from '../../ui/theme';

function Info({ rotulo, valor }: { rotulo: string; valor?: string | null }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave, fontWeight: '700' }}>{rotulo}</Text>
      <Text style={{ fontSize: fonte.grande, color: cores.texto }}>{valor || '—'}</Text>
    </View>
  );
}

const formatarData = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : null);

export default function Conta() {
  const { motorista, sair } = useAuth();
  const { limpar } = useSelecao();
  const [saindo, setSaindo] = useState(false);
  const admin = motorista?.tipo === 'ADMIN';
  const telefoneOficina = motorista?.oficina?.whatsapp || motorista?.oficina?.telefone;

  const confirmarSaida = () => Alert.alert('Sair do aplicativo', 'Você precisará do CPF e da senha para entrar de novo.', [
    { text: 'Cancelar', style: 'cancel' },
    {
      text: 'Sair', style: 'destructive', onPress: async () => {
        setSaindo(true);
        await limpar();
        await sair();
      },
    },
  ]);

  return (
    <Tela>
      <Cartao>
        <Info rotulo="NOME" valor={motorista?.nome} />
        <Info rotulo="CPF" valor={motorista?.cpf} />
        {admin ? <Info rotulo="PERFIL" valor="Administrador da oficina" /> : (
          <>
            <Info rotulo="CNH" valor={motorista?.cnh ? `${motorista.cnh}${motorista.categoriaCnh ? ` (categoria ${motorista.categoriaCnh})` : ''}` : null} />
            <Info rotulo="VALIDADE DA CNH" valor={formatarData(motorista?.validadeCnh)} />
          </>
        )}
      </Cartao>
      <Cartao>
        <Info rotulo={admin ? 'CLIENTE SELECIONADO' : 'EMPRESA'} valor={motorista?.empresa?.nome} />
        <Info rotulo="OFICINA" valor={motorista?.oficina?.nome} />
        {telefoneOficina && !admin ? (
          <Botao variante="secundario" titulo="Ligar para a oficina" subtitulo={telefoneOficina}
            onPress={() => Linking.openURL(`tel:${telefoneOficina.replace(/[^\d+]/g, '')}`)} />
        ) : null}
      </Cartao>
      {admin ? <Botao variante="secundario" titulo="Trocar cliente" onPress={() => router.push('/clientes')} /> : null}
      <Botao variante="secundario" titulo="Trocar caminhão" onPress={() => router.push('/veiculos')} />
      <Botao variante="perigo" titulo="SAIR" carregando={saindo} onPress={confirmarSaida} />
      <Text style={{ textAlign: 'center', color: cores.textoSuave, marginTop: espaco.md }}>Versão {APP_VERSION}{APP_ENV !== 'production' ? ` · ${APP_ENV}` : ''}</Text>
    </Tela>
  );
}
