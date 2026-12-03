import { basePrisma } from '../lib/prisma';
import { S3Service } from './s3.service';

/**
 * Pasta de cada cliente no armazenamento de arquivos:
 *
 *   clientes/<cnpj-ou-cpf>-<nome>-<id8>/
 *     notas-fiscais/AAAA/MM/OS-<n>/<arquivo>
 *     comprovantes/AAAA/MM/OS-<n>/<arquivo>
 *     boletos/AAAA/MM/OS-<n>/<arquivo>
 *     veiculos/<id do veículo>/
 *       comprovantes/AAAA/MM/ABASTECIMENTO-<id>/<arquivo>   (App Motorista)
 *       checklist/AAAA/MM/CHECKLIST-<id>/<arquivo>          (App Motorista)
 *
 * O caminho é definido uma única vez e gravado no cliente (pastaStorage), para
 * não mudar se o nome ou o documento forem editados depois. A pasta do veículo
 * usa o id (UUID) do veículo, nunca a placa.
 */
export const CLIENT_SUBFOLDERS = { notasFiscais: 'notas-fiscais/', comprovantes: 'comprovantes/', boletos: 'boletos/' } as const;
export const VEHICLES_FOLDER = 'veiculos/';
export const VEHICLE_SUBFOLDERS = { comprovantes: 'comprovantes/', checklist: 'checklist/' } as const;

const slug = (v: string) => v
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 40)
  .replace(/-+$/g, '');

export function buildClientFolder(client: { id: string; nome?: string | null; empresa?: string | null; cnpj?: string | null }) {
  const doc = (client.cnpj || '').replace(/\D/g, '');
  const name = slug(client.empresa || client.nome || '') || 'cliente';
  const parts = [doc || null, name, client.id.replace(/-/g, '').slice(0, 8)].filter(Boolean);
  return `clientes/${parts.join('-')}/`;
}

/** Pasta do veículo dentro da pasta do cliente: <pasta do cliente>veiculos/<id do veículo>/ */
export function buildVehicleFolder(clientFolder: string, vehicleId: string) {
  const id = vehicleId.replace(/[^a-zA-Z0-9-]/g, '');
  if (!id) throw new Error('Id de veículo inválido para a pasta do storage.');
  const base = clientFolder.endsWith('/') ? clientFolder : `${clientFolder}/`;
  return `${base}${VEHICLES_FOLDER}${id}/`;
}

/** Subpasta do veículo para o tipo de arquivo do App Motorista. */
export function vehicleSubfolder(tipo: string) {
  return tipo === 'COMPROVANTE' ? VEHICLE_SUBFOLDERS.comprovantes : VEHICLE_SUBFOLDERS.checklist;
}

/** Subpasta do tipo de anexo da OS. */
export function attachmentSubfolder(tipo: string) {
  if (tipo === 'BOLETO') return CLIENT_SUBFOLDERS.boletos;
  return tipo.startsWith('COMPROVANTE') ? CLIENT_SUBFOLDERS.comprovantes : CLIENT_SUBFOLDERS.notasFiscais;
}

/**
 * Garante a pasta do cliente: define o caminho (se ainda não tiver) e cria as
 * pastas no storage. Nunca lança erro: falha de storage só adia a criação das
 * pastas (feita de novo no próximo upload ou na inicialização do servidor).
 * Retorna o caminho da pasta, ou null se o cliente não existir.
 */
export async function ensureClientStorageFolder(clientId: string): Promise<string | null> {
  const client = await basePrisma.client.findUnique({
    where: { id: clientId },
    select: { id: true, nome: true, empresa: true, cnpj: true, pastaStorage: true, pastaStorageCriadaEm: true },
  });
  if (!client) return null;

  let folder = client.pastaStorage;
  if (!folder) {
    folder = buildClientFolder(client);
    await basePrisma.client.update({ where: { id: client.id }, data: { pastaStorage: folder } });
  }

  if (!client.pastaStorageCriadaEm) {
    if (!S3Service.isConfigured()) return folder;
    try {
      await S3Service.createFolder(folder);
      await S3Service.createFolder(`${folder}${CLIENT_SUBFOLDERS.notasFiscais}`);
      await S3Service.createFolder(`${folder}${CLIENT_SUBFOLDERS.comprovantes}`);
      await S3Service.createFolder(`${folder}${CLIENT_SUBFOLDERS.boletos}`);
      await S3Service.createFolder(`${folder}${VEHICLES_FOLDER}`);
      await basePrisma.client.update({ where: { id: client.id }, data: { pastaStorageCriadaEm: new Date() } });
    } catch (error: any) {
      console.error(`[Storage] Não foi possível criar a pasta do cliente ${client.id} (${folder}): ${error?.name || ''} ${error?.message || error}`);
    }
  }
  return folder;
}

