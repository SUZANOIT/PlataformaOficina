import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { api, ApiError, type Veiculo } from '../../api';
import { formatarKm, lerKm, validarKm } from '../../lib/km';
import { useSelecao } from '../../selecao/SelecaoProvider';
import { Aviso, Botao, Campo, Carregando, Cartao, Paragrafo, Tela } from '../../ui/componentes';
import { VeiculoResumo } from '../../ui/VeiculoResumo';

export default function Km() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { escolher, selecao } = useSelecao();
  const [veiculo, setVeiculo] = useState<Veiculo | null>(null);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    api.veiculo(id).then(v => {
      setVeiculo(v);
      if (selecao?.veiculo.id === v.id && selecao.km >= v.kmAtual) setTexto(String(selecao.km));
    }).catch(e => setErroCarga(e instanceof ApiError ? e.message : 'Não foi possível carregar o caminhão.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (erroCarga) {
    return (
      <Tela>
        <Aviso tipo="erro">{erroCarga}</Aviso>
        <Botao titulo="Voltar" onPress={() => router.back()} />
      </Tela>
    );
  }
  if (!veiculo) return <Carregando />;

  const confirmar = async () => {
    const km = lerKm(texto);
    const v = validarKm(km, veiculo.kmAtual);
    if (!v.ok) { setErro(v.erro); return; }
    const gravar = async () => {
      await escolher(veiculo, km!);
      // Início vira a raiz da pilha: o "voltar" não retorna para KM/caminhões
      if (router.canDismiss()) router.dismissAll();
      router.replace('/');
    };
    if (v.aviso) {
      Alert.alert('Confirme a quilometragem', `${formatarKm(km)}\n\n${v.aviso}`, [
        { text: 'Corrigir', style: 'cancel' },
        { text: 'Está correto', onPress: gravar },
      ]);
      return;
    }
    await gravar();
  };

  return (
    <Tela>
      <Cartao><VeiculoResumo veiculo={veiculo} /></Cartao>
      <Paragrafo>Digite a quilometragem que aparece agora no painel do caminhão.</Paragrafo>
      <Campo
        rotulo="Quilometragem atual (km)"
        value={texto}
        onChangeText={t => { setTexto(t.replace(/\D/g, '').slice(0, 7)); setErro(null); }}
        keyboardType="number-pad"
        placeholder={String(veiculo.kmAtual || '')}
        dica={`Último registro no sistema: ${formatarKm(veiculo.kmAtual)}`}
        erro={erro}
        returnKeyType="done"
        onSubmitEditing={confirmar}
        autoFocus
        style={{ fontSize: 30, fontWeight: '800', letterSpacing: 1 }}
      />
      {lerKm(texto) !== null ? <Paragrafo suave>Você informou: {formatarKm(lerKm(texto))}</Paragrafo> : null}
      <Botao titulo="CONFIRMAR" onPress={confirmar} />
    </Tela>
  );
}
