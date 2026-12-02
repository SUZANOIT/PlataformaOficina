import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Ban, CheckCircle2, Download, FileDown, Paperclip, Pencil, RefreshCw, Save, Trash2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { MODALIDADES, apiError, parcelamentoApi, type Modalidade, type ParcelaDetalhe, type ParcelamentoDetalhe } from '../../services/parcelamento';
import { formatBRL, formatDia, formatDocumento, formatInstante, hojeIso, STATUS_PARCELA, STATUS_PARCELAMENTO, toPdfData, boletoInvalido, rotuloParcela } from '../../utils/parcelamento';
import { ParcelamentoPdfTemplate } from '../../components/ParcelamentoPdfTemplate';
import { useGeneratePdf } from '../../hooks/useGeneratePdf';

const inputCls = 'w-full h-10 bg-background border border-border rounded-lg text-sm px-3 text-foreground placeholder:text-muted-foreground focus:ring-1 focus:ring-primary focus:outline-none';
const card = 'bg-card border border-border rounded-xl p-5 shadow-xs';
const btnPrimary = 'inline-flex items-center justify-center gap-2 px-4 py-2 bg-primary text-primary-foreground font-semibold text-sm rounded-xl hover:bg-primary/95 transition-all shadow-sm disabled:opacity-50';
const btnSecondary = 'inline-flex items-center justify-center gap-2 px-4 py-2 border border-border bg-background text-foreground font-medium text-sm rounded-xl hover:bg-muted transition-all disabled:opacity-50';
const btnDanger = 'inline-flex items-center justify-center gap-2 px-4 py-2 border border-rose-500/40 text-rose-700 dark:text-rose-300 font-medium text-sm rounded-xl hover:bg-rose-500/10 transition-all disabled:opacity-50';

export function StatusParcelamentoBadge({ status }: { status: string }) {
  const s = STATUS_PARCELAMENTO[status] || STATUS_PARCELAMENTO.ATIVO;
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${s.className}`}>{s.label}</span>;
}

export function StatusParcelaBadge({ status }: { status: string }) {
  const s = STATUS_PARCELA[status] || STATUS_PARCELA.AGUARDANDO;
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${s.className}`}>{s.label}</span>;
}

function SimpleModal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-md p-1 text-muted-foreground hover:bg-muted"><X size={16} /></button>
        </div>
        <div className="space-y-3 p-5 text-sm text-foreground">{children}</div>
        <div className="flex justify-end gap-2 border-t border-border px-5 py-3">{footer}</div>
      </div>
    </div>
  );
}

/** Cancelamento com motivo (usado na lista e na visualização). */
export function CancelarParcelamentoModal({ id, codigo, onClose, onDone }: { id: string; codigo: string; onClose: () => void; onDone: (p: ParcelamentoDetalhe) => void }) {
  const [motivo, setMotivo] = useState('');
  const [busy, setBusy] = useState(false);
  const enviar = async () => {
    setBusy(true);
    try {
      const p = await parcelamentoApi.cancel(id, motivo);
      toast.success(`Parcelamento ${codigo} cancelado.`);
      onDone(p);
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível cancelar o parcelamento.'));
      setBusy(false);
    }
  };
  return (
    <SimpleModal title={`Cancelar ${codigo}`} onClose={onClose} footer={<>
      <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>Voltar</button>
      <button type="button" className={btnDanger} onClick={enviar} disabled={busy || motivo.trim().length < 3}><Ban size={16} /> {busy ? 'Cancelando…' : 'Cancelar parcelamento'}</button>
    </>}>
      <p>As parcelas em aberto serão canceladas em Contas a Receber. Parcelas já pagas e o histórico são mantidos, e os orçamentos ficam liberados para um novo parcelamento.</p>
      <label className="block space-y-1.5">
        <span className="font-medium">Motivo <span className="text-rose-600">*</span></span>
        <textarea value={motivo} onChange={e => setMotivo(e.target.value)} rows={3} className={`${inputCls} h-auto py-2`} autoFocus />
      </label>
    </SimpleModal>
  );
}