/** Dispara a criação da pasta sem bloquear a resposta (cadastro de cliente). */
export function ensureClientStorageFolderInBackground(clientId: string) {
  ensureClientStorageFolder(clientId).catch(error =>
    console.error(`[Storage] Falha ao preparar a pasta do cliente ${clientId}:`, error?.message || error));
}

/**
 * Cria as pastas dos clientes que ainda não têm (clientes antigos ou criados
 * enquanto o storage estava indisponível). Executado na inicialização do servidor.
 */
export async function backfillClientStorageFolders(batchSize = 200) {
  if (!S3Service.isConfigured()) {
    console.log('[Storage] Armazenamento não configurado: criação das pastas de clientes adiada.');
    return { processados: 0 };
  }
  let processados = 0;
  let lastId: string | undefined;
  // Paginação por id para não repetir clientes que falharem
  for (;;) {
    const pending = await basePrisma.client.findMany({
      where: { pastaStorageCriadaEm: null, ...(lastId ? { id: { gt: lastId } } : {}) },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batchSize,
    });
    if (pending.length === 0) break;
    for (const c of pending) {
      await ensureClientStorageFolder(c.id);
      processados++;
    }
    lastId = pending[pending.length - 1].id;
  }
  if (processados) console.log(`[Storage] Pastas de clientes verificadas: ${processados}`);
  return { processados };
}

/**
 * Garante a pasta do veículo (veiculos/<id>/ com comprovantes/ e checklist/)
 * dentro da pasta do cliente dono do veículo. Nunca lança erro de storage:
 * a criação fica para o próximo upload ou a próxima inicialização.
 * Retorna o caminho da pasta, ou null se o veículo (ou o cliente) não existir.
 */
export async function ensureVehicleStorageFolder(vehicleId: string): Promise<string | null> {
  const vehicle = await basePrisma.vehicle.findUnique({
    where: { id: vehicleId },
    select: { id: true, clienteId: true, pastaStorageCriadaEm: true },
  });
  if (!vehicle) return null;
  const clientFolder = await ensureClientStorageFolder(vehicle.clienteId);
  if (!clientFolder) return null;
  const folder = buildVehicleFolder(clientFolder, vehicle.id);

  if (!vehicle.pastaStorageCriadaEm && S3Service.isConfigured()) {
    try {
      await S3Service.createFolder(`${clientFolder}${VEHICLES_FOLDER}`);
      await S3Service.createFolder(folder);
      await S3Service.createFolder(`${folder}${VEHICLE_SUBFOLDERS.comprovantes}`);
      await S3Service.createFolder(`${folder}${VEHICLE_SUBFOLDERS.checklist}`);
      await basePrisma.vehicle.update({ where: { id: vehicle.id }, data: { pastaStorageCriadaEm: new Date() } });
    } catch (error: any) {
      console.error(`[Storage] Não foi possível criar a pasta do veículo ${vehicle.id} (${folder}): ${error?.name || ''} ${error?.message || error}`);
    }
  }
  return folder;
}

/** Dispara a criação da pasta do veículo sem bloquear a resposta (cadastro de veículo). */
export function ensureVehicleStorageFolderInBackground(vehicleId: string) {
  ensureVehicleStorageFolder(vehicleId).catch(error =>
    console.error(`[Storage] Falha ao preparar a pasta do veículo ${vehicleId}:`, error?.message || error));
}

/** Cria as pastas dos veículos que ainda não têm. Executado na inicialização do servidor. */
export async function backfillVehicleStorageFolders(batchSize = 200) {
  if (!S3Service.isConfigured()) return { processados: 0 };
  let processados = 0;
  let lastId: string | undefined;
  for (;;) {
    const pending = await basePrisma.vehicle.findMany({
      where: { pastaStorageCriadaEm: null, ...(lastId ? { id: { gt: lastId } } : {}) },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batchSize,
    });
    if (pending.length === 0) break;
    for (const v of pending) {
      await ensureVehicleStorageFolder(v.id);
      processados++;
    }
    lastId = pending[pending.length - 1].id;
  }
  if (processados) console.log(`[Storage] Pastas de veículos verificadas: ${processados}`);
  return { processados };
}
