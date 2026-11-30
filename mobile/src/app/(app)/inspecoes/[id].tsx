import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { api, ApiError, type InspecaoDetalhe } from '../../../api';
import { GRAVIDADE_ROTULO } from '../../../lib/checklist';
import { formatarKm } from '../../../lib/km';
import { Aviso, Botao, Carregando, Cartao, Tela } from '../../../ui/componentes';
import { COR_STATUS, dataHora } from '../../../ui/StatusInspecao';
import { cores, espaco, fonte } from '../../../ui/theme';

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

  return (
    <Tela>
      <View style={{ backgroundColor: c.fundo, borderColor: c.cor, borderWidth: 3, borderRadius: 18, padding: espaco.lg, gap: espaco.sm }} accessibilityRole="summary">
        <Text style={{ fontSize: fonte.destaque, fontWeight: '900', color: c.cor }}>{dados.statusDescricao.toUpperCase()}</Text>
        <Text style={{ fontSize: fonte.grande, color: cores.texto, fontWeight: '700', lineHeight: 28 }}>{TEXTO_STATUS[dados.status]}</Text>
        {dados.motivo ? <Text style={{ fontSize: fonte.normal, color: cores.texto, lineHeight: 24 }}>{dados.motivo}</Text> : null}
      </View>
      {novo ? <Aviso tipo="sucesso">Checklist enviado e registrado no sistema.</Aviso> : null}

      <Cartao>
        <Text style={{ fontSize: fonte.titulo, fontWeight: '900', color: cores.texto }}>{dados.veiculo.placa}</Text>
        <Text style={{ fontSize: fonte.normal, color: cores.texto }}>{dados.veiculo.marca} {dados.veiculo.modelo} · {formatarKm(dados.km)}</Text>
        <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>Feito por {dados.autor.nome} ({dados.autor.cpf})</Text>
        <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>Finalizado em {dataHora(dados.finalizadaEm)} · recebido em {dataHora(dados.recebidaEm)}</Text>
        <Text style={{ fontSize: fonte.normal, color: cores.texto, fontWeight: '700' }}>{ok} OK · {naoOk.length} NÃO OK · {na} N/A</Text>
      </Cartao>

      {naoOk.length ? (
        <Cartao>
          <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.texto }}>Problemas informados</Text>
          {naoOk.map(r => (
            <View key={r.itemId} style={{ borderTopWidth: 1, borderColor: cores.bordaSuave, paddingTop: espaco.sm, gap: 2 }}>
              <Text style={{ fontSize: fonte.normal, fontWeight: '800', color: r.impeditivo ? cores.erro : cores.texto }}>
                {r.descricao} · {GRAVIDADE_ROTULO[r.gravidade]}{r.impeditivo ? ' · IMPEDITIVO' : ''}
              </Text>
              <Text style={{ fontSize: fonte.pequena, color: cores.textoSuave }}>{r.categoriaNome}</Text>
              {r.observacao ? <Text style={{ fontSize: fonte.normal, color: cores.texto }}>{r.observacao}</Text> : null}
            </View>
          ))}
        </Cartao>
      ) : null}

      {dados.observacoes ? <Cartao><Text style={{ fontSize: fonte.normal, color: cores.texto }}>Observações: {dados.observacoes}</Text></Cartao> : null}

      <Text style={{ fontSize: 12, color: cores.textoSuave }} selectable>Código de autenticidade: {dados.conteudoHash.slice(0, 16)}…</Text>

      {novo ? <Botao titulo="VOLTAR AO INÍCIO" onPress={() => { router.dismissAll(); router.replace('/'); }} /> : <Botao variante="secundario" titulo="Voltar" onPress={() => router.back()} />}
    </Tela>
  );
}
