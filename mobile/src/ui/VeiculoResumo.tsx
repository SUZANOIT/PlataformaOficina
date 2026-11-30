import { Text, View } from 'react-native';
import type { Veiculo } from '../api';
import { cores, espaco, fonte } from './theme';

export function Situacao({ veiculo }: { veiculo: Veiculo }) {
  const manutencao = veiculo.situacao.codigo === 'EM_MANUTENCAO';
  return (
    <View style={{ alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4, backgroundColor: manutencao ? cores.alertaFundo : cores.sucessoFundo }}>
      <Text style={{ fontWeight: '800', fontSize: fonte.pequena, color: manutencao ? cores.alerta : cores.sucesso }}>{veiculo.situacao.descricao}</Text>
    </View>
  );
}

export function VeiculoResumo({ veiculo, grande }: { veiculo: Veiculo; grande?: boolean }) {
  return (
    <View style={{ gap: espaco.xs }}>
      <Text style={{ fontSize: grande ? fonte.destaque : fonte.titulo, fontWeight: '900', color: cores.texto, letterSpacing: 1 }} accessibilityLabel={`Placa ${veiculo.placa.split('').join(' ')}`}>
        {veiculo.placa}
      </Text>
      <Text style={{ fontSize: fonte.grande, color: cores.texto, fontWeight: '600' }}>{veiculo.marca} {veiculo.modelo}</Text>
      <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>
        {veiculo.numeroFrota ? `Frota ${veiculo.numeroFrota}` : 'Sem número de frota'} · {veiculo.anoFabricacao}/{veiculo.anoModelo}
      </Text>
    </View>
  );
}
