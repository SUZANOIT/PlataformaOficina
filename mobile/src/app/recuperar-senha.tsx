import { router } from 'expo-router';
import { useState } from 'react';
import { api, ApiError } from '../api';
import { cpfValido, formatarCpf, somenteDigitos } from '../lib/cpf';
import { Aviso, Botao, Campo, Paragrafo, Tela } from '../ui/componentes';

export default function RecuperarSenha() {
  const [cpf, setCpf] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const enviar = async () => {
    if (!cpfValido(cpf)) { setErro('CPF inválido. Confira os números.'); return; }
    setErro(null);
    setEnviando(true);
    try {
      setMensagem(await api.recuperarSenha(somenteDigitos(cpf)));
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : 'Não foi possível enviar. Tente novamente.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Tela>
      <Paragrafo>Informe o seu CPF. O gestor da sua frota será avisado para gerar uma nova senha provisória para você. Administrador da oficina: a senha é a do sistema web; os outros administradores serão avisados para redefini-la.</Paragrafo>
      {mensagem ? (
        <>
          <Aviso tipo="sucesso">{mensagem}</Aviso>
          <Botao titulo="Voltar ao login" onPress={() => router.back()} />
        </>
      ) : (
        <>
          <Campo rotulo="CPF" value={cpf} onChangeText={t => { setCpf(formatarCpf(t)); setErro(null); }} keyboardType="number-pad"
            placeholder="000.000.000-00" maxLength={14} erro={erro} returnKeyType="send" onSubmitEditing={enviar} />
          <Botao titulo="AVISAR O GESTOR" carregando={enviando} onPress={enviar} />
        </>
      )}
    </Tela>
  );
}
