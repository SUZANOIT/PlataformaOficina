import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { api, type CombustivelOpcao } from '../api';
import { COMBUSTIVEIS_PADRAO } from '../lib/abastecimento';

const CHAVE = 'combustiveis:v1';
let emMemoria: CombustivelOpcao[] | null = null;

/**
 * Combustíveis ativos, mantidos no servidor. Sem sinal: a última lista recebida
 * (guardada no celular) ou a lista padrão do app.
 */
export function useCombustiveis() {
  const [lista, setLista] = useState<CombustivelOpcao[]>(emMemoria || COMBUSTIVEIS_PADRAO);
  useEffect(() => {
    let ativo = true;
    (async () => {
      if (!emMemoria) {
        try {
          const salva = await AsyncStorage.getItem(CHAVE);
          if (salva && ativo) setLista(JSON.parse(salva));
        } catch { /* lista padrão */ }
      }
      try {
        const r = await api.combustiveis();
        if (r.combustiveis.length) {
          emMemoria = r.combustiveis;
          if (ativo) setLista(r.combustiveis);
          AsyncStorage.setItem(CHAVE, JSON.stringify(r.combustiveis)).catch(() => undefined);
        }
      } catch { /* sem sinal: fica com a lista guardada */ }
    })();
    return () => { ativo = false; };
  }, []);
  return lista;
}
