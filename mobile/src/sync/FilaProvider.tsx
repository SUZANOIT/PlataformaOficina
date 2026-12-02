import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Network from 'expo-network';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { api } from '../api';
import { apagarArquivoLocal } from '../lib/dispositivo';
import { enfileirar, processar, reabrir, remover, resumoFila, type Armazenamento, type ItemFila, type NovoItem, type Processamento } from '../lib/fila';
import { salvarRascunho } from '../lib/rascunhoStore';
import { useSelecao } from '../selecao/SelecaoProvider';

/**
 * Sincronização automática da fila de envio: ao abrir o app, quando a conexão
 * volta, quando o app volta para a frente e a cada minuto enquanto houver itens.
 */

const CHAVE = 'suzanoit.fila.v1';

const armazenamento: Armazenamento = {
  ler: async () => {
    try {
      const raw = await AsyncStorage.getItem(CHAVE);
      return raw ? (JSON.parse(raw) as ItemFila[]) : [];
    } catch {
      return [];
    }
  },
  gravar: itens => AsyncStorage.setItem(CHAVE, JSON.stringify(itens)),
};

async function enviarItem(item: ItemFila) {
  if (item.tipo === 'INSPECAO') await api.enviarInspecao(item.payload);
  else if (item.tipo === 'ABASTECIMENTO') await api.enviarAbastecimento(item.payload);
  else await api.enviarArquivo(item.payload);
}

interface FilaContexto {
  itens: ItemFila[];
  pendentes: number;
  falhas: number;
  sincronizando: boolean;
  /** Guarda os registros na fila e já tenta enviar. */
  adicionar: (novos: NovoItem[]) => Promise<Processamento | null>;
  sincronizar: () => Promise<Processamento | null>;
  descartar: (id: string) => Promise<void>;
  tentarDeNovo: () => Promise<void>;
}

const Ctx = createContext<FilaContexto | null>(null);

export function FilaProvider({ children }: { children: ReactNode }) {
  const { dono } = useSelecao();
  const [todos, setTodos] = useState<ItemFila[]>([]);
  const [sincronizando, setSincronizando] = useState(false);
  const emAndamento = useRef<Promise<Processamento | null> | null>(null);

  const recarregar = useCallback(async () => setTodos(await armazenamento.ler()), []);

  const sincronizar = useCallback(async () => {
    if (!dono) return null;
    // Uma sincronização por vez; chamadas durante o envio aguardam a mesma
    if (!emAndamento.current) {
      emAndamento.current = (async () => {
        setSincronizando(true);
        try {
          const r = await processar(armazenamento, dono, enviarItem);
          r.enviados.filter(i => i.tipo === 'ARQUIVO').forEach(i => i.tipo === 'ARQUIVO' && apagarArquivoLocal(i.payload.uri));
          // Checklist recusado (ex.: checklist atualizado pela oficina): as respostas voltam para o rascunho
          for (const i of r.recusados) if (i.tipo === 'INSPECAO' && i.rascunho) await salvarRascunho(dono, i.rascunho);
          return r;
        } finally {
          setSincronizando(false);
          await recarregar();
          emAndamento.current = null;
        }
      })();
    }
    return emAndamento.current;
  }, [dono, recarregar]);

  const adicionar = useCallback(async (novos: NovoItem[]) => {
    await enfileirar(armazenamento, novos);
    await recarregar();
    return sincronizar();
  }, [recarregar, sincronizar]);

  const descartar = useCallback(async (id: string) => {
    const fora = await remover(armazenamento, id);
    fora.forEach(i => i.tipo === 'ARQUIVO' && apagarArquivoLocal(i.payload.uri));
    await recarregar();
  }, [recarregar]);

  const tentarDeNovo = useCallback(async () => {
    if (!dono) return;
    await reabrir(armazenamento, dono);
    await sincronizar();
  }, [dono, sincronizar]);

  const { pendentes } = resumoFila(todos, dono);

  // Gatilhos: abertura, conexão de volta, app em primeiro plano e intervalo
  useEffect(() => {
    // Ao abrir, a própria sincronização lê a fila do aparelho e atualiza a tela
    sincronizar();
    const rede = Network.addNetworkStateListener(s => { if (s.isConnected && s.isInternetReachable !== false) sincronizar(); });
    const app = AppState.addEventListener('change', s => { if (s === 'active') sincronizar(); });
    return () => { rede.remove(); app.remove(); };
  }, [sincronizar]);

  useEffect(() => {
    if (!pendentes) return;
    const t = setInterval(() => { sincronizar(); }, 60_000);
    return () => clearInterval(t);
  }, [pendentes, sincronizar]);

  const valor = useMemo(() => {
    const r = resumoFila(todos, dono);
    return { ...r, sincronizando, adicionar, sincronizar, descartar, tentarDeNovo };
  }, [todos, dono, sincronizando, adicionar, sincronizar, descartar, tentarDeNovo]);
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

export function useFila() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useFila fora do FilaProvider');
  return c;
}
