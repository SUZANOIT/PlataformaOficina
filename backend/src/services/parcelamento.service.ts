/**
 * Parcelamento Financeiro.
 *
 * Junta orçamentos de um cliente (status diferente de Pago, sem outro parcelamento
 * ativo e ainda sem lançamentos em Contas a Receber) e divide o total em parcelas.
 *
 * Integração com o financeiro (sem contar a receita duas vezes):
 *  - cada parcela É uma conta em Contas a Receber (origem_tipo 'PARCELAMENTO'),
 *    vinculada aos orçamentos (ReceivableQuoteLink) pela parte que cobra de cada um;
 *  - por isso o saldo a lançar dos orçamentos fica zerado: o lançamento manual e
 *    o boleto da OS não conseguem lançar o mesmo valor de novo;
 *  - o pagamento é a baixa da conta a receber (no Contas a Receber ou pelo botão
 *    "Registrar pagamento" do parcelamento, que faz a mesma baixa); a parcela e o
 *    parcelamento acompanham o status da conta (syncFromReceivable);
 *  - os orçamentos não têm valor nem status alterados (no portal aparecem como
 *    "Parcelado", ou "À vista" quando o pagamento tem 1 parcela); o histórico de cada orçamento recebe o vínculo e o cancelamento.
 *
 * Todas as consultas usam basePrisma com o companyId explícito do usuário.
 */
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { basePrisma } from '../lib/prisma';
import { S3Service } from './s3.service';
import { ensureClientStorageFolder, CLIENT_SUBFOLDERS } from './clientStorageFolder.service';
import {
  FORMA_RECEBIMENTO, MAX_PARCELAS, MODALIDADES, ORIGEM_PARCELAMENTO, QUOTE_STATUS_NAO_PARCELAVEIS,
  buildCronograma, codigoParcelamento, condicaoPagamentoLabel, dateOnly, fromCents, isModalidade, parcelaStatusFromReceivable,
  parseDueDate, resumoParcelas, conferirCronograma, rotuloParcela, round2, situacaoParcela, statusParcelamento, toCents, todaySaoPaulo,
  SITUACAO_PARCELA_LABEL, type Modalidade,
  FORMAS_PAGAMENTO, FORMA_RECEBIMENTO_BAIXA, isFormaPagamento, formaPadraoDaModalidade, type FormaPagamento,
  COMPROVANTE_MAX_BYTES, COMPROVANTE_MAX_ARQUIVOS, tipoComprovante, diaBr,
} from './parcelamento.rules';

type Tx = Prisma.TransactionClient;

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export class ParcelamentoError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
    this.name = 'ParcelamentoError';
  }
}
const fail = (status: number, message: string, code?: string): never => { throw new ParcelamentoError(status, message, code); };

export interface Ctx {
  companyId: string; userId?: string | null; userName: string;
  /** Administrador: pode editar pagamentos já pagos/concluídos e substituir/excluir comprovantes de parcelas pagas. */
  isAdmin?: boolean;
}

/** Edição de pagamento já pago exige o perfil Administrador. */
const exigirAdmin = (ctx: Ctx, acao: string) => {
  if (!ctx.isAdmin) fail(403, `Somente o administrador pode ${acao}.`, 'PAGAMENTO_PAGO_SEM_PERMISSAO');
};

export interface ArquivoBoleto { buffer: Buffer; originalname: string; mimetype: string; size: number }

// --------------------------------------------------------------------------
// Armazenamento (substituível nos testes)
// --------------------------------------------------------------------------
export type CategoriaArquivo = 'boletos' | 'comprovantes';

export interface ParcelamentoStorage {
  /** pasta: subpasta do parcelamento dentro de boletos/ (ou comprovantes/) do cliente (pastaParcelamento). */
  upload(file: ArquivoBoleto, clientId: string, pasta: string, categoria?: CategoriaArquivo): Promise<{ bucket: string; key: string; contentType: string; size: number; etag?: string }>;
  remove(key: string): Promise<void>;
  downloadUrl(key: string, bucket: string): Promise<string>;
}

export const s3ParcelamentoStorage: ParcelamentoStorage = {
  async upload(file, clientId, pasta, categoria = 'boletos') {
    const folder = await ensureClientStorageFolder(clientId);
    const sub = CLIENT_SUBFOLDERS[categoria];
    return S3Service.uploadFile(file.buffer, file.originalname, file.mimetype, pasta,
      folder ? `${folder}${sub}` : sub, pasta);
  },
  async remove(key) {
    await S3Service.deleteFile(key);
  },
  async downloadUrl(key, bucket) {
    const located = await S3Service.locateObject(key, [bucket]);
    if (!located.ok) {
      fail(located.reason === 'not_found' ? 404 : 503, located.reason === 'not_found'
        ? 'Arquivo indisponível no armazenamento.'
        : 'Download temporariamente indisponível. Tente novamente mais tarde.', `STORAGE_${located.reason.toUpperCase()}`);
    }
    return S3Service.getPresignedUrlInBucket((located as any).bucket, key, 300);
  },
};

/** Subpasta dos boletos de um parcelamento (o id já existe antes do código PAG-xxxxx). */
export const pastaParcelamento = (id: string) => `parcelamento-${id.replace(/-/g, '').slice(0, 12)}`;

let storage: ParcelamentoStorage = s3ParcelamentoStorage;
export const setParcelamentoStorage = (s: ParcelamentoStorage) => { storage = s; };

/** Só PDF (tipo informado e assinatura %PDF do arquivo). */
export function assertBoletoPdf(file: ArquivoBoleto) {
  const isPdf = file.mimetype === 'application/pdf' && file.buffer.subarray(0, 5).toString('latin1') === '%PDF-';
  if (!isPdf) fail(400, `O boleto "${file.originalname}" não é um PDF válido.`, 'BOLETO_PDF');
  if (file.size > 10 * 1024 * 1024) fail(400, `O boleto "${file.originalname}" passa de 10 MB.`, 'BOLETO_TAMANHO');
}

// --------------------------------------------------------------------------
// Consultas auxiliares
// --------------------------------------------------------------------------

/**
 * Valor de cada orçamento já lançado em Contas a Receber (mesma regra do lançamento
 * manual e do boleto da OS: ignora CANCELADA/REPROVADA; vínculos contam o valor
 * vinculado, lançamentos só com quoteId contam o valor inteiro).
 */
async function valoresLancados(db: Tx | typeof basePrisma, companyId: string, quoteIds: string[]) {
  const used = new Map<string, number>(quoteIds.map(id => [id, 0]));
  if (!quoteIds.length) return used;
  const receivables = await db.financialReceivable.findMany({
    where: {
      companyId,
      status: { notIn: ['CANCELADA', 'REPROVADA'] },
      OR: [{ quoteId: { in: quoteIds } }, { linkedQuotes: { some: { quoteId: { in: quoteIds } } } }],
    },
    select: { valor: true, quoteId: true, linkedQuotes: { select: { quoteId: true, valorVinculado: true } } },
  });
  for (const r of receivables) {
    if (r.linkedQuotes.length) {
      r.linkedQuotes.forEach(l => { if (l.quoteId && used.has(l.quoteId)) used.set(l.quoteId, used.get(l.quoteId)! + toCents(l.valorVinculado)); });
    } else if (r.quoteId && used.has(r.quoteId)) {
      used.set(r.quoteId, used.get(r.quoteId)! + toCents(r.valor));
    }
  }
  return new Map([...used].map(([id, c]) => [id, fromCents(c)]));
}

const quoteSelect = {
  id: true, numeroOrcamento: true, total: true, status: true, createdAt: true, clientId: true, companyId: true,
  veiculoPlaca: true, veiculoMarca: true, veiculoModelo: true, veiculoPrefixo: true,
} as const;

const veiculoLabel = (q: { veiculoMarca?: string | null; veiculoModelo?: string | null; veiculoPrefixo?: string | null }) =>
  [q.veiculoMarca, q.veiculoModelo].filter(Boolean).join(' ') + (q.veiculoPrefixo ? ` (${q.veiculoPrefixo})` : '') || null;

async function userNameOf(userId?: string | null) {
  if (!userId) return 'Sistema';
  const u = await basePrisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
  return u?.name || u?.email || 'Usuário';
}
export const resolveUserName = userNameOf;

// --------------------------------------------------------------------------
// Clientes e orçamentos disponíveis
// --------------------------------------------------------------------------

export async function listClientes(companyId: string, search?: string) {
  const s = (search || '').trim();
  return basePrisma.client.findMany({
    where: {
      companyId,
      ...(s ? { OR: [
        { nome: { contains: s, mode: 'insensitive' } },
        { empresa: { contains: s, mode: 'insensitive' } },
        { cnpj: { contains: s.replace(/\D/g, '') || s } },
      ] } : {}),
    },
    select: { id: true, nome: true, empresa: true, cnpj: true },
    orderBy: [{ empresa: 'asc' }, { nome: 'asc' }],
    take: 50,
  });
}

