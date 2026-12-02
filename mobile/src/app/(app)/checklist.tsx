import * as Crypto from 'expo-crypto';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError, type Combustivel, type CondicaoGeral, type ItemChecklist, type ModeloChecklist, type RespostaValor, type TipoChecklist } from '../../api';
import {
  chegadaPendente, COMBUSTIVEL_ROTULO, CONDICAO_ROTULO, fotosParaFila, GRAVIDADE_ROTULO, itemPendente, MIN_DESCRICAO, montarEnvio, novoRascunho, pendencias, progresso, reconciliar, resumo, type FotoRascunho, type Rascunho,
} from '../../lib/checklist';
import { apagarArquivoLocal, localizacaoAtual, tirarFoto } from '../../lib/dispositivo';
import { useFila } from '../../sync/FilaProvider';
import { formatarKm, lerKm } from '../../lib/km';
import { apagarRascunho, lerRascunho, salvarRascunho } from '../../lib/rascunhoStore';
import { useSelecao } from '../../selecao/SelecaoProvider';
import { Aviso, Botao, Carregando, Cartao, estilos, Tela } from '../../ui/componentes';
import { cores, espaco, fonte } from '../../ui/theme';

const OPCOES: { valor: RespostaValor; rotulo: string; cor: string; fundo: string }[] = [
  { valor: 'OK', rotulo: 'OK', cor: cores.sucesso, fundo: cores.sucessoFundo },
  { valor: 'NAO_OK', rotulo: 'NÃO OK', cor: cores.erro, fundo: cores.erroFundo },
  { valor: 'NA', rotulo: 'N/A', cor: cores.textoSuave, fundo: cores.bordaSuave },
];

/** Cartão de um item. Memorizado: digitar em um item não redesenha os outros. */
const ItemCartao = memo(function ItemCartao({ item, resposta, onResponder, onDescrever, destacar, fotos, onFoto, onRemoverFoto }: {
  item: ItemChecklist;
  resposta?: Rascunho['respostas'][string];
  onResponder: (itemId: string, v: RespostaValor) => void;
  onDescrever: (itemId: string, texto: string) => void;
  destacar: boolean;
  fotos: FotoRascunho[];
  onFoto: (itemId: string | null) => void;
  onRemoverFoto: (id: string) => void;
}) {
  const naoOk = resposta?.resposta === 'NAO_OK';
  const faltaDescricao = naoOk && (resposta?.observacao || '').trim().length < MIN_DESCRICAO;
  return (
    <View style={{
      backgroundColor: cores.superficie, borderRadius: 16, padding: espaco.md, gap: espaco.sm,
      borderWidth: destacar && itemPendente(resposta) ? 3 : 1,
      borderColor: destacar && itemPendente(resposta) ? cores.alerta : naoOk ? cores.erro : cores.bordaSuave,
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: espaco.sm }}>
        <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.texto, flexShrink: 1 }}>{item.descricao}</Text>
        {item.impeditivo ? (
          <Text style={{ fontSize: 13, fontWeight: '800', color: cores.erro }} accessibilityLabel="Item impeditivo">IMPEDITIVO</Text>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', gap: espaco.sm }} accessibilityRole="radiogroup" accessibilityLabel={item.descricao}>
        {OPCOES.filter(o => o.valor !== 'NA' || item.permiteNa).map(o => {
          const marcado = resposta?.resposta === o.valor;
          return (
            <Pressable
              key={o.valor}
              accessibilityRole="radio"
              accessibilityState={{ checked: marcado }}
              accessibilityLabel={o.valor === 'NA' ? 'Não se aplica' : o.rotulo}
              onPress={() => onResponder(item.id, o.valor)}
              style={({ pressed }) => ({
                flex: 1, minHeight: 56, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
                borderWidth: 2, borderColor: marcado ? o.cor : cores.borda,
                backgroundColor: marcado ? o.fundo : pressed ? cores.bordaSuave : cores.superficie,
              })}
            >
              <Text style={{ fontSize: fonte.normal, fontWeight: '900', color: marcado ? o.cor : cores.texto }}>{o.rotulo}</Text>
            </Pressable>
          );
        })}
      </View>
      {naoOk ? (
        <View style={{ gap: espaco.xs }}>
          <Text style={estilos.rotulo}>Descreva o problema</Text>
          <TextInput
            value={resposta?.observacao || ''}
            onChangeText={t => onDescrever(item.id, t)}
            placeholder="Ex.: pneu dianteiro esquerdo careca"
            placeholderTextColor={cores.textoSuave}
            multiline
            maxLength={1000}
            accessibilityLabel={`Descrição do problema em ${item.descricao}`}
            style={[estilos.campo, { minHeight: 80, fontSize: fonte.normal, paddingTop: 12, textAlignVertical: 'top', borderColor: faltaDescricao ? cores.erro : cores.borda }]}
          />
          <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>
            Gravidade definida pela oficina: <Text style={{ fontWeight: '800' }}>{GRAVIDADE_ROTULO[item.gravidade]}</Text>
            {item.impeditivo ? ' · bloqueia o caminhão' : ''}
          </Text>
          <Fotos fotos={fotos} onRemover={onRemoverFoto} />
          <Botao variante="secundario" titulo={fotos.length ? 'TIRAR OUTRA FOTO' : 'TIRAR FOTO DO PROBLEMA'}
            subtitulo={item.fotoObrigatoria ? 'Foto recomendada pela oficina' : undefined} onPress={() => onFoto(item.id)} />
        </View>
      ) : null}
    </View>
  );
});

