import { forwardRef, type ReactNode } from 'react';
import {
  ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type TextInputInstance, type TextInputProps, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ALTURA_BOTAO, cores, espaco, fonte } from './theme';

export function Tela({ children, rolagem = true, fundo = cores.fundo }: { children: ReactNode; rolagem?: boolean; fundo?: string }) {
  const corpo = rolagem
    ? <ScrollView contentContainerStyle={estilos.conteudo} keyboardShouldPersistTaps="handled">{children}</ScrollView>
    : <View style={[estilos.conteudo, { flex: 1 }]}>{children}</View>;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: fundo }} edges={['bottom', 'left', 'right']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>{corpo}</KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Marca({ claro = false, tamanho = 44 }: { claro?: boolean; tamanho?: number }) {
  return (
    <View style={estilos.marca} accessible accessibilityRole="header" accessibilityLabel="Suzano IT">
      <Image source={require('../../assets/logo-mark.png')} style={{ width: tamanho, height: tamanho }} />
      <Text style={[estilos.marcaTexto, { color: claro ? '#FFFFFF' : cores.texto, fontSize: tamanho * 0.62 }]}>
        Suzano <Text style={{ color: cores.marca }}>IT</Text>
      </Text>
    </View>
  );
}

type VarianteBotao = 'primario' | 'secundario' | 'perigo' | 'texto';

export function Botao({ titulo, onPress, variante = 'primario', carregando, desabilitado, icone, subtitulo, style, accessibilityHint }: {
  titulo: string; onPress: () => void; variante?: VarianteBotao; carregando?: boolean; desabilitado?: boolean;
  icone?: string; subtitulo?: string; style?: ViewStyle; accessibilityHint?: string;
}) {
  const inativo = desabilitado || carregando;
  const v = VARIANTES[variante];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={subtitulo ? `${titulo}. ${subtitulo}` : titulo}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inativo, busy: !!carregando }}
      disabled={inativo}
      onPress={onPress}
      style={({ pressed }) => [
        estilos.botao,
        { backgroundColor: inativo && variante !== 'texto' ? cores.desabilitado : pressed ? v.fundoPressionado : v.fundo, borderColor: v.borda },
        variante === 'texto' && { minHeight: 48, borderWidth: 0 },
        style,
      ]}
    >
      {carregando ? <ActivityIndicator color={v.texto} /> : (
        <View style={{ alignItems: 'center' }}>
          <Text style={[estilos.botaoTexto, { color: inativo ? cores.textoSuave : v.texto }]}>{icone ? `${icone}  ` : ''}{titulo}</Text>
          {subtitulo ? <Text style={[estilos.botaoSub, { color: inativo ? cores.textoSuave : v.texto }]}>{subtitulo}</Text> : null}
        </View>
      )}
    </Pressable>
  );
}

const VARIANTES: Record<VarianteBotao, { fundo: string; fundoPressionado: string; texto: string; borda: string }> = {
  primario: { fundo: cores.marca, fundoPressionado: cores.marcaPressionada, texto: cores.escuro, borda: cores.marca },
  secundario: { fundo: cores.superficie, fundoPressionado: cores.bordaSuave, texto: cores.texto, borda: cores.borda },
  perigo: { fundo: cores.superficie, fundoPressionado: cores.erroFundo, texto: cores.erro, borda: cores.erro },
  texto: { fundo: 'transparent', fundoPressionado: cores.bordaSuave, texto: cores.marcaTexto, borda: 'transparent' },
};

export const Campo = forwardRef<TextInputInstance, TextInputProps & { rotulo: string; erro?: string | null; dica?: string }>(
  function Campo({ rotulo, erro, dica, style, ...props }, ref) {
    return (
      <View style={{ gap: espaco.xs }}>
        <Text style={estilos.rotulo}>{rotulo}</Text>
        <TextInput
          ref={ref}
          placeholderTextColor={cores.textoSuave}
          accessibilityLabel={rotulo}
          style={[estilos.campo, erro ? { borderColor: cores.erro } : null, style]}
          {...props}
        />
        {erro ? <Text style={estilos.erroTexto} accessibilityLiveRegion="polite">{erro}</Text> : dica ? <Text style={estilos.dica}>{dica}</Text> : null}
      </View>
    );
  },
);

type TipoAviso = 'erro' | 'sucesso' | 'alerta' | 'info';
const AVISO: Record<TipoAviso, { fundo: string; texto: string }> = {
  erro: { fundo: cores.erroFundo, texto: cores.erro },
  sucesso: { fundo: cores.sucessoFundo, texto: cores.sucesso },
  alerta: { fundo: cores.alertaFundo, texto: cores.alerta },
  info: { fundo: cores.infoFundo, texto: cores.info },
};

export function Aviso({ tipo = 'info', children }: { tipo?: TipoAviso; children: ReactNode }) {
  return (
    <View style={[estilos.aviso, { backgroundColor: AVISO[tipo].fundo, borderLeftColor: AVISO[tipo].texto }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Text style={{ color: AVISO[tipo].texto, fontSize: fonte.normal, lineHeight: 24 }}>{children}</Text>
    </View>
  );
}

export function Cartao({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[estilos.cartao, style]}>{children}</View>;
}

export function Titulo({ children }: { children: ReactNode }) {
  return <Text style={estilos.titulo} accessibilityRole="header">{children}</Text>;
}

export function Paragrafo({ children, suave }: { children: ReactNode; suave?: boolean }) {
  return <Text style={{ fontSize: fonte.normal, lineHeight: 25, color: suave ? cores.textoSuave : cores.texto }}>{children}</Text>;
}

export function Carregando({ texto = 'Carregando…' }: { texto?: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: espaco.md, padding: espaco.lg }}>
      <ActivityIndicator size="large" color={cores.marcaTexto} />
      <Text style={{ fontSize: fonte.normal, color: cores.textoSuave }}>{texto}</Text>
    </View>
  );
}

export const estilos = StyleSheet.create({
  conteudo: { padding: espaco.md, gap: espaco.md, flexGrow: 1 },
  marca: { flexDirection: 'row', alignItems: 'center', gap: espaco.sm },
  marcaTexto: { fontWeight: '800', letterSpacing: -0.5 },
  botao: { minHeight: ALTURA_BOTAO, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: espaco.md, paddingVertical: espaco.sm },
  botaoTexto: { fontSize: fonte.grande, fontWeight: '800', textAlign: 'center' },
  botaoSub: { fontSize: fonte.pequena, fontWeight: '600', marginTop: 2, textAlign: 'center' },
  rotulo: { fontSize: fonte.normal, fontWeight: '700', color: cores.texto },
  campo: { minHeight: 58, borderWidth: 2, borderColor: cores.borda, borderRadius: 12, paddingHorizontal: espaco.md, fontSize: fonte.grande, color: cores.texto, backgroundColor: cores.superficie },
  erroTexto: { color: cores.erro, fontSize: fonte.normal, fontWeight: '600' },
  dica: { color: cores.textoSuave, fontSize: fonte.pequena },
  aviso: { borderLeftWidth: 6, borderRadius: 10, padding: espaco.md },
  cartao: { backgroundColor: cores.superficie, borderRadius: 16, padding: espaco.md, gap: espaco.sm, borderWidth: 1, borderColor: cores.bordaSuave },
  titulo: { fontSize: fonte.titulo, fontWeight: '800', color: cores.texto },
});
