import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError, type AtendimentoManutencao, type ManutencaoVeiculo } from '../../api';
import { orientacaoDaEtapa, tomDaEtapa, type TomEtapa } from '../../lib/manutencao';
import { useSelecao } from '../../selecao/SelecaoProvider';
import { Aviso, Botao, Carregando, Cartao, estilos } from '../../ui/componentes';
import { dataHora } from '../../ui/StatusInspecao';
import { cores, espaco, fonte } from '../../ui/theme';

const COR_TOM: Record<TomEtapa, { cor: string; fundo: string }> = {
  sucesso: { cor: cores.sucesso, fundo: cores.sucessoFundo },
  alerta: { cor: cores.alerta, fundo: cores.alertaFundo },
  erro: { cor: cores.erro, fundo: cores.erroFundo },
  info: { cor: cores.info, fundo: cores.infoFundo },
  neutro: { cor: cores.textoSuave, fundo: cores.superficie },
};

const data = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');

function Selo({ texto, tom }: { texto: string; tom: TomEtapa }) {
  const c = COR_TOM[tom];
  return (
    <View style={{ alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4, backgroundColor: c.fundo, borderWidth: tom === 'neutro' ? 1 : 0, borderColor: cores.borda }}>
      <Text style={{ fontWeight: '800', fontSize: fonte.pequena, color: c.cor }}>{texto}</Text>
    </View>
  );
}

function Linha({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ fontSize: fonte.pequena, fontWeight: '700', color: cores.textoSuave }}>{rotulo}</Text>
      <Text style={{ fontSize: fonte.normal, color: cores.texto, lineHeight: 24 }}>{valor}</Text>
    </View>
  );
}

