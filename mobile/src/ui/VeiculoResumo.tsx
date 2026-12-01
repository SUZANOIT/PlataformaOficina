import { Text, View } from 'react-native';
import type { Veiculo } from '../api';
import { cores, espaco, fonte } from './theme';

const COR_SITUACAO: Record<string, { cor: string; fundo: string }> = {
  LIBERADO: { cor: cores.sucesso, fundo: cores.sucessoFundo },
  DISPONIVEL: { cor: cores.info, fundo: cores.infoFundo },
  BLOQUEADO: { cor: cores.erro, fundo: cores.erroFundo },
  EM_MANUTENCAO: { cor: cores.alerta, fundo: cores.alertaFundo },
  AGUARDANDO_AVALIACAO: { cor: cores.alerta, fundo: cores.alertaFundo },
};

export function Situacao({ veiculo }: { veiculo: Veiculo }) {
  const c = COR_SITUACAO[veiculo.situacao.codigo] || COR_SITUACAO.DISPONIVEL;
  return (
    <View style={{ alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4, backgroundColor: c.fundo }}>
      <Text style={{ fontWeight: '800', fontSize: fonte.pequena, color: c.cor }}>{veiculo.situacao.descricao}</Text>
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
