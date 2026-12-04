import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Ban, CheckCircle2, Download, Eye, FileDown, FileImage, FileText, History, Paperclip, Pencil, Plus, RefreshCw, Save, ShieldAlert, Trash2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  FORMAS_PAGAMENTO, MODALIDADES, apiError, formaPadrao, formaPagamentoLabel, parcelamentoApi,
  type Comprovante, type FormaPagamento, type Modalidade, type ParcelaDetalhe, type ParcelamentoDetalhe,
} from '../../services/parcelamento';
import {
  formatBRL, formatDia, formatDocumento, formatInstante, hojeIso, STATUS_PARCELA, STATUS_PARCELAMENTO, toPdfData, boletoInvalido, rotuloParcela,
  ACCEPT_COMPROVANTE, MAX_COMPROVANTES_POR_ENVIO, comprovanteInvalido, formatTamanho,
} from '../../utils/parcelamento';
import { useAuth } from '../../hooks/useAuth';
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

function SimpleModal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl ${wide ? 'max-w-2xl' : 'max-w-md'}`}>
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-md p-1 text-muted-foreground hover:bg-muted"><X size={16} /></button>
        </div>
        <div className="space-y-3 overflow-y-auto p-5 text-sm text-foreground">{children}</div>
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
      toast.success(`Pagamento ${codigo} cancelado.`);
      onDone(p);
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível cancelar o pagamento.'));
      setBusy(false);
    }
  };
  return (
    <SimpleModal title={`Cancelar ${codigo}`} onClose={onClose} footer={<>
      <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>Voltar</button>
      <button type="button" className={btnDanger} onClick={enviar} disabled={busy || motivo.trim().length < 3}><Ban size={16} /> {busy ? 'Cancelando…' : 'Cancelar pagamento'}</button>
    </>}>
      <p>As parcelas em aberto serão canceladas em Contas a Receber. Parcelas já pagas e o histórico são mantidos, e os orçamentos ficam liberados para um novo pagamento.</p>
      <label className="block space-y-1.5">
        <span className="font-medium">Motivo <span className="text-rose-600">*</span></span>
        <textarea value={motivo} onChange={e => setMotivo(e.target.value)} rows={3} className={`${inputCls} h-auto py-2`} autoFocus />
      </label>
    </SimpleModal>
  );
}

/** Abre um link (comprovante/boleto) numa nova aba sem ser barrado pelo bloqueador de pop-ups. */
async function abrirEmNovaAba(obterUrl: () => Promise<string>, erro: string) {
  const aba = window.open('', '_blank');
  try {
    const url = await obterUrl();
    if (aba) { aba.opener = null; aba.location.href = url; } else window.open(url, '_blank', 'noopener');
  } catch (e) {
    aba?.close();
    toast.error(apiError(e, erro));
  }
}

const numeroBr = (v: number | null | undefined) => (v == null ? '' : v.toFixed(2).replace('.', ','));
const parseNumeroBr = (v: string) => {
  const limpo = v.trim().replace(/\s|R\$/g, '');
  const n = Number(limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

type FormPagamento = { dataPagamento: string; valorPago: string; formaPagamento: FormaPagamento; contaOrigem: string; observacao: string };

function camposPagamento(f: FormPagamento) {
  return [
    ['Data do pagamento', formatDia(f.dataPagamento)],
    ['Valor pago', Number.isFinite(parseNumeroBr(f.valorPago)) ? formatBRL(parseNumeroBr(f.valorPago)) : '—'],
    ['Forma de pagamento', formaPagamentoLabel(f.formaPagamento)],
    ['Banco / conta de origem', f.contaOrigem.trim() || '—'],
    ['Observação', f.observacao.trim() || '—'],
  ] as const;
}

/**
 * Registrar pagamento de uma parcela em aberto ou editar o de uma parcela já paga
 * (somente administrador). A edição mostra os dados atuais e pede confirmação,
 * listando o que muda, antes de salvar.
 */
function PagamentoModal({ p, parcela, modo, onClose, onDone }: {
  p: ParcelamentoDetalhe; parcela: ParcelaDetalhe; modo: 'registrar' | 'editar'; onClose: () => void; onDone: (p: ParcelamentoDetalhe) => void;
}) {
  const editar = modo === 'editar';
  const inicial: FormPagamento = editar ? {
    dataPagamento: (parcela.dataPagamento || hojeIso()).slice(0, 10),
    valorPago: numeroBr(parcela.valorPago ?? parcela.valor),
    formaPagamento: parcela.formaPagamento || formaPadrao(p.modalidade),
    contaOrigem: parcela.contaOrigem || '',
    observacao: parcela.observacaoPagamento || '',
  } : { dataPagamento: hojeIso(), valorPago: numeroBr(parcela.valor), formaPagamento: formaPadrao(p.modalidade), contaOrigem: '', observacao: '' };
  const [f, setF] = useState<FormPagamento>(inicial);
  const [motivo, setMotivo] = useState('');
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [confirmando, setConfirmando] = useState(false);
  const [busy, setBusy] = useState(false);

  const valor = parseNumeroBr(f.valorPago);
  const erro = !f.dataPagamento ? 'Informe a data do pagamento.'
    : f.dataPagamento > hojeIso() ? 'A data do pagamento não pode ser futura.'
      : !(valor > 0) ? 'Informe um valor pago maior que zero.' : null;
  const antes = camposPagamento(inicial);
  const depois = camposPagamento(f);
  const mudancas = depois.filter((c, i) => c[1] !== antes[i][1]);

  const escolherArquivos = (lista: FileList | null) => {
    const novos = Array.from(lista || []);
    const invalido = novos.map(comprovanteInvalido).find(Boolean);
    if (invalido) { toast.error(invalido); return; }
    setArquivos(a => [...a, ...novos].slice(0, MAX_COMPROVANTES_POR_ENVIO));
  };

  const enviar = async () => {
    if (erro) { toast.error(erro); return; }
    if (editar && !confirmando) { setConfirmando(true); return; }
    setBusy(true);
    const dados = { dataPagamento: f.dataPagamento, valorPago: valor, formaPagamento: f.formaPagamento, contaOrigem: f.contaOrigem.trim() || null, observacao: f.observacao.trim() || null };
    try {
      let r = editar
        ? await parcelamentoApi.editPayment(p.id, parcela.id, { ...dados, motivo: motivo.trim() || undefined })
        : await parcelamentoApi.pay(p.id, parcela.id, dados);
      if (arquivos.length) {
        try {
          r = await parcelamentoApi.uploadComprovantes(p.id, parcela.id, arquivos);
        } catch (e) {
          toast.error(apiError(e, 'Pagamento salvo, mas os comprovantes não foram enviados. Anexe-os novamente em "Comprovantes".'));
        }
      }
      toast.success(editar ? `Pagamento da parcela ${parcela.numero} atualizado. Alteração registrada no histórico.` : `Pagamento da parcela ${parcela.numero} registrado.`);
      onDone(r);
    } catch (e) {
      toast.error(apiError(e, editar ? 'Não foi possível salvar as alterações.' : 'Não foi possível registrar o pagamento.'));
      setBusy(false);
      setConfirmando(false);
    }
  };

  const titulo = `${editar ? 'Editar pagamento' : 'Registrar pagamento'} — parcela ${rotuloParcela(parcela.numero, p.quantidadeParcelas)}`;

  if (confirmando) {
    return (
      <SimpleModal title="Confirmar alteração de pagamento pago" onClose={() => !busy && setConfirmando(false)} wide footer={<>
        <button type="button" className={btnSecondary} onClick={() => setConfirmando(false)} disabled={busy}>Voltar</button>
        <button type="button" className={btnPrimary} onClick={enviar} disabled={busy}><Save size={16} /> {busy ? 'Salvando…' : 'Confirmar alteração'}</button>
      </>}>
        <p>Você está alterando o pagamento da parcela <span className="font-semibold">{rotuloParcela(parcela.numero, p.quantidadeParcelas)}</span> de {p.codigo}, que já está <span className="font-semibold">paga</span>. A parcela continua paga; os dados anteriores ficam guardados no histórico com o seu usuário, a data e a hora.</p>
        {mudancas.length ? (
          <div className="overflow-hidden rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground"><tr><th className="px-3 py-2 font-medium">Campo</th><th className="px-3 py-2 font-medium">Antes</th><th className="px-3 py-2 font-medium">Depois</th></tr></thead>
              <tbody className="divide-y divide-border">
                {mudancas.map(([campo, novo]) => (
                  <tr key={campo}>
                    <td className="px-3 py-2 font-medium">{campo}</td>
                    <td className="px-3 py-2 text-muted-foreground line-through">{antes.find(a => a[0] === campo)?.[1]}</td>
                    <td className="px-3 py-2 font-semibold">{novo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-muted-foreground">Nenhum dado do pagamento foi alterado.</p>}
        {arquivos.length > 0 && <p>{arquivos.length} comprovante(s) novo(s) será(ão) anexado(s).</p>}
        {motivo.trim() && <p><span className="font-medium">Motivo:</span> {motivo.trim()}</p>}
      </SimpleModal>
    );
  }

  return (
    <SimpleModal title={titulo} onClose={onClose} wide={editar} footer={<>
      <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>Voltar</button>
      <button type="button" className={btnPrimary} onClick={enviar} disabled={busy || !!erro || (editar && !mudancas.length && !arquivos.length)}>
        {editar ? <><Save size={16} /> Salvar alterações</> : <><CheckCircle2 size={16} /> {busy ? 'Registrando…' : 'Confirmar pagamento'}</>}
      </button>
    </>}>
      <p>Valor da parcela: <span className="font-semibold">{formatBRL(parcela.valor)}</span> • Vencimento: {formatDia(parcela.vencimento)}</p>
      {editar ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200">
          <p className="flex items-center gap-1.5 font-semibold"><ShieldAlert size={15} /> Parcela já paga</p>
          <p className="mt-1 text-xs">A alteração não muda o status (continua paga) nem o valor da conta a receber. Fica registrada no histórico com os dados anteriores.</p>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            {antes.map(([k, v]) => <div key={k} className="contents"><dt className="text-amber-800/80 dark:text-amber-200/70">{k} (atual)</dt><dd className="truncate font-medium" title={v}>{v}</dd></div>)}
          </dl>
        </div>
      ) : (
        <p className="text-muted-foreground">A conta a receber {parcela.receivable ? `#${parcela.receivable.numeroRecebimento} ` : ''}será marcada como Recebida (mesma baixa do Contas a Receber). Os orçamentos não são marcados como pagos.</p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="font-medium">Data do pagamento <span className="text-rose-600">*</span></span>
          <input type="date" value={f.dataPagamento} max={hojeIso()} onChange={e => setF(x => ({ ...x, dataPagamento: e.target.value }))} className={inputCls} />
        </label>
        <label className="block space-y-1.5">
          <span className="font-medium">Valor pago (R$) <span className="text-rose-600">*</span></span>
          <input inputMode="decimal" value={f.valorPago} onChange={e => setF(x => ({ ...x, valorPago: e.target.value }))} onBlur={() => Number.isFinite(valor) && setF(x => ({ ...x, valorPago: numeroBr(valor) }))} className={`${inputCls} tabular-nums`} />
        </label>
        <label className="block space-y-1.5">
          <span className="font-medium">Forma de pagamento</span>
          <select value={f.formaPagamento} onChange={e => setF(x => ({ ...x, formaPagamento: e.target.value as FormaPagamento }))} className={inputCls}>
            {FORMAS_PAGAMENTO.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="font-medium">Banco / conta de origem</span>
          <input value={f.contaOrigem} maxLength={160} placeholder="Ex.: Itaú ag. 0001 c/c 12345-6" onChange={e => setF(x => ({ ...x, contaOrigem: e.target.value }))} className={inputCls} />
        </label>
        <label className="block space-y-1.5 sm:col-span-2">
          <span className="font-medium">Observação</span>
          <textarea value={f.observacao} maxLength={1000} rows={2} onChange={e => setF(x => ({ ...x, observacao: e.target.value }))} className={`${inputCls} h-auto py-2`} />
        </label>
        {editar && (
          <label className="block space-y-1.5 sm:col-span-2">
            <span className="font-medium">Motivo da alteração</span>
            <input value={motivo} maxLength={500} placeholder="Ex.: valor lançado errado" onChange={e => setMotivo(e.target.value)} className={inputCls} />
          </label>
        )}
        <div className="space-y-1.5 sm:col-span-2">
          <span className="font-medium">{editar ? 'Adicionar comprovantes' : 'Comprovantes'} <span className="font-normal text-muted-foreground">(PDF ou imagem, até 10 MB cada)</span></span>
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border p-3 text-muted-foreground transition-colors hover:border-primary/50">
            <Upload size={15} /> Selecionar arquivos
            <input type="file" multiple accept={ACCEPT_COMPROVANTE} className="hidden" onChange={e => { escolherArquivos(e.target.files); e.target.value = ''; }} />
          </label>
          {arquivos.map((a, i) => (
            <div key={`${a.name}-${i}`} className="flex items-center justify-between rounded-md bg-muted/40 px-2 py-1 text-xs">
              <span className="truncate">{a.name} <span className="text-muted-foreground">({formatTamanho(a.size)})</span></span>
              <button type="button" onClick={() => setArquivos(l => l.filter((_, j) => j !== i))} aria-label={`Remover ${a.name}`} className="rounded p-0.5 text-rose-600 hover:bg-rose-500/10"><X size={13} /></button>
            </div>
          ))}
        </div>
      </div>
      {erro && <p className="text-xs font-medium text-rose-600">{erro}</p>}
    </SimpleModal>
  );
}

