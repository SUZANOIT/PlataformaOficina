import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, Download } from 'lucide-react';
import { toast } from 'sonner';
import { apiErrorMessage, portalGestorApi } from '../../services/portalGestor';
import { Card, EmptyState, Loadable, PageHeader, StatusBadge, Table, VehicleFilter, btnSecondary, formatCurrency, formatDate, inputClass, useLoad } from './ui';
import { QuoteDetailModal } from './QuoteDetailModal';
import { canApproveOs, statusFilterOptions } from './osFilters';
import { TablePagination } from '../../components/ui/TablePagination';
import { WarrantyBadge } from '../../components/WarrantyInfo';
import { VehicleStatusBadge } from '../../components/VehicleStatus';

// ---------------- Ordens de Serviço (consulta unificada de orçamentos e OS) ----------------
const SERVICO_OPTIONS = [
  { value: 'todos', label: 'Todos' },
  { value: 'pecas', label: 'Peças' },
  { value: 'mao-de-obra', label: 'Mão de Obra' },
];
const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

export function PortalOrdensServico() {
  // Filtros e página ficam na URL: são mantidos ao navegar, voltar ou atualizar a página
  const [params, setParams] = useSearchParams();
  const servico = params.get('servico') || 'todos';
  const status = params.get('status') || 'all';
  const veiculoId = params.get('veiculo') || '';
  const plataforma = params.get('plataforma') || '';
  const ano = params.get('ano') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = PAGE_SIZE_OPTIONS.includes(Number(params.get('pageSize'))) ? Number(params.get('pageSize')) : 10;
  const openId = params.get('abrir');
  // "aprovar=1": abre o detalhe já na confirmação de aprovação
  const openApprove = params.get('aprovar') === '1';

  const state = useLoad(
    () => portalGestorApi.ordensServico({ servico, status, veiculoId: veiculoId || undefined, plataforma: plataforma || undefined, ano: ano || undefined, page, pageSize }),
    [servico, status, veiculoId, plataforma, ano, page, pageSize],
  );

  const update = (changes: Record<string, string | number | null>, resetPage = true) => {
    const next = new URLSearchParams(params);
    Object.entries(changes).forEach(([k, v]) => {
      if (v === null || v === '' || v === 'todos' || v === 'all') next.delete(k); else next.set(k, String(v));
    });
    if (resetPage) next.delete('page');
    setParams(next, { replace: !resetPage });
  };
  const hasFilters = servico !== 'todos' || status !== 'all' || !!veiculoId || !!plataforma || !!ano;
  const anoAtual = new Date().getFullYear();
  const clearFilters = () => {
    const next = new URLSearchParams();
    if (pageSize !== 10) next.set('pageSize', String(pageSize));
    setParams(next);
  };

  const data: any = state.data;
  const plataformaOptions: { id: string; nome: string }[] = data?.plataformas || [];

  return (
    <>
      <PageHeader title="Ordens de Serviço" description="Consulte e acompanhe os orçamentos e ordens de serviço dos veículos da sua empresa." />
      <Card>
        <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto] lg:items-end">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Serviços</span>
            <select aria-label="Filtrar por serviços" className={inputClass} value={servico} onChange={e => update({ servico: e.target.value })}>
              {SERVICO_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Status</span>
            <select aria-label="Filtrar por status" className={inputClass} value={status} onChange={e => update({ status: e.target.value })}>
              <option value="all">Todos</option>
              {statusFilterOptions(status).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Veículo</span>
            <VehicleFilter value={veiculoId} onChange={v => update({ veiculo: v })} className="w-full" />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Plataforma</span>
            <select aria-label="Filtrar por plataforma" className={inputClass} value={plataforma} onChange={e => update({ plataforma: e.target.value })}>
              <option value="">Todas</option>
              {(plataformaOptions.length ? plataformaOptions : plataforma ? [{ id: plataforma, nome: plataforma }] : []).map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Ano (abertura)</span>
            <select aria-label="Filtrar por ano" className={inputClass} value={ano} onChange={e => update({ ano: e.target.value })}>
              <option value="">Todos</option>
              {Array.from({ length: 6 }, (_, i) => String(anoAtual - i)).map(a => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <button type="button" onClick={clearFilters} disabled={!hasFilters} className={`${btnSecondary} sm:col-span-2 lg:col-span-1`}>
            Limpar filtros
          </button>
        </div>

        <Loadable state={state}>
          {(d: any) => d.items.length === 0 ? (
            <EmptyState message={hasFilters ? 'Nenhuma ordem de serviço encontrada com os filtros selecionados.' : 'Nenhuma ordem de serviço encontrada.'} />
          ) : (
            <>
              <Table head={['OS', 'Veículo', 'Serviços', 'Abertura', 'Última atualização', 'Valor', 'Status', '']}>
                {d.items.map((os: any) => (
                  <tr key={os.id} className="hover:bg-muted/40">
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <button type="button" onClick={() => update({ abrir: os.id }, false)} className="font-semibold text-link hover:underline">#{os.numeroOrcamento}</button>
                      {os.osExterna && <span className="block text-xs text-muted-foreground">OS ext. {os.osExterna}</span>}
                      {os.plataforma && <span className="block text-xs text-muted-foreground">{os.plataforma}</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      {os.veiculoPlaca || '—'}
                      {os.statusVeiculo && (
                        <VehicleStatusBadge
                          status={os.statusVeiculo}
                          className="mt-1 flex w-fit"
                        />
                      )}
                    </td>
                    {/* Tipos de item do orçamento da OS: "Peças", "Mão de Obra" ou ambos */}
                    <td className="whitespace-nowrap px-4 py-2.5">{os.servicos?.length ? os.servicos.join(', ') : '—'}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">{formatDate(os.createdAt)}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">{formatDate(os.updatedAt)}</td>
                    <td className="px-4 py-2.5">
                      <span className="block whitespace-nowrap tabular-nums">{formatCurrency(os.total)}</span>
                      <WarrantyBadge garantia={os.garantiaInfo} className="mt-1" />
                    </td>
                    <td className="px-4 py-2.5"><StatusBadge status={os.status} /></td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-3">
                        {canApproveOs(os) && (
                          <button
                            type="button"
                            onClick={() => update({ abrir: os.id, aprovar: '1' }, false)}
                            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                          >
                            <CheckCircle2 size={14} aria-hidden="true" /> Aprovar OS
                          </button>
                        )}
                        <button type="button" onClick={() => update({ abrir: os.id }, false)} className="text-sm font-medium text-link hover:underline">
                          Ver
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </Table>
              {/* Soma de todas as OS do filtro (todas as páginas): confere com o Dashboard */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/40 px-4 py-2.5 text-sm">
                <span className="text-muted-foreground">{d.total} {d.total === 1 ? 'ordem de serviço' : 'ordens de serviço'} no filtro</span>
                <span>Total: <b className="tabular-nums">{formatCurrency(d.valorTotal || 0)}</b></span>
              </div>
              <TablePagination
                currentPage={d.page}
                totalPages={d.totalPages}
                totalCount={d.total}
                pageSize={d.pageSize}
                pageSizeOptions={PAGE_SIZE_OPTIONS}
                onPageChange={p => update({ page: p === 1 ? null : p }, false)}
                onPageSizeChange={size => update({ pageSize: size === 10 ? null : size })}
              />
            </>
          )}
        </Loadable>
      </Card>
      {openId && (
        <QuoteDetailModal
          id={openId}
          initialMode={openApprove ? 'approve' : 'view'}
          onClose={() => update({ abrir: null, aprovar: null }, false)}
          onChanged={state.reload}
        />
      )}
    </>
  );
}

// ---------------- Nota Fiscal ----------------
const NF_SERVICO = ['NF_SERVICO'];
const NF_PECA = ['NF_PECA'];
/** Boletos ficam no menu Financeiro. */
const FORA_DA_TELA = ['BOLETO'];

interface PortalDoc {
  id: string;
  origem: 'OS' | 'FINANCEIRO';
  nome: string;
  tipo: string;
  data: string;
  referencia: string;
  placa?: string | null;
  downloadPath: string;
}

export function PortalDocumentos() {
  const state = useLoad(() => portalGestorApi.documentos() as Promise<PortalDoc[]>);
  const [busy, setBusy] = useState<string | null>(null);

  const baixar = async (doc: PortalDoc) => {
    setBusy(doc.id);
    try {
      const { url } = await portalGestorApi.download(doc.downloadPath);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Não foi possível baixar o documento.'));
    } finally {
      setBusy(null);
    }
  };

  const lista = (docs: PortalDoc[], vazio: string, comTipo = false) => docs.length === 0 ? <EmptyState message={vazio} /> : (
    <Table head={['Arquivo', 'OS', 'Veículo', 'Data', '']}>
      {docs.map(d => (
        <tr key={`${d.origem}-${d.id}`}>
          <td className="px-4 py-2.5 font-medium break-all">
            {d.nome}
            {comTipo && <span className="block text-xs text-muted-foreground">{d.tipo}</span>}
          </td>
          <td className="px-4 py-2.5 whitespace-nowrap">{d.referencia}</td>
          <td className="px-4 py-2.5">{d.placa || '—'}</td>
          <td className="px-4 py-2.5 whitespace-nowrap">{formatDate(d.data)}</td>
          <td className="px-4 py-2.5 text-right">{botaoBaixar(d)}</td>
        </tr>
      ))}
    </Table>
  );

  const botaoBaixar = (d: PortalDoc) => (
    <button type="button" disabled={busy === d.id} onClick={() => baixar(d)} className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-link hover:underline disabled:opacity-50">
      <Download size={14} /> {busy === d.id ? 'Abrindo…' : 'Baixar'}
    </button>
  );

  /** Notas de um tipo dentro da célula da OS (pode haver mais de uma). */
  const celulaNotas = (notas: PortalDoc[]) => notas.length === 0
    ? <span className="text-muted-foreground">—</span>
    : (
      <ul className="space-y-1.5">
        {notas.map(n => (
          <li key={n.id} className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block truncate font-medium" title={n.nome}>{n.nome}</span>
              <span className="block text-xs text-muted-foreground">{formatDate(n.data)}</span>
            </span>
            {botaoBaixar(n)}
          </li>
        ))}
      </ul>
    );

  return (
    <>
      <PageHeader title="Nota Fiscal" description="Notas fiscais de serviço e de peça de cada ordem de serviço da sua empresa." />
      <Loadable state={state}>
        {(docs) => {
          const servico = docs.filter(d => d.origem === 'OS' && NF_SERVICO.includes(d.tipo));
          const peca = docs.filter(d => d.origem === 'OS' && NF_PECA.includes(d.tipo));
          const outros = docs.filter(d => !servico.includes(d) && !peca.includes(d) && !FORA_DA_TELA.includes(d.tipo));

          // Uma linha por OS: nota de serviço e nota de peça lado a lado (mais recente primeiro)
          const porOs = new Map<string, { referencia: string; placa?: string | null; ultima: number; servico: PortalDoc[]; peca: PortalDoc[] }>();
          [...servico, ...peca].forEach(d => {
            const linha = porOs.get(d.referencia) || { referencia: d.referencia, placa: d.placa, ultima: 0, servico: [], peca: [] };
            (NF_SERVICO.includes(d.tipo) ? linha.servico : linha.peca).push(d);
            linha.placa = linha.placa || d.placa;
            linha.ultima = Math.max(linha.ultima, new Date(d.data).getTime());
            porOs.set(d.referencia, linha);
          });
          const linhas = [...porOs.values()].sort((a, b) => b.ultima - a.ultima);

          return (
            <div className="space-y-6">
              <Card>
                {linhas.length === 0 ? <EmptyState message="Nenhuma nota fiscal disponível." /> : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[720px] table-fixed text-left text-sm">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                          <th scope="col" className="w-28 px-4 py-2.5">OS</th>
                          <th scope="col" className="w-28 px-4 py-2.5">Veículo</th>
                          <th scope="col" className="px-4 py-2.5">Nota Fiscal de Serviço <span className="font-normal">({servico.length})</span></th>
                          <th scope="col" className="px-4 py-2.5">Nota Fiscal de Peça <span className="font-normal">({peca.length})</span></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {linhas.map(l => (
                          <tr key={l.referencia} className="align-top">
                            <td className="px-4 py-3 font-medium whitespace-nowrap">{l.referencia}</td>
                            <td className="px-4 py-3">{l.placa || '—'}</td>
                            <td className="px-4 py-3">{celulaNotas(l.servico)}</td>
                            <td className="px-4 py-3">{celulaNotas(l.peca)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
              {outros.length > 0 && (
                <section aria-labelledby="nf-outros" className="space-y-2">
                  <h2 id="nf-outros" className="text-base font-semibold text-foreground">Outros documentos <span className="text-sm font-normal text-muted-foreground">({outros.length})</span></h2>
                  <Card>{lista(outros, 'Nenhum documento.', true)}</Card>
                </section>
              )}
            </div>
          );
        }}
      </Loadable>
    </>
  );
}