/**
 * Orçamentos do cliente que podem entrar em um parcelamento. Não lista os pagos,
 * cancelados e os que já estão em parcelamento ativo; os que já têm lançamentos
 * em Contas a Receber aparecem desabilitados, com o motivo.
 */
export async function listOrcamentosDisponiveis(companyId: string, clientId: string) {
  const client = await basePrisma.client.findFirst({ where: { id: clientId, companyId }, select: { id: true } });
  if (!client) fail(404, 'Cliente não encontrado.');
  const quotes = await basePrisma.quote.findMany({
    where: {
      companyId, clientId,
      status: { notIn: QUOTE_STATUS_NAO_PARCELAVEIS },
      parcelamentos: { none: { quoteAtivoId: { not: null } } },
    },
    select: quoteSelect,
    orderBy: { numeroOrcamento: 'desc' },
    take: 300,
  });
  const lancado = await valoresLancados(basePrisma, companyId, quotes.map(q => q.id));
  return quotes.map(q => {
    const jaLancado = lancado.get(q.id) || 0;
    const motivo = !(q.total > 0) ? 'Orçamento sem valor.'
      : jaLancado > 0 ? `Já possui ${jaLancado.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} lançado em Contas a Receber.`
        : null;
    return {
      id: q.id,
      numeroOrcamento: q.numeroOrcamento,
      veiculo: veiculoLabel(q),
      placa: q.veiculoPlaca,
      data: q.createdAt,
      valor: q.total,
      status: q.status,
      elegivel: !motivo,
      motivo,
    };
  });
}

// --------------------------------------------------------------------------
// Criação
// --------------------------------------------------------------------------

export interface CriarParcelamentoInput {
  clientId: string;
  quoteIds: string[];
  modalidade: string;
  modalidadeDescricao?: string | null;
  quantidadeParcelas: number;
  dataPrimeiraParcela: string; // AAAA-MM-DD
  observacoes?: string | null;
  /** Boletos por número da parcela (só modalidade BOLETO). */
  boletos?: Map<number, ArquivoBoleto>;
  /** Chave única da tela de confirmação (evita gerar duas vezes). */
  chaveConfirmacao?: string | null;
}

const CHAVE_RE = /^[A-Za-z0-9-]{8,64}$/;

function validarEntrada(input: CriarParcelamentoInput) {
  if (!input.clientId) fail(400, 'Selecione o cliente.');
  const ids = [...new Set((input.quoteIds || []).filter(Boolean))];
  if (!ids.length) fail(400, 'Selecione ao menos um orçamento.');
  if (!isModalidade(input.modalidade)) fail(400, 'Selecione a modalidade de pagamento.');
  const qtd = Number(input.quantidadeParcelas);
  if (!Number.isInteger(qtd) || qtd < 1 || qtd > MAX_PARCELAS) fail(400, `Informe de 1 a ${MAX_PARCELAS} parcelas.`);
  const primeira = parseDueDate(input.dataPrimeiraParcela);
  if (!primeira) fail(400, 'Informe a data da 1ª parcela.');
  const boletos = input.boletos || new Map();
  if (boletos.size && input.modalidade !== 'BOLETO') fail(400, 'Boletos só podem ser anexados na modalidade Boleto bancário.');
  for (const [numero, file] of boletos) {
    if (!Number.isInteger(numero) || numero < 1 || numero > qtd) fail(400, `Boleto enviado para a parcela ${numero}, que não existe.`);
    assertBoletoPdf(file);
  }
  return { ids, qtd, primeira: primeira as Date, modalidade: input.modalidade as Modalidade, boletos };
}

/** Confere os orçamentos dentro da transação (regras de negócio + concorrência). */
async function carregarOrcamentosParaParcelar(tx: Tx, companyId: string, clientId: string, ids: string[]) {
  const quotes = await tx.quote.findMany({
    where: { id: { in: ids }, companyId },
    select: { ...quoteSelect, parcelamentos: { where: { quoteAtivoId: { not: null } }, select: { parcelamento: { select: { numero: true } } } } },
  });
  if (quotes.length !== ids.length) fail(404, 'Orçamento não encontrado.');
  const outroCliente = quotes.find(q => q.clientId !== clientId);
  if (outroCliente) fail(400, `O orçamento #${outroCliente.numeroOrcamento} é de outro cliente. Um pagamento não pode misturar clientes.`, 'CLIENTE_DIFERENTE');
  const pago = quotes.find(q => QUOTE_STATUS_NAO_PARCELAVEIS.includes(q.status));
  if (pago) fail(400, `O orçamento #${pago.numeroOrcamento} está ${pago.status.toLowerCase()} e não pode ser parcelado.`, 'ORCAMENTO_PAGO');
  const parcelado = quotes.find(q => q.parcelamentos.length > 0);
  if (parcelado) {
    fail(409, `O orçamento #${parcelado.numeroOrcamento} já está no pagamento ${codigoParcelamento(parcelado.parcelamentos[0].parcelamento.numero)}.`, 'ORCAMENTO_JA_PARCELADO');
  }
  const semValor = quotes.find(q => !(q.total > 0));
  if (semValor) fail(400, `O orçamento #${semValor.numeroOrcamento} não tem valor.`);
  const lancado = await valoresLancados(tx, companyId, ids);
  const comLancamento = quotes.find(q => (lancado.get(q.id) || 0) > 0);
  if (comLancamento) {
    fail(409, `O orçamento #${comLancamento.numeroOrcamento} já tem valor lançado em Contas a Receber. Cancele esses lançamentos antes de parcelar, para não cobrar o valor duas vezes.`, 'ORCAMENTO_COM_LANCAMENTO');
  }
  return quotes;
}

/**
 * Cria o parcelamento e gera, uma única vez, uma conta a receber por parcela.
 * Confirmação repetida (mesma chave) devolve o parcelamento já gerado (jaGerado).
 */
