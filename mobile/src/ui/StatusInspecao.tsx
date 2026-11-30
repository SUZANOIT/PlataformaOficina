import { Text, View } from 'react-native';
import type { StatusInspecao } from '../api';
import { cores, fonte } from './theme';

export const COR_STATUS: Record<StatusInspecao, { cor: string; fundo: string }> = {
  APROVADO: { cor: cores.sucesso, fundo: cores.sucessoFundo },
  AGUARDANDO_AVALIACAO: { cor: cores.alerta, fundo: cores.alertaFundo },
  REPROVADO: { cor: cores.erro, fundo: cores.erroFundo },
  AGUARDANDO_MANUTENCAO: { cor: cores.alerta, fundo: cores.alertaFundo },
};

export function SeloStatus({ status, descricao }: { status: StatusInspecao; descricao: string }) {
  const c = COR_STATUS[status] || COR_STATUS.AGUARDANDO_AVALIACAO;
  return (
    <View style={{ alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4, backgroundColor: c.fundo }}>
      <Text style={{ fontWeight: '800', fontSize: fonte.pequena, color: c.cor }}>{descricao}</Text>
    </View>
  );
}

export const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