function PagamentoModal({ p, parcela, onClose, onDone }: { p: ParcelamentoDetalhe; parcela: ParcelaDetalhe; onClose: () => void; onDone: (p: ParcelamentoDetalhe) => void }) {
  const [data, setData] = useState(hojeIso());
  const [busy, setBusy] = useState(false);
  const enviar = async () => {
    setBusy(true);
    try {
      const r = await parcelamentoApi.pay(p.id, parcela.id, data);
      toast.success(`Pagamento da parcela ${parcela.numero} registrado.`);
      onDone(r);
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível registrar o pagamento.'));
      setBusy(false);
    }
  };
  return (
    <SimpleModal title={`Registrar pagamento — parcela ${rotuloParcela(parcela.numero, p.quantidadeParcelas)}`} onClose={onClose} footer={<>
      <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>Voltar</button>
      <button type="button" className={btnPrimary} onClick={enviar} disabled={busy || !data}><CheckCircle2 size={16} /> {busy ? 'Registrando…' : 'Confirmar pagamento'}</button>
    </>}>
      <p>Valor: <span className="font-semibold">{formatBRL(parcela.valor)}</span> • Vencimento: {formatDia(parcela.vencimento)}</p>
      <p className="text-muted-foreground">A conta a receber {parcela.receivable ? `#${parcela.receivable.numeroRecebimento} ` : ''}será marcada como Recebida (mesma baixa do Contas a Receber). Os orçamentos não são marcados como pagos.</p>
      <label className="block space-y-1.5">
        <span className="font-medium">Data do pagamento</span>
        <input type="date" value={data} max={hojeIso()} onChange={e => setData(e.target.value)} className={inputCls} />
      </label>
    </SimpleModal>
  );
}