const SEM_FOTOS: FotoRascunho[] = [];

/** Miniaturas das fotos tiradas (toque longo remove). */
function Fotos({ fotos, onRemover }: { fotos: FotoRascunho[]; onRemover: (id: string) => void }) {
  if (!fotos.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: espaco.xs }}>
      {fotos.map(f => (
        <Pressable key={f.id} onLongPress={() => onRemover(f.id)} accessibilityRole="imagebutton" accessibilityLabel="Foto tirada. Toque e segure para remover.">
          <Image source={{ uri: f.uri }} style={{ width: 84, height: 84, borderRadius: 10, backgroundColor: cores.bordaSuave }} />
        </Pressable>
      ))}
      <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave, width: '100%' }}>Toque e segure uma foto para remover.</Text>
    </View>
  );
}

/** Opções grandes lado a lado (combustível, condição geral). */
function Opcoes<T extends string>({ rotulo, opcoes, valor, onEscolher }: { rotulo: string; opcoes: Record<T, string>; valor?: T; onEscolher: (v: T) => void }) {
  return (
    <View style={{ gap: espaco.xs }}>
      <Text style={estilos.rotulo}>{rotulo}</Text>
      <View style={{ flexDirection: 'row', gap: espaco.xs }} accessibilityRole="radiogroup" accessibilityLabel={rotulo}>
        {(Object.keys(opcoes) as T[]).map(k => {
          const marcado = valor === k;
          return (
            <Pressable key={k} accessibilityRole="radio" accessibilityState={{ checked: marcado }} accessibilityLabel={opcoes[k]} onPress={() => onEscolher(k)}
              style={({ pressed }) => ({
                flex: 1, minHeight: 56, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 2,
                borderColor: marcado ? cores.marcaTexto : cores.borda, backgroundColor: marcado ? '#FFE8CC' : pressed ? cores.bordaSuave : cores.superficie,
              })}>
              <Text style={{ fontSize: fonte.normal, fontWeight: '900', color: cores.texto }}>{opcoes[k]}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function Checklist() {
  const params = useLocalSearchParams<{ tipo?: string }>();
  const tipo: TipoChecklist = params.tipo === 'RETORNO' ? 'RETORNO' : 'PRE_VIAGEM';
  const retorno = tipo === 'RETORNO';
  const { dono, selecao, atualizarVeiculo, escolher } = useSelecao();
  const fila = useFila();
  const [kmSaida, setKmSaida] = useState(0);
  const [kmTexto, setKmTexto] = useState('');
  const [modelo, setModelo] = useState<ModeloChecklist | null>(null);
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  // índice da categoria; -1 = dados de chegada (retorno); categorias.length = resumo
  const [passo, setPasso] = useState(tipo === 'RETORNO' ? -1 : 0);
  const [destacar, setDestacar] = useState(false);
  const [declaracao, setDeclaracao] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: 'erro' | 'alerta'; texto: string; corrigirKm?: boolean } | null>(null);
  const rolagem = useRef<ScrollViewInstance>(null);
  const navigation = useNavigation();

  const vehicleId = selecao?.veiculo.id;
  const km = selecao?.km;

  // Carrega o modelo e o rascunho salvo (se houver) deste caminhão
  useEffect(() => {
    if (!dono || !vehicleId || km === undefined) return;
    let ativo = true;
    (async () => {
      try {
        // Retorno: precisa de uma viagem aberta (saída aprovada ainda sem retorno)
        let saidaKm = 0;
        if (tipo === 'RETORNO') {
          const v = await api.veiculo(vehicleId);
          if (!v.viagemAberta) throw new ApiError(409, 'Não há viagem aberta para este caminhão. Faça o checklist pré-viagem antes de sair.');
          saidaKm = v.viagemAberta.kmSaida;
        }
        const m = await api.modeloChecklist(tipo);
        const salvo = await lerRascunho(dono, vehicleId, tipo);
        let r = salvo ? reconciliar(salvo, m) : novoRascunho(Crypto.randomUUID(), vehicleId, tipo === 'RETORNO' ? 0 : km, m);
        if (tipo === 'PRE_VIAGEM' && r.km !== km) r = { ...r, km }; // KM corrigido na tela de quilometragem
        if (!ativo) return;
        setKmSaida(saidaKm);
        setKmTexto(r.tipo === 'RETORNO' && r.km ? String(r.km) : '');
        setModelo(m);
        setRascunho(r);
        if (salvo && salvo.modeloVersao !== m.versao) setAviso({ tipo: 'alerta', texto: 'A oficina atualizou o checklist. Suas respostas foram mantidas; responda os itens novos.' });
      } catch (e) {
        if (ativo) setErroCarga(e instanceof ApiError ? e.message : 'Não foi possível abrir o checklist.');
      }
    })();
    return () => { ativo = false; };
  }, [dono, vehicleId, km, tipo]);

  // Título do cabeçalho: atualizado só quando muda (setOptions a cada render sobrecarrega a thread de interface)
  const titulo = modelo && passo >= modelo.categorias.length ? 'Revisar e enviar' : retorno ? 'Checklist de retorno' : 'Checklist pré-viagem';
  useEffect(() => { navigation.setOptions({ title: titulo }); }, [navigation, titulo]);

  const atualizar = useCallback((fn: (r: Rascunho) => Rascunho) => {
    setRascunho(atual => (atual ? fn(atual) : atual));
  }, []);

  // Rascunho gravado no aparelho com um pequeno atraso (não a cada tecla); ao sair da tela, grava o que faltar
  const aGravar = useRef<Rascunho | null>(null);
  const enviado = useRef(false);
  useEffect(() => {
    if (!rascunho || !dono || enviado.current) return;
    aGravar.current = rascunho;
    const t = setTimeout(() => { salvarRascunho(dono, rascunho); aGravar.current = null; }, 400);
    return () => clearTimeout(t);
  }, [rascunho, dono]);
  useEffect(() => () => {
    if (dono && aGravar.current && !enviado.current) salvarRascunho(dono, aGravar.current);
  }, [dono]);

  const responder = useCallback((itemId: string, v: RespostaValor) => atualizar(r => ({
    ...r,
    respostas: { ...r.respostas, [itemId]: { ...r.respostas[itemId], resposta: v, respondidoEm: new Date().toISOString() } },
  })), [atualizar]);
  const descrever = useCallback((itemId: string, texto: string) => atualizar(r => ({
    ...r,
    respostas: { ...r.respostas, [itemId]: { ...r.respostas[itemId], observacao: texto } },
  })), [atualizar]);

  const fotografar = useCallback(async (itemId: string | null) => {
    const id = Crypto.randomUUID();
    try {
      const f = await tirarFoto(id);
      if (!f) return;
      if ('erro' in f) { setAviso({ tipo: 'alerta', texto: f.erro }); return; }
      atualizar(r => ({ ...r, fotos: [...(r.fotos || []), { id, itemId, ...f }] }));
    } catch {
      setAviso({ tipo: 'erro', texto: 'Não foi possível tirar a foto.' });
    }
  }, [atualizar]);
  const removerFoto = useCallback((id: string) => atualizar(r => {
    const f = (r.fotos || []).find(x => x.id === id);
    if (f) apagarArquivoLocal(f.uri);
    return { ...r, fotos: (r.fotos || []).filter(x => x.id !== id) };
  }), [atualizar]);

  // Fotos por item com referência estável (os cartões memorizados não redesenham a cada tecla)
  const fotosRascunho = rascunho?.fotos;
  const fotosPorItem = useMemo(() => {
    const m = new Map<string, FotoRascunho[]>();
    for (const f of fotosRascunho || []) if (f.itemId) m.set(f.itemId, [...(m.get(f.itemId) || []), f]);
    return m;
  }, [fotosRascunho]);

  const irPara = (p: number) => {
    setPasso(p);
    setDestacar(false);
    rolagem.current?.scrollTo({ y: 0, animated: false });
  };

  if (!selecao) {
    return <Tela><Aviso tipo="alerta">Escolha o caminhão e informe o KM antes do checklist.</Aviso><Botao titulo="Escolher caminhão" onPress={() => router.replace('/veiculos')} /></Tela>;
  }
  if (erroCarga) {
    return <Tela><Aviso tipo="erro">{erroCarga}</Aviso><Botao titulo="Voltar" onPress={() => router.back()} /></Tela>;
  }
  if (!modelo || !rascunho) return <Carregando texto="Abrindo o checklist…" />;

  const categorias = modelo.categorias;
  const naChegada = passo < 0;
  const noResumo = passo >= categorias.length;
  const prog = progresso(modelo, rascunho);
  const cat = categorias[Math.min(Math.max(passo, 0), categorias.length - 1)];
  const faltaChegada = chegadaPendente(rascunho, kmSaida);
  const pendentesCat = cat.itens.filter(it => itemPendente(rascunho.respostas[it.id]));


  const avancar = () => {
    if (naChegada) {
      if (faltaChegada) { setDestacar(true); return; }
      irPara(0);
      return;
    }
    if (pendentesCat.length) { setDestacar(true); rolagem.current?.scrollTo({ y: 0, animated: true }); return; }
    irPara(passo + 1);
  };

  const enviar = async () => {
    setEnviando(true);
    setAviso(null);
    // Localização é opcional: sem permissão ou sem GPS o envio segue
    const envio = { ...montarEnvio(modelo, rascunho), localizacao: await localizacaoAtual() };
    const placa = selecao?.veiculo.placa || '';
    const fotos = dono ? fotosParaFila(rascunho, dono, placa) : [];
    try {
      const r = await api.enviarInspecao(envio);
      enviado.current = true; // nada mais grava o rascunho depois do envio
      aGravar.current = null;
      if (dono) await apagarRascunho(dono, rascunho.vehicleId, rascunho.tipo);
      // Fotos vão pela fila (enviam em segundo plano e sobrevivem à falta de sinal)
      if (fotos.length) fila.adicionar(fotos).catch(() => undefined);
      if (r.veiculoAtual) {
        // Retorno: o KM de chegada passa a ser o KM do caminhão no aparelho
        if (retorno) await escolher(r.veiculoAtual, rascunho.km);
        else await atualizarVeiculo(r.veiculoAtual);
      }
      router.replace({ pathname: '/inspecoes/[id]', params: { id: r.id, novo: '1' } });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'MODELO_DESATUALIZADO' && e.data?.modelo) {
        const m = e.data.modelo as ModeloChecklist;
        setModelo(m);
        atualizar(r => reconciliar(r, m));
        setAviso({ tipo: 'alerta', texto: 'A oficina atualizou o checklist agora há pouco. Suas respostas foram mantidas; confira os itens pendentes e envie de novo.' });
      } else if (e instanceof ApiError && e.code === 'KM_MENOR') {
        setAviso({ tipo: 'erro', texto: e.message, corrigirKm: true });
      } else if (e instanceof ApiError && e.semConexao && dono) {
        // Sem conexão: o checklist e as fotos vão para a fila e são enviados sozinhos quando o sinal voltar
        await fila.adicionar([
          { tipo: 'INSPECAO', id: rascunho.id, dono, payload: envio, rascunho, descricao: `Checklist ${retorno ? 'de retorno' : 'pré-viagem'} · ${placa}` },
          ...fotos,
        ]);
        enviado.current = true;
        aGravar.current = null;
        await apagarRascunho(dono, rascunho.vehicleId, rascunho.tipo);
        router.replace({ pathname: '/envios', params: { novo: '1' } });
      } else {
        setAviso({ tipo: 'erro', texto: e instanceof ApiError ? e.message : 'Não foi possível enviar o checklist.' });
      }
    } finally {
      setEnviando(false);
    }
  };

  const r = resumo(modelo, rascunho);
  const pend = pendencias(modelo, rascunho);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: cores.fundo }} edges={['bottom', 'left', 'right']}>
      {/* Progresso */}
      <View style={{ backgroundColor: cores.superficie, paddingHorizontal: espaco.md, paddingVertical: espaco.sm, gap: 6, borderBottomWidth: 1, borderColor: cores.bordaSuave }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={{ fontSize: fonte.normal, fontWeight: '900', color: cores.texto }}>{selecao.veiculo.placa}{rascunho.km ? ` · ${formatarKm(rascunho.km)}` : ''}</Text>
          <Text style={{ fontSize: fonte.normal, fontWeight: '700', color: cores.textoSuave }} accessibilityLabel={`${prog.feitos} de ${prog.total} itens respondidos`}>{prog.feitos}/{prog.total}</Text>
        </View>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: cores.bordaSuave, overflow: 'hidden' }}>
          <View style={{ height: 8, width: `${(prog.feitos / prog.total) * 100}%`, backgroundColor: cores.marca }} />
        </View>
      </View>

      <ScrollView ref={rolagem} contentContainerStyle={estilos.conteudo} keyboardShouldPersistTaps="handled">
        {aviso ? (
          <View style={{ gap: espaco.sm }}>
            <Aviso tipo={aviso.tipo}>{aviso.texto}</Aviso>
            {aviso.corrigirKm ? <Botao variante="secundario" titulo="Corrigir KM" onPress={() => router.push({ pathname: '/km', params: { id: rascunho.vehicleId } })} /> : null}
          </View>
        ) : null}

        {naChegada ? (
          <>
            <Text style={estilos.titulo} accessibilityRole="header">Chegada</Text>
            <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>Encerramento da viagem. Saída com {formatarKm(kmSaida)}.</Text>
            <View style={{ gap: espaco.xs }}>
              <Text style={estilos.rotulo}>Quilometragem de chegada (km)</Text>
              <TextInput
                value={kmTexto}
                onChangeText={t => {
                  const limpo = t.replace(/\D/g, '').slice(0, 7);
                  setKmTexto(limpo);
                  atualizar(r => ({ ...r, km: lerKm(limpo) || 0 }));
                }}
                keyboardType="number-pad"
                placeholder={String(kmSaida)}
                placeholderTextColor={cores.textoSuave}
                accessibilityLabel="Quilometragem de chegada"
                style={estilos.campo}
              />
              {rascunho.km >= kmSaida && rascunho.km > 0 ? (
                <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>Rodados na viagem: {formatarKm(rascunho.km - kmSaida)}</Text>
              ) : null}
            </View>
            <Opcoes<Combustivel> rotulo="Combustível" opcoes={COMBUSTIVEL_ROTULO} valor={rascunho.combustivel} onEscolher={v => atualizar(r => ({ ...r, combustivel: v }))} />
            <Opcoes<CondicaoGeral> rotulo="Condição geral do caminhão" opcoes={CONDICAO_ROTULO} valor={rascunho.condicaoGeral} onEscolher={v => atualizar(r => ({ ...r, condicaoGeral: v }))} />
            {destacar && faltaChegada ? <Aviso tipo="alerta">{faltaChegada}</Aviso> : null}
            <Botao titulo="CONTINUAR" onPress={avancar} />
          </>
        ) : !noResumo ? (
          <>
            <Text style={estilos.titulo} accessibilityRole="header">{cat.codigo}. {cat.nome}</Text>
            <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>Categoria {passo + 1} de {categorias.length}. Responda cada item olhando o caminhão.</Text>
            {destacar && pendentesCat.length ? (
              <Aviso tipo="alerta">Faltam {pendentesCat.length} item(ns) nesta categoria. Em NÃO OK, descreva o problema.</Aviso>
            ) : null}
            {cat.itens.map(it => (
              <ItemCartao key={it.id} item={it} resposta={rascunho.respostas[it.id]} destacar={destacar}
                onResponder={responder} onDescrever={descrever}
                fotos={fotosPorItem.get(it.id) || SEM_FOTOS} onFoto={fotografar} onRemoverFoto={removerFoto} />
            ))}
            <Botao titulo={passo === categorias.length - 1 ? 'REVISAR E ENVIAR' : 'PRÓXIMA CATEGORIA'} onPress={avancar} />
            {passo > 0 || retorno ? <Botao variante="texto" titulo={passo > 0 ? 'Categoria anterior' : 'Dados de chegada'} onPress={() => irPara(passo - 1)} /> : null}
          </>
        ) : (
          <>
            {retorno ? (
              <Cartao style={faltaChegada ? { borderColor: cores.alerta, borderWidth: 2 } : undefined}>
                <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.texto }}>Chegada</Text>
                <Text style={{ fontSize: fonte.normal, color: cores.texto }}>
                  {rascunho.km ? `${formatarKm(rascunho.km)} · rodados ${formatarKm(Math.max(rascunho.km - kmSaida, 0))}` : 'KM não informado'}
                </Text>
                <Text style={{ fontSize: fonte.normal, color: cores.texto }}>
                  Combustível: {rascunho.combustivel ? COMBUSTIVEL_ROTULO[rascunho.combustivel] : '—'} · Condição: {rascunho.condicaoGeral ? CONDICAO_ROTULO[rascunho.condicaoGeral] : '—'}
                </Text>
                {faltaChegada ? <Text style={{ fontSize: fonte.normal, color: cores.alerta, fontWeight: '700' }}>{faltaChegada}</Text> : null}
                <Botao variante="secundario" titulo="Alterar dados de chegada" onPress={() => irPara(-1)} />
              </Cartao>
            ) : null}

            {pend.length ? (
              <Cartao style={{ borderColor: cores.alerta, borderWidth: 2 }}>
                <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.alerta }}>Faltam {pend.length} item(ns)</Text>
                {categorias.filter(c => c.itens.some(it => pend.includes(it))).map(c => (
                  <Botao key={c.codigo} variante="secundario" titulo={`${c.codigo}. ${c.nome}`}
                    subtitulo={`${c.itens.filter(it => pend.includes(it)).length} pendente(s)`} onPress={() => irPara(categorias.indexOf(c))} />
                ))}
              </Cartao>
            ) : null}

            <Cartao style={{
              borderWidth: 2,
              borderColor: r.previsao === 'REPROVADO' ? cores.erro : r.previsao === 'APROVADO' ? cores.sucesso : cores.alerta,
              backgroundColor: r.previsao === 'REPROVADO' ? cores.erroFundo : r.previsao === 'APROVADO' ? cores.sucessoFundo : cores.alertaFundo,
            }}>
              <Text style={{ fontSize: fonte.titulo, fontWeight: '900', color: r.previsao === 'REPROVADO' ? cores.erro : r.previsao === 'APROVADO' ? cores.sucesso : cores.alerta }}>
                {r.previsao === 'REPROVADO' ? 'Será REPROVADO' : r.previsao === 'APROVADO' ? 'Tudo OK' : 'Aprovado com ressalvas'}
              </Text>
              <Text style={{ fontSize: fonte.normal, color: cores.texto, lineHeight: 24 }}>
                {r.previsao === 'REPROVADO'
                  ? `${r.impeditivos.length} falha(s) impeditiva(s). O caminhão fica bloqueado até a oficina resolver. Não saia com ele.`
                  : r.previsao === 'APROVADO'
                    ? 'Nenhum problema marcado.'
                    : `${r.naoOk.length} problema(s) não impeditivo(s) serão informados à oficina.`}
              </Text>
              <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>
                {retorno ? 'O sistema compara com o checklist de saída e aponta as avarias novas. ' : ''}O resultado final é confirmado pelo sistema após o envio.
              </Text>
            </Cartao>

            {r.naoOk.length ? (
              <Cartao>
                <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.texto }}>Itens NÃO OK</Text>
                {r.naoOk.map(it => (
                  <View key={it.id} style={{ borderTopWidth: 1, borderColor: cores.bordaSuave, paddingTop: espaco.sm, gap: 2 }}>
                    <Text style={{ fontSize: fonte.normal, fontWeight: '800', color: it.impeditivo ? cores.erro : cores.texto }}>
                      {it.descricao} · {GRAVIDADE_ROTULO[it.gravidade]}{it.impeditivo ? ' · IMPEDITIVO' : ''}
                    </Text>
                    <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>{rascunho.respostas[it.id]?.observacao}</Text>
                  </View>
                ))}
              </Cartao>
            ) : null}

            <Cartao>
              <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.texto }}>Fotos do caminhão (opcional)</Text>
              <Fotos fotos={(rascunho.fotos || []).filter(f => !f.itemId)} onRemover={removerFoto} />
              <Botao variante="secundario" titulo="TIRAR FOTO" onPress={() => fotografar(null)} />
            </Cartao>

            <View style={{ gap: espaco.xs }}>
              <Text style={estilos.rotulo}>Observações (opcional)</Text>
              <TextInput
                value={rascunho.observacoes || ''}
                onChangeText={t => atualizar(x => ({ ...x, observacoes: t }))}
                multiline
                maxLength={2000}
                placeholder="Algo mais que a oficina ou o gestor devam saber"
                placeholderTextColor={cores.textoSuave}
                accessibilityLabel="Observações"
                style={[estilos.campo, { minHeight: 90, fontSize: fonte.normal, paddingTop: 12, textAlignVertical: 'top' }]}
              />
            </View>

            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: declaracao }}
              onPress={() => setDeclaracao(d => !d)}
              style={{ flexDirection: 'row', gap: espaco.md, alignItems: 'flex-start', backgroundColor: cores.superficie, borderRadius: 16, padding: espaco.md, borderWidth: 2, borderColor: declaracao ? cores.marca : cores.borda }}
            >
              <View style={{ width: 30, height: 30, borderRadius: 6, borderWidth: 2, borderColor: declaracao ? cores.marca : cores.borda, backgroundColor: declaracao ? cores.marca : cores.superficie, alignItems: 'center', justifyContent: 'center' }}>
                {declaracao ? <Text style={{ fontWeight: '900', color: cores.escuro, fontSize: 18 }}>✓</Text> : null}
              </View>
              <Text style={{ flex: 1, fontSize: fonte.normal, color: cores.texto, lineHeight: 24 }}>
                Declaro que fiz esta inspeção pessoalmente no caminhão {selecao.veiculo.placa} e que as respostas são verdadeiras.
              </Text>
            </Pressable>

            <Botao titulo="ENVIAR CHECKLIST" carregando={enviando} desabilitado={!declaracao || pend.length > 0 || !!faltaChegada} onPress={enviar}
              subtitulo={faltaChegada ? 'Informe os dados de chegada' : pend.length ? 'Responda todos os itens' : !declaracao ? 'Confirme a declaração' : undefined} />
            <Botao variante="texto" titulo="Voltar aos itens" onPress={() => irPara(categorias.length - 1)} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
