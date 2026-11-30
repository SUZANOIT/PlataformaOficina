import { router } from 'expo-router';
import { useState } from 'react';
import { api, ApiError } from '../api';
import { useAuth } from '../auth/AuthProvider';
import { fluxoLogin } from '../auth/fluxoLogin';
import { erroNovaSenha } from '../lib/senha';
import { Aviso, Botao, Campo, Paragrafo, Tela } from '../ui/componentes';

export default function DefinirSenha() {
  const { entrou } = useAuth();
  const pendente = fluxoLogin.ler();
  const [senha, setSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  if (!pendente) {
    return (
      <Tela>
        <Aviso tipo="alerta">O prazo para criar a senha terminou. Entre novamente com a senha provisória.</Aviso>
        <Botao titulo="Voltar ao login" onPress={() => router.replace('/login')} />
      </Tela>
    );
  }

  const salvar = async () => {
    const problema = erroNovaSenha(senha, confirmacao, pendente.cpf);
    if (problema) { setErro(problema); return; }
    setEnviando(true);
    setErro(null);
    try {
      const m = await api.definirSenha(pendente.tempToken, senha);
      fluxoLogin.limpar();
      entrou(m);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'TEMP_TOKEN_INVALID') {
        fluxoLogin.limpar();
        setErro('O prazo para criar a senha terminou. Volte e entre novamente com a senha provisória.');
      } else {
        setErro(e instanceof ApiError ? e.message : 'Não foi possível salvar. Tente novamente.');
      }
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Tela>
      <Paragrafo>Crie a sua senha pessoal. Ela substitui a senha provisória e só você deve conhecê-la.</Paragrafo>
      <Aviso tipo="info">Pelo menos 8 caracteres, com letras e números. Não use o seu CPF.</Aviso>
      <Campo rotulo="Nova senha" value={senha} onChangeText={setSenha} secureTextEntry autoCapitalize="none" autoCorrect={false} textContentType="newPassword" />
      <Campo rotulo="Repita a nova senha" value={confirmacao} onChangeText={setConfirmacao} secureTextEntry autoCapitalize="none" autoCorrect={false}
        textContentType="newPassword" returnKeyType="done" onSubmitEditing={salvar} />
      {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
      <Botao titulo="SALVAR E ENTRAR" carregando={enviando} onPress={salvar} />
    </Tela>
  );
}
