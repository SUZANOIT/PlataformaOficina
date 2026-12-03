import { Prisma } from '@prisma/client';

/**
 * Regras e formatos compartilhados pela API do app (envio) e pelo Portal do
 * Cliente (consulta) na Gestão de Veículos.
 */

/**
 * Combustíveis: a lista vale a tabela "combustiveis" (nome, família, ordem, ativo), mantida no
 * banco. Os rótulos abaixo são só o reserva para códigos que o banco não trouxer.
 */
export const COMBUSTIVEL_ROTULO: Record<string, string> = {
  DIESEL_S10: 'Diesel S10', DIESEL_S500: 'Diesel S500', GASOLINA: 'Gasolina comum', GASOLINA_ADITIVADA: 'Gasolina aditivada',
  ETANOL: 'Etanol hidratado', GNV: 'GNV', BIODIESEL: 'Biodiesel', ARLA_32: 'Arla 32', OUTRO: 'Outro',
};

/** Data do abastecimento pode ser ajustada até este limite antes do registro. */
export const MAX_AJUSTE_DATA_DIAS = 7;
/** Diferença entre a data informada e o momento do registro a partir da qual a data conta como ajustada. */
export const TOLERANCIA_DATA_AJUSTADA_MS = 60 * 60 * 1000;

export const dataFoiAjustada = (abastecidoEm: Date, criadoEm: Date) =>
  criadoEm.getTime() - abastecidoEm.getTime() > TOLERANCIA_DATA_AJUSTADA_MS;

export const tanqueDescricao = (tanqueCheio: boolean | null) =>
  tanqueCheio === true ? 'Tanque cheio' : tanqueCheio === false ? 'Abastecimento parcial' : 'Não informado';

export const TIPOS_ARQUIVO = ['FOTO_CHECKLIST', 'FOTO_ITEM', 'COMPROVANTE'] as const;
export type TipoArquivo = (typeof TIPOS_ARQUIVO)[number];

export const TIPO_ARQUIVO_ROTULO: Record<string, string> = {
  FOTO_CHECKLIST: 'Foto do checklist', FOTO_ITEM: 'Foto de item do checklist', COMPROVANTE: 'Comprovante de abastecimento',
};

/** Limite de arquivos por registro (protege o storage de envios em laço). */
export const MAX_ARQUIVOS_POR_REGISTRO = 40;
export const MAX_TAMANHO_ARQUIVO = 12 * 1024 * 1024;

const soDigitos = (v?: string | null) => (v || '').replace(/\D/g, '');

/** Valida os dígitos verificadores do CNPJ (rejeita sequências repetidas). */
export function cnpjValido(valor?: string | null): boolean {
  const c = soDigitos(valor);
  if (c.length !== 14 || /^(\d)\1{13}$/.test(c)) return false;
  const dv = (base: string) => {
    const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = base.split('').reduce((s, d, i) => s + Number(d) * pesos[i], 0);
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(c.slice(0, 12)) === Number(c[12]) && dv(c.slice(0, 13)) === Number(c[13]);
}

export const formatarCnpj = (v?: string | null) => {
  const d = soDigitos(v);
  return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : v || null;
};

/** Valor total confere com litros × preço (tolerância de arredondamento da bomba: 2% ou R$ 1). */
export function totalConfere(litros: number, valorLitro: number, valorTotal: number) {
  const calculado = litros * valorLitro;
  return Math.abs(calculado - valorTotal) <= Math.max(1, calculado * 0.02);
}

/** Tipo real do arquivo pelos primeiros bytes (não confia no nome nem no Content-Type do aparelho). */
export function tipoPorAssinatura(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp' && /^(heic|heix|mif1|msf1|hevc)$/.test(buf.subarray(8, 12).toString('ascii'))) return 'image/heic';
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  return null;
}

export const EXTENSAO: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf',
};

const num = (d: Prisma.Decimal | number) => Number(d);

export const arquivoSelect = {
  id: true, tipo: true, itemId: true, contentType: true, tamanho: true, capturadoEm: true, recebidoEm: true,
} satisfies Prisma.GestaoVeiculoArquivoSelect;

export function arquivoView(a: Prisma.GestaoVeiculoArquivoGetPayload<{ select: typeof arquivoSelect }>) {
  return {
    id: a.id, tipo: a.tipo, tipoDescricao: TIPO_ARQUIVO_ROTULO[a.tipo] || a.tipo, itemId: a.itemId,
    contentType: a.contentType, tamanho: a.tamanho, capturadoEm: a.capturadoEm, recebidoEm: a.recebidoEm,
  };
}

export const abastecimentoInclude = {
  combustivelRef: { select: { nome: true, familia: true } },
  vehicle: { select: { id: true, placa: true, marca: true, modelo: true, prefixo: true, frota: true } },
  arquivos: { select: arquivoSelect, orderBy: { recebidoEm: 'asc' } },
} satisfies Prisma.AbastecimentoInclude;

export function abastecimentoView(a: Prisma.AbastecimentoGetPayload<{ include: typeof abastecimentoInclude }>) {
  return {
    id: a.id,
    veiculo: a.vehicle,
    subfrota: a.subfrota,
    motorista: { nome: a.autorNome, cpf: a.autorCpf },
    km: a.km,
    combustivel: a.combustivel,
    combustivelDescricao: a.combustivelRef?.nome || COMBUSTIVEL_ROTULO[a.combustivel] || a.combustivel,
    combustivelFamilia: a.combustivelRef?.familia || null,
    tanqueCheio: a.tanqueCheio,
    tanqueDescricao: tanqueDescricao(a.tanqueCheio),
    dataAjustada: a.dataAjustada,
    litros: num(a.litros),
    valorLitro: num(a.valorLitro),
    valorTotal: num(a.valorTotal),
    posto: { nome: a.postoNome, cnpj: formatarCnpj(a.postoCnpj) },
    observacoes: a.observacoes,
    localizacao: a.latitude != null && a.longitude != null ? { latitude: a.latitude, longitude: a.longitude, precisaoMetros: a.precisaoMetros } : null,
    abastecidoEm: a.abastecidoEm,
    criadoEm: a.criadoEm,
    sincronizadoEm: a.recebidoEm,
    conteudoHash: a.conteudoHash,
    arquivos: a.arquivos.map(arquivoView),
  };
}
