import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError, type InspecaoResumo } from '../../../api';
import { formatarKm } from '../../../lib/km';
import { Aviso, Carregando, estilos } from '../../../ui/componentes';
import { dataHora, SeloStatus } from '../../../ui/StatusInspecao';
import { cores, espaco, fonte } from '../../../ui/theme';

/** Histórico: as inspeções feitas por este usuário (mais recentes primeiro). */
export default function Historico() {
  const [lista, setLista] = useState<InspecaoResumo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);

  const buscar = useCallback(() => api.inspecoes()
    .then(r => { setLista(r.inspecoes); setErro(null); })
    .catch(e => setErro(e instanceof ApiError ? e.message : 'Não foi possível carregar o histórico.'))
    .finally(() => setCarregando(false)), []);

  useEffect(() => { buscar(); }, [buscar]);

  const carregar = () => {
    setCarregando(true);
    buscar();
  };

  if (!lista && !erro) return <Carregando texto="Buscando seus checklists…" />;

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
      <ScrollView contentContainerStyle={estilos.conteudo} refreshControl={<RefreshControl refreshing={carregando} onRefresh={carregar} />}>
        {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
        {lista && lista.length === 0 ? <Aviso tipo="info">Você ainda não enviou nenhum checklist.</Aviso> : null}
        {lista?.map(i => (
          <Pressable
            key={i.id}
            accessibilityRole="button"
            accessibilityLabel={`${i.veiculo.placa}, ${i.statusDescricao}, ${dataHora(i.finalizadaEm)}`}
            onPress={() => router.push({ pathname: '/inspecoes/[id]', params: { id: i.id } })}
            style={({ pressed }) => ({ backgroundColor: pressed ? cores.bordaSuave : cores.superficie, borderRadius: 16, padding: espaco.md, gap: 6, borderWidth: 1, borderColor: cores.bordaSuave })}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: fonte.grande, fontWeight: '900', color: cores.texto }}>{i.veiculo.placa}</Text>
              <SeloStatus status={i.status} descricao={i.statusDescricao} />
            </View>
            <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>{i.tipo === 'RETORNO' ? 'Retorno' : 'Pré-viagem'} · {dataHora(i.finalizadaEm)} · {formatarKm(i.km)}</Text>
            {i.totalNaoOk ? (
              <Text style={{ fontSize: fonte.normal, color: i.totalImpeditivos ? cores.erro : cores.alerta, fontWeight: '700' }}>
                {i.totalNaoOk} NÃO OK{i.totalImpeditivos ? ` · ${i.totalImpeditivos} impeditivo(s)` : ''}{i.totalNovasAvarias ? ` · ${i.totalNovasAvarias} avaria(s) nova(s)` : ''}
              </Text>
            ) : null}
          </Pressable>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
