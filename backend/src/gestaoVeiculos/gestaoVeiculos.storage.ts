import crypto from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { S3Service } from '../services/s3.service';
import { ensureVehicleStorageFolder, vehicleSubfolder } from '../services/clientStorageFolder.service';

/**
 * Armazenamento das fotos e comprovantes da Gestão de Veículos.
 *
 * Produção: storage S3 da plataforma, na pasta do veículo dentro da pasta do cliente
 *   clientes/<pasta do cliente>/veiculos/<id do veículo>/comprovantes/AAAA/MM/ABASTECIMENTO-<id>/<uuid>-<arquivo>
 *   clientes/<pasta do cliente>/veiculos/<id do veículo>/checklist/AAAA/MM/CHECKLIST-<id>/<uuid>-<arquivo>
 * Arquivos antigos (gestao-veiculos/) continuam legíveis: a chave fica gravada no registro.
 * Desenvolvimento e testes sem credenciais do storage: pasta local
 * (GESTAO_VEICULOS_LOCAL_DIR ou o diretório temporário do sistema). Em produção
 * sem storage configurado o envio é recusado (nunca grava em disco local).
 */
export const BUCKET_LOCAL = 'local';

export class ArmazenamentoIndisponivel extends Error {
  constructor() {
    super('Armazenamento de arquivos indisponível. Tente novamente mais tarde.');
  }
}

const usaLocal = () => !S3Service.isConfigured() && process.env.NODE_ENV !== 'production';
const dirLocal = () => process.env.GESTAO_VEICULOS_LOCAL_DIR || path.join(os.tmpdir(), 'suzanoit-gestao-veiculos');

/** Caminho local seguro (a chave é gerada pelo servidor; ainda assim nunca sai da pasta). */
function caminhoLocal(key: string) {
  const base = path.resolve(dirLocal());
  const destino = path.resolve(base, key);
  if (!destino.startsWith(base + path.sep)) throw new Error('Chave de arquivo inválida.');
  return destino;
}

export const sha256 = (buf: Buffer) => crypto.createHash('sha256').update(buf).digest('hex');

export async function salvarArquivo(params: {
  clientId: string; vehicleId: string; tipo: string; buffer: Buffer; nome: string; contentType: string; segmento: string;
}): Promise<{ bucket: string; key: string }> {
  if (usaLocal()) {
    const agora = new Date();
    const seg = params.segmento.replace(/[^a-zA-Z0-9.\-_]/g, '_');
    const nome = params.nome.replace(/[^a-zA-Z0-9.\-_]/g, '_');
    const key = `${params.clientId}/${params.vehicleId.replace(/[^a-zA-Z0-9-]/g, '')}/${vehicleSubfolder(params.tipo)}${agora.getFullYear()}/${String(agora.getMonth() + 1).padStart(2, '0')}/${seg}/${crypto.randomUUID()}-${nome}`;
    const destino = caminhoLocal(key);
    await fs.mkdir(path.dirname(destino), { recursive: true });
    await fs.writeFile(destino, params.buffer);
    return { bucket: BUCKET_LOCAL, key };
  }
  if (!S3Service.isConfigured()) throw new ArmazenamentoIndisponivel();
  const pasta = await ensureVehicleStorageFolder(params.vehicleId);
  if (!pasta) throw new Error(`Veículo ${params.vehicleId} não encontrado para gravar o arquivo.`);
  const r = await S3Service.uploadFile(params.buffer, params.nome, params.contentType, '', `${pasta}${vehicleSubfolder(params.tipo)}`, params.segmento);
  return { bucket: r.bucket, key: r.key };
}

export async function lerArquivo(bucket: string, key: string): Promise<Buffer> {
  if (bucket === BUCKET_LOCAL) return fs.readFile(caminhoLocal(key));
  return S3Service.getObjectBuffer(key);
}

/** Remove um arquivo recém-gravado cujo registro no banco não chegou a ser criado. */
export async function descartarArquivo(bucket: string, key: string) {
  try {
    if (bucket === BUCKET_LOCAL) await fs.unlink(caminhoLocal(key));
    else await S3Service.deleteFile(key);
  } catch {
    // limpeza best-effort
  }
}
