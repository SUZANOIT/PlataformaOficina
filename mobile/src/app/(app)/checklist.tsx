import * as Crypto from 'expo-crypto';
import { router, Stack } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError, type ItemChecklist, type ModeloChecklist, type RespostaValor } from '../../api';
import {
  GRAVIDADE_ROTULO, itemPendente, MIN_DESCRICAO, montarEnvio, novoRascunho, pendencias, progresso, reconciliar, resumo, type Rascunho,
} from '../../lib/checklist';
import { formatarKm } from '../../lib/km';
import { apagarRascunho, lerRascunho, salvarRascunho } from '../../lib/rascunhoStore';
import { useSelecao } from '../../selecao/SelecaoProvider';
import { Aviso, Botao, Carregando, Cartao, estilos, Tela } from '../../ui/componentes';
import { cores, espaco, fonte } from '../../ui/theme';

const OPCOES: { valor: RespostaValor; rotulo: string; cor: string; fundo: string }[] = [
  { valor: 'OK', rotulo: 'OK', cor: cores.sucesso, fundo: cores.sucessoFundo },
  { valor: 'NAO_OK', rotulo: 'NÃO OK', cor: cores.erro, fundo: cores.erroFundo },
  { valor: 'NA', rotulo: 'N/A', cor: cores.textoSuave, fundo: cores.bordaSuave },
];

function ItemCartao({ item, resposta, onResponder, onDescrever, destacar }: {
  item: ItemChecklist;
  resposta?: Rascunho['respostas'][string];
  onResponder: (v: RespostaValor) => void;
  onDescrever: (texto: string) => void;
  destacar: boolean;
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
              onPress={() => onResponder(o.valor)}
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
            onChangeText={onDescrever}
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
        </View>
      ) : null}
    </View>
  );
}

