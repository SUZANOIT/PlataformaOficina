import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import type { Localizacao } from '../api/types';

/**
 * Recursos do aparelho usados nos registros: fotos (câmera/galeria), cópia das
 * fotos para a pasta do app (o cache da câmera pode ser limpo pelo Android antes
 * do envio) e localização opcional.
 */

const pastaFila = () => new Directory(Paths.document, 'fila-envio');

export interface FotoLocal { uri: string; mimeType: string; capturadoEm: string }

/** Abre a câmera (ou a galeria) e guarda a foto na pasta do app. null = cancelou ou sem permissão. */
export async function tirarFoto(id: string, origem: 'camera' | 'galeria' = 'camera'): Promise<FotoLocal | { erro: string } | null> {
  if (origem === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return { erro: 'Permita o uso da câmera nas configurações do Android para tirar a foto.' };
  }
  const opcoes: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, exif: false };
  const r = origem === 'camera' ? await ImagePicker.launchCameraAsync(opcoes) : await ImagePicker.launchImageLibraryAsync(opcoes);
  if (r.canceled || !r.assets?.length) return null;
  const a = r.assets[0];
  const mimeType = a.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
  const pasta = pastaFila();
  if (!pasta.exists) pasta.create({ intermediates: true });
  const destino = new File(pasta, `${id}.${mimeType === 'image/png' ? 'png' : 'jpg'}`);
  await new File(a.uri).copy(destino, { overwrite: true });
  return { uri: destino.uri, mimeType, capturadoEm: new Date().toISOString() };
}

/** Apaga a cópia local depois do envio (ou ao descartar). */
export function apagarArquivoLocal(uri: string) {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // arquivo já removido
  }
}

/**
 * Localização atual, se o motorista permitir. Nunca impede o envio: sem
 * permissão, sem GPS ou demorando mais que o limite, devolve null.
 */
export async function localizacaoAtual(limiteMs = 6000): Promise<Localizacao | null> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) return null;
    const recente = await Location.getLastKnownPositionAsync({ maxAge: 2 * 60_000, requiredAccuracy: 200 });
    const pos = recente || await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>(res => setTimeout(() => res(null), limiteMs)),
    ]);
    if (!pos) return null;
    return { latitude: pos.coords.latitude, longitude: pos.coords.longitude, precisaoMetros: pos.coords.accuracy ?? null };
  } catch {
    return null;
  }
}
