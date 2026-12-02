import type { EnvioAbastecimento, EnvioArquivo, EnvioInspecao } from '../api/types';
import type { Rascunho } from './checklist';

/**
 * Fila de envio (outbox) do aparelho.
 *
 * Sem conexão, checklists, abastecimentos e fotos ficam aqui e são enviados
 * sozinhos quando a conexão volta. Cada item usa o id do registro como chave de
 * idempotência: reenviar nunca duplica no servidor. Fotos só saem depois do
 * registro a que pertencem. Erro de conexão ou do servidor (5xx) tenta de novo
 * mais tarde; recusa definitiva (4xx) fica marcada para o motorista ver.
 */

export type TipoItemFila = 'INSPECAO' | 'ABASTECIMENTO' | 'ARQUIVO';

interface Base {
  /** Id do registro = chave de idempotência. */
  id: string;
  /** Motorista (ou administrador + cliente) que criou: só a sessão dele envia. */
  dono: string;
  criadoEm: string;
  descricao: string;
  tentativas: number;
  proximaEm: number;
  estado: 'PENDENTE' | 'FALHOU';
  erro?: string;
}

export type ItemFila =
  | (Base & { tipo: 'INSPECAO'; payload: EnvioInspecao; rascunho?: Rascunho })
  | (Base & { tipo: 'ABASTECIMENTO'; payload: EnvioAbastecimento })
  | (Base & { tipo: 'ARQUIVO'; payload: EnvioArquivo; /** registro que precisa ser enviado antes */ dependeDe: string });

export type NovoItem =
  | { tipo: 'INSPECAO'; id: string; dono: string; descricao: string; payload: EnvioInspecao; rascunho?: Rascunho }
  | { tipo: 'ABASTECIMENTO'; id: string; dono: string; descricao: string; payload: EnvioAbastecimento }
  | { tipo: 'ARQUIVO'; id: string; dono: string; descricao: string; payload: EnvioArquivo; dependeDe: string };

export interface Armazenamento {
  ler(): Promise<ItemFila[]>;
  gravar(itens: ItemFila[]): Promise<void>;
}

/** Erro devolvido pelo envio (compatível com ApiError). */
export interface ErroEnvio { status: number; message: string; code?: string }

export type Classificacao = 'SUCESSO' | 'TENTAR_DEPOIS' | 'SEM_CONEXAO' | 'SESSAO' | 'RECUSADO';

const SESSAO = new Set(['TOKEN_REVOKED', 'REFRESH_INVALID', 'INVALID_TOKEN', 'NO_SESSION', 'NO_TOKEN', 'TOKEN_EXPIRED',
  'APP_ACCESS_BLOCKED', 'APP_ACCESS_MISSING', 'DRIVER_INACTIVE', 'CLIENT_BLOCKED', 'ADMIN_REVOKED']);

export function classificar(e: unknown): Classificacao {
  const err = e as Partial<ErroEnvio> | undefined;
  if (!err || typeof err.status !== 'number') return 'TENTAR_DEPOIS';
  if (err.status === 0) return 'SEM_CONEXAO';
  if (err.status === 401 || (err.status === 403 && err.code && SESSAO.has(err.code))) return 'SESSAO';
  if (err.status === 408 || err.status === 429 || err.status >= 500) return 'TENTAR_DEPOIS';
  return 'RECUSADO';
}

/** Espera entre tentativas: 15 s, 30 s, 1 min… até 30 min. */
export const espera = (tentativas: number) => Math.min(15_000 * 2 ** Math.max(tentativas - 1, 0), 30 * 60_000);

export async function enfileirar(store: Armazenamento, novos: NovoItem[], agora = Date.now()) {
  // Um item recusado é substituído quando o motorista corrige e envia de novo
  const novosIds = new Set(novos.map(n => n.id));
  const itens = (await store.ler()).filter(i => !(i.estado === 'FALHOU' && novosIds.has(i.id)));
  const ids = new Set(itens.map(i => i.id));
  const criados = novos
    .filter(n => !ids.has(n.id)) // mesmo registro pendente duas vezes: mantém o primeiro (idempotente)
    .map((n, k) => ({ ...n, criadoEm: new Date(agora + k).toISOString(), tentativas: 0, proximaEm: 0, estado: 'PENDENTE' }) as ItemFila);
  await store.gravar([...itens, ...criados]);
  return criados.length;
}

