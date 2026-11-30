import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { formatarKm } from '../../lib/km';
import { useSelecao } from '../../selecao/SelecaoProvider';
import { Aviso, Botao, Carregando, Paragrafo, Tela } from '../../ui/componentes';
import { cores, espaco } from '../../ui/theme';
import { useVeiculos } from '../../ui/useVeiculos';
import { Situacao, VeiculoResumo } from '../../ui/VeiculoResumo';

export default function Veiculos() {
  const { dados, erro, carregando, recarregar } = useVeiculos();
  const { selecao } = useSelecao();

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
        <Aviso tipo="alerta">{dados?.mensagem || 'Não existe caminhão vinculado ao seu cadastro. Entre em contato com o gestor da sua frota.'}</Aviso>
        <Botao variante="secundario" titulo="Atualizar" carregando={carregando} onPress={recarregar} />
      </Tela>
    );
  }

  return (
    <Tela>
      <Paragrafo suave>Toque no caminhão que você vai usar agora.</Paragrafo>
      {dados.veiculos.map(v => {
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
