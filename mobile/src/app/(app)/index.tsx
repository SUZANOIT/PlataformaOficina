import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import type { Veiculo } from '../../api';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../auth/AuthProvider';
import { formatarKm } from '../../lib/km';
import { useSelecao } from '../../selecao/SelecaoProvider';
import { Aviso, Botao, Carregando, Cartao, estilos } from '../../ui/componentes';
import { cores, espaco, fonte } from '../../ui/theme';
import { useVeiculos } from '../../ui/useVeiculos';
import { useFila } from '../../sync/FilaProvider';
import { Situacao, VeiculoResumo } from '../../ui/VeiculoResumo';
import { dataHora } from '../../ui/StatusInspecao';

function Linha({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: espaco.md }}>
      <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>{rotulo}</Text>
      <Text style={{ fontSize: fonte.normal, color: cores.texto, fontWeight: '700', flexShrink: 1, textAlign: 'right' }}>{valor}</Text>
    </View>
  );
}

/** Pode sair com o caminhão? Decidido pelo servidor (checklist aprovado e nenhuma falha impeditiva aberta). */
function Liberacao({ veiculo }: { veiculo: Veiculo }) {
  const cod = veiculo.situacao.codigo;
  const hora = veiculo.liberadoAte ? new Date(veiculo.liberadoAte).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : null;
  const v = veiculo.liberadoParaViagem
    ? { cor: cores.sucesso, fundo: cores.sucessoFundo, titulo: 'LIBERADO PARA VIAGEM', texto: hora ? `Checklist válido até ${hora}.` : 'Checklist aprovado.' }
    : cod === 'BLOQUEADO'
      ? { cor: cores.erro, fundo: cores.erroFundo, titulo: 'CAMINHÃO BLOQUEADO', texto: 'Há falha impeditiva sem solução. Não saia com este caminhão: a oficina precisa resolver.' }
      : cod === 'AGUARDANDO_AVALIACAO'
        ? { cor: cores.alerta, fundo: cores.alertaFundo, titulo: 'AGUARDANDO AVALIAÇÃO', texto: 'Aguarde o gestor avaliar o último checklist.' }
        : cod === 'EM_MANUTENCAO'
          ? { cor: cores.alerta, fundo: cores.alertaFundo, titulo: 'EM MANUTENÇÃO', texto: 'Caminhão em manutenção na oficina. Veja o andamento em MANUTENÇÃO.' }
          : { cor: cores.info, fundo: cores.infoFundo, titulo: 'FAÇA O CHECKLIST', texto: 'Antes de sair, faça o checklist pré-viagem.' };
  return (
    <View style={{ backgroundColor: v.fundo, borderLeftWidth: 8, borderLeftColor: v.cor, borderRadius: 14, padding: espaco.md, gap: 4 }} accessibilityRole="summary">
      <Text style={{ fontSize: fonte.grande, fontWeight: '900', color: v.cor }}>{v.titulo}</Text>
      <Text style={{ fontSize: fonte.normal, color: cores.texto, lineHeight: 24 }}>{v.texto}</Text>
    </View>
  );
}