function Atendimento({ a }: { a: AtendimentoManutencao }) {
  const [aberto, setAberto] = useState(!a.concluido);
  return (
    <Cartao style={{ opacity: a.concluido ? 0.9 : 1 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: espaco.sm }}>
        <Text style={{ fontSize: fonte.grande, fontWeight: '900', color: cores.texto, flexShrink: 1 }}>{a.rotulo}</Text>
        <Selo texto={a.etapa.descricao} tom={tomDaEtapa(a.etapa.codigo)} />
      </View>
      <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>
        Aberta em {data(a.abertoEm)}{a.oficina ? ` · ${a.oficina}` : ''}{a.prazoExecucao && !a.concluido ? ` · Prazo: ${a.prazoExecucao}` : ''}
      </Text>
      {a.problema ? <Linha rotulo="PROBLEMA INFORMADO" valor={a.problema} /> : null}
      {a.servicos.length ? <Linha rotulo="SERVIÇOS" valor={a.servicos.join('\n')} /> : null}
      {aberto ? (
        <View style={{ gap: espaco.sm, marginTop: espaco.xs }}>
          <Text style={{ fontSize: fonte.pequena, fontWeight: '700', color: cores.textoSuave }}>ANDAMENTO</Text>
          {a.andamento.map((p, i) => (
            <View key={`${p.data}-${i}`} style={{ flexDirection: 'row', gap: espaco.sm }} accessible accessibilityLabel={`${dataHora(p.data)}: ${p.descricao}`}>
              <View style={{ width: 12, alignItems: 'center' }}>
                <View style={{ width: 12, height: 12, borderRadius: 6, marginTop: 6, backgroundColor: i === a.andamento.length - 1 ? cores.marca : cores.borda }} />
                {i < a.andamento.length - 1 ? <View style={{ flex: 1, width: 2, backgroundColor: cores.bordaSuave }} /> : null}
              </View>
              <View style={{ flex: 1, paddingBottom: espaco.xs }}>
                <Text style={{ fontSize: fonte.normal, color: cores.texto, fontWeight: i === a.andamento.length - 1 ? '800' : '400' }}>{p.descricao}</Text>
                <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>{dataHora(p.data)}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
      <Botao variante="texto" titulo={aberto ? 'Esconder andamento' : 'Ver andamento'} onPress={() => setAberto(x => !x)} />
    </Cartao>
  );
}

/** Status do caminhão na oficina e OS relacionadas. Somente leitura; os dados vêm do sistema da oficina. */
export default function Manutencao() {
  const { selecao } = useSelecao();
  const vehicleId = selecao?.veiculo.id;
  const [dados, setDados] = useState<ManutencaoVeiculo | null>(null);
  const [erro, setErro] = useState<ApiError | null>(null);
  const [carregando, setCarregando] = useState(false);

  const buscar = useCallback(() => {
    if (!vehicleId) return Promise.resolve();
    return api.manutencao(vehicleId)
      .then(r => { setDados(r); setErro(null); })
      .catch(e => setErro(e instanceof ApiError ? e : new ApiError(0, 'Não foi possível carregar a manutenção.')))
      .finally(() => setCarregando(false));
  }, [vehicleId]);

  const recarregar = () => {
    setCarregando(true);
    buscar();
  };

  useEffect(() => { buscar(); }, [buscar]);

  if (!vehicleId) return <SafeAreaView style={{ flex: 1 }}><ScrollView contentContainerStyle={estilos.conteudo}><Aviso tipo="alerta">Escolha o caminhão primeiro.</Aviso></ScrollView></SafeAreaView>;
  if (!dados && !erro) return <Carregando texto="Consultando a oficina…" />;

  const emAndamento = dados?.atendimentos.filter(a => !a.concluido) || [];
  const concluidos = dados?.atendimentos.filter(a => a.concluido) || [];
  const tom = dados ? tomDaEtapa(dados.situacao.codigo) : 'neutro';

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
      <ScrollView contentContainerStyle={estilos.conteudo} refreshControl={<RefreshControl refreshing={carregando} onRefresh={recarregar} />}>
        {erro ? <Aviso tipo={erro.semConexao ? 'alerta' : 'erro'}>{erro.message}</Aviso> : null}
        {dados ? (
          <>
            <View style={{ backgroundColor: COR_TOM[tom].fundo, borderLeftWidth: 8, borderLeftColor: COR_TOM[tom].cor, borderRadius: 14, padding: espaco.md, gap: 4, borderWidth: tom === 'neutro' ? 1 : 0, borderColor: cores.bordaSuave }} accessibilityRole="summary">
              <Text style={{ fontSize: fonte.pequena, fontWeight: '700', color: cores.textoSuave }}>
                {dados.veiculo.placa}{dados.veiculo.numeroFrota ? ` · Frota ${dados.veiculo.numeroFrota}` : ''} · {dados.veiculo.marca} {dados.veiculo.modelo}
              </Text>
              <Text style={{ fontSize: fonte.grande, fontWeight: '900', color: COR_TOM[tom].cor }}>{dados.situacao.descricao.toUpperCase()}</Text>
              <Text style={{ fontSize: fonte.normal, color: cores.texto, lineHeight: 24 }}>{orientacaoDaEtapa(dados.situacao.codigo)}</Text>
              <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>
                Status do veículo: {dados.veiculo.status}{dados.veiculo.statusAtualizadoEm ? ` desde ${dataHora(dados.veiculo.statusAtualizadoEm)}` : ''}
              </Text>
            </View>

            {dados.ocorrenciasAbertas.length ? (
              <Cartao>
                <Text style={{ fontSize: fonte.pequena, fontWeight: '700', color: cores.textoSuave }}>PROBLEMAS INFORMADOS NO CHECKLIST</Text>
                {dados.ocorrenciasAbertas.map(o => (
                  <View key={o.id} style={{ gap: 2 }}>
                    <Text style={{ fontSize: fonte.normal, fontWeight: '800', color: o.impeditiva ? cores.erro : cores.texto }}>{o.item}{o.impeditiva ? ' · impeditivo' : ''}</Text>
                    <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>{o.categoria} · {data(o.criadaEm)}{o.observacao ? ` · ${o.observacao}` : ''}</Text>
                  </View>
                ))}
              </Cartao>
            ) : null}

            {emAndamento.map(a => <Atendimento key={a.id} a={a} />)}
            {concluidos.length ? <Text style={{ fontSize: fonte.pequena, fontWeight: '700', color: cores.textoSuave, marginTop: espaco.sm }}>CONCLUÍDOS NOS ÚLTIMOS 30 DIAS</Text> : null}
            {concluidos.map(a => <Atendimento key={a.id} a={a} />)}
            {!dados.atendimentos.length ? <Aviso tipo="info">Nenhuma ordem de serviço aberta ou recente para este caminhão.</Aviso> : null}

            <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave, textAlign: 'center' }}>Atualizado em {dataHora(dados.atualizadoEm)}. Puxe a tela para baixo para atualizar.</Text>
          </>
        ) : (
          <Botao titulo="Tentar de novo" carregando={carregando} onPress={recarregar} />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