/** Gestão Financeira > Parcelamento > visualização, edição, pagamentos e boletos. */
export function ParcelamentoDetail() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const [p, setP] = useState<ParcelamentoDetalhe | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);
  const [form, setForm] = useState<{ modalidade: Modalidade; modalidadeDescricao: string; observacoes: string; vencimentos: Record<string, string> }>({ modalidade: 'PIX', modalidadeDescricao: '', observacoes: '', vencimentos: {} });
  const [salvando, setSalvando] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [pagando, setPagando] = useState<ParcelaDetalhe | null>(null);
  const [busyBoleto, setBusyBoleto] = useState<string | null>(null);
  const pdfRef = useRef<HTMLDivElement>(null);
  const { generatePdf, isGeneratingPdf } = useGeneratePdf();

  const iniciarEdicao = useCallback((d: ParcelamentoDetalhe) => {
    setForm({
      modalidade: d.modalidade, modalidadeDescricao: d.modalidadeDescricao || '', observacoes: d.observacoes || '',
      vencimentos: Object.fromEntries(d.parcelas.map(x => [x.id, x.vencimento.slice(0, 10)])),
    });
    setEditando(true);
  }, []);

  useEffect(() => {
    let ativo = true;
    parcelamentoApi.get(id)
      .then(d => {
        if (!ativo) return;
        setP(d);
        setErro(null);
        if (params.get('editar') === '1') {
          if (d.status === 'ATIVO') iniciarEdicao(d);
          setParams({}, { replace: true });
        }
      })
      .catch(e => { if (ativo) setErro(apiError(e, 'Não foi possível carregar o parcelamento.')); });
    return () => { ativo = false; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (erro) return <div className="py-20 text-center text-sm text-muted-foreground">{erro} <Link to="/financial/parcelamentos" className="text-primary hover:underline">Voltar</Link></div>;
  if (!p) return <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground"><RefreshCw size={16} className="animate-spin" /> Carregando…</div>;

  const ativo = p.status === 'ATIVO';
  const mostraBoletos = p.modalidade === 'BOLETO' || p.parcelas.some(x => x.boleto);

  const salvar = async () => {
    setSalvando(true);
    try {
      const vencimentos = p.parcelas
        .filter(x => form.vencimentos[x.id] && form.vencimentos[x.id] !== x.vencimento.slice(0, 10))
        .map(x => ({ parcelaId: x.id, vencimento: form.vencimentos[x.id] }));
      const r = await parcelamentoApi.update(p.id, {
        modalidade: form.modalidade, modalidadeDescricao: form.modalidade === 'OUTRO' ? form.modalidadeDescricao : null,
        observacoes: form.observacoes, vencimentos,
      });
      setP(r);
      setEditando(false);
      toast.success('Parcelamento atualizado.');
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível salvar.'));
    } finally {
      setSalvando(false);
    }
  };

  const baixarBoleto = async (parcela: ParcelaDetalhe) => {
    setBusyBoleto(parcela.id);
    try {
      const { url } = await parcelamentoApi.boletoUrl(p.id, parcela.id);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível abrir o boleto.'));
    } finally {
      setBusyBoleto(null);
    }
  };

  const enviarBoleto = async (parcela: ParcelaDetalhe, file?: File | null) => {
    if (!file) return;
    const invalido = boletoInvalido(file);
    if (invalido) { toast.error(invalido); return; }
    setBusyBoleto(parcela.id);
    try {
      setP(await parcelamentoApi.uploadBoleto(p.id, parcela.id, file));
      toast.success(parcela.boleto ? 'Boleto substituído.' : 'Boleto anexado.');
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível enviar o boleto.'));
    } finally {
      setBusyBoleto(null);
    }
  };

  const excluirBoleto = async (parcela: ParcelaDetalhe) => {
    if (!window.confirm(`Excluir o boleto da parcela ${parcela.numero}? A exclusão fica registrada no histórico.`)) return;
    setBusyBoleto(parcela.id);
    try {
      setP(await parcelamentoApi.deleteBoleto(p.id, parcela.id));
      toast.success('Boleto excluído.');
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível excluir o boleto.'));
    } finally {
      setBusyBoleto(null);
    }
  };

  return (
    <div className="space-y-6 pb-12 max-w-6xl">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="flex items-start gap-3">
          <Link to="/financial/parcelamentos" className="p-2 rounded-lg hover:bg-muted text-muted-foreground" aria-label="Voltar"><ArrowLeft size={18} /></Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold text-foreground">{p.codigo}</h1>
              <StatusParcelamentoBadge status={p.status} />
            </div>
            <p className="text-sm text-muted-foreground">Criado em {formatInstante(p.createdAt)}{p.criadoPorNome ? ` por ${p.criadoPorNome}` : ''}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnSecondary} disabled={isGeneratingPdf} onClick={() => generatePdf(pdfRef.current, `parcelamento-${p.codigo}.pdf`, { title: `Parcelamento ${p.codigo}`, viewerPath: `/financial/parcelamentos/${p.id}/pdf` })}>
            <FileDown size={16} /> {isGeneratingPdf ? 'Gerando…' : 'Gerar PDF'}
          </button>
          {ativo && !editando && <button type="button" className={btnSecondary} onClick={() => iniciarEdicao(p)}><Pencil size={16} /> Editar</button>}
          {p.status !== 'CANCELADO' && <button type="button" className={btnDanger} onClick={() => setCancelando(true)}><Ban size={16} /> Cancelar</button>}
        </div>
      </div>

      {p.status === 'CANCELADO' && (
        <div className="rounded-xl border border-border bg-muted/40 p-4 text-sm text-foreground">
          Cancelado em {formatInstante(p.canceladoEm)}{p.canceladoPorNome ? ` por ${p.canceladoPorNome}` : ''}. Motivo: {p.motivoCancelamento}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Valor total', formatBRL(p.valorTotal), 'text-foreground'],
          ['Pago', formatBRL(p.resumo.valorPago), 'text-emerald-700 dark:text-emerald-300'],
          ['Em aberto', formatBRL(p.resumo.valorEmAberto), p.resumo.valorEmAberto > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-foreground'],
          ['Vencido', formatBRL(p.resumo.valorVencido), p.resumo.valorVencido > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-foreground'],
        ].map(([label, value, cls]) => (
          <div key={label} className="rounded-xl border border-border bg-card p-4 shadow-xs">
            <p className="text-xs font-medium text-muted-foreground">{label}</p>
            <p className={`mt-1 text-xl font-semibold tabular-nums ${cls}`}>{value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className={card}>
          <h2 className="text-base font-semibold text-foreground">Cliente</h2>
          <p className="mt-2 text-sm font-semibold text-foreground">{p.cliente.empresa || p.cliente.nome}</p>
          <p className="text-sm text-muted-foreground">CPF/CNPJ: {formatDocumento(p.cliente.documento)}</p>
          {(p.cliente.email || p.cliente.telefone) && <p className="text-sm text-muted-foreground">{[p.cliente.email, p.cliente.telefone].filter(Boolean).join(' • ')}</p>}
        </section>
        <section className={`${card} lg:col-span-2`}>
          <h2 className="text-base font-semibold text-foreground">Pagamento</h2>
          {editando ? (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-foreground">Modalidade</span>
                <select value={form.modalidade} onChange={e => setForm(f => ({ ...f, modalidade: e.target.value as Modalidade }))} className={inputCls}>
                  {MODALIDADES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </label>
              {form.modalidade === 'OUTRO' && (
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-foreground">Descrição</span>
                  <input value={form.modalidadeDescricao} maxLength={120} onChange={e => setForm(f => ({ ...f, modalidadeDescricao: e.target.value }))} className={inputCls} />
                </label>
              )}
              <label className="block space-y-1.5 sm:col-span-2">
                <span className="text-sm font-medium text-foreground">Observações</span>
                <textarea value={form.observacoes} onChange={e => setForm(f => ({ ...f, observacoes: e.target.value }))} rows={2} className={`${inputCls} h-auto py-2`} />
              </label>
              <p className="text-xs text-muted-foreground sm:col-span-2">Os vencimentos das parcelas em aberto podem ser alterados na tabela abaixo. Para mudar orçamentos, valores ou a quantidade de parcelas, cancele e crie um novo parcelamento.</p>
            </div>
          ) : (
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div><dt className="text-muted-foreground">Modalidade</dt><dd className="font-semibold text-foreground">{p.modalidadeLabel}</dd></div>
              <div><dt className="text-muted-foreground">Parcelas</dt><dd className="font-semibold text-foreground">{p.resumo.parcelasPagas}/{p.quantidadeParcelas} pagas</dd></div>
              <div><dt className="text-muted-foreground">1ª parcela</dt><dd className="font-semibold text-foreground">{formatDia(p.dataPrimeiraParcela)}</dd></div>
              <div><dt className="text-muted-foreground">Próximo vencimento</dt><dd className="font-semibold text-foreground">{formatDia(p.resumo.proximoVencimento)}</dd></div>
              {p.observacoes && <div className="col-span-2 sm:col-span-4"><dt className="text-muted-foreground">Observações</dt><dd className="whitespace-pre-wrap text-foreground">{p.observacoes}</dd></div>}
            </dl>
          )}
        </section>
      </div>

      <section className={card}>
        <h2 className="mb-3 text-base font-semibold text-foreground">Orçamentos vinculados</h2>
        <div className="w-full overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/40 border-b border-border text-muted-foreground text-xs">
              <tr><th className="px-3 py-2 font-medium">Orçamento</th><th className="px-3 py-2 font-medium">Veículo</th><th className="px-3 py-2 font-medium">Placa</th><th className="px-3 py-2 font-medium hidden sm:table-cell">Data</th><th className="px-3 py-2 font-medium hidden md:table-cell">Status do orçamento</th><th className="px-3 py-2 font-medium text-right">Valor</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {p.orcamentos.map(o => (
                <tr key={o.id}>
                  <td className="px-3 py-2 font-medium"><Link to={`/quotes/${o.id}`} className="text-foreground hover:underline">#{o.numeroOrcamento}</Link></td>
                  <td className="px-3 py-2 text-foreground">{o.veiculo || '—'}</td>
                  <td className="px-3 py-2 text-foreground">{o.placa || '—'}</td>
                  <td className="px-3 py-2 text-foreground hidden sm:table-cell">{formatInstante(o.data)}</td>
                  <td className="px-3 py-2 text-muted-foreground hidden md:table-cell">{o.status}</td>
                  <td className="px-3 py-2 text-right font-semibold text-foreground tabular-nums">{formatBRL(o.valor)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="border-t border-border bg-muted/30"><td className="px-3 py-2 font-bold text-foreground" colSpan={5}>Total</td><td className="px-3 py-2 text-right font-bold text-foreground tabular-nums">{formatBRL(p.valorTotal)}</td></tr></tfoot>
          </table>
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-3 text-base font-semibold text-foreground">Parcelas</h2>
        <div className="w-full overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/40 border-b border-border text-muted-foreground text-xs">
              <tr>
                <th className="px-3 py-2 font-medium">Parcela</th>
                <th className="px-3 py-2 font-medium">Vencimento</th>
                <th className="px-3 py-2 font-medium">Orçamentos</th>
                <th className="px-3 py-2 font-medium text-right">Valor</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium hidden lg:table-cell">Conta a receber</th>
                {mostraBoletos && <th className="px-3 py-2 font-medium">Boleto</th>}
                <th className="px-3 py-2 font-medium text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {p.parcelas.map(x => {
                const aberta = x.status === 'AGUARDANDO' || x.status === 'VENCIDO';
                return (
                  <tr key={x.id}>
                    <td className="px-3 py-2 font-medium text-foreground">{rotuloParcela(x.numero, p.quantidadeParcelas)}</td>
                    <td className="px-3 py-2 text-foreground tabular-nums">
                      {editando && aberta ? (
                        <input type="date" value={form.vencimentos[x.id] || ''} onChange={e => setForm(f => ({ ...f, vencimentos: { ...f.vencimentos, [x.id]: e.target.value } }))} className={`${inputCls} h-9 w-40`} aria-label={`Vencimento da parcela ${x.numero}`} />
                      ) : formatDia(x.vencimento)}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{p.orcamentos.map(o => `#${o.numeroOrcamento}`).join(', ')}</td>
                    <td className="px-3 py-2 text-right font-semibold text-foreground tabular-nums">{formatBRL(x.valor)}</td>
                    <td className="px-3 py-2">
                      <StatusParcelaBadge status={x.status} />
                      {x.dataPagamento && <span className="mt-1 block text-xs text-muted-foreground">em {formatDia(x.dataPagamento)}</span>}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground hidden lg:table-cell">{x.receivable ? `#${x.receivable.numeroRecebimento} (${x.receivable.status})` : '—'}</td>
                    {mostraBoletos && (
                      <td className="px-3 py-2">
                        {x.boleto ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex max-w-[180px] items-center gap-1 truncate text-foreground" title={`${x.boleto.nome}${x.boleto.enviadoPor ? ` — enviado por ${x.boleto.enviadoPor}` : ''}`}><Paperclip size={14} className="shrink-0 text-muted-foreground" /> <span className="truncate">{x.boleto.nome}</span></span>
                            <button type="button" disabled={busyBoleto === x.id} onClick={() => baixarBoleto(x)} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline disabled:opacity-50"><Download size={14} /> Baixar</button>
                            {p.status !== 'CANCELADO' && p.modalidade === 'BOLETO' && x.status !== 'CANCELADO' && (
                              <label className="inline-flex cursor-pointer items-center gap-1 text-sm font-medium text-foreground hover:underline">
                                <Upload size={14} /> Substituir
                                <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={e => { enviarBoleto(x, e.target.files?.[0]); e.target.value = ''; }} />
                              </label>
                            )}
                            {p.status !== 'CANCELADO' && (
                              <button type="button" disabled={busyBoleto === x.id} onClick={() => excluirBoleto(x)} aria-label={`Excluir boleto da parcela ${x.numero}`} className="text-rose-600 hover:text-rose-700 disabled:opacity-50"><Trash2 size={14} /></button>
                            )}
                          </div>
                        ) : p.status !== 'CANCELADO' && p.modalidade === 'BOLETO' && x.status !== 'CANCELADO' ? (
                          <label className="inline-flex cursor-pointer items-center gap-1 text-sm font-medium text-primary hover:underline">
                            {busyBoleto === x.id ? <RefreshCw size={14} className="animate-spin" /> : <Upload size={14} />} Anexar PDF
                            <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={e => { enviarBoleto(x, e.target.files?.[0]); e.target.value = ''; }} />
                          </label>
                        ) : <span className="text-muted-foreground">—</span>}
                      </td>
                    )}
                    <td className="px-3 py-2 text-right">
                      {p.status !== 'CANCELADO' && aberta && x.receivable && (
                        <button type="button" onClick={() => setPagando(x)} className="inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-300"><CheckCircle2 size={14} /> Registrar pagamento</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Cada parcela é uma conta em Contas a Receber. A baixa feita lá (status Recebida) também atualiza o parcelamento. Baixar o boleto não registra pagamento.</p>
      </section>

      {editando && (
        <div className="flex justify-end gap-2">
          <button type="button" className={btnSecondary} onClick={() => setEditando(false)} disabled={salvando}>Descartar</button>
          <button type="button" className={btnPrimary} onClick={salvar} disabled={salvando}><Save size={16} /> {salvando ? 'Salvando…' : 'Salvar alterações'}</button>
        </div>
      )}

      {p.historico && p.historico.length > 0 && (
        <section className={card}>
          <h2 className="mb-3 text-base font-semibold text-foreground">Histórico</h2>
          <ol className="space-y-2">
            {p.historico.map(h => (
              <li key={h.id} className="text-sm">
                <span className="text-muted-foreground tabular-nums">{new Date(h.createdAt).toLocaleString('pt-BR')}</span>
                <span className="text-muted-foreground"> • {h.usuarioNome}</span>
                <p className="text-foreground">{h.descricao}</p>
              </li>
            ))}
          </ol>
        </section>
      )}

      {cancelando && <CancelarParcelamentoModal id={p.id} codigo={p.codigo} onClose={() => setCancelando(false)} onDone={d => { setCancelando(false); setEditando(false); setP(d); }} />}
      {pagando && <PagamentoModal p={p} parcela={pagando} onClose={() => setPagando(null)} onDone={d => { setPagando(null); setP(d); }} />}

      <div className="absolute left-[-9999px] top-[-9999px]" aria-hidden="true">
        <ParcelamentoPdfTemplate ref={pdfRef} data={toPdfData(p)} empresa={p.empresa} />
      </div>
    </div>
  );
}
