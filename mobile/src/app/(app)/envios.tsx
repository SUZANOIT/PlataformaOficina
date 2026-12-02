import { router, useLocalSearchParams } from 'expo-router';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFila } from '../../sync/FilaProvider';
import { Aviso, Botao, Cartao, estilos } from '../../ui/componentes';
import { dataHora } from '../../ui/StatusInspecao';
import { cores, espaco, fonte } from '../../ui/theme';

/** Envios guardados no celular: o que ainda vai sair e o que o servidor recusou. */
export default function Envios() {
  const { novo } = useLocalSearchParams<{ novo?: string }>();
  const { itens, pendentes, falhas, sincronizando, sincronizar, descartar, tentarDeNovo } = useFila();

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
      <ScrollView contentContainerStyle={estilos.conteudo} refreshControl={<RefreshControl refreshing={sincronizando} onRefresh={() => { sincronizar(); }} />}>
        {novo === 'enviado' ? <Aviso tipo="sucesso">Registro enviado ao sistema.</Aviso> : null}
        {novo === '1' && pendentes > 0 ? (
          <Aviso tipo="alerta">Sem conexão agora. O registro ficou salvo neste celular e será enviado sozinho quando o sinal voltar. Checklist só libera a viagem depois da confirmação do sistema.</Aviso>
        ) : null}
        {itens.length === 0 ? <Aviso tipo="sucesso">Tudo enviado. Nenhum registro aguardando no celular.</Aviso> : null}

        {itens.map(i => (
          <Cartao key={i.id} style={i.estado === 'FALHOU' ? { borderColor: cores.erro, borderWidth: 2 } : undefined}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: espaco.sm }}>
              <Text style={{ fontSize: fonte.normal, fontWeight: '800', color: cores.texto, flexShrink: 1 }}>{i.descricao}</Text>
              <Text style={{ fontSize: fonte.pequena, fontWeight: '800', color: i.estado === 'FALHOU' ? cores.erro : cores.alerta }}>
                {i.estado === 'FALHOU' ? 'RECUSADO' : 'AGUARDANDO'}
              </Text>
            </View>
            <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>Criado em {dataHora(i.criadoEm)}{i.tentativas ? ` · ${i.tentativas} tentativa(s)` : ''}</Text>
            {i.erro ? <Text style={{ fontSize: fonte.normal, color: cores.erro }}>{i.erro}</Text> : null}
            {i.estado === 'FALHOU' ? (
              <>
                {i.tipo === 'INSPECAO' ? <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>As respostas voltaram para o checklist deste caminhão: abra o checklist, corrija e envie de novo.</Text> : null}
                <Botao variante="perigo" titulo="DESCARTAR" onPress={() => { descartar(i.id); }} />
              </>
            ) : null}
          </Cartao>
        ))}

        {pendentes > 0 ? <Botao titulo="ENVIAR AGORA" carregando={sincronizando} onPress={() => { sincronizar(); }} /> : null}
        {falhas > 0 ? <Botao variante="secundario" titulo="TENTAR OS RECUSADOS DE NOVO" onPress={() => { tentarDeNovo(); }} /> : null}
        <Botao variante="texto" titulo="Voltar ao início" onPress={() => router.replace('/')} />
      </ScrollView>
    </SafeAreaView>
  );
}
