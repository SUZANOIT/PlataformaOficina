import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Ban, Edit, Eye, FileDown, Plus, RefreshCw, Search } from 'lucide-react';
import { toast } from 'sonner';
import { MODALIDADES, apiError, parcelamentoApi, type ParcelamentoDetalhe, type ParcelamentoListItem } from '../../services/parcelamento';
import { formatBRL, formatDia, formatDocumento, formatInstante , toPdfData } from '../../utils/parcelamento';
import { ParcelamentoPdfTemplate } from '../../components/ParcelamentoPdfTemplate';
import { useGeneratePdf } from '../../hooks/useGeneratePdf';
import { TablePagination } from '../../components/ui/TablePagination';
import { CancelarParcelamentoModal, StatusParcelamentoBadge } from './ParcelamentoDetail';

const inputCls = 'w-full bg-background border border-border rounded-lg text-sm px-3 py-2 text-foreground focus:ring-1 focus:ring-primary focus:outline-none';

/** Gestão Financeira > Parcelamento: listagem com filtros e ações. */
export function FinancialParcelamentos() {
  const navigate = useNavigate();
  const [items, setItems] = useState<ParcelamentoListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [clientes, setClientes] = useState<{ id: string; nome: string; empresa: string | null }[]>([]);
  const [f, setF] = useState({ search: '', clientId: '', de: '', ate: '', modalidade: '', status: '' });
  const [cancelando, setCancelando] = useState<ParcelamentoListItem | null>(null);
  const [pdf, setPdf] = useState<ParcelamentoDetalhe | null>(null);
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const pdfRef = useRef<HTMLDivElement>(null);
  const { generatePdf } = useGeneratePdf();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await parcelamentoApi.list({ ...f, page, limit });
      setItems(r.items);
      setTotal(r.total);
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível carregar os parcelamentos.'));
    } finally {
      setLoading(false);
    }
  }, [f, page, limit]);

  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  useEffect(() => { parcelamentoApi.clientes().then(setClientes).catch(() => undefined); }, []);

  // PDF direto da lista: carrega o detalhe, renderiza fora da tela e gera
  useEffect(() => {
    if (!pdf || !pdfRef.current) return;
    generatePdf(pdfRef.current, `parcelamento-${pdf.codigo}.pdf`, { title: `Parcelamento ${pdf.codigo}`, viewerPath: `/financial/parcelamentos/${pdf.id}/pdf` })
      .catch(() => toast.error('Não foi possível gerar o PDF.'))
      .finally(() => { setPdf(null); setPdfBusy(null); });
  }, [pdf]); // eslint-disable-line react-hooks/exhaustive-deps

  const gerarPdf = async (id: string) => {
    setPdfBusy(id);
    try {
      setPdf(await parcelamentoApi.get(id));
    } catch (e) {
      setPdfBusy(null);
      toast.error(apiError(e, 'Não foi possível carregar o parcelamento.'));
    }
  };

  const set = (k: keyof typeof f, v: string) => { setF(prev => ({ ...prev, [k]: v })); setPage(1); };

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Parcelamento</h1>
          <p className="text-muted-foreground text-sm">Junte orçamentos de um cliente e divida o total em parcelas lançadas em Contas a Receber.</p>
        </div>
        <Link to="/financial/parcelamentos/novo" className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground font-semibold text-sm rounded-xl hover:bg-primary/95 transition-all shadow-sm shrink-0 w-fit">
          <Plus size={16} /> Novo Parcelamento
        </Link>
      </div>

      <div className="bg-card border border-border rounded-xl p-4 shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="relative lg:col-span-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} />
          <input value={f.search} onChange={e => set('search', e.target.value)} placeholder="Código, orçamento…" className={`${inputCls} pl-9`} aria-label="Buscar" />
        </div>
        <select value={f.clientId} onChange={e => set('clientId', e.target.value)} className={inputCls} aria-label="Cliente">
          <option value="">Todos os clientes</option>
          {clientes.map(c => <option key={c.id} value={c.id}>{c.empresa || c.nome}</option>)}
        </select>
        <input type="date" value={f.de} onChange={e => set('de', e.target.value)} className={inputCls} title="Criado a partir de" aria-label="Criado a partir de" />
        <input type="date" value={f.ate} onChange={e => set('ate', e.target.value)} className={inputCls} title="Criado até" aria-label="Criado até" />
        <select value={f.modalidade} onChange={e => set('modalidade', e.target.value)} className={inputCls} aria-label="Modalidade">
          <option value="">Todas as modalidades</option>
          {MODALIDADES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
        <select value={f.status} onChange={e => set('status', e.target.value)} className={inputCls} aria-label="Status">
          <option value="">Todos os status</option>
          <option value="ATIVO">Ativo</option>
          <option value="VENCIDO">Com parcela vencida</option>
          <option value="CONCLUIDO">Concluído</option>
          <option value="CANCELADO">Cancelado</option>
        </select>
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-muted-foreground text-sm">
            <RefreshCw size={24} className="animate-spin mb-3 text-primary" />
            <span>Carregando parcelamentos…</span>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-muted-foreground text-sm">Nenhum parcelamento encontrado.</div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/40 border-b border-border text-muted-foreground uppercase text-[10px] tracking-wider font-bold">
                <tr>
                  <th className="p-3">Código</th>
                  <th className="p-3">Cliente</th>
                  <th className="p-3 hidden md:table-cell">Orçamentos</th>
                  <th className="p-3 text-right">Valor total</th>
                  <th className="p-3 hidden lg:table-cell">Modalidade</th>
                  <th className="p-3 hidden sm:table-cell text-center">Parcelas</th>
                  <th className="p-3 hidden lg:table-cell">1ª parcela</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 hidden xl:table-cell">Criado em</th>
                  <th className="p-3 text-center w-36">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {items.map(p => (
                  <tr key={p.id} className="hover:bg-secondary/20 transition-colors">
                    <td className="p-3 font-semibold text-foreground whitespace-nowrap">
                      <Link to={`/financial/parcelamentos/${p.id}`} className="hover:underline">{p.codigo}</Link>
                    </td>
                    <td className="p-3 text-foreground">
                      <span className="font-medium">{p.cliente.nome}</span>
                      {p.cliente.documento && <span className="block text-xs text-muted-foreground">{formatDocumento(p.cliente.documento)}</span>}
                    </td>
                    <td className="p-3 hidden md:table-cell text-foreground">
                      <span className="font-medium">{p.quantidadeOrcamentos}</span>
                      <span className="block text-xs text-muted-foreground">{p.orcamentos.map(n => `#${n}`).join(', ')}</span>
                    </td>
                    <td className="p-3 text-right font-bold text-foreground whitespace-nowrap">{formatBRL(p.valorTotal)}</td>
                    <td className="p-3 hidden lg:table-cell text-foreground">{p.modalidadeLabel}</td>
                    <td className="p-3 hidden sm:table-cell text-center text-foreground whitespace-nowrap">
                      {p.quantidadeParcelas}
                      <span className="block text-xs text-muted-foreground">{p.resumo.parcelasPagas} paga{p.resumo.parcelasPagas === 1 ? '' : 's'}</span>
                    </td>
                    <td className="p-3 hidden lg:table-cell text-foreground whitespace-nowrap">{formatDia(p.dataPrimeiraParcela)}</td>
                    <td className="p-3">
                      <StatusParcelamentoBadge status={p.status} />
                      {p.status === 'ATIVO' && p.resumo.parcelasVencidas > 0 && (
                        <span className="mt-1 block text-xs font-medium text-rose-700 dark:text-rose-300">{p.resumo.parcelasVencidas} vencida{p.resumo.parcelasVencidas > 1 ? 's' : ''}</span>
                      )}
                    </td>
                    <td className="p-3 hidden xl:table-cell text-foreground whitespace-nowrap">{formatInstante(p.createdAt)}</td>
                    <td className="p-3">
                      <div className="flex items-center justify-center gap-1">
                        <button type="button" title="Visualizar" aria-label="Visualizar" onClick={() => navigate(`/financial/parcelamentos/${p.id}`)} className="p-1.5 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors shrink-0"><Eye size={15} /></button>
                        {p.status === 'ATIVO' ? (
                          <button type="button" title="Editar" aria-label="Editar" onClick={() => navigate(`/financial/parcelamentos/${p.id}?editar=1`)} className="p-1.5 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors shrink-0"><Edit size={15} /></button>
                        ) : <span className="w-[27px] shrink-0" aria-hidden="true" />}
                        <button type="button" title="Gerar PDF" aria-label="Gerar PDF" disabled={pdfBusy === p.id} onClick={() => gerarPdf(p.id)} className="p-1.5 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors shrink-0 disabled:opacity-50">
                          {pdfBusy === p.id ? <RefreshCw size={15} className="animate-spin" /> : <FileDown size={15} />}
                        </button>
                        {p.status !== 'CANCELADO' ? (
                          <button type="button" title="Cancelar" aria-label="Cancelar" onClick={() => setCancelando(p)} className="p-1.5 rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors shrink-0"><Ban size={15} /></button>
                        ) : <span className="w-[27px] shrink-0" aria-hidden="true" />}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > 0 && (
          <TablePagination currentPage={page} totalPages={Math.max(1, Math.ceil(total / limit))} totalCount={total} pageSize={limit} pageSizeOptions={[10, 20, 50, 100]} onPageChange={setPage} onPageSizeChange={(n: number) => { setLimit(n); setPage(1); }} />
        )}
      </div>

      {cancelando && (
        <CancelarParcelamentoModal
          codigo={cancelando.codigo}
          id={cancelando.id}
          onClose={() => setCancelando(null)}
          onDone={() => { setCancelando(null); load(); }}
        />
      )}

      {pdf && (
        <div className="absolute left-[-9999px] top-[-9999px]" aria-hidden="true">
          <ParcelamentoPdfTemplate ref={pdfRef} data={toPdfData(pdf)} empresa={pdf.empresa} />
        </div>
      )}
    </div>
  );
}
