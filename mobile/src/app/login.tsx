import { useRef, useState } from 'react';
import { Pressable, Text, View, type TextInputInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError, type EmpresaOpcao } from '../api';
import { useAuth } from '../auth/AuthProvider';
import { fluxoLogin } from '../auth/fluxoLogin';
import { cpfValido, formatarCpf, somenteDigitos } from '../lib/cpf';
import { APP_ENV } from '../config';
import { Aviso, Botao, Campo, Marca, Paragrafo, Tela, Titulo } from '../ui/componentes';
import { cores, espaco, fonte } from '../ui/theme';
import { router } from 'expo-router';

export default function Login() {
  const { entrou, avisoSessao, limparAviso } = useAuth();
  const [cpf, setCpf] = useState('');
  const [senha, setSenha] = useState('');
  const [verSenha, setVerSenha] = useState(false);
  const [erroCpf, setErroCpf] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [empresas, setEmpresas] = useState<EmpresaOpcao[] | null>(null);
  const senhaRef = useRef<TextInputInstance>(null);

  const entrar = async (clientId?: string) => {
    setErro(null);
    limparAviso();
    if (!cpfValido(cpf)) { setErroCpf('CPF inválido. Confira os números.'); return; }
    if (!senha) { setErro('Digite a sua senha.'); return; }
    setEnviando(true);
    try {
      const r = await api.login(somenteDigitos(cpf), senha, clientId);
      if (r.tipo === 'ok') { setSenha(''); entrou(r.motorista); return; }
      if (r.tipo === 'trocarSenha') {
        fluxoLogin.guardar(r.tempToken, somenteDigitos(cpf));
        setSenha('');
        setEmpresas(null);
        router.push('/definir-senha');
        return;
      }
      setEmpresas(r.empresas);
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : 'Não foi possível entrar. Tente novamente.');
    } finally {
      setEnviando(false);
    }
  };

  if (empresas) {
    return (
      <Tela>
        <Titulo>{empresas.some(e => e.perfil === 'ADMIN') ? 'Como você vai entrar?' : 'Escolha a empresa'}</Titulo>
        <Paragrafo suave>Seu CPF tem mais de um acesso. Qual você vai usar agora?</Paragrafo>
        {empresas.map(e => (
          <Botao key={e.clientId} variante="secundario" titulo={e.nome || 'Empresa'}
            subtitulo={e.perfil === 'ADMIN' ? `Frotas de todos os clientes${e.oficina ? ` · ${e.oficina}` : ''}` : e.oficina ? `Oficina: ${e.oficina}` : undefined}
            carregando={enviando} onPress={() => entrar(e.clientId)} />
        ))}
        {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
        <Botao variante="texto" titulo="Voltar" onPress={() => { setEmpresas(null); setSenha(''); }} />
      </Tela>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: cores.escuro }} edges={['top']}>
      <View style={{ alignItems: 'center', paddingVertical: espaco.xl, gap: espaco.sm }}>
        <Marca claro tamanho={52} />
        <Text style={{ color: '#E4E4E7', fontSize: fonte.normal }}>App do Motorista</Text>
      </View>
      <View style={{ flex: 1, backgroundColor: cores.fundo, borderTopLeftRadius: 24, borderTopRightRadius: 24 }}>
        <Tela fundo="transparent">
          {avisoSessao ? <Aviso tipo="alerta">{avisoSessao}</Aviso> : null}
          <Campo
            rotulo="CPF"
            value={cpf}
            onChangeText={t => { setCpf(formatarCpf(t)); setErroCpf(null); }}
            keyboardType="number-pad"
            placeholder="000.000.000-00"
            maxLength={14}
            autoComplete="off"
            textContentType="username"
            returnKeyType="next"
            onSubmitEditing={() => senhaRef.current?.focus()}
            erro={erroCpf}
          />
          <View style={{ gap: espaco.xs }}>
            <Campo
              ref={senhaRef}
              rotulo="Senha"
              value={senha}
              onChangeText={setSenha}
              secureTextEntry={!verSenha}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={() => entrar()}
            />
            <Pressable onPress={() => setVerSenha(v => !v)} accessibilityRole="button" style={{ alignSelf: 'flex-end', padding: espaco.sm }}>
              <Text style={{ color: cores.marcaTexto, fontSize: fonte.normal, fontWeight: '700' }}>{verSenha ? 'Ocultar senha' : 'Mostrar senha'}</Text>
            </Pressable>
          </View>
          {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
          <Botao titulo="ENTRAR" carregando={enviando} onPress={() => entrar()} />
          <Botao variante="texto" titulo="Esqueci minha senha" onPress={() => router.push('/recuperar-senha')} />
          <View style={{ flex: 1 }} />
          <Paragrafo suave>Motorista: o primeiro acesso usa a senha provisória entregue pelo gestor da sua frota. Administrador da oficina: use a mesma senha do sistema web.</Paragrafo>
          {APP_ENV !== 'production' ? <Text style={{ textAlign: 'center', color: cores.textoSuave }}>Ambiente: {APP_ENV}</Text> : null}
        </Tela>
      </View>
    </SafeAreaView>
  );
}
