import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useAuth } from '../../auth/AuthProvider';
import { formatarKm } from '../../lib/km';
import { useSelecao } from '../../selecao/SelecaoProvider';
import { Aviso, Botao, Campo, Carregando, Paragrafo, Tela } from '../../ui/componentes';
import { cores, espaco } from '../../ui/theme';
import { useVeiculos } from '../../ui/useVeiculos';
import { Situacao, VeiculoResumo } from '../../ui/VeiculoResumo';

export default function Veiculos() {
  const { dados, erro, carregando, recarregar } = useVeiculos();
  const { selecao } = useSelecao();
  const { motorista } = useAuth();
  const admin = motorista?.tipo === 'ADMIN';
  const [busca, setBusca] = useState('');

  if ((admin && !motorista?.empresa) || erro?.code === 'CLIENTE_NAO_SELECIONADO') return <Redirect href="/clientes" />;

  const cabecalhoAdmin = admin ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: espaco.sm }}>
      <Text style={{ fontSize: 17, fontWeight: '800', color: cores.texto, flexShrink: 1 }}>{motorista?.empresa?.nome}</Text>
      <Botao variante="texto" titulo="Trocar cliente" onPress={() => router.push('/clientes')} />
    </View>
  ) : null;

  if (carregando && !dados) return <Carregando texto="Buscando seus caminhões…" />;

  if (erro && !dados) {
    return (
      <Tela>
        <Aviso tipo="erro">{erro.message}</Aviso>
        <Botao titulo="Tentar de novo" onPress={recarregar} />
      </Tela>
    );
  }

  if (!dados || dados.veiculos.length === 0) {
    return (
      <Tela>
        {cabecalhoAdmin}
        <Aviso tipo="alerta">{dados?.mensagem || 'Não existe caminhão vinculado ao seu cadastro. Entre em contato com o gestor da sua frota.'}</Aviso>
        <Botao variante="secundario" titulo="Atualizar" carregando={carregando} onPress={recarregar} />
      </Tela>
    );
  }

  const termo = busca.trim().toUpperCase();
  const lista = termo
    ? dados.veiculos.filter(v => [v.placa, v.numeroFrota, v.frota, v.marca, v.modelo].some(x => x?.toUpperCase().includes(termo)))
    : dados.veiculos;

  return (
    <Tela>
      {cabecalhoAdmin}
      <Paragrafo suave>{admin ? `Toque no caminhão que vai inspecionar (${dados.veiculos.length} em uso).` : 'Toque no caminhão que você vai usar agora.'}</Paragrafo>
      {dados.veiculos.length > 6 ? (
        <Campo rotulo="Buscar caminhão" value={busca} onChangeText={setBusca} placeholder="Placa, frota ou modelo" autoCapitalize="characters" autoCorrect={false} />
      ) : null}
      {termo && lista.length === 0 ? <Aviso tipo="info">Nenhum caminhão encontrado para “{busca.trim()}”.</Aviso> : null}
      {lista.map(v => {
        const atual = selecao?.veiculo.id === v.id;
        return (
          <Pressable
            key={v.id}
            accessibilityRole="button"
            accessibilityLabel={`Placa ${v.placa}, ${v.marca} ${v.modelo}${atual ? ', selecionado' : ''}`}
            onPress={() => router.push({ pathname: '/km', params: { id: v.id } })}
            style={({ pressed }) => ({
              backgroundColor: pressed ? cores.bordaSuave : cores.superficie,
              borderWidth: atual ? 3 : 1,
              borderColor: atual ? cores.marca : cores.borda,
              borderRadius: 16,
              padding: espaco.md,
              gap: espaco.sm,
            })}
          >
            <VeiculoResumo veiculo={v} />
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Situacao veiculo={v} />
              <Text style={{ color: cores.textoSuave, fontSize: 15 }}>Último KM: {formatarKm(v.kmAtual)}</Text>
            </View>
          </Pressable>
        );
      })}
    </Tela>
  );
}
