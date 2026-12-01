import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type VeiculosResposta } from '../api';

/** Caminhões autorizados, sempre consultados no servidor (o vínculo é do gestor). */
export function useVeiculos() {
  const [dados, setDados] = useState<VeiculosResposta | null>(null);
  const [erro, setErro] = useState<ApiError | null>(null);
  const [carregando, setCarregando] = useState(true);

  const buscar = useCallback(() => api.veiculos()
    .then(d => { setDados(d); setErro(null); })
    .catch(e => setErro(e instanceof ApiError ? e : new ApiError(0, 'Erro inesperado.')))
    .finally(() => setCarregando(false)), []);

  useEffect(() => { buscar(); }, [buscar]);

  const recarregar = useCallback(() => {
    setCarregando(true);
    return buscar();
  }, [buscar]);

  return { dados, erro, carregando, recarregar };
}