export default function Checklist() {
  const { dono, selecao, atualizarVeiculo } = useSelecao();
  const [modelo, setModelo] = useState<ModeloChecklist | null>(null);
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [passo, setPasso] = useState(0); // índice da categoria; categorias.length = resumo
  const [destacar, setDestacar] = useState(false);
  const [declaracao, setDeclaracao] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: 'erro' | 'alerta'; texto: string; corrigirKm?: boolean } | null>(null);
  const rolagem = useRef<ScrollViewInstance>(null);

  const vehicleId = selecao?.veiculo.id;
  const km = selecao?.km;

  // Carrega o modelo e o rascunho salvo (se houver) deste caminhão
  useEffect(() => {
    if (!dono || !vehicleId || km === undefined) return;
    let ativo = true;
    (async () => {
      try {
        const m = await api.modeloChecklist();
        const salvo = await lerRascunho(dono, vehicleId);
        let r = salvo ? reconciliar(salvo, m) : novoRascunho(Crypto.randomUUID(), vehicleId, km, m);
        if (r.km !== km) r = { ...r, km }; // KM corrigido na tela de quilometragem
        if (!ativo) return;
        setModelo(m);
        setRascunho(r);
        if (salvo && salvo.modeloVersao !== m.versao) setAviso({ tipo: 'alerta', texto: 'A oficina atualizou o checklist. Suas respostas foram mantidas; responda os itens novos.' });
      } catch (e) {
        if (ativo) setErroCarga(e instanceof ApiError ? e.message : 'Não foi possível abrir o checklist.');
      }
    })();
    return () => { ativo = false; };
  }, [dono, vehicleId, km]);

  const atualizar = useCallback((fn: (r: Rascunho) => Rascunho) => {
    setRascunho(atual => {
      if (!atual) return atual;
      const novo = fn(atual);
      if (dono) salvarRascunho(dono, novo);
      return novo;
    });
  }, [dono]);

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
  const noResumo = passo >= categorias.length;
  const prog = progresso(modelo, rascunho);
  const cat = categorias[Math.min(passo, categorias.length - 1)];
  const pendentesCat = cat.itens.filter(it => itemPendente(rascunho.respostas[it.id]));

  const responder = (it: ItemChecklist, v: RespostaValor) => atualizar(r => ({
    ...r,
    respostas: { ...r.respostas, [it.id]: { ...r.respostas[it.id], resposta: v, respondidoEm: new Date().toISOString() } },
  }));
  const descrever = (it: ItemChecklist, texto: string) => atualizar(r => ({
    ...r,
    respostas: { ...r.respostas, [it.id]: { ...r.respostas[it.id], observacao: texto } },
  }));

  const avancar = () => {
    if (pendentesCat.length) { setDestacar(true); rolagem.current?.scrollTo({ y: 0, animated: true }); return; }
    irPara(passo + 1);
  };

  const enviar = async () => {
    setEnviando(true);
    setAviso(null);
    try {
      const r = await api.enviarInspecao(montarEnvio(modelo, rascunho));
      if (dono) await apagarRascunho(dono, rascunho.vehicleId);
      if (r.veiculoAtual) await atualizarVeiculo(r.veiculoAtual);
      router.replace({ pathname: '/inspecoes/[id]', params: { id: r.id, novo: '1' } });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'MODELO_DESATUALIZADO' && e.data?.modelo) {
        const m = e.data.modelo as ModeloChecklist;
        setModelo(m);
        atualizar(r => reconciliar(r, m));
        setAviso({ tipo: 'alerta', texto: 'A oficina atualizou o checklist agora há pouco. Suas respostas foram mantidas; confira os itens pendentes e envie de novo.' });
      } else if (e instanceof ApiError && e.code === 'KM_MENOR') {
        setAviso({ tipo: 'erro', texto: e.message, corrigirKm: true });
      } else if (e instanceof ApiError && e.semConexao) {
        setAviso({ tipo: 'alerta', texto: 'Sem conexão com a internet. Suas respostas estão salvas neste celular; tente enviar de novo quando tiver sinal.' });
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
      <Stack.Screen options={{ title: noResumo ? 'Revisar e enviar' : 'Checklist pré-viagem' }} />
      {/* Progresso */}
      <View style={{ backgroundColor: cores.superficie, paddingHorizontal: espaco.md, paddingVertical: espaco.sm, gap: 6, borderBottomWidth: 1, borderColor: cores.bordaSuave }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={{ fontSize: fonte.normal, fontWeight: '900', color: cores.texto }}>{selecao.veiculo.placa} · {formatarKm(rascunho.km)}</Text>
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

        {!noResumo ? (
          <>
            <Text style={estilos.titulo} accessibilityRole="header">{cat.codigo}. {cat.nome}</Text>
            <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>Categoria {passo + 1} de {categorias.length}. Responda cada item olhando o caminhão.</Text>
            {destacar && pendentesCat.length ? (
              <Aviso tipo="alerta">Faltam {pendentesCat.length} item(ns) nesta categoria. Em NÃO OK, descreva o problema.</Aviso>
            ) : null}
            {cat.itens.map(it => (
              <ItemCartao key={it.id} item={it} resposta={rascunho.respostas[it.id]} destacar={destacar}
                onResponder={v => responder(it, v)} onDescrever={t => descrever(it, t)} />
            ))}
            <Botao titulo={passo === categorias.length - 1 ? 'REVISAR E ENVIAR' : 'PRÓXIMA CATEGORIA'} onPress={avancar} />
            {passo > 0 ? <Botao variante="texto" titulo="Categoria anterior" onPress={() => irPara(passo - 1)} /> : null}
          </>
        ) : (
          <>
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
              <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>O resultado final é confirmado pelo sistema após o envio.</Text>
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

            <Botao titulo="ENVIAR CHECKLIST" carregando={enviando} desabilitado={!declaracao || pend.length > 0} onPress={enviar}
              subtitulo={pend.length ? 'Responda todos os itens' : !declaracao ? 'Confirme a declaração' : undefined} />
            <Botao variante="texto" titulo="Voltar aos itens" onPress={() => irPara(categorias.length - 1)} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
