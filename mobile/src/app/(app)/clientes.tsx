import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { api, ApiError, type ClienteOpcao } from '../../api';
import { useAuth } from '../../auth/AuthProvider';
import { Aviso, Botao, Campo, Carregando, Paragrafo, Tela } from '../../ui/componentes';
import { cores, espaco, fonte } from '../../ui/theme';

/** Administrador da oficina: escolhe o cliente cujas frotas vai ver. */
export default function Clientes() {
  const { motorista, definirPerfil } = useAuth();
  const [busca, setBusca] = useState('');
  const [clientes, setClientes] = useState<ClienteOpcao[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [escolhendo, setEscolhendo] = useState<string | null>(null);
  const ultimaBusca = useRef(0);

  const buscar = useCallback((termo: string) => {
    const n = ++ultimaBusca.current;
    return api.clientes(termo)
      .then(r => { if (n === ultimaBusca.current) { setClientes(r.clientes); setErro(null); } })
      .catch(e => { if (n === ultimaBusca.current) setErro(e instanceof ApiError ? e.message : 'Não foi possível carregar os clientes.'); });
  }, []);

  // Busca no servidor com uma pequena espera enquanto digita
  useEffect(() => {
    const t = setTimeout(() => { buscar(busca); }, busca ? 350 : 0);
    return () => clearTimeout(t);
  }, [busca, buscar]);

  const escolher = async (c: ClienteOpcao) => {
    setEscolhendo(c.id);
    try {
      definirPerfil(await api.selecionarCliente(c.id));
      router.replace('/veiculos');
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : 'Não foi possível escolher o cliente.');
    } finally {
      setEscolhendo(null);
    }
  };

  const atualId = motorista?.empresa?.id;

  return (
    <Tela>
      <Paragrafo suave>Escolha o cliente para ver todos os caminhões da frota dele.</Paragrafo>
      <Campo rotulo="Buscar cliente" value={busca} onChangeText={setBusca} placeholder="Nome ou CNPJ" autoCorrect={false} returnKeyType="search" />
      {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
      {!clientes && !erro ? <Carregando texto="Buscando clientes…" /> : null}
      {clientes && clientes.length === 0 ? <Aviso tipo="info">Nenhum cliente ativo encontrado.</Aviso> : null}
      {clientes?.map(c => {
        const atual = c.id === atualId;
        return (
          <Pressable
            key={c.id}
            disabled={!!escolhendo}
            accessibilityRole="button"
            accessibilityLabel={`${c.nome}, ${c.caminhoes} caminhões${atual ? ', selecionado' : ''}`}
            onPress={() => escolher(c)}
            style={({ pressed }) => ({
              backgroundColor: pressed ? cores.bordaSuave : cores.superficie,
              borderWidth: atual ? 3 : 1,
              borderColor: atual ? cores.marca : cores.borda,
              borderRadius: 16,
              padding: espaco.md,
              gap: 4,
              opacity: escolhendo && escolhendo !== c.id ? 0.5 : 1,
            })}
          >
            <Text style={{ fontSize: fonte.grande, fontWeight: '800', color: cores.texto }}>{c.nome}</Text>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: espaco.sm }}>
              <Text style={{ fontSize: 15, color: cores.textoSuave, flexShrink: 1 }}>{[c.cnpj, c.cidade].filter(Boolean).join(' · ') || ' '}</Text>
              <Text style={{ fontSize: 15, fontWeight: '700', color: c.caminhoes ? cores.texto : cores.textoSuave }}>
                {escolhendo === c.id ? 'Abrindo…' : `${c.caminhoes} ${c.caminhoes === 1 ? 'caminhão' : 'caminhões'}`}
              </Text>
            </View>
          </Pressable>
        );
      })}
      {clientes && clientes.length >= 200 ? <Paragrafo suave>Mostrando os 200 primeiros. Use a busca para encontrar outros.</Paragrafo> : null}
      {atualId ? <Botao variante="texto" titulo="Voltar" onPress={() => router.back()} /> : null}
    </Tela>
  );
}