export async function criarParcelamento(ctx: Ctx, input: CriarParcelamentoInput) {
  const chave = input.chaveConfirmacao ? String(input.chaveConfirmacao) : null;
  if (chave && !CHAVE_RE.test(chave)) fail(400, 'Chave de confirmação inválida.');
  const jaGerado = async () => {
    if (!chave) return null;
    const existente = await basePrisma.parcelamento.findFirst({ where: { chaveConfirmacao: chave, companyId: ctx.companyId } });
    return existente ? Object.assign(existente, { jaGerado: true as const }) : null;
  };
  const anterior = await jaGerado();
  if (anterior) return anterior;

  const { ids, qtd, primeira, modalidade, boletos } = validarEntrada(input);

  const client = await basePrisma.client.findFirst({
    where: { id: input.clientId, companyId: ctx.companyId },
    select: { id: true, nome: true, empresa: true },
  });
  if (!client) fail(404, 'Cliente não encontrado.');
  const clienteNome = client!.empresa || client!.nome;

  // Pré-validação (sem trava) para não enviar arquivos de um parcelamento inválido
  await basePrisma.$transaction(tx => carregarOrcamentosParaParcelar(tx, ctx.companyId, client!.id, ids));

  // Boletos vão para o armazenamento antes da transação; se ela falhar, são apagados
  const parcelamentoId = randomUUID();
  const enviados = new Map<number, { file: ArquivoBoleto; up: Awaited<ReturnType<ParcelamentoStorage['upload']>> }>();
  const limparEnviados = async () => {
    for (const { up } of enviados.values()) await storage.remove(up.key).catch(() => undefined);
  };
  try {
    for (const [numero, file] of [...boletos].sort((a, b) => a[0] - b[0])) {
      enviados.set(numero, { file, up: await storage.upload(file, client!.id, pastaParcelamento(parcelamentoId)) });
    }
  } catch (e) {
    await limparEnviados();
    throw e;
  }

  try {
    return await basePrisma.$transaction(async tx => {
      const quotes = await carregarOrcamentosParaParcelar(tx, ctx.companyId, client!.id, ids);
      const cronograma = buildCronograma(quotes, qtd, primeira);
      const problema = conferirCronograma(cronograma, quotes, qtd);
      if (problema) fail(422, `Pagamento não gerado: ${problema}`, 'CRONOGRAMA_INCONSISTENTE');

      const parc = await tx.parcelamento.create({
        data: {
          id: parcelamentoId,
          companyId: ctx.companyId,
          clientId: client!.id,
          modalidade,
          modalidadeDescricao: modalidade === 'OUTRO' ? (input.modalidadeDescricao || '').trim().slice(0, 120) || null : null,
          valorTotal: cronograma.total,
          quantidadeParcelas: qtd,
          dataPrimeiraParcela: primeira,
          observacoes: (input.observacoes || '').trim() || null,
          criadoPorId: ctx.userId || null,
          criadoPorNome: ctx.userName,
          chaveConfirmacao: chave,
          orcamentos: {
            create: quotes.map(q => ({ quoteId: q.id, valor: q.total, quoteAtivoId: q.id })),
          },
        },
      });
      const codigo = codigoParcelamento(parc.numero);
      const numerosOs = [...quotes].sort((a, b) => (a.numeroOrcamento ?? 0) - (b.numeroOrcamento ?? 0)).map(q => `#${q.numeroOrcamento}`).join(', ');

      for (const p of cronograma.parcelas) {
        const receivable = await tx.financialReceivable.create({
          data: {
            companyId: ctx.companyId,
            cliente: clienteNome,
            origem_tipo: ORIGEM_PARCELAMENTO,
            origem_id: parc.id,
            categoria: 'Serviços Oficina',
            descricao: `Pagamento ${codigo} - Parcela ${rotuloParcela(p.numero, qtd)} - Orç. ${p.alocacao.map(a => `#${a.numeroOrcamento}`).join(', ')} - ${clienteNome}`,
            valor: p.valor,
            dataEmissao: new Date(),
            vencimento: p.vencimento,
            formaRecebimento: FORMA_RECEBIMENTO[modalidade],
            responsavel: ctx.userName,
            observacoes: `Pagamento ${codigo} (orçamentos ${numerosOs})`,
            status: 'PENDENTE',
            quoteId: null,
            responsavel_lancamento_id: ctx.userId || null,
            responsavel_lancamento_nome: ctx.userName,
            data_criacao: new Date(),
            linkedQuotes: { create: p.alocacao.map(a => ({ quoteId: a.quoteId, valorVinculado: a.valor })) },
            audits: {
              create: {
                action: 'CREATE',
                newStatus: 'PENDENTE',
                user: ctx.userName,
                changes: `Operação: Parcela ${rotuloParcela(p.numero, qtd)} do pagamento ${codigo} (geração automática)\nOrigem: Orçamento ${numerosOs}\nValor: ${brl(p.valor)}`,
              },
            },
          },
        });
        const parcela = await tx.parcelamentoParcela.create({
          data: {
            parcelamentoId: parc.id,
            numero: p.numero,
            valor: p.valor,
            vencimento: p.vencimento,
            alocacao: p.alocacao as unknown as Prisma.InputJsonValue,
            receivableId: receivable.id,
          },
        });
        const boleto = enviados.get(p.numero);
        if (boleto) {
          await tx.parcelamentoAnexo.create({
            data: {
              parcelamentoId: parc.id, parcelaId: parcela.id, parcelaAtivaId: parcela.id,
              nomeOriginal: boleto.file.originalname, arquivo: boleto.up.key, bucket: boleto.up.bucket,
              contentType: boleto.up.contentType, tamanho: boleto.up.size, etag: boleto.up.etag || null,
              usuarioUpload: ctx.userName,
            },
          });
        }
      }

      await tx.parcelamentoHistorico.create({
        data: {
          parcelamentoId: parc.id, acao: 'CRIADO', usuarioId: ctx.userId || null, usuarioNome: ctx.userName,
          descricao: `Pagamento ${codigo} criado: ${quotes.length} orçamento(s) (${numerosOs}), total ${brl(cronograma.total)}, ${qtd} parcela(s) em ${MODALIDADES[modalidade]}, 1ª em ${dateOnly(primeira).split('-').reverse().join('/')}.${enviados.size ? ` ${enviados.size} boleto(s) anexado(s).` : ''}`,
        },
      });
      await tx.quoteHistory.createMany({
        data: quotes.map(q => ({
          quoteId: q.id, companyId: ctx.companyId, userId: ctx.userId || null, userName: ctx.userName,
          action: 'PARCELAMENTO_VINCULADO',
          description: `Orçamento incluído no pagamento ${codigo} (${qtd} parcela(s), ${MODALIDADES[modalidade]}). Valor do orçamento mantido: ${brl(q.total)}.`,
        })),
      });
      return Object.assign(parc, { jaGerado: false as const });
    }, { timeout: 30000 });
  } catch (e: any) {
    await limparEnviados();
    // Duas confirmações iguais ao mesmo tempo: a segunda devolve a que foi gravada
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const outro = await jaGerado();
      if (outro) return outro;
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2002' || e.code === 'P2034')) {
      fail(409, 'Um dos orçamentos acabou de ser incluído em outro pagamento. Atualize a lista e tente novamente.', 'ORCAMENTO_JA_PARCELADO');
    }
    throw e;
  }
}

// --------------------------------------------------------------------------
// Leitura
// --------------------------------------------------------------------------

const detalheInclude = {
  client: { select: { id: true, nome: true, empresa: true, cnpj: true, email: true, telefone: true, cidade: true, estado: true, logradouro: true, numero: true, bairro: true, cep: true } },
  orcamentos: {
    include: { quote: { select: { ...quoteSelect } } },
    orderBy: { createdAt: 'asc' },
  },
  parcelas: {
    orderBy: { numero: 'asc' },
    include: {
      receivable: { select: { id: true, numeroRecebimento: true, status: true, dataRecebimento: true } },
      anexos: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true, tipo: true, nomeOriginal: true, contentType: true, tamanho: true, createdAt: true, usuarioUpload: true,
          parcelaAtivaId: true, removidoEm: true, removidoPor: true,
        },
      },
    },
  },
} satisfies Prisma.ParcelamentoInclude;

type ParcelamentoDetalhe = Prisma.ParcelamentoGetPayload<{ include: typeof detalheInclude }>;

/**
 * Orçamento quitado dentro do pagamento: todas as parcelas que cobram parte dele
 * (alocação com valor) estão pagas. Sem alocação gravada, vale o pagamento concluído.
 */
function orcamentoQuitado(p: { status: string; parcelas: { status: string; alocacao: unknown }[] }, quoteId: string) {
  if (p.status === 'CONCLUIDO') return true;
  const cobram = p.parcelas.filter(x => ((x.alocacao as any[]) || []).some(a => a?.quoteId === quoteId && Number(a.valor) > 0));
  return cobram.length > 0 && cobram.every(x => x.status === 'PAGO');
}

/** Formata o parcelamento para as telas (admin e portal). */
export function serializeParcelamento(p: ParcelamentoDetalhe, opts: { portal?: boolean; today?: string } = {}) {
  const today = opts.today || todaySaoPaulo();
  const orcamentos = [...p.orcamentos]
    .sort((a, b) => (a.quote.numeroOrcamento ?? 0) - (b.quote.numeroOrcamento ?? 0))
    .map(o => ({
      id: o.quote.id,
      numeroOrcamento: o.quote.numeroOrcamento,
      veiculo: veiculoLabel(o.quote),
      placa: o.quote.veiculoPlaca,
      data: o.quote.createdAt,
      valor: o.valor,
      // No portal: "Pago" quando todas as parcelas que cobram o orçamento foram pagas;
      // senão "Parcelado" (2+ parcelas) ou "À vista" (1 parcela). Na oficina, o status real.
      status: opts.portal
        ? (p.status === 'CANCELADO' ? o.quote.status : orcamentoQuitado(p, o.quote.id) ? 'Pago' : condicaoPagamentoLabel(p.quantidadeParcelas))
        : o.quote.status,
    }));
  const parcelas = p.parcelas.map(x => {
    const situacao = situacaoParcela(x, today);
    const anexo = x.anexos.find(a => (a.tipo || 'BOLETO') === 'BOLETO' && a.parcelaAtivaId);
    const comprovante = (a: typeof x.anexos[number]) => ({
      id: a.id, nome: a.nomeOriginal, tamanho: a.tamanho, contentType: a.contentType, enviadoEm: a.createdAt, enviadoPor: a.usuarioUpload,
      ...(a.removidoEm ? { removidoEm: a.removidoEm, removidoPor: a.removidoPor } : {}),
    });
    const comprovantes = x.anexos.filter(a => a.tipo === 'COMPROVANTE');
    const forma = (x.formaPagamento || null) as FormaPagamento | null;
    return {
      id: x.id,
      numero: x.numero,
      valor: x.valor,
      vencimento: x.vencimento,
      status: situacao,
      statusLabel: SITUACAO_PARCELA_LABEL[situacao],
      dataPagamento: x.dataPagamento,
      // Valor efetivamente pago (sem registro: o valor da parcela)
      valorPago: situacao === 'PAGO' ? (x.valorPago ?? x.valor) : null,
      formaPagamento: situacao === 'PAGO' ? forma : null,
      formaPagamentoLabel: situacao === 'PAGO' && forma ? (FORMAS_PAGAMENTO[forma] || forma) : null,
      orcamentos: (x.alocacao as any[] || []).map(a => ({ quoteId: a.quoteId, numeroOrcamento: a.numeroOrcamento, valor: a.valor })),
      boleto: anexo ? {
        id: anexo.id, nome: anexo.nomeOriginal, tamanho: anexo.tamanho,
        ...(opts.portal ? {} : { enviadoEm: anexo.createdAt, enviadoPor: anexo.usuarioUpload }),
      } : null,
      ...(opts.portal ? {} : {
        receivable: x.receivable,
        contaOrigem: x.contaOrigem,
        observacaoPagamento: x.observacaoPagamento,
        comprovantes: comprovantes.filter(a => !a.removidoEm).map(comprovante),
        // Substituídos/excluídos: o arquivo é mantido para auditoria
        comprovantesRemovidos: comprovantes.filter(a => a.removidoEm).map(comprovante),
      }),
    };
  });
  return {
    id: p.id,
    numero: p.numero,
    codigo: codigoParcelamento(p.numero),
    status: p.status,
    modalidade: p.modalidade,
    modalidadeLabel: p.modalidade === 'OUTRO' && p.modalidadeDescricao ? `Outro (${p.modalidadeDescricao})` : MODALIDADES[p.modalidade as Modalidade] || p.modalidade,
    modalidadeDescricao: p.modalidadeDescricao,
    valorTotal: p.valorTotal,
    quantidadeParcelas: p.quantidadeParcelas,
    dataPrimeiraParcela: p.dataPrimeiraParcela,
    observacoes: p.observacoes,
    createdAt: p.createdAt,
    concluidoEm: p.concluidoEm,
    canceladoEm: p.canceladoEm,
    motivoCancelamento: p.motivoCancelamento,
    ...(opts.portal ? {} : { criadoPorNome: p.criadoPorNome, canceladoPorNome: p.canceladoPorNome }),
    cliente: opts.portal
      ? { nome: p.client.empresa || p.client.nome, documento: p.client.cnpj }
      : { ...p.client, documento: p.client.cnpj },
    orcamentos,
    parcelas,
    resumo: resumoParcelas(p.parcelas, today),
  };
}

