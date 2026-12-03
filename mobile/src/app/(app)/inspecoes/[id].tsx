import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { api, ApiError, type InspecaoDetalhe } from '../../../api';
import { COMBUSTIVEL_ROTULO, CONDICAO_ROTULO, GRAVIDADE_ROTULO } from '../../../lib/checklist';
import { formatarKm } from '../../../lib/km';
import { Aviso, Botao, Carregando, Cartao, Tela } from '../../../ui/componentes';
import { COR_STATUS, dataHora } from '../../../ui/StatusInspecao';
import { cores, espaco, fonte } from '../../../ui/theme';

const TEXTO_RETORNO: Record<string, string> = {
  APROVADO: 'Viagem encerrada. Obrigado!',
  REPROVADO: 'Viagem encerrada com falha impeditiva. O caminhão fica bloqueado até a oficina resolver.',
  AGUARDANDO_AVALIACAO: 'Viagem encerrada. O gestor vai avaliar os problemas informados.',
  AGUARDANDO_MANUTENCAO: 'Viagem encerrada. Caminhão aguardando manutenção.',
};

const TEXTO_STATUS: Record<string, string> = {
  APROVADO: 'Checklist aprovado. Boa viagem!',
  REPROVADO: 'Não saia com este caminhão. A oficina foi avisada da falha impeditiva.',
  AGUARDANDO_AVALIACAO: 'Aguarde a avaliação do gestor antes de sair.',
  AGUARDANDO_MANUTENCAO: 'Caminhão aguardando manutenção.',
};

/** Resultado de uma inspeção (logo após o envio, ou aberta pelo histórico). */
export default function InspecaoTela() {
  const { id, novo } = useLocalSearchParams<{ id: string; novo?: string }>();
  const [dados, setDados] = useState<InspecaoDetalhe | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    api.inspecao(id).then(setDados).catch(e => setErro(e instanceof ApiError ? e.message : 'Não foi possível abrir a inspeção.'));
  }, [id]);

  if (erro) return <Tela><Aviso tipo="erro">{erro}</Aviso><Botao titulo="Voltar" onPress={() => router.back()} /></Tela>;
  if (!dados) return <Carregando />;

  const c = COR_STATUS[dados.status];
  const naoOk = dados.respostas.filter(r => r.resposta === 'NAO_OK');
  const na = dados.respostas.filter(r => r.resposta === 'NA').length;
  const ok = dados.respostas.filter(r => r.resposta === 'OK').length;
  const retorno = dados.tipo === 'RETORNO';
  const novas = naoOk.filter(r => r.novaAvaria);
  const existentes = naoOk.filter(r => !r.novaAvaria);

  const listaProblemas = (lista: typeof naoOk) => lista.map(r => (
    <View key={r.itemId} style={{ borderTopWidth: 1, borderColor: cores.bordaSuave, paddingTop: espaco.sm, gap: 2 }}>
      <Text style={{ fontSize: fonte.normal, fontWeight: '800', color: r.impeditivo ? cores.erro : cores.texto }}>
        {r.descricao}{r.valor && r.valorRotulo ? ` (${r.valorRotulo})` : ''} · {GRAVIDADE_ROTULO[r.gravidade]}{r.impeditivo ? ' · IMPEDITIVO' : ''}
      </Text>
      <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>
        {r.categoriaNome}{retorno ? (r.respostaSaida === 'NAO_OK' ? ' · já estava NÃO OK na saída' : r.respostaSaida ? ' · estava OK na saída' : ' · não avaliado na saída') : ''}
      </Text>
      {r.observacao ? <Text style={{ fontSize: fonte.normal, color: cores.texto }}>{r.observacao}</Text> : null}
    </View>
  ));

  return (
    <Tela>
      <View style={{ backgroundColor: c.fundo, borderColor: c.cor, borderWidth: 3, borderRadius: 18, padding: espaco.lg, gap: espaco.sm }} accessibilityRole="summary">
        <Text style={{ fontSize: fonte.destaque, fontWeight: '900', color: c.cor }}>{dados.statusDescricao.toUpperCase()}</Text>
        <Text style={{ fontSize: fonte.grande, color: cores.texto, fontWeight: '700', lineHeight: 28 }}>{(retorno ? TEXTO_RETORNO : TEXTO_STATUS)[dados.status]}</Text>
        {dados.motivo ? <Text style={{ fontSize: fonte.normal, color: cores.texto, lineHeight: 24 }}>{dados.motivo}</Text> : null}
      </View>
      {novo ? <Aviso tipo="sucesso">Checklist enviado e registrado no sistema.</Aviso> : null}

      <Cartao>
        <Text style={{ fontSize: fonte.titulo, fontWeight: '900', color: cores.texto }}>{dados.veiculo.placa}</Text>
        <Text style={{ fontSize: fonte.normal, color: cores.texto }}>{dados.veiculo.marca} {dados.veiculo.modelo} · {formatarKm(dados.km)}</Text>
        <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>Feito por {dados.autor.nome} ({dados.autor.cpf})</Text>
        <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>Finalizado em {dataHora(dados.finalizadaEm)} · recebido em {dataHora(dados.recebidaEm)}</Text>
        <Text style={{ fontSize: fonte.normal, color: cores.texto, fontWeight: '700' }}>{ok} sem problema · {naoOk.length} com problema · {na} N/A</Text>
      </Cartao>

      {retorno ? (
        <Cartao>
          <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.texto }}>Viagem</Text>
          {dados.saida ? (
            <Text style={{ fontSize: fonte.normal, color: cores.texto }}>
              Saída {dataHora(dados.saida.finalizadaEm)} com {formatarKm(dados.saida.km)} ({dados.saida.autor})
            </Text>
          ) : null}
          <Text style={{ fontSize: fonte.normal, color: cores.texto }}>Chegada com {formatarKm(dados.km)}{dados.kmRodados !== null ? ` · rodados ${formatarKm(dados.kmRodados)}` : ''}</Text>
          <Text style={{ fontSize: fonte.normal, color: cores.texto }}>
            Combustível: {dados.combustivel ? COMBUSTIVEL_ROTULO[dados.combustivel] : '—'} · Condição geral: {dados.condicaoGeral ? CONDICAO_ROTULO[dados.condicaoGeral] : '—'}
          </Text>
        </Cartao>
      ) : null}

      {retorno && novas.length ? (
        <Cartao style={{ borderColor: cores.erro, borderWidth: 2 }}>
          <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.erro }}>Avarias novas nesta viagem ({novas.length})</Text>
          {listaProblemas(novas)}
        </Cartao>
      ) : null}
      {retorno && naoOk.length && !novas.length ? <Aviso tipo="info">Nenhuma avaria nova em relação à saída.</Aviso> : null}

      {(retorno ? existentes : naoOk).length ? (
        <Cartao>
          <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.texto }}>{retorno ? 'Problemas que já existiam na saída' : 'Problemas informados'}</Text>
          {listaProblemas(retorno ? existentes : naoOk)}
        </Cartao>
      ) : null}

      {dados.observacoes ? <Cartao><Text style={{ fontSize: fonte.normal, color: cores.texto }}>Observações: {dados.observacoes}</Text></Cartao> : null}

      <Text style={{ fontSize: 12, color: cores.textoSuave }} selectable>Código de autenticidade: {dados.conteudoHash.slice(0, 16)}…</Text>

      {novo ? <Botao titulo="VOLTAR AO INÍCIO" onPress={() => { router.dismissAll(); router.replace('/'); }} /> : <Botao variante="secundario" titulo="Voltar" onPress={() => router.back()} />}
    </Tela>
  );
}
