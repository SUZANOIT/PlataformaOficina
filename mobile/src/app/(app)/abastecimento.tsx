import * as Crypto from 'expo-crypto';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Image, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { dataDoAbastecimento, diasParaAjuste, lerDecimal, MAX_AJUSTE_DIAS, problemaAbastecimento, totalCalculado, type FormAbastecimento } from '../../lib/abastecimento';
import { apagarArquivoLocal, localizacaoAtual, tirarFoto, type FotoLocal } from '../../lib/dispositivo';
import { formatarKm } from '../../lib/km';
import { useSelecao } from '../../selecao/SelecaoProvider';
import { useFila } from '../../sync/FilaProvider';
import { Aviso, Botao, Campo, Cartao, estilos, Tela } from '../../ui/componentes';
import { cores, espaco, fonte } from '../../ui/theme';
import { useCombustiveis } from '../../ui/useCombustiveis';

/**
 * Registro de abastecimento do caminhão selecionado. Vai sempre pela fila de
 * envio: com sinal sai na hora; sem sinal fica no celular e é enviado sozinho.
 */
export default function Abastecimento() {
  const { dono, selecao } = useSelecao();
  const combustiveis = useCombustiveis();
  const fila = useFila();
  // Id e hora fixados ao abrir a tela: reenviar o mesmo registro nunca duplica
  const id = useRef(Crypto.randomUUID()).current;
  const criadoEm = useRef(new Date().toISOString()).current;
  const [f, setF] = useState<FormAbastecimento>({
    km: selecao ? String(selecao.km) : '', litros: '', valorLitro: '', valorTotal: '', postoNome: '', postoCnpj: '', observacoes: '',
  });
  const [totalManual, setTotalManual] = useState(false);
  const [foto, setFoto] = useState<(FotoLocal & { id: string }) | null>(null);
  const [aviso, setAviso] = useState<{ tipo: 'erro' | 'alerta'; texto: string } | null>(null);
  const [mostrarErro, setMostrarErro] = useState(false);
  const [enviando, setEnviando] = useState(false);

  if (!selecao || !dono) {
    return <Tela><Aviso tipo="alerta">Escolha o caminhão antes de registrar o abastecimento.</Aviso><Botao titulo="Escolher caminhão" onPress={() => router.replace('/veiculos')} /></Tela>;
  }

  const set = (campo: keyof FormAbastecimento, valor: string) => setF(atual => {
    const novo = { ...atual, [campo]: valor };
    // Total calculado enquanto o motorista não digitar outro valor (o da bomba)
    if (!totalManual && (campo === 'litros' || campo === 'valorLitro')) {
      const l = lerDecimal(novo.litros);
      const v = lerDecimal(novo.valorLitro);
      novo.valorTotal = l && v ? totalCalculado(l, v).toFixed(2).replace('.', ',') : '';
    }
    return novo;
  });

  const problema = problemaAbastecimento(f);

  const fotografar = async (origem: 'camera' | 'galeria') => {
    const novoId = Crypto.randomUUID();
    try {
      const r = await tirarFoto(novoId, origem);
      if (!r) return;
      if ('erro' in r) { setAviso({ tipo: 'alerta', texto: r.erro }); return; }
      if (foto) apagarArquivoLocal(foto.uri);
      setFoto({ id: novoId, ...r });
    } catch {
      setAviso({ tipo: 'erro', texto: 'Não foi possível obter a foto.' });
    }
  };

  const removerFoto = () => {
    if (foto) apagarArquivoLocal(foto.uri);
    setFoto(null);
  };

  const horaAgora = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const dataEscolhida = dataDoAbastecimento(f);

  const enviar = async () => {
    setMostrarErro(true);
    if (problema) return;
    const abastecidoEm = dataDoAbastecimento(f);
    if (!abastecidoEm) return;
    setEnviando(true);
    setAviso(null);
    try {
      const placa = selecao.veiculo.placa;
      const r = await fila.adicionar([
        {
          tipo: 'ABASTECIMENTO', id, dono, descricao: `Abastecimento · ${placa}`,
          payload: {
            id, vehicleId: selecao.veiculo.id, km: Number(f.km.replace(/\D/g, '')), combustivel: f.combustivel!, tanqueCheio: f.tanqueCheio!,
            litros: lerDecimal(f.litros)!, valorLitro: lerDecimal(f.valorLitro)!, valorTotal: lerDecimal(f.valorTotal)!,
            postoNome: f.postoNome.trim() || null, postoCnpj: f.postoCnpj.replace(/\D/g, '') || null, observacoes: f.observacoes.trim() || null,
            abastecidoEm: abastecidoEm.toISOString(), criadoEm, localizacao: await localizacaoAtual(),
          },
        },
        ...(foto ? [{
          tipo: 'ARQUIVO' as const, id: foto.id, dono, dependeDe: id, descricao: `Comprovante · ${placa}`,
          payload: { id: foto.id, registroTipo: 'ABASTECIMENTO' as const, registroId: id, tipo: 'COMPROVANTE' as const, capturadoEm: foto.capturadoEm, uri: foto.uri, mimeType: foto.mimeType },
        }] : []),
      ]);
      const recusado = r?.recusados.find(i => i.id === id);
      if (recusado) {
        // Recusado pelo servidor (ex.: caminhão desvinculado): mostra o motivo; o registro fica em Envios
        setAviso({ tipo: 'erro', texto: 'O servidor recusou o abastecimento. Veja o motivo em Envios pendentes.' });
        return;
      }
      router.replace({ pathname: '/envios', params: { novo: r?.enviados.some(i => i.id === id) ? 'enviado' : '1' } });
    } catch {
      setAviso({ tipo: 'erro', texto: 'Não foi possível salvar o abastecimento no celular.' });
    } finally {
      setEnviando(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
      <ScrollView contentContainerStyle={estilos.conteudo} keyboardShouldPersistTaps="handled">
        <Cartao style={{ borderLeftWidth: 6, borderLeftColor: cores.marca }}>
          <Text style={{ fontSize: fonte.grande, fontWeight: '900', color: cores.texto }}>{selecao.veiculo.placa}</Text>
          <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>{selecao.veiculo.marca} {selecao.veiculo.modelo} · último KM {formatarKm(selecao.km)}</Text>
        </Cartao>
        {aviso ? <Aviso tipo={aviso.tipo}>{aviso.texto}</Aviso> : null}

        <Cartao>
          <Text style={estilos.rotulo}>Data do abastecimento</Text>
          {!f.ajusteData ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: espaco.sm }}>
              <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.texto }}>Agora · {new Date().toLocaleDateString('pt-BR')}</Text>
              <Botao variante="texto" titulo="Ajustar data" onPress={() => setF(x => ({ ...x, ajusteData: { diasAtras: 0, hora: horaAgora() } }))} />
            </View>
          ) : (
            <View style={{ gap: espaco.sm }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: espaco.xs }} accessibilityRole="radiogroup" accessibilityLabel="Dia do abastecimento">
                {diasParaAjuste().map(d => {
                  const marcado = f.ajusteData?.diasAtras === d.diasAtras;
                  return (
                    <Pressable key={d.diasAtras} accessibilityRole="radio" accessibilityState={{ checked: marcado }} accessibilityLabel={`${d.rotulo}, ${d.dataCurta}`}
                      onPress={() => setF(x => ({ ...x, ajusteData: { hora: x.ajusteData?.hora || horaAgora(), diasAtras: d.diasAtras } }))}
                      style={{ minHeight: 48, minWidth: '22%', flexGrow: 1, paddingHorizontal: 8, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 2,
                        borderColor: marcado ? cores.marcaTexto : cores.borda, backgroundColor: marcado ? '#FFE8CC' : cores.superficie }}>
                      <Text style={{ fontSize: fonte.pequena + 1, fontWeight: '800', color: cores.texto }}>{d.rotulo}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <Campo rotulo="Hora (ex.: 14:30)" value={f.ajusteData.hora} keyboardType="numbers-and-punctuation" maxLength={5}
                onChangeText={t => setF(x => ({ ...x, ajusteData: { diasAtras: x.ajusteData?.diasAtras ?? 0, hora: t } }))} />
              <Aviso tipo="info">
                {dataEscolhida ? `Abastecimento em ${dataEscolhida.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}. ` : ''}
                O registro fica marcado como data ajustada (até {MAX_AJUSTE_DIAS} dias).
              </Aviso>
              <Botao variante="texto" titulo="Usar data e hora de agora" onPress={() => setF(x => ({ ...x, ajusteData: null }))} />
            </View>
          )}
        </Cartao>

        <Campo rotulo="Quilometragem (km)" value={f.km} keyboardType="number-pad" maxLength={7}
          onChangeText={t => set('km', t.replace(/\D/g, ''))} />

        <View style={{ gap: espaco.xs }}>
          <Text style={estilos.rotulo}>Combustível</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: espaco.xs }} accessibilityRole="radiogroup" accessibilityLabel="Combustível">
            {combustiveis.map(({ codigo: c, nome }) => {
              const marcado = f.combustivel === c;
              return (
                <Pressable key={c} accessibilityRole="radio" accessibilityState={{ checked: marcado }} onPress={() => setF(x => ({ ...x, combustivel: c }))}
                  style={{ minHeight: 52, minWidth: '30%', flexGrow: 1, paddingHorizontal: 10, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 2,
                    borderColor: marcado ? cores.marcaTexto : cores.borda, backgroundColor: marcado ? '#FFE8CC' : cores.superficie }}>
                  <Text style={{ fontSize: fonte.normal, fontWeight: '800', color: cores.texto, textAlign: 'center' }}>{nome}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: espaco.sm }}>
          <View style={{ flex: 1 }}><Campo rotulo="Litros" value={f.litros} keyboardType="decimal-pad" placeholder="0,000" onChangeText={t => set('litros', t)} /></View>
          <View style={{ flex: 1 }}><Campo rotulo="R$ por litro" value={f.valorLitro} keyboardType="decimal-pad" placeholder="0,000" onChangeText={t => set('valorLitro', t)} /></View>
        </View>
        <Campo rotulo="Valor total (R$)" value={f.valorTotal} keyboardType="decimal-pad" placeholder="0,00"
          dica="Calculado; corrija se o cupom mostrar outro valor."
          onChangeText={t => { setTotalManual(true); setF(x => ({ ...x, valorTotal: t })); }} />
        <View style={{ gap: espaco.xs }}>
          <Text style={estilos.rotulo}>Como ficou o tanque após o abastecimento?</Text>
          <View style={{ flexDirection: 'row', gap: espaco.sm }} accessibilityRole="radiogroup" accessibilityLabel="Como ficou o tanque após o abastecimento">
            {([[true, 'TANQUE CHEIO', 'Completou o tanque'], [false, 'PARCIAL', 'Não completou']] as const).map(([valor, titulo, sub]) => {
              const marcado = f.tanqueCheio === valor;
              return (
                <Pressable key={titulo} accessibilityRole="radio" accessibilityState={{ checked: marcado }} accessibilityLabel={titulo}
                  onPress={() => setF(x => ({ ...x, tanqueCheio: valor }))}
                  style={{ flex: 1, minHeight: 64, padding: 10, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 2,
                    borderColor: marcado ? cores.marcaTexto : cores.borda, backgroundColor: marcado ? '#FFE8CC' : cores.superficie }}>
                  <Text style={{ fontSize: fonte.normal, fontWeight: '900', color: cores.texto }}>{titulo}</Text>
                  <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>{sub}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>Usado no cálculo do consumo (km/l) entre dois tanques cheios.</Text>
        </View>
        <Campo rotulo="Posto (opcional)" value={f.postoNome} maxLength={120} onChangeText={t => set('postoNome', t)} />
        <Campo rotulo="CNPJ do posto (opcional)" value={f.postoCnpj} keyboardType="number-pad" maxLength={18} onChangeText={t => set('postoCnpj', t)} />
        <Campo rotulo="Observações (opcional)" value={f.observacoes} multiline maxLength={2000}
          style={{ minHeight: 80, textAlignVertical: 'top', paddingTop: 12 }} onChangeText={t => set('observacoes', t)} />

        <Cartao>
          <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.texto }}>Comprovante ou nota fiscal</Text>
          {foto ? <Image source={{ uri: foto.uri }} style={{ width: '100%', height: 220, borderRadius: 12, backgroundColor: cores.bordaSuave }} resizeMode="contain" accessibilityLabel="Foto do comprovante" /> : null}
          <View style={{ flexDirection: 'row', gap: espaco.sm }}>
            <Botao style={{ flex: 1 }} variante="secundario" titulo={foto ? 'NOVA FOTO' : 'FOTOGRAFAR'} onPress={() => fotografar('camera')} />
            <Botao style={{ flex: 1 }} variante="secundario" titulo="GALERIA" onPress={() => fotografar('galeria')} />
          </View>
          {foto ? <Botao variante="texto" titulo="Remover foto" onPress={removerFoto} /> : <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>Opcional.</Text>}
        </Cartao>

        {mostrarErro && problema ? <Aviso tipo="alerta">{problema}</Aviso> : null}
        <Botao titulo="REGISTRAR ABASTECIMENTO" carregando={enviando} onPress={enviar}
          subtitulo="Sem internet, fica salvo e é enviado depois" />
      </ScrollView>
    </SafeAreaView>
  );
}
