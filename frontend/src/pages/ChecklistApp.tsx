import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, Loader2, Plus, Save, Trash2, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../services/api';
import { handleApiError } from '../utils/toast.helper';

/**
 * App Motorista — configuração do checklist pré-viagem e falhas abertas.
 * A gravidade e o "impeditivo" de cada item são definidos aqui pelo
 * administrador; o motorista só responde OK / NÃO OK / Não se aplica.
 */

type Gravidade = 'CRITICA' | 'ALTA' | 'MEDIA' | 'BAIXA';

interface Item {
  id?: string;
  chave: string; // identificador local da linha
  categoria: string;
  descricao: string;
  gravidade: Gravidade;
  impeditivo: boolean;
  permiteNa: boolean;
  fotoObrigatoria: boolean;
}

interface Modelo {
  id: string;
  versao: number;
  atualizadoEm: string;
  categorias: Record<string, string>;
  itens: Omit<Item, 'chave'>[];
}

interface Ocorrencia {
  id: string;
  categoriaNome: string;
  item: string;
  observacao: string | null;
  gravidade: Gravidade;
  impeditiva: boolean;
  novaAvaria: boolean;
  createdAt: string;
  vehicle: { placa: string; marca: string; modelo: string };
  client: { nome: string };
  inspecao: { autorNome: string; km: number; tipo: 'PRE_VIAGEM' | 'RETORNO' };
}

const GRAVIDADES: { valor: Gravidade; rotulo: string; tom: string }[] = [
  { valor: 'CRITICA', rotulo: 'Crítica', tom: 'bg-rose-500/10 text-rose-600' },
  { valor: 'ALTA', rotulo: 'Alta', tom: 'bg-orange-500/10 text-orange-600' },
  { valor: 'MEDIA', rotulo: 'Média', tom: 'bg-amber-500/10 text-amber-700' },
  { valor: 'BAIXA', rotulo: 'Baixa', tom: 'bg-sky-500/10 text-sky-700' },
];
const tomGravidade = (g: Gravidade) => GRAVIDADES.find(x => x.valor === g)?.tom || '';
const rotuloGravidade = (g: Gravidade) => GRAVIDADES.find(x => x.valor === g)?.rotulo || g;

let seq = 0;
const novaChave = () => `n${++seq}`;

const campo = 'w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40';
const btnPrimary = 'inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold bg-primary text-primary-foreground hover:bg-primary/90 transition disabled:opacity-50';
const btnSecondary = 'inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold border border-border bg-background hover:bg-muted transition disabled:opacity-50';

export function ChecklistApp() {
  const [aba, setAba] = useState<'PRE_VIAGEM' | 'RETORNO' | 'falhas'>('PRE_VIAGEM');
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground flex items-center gap-2"><ClipboardCheck className="text-primary" /> App Motorista: checklist</h1>
        <p className="text-sm text-muted-foreground mt-1">Itens dos checklists de saída (pré-viagem) e de retorno, e falhas encontradas pelos motoristas.</p>
      </div>
      <div role="tablist" className="inline-flex rounded-xl border border-border bg-card p-1">
        {([['PRE_VIAGEM', 'Pré-viagem'], ['RETORNO', 'Retorno'], ['falhas', 'Falhas abertas']] as const).map(([id, rotulo]) => (
          <button key={id} role="tab" aria-selected={aba === id} onClick={() => setAba(id)}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${aba === id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
            {rotulo}
          </button>
        ))}
      </div>
      {aba === 'falhas' ? <FalhasAbertas /> : <ItensChecklist key={aba} tipo={aba} />}
    </div>
  );
}