const iconeArquivo = (c: Comprovante) => (c.contentType.startsWith('image/') ? <FileImage size={15} className="shrink-0 text-primary/70" /> : <FileText size={15} className="shrink-0 text-primary/70" />);

/** Comprovantes de uma parcela: ver, incluir, substituir, excluir e consultar os anteriores. */
function ComprovantesModal({ p, parcela, isAdmin, onClose, onChange }: {
  p: ParcelamentoDetalhe; parcela: ParcelaDetalhe; isAdmin: boolean; onClose: () => void; onChange: (p: ParcelamentoDetalhe) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [verAnteriores, setVerAnteriores] = useState(false);
  const ativos = parcela.comprovantes || [];
  const removidos = parcela.comprovantesRemovidos || [];
  const paga = parcela.status === 'PAGO';
  const podeIncluir = parcela.status !== 'CANCELADO' && (p.status !== 'CANCELADO' || paga);
  // Em parcela paga, substituir/excluir é do administrador (o servidor confere)
  const podeAlterar = podeIncluir && (!paga || isAdmin);

  const ver = (c: Comprovante) => abrirEmNovaAba(async () => (await parcelamentoApi.comprovanteUrl(p.id, parcela.id, c.id)).url, 'Não foi possível abrir o comprovante.');

  const incluir = async (lista: FileList | null) => {
    const files = Array.from(lista || []);
    if (!files.length) return;
    const invalido = files.map(comprovanteInvalido).find(Boolean);
    if (invalido) { toast.error(invalido); return; }
    if (files.length > MAX_COMPROVANTES_POR_ENVIO) { toast.error(`Envie no máximo ${MAX_COMPROVANTES_POR_ENVIO} comprovantes por vez.`); return; }
    setBusy('novo');
    try {
      onChange(await parcelamentoApi.uploadComprovantes(p.id, parcela.id, files));
      toast.success(files.length > 1 ? `${files.length} comprovantes anexados.` : 'Comprovante anexado.');
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível anexar o comprovante.'));
    } finally {
      setBusy(null);
    }
  };

  const substituir = async (c: Comprovante, file?: File | null) => {
    if (!file) return;
    const invalido = comprovanteInvalido(file);
    if (invalido) { toast.error(invalido); return; }
    if (!window.confirm(`Substituir "${c.nome}" por "${file.name}"? O arquivo anterior fica guardado no histórico.`)) return;
    setBusy(c.id);
    try {
      onChange(await parcelamentoApi.replaceComprovante(p.id, parcela.id, c.id, file));
      toast.success('Comprovante substituído.');
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível substituir o comprovante.'));
    } finally {
      setBusy(null);
    }
  };

  const excluir = async (c: Comprovante) => {
    if (!window.confirm(`Excluir o comprovante "${c.nome}"? Ele sai da lista, mas o arquivo fica guardado para auditoria.`)) return;
    setBusy(c.id);
    try {
      onChange(await parcelamentoApi.deleteComprovante(p.id, parcela.id, c.id));
      toast.success('Comprovante excluído.');
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível excluir o comprovante.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <SimpleModal title={`Comprovantes — parcela ${rotuloParcela(parcela.numero, p.quantidadeParcelas)}`} onClose={onClose} wide footer={<>
      <button type="button" className={btnSecondary} onClick={onClose}>Fechar</button>
      {podeIncluir && (
        <label className={`${btnPrimary} cursor-pointer ${busy ? 'pointer-events-none opacity-50' : ''}`}>
          {busy === 'novo' ? <RefreshCw size={16} className="animate-spin" /> : <Plus size={16} />} Incluir comprovante
          <input type="file" multiple accept={ACCEPT_COMPROVANTE} className="hidden" onChange={e => { incluir(e.target.files); e.target.value = ''; }} />
        </label>
      )}
    </>}>
      <p className="text-muted-foreground">
        {formatBRL(parcela.valor)} • vencimento {formatDia(parcela.vencimento)} • {STATUS_PARCELA[parcela.status]?.label || parcela.status}
        {parcela.dataPagamento ? ` em ${formatDia(parcela.dataPagamento)}` : ''}
      </p>
      {paga && !isAdmin && ativos.length > 0 && (
        <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">Parcela paga: você pode incluir comprovantes. Substituir ou excluir é feito pelo administrador.</p>
      )}
      {ativos.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-6 text-center text-muted-foreground">Nenhum comprovante anexado.</div>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {ativos.map(c => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                {iconeArquivo(c)}
                <div className="min-w-0">
                  <p className="truncate font-medium" title={c.nome}>{c.nome}</p>
                  <p className="text-xs text-muted-foreground">{formatTamanho(c.tamanho)} • {new Date(c.enviadoEm).toLocaleString('pt-BR')} • {c.enviadoPor}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button type="button" onClick={() => ver(c)} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"><Eye size={14} /> Visualizar</button>
                {podeAlterar && (
                  <>
                    <label className={`inline-flex cursor-pointer items-center gap-1 text-sm font-medium text-foreground hover:underline ${busy === c.id ? 'pointer-events-none opacity-50' : ''}`}>
                      <Upload size={14} /> Substituir
                      <input type="file" accept={ACCEPT_COMPROVANTE} className="hidden" onChange={e => { substituir(c, e.target.files?.[0]); e.target.value = ''; }} />
                    </label>
                    <button type="button" disabled={busy === c.id} onClick={() => excluir(c)} aria-label={`Excluir ${c.nome}`} className="text-rose-600 hover:text-rose-700 disabled:opacity-50"><Trash2 size={14} /></button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {removidos.length > 0 && (
        <div>
          <button type="button" onClick={() => setVerAnteriores(v => !v)} className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
            <History size={13} /> {verAnteriores ? 'Ocultar' : 'Ver'} comprovantes substituídos/excluídos ({removidos.length})
          </button>
          {verAnteriores && (
            <ul className="mt-2 divide-y divide-border rounded-lg border border-border bg-muted/20">
              {removidos.map(c => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    {iconeArquivo(c)}
                    <div className="min-w-0">
                      <p className="truncate font-medium text-muted-foreground line-through" title={c.nome}>{c.nome}</p>
                      <p className="text-muted-foreground">Enviado por {c.enviadoPor} em {new Date(c.enviadoEm).toLocaleString('pt-BR')} • removido por {c.removidoPor || '—'} em {c.removidoEm ? new Date(c.removidoEm).toLocaleString('pt-BR') : '—'}</p>
                    </div>
                  </div>
                  <button type="button" onClick={() => ver(c)} className="inline-flex items-center gap-1 font-medium text-primary hover:underline"><Eye size={13} /> Visualizar</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </SimpleModal>
  );
}

const ROTULOS_DADOS: Record<string, string> = {
  parcela: 'Parcela', dataPagamento: 'Data do pagamento', valorPago: 'Valor pago', formaPagamento: 'Forma de pagamento',
  contaOrigem: 'Banco / conta de origem', observacao: 'Observação', motivo: 'Motivo', modalidade: 'Modalidade',
  modalidadeDescricao: 'Descrição da modalidade', observacoes: 'Observações', vencimentos: 'Vencimentos', comprovante: 'Comprovante',
  comprovantes: 'Comprovantes',
};

function valorDado(k: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (k === 'valorPago' && typeof v === 'number') return formatBRL(v);
  if (k === 'dataPagamento' && typeof v === 'string') return formatDia(v);
  if (k === 'formaPagamento') return formaPagamentoLabel(String(v));
  if (k === 'modalidade') return MODALIDADES.find(m => m.value === v)?.label || String(v);
  if (k === 'vencimentos' && Array.isArray(v)) return v.map((x: any) => `${x.parcela}: ${formatDia(x.vencimento)}`).join(', ');
  if (Array.isArray(v)) return v.join(', ');
  return String(v);
}

/** Dados anteriores e novos de uma alteração registrada no histórico. */
function DadosAlteracao({ antes, depois }: { antes?: Record<string, unknown> | null; depois?: Record<string, unknown> | null }) {
  const chaves = [...new Set([...Object.keys(antes || {}), ...Object.keys(depois || {})])].filter(k => k !== 'anexoId');
  if (!chaves.length) return null;
  return (
    <div className="mt-1.5 overflow-x-auto rounded-md border border-border">
      <table className="w-full text-left text-xs">
        <thead className="bg-muted/40 text-muted-foreground"><tr><th className="px-2 py-1 font-medium">Campo</th><th className="px-2 py-1 font-medium">Antes</th><th className="px-2 py-1 font-medium">Depois</th></tr></thead>
        <tbody className="divide-y divide-border">
          {chaves.map(k => (
            <tr key={k}>
              <td className="px-2 py-1 text-muted-foreground">{ROTULOS_DADOS[k] || k}</td>
              <td className="px-2 py-1">{antes ? valorDado(k, antes[k]) : '—'}</td>
              <td className="px-2 py-1 font-medium">{depois ? valorDado(k, depois[k]) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
  const [pagando, setPagando] = useState<{ parcela: ParcelaDetalhe; modo: 'registrar' | 'editar' } | null>(null);
  const [comprovantesDe, setComprovantesDe] = useState<string | null>(null);
  const [confirmarEdicao, setConfirmarEdicao] = useState(false);
  const isAdmin = !!useAuth().user?.roleAdmin;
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
          if (d.status === 'ATIVO' || (d.status === 'CONCLUIDO' && isAdmin)) iniciarEdicao(d);
          setParams({}, { replace: true });
        }
      })
      .catch(e => { if (ativo) setErro(apiError(e, 'Não foi possível carregar o pagamento.')); });
    return () => { ativo = false; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (erro) return <div className="py-20 text-center text-sm text-muted-foreground">{erro} <Link to="/financial/parcelamentos" className="text-primary hover:underline">Voltar</Link></div>;
  if (!p) return <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground"><RefreshCw size={16} className="animate-spin" /> Carregando…</div>;

  const ativo = p.status === 'ATIVO';
  // Pagamento concluído (todas as parcelas pagas) só é editado pelo administrador, com confirmação
  const concluido = p.status === 'CONCLUIDO';
  const podeEditar = ativo || (concluido && isAdmin);
  const mostraBoletos = p.modalidade === 'BOLETO' || p.parcelas.some(x => x.boleto);

  const salvar = async () => {
    if (concluido && !confirmarEdicao) { setConfirmarEdicao(true); return; }
    setConfirmarEdicao(false);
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
      toast.success(concluido ? 'Pagamento atualizado. Alteração registrada no histórico.' : 'Pagamento atualizado.');
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível salvar.'));
    } finally {
      setSalvando(false);
    }
  };

  const baixarBoleto = async (parcela: ParcelaDetalhe) => {
    setBusyBoleto(parcela.id);
    await abrirEmNovaAba(async () => (await parcelamentoApi.boletoUrl(p.id, parcela.id)).url, 'Não foi possível abrir o boleto.');
    setBusyBoleto(null);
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
          <button type="button" className={btnSecondary} disabled={isGeneratingPdf} onClick={() => generatePdf(pdfRef.current, `parcelamento-${p.codigo}.pdf`, { title: `Pagamento ${p.codigo}`, viewerPath: `/financial/parcelamentos/${p.id}/pdf` })}>
            <FileDown size={16} /> {isGeneratingPdf ? 'Gerando…' : 'Gerar PDF'}
          </button>
          {podeEditar && !editando && <button type="button" className={btnSecondary} onClick={() => iniciarEdicao(p)}><Pencil size={16} /> Editar</button>}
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
              {concluido && <p className="flex items-center gap-1.5 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 sm:col-span-2"><ShieldAlert size={14} /> Pagamento concluído: a alteração não muda o status e fica registrada no histórico com os dados anteriores.</p>}
              <p className="text-xs text-muted-foreground sm:col-span-2">Os vencimentos das parcelas em aberto podem ser alterados na tabela abaixo. Os dados de cada pagamento (data, valor, forma, conta e comprovantes) são alterados em "Editar pagamento" na parcela. Para mudar orçamentos, valores ou a quantidade de parcelas, cancele e crie um novo pagamento.</p>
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
                <th className="px-3 py-2 font-medium hidden 2xl:table-cell">Orçamentos</th>
                <th className="px-3 py-2 font-medium text-right">Valor</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium hidden xl:table-cell">Conta a receber</th>
                {mostraBoletos && <th className="px-3 py-2 font-medium">Boleto</th>}
                <th className="px-3 py-2 font-medium">Comprovantes</th>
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
                    <td className="px-3 py-2 text-muted-foreground hidden 2xl:table-cell">{p.orcamentos.map(o => `#${o.numeroOrcamento}`).join(', ')}</td>
                    <td className="px-3 py-2 text-right font-semibold text-foreground tabular-nums">{formatBRL(x.valor)}</td>
                    <td className="px-3 py-2">
                      <StatusParcelaBadge status={x.status} />
                      {x.status === 'PAGO' && (
                        <span className="mt-1 block text-xs text-muted-foreground" title={[x.contaOrigem && `Conta: ${x.contaOrigem}`, x.observacaoPagamento && `Obs.: ${x.observacaoPagamento}`].filter(Boolean).join('\n') || undefined}>
                          {x.dataPagamento ? `em ${formatDia(x.dataPagamento)}` : ''}
                          {x.valorPago != null && Math.round(x.valorPago * 100) !== Math.round(x.valor * 100) ? ` • ${formatBRL(x.valorPago)}` : ''}
                          {x.formaPagamentoLabel ? ` • ${x.formaPagamentoLabel}` : ''}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground hidden xl:table-cell">{x.receivable ? `#${x.receivable.numeroRecebimento} (${x.receivable.status})` : '—'}</td>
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
                    <td className="px-3 py-2">
                      {(() => {
                        const n = x.comprovantes?.length || 0;
                        const podeIncluir = x.status !== 'CANCELADO' && (p.status !== 'CANCELADO' || x.status === 'PAGO');
                        if (!n && !podeIncluir && !x.comprovantesRemovidos?.length) return <span className="text-muted-foreground">—</span>;
                        return (
                          <button type="button" onClick={() => setComprovantesDe(x.id)} className={`inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium hover:underline ${n ? 'text-foreground' : 'text-primary'}`}>
                            <Paperclip size={14} className={n ? 'text-muted-foreground' : ''} /> {n ? `${n} anexo${n > 1 ? 's' : ''}` : 'Anexar'}
                          </button>
                        );
                      })()}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {p.status !== 'CANCELADO' && aberta && x.receivable && (
                        <button type="button" onClick={() => setPagando({ parcela: x, modo: 'registrar' })} className="inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-300"><CheckCircle2 size={14} /> Registrar pagamento</button>
                      )}
                      {x.status === 'PAGO' && isAdmin && (
                        <button type="button" onClick={() => setPagando({ parcela: x, modo: 'editar' })} className="inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium text-foreground hover:underline"><Pencil size={14} /> Editar pagamento</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Cada parcela é uma conta em Contas a Receber. A baixa feita lá (status Recebida) também atualiza o pagamento. Baixar o boleto não registra pagamento.{isAdmin ? '' : ' Parcelas já pagas só podem ser editadas pelo administrador.'}</p>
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
                {(h.dadosAnteriores || h.dadosNovos) && ['PAGAMENTO_EDITADO', 'EDITADO'].includes(h.acao) && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs font-medium text-primary">Ver dados anteriores</summary>
                    <DadosAlteracao antes={h.dadosAnteriores} depois={h.dadosNovos} />
                  </details>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {cancelando && <CancelarParcelamentoModal id={p.id} codigo={p.codigo} onClose={() => setCancelando(false)} onDone={d => { setCancelando(false); setEditando(false); setP(d); }} />}
      {pagando && <PagamentoModal p={p} parcela={pagando.parcela} modo={pagando.modo} onClose={() => setPagando(null)} onDone={d => { setPagando(null); setP(d); }} />}
      {comprovantesDe && (() => {
        const parcela = p.parcelas.find(x => x.id === comprovantesDe);
        return parcela ? <ComprovantesModal p={p} parcela={parcela} isAdmin={isAdmin} onClose={() => setComprovantesDe(null)} onChange={setP} /> : null;
      })()}
      {confirmarEdicao && (
        <SimpleModal title={`Confirmar alteração de ${p.codigo}`} onClose={() => setConfirmarEdicao(false)} footer={<>
          <button type="button" className={btnSecondary} onClick={() => setConfirmarEdicao(false)}>Voltar</button>
          <button type="button" className={btnPrimary} onClick={salvar} disabled={salvando}><Save size={16} /> Confirmar alteração</button>
        </>}>
          <p>Este pagamento já está <span className="font-semibold">concluído</span> (todas as parcelas pagas). O status não muda, e os dados anteriores ficam registrados no histórico com o seu usuário, a data e a hora.</p>
        </SimpleModal>
      )}

      <div className="absolute left-[-9999px] top-[-9999px]" aria-hidden="true">
        <ParcelamentoPdfTemplate ref={pdfRef} data={toPdfData(p)} empresa={p.empresa} />
      </div>
    </div>
  );
}