export async function remover(store: Armazenamento, id: string) {
  const itens = await store.ler();
  const fora = itens.filter(i => i.id === id || (i.tipo === 'ARQUIVO' && i.dependeDe === id));
  await store.gravar(itens.filter(i => !fora.includes(i)));
  return fora;
}

/** Recoloca os itens que falharam na fila (o motorista pediu para tentar de novo). */
export async function reabrir(store: Armazenamento, dono: string) {
  const itens = await store.ler();
  await store.gravar(itens.map(i => (i.dono === dono && i.estado === 'FALHOU' ? { ...i, estado: 'PENDENTE', erro: undefined, proximaEm: 0 } : i)));
}

export interface Processamento {
  enviados: ItemFila[];
  recusados: ItemFila[];
  semConexao: boolean;
  sessaoEncerrada: boolean;
}

/**
 * Envia, em ordem, os itens pendentes do dono. Para no primeiro erro de
 * conexão (o resto também falharia) ou de sessão (espera novo login).
 */
export async function processar(
  store: Armazenamento,
  dono: string,
  enviar: (item: ItemFila) => Promise<void>,
  agora: () => number = Date.now,
): Promise<Processamento> {
  const r: Processamento = { enviados: [], recusados: [], semConexao: false, sessaoEncerrada: false };
  const ordem = (await store.ler()).filter(i => i.dono === dono).sort((a, b) => a.criadoEm.localeCompare(b.criadoEm));

  for (const alvo of ordem) {
    // Estado atual (outro passo pode ter removido ou marcado)
    const itens = await store.ler();
    const item = itens.find(i => i.id === alvo.id);
    if (!item || item.estado !== 'PENDENTE' || item.proximaEm > agora()) continue;
    if (item.tipo === 'ARQUIVO') {
      const pai = itens.find(i => i.id === item.dependeDe);
      if (pai?.estado === 'FALHOU') {
        await atualizar(store, item.id, { estado: 'FALHOU', erro: 'O registro desta foto não foi aceito pelo servidor.' });
        r.recusados.push(item);
        continue;
      }
      if (pai) continue; // registro ainda não enviado
    }
    try {
      await enviar(item);
      await store.gravar((await store.ler()).filter(i => i.id !== item.id));
      r.enviados.push(item);
    } catch (e) {
      const c = classificar(e);
      if (c === 'SEM_CONEXAO') {
        await atualizar(store, item.id, { tentativas: item.tentativas + 1, proximaEm: 0 });
        r.semConexao = true;
        break;
      }
      if (c === 'SESSAO') { r.sessaoEncerrada = true; break; }
      if (c === 'TENTAR_DEPOIS') {
        await atualizar(store, item.id, { tentativas: item.tentativas + 1, proximaEm: agora() + espera(item.tentativas + 1) });
        continue;
      }
      await atualizar(store, item.id, { estado: 'FALHOU', erro: (e as ErroEnvio).message || 'Envio recusado pelo servidor.' });
      r.recusados.push(item);
    }
  }
  return r;
}

async function atualizar(store: Armazenamento, id: string, dados: Partial<Base>) {
  const itens = await store.ler();
  await store.gravar(itens.map(i => (i.id === id ? ({ ...i, ...dados } as ItemFila) : i)));
}

/** Resumo para a interface. */
export function resumoFila(itens: ItemFila[], dono: string | null) {
  const meus = dono ? itens.filter(i => i.dono === dono) : [];
  return {
    itens: meus,
    pendentes: meus.filter(i => i.estado === 'PENDENTE').length,
    falhas: meus.filter(i => i.estado === 'FALHOU').length,
  };
}