function ItensChecklist({ tipo }: { tipo: 'PRE_VIAGEM' | 'RETORNO' }) {
  const [modelo, setModelo] = useState<Modelo | null>(null);
  const [itens, setItens] = useState<Item[]>([]);
  const [alterado, setAlterado] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const aplicar = useCallback((m: Modelo) => {
    setModelo(m);
    setItens(m.itens.map(it => ({ ...it, chave: it.id || novaChave() })));
    setAlterado(false);
  }, []);

  useEffect(() => {
    api.get('/checklist-app/modelo', { params: { tipo } }).then(r => aplicar(r.data)).catch(err => handleApiError(err, 'Não foi possível carregar o checklist.'));
  }, [aplicar, tipo]);

  const porCategoria = useMemo(() => {
    const m: Record<string, Item[]> = {};
    for (const it of itens) (m[it.categoria] ||= []).push(it);
    return m;
  }, [itens]);

  const alterar = (chave: string, dados: Partial<Item>) => {
    setItens(lista => lista.map(it => (it.chave === chave ? { ...it, ...dados } : it)));
    setAlterado(true);
  };
  const remover = (chave: string) => { setItens(lista => lista.filter(it => it.chave !== chave)); setAlterado(true); };
  const adicionar = (categoria: string) => {
    setItens(lista => [...lista, { chave: novaChave(), categoria, descricao: '', gravidade: 'MEDIA', impeditivo: false, permiteNa: false, fotoObrigatoria: true }]);
    setAlterado(true);
  };

  const salvar = async () => {
    if (!modelo) return;
    const vazios = itens.filter(it => it.descricao.trim().length < 2);
    if (vazios.length) { toast.error('Preencha a descrição de todos os itens.'); return; }
    setSalvando(true);
    try {
      const r = await api.put('/checklist-app/modelo', {
        tipo,
        versao: modelo.versao,
        itens: itens.map(it => ({
          id: it.id, categoria: it.categoria, descricao: it.descricao.trim(), gravidade: it.gravidade,
          impeditivo: it.impeditivo, permiteNa: it.permiteNa, fotoObrigatoria: it.fotoObrigatoria,
        })),
      });
      aplicar(r.data);
      toast.success(`Checklist salvo (versão ${r.data.versao}). Os motoristas recebem a nova versão no próximo checklist.`);
    } catch (err) {
      handleApiError(err, 'Não foi possível salvar o checklist.');
    } finally {
      setSalvando(false);
    }
  };

  if (!modelo) return <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 size={16} className="animate-spin" /> Carregando…</p>;

  const impeditivos = itens.filter(it => it.impeditivo).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4">
        <div className="text-sm">
          <p className="font-semibold text-foreground">Versão {modelo.versao} · {itens.length} itens · {impeditivos} impeditivos</p>
          <p className="text-muted-foreground">Item <strong>impeditivo</strong> marcado como NÃO OK reprova a inspeção e bloqueia o caminhão até a falha ser resolvida.</p>
          {tipo === 'RETORNO' && (
            <p className="text-muted-foreground mt-1">No retorno, itens com o <strong>mesmo nome</strong> do pré-viagem são comparados com a saída: NÃO OK que estava OK na saída aparece como <strong>avaria nova</strong>.</p>
          )}
        </div>
        <button type="button" className={btnPrimary} disabled={!alterado || salvando} onClick={salvar}>
          {salvando ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Salvar alterações
        </button>
      </div>

      {Object.entries(modelo.categorias).filter(([codigo]) => tipo === 'PRE_VIAGEM' || (porCategoria[codigo] || []).length > 0 || ['A', 'B', 'D', 'F'].includes(codigo)).map(([codigo, nome]) => (
        <section key={codigo} className="rounded-2xl border border-border bg-card overflow-hidden">
          <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <h2 className="font-bold text-foreground">{codigo}. {nome}</h2>
            <button type="button" className={btnSecondary} onClick={() => adicionar(codigo)}><Plus size={15} /> Adicionar item</button>
          </header>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="text-left">
                  <th className="px-4 py-2 font-semibold">Item</th>
                  <th className="px-2 py-2 font-semibold w-32">Gravidade</th>
                  <th className="px-2 py-2 font-semibold w-24 text-center">Impeditivo</th>
                  <th className="px-2 py-2 font-semibold w-28 text-center">Não se aplica</th>
                  <th className="px-2 py-2 w-12"><span className="sr-only">Remover</span></th>
                </tr>
              </thead>
              <tbody>
                {(porCategoria[codigo] || []).map(it => (
                  <tr key={it.chave} className="border-t border-border/60">
                    <td className="px-4 py-2">
                      <input aria-label="Descrição do item" className={campo} value={it.descricao} maxLength={120}
                        onChange={e => alterar(it.chave, { descricao: e.target.value })} placeholder="Descrição do item" />
                    </td>
                    <td className="px-2 py-2">
                      <select aria-label={`Gravidade de ${it.descricao}`} className={`${campo} font-semibold ${tomGravidade(it.gravidade)}`} value={it.gravidade}
                        onChange={e => alterar(it.chave, { gravidade: e.target.value as Gravidade })}>
                        {GRAVIDADES.map(g => <option key={g.valor} value={g.valor}>{g.rotulo}</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-2 text-center">
                      <input type="checkbox" aria-label={`${it.descricao} é impeditivo`} className="h-4 w-4 accent-rose-600" checked={it.impeditivo}
                        onChange={e => alterar(it.chave, { impeditivo: e.target.checked })} />
                    </td>
                    <td className="px-2 py-2 text-center">
                      <input type="checkbox" aria-label={`${it.descricao} permite não se aplica`} className="h-4 w-4 accent-primary" checked={it.permiteNa}
                        onChange={e => alterar(it.chave, { permiteNa: e.target.checked })} />
                    </td>
                    <td className="px-2 py-2 text-right">
                      <button type="button" aria-label={`Remover ${it.descricao || 'item'}`} onClick={() => remover(it.chave)}
                        className="p-2 rounded-lg text-rose-600 hover:bg-rose-500/10 transition"><Trash2 size={15} /></button>
                    </td>
                  </tr>
                ))}
                {!(porCategoria[codigo] || []).length && (
                  <tr><td colSpan={5} className="px-4 py-4 text-muted-foreground">Nenhum item nesta categoria.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      {alterado && (
        <div className="sticky bottom-4 flex justify-end">
          <button type="button" className={`${btnPrimary} shadow-lg`} disabled={salvando} onClick={salvar}>
            {salvando ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Salvar alterações
          </button>
        </div>
      )}
    </div>
  );
}

function FalhasAbertas() {
  const [lista, setLista] = useState<Ocorrencia[] | null>(null);
  const [resolvendo, setResolvendo] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);

  const carregar = useCallback(() => api.get('/checklist-app/ocorrencias')
    .then(r => setLista(r.data.ocorrencias))
    .catch(err => handleApiError(err, 'Não foi possível carregar as falhas.')), []);

  useEffect(() => { carregar(); }, [carregar]);

  const resolver = async (id: string) => {
    if (texto.trim().length < 3) { toast.error('Descreva o que foi feito.'); return; }
    setEnviando(true);
    try {
      await api.put(`/checklist-app/ocorrencias/${id}/resolver`, { resolucao: texto.trim() });
      toast.success('Falha marcada como resolvida.');
      setResolvendo(null);
      setTexto('');
      await carregar();
    } catch (err) {
      handleApiError(err, 'Não foi possível resolver a falha.');
    } finally {
      setEnviando(false);
    }
  };

  if (!lista) return <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 size={16} className="animate-spin" /> Carregando…</p>;
  if (!lista.length) {
    return <p className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground flex items-center gap-2"><CheckCircle2 className="text-emerald-600" size={18} /> Nenhuma falha aberta.</p>;
  }

  return (
    <div className="space-y-3">
      {lista.map(o => (
        <article key={o.id} className={`rounded-2xl border bg-card p-4 ${o.impeditiva ? 'border-rose-500/50' : 'border-border'}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="font-bold text-foreground flex items-center gap-2">
                {o.impeditiva && <AlertTriangle size={16} className="text-rose-600" />}
                {o.item} <span className="font-normal text-muted-foreground">· {o.categoriaNome}</span>
              </p>
              <p className="text-sm text-muted-foreground">
                <strong className="text-foreground">{o.vehicle.placa}</strong> {o.vehicle.marca} {o.vehicle.modelo} · {o.client.nome}
              </p>
              {o.observacao && <p className="text-sm">“{o.observacao}”</p>}
              <p className="text-xs text-muted-foreground">
                {o.inspecao.tipo === 'RETORNO' ? 'Retorno' : 'Pré-viagem'} · {o.inspecao.autorNome} · {new Date(o.createdAt).toLocaleString('pt-BR')} · {o.inspecao.km.toLocaleString('pt-BR')} km
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tomGravidade(o.gravidade)}`}>{rotuloGravidade(o.gravidade)}</span>
              {o.novaAvaria && <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold bg-violet-500/15 text-violet-700">Avaria nova na viagem</span>}
              {o.impeditiva && <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold bg-rose-600 text-white">Caminhão bloqueado</span>}
            </div>
          </div>
          {resolvendo === o.id ? (
            <div className="mt-3 space-y-2">
              <label className="block text-xs font-semibold" htmlFor={`res-${o.id}`}>O que foi feito?</label>
              <textarea id={`res-${o.id}`} className={`${campo} min-h-20`} value={texto} maxLength={1000} onChange={e => setTexto(e.target.value)}
                placeholder="Ex.: pastilhas de freio substituídas, OS 1234" />
              <div className="flex gap-2">
                <button type="button" className={btnPrimary} disabled={enviando} onClick={() => resolver(o.id)}>Marcar como resolvida</button>
                <button type="button" className={btnSecondary} onClick={() => { setResolvendo(null); setTexto(''); }}>Cancelar</button>
              </div>
            </div>
          ) : (
            <button type="button" className={`${btnSecondary} mt-3`} onClick={() => { setResolvendo(o.id); setTexto(''); }}><Wrench size={15} /> Resolver</button>
          )}
        </article>
      ))}
    </div>
  );
}