export default function Inicio() {
  const { motorista } = useAuth();
  const { selecao, carregada, atualizarVeiculo, limpar } = useSelecao();
  const { dados, erro, carregando, recarregar } = useVeiculos();
  const fila = useFila();

  // Ao voltar para o início, confere de novo os vínculos no servidor
  useFocusEffect(useCallback(() => { recarregar(); }, [recarregar]));

  const vinculado = selecao && dados ? dados.veiculos.find(v => v.id === selecao.veiculo.id) : undefined;

  // Mantém os dados do caminhão atualizados e descarta a escolha se o gestor desvinculou
  useEffect(() => {
    if (!selecao || !dados) return;
    if (vinculado) atualizarVeiculo(vinculado);
    else limpar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dados]);

  // Administrador da oficina: primeiro escolhe o cliente cujas frotas vai ver
  const admin = motorista?.tipo === 'ADMIN';
  if ((admin && !motorista?.empresa) || erro?.code === 'CLIENTE_NAO_SELECIONADO') return <Redirect href="/clientes" />;

  if (!carregada || (carregando && !dados && !erro)) return <Carregando />;

  const cartaoCliente = admin ? (
    <Cartao>
      <Text style={{ fontSize: fonte.pequena, fontWeight: '700', color: cores.textoSuave }}>CLIENTE · ADMINISTRADOR DA OFICINA</Text>
      <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.texto }}>{motorista?.empresa?.nome}</Text>
      <Botao variante="texto" titulo="Trocar cliente" onPress={() => router.push('/clientes')} />
    </Cartao>
  ) : null;

  // Sem conexão e sem dados: mostra o que está salvo, com aviso
  if (erro && !dados) {
    return (
      <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
        <ScrollView contentContainerStyle={estilos.conteudo}>
          <Aviso tipo={erro.semConexao ? 'alerta' : 'erro'}>{erro.message}</Aviso>
          {selecao ? <Cartao><VeiculoResumo veiculo={selecao.veiculo} /><Text style={{ color: cores.textoSuave }}>Dados salvos neste aparelho.</Text></Cartao> : null}
          <Botao titulo="Tentar de novo" onPress={recarregar} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (dados && dados.veiculos.length === 0) {
    return (
      <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
        <ScrollView contentContainerStyle={estilos.conteudo} refreshControl={<RefreshControl refreshing={carregando} onRefresh={recarregar} />}>
          <Text style={estilos.titulo}>Olá, {motorista?.nome?.split(' ')[0] || 'motorista'}</Text>
          {cartaoCliente}
          <Aviso tipo="alerta">{dados.mensagem || 'Não existe caminhão vinculado ao seu cadastro. Entre em contato com o gestor da sua frota.'}</Aviso>
          {!admin ? <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>O checklist fica bloqueado até o gestor vincular um caminhão ao seu cadastro. Puxe a tela para baixo para atualizar.</Text> : null}
          <Botao variante="secundario" titulo="Atualizar" carregando={carregando} onPress={recarregar} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (!selecao || (dados && !vinculado)) return <Redirect href="/veiculos" />;

  const veiculo = vinculado || selecao.veiculo;
  const podeChecklist = !!dados?.podeIniciarChecklist;

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
      <ScrollView contentContainerStyle={estilos.conteudo} refreshControl={<RefreshControl refreshing={carregando} onRefresh={recarregar} />}>
        <Text style={{ fontSize: fonte.grande, color: cores.texto }}>Olá, <Text style={{ fontWeight: '800' }}>{motorista?.nome?.split(' ')[0] || 'motorista'}</Text></Text>
        {cartaoCliente}

        <Cartao style={{ borderLeftWidth: 6, borderLeftColor: cores.marca }}>
          <Text style={{ fontSize: fonte.pequena, fontWeight: '700', color: cores.textoSuave }}>CAMINHÃO SELECIONADO</Text>
          <VeiculoResumo veiculo={veiculo} grande />
          <Situacao veiculo={veiculo} />
          <View style={{ height: 1, backgroundColor: cores.bordaSuave, marginVertical: espaco.xs }} />
          <Linha rotulo="Quilometragem" valor={formatarKm(selecao.km)} />
          {veiculo.ultimoChecklist ? (
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/inspecoes/[id]', params: { id: veiculo.ultimoChecklist!.id } })}>
              <Linha rotulo="Último checklist" valor={`${veiculo.ultimoChecklist.descricao} · ${dataHora(veiculo.ultimoChecklist.finalizadaEm)}`} />
            </Pressable>
          ) : <Linha rotulo="Último checklist" valor="Nenhum registrado" />}
          <Botao variante="texto" titulo="Trocar caminhão ou KM" onPress={() => router.push('/veiculos')} />
        </Cartao>

        <Liberacao veiculo={veiculo} />

        {fila.pendentes || fila.falhas ? (
          <Pressable accessibilityRole="button" onPress={() => router.push('/envios')}>
            <Aviso tipo={fila.falhas ? 'erro' : 'alerta'}>
              {fila.falhas ? `${fila.falhas} registro(s) recusado(s) pelo sistema. ` : ''}
              {fila.pendentes ? `${fila.pendentes} registro(s) salvo(s) no celular aguardando conexão${fila.sincronizando ? ' (enviando…)' : ''}. ` : ''}Toque para ver.
            </Aviso>
          </Pressable>
        ) : null}

        <Botao titulo="NOVO CHECKLIST" subtitulo={podeChecklist ? 'Pré-viagem' : 'Sem caminhão vinculado'} desabilitado={!podeChecklist} onPress={() => router.push('/checklist')} />
        {/* Retorno: só com viagem aberta (saída aprovada sem retorno). Ocorrências: Fase 9 */}
        <Botao variante="secundario" titulo="CHECKLIST DE RETORNO"
          subtitulo={veiculo.viagemAberta ? `Saída ${dataHora(veiculo.viagemAberta.saidaEm)} · ${formatarKm(veiculo.viagemAberta.kmSaida)}` : 'Sem viagem aberta'}
          desabilitado={!veiculo.viagemAberta} onPress={() => router.push({ pathname: '/checklist', params: { tipo: 'RETORNO' } })} />
        <Botao variante="secundario" titulo="REGISTRAR ABASTECIMENTO" subtitulo="Litros, valor, posto e comprovante"
          desabilitado={!podeChecklist} onPress={() => router.push('/abastecimento')} />
        <Botao variante="secundario" titulo="MANUTENÇÃO"
          subtitulo={veiculo.situacao.codigo === 'EM_MANUTENCAO' ? `Na oficina: ${veiculo.situacao.descricao}` : 'Status do caminhão e OS na oficina'}
          onPress={() => router.push('/manutencao')} />
        <View style={{ flexDirection: 'row', gap: espaco.md }}>
          <Botao style={{ flex: 1 }} variante="secundario" titulo="HISTÓRICO" subtitulo="Meus checklists" onPress={() => router.push('/inspecoes')} />
          <Botao style={{ flex: 1 }} variante="secundario" titulo="OCORRÊNCIAS" subtitulo="Em breve" desabilitado onPress={() => undefined} />
        </View>
        {erro ? <Aviso tipo="alerta">{erro.message}</Aviso> : null}
      </ScrollView>
    </SafeAreaView>
  );
}