export interface ListFilters { clientId?: string; de?: string; ate?: string; modalidade?: string; status?: string; search?: string; page?: number; limit?: number }

export async function listParcelamentos(companyId: string, f: ListFilters) {
  const where: Prisma.ParcelamentoWhereInput = { companyId };
  if (f.clientId) where.clientId = f.clientId;
  if (f.modalidade && isModalidade(f.modalidade)) where.modalidade = f.modalidade;
  const de = f.de ? parseDueDate(f.de) : null;
  const ate = f.ate ? parseDueDate(f.ate) : null;
  if (de || ate) {
    where.createdAt = {
      ...(de ? { gte: new Date(`${f.de}T03:00:00.000Z`) } : {}), // 00:00 em São Paulo
      ...(ate ? { lt: new Date(new Date(`${f.ate}T03:00:00.000Z`).getTime() + 86400000) } : {}),
    };
  }
  const hojeUtc = new Date(`${todaySaoPaulo()}T00:00:00.000Z`);
  if (f.status === 'VENCIDO') {
    where.status = 'ATIVO';
    where.parcelas = { some: { status: 'AGUARDANDO', vencimento: { lt: hojeUtc } } };
  } else if (f.status && ['ATIVO', 'CONCLUIDO', 'CANCELADO'].includes(f.status)) {
    where.status = f.status;
  }
  const s = (f.search || '').trim();
  if (s) {
    const n = Number(s.replace(/^(PAG|PARC)-?/i, ''));
    where.OR = [
      ...(Number.isInteger(n) && n > 0 ? [{ numero: n }, { orcamentos: { some: { quote: { numeroOrcamento: n } } } }] : []),
      { client: { nome: { contains: s, mode: 'insensitive' } } },
      { client: { empresa: { contains: s, mode: 'insensitive' } } },
    ];
  }
  const limit = Math.min(Math.max(Number(f.limit) || 20, 1), 100);
  const page = Math.max(Number(f.page) || 1, 1);
  const [rows, total] = await basePrisma.$transaction([
    basePrisma.parcelamento.findMany({
      where,
      include: {
        client: { select: { id: true, nome: true, empresa: true, cnpj: true } },
        orcamentos: { select: { quote: { select: { numeroOrcamento: true } } } },
        parcelas: { select: { valor: true, status: true, vencimento: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    basePrisma.parcelamento.count({ where }),
  ]);
  const today = todaySaoPaulo();
  return {
    total, page, limit,
    items: rows.map(p => ({
      id: p.id,
      codigo: codigoParcelamento(p.numero),
      cliente: { id: p.client.id, nome: p.client.empresa || p.client.nome, documento: p.client.cnpj },
      quantidadeOrcamentos: p.orcamentos.length,
      orcamentos: p.orcamentos.map(o => o.quote.numeroOrcamento).sort((a, b) => a - b),
      valorTotal: p.valorTotal,
      modalidade: p.modalidade,
      modalidadeLabel: MODALIDADES[p.modalidade as Modalidade] || p.modalidade,
      quantidadeParcelas: p.quantidadeParcelas,
      dataPrimeiraParcela: p.dataPrimeiraParcela,
      status: p.status,
      createdAt: p.createdAt,
      resumo: resumoParcelas(p.parcelas, today),
    })),
  };
}

async function findParcelamento(companyId: string, id: string) {
  const p = await basePrisma.parcelamento.findFirst({ where: { id, companyId }, include: detalheInclude });
  if (!p) fail(404, 'Pagamento não encontrado.');
  return p!;
}

const EMPRESA_PDF_SELECT = { razaoSocial: true, nomeFantasia: true, cnpj: true, inscricaoEstadual: true, endereco: true, telefone: true, email: true, logo: true } as const;

/** Dados da empresa para o cabeçalho do PDF (inclusive na prévia do cadastro). */
export const empresaPdf = (companyId: string) =>
  basePrisma.company.findUnique({ where: { id: companyId }, select: EMPRESA_PDF_SELECT });

export async function getParcelamento(companyId: string, id: string) {
  const p = await findParcelamento(companyId, id);
  const [company, historico] = await Promise.all([
    basePrisma.company.findUnique({ where: { id: companyId }, select: EMPRESA_PDF_SELECT }),
    basePrisma.parcelamentoHistorico.findMany({ where: { parcelamentoId: id }, orderBy: { createdAt: 'desc' } }),
  ]);
  return { ...serializeParcelamento(p), empresa: company, historico };
}

// --------------------------------------------------------------------------
// Sincronização com Contas a Receber
// --------------------------------------------------------------------------

async function recalcularStatus(tx: Tx, parcelamentoId: string, ctx?: { userId?: string | null; userName: string }) {
  const p = await tx.parcelamento.findUnique({ where: { id: parcelamentoId }, include: { parcelas: { select: { status: true } } } });
  if (!p || p.status === 'CANCELADO') return p?.status;
  const novo = statusParcelamento(p.status, p.parcelas);
  if (novo !== p.status) {
    await tx.parcelamento.update({ where: { id: p.id }, data: { status: novo, concluidoEm: novo === 'CONCLUIDO' ? new Date() : null } });
    await tx.parcelamentoHistorico.create({
      data: {
        parcelamentoId: p.id, acao: novo === 'CONCLUIDO' ? 'CONCLUIDO' : 'REABERTO',
        usuarioId: ctx?.userId || null, usuarioNome: ctx?.userName || 'Sistema',
        descricao: novo === 'CONCLUIDO' ? 'Todas as parcelas foram pagas: pagamento concluído.' : 'Uma parcela voltou a ficar em aberto: pagamento reaberto.',
      },
    });
  }
  return novo;
}

/**
 * Atualiza a parcela a partir da conta a receber (chamado depois de qualquer
 * alteração em Contas a Receber). Sem efeito para contas que não são de parcelamento.
 */
export async function syncFromReceivable(receivableId: string, ctx?: { userId?: string | null; userName: string }) {
  const parcela = await basePrisma.parcelamentoParcela.findUnique({
    where: { receivableId },
    include: { receivable: { select: { status: true, dataRecebimento: true, vencimento: true } }, parcelamento: { select: { id: true, numero: true, status: true } } },
  });
  if (!parcela || !parcela.receivable) return null;
  // Vencimento alterado em Contas a Receber acompanha a parcela
  if (dateOnly(parcela.receivable.vencimento) !== dateOnly(parcela.vencimento)) {
    await basePrisma.$transaction([
      basePrisma.parcelamentoParcela.update({ where: { id: parcela.id }, data: { vencimento: parcela.receivable.vencimento } }),
      basePrisma.parcelamentoHistorico.create({
        data: {
          parcelamentoId: parcela.parcelamentoId, acao: 'VENCIMENTO_ALTERADO', usuarioId: ctx?.userId || null, usuarioNome: ctx?.userName || 'Sistema',
          descricao: `Vencimento da parcela ${parcela.numero} alterado em Contas a Receber: ${dateOnly(parcela.vencimento).split('-').reverse().join('/')} → ${dateOnly(parcela.receivable.vencimento).split('-').reverse().join('/')}.`,
        },
      }),
    ]);
  }
  const novo = parcelaStatusFromReceivable(parcela.receivable.status);
  // Parcelamento cancelado: a parcela fica como está (cancelada ou paga)
  if (parcela.parcelamento.status === 'CANCELADO') return parcela.status;
  const dataPagamento = novo === 'PAGO' ? (parcela.receivable.dataRecebimento || new Date()) : null;
  if (novo === parcela.status && String(dataPagamento) === String(parcela.dataPagamento)) return novo;
  await basePrisma.$transaction(async tx => {
    await tx.parcelamentoParcela.update({ where: { id: parcela.id }, data: { status: novo, dataPagamento } });
    if (novo !== parcela.status) {
      await tx.parcelamentoHistorico.create({
        data: {
          parcelamentoId: parcela.parcelamentoId, acao: novo === 'PAGO' ? 'PARCELA_PAGA' : novo === 'CANCELADO' ? 'PARCELA_CANCELADA' : 'PARCELA_REABERTA',
          usuarioId: ctx?.userId || null, usuarioNome: ctx?.userName || 'Sistema',
          descricao: `Parcela ${parcela.numero}: ${novo === 'PAGO' ? `pagamento confirmado no financeiro${dataPagamento ? ` em ${dateOnly(dataPagamento).split('-').reverse().join('/')}` : ''}` : novo === 'CANCELADO' ? 'conta a receber cancelada no financeiro' : 'pagamento estornado no financeiro'} (status da conta: ${parcela.receivable!.status}).`,
        },
      });
    }
    await recalcularStatus(tx, parcela.parcelamentoId, ctx);
  });
  return novo;
}

/** Conta a receber de parcela de um parcelamento ativo não pode ser excluída. */
export async function receivableBloqueadoParaExclusao(receivableId: string) {
  const parcela = await basePrisma.parcelamentoParcela.findUnique({
    where: { receivableId }, select: { parcelamento: { select: { numero: true, status: true } } },
  });
  return parcela && parcela.parcelamento.status !== 'CANCELADO' ? codigoParcelamento(parcela.parcelamento.numero) : null;
}

export interface DadosPagamentoInput {
  dataPagamento?: string;
  valorPago?: number | string | null;
  formaPagamento?: string | null;
  contaOrigem?: string | null;
  observacao?: string | null;
}

/** Confere e normaliza os dados da baixa (data, valor, forma, conta de origem e observação). */
function validarDadosPagamento(body: DadosPagamentoInput, padrao: { valor: number; forma: FormaPagamento }) {
  const data = body.dataPagamento ? parseDueDate(body.dataPagamento) : parseDueDate(todaySaoPaulo());
  if (!data) fail(400, 'Data de pagamento inválida.');
  if (dateOnly(data!) > todaySaoPaulo()) fail(400, 'A data de pagamento não pode ser futura.');
  const valorBruto = body.valorPago === undefined || body.valorPago === null || body.valorPago === '' ? padrao.valor : Number(body.valorPago);
  if (!Number.isFinite(valorBruto) || !(toCents(valorBruto) > 0)) fail(400, 'Informe um valor pago maior que zero.');
  if (toCents(valorBruto) > 100_000_000_000) fail(400, 'Valor pago inválido.');
  const forma = body.formaPagamento ? String(body.formaPagamento) : padrao.forma;
  if (!isFormaPagamento(forma)) fail(400, 'Forma de pagamento inválida.');
  return {
    dataPagamento: data!,
    valorPago: round2(valorBruto),
    formaPagamento: forma as FormaPagamento,
    contaOrigem: (body.contaOrigem || '').trim().slice(0, 160) || null,
    observacaoPagamento: (body.observacao || '').trim().slice(0, 1000) || null,
  };
}

type DadosPagamento = ReturnType<typeof validarDadosPagamento>;

/** Dados da baixa como ficam gravados no histórico (dadosAnteriores/dadosNovos). */
const snapshotPagamento = (d: { dataPagamento: Date | null; valorPago: number | null; formaPagamento: string | null; contaOrigem: string | null; observacaoPagamento: string | null }) => ({
  dataPagamento: d.dataPagamento ? dateOnly(d.dataPagamento) : null,
  valorPago: d.valorPago,
  formaPagamento: d.formaPagamento,
  contaOrigem: d.contaOrigem,
  observacao: d.observacaoPagamento,
});

const formaLabel = (f?: string | null) => (f ? FORMAS_PAGAMENTO[f as FormaPagamento] || f : '—');

/**
 * Registra o pagamento de uma parcela: faz a baixa da conta a receber (mesmo
 * efeito de marcar "Recebida" em Contas a Receber, com auditoria), grava os dados
 * da baixa (valor, forma, conta de origem, observação) e sincroniza.
 */
export async function registrarPagamento(ctx: Ctx, id: string, parcelaId: string, body: DadosPagamentoInput) {
  const p = await findParcelamento(ctx.companyId, id);
  if (p.status === 'CANCELADO') fail(400, 'Pagamento cancelado.');
  const parcela = p.parcelas.find(x => x.id === parcelaId);
  if (!parcela) fail(404, 'Parcela não encontrada.');
  if (parcela!.status === 'PAGO') fail(400, 'Esta parcela já está paga. Para alterar os dados do pagamento, use "Editar pagamento".');
  if (parcela!.status === 'CANCELADO' || !parcela!.receivableId) fail(400, 'Esta parcela está cancelada.');
  const d = validarDadosPagamento(body, { valor: parcela!.valor, forma: formaPadraoDaModalidade(p.modalidade) });

  const rec = await basePrisma.financialReceivable.findFirst({ where: { id: parcela!.receivableId!, companyId: ctx.companyId } });
  if (!rec) fail(404, 'Conta a receber da parcela não encontrada.');
  const rotulo = rotuloParcela(parcela!.numero, p.quantidadeParcelas);
  await basePrisma.$transaction([
    basePrisma.financialReceivable.update({
      where: { id: rec!.id },
      data: { status: 'RECEBIDA', dataRecebimento: d.dataPagamento, formaRecebimento: FORMA_RECEBIMENTO_BAIXA[d.formaPagamento] },
    }),
    basePrisma.parcelamentoParcela.update({
      where: { id: parcela!.id },
      data: { valorPago: d.valorPago, formaPagamento: d.formaPagamento, contaOrigem: d.contaOrigem, observacaoPagamento: d.observacaoPagamento },
    }),
    basePrisma.financialAudit.create({
      data: {
        receivableId: rec!.id, action: 'STATUS_CHANGE', previousStatus: rec!.status, newStatus: 'RECEBIDA', user: ctx.userName,
        changes: `Pagamento da parcela ${rotulo} do pagamento ${codigoParcelamento(p.numero)} registrado em ${diaBr(d.dataPagamento)}: ${brl(d.valorPago)} via ${formaLabel(d.formaPagamento)}${d.contaOrigem ? ` (conta: ${d.contaOrigem})` : ''}.${d.observacaoPagamento ? ` Obs.: ${d.observacaoPagamento.slice(0, 500)}` : ''}`,
      },
    }),
  ]);
  await syncFromReceivable(rec!.id, ctx);
  return getParcelamento(ctx.companyId, id);
}

/**
 * Edita os dados de uma parcela JÁ PAGA (somente administrador): data, valor pago,
 * forma, conta de origem e observação. O status não muda (a parcela continua paga e a
 * conta a receber continua Recebida). Os valores anteriores ficam no histórico
 * (dadosAnteriores/dadosNovos) e na auditoria da conta a receber.
 */
export async function editarPagamentoParcela(ctx: Ctx, id: string, parcelaId: string, body: DadosPagamentoInput & { motivo?: string | null }) {
  exigirAdmin(ctx, 'editar um pagamento já pago');
  const p = await findParcelamento(ctx.companyId, id);
  const parcela = p.parcelas.find(x => x.id === parcelaId);
  if (!parcela) fail(404, 'Parcela não encontrada.');
  if (parcela!.status !== 'PAGO') fail(400, 'Só é possível editar o pagamento de uma parcela paga. Para pagar, use "Registrar pagamento".');

  const atual: DadosPagamento = {
    dataPagamento: parcela!.dataPagamento || parcela!.receivable?.dataRecebimento || new Date(),
    valorPago: parcela!.valorPago ?? parcela!.valor,
    formaPagamento: (isFormaPagamento(parcela!.formaPagamento) ? parcela!.formaPagamento : formaPadraoDaModalidade(p.modalidade)) as FormaPagamento,
    contaOrigem: parcela!.contaOrigem,
    observacaoPagamento: parcela!.observacaoPagamento,
  };
  // Campos não enviados mantêm o valor atual
  const novo = validarDadosPagamento({
    dataPagamento: body.dataPagamento ?? dateOnly(atual.dataPagamento),
    valorPago: body.valorPago ?? atual.valorPago,
    formaPagamento: body.formaPagamento ?? atual.formaPagamento,
    contaOrigem: body.contaOrigem !== undefined ? body.contaOrigem : atual.contaOrigem,
    observacao: body.observacao !== undefined ? body.observacao : atual.observacaoPagamento,
  }, { valor: atual.valorPago, forma: atual.formaPagamento });
  const motivo = (body.motivo || '').trim().slice(0, 500);

  // Como era exibido antes (registros antigos sem forma/valor usam a modalidade e o valor da parcela)
  const antes = snapshotPagamento(atual);
  const depois = snapshotPagamento(novo);
  const mudancas: string[] = [];
  if (antes.dataPagamento !== depois.dataPagamento) mudancas.push(`data: ${diaBr(antes.dataPagamento)} → ${diaBr(depois.dataPagamento)}`);
  if (toCents(antes.valorPago ?? 0) !== toCents(depois.valorPago ?? 0)) mudancas.push(`valor pago: ${brl(antes.valorPago ?? 0)} → ${brl(depois.valorPago ?? 0)}`);
  if ((antes.formaPagamento || null) !== depois.formaPagamento) mudancas.push(`forma: ${formaLabel(antes.formaPagamento)} → ${formaLabel(depois.formaPagamento)}`);
  if ((antes.contaOrigem || null) !== depois.contaOrigem) mudancas.push(`conta de origem: ${antes.contaOrigem || '—'} → ${depois.contaOrigem || '—'}`);
  if ((antes.observacao || null) !== depois.observacao) mudancas.push('observação');
  if (!mudancas.length) return getParcelamento(ctx.companyId, id);

  const rotulo = rotuloParcela(parcela!.numero, p.quantidadeParcelas);
  const descricao = `Pagamento da parcela ${rotulo} editado (parcela já paga): ${mudancas.join('; ')}.${motivo ? ` Motivo: ${motivo}` : ''}`;
  await basePrisma.$transaction(async tx => {
    await tx.parcelamentoParcela.update({
      where: { id: parcela!.id },
      data: {
        dataPagamento: novo.dataPagamento, valorPago: novo.valorPago, formaPagamento: novo.formaPagamento,
        contaOrigem: novo.contaOrigem, observacaoPagamento: novo.observacaoPagamento,
      },
    });
    if (parcela!.receivableId) {
      const rec = await tx.financialReceivable.findFirst({ where: { id: parcela!.receivableId, companyId: ctx.companyId }, select: { id: true, status: true } });
      if (rec) {
        // Só data e forma de recebimento: o status (Recebida) e o valor da conta não mudam
        await tx.financialReceivable.update({
          where: { id: rec.id },
          data: { dataRecebimento: novo.dataPagamento, formaRecebimento: FORMA_RECEBIMENTO_BAIXA[novo.formaPagamento] },
        });
        await tx.financialAudit.create({
          data: { receivableId: rec.id, action: 'UPDATE', previousStatus: rec.status, newStatus: rec.status, user: ctx.userName, changes: `${descricao} (pagamento ${codigoParcelamento(p.numero)})` },
        });
      }
    }
    await tx.parcelamentoHistorico.create({
      data: {
        parcelamentoId: id, acao: 'PAGAMENTO_EDITADO', usuarioId: ctx.userId || null, usuarioNome: ctx.userName, descricao,
        dadosAnteriores: { parcela: parcela!.numero, ...antes } as Prisma.InputJsonValue,
        dadosNovos: { parcela: parcela!.numero, ...depois, ...(motivo ? { motivo } : {}) } as Prisma.InputJsonValue,
      },
    });
  });
  return getParcelamento(ctx.companyId, id);
}

// --------------------------------------------------------------------------
// Edição e cancelamento
// --------------------------------------------------------------------------

export interface EditarInput {
  modalidade?: string;
  modalidadeDescricao?: string | null;
  observacoes?: string | null;
  vencimentos?: { parcelaId: string; vencimento: string }[];
}

/**
 * Edição do pagamento ativo (ou concluído, só pelo administrador): modalidade,
 * observações e vencimento das parcelas em aberto. O status não muda. Orçamentos, quantidade e valores não mudam
 * (para isso: cancelar e criar outro parcelamento).
 */
export async function editarParcelamento(ctx: Ctx, id: string, input: EditarInput) {
  const p = await findParcelamento(ctx.companyId, id);
  if (p.status === 'CANCELADO') fail(400, 'Pagamento cancelado não pode ser editado.');
  if (p.status === 'CONCLUIDO') exigirAdmin(ctx, 'editar um pagamento já pago (concluído)');
  const mudancas: string[] = [];
  const data: Prisma.ParcelamentoUpdateInput = {};

  let modalidade = p.modalidade as Modalidade;
  if (input.modalidade !== undefined && input.modalidade !== p.modalidade) {
    if (!isModalidade(input.modalidade)) fail(400, 'Modalidade inválida.');
    modalidade = input.modalidade as Modalidade;
    data.modalidade = modalidade;
    mudancas.push(`modalidade: ${MODALIDADES[p.modalidade as Modalidade]} → ${MODALIDADES[modalidade]}`);
  }
  if (input.modalidadeDescricao !== undefined || data.modalidade) {
    const desc = modalidade === 'OUTRO' ? (input.modalidadeDescricao ?? p.modalidadeDescricao ?? '').trim().slice(0, 120) || null : null;
    if (desc !== p.modalidadeDescricao) { data.modalidadeDescricao = desc; if (!data.modalidade) mudancas.push('descrição da modalidade'); }
  }
  if (input.observacoes !== undefined) {
    const obs = (input.observacoes || '').trim() || null;
    if (obs !== p.observacoes) { data.observacoes = obs; mudancas.push('observações'); }
  }

  const novasDatas: { parcela: typeof p.parcelas[number]; data: Date }[] = [];
  for (const v of input.vencimentos || []) {
    const parcela = p.parcelas.find(x => x.id === v.parcelaId);
    if (!parcela) fail(404, 'Parcela não encontrada.');
    const d = parseDueDate(v.vencimento);
    if (!d) fail(400, `Vencimento inválido na parcela ${parcela!.numero}.`);
    if (dateOnly(d!) === dateOnly(parcela!.vencimento)) continue;
    if (parcela!.status !== 'AGUARDANDO') fail(400, `A parcela ${parcela!.numero} não está em aberto: o vencimento não pode ser alterado.`);
    novasDatas.push({ parcela: parcela!, data: d! });
    mudancas.push(`vencimento da parcela ${parcela!.numero}: ${dateOnly(parcela!.vencimento).split('-').reverse().join('/')} → ${dateOnly(d!).split('-').reverse().join('/')}`);
  }
  if (!mudancas.length) return getParcelamento(ctx.companyId, id);

  await basePrisma.$transaction(async tx => {
    await tx.parcelamento.update({ where: { id }, data });
    for (const { parcela, data: d } of novasDatas) {
      await tx.parcelamentoParcela.update({ where: { id: parcela.id }, data: { vencimento: d } });
      if (parcela.receivableId) await tx.financialReceivable.update({ where: { id: parcela.receivableId }, data: { vencimento: d } });
    }
    if (data.modalidade) {
      const ids = p.parcelas.filter(x => x.status === 'AGUARDANDO' && x.receivableId).map(x => x.receivableId!);
      if (ids.length) await tx.financialReceivable.updateMany({ where: { id: { in: ids } }, data: { formaRecebimento: FORMA_RECEBIMENTO[modalidade] } });
    }
    await tx.parcelamentoHistorico.create({
      data: {
        parcelamentoId: id, acao: 'EDITADO', usuarioId: ctx.userId || null, usuarioNome: ctx.userName,
        descricao: `Alterado${p.status === 'CONCLUIDO' ? ' (pagamento concluído)' : ''}: ${mudancas.join('; ')}.`,
        dadosAnteriores: {
          modalidade: p.modalidade, modalidadeDescricao: p.modalidadeDescricao, observacoes: p.observacoes,
          ...(novasDatas.length ? { vencimentos: novasDatas.map(n => ({ parcela: n.parcela.numero, vencimento: dateOnly(n.parcela.vencimento) })) } : {}),
        } as Prisma.InputJsonValue,
        dadosNovos: {
          modalidade: data.modalidade ?? p.modalidade,
          modalidadeDescricao: data.modalidadeDescricao !== undefined ? data.modalidadeDescricao : p.modalidadeDescricao,
          observacoes: data.observacoes !== undefined ? data.observacoes : p.observacoes,
          ...(novasDatas.length ? { vencimentos: novasDatas.map(n => ({ parcela: n.parcela.numero, vencimento: dateOnly(n.data) })) } : {}),
        } as Prisma.InputJsonValue,
      },
    });
  });
  return getParcelamento(ctx.companyId, id);
}

const OPEN_RECEIVABLE_STATUSES = ['PENDENTE', 'VENCIDA', 'EM ANÁLISE', 'ATRASADA', 'APROVADA'];

/**
 * Cancela o parcelamento: mantém o registro, as parcelas pagas e o histórico;
 * cancela as contas a receber em aberto e libera os orçamentos para outro parcelamento.
 */
export async function cancelarParcelamento(ctx: Ctx, id: string, motivo: string) {
  const m = (motivo || '').trim();
  if (m.length < 3) fail(400, 'Informe o motivo do cancelamento.');
  const p = await findParcelamento(ctx.companyId, id);
  if (p.status === 'CANCELADO') fail(400, 'Este pagamento já está cancelado.');
  const codigo = codigoParcelamento(p.numero);

  await basePrisma.$transaction(async tx => {
    let canceladas = 0;
    for (const parcela of p.parcelas) {
      if (parcela.status === 'PAGO') continue;
      await tx.parcelamentoParcela.update({ where: { id: parcela.id }, data: { status: 'CANCELADO' } });
      if (parcela.receivableId) {
        const rec = await tx.financialReceivable.findUnique({ where: { id: parcela.receivableId }, select: { status: true } });
        if (rec && OPEN_RECEIVABLE_STATUSES.includes(rec.status)) {
          await tx.financialReceivable.update({ where: { id: parcela.receivableId }, data: { status: 'CANCELADA' } });
          await tx.financialAudit.create({
            data: { receivableId: parcela.receivableId, action: 'STATUS_CHANGE', previousStatus: rec.status, newStatus: 'CANCELADA', user: ctx.userName, changes: `Pagamento ${codigo} cancelado. Motivo: ${m}` },
          });
          canceladas++;
        }
      }
    }
    await tx.parcelamentoOrcamento.updateMany({ where: { parcelamentoId: id }, data: { quoteAtivoId: null } });
    await tx.parcelamento.update({
      where: { id },
      data: { status: 'CANCELADO', canceladoEm: new Date(), canceladoPorNome: ctx.userName, motivoCancelamento: m },
    });
    const pagas = p.parcelas.filter(x => x.status === 'PAGO').length;
    await tx.parcelamentoHistorico.create({
      data: {
        parcelamentoId: id, acao: 'CANCELADO', usuarioId: ctx.userId || null, usuarioNome: ctx.userName,
        descricao: `Pagamento cancelado. Motivo: ${m}. ${canceladas} conta(s) a receber em aberto cancelada(s)${pagas ? `; ${pagas} parcela(s) já paga(s) mantida(s)` : ''}. Orçamentos liberados.`,
      },
    });
    await tx.quoteHistory.createMany({
      data: p.orcamentos.map(o => ({
        quoteId: o.quoteId, companyId: ctx.companyId, userId: ctx.userId || null, userName: ctx.userName,
        action: 'PARCELAMENTO_CANCELADO',
        description: `Pagamento ${codigo} cancelado (${m}). O orçamento foi liberado para novo pagamento.`,
      })),
    });
  });
  return getParcelamento(ctx.companyId, id);
}

// --------------------------------------------------------------------------
// Boletos das parcelas
// --------------------------------------------------------------------------

/** Envia ou substitui o boleto (PDF) de uma parcela. */
export async function enviarBoleto(ctx: Ctx, id: string, parcelaId: string, file: ArquivoBoleto | undefined) {
  if (!file) fail(400, 'Selecione o arquivo PDF do boleto.');
  assertBoletoPdf(file!);
  const p = await findParcelamento(ctx.companyId, id);
  if (p.status === 'CANCELADO') fail(400, 'Pagamento cancelado.');
  if (p.modalidade !== 'BOLETO') fail(400, 'Boletos só podem ser anexados na modalidade Boleto bancário.');
  const parcela = p.parcelas.find(x => x.id === parcelaId);
  if (!parcela) fail(404, 'Parcela não encontrada.');
  if (parcela!.status === 'CANCELADO') fail(400, 'Parcela cancelada.');
  const anterior = await basePrisma.parcelamentoAnexo.findFirst({ where: { parcelaAtivaId: parcelaId, tipo: 'BOLETO' } });

  const up = await storage.upload(file!, p.clientId, pastaParcelamento(p.id));
  try {
    await basePrisma.$transaction(async tx => {
      if (anterior) {
        await tx.parcelamentoAnexo.update({ where: { id: anterior.id }, data: { parcelaAtivaId: null, removidoEm: new Date(), removidoPor: ctx.userName } });
      }
      await tx.parcelamentoAnexo.create({
        data: {
          parcelamentoId: id, parcelaId, parcelaAtivaId: parcelaId, nomeOriginal: file!.originalname,
          arquivo: up.key, bucket: up.bucket, contentType: up.contentType, tamanho: up.size, etag: up.etag || null, usuarioUpload: ctx.userName,
        },
      });
      await tx.parcelamentoHistorico.create({
        data: {
          parcelamentoId: id, acao: anterior ? 'BOLETO_SUBSTITUIDO' : 'BOLETO_ANEXADO', usuarioId: ctx.userId || null, usuarioNome: ctx.userName,
          descricao: anterior
            ? `Boleto da parcela ${parcela!.numero} substituído: ${anterior.nomeOriginal} → ${file!.originalname}.`
            : `Boleto anexado à parcela ${parcela!.numero}: ${file!.originalname}.`,
        },
      });
    });
  } catch (e) {
    await storage.remove(up.key).catch(() => undefined);
    throw e;
  }
  // O arquivo substituído sai do armazenamento (o registro fica no histórico)
  if (anterior) await storage.remove(anterior.arquivo).catch(err => console.error(`[Pagamento] Falha ao remover boleto substituído ${anterior.arquivo}:`, err?.message || err));
  return getParcelamento(ctx.companyId, id);
}

export async function excluirBoleto(ctx: Ctx, id: string, parcelaId: string) {
  const p = await findParcelamento(ctx.companyId, id);
  const parcela = p.parcelas.find(x => x.id === parcelaId);
  if (!parcela) fail(404, 'Parcela não encontrada.');
  const anexo = await basePrisma.parcelamentoAnexo.findFirst({ where: { parcelaAtivaId: parcelaId, parcelamentoId: id, tipo: 'BOLETO' } });
  if (!anexo) fail(404, 'Esta parcela não tem boleto.');
  await basePrisma.$transaction([
    basePrisma.parcelamentoAnexo.update({ where: { id: anexo!.id }, data: { parcelaAtivaId: null, removidoEm: new Date(), removidoPor: ctx.userName } }),
    basePrisma.parcelamentoHistorico.create({
      data: { parcelamentoId: id, acao: 'BOLETO_EXCLUIDO', usuarioId: ctx.userId || null, usuarioNome: ctx.userName, descricao: `Boleto da parcela ${parcela!.numero} excluído: ${anexo!.nomeOriginal}.` },
    }),
  ]);
  await storage.remove(anexo!.arquivo).catch(err => console.error(`[Pagamento] Falha ao remover boleto ${anexo!.arquivo}:`, err?.message || err));
  return getParcelamento(ctx.companyId, id);
}

// --------------------------------------------------------------------------
// Comprovantes de pagamento das parcelas
// --------------------------------------------------------------------------

/** Confere os comprovantes (PDF/JPG/PNG/WEBP pelo conteúdo, até 10 MB) e fixa o tipo real. */
export function assertComprovantes(files: ArquivoBoleto[]) {
  if (!files.length) fail(400, 'Selecione ao menos um comprovante (PDF ou imagem).');
  if (files.length > COMPROVANTE_MAX_ARQUIVOS) fail(400, `Envie no máximo ${COMPROVANTE_MAX_ARQUIVOS} comprovantes por vez.`);
  return files.map(f => {
    if (f.size > COMPROVANTE_MAX_BYTES) fail(400, `O comprovante "${f.originalname}" passa de 10 MB.`, 'COMPROVANTE_TAMANHO');
    const tipo = tipoComprovante(f.buffer);
    if (!tipo) fail(400, `O comprovante "${f.originalname}" deve ser PDF, JPG, PNG ou WEBP.`, 'COMPROVANTE_TIPO');
    return { ...f, mimetype: tipo! };
  });
}

/** Carrega o pagamento e a parcela que vão receber/alterar comprovantes. */
async function parcelaParaComprovante(ctx: Ctx, id: string, parcelaId: string) {
  const p = await findParcelamento(ctx.companyId, id);
  const parcela = p.parcelas.find(x => x.id === parcelaId);
  if (!parcela) fail(404, 'Parcela não encontrada.');
  if (parcela!.status === 'CANCELADO') fail(400, 'Parcela cancelada: não recebe comprovantes.');
  if (p.status === 'CANCELADO' && parcela!.status !== 'PAGO') fail(400, 'Pagamento cancelado.');
  return { p, parcela: parcela! };
}

async function comprovanteAtivo(id: string, parcelaId: string, anexoId: string) {
  const anexo = await basePrisma.parcelamentoAnexo.findFirst({ where: { id: anexoId, parcelamentoId: id, parcelaId, tipo: 'COMPROVANTE', removidoEm: null } });
  if (!anexo) fail(404, 'Comprovante não encontrado.');
  return anexo!;
}

/** Envia os arquivos e devolve os enviados; se um falhar, apaga os já enviados. */
async function enviarArquivos(files: ArquivoBoleto[], clientId: string, pasta: string) {
  const enviados: { file: ArquivoBoleto; up: Awaited<ReturnType<ParcelamentoStorage['upload']>> }[] = [];
  try {
    for (const file of files) enviados.push({ file, up: await storage.upload(file, clientId, pasta, 'comprovantes') });
  } catch (e) {
    for (const { up } of enviados) await storage.remove(up.key).catch(() => undefined);
    throw e;
  }
  return enviados;
}

/** Inclui um ou mais comprovantes na parcela (Contas a Receber ou administrador). */
export async function enviarComprovantes(ctx: Ctx, id: string, parcelaId: string, files: ArquivoBoleto[]) {
  const validos = assertComprovantes(files);
  const { p, parcela } = await parcelaParaComprovante(ctx, id, parcelaId);
  const enviados = await enviarArquivos(validos, p.clientId, pastaParcelamento(p.id));
  try {
    await basePrisma.$transaction(async tx => {
      for (const { file, up } of enviados) {
        await tx.parcelamentoAnexo.create({
          data: {
            tipo: 'COMPROVANTE', parcelamentoId: id, parcelaId, parcelaAtivaId: null, nomeOriginal: file.originalname,
            arquivo: up.key, bucket: up.bucket, contentType: up.contentType, tamanho: up.size, etag: up.etag || null, usuarioUpload: ctx.userName,
          },
        });
      }
      await tx.parcelamentoHistorico.create({
        data: {
          parcelamentoId: id, acao: 'COMPROVANTE_ANEXADO', usuarioId: ctx.userId || null, usuarioNome: ctx.userName,
          descricao: `Comprovante${enviados.length > 1 ? 's' : ''} anexado${enviados.length > 1 ? 's' : ''} à parcela ${rotuloParcela(parcela.numero, p.quantidadeParcelas)}: ${enviados.map(e => e.file.originalname).join(', ')}.`,
          dadosNovos: { parcela: parcela.numero, comprovantes: enviados.map(e => e.file.originalname) } as Prisma.InputJsonValue,
        },
      });
    });
  } catch (e) {
    for (const { up } of enviados) await storage.remove(up.key).catch(() => undefined);
    throw e;
  }
  return getParcelamento(ctx.companyId, id);
}

/**
 * Substitui um comprovante. O anterior sai da lista, mas o arquivo e o registro são
 * mantidos (auditoria). Em parcela paga, só o administrador substitui.
 */
export async function substituirComprovante(ctx: Ctx, id: string, parcelaId: string, anexoId: string, file: ArquivoBoleto | undefined) {
  if (!file) fail(400, 'Selecione o novo comprovante.');
  const [valido] = assertComprovantes([file!]);
  const { p, parcela } = await parcelaParaComprovante(ctx, id, parcelaId);
  if (parcela.status === 'PAGO') exigirAdmin(ctx, 'substituir comprovante de parcela já paga');
  const anterior = await comprovanteAtivo(id, parcelaId, anexoId);
  const [{ up }] = await enviarArquivos([valido], p.clientId, pastaParcelamento(p.id));
  try {
    await basePrisma.$transaction(async tx => {
      await tx.parcelamentoAnexo.update({ where: { id: anterior.id }, data: { removidoEm: new Date(), removidoPor: ctx.userName } });
      await tx.parcelamentoAnexo.create({
        data: {
          tipo: 'COMPROVANTE', parcelamentoId: id, parcelaId, parcelaAtivaId: null, nomeOriginal: valido.originalname,
          arquivo: up.key, bucket: up.bucket, contentType: up.contentType, tamanho: up.size, etag: up.etag || null, usuarioUpload: ctx.userName,
        },
      });
      await tx.parcelamentoHistorico.create({
        data: {
          parcelamentoId: id, acao: 'COMPROVANTE_SUBSTITUIDO', usuarioId: ctx.userId || null, usuarioNome: ctx.userName,
          descricao: `Comprovante da parcela ${rotuloParcela(parcela.numero, p.quantidadeParcelas)} substituído: ${anterior.nomeOriginal} → ${valido.originalname}. O arquivo anterior foi mantido.`,
          dadosAnteriores: { parcela: parcela.numero, comprovante: anterior.nomeOriginal, anexoId: anterior.id } as Prisma.InputJsonValue,
          dadosNovos: { parcela: parcela.numero, comprovante: valido.originalname } as Prisma.InputJsonValue,
        },
      });
    });
  } catch (e) {
    await storage.remove(up.key).catch(() => undefined);
    throw e;
  }
  return getParcelamento(ctx.companyId, id);
}

/** Exclui um comprovante da lista (o arquivo é mantido para auditoria). Em parcela paga, só o administrador. */
export async function excluirComprovante(ctx: Ctx, id: string, parcelaId: string, anexoId: string) {
  const { p, parcela } = await parcelaParaComprovante(ctx, id, parcelaId);
  if (parcela.status === 'PAGO') exigirAdmin(ctx, 'excluir comprovante de parcela já paga');
  const anexo = await comprovanteAtivo(id, parcelaId, anexoId);
  await basePrisma.$transaction([
    basePrisma.parcelamentoAnexo.update({ where: { id: anexo.id }, data: { removidoEm: new Date(), removidoPor: ctx.userName } }),
    basePrisma.parcelamentoHistorico.create({
      data: {
        parcelamentoId: id, acao: 'COMPROVANTE_EXCLUIDO', usuarioId: ctx.userId || null, usuarioNome: ctx.userName,
        descricao: `Comprovante da parcela ${rotuloParcela(parcela.numero, p.quantidadeParcelas)} excluído: ${anexo.nomeOriginal}. O arquivo foi mantido para auditoria.`,
        dadosAnteriores: { parcela: parcela.numero, comprovante: anexo.nomeOriginal, anexoId: anexo.id } as Prisma.InputJsonValue,
      },
    }),
  ]);
  return getParcelamento(ctx.companyId, id);
}

/** Link temporário de um comprovante (atual ou já substituído/excluído, para consulta). */
export async function comprovanteUrlAdmin(companyId: string, id: string, parcelaId: string, anexoId: string) {
  const anexo = await basePrisma.parcelamentoAnexo.findFirst({
    where: { id: anexoId, parcelaId, parcelamentoId: id, tipo: 'COMPROVANTE', parcelamento: { companyId } },
  });
  if (!anexo) fail(404, 'Comprovante não encontrado.');
  const url = await storage.downloadUrl(anexo!.arquivo, anexo!.bucket);
  return { url, nome: anexo!.nomeOriginal, contentType: anexo!.contentType };
}

/** Link temporário do boleto atual da parcela, com o escopo já conferido. */
async function boletoUrl(where: Prisma.ParcelamentoAnexoWhereInput) {
  const anexo = await basePrisma.parcelamentoAnexo.findFirst({ where: { ...where, tipo: 'BOLETO', parcelaAtivaId: { not: null } } });
  if (!anexo) fail(404, 'Boleto não encontrado.');
  const url = await storage.downloadUrl(anexo!.arquivo, anexo!.bucket);
  return { url, nome: anexo!.nomeOriginal, anexoId: anexo!.id };
}

export const boletoUrlAdmin = (companyId: string, id: string, parcelaId: string) =>
  boletoUrl({ parcelaId, parcelamentoId: id, parcelamento: { companyId } });

// --------------------------------------------------------------------------
// Portal do Cliente (somente leitura, escopo oficina + cliente)
// --------------------------------------------------------------------------

export async function listParcelamentosPortal(scope: { companyId: string; clientId: string }) {
  const rows = await basePrisma.parcelamento.findMany({
    where: { companyId: scope.companyId, clientId: scope.clientId, status: { not: 'CANCELADO' } },
    include: detalheInclude,
    orderBy: { createdAt: 'desc' },
  });
  const today = todaySaoPaulo();
  const parcelamentos = rows.map(p => serializeParcelamento(p, { portal: true, today }));
  const soma = (f: (x: typeof parcelamentos[number]) => number) => round2(parcelamentos.reduce((s, x) => s + f(x), 0));
  const empresa = parcelamentos.length
    ? await basePrisma.company.findUnique({ where: { id: scope.companyId }, select: EMPRESA_PDF_SELECT })
    : null;
  return {
    parcelamentos,
    empresa,
    resumo: {
      quantidade: parcelamentos.length,
      ativos: parcelamentos.filter(p => p.status === 'ATIVO').length,
      valorTotal: soma(p => p.valorTotal),
      valorPago: soma(p => p.resumo.valorPago),
      valorEmAberto: soma(p => p.resumo.valorEmAberto),
      valorVencido: soma(p => p.resumo.valorVencido),
    },
  };
}

export const boletoUrlPortal = (scope: { companyId: string; clientId: string }, id: string, parcelaId: string) =>
  boletoUrl({ parcelaId, parcelamentoId: id, parcelamento: { companyId: scope.companyId, clientId: scope.clientId, status: { not: 'CANCELADO' } } });
