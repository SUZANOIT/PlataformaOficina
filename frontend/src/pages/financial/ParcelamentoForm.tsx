import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Check, FileDown, Paperclip, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { MODALIDADES, apiError, modalidadeLabel, parcelamentoApi, type EmpresaPdf, type Modalidade, type OrcamentoDisponivel } from '../../services/parcelamento';
import { MAX_PARCELAS, boletoInvalido, formatBRL, formatDia, formatDocumento, formatInstante, hojeIso, isIsoDate, previewCronograma, totalOrcamentos, rotuloParcela } from '../../utils/parcelamento';
import { ParcelamentoPdfTemplate, type ParcelamentoPdfData } from '../../components/ParcelamentoPdfTemplate';
import { useGeneratePdf } from '../../hooks/useGeneratePdf';

type Cliente = { id: string; nome: string; empresa: string | null; cnpj: string | null };

const inputCls = 'w-full h-10 bg-background border border-border rounded-lg text-sm px-3 text-foreground placeholder:text-muted-foreground focus:ring-1 focus:ring-primary focus:outline-none';
const card = 'bg-card border border-border rounded-xl p-5 shadow-xs';
const sectionTitle = 'text-base font-semibold text-foreground';
const btnPrimary = 'inline-flex items-center justify-center gap-2 px-4 py-2 bg-primary text-primary-foreground font-semibold text-sm rounded-xl hover:bg-primary/95 transition-all shadow-sm disabled:opacity-50';
const btnSecondary = 'inline-flex items-center justify-center gap-2 px-4 py-2 border border-border bg-background text-foreground font-medium text-sm rounded-xl hover:bg-muted transition-all disabled:opacity-50';

function ClienteCombobox({ value, onChange }: { value: Cliente | null; onChange: (c: Cliente | null) => void }) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Cliente[]>([]);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      setLoading(true);
      parcelamentoApi.clientes(search).then(setOptions).catch(() => setOptions([])).finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [search, open]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  if (value) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2">
        <div>
          <p className="text-sm font-semibold text-foreground">{value.empresa || value.nome}</p>
          <p className="text-xs text-muted-foreground">{value.cnpj ? formatDocumento(value.cnpj) : 'Sem CPF/CNPJ cadastrado'}</p>
        </div>
        <button type="button" onClick={() => onChange(null)} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><X size={14} /> Trocar</button>
      </div>
    );
  }

  return (
    <div className="relative" ref={boxRef}>
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} />
      <input
        role="combobox"
        aria-expanded={open}
        aria-label="Cliente"
        value={search}
        onFocus={() => setOpen(true)}
        onChange={e => { setSearch(e.target.value); setOpen(true); }}
        placeholder="Buscar cliente por nome ou CPF/CNPJ…"
        className={`${inputCls} pl-9`}
      />
      {open && (
        <ul role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-border bg-card shadow-lg">
          {loading && <li className="px-3 py-2 text-sm text-muted-foreground">Buscando…</li>}
          {!loading && options.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">Nenhum cliente encontrado.</li>}
          {!loading && options.map(c => (
            <li key={c.id} role="option" aria-selected={false}>
              <button type="button" onClick={() => { onChange(c); setOpen(false); setSearch(''); }} className="w-full px-3 py-2 text-left hover:bg-muted">
                <span className="block text-sm font-medium text-foreground">{c.empresa || c.nome}</span>
                <span className="block text-xs text-muted-foreground">{c.cnpj ? formatDocumento(c.cnpj) : '—'}{c.empresa && c.nome !== c.empresa ? ` • ${c.nome}` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Gestão Financeira > Parcelamento > Novo: cadastro e confirmação. */
export function ParcelamentoForm() {
  const navigate = useNavigate();
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [orcamentos, setOrcamentos] = useState<OrcamentoDisponivel[]>([]);
  const [loadingOrc, setLoadingOrc] = useState(false);
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [modalidade, setModalidade] = useState<Modalidade | ''>('');
  const [modalidadeDescricao, setModalidadeDescricao] = useState('');
  const [quantidade, setQuantidade] = useState('1');
  const [primeira, setPrimeira] = useState(hojeIso());
  const [observacoes, setObservacoes] = useState('');
  const [boletosEscolhidos, setBoletos] = useState<Record<number, File>>({});
  const [etapa, setEtapa] = useState<'editar' | 'confirmar'>('editar');
  const [salvando, setSalvando] = useState(false);
  // Mesma chave em todas as tentativas desta tela: o backend não gera as parcelas duas vezes
  const [chaveConfirmacao] = useState(() => crypto.randomUUID());
  const pdfRef = useRef<HTMLDivElement>(null);
  const { generatePdf, isGeneratingPdf } = useGeneratePdf();
  const [empresa, setEmpresa] = useState<EmpresaPdf | null>(null);
  useEffect(() => { parcelamentoApi.empresa().then(setEmpresa).catch(() => undefined); }, []);

  const escolherCliente = (c: Cliente | null) => {
    setCliente(c);
    setSelecionados(new Set());
    setOrcamentos([]);
    if (!c) return;
    setLoadingOrc(true);
    parcelamentoApi.orcamentosDisponiveis(c.id)
      .then(setOrcamentos)
      .catch(e => toast.error(apiError(e, 'Não foi possível carregar os orçamentos do cliente.')))
      .finally(() => setLoadingOrc(false));
  };

  const escolhidos = useMemo(() => orcamentos.filter(o => selecionados.has(o.id)).sort((a, b) => a.numeroOrcamento - b.numeroOrcamento), [orcamentos, selecionados]);
  const total = totalOrcamentos(escolhidos);
  const qtd = Number(quantidade);
  const cronograma = useMemo(
    () => previewCronograma(escolhidos.map(o => ({ id: o.id, numeroOrcamento: o.numeroOrcamento, valor: o.valor })), qtd, primeira),
    [escolhidos, qtd, primeira],
  );
  const elegiveis = orcamentos.filter(o => o.elegivel);

  // Só valem boletos da modalidade Boleto e de parcelas que existem
  const boletos: Record<number, File> = useMemo(() => (modalidade === 'BOLETO'
    ? Object.fromEntries(Object.entries(boletosEscolhidos).filter(([n]) => Number(n) <= qtd))
    : {}), [boletosEscolhidos, modalidade, qtd]);

  const toggle = (id: string) => setSelecionados(prev => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const toggleTodos = () => setSelecionados(prev => (prev.size === elegiveis.length ? new Set() : new Set(elegiveis.map(o => o.id))));

  const escolherBoleto = (numero: number, file?: File | null) => {
    if (!file) return;
    const erro = boletoInvalido(file);
    if (erro) { toast.error(erro); return; }
    setBoletos(prev => ({ ...prev, [numero]: file }));
  };

  const problemas: string[] = [];
  if (!cliente) problemas.push('Selecione o cliente.');
  if (cliente && escolhidos.length === 0) problemas.push('Selecione ao menos um orçamento.');
  if (!modalidade) problemas.push('Selecione a modalidade de pagamento.');
  if (!Number.isInteger(qtd) || qtd < 1 || qtd > MAX_PARCELAS) problemas.push(`Informe de 1 a ${MAX_PARCELAS} parcelas.`);
  if (!isIsoDate(primeira)) problemas.push('Informe a data da 1ª parcela.');
  if (escolhidos.length && Number.isInteger(qtd) && qtd >= 1 && cronograma.length === 0 && isIsoDate(primeira)) problemas.push('O valor total não permite essa quantidade de parcelas.');

  const mLabel = modalidade === 'OUTRO' && modalidadeDescricao.trim() ? `Outro (${modalidadeDescricao.trim()})` : modalidadeLabel(modalidade);
  const pdfData: ParcelamentoPdfData | null = cliente ? {
    codigo: null, status: null, modalidadeLabel: mLabel, observacoes, valorTotal: total,
    cliente: { nome: cliente.empresa || cliente.nome, documento: cliente.cnpj },
    orcamentos: escolhidos.map(o => ({ numeroOrcamento: o.numeroOrcamento, veiculo: o.veiculo, placa: o.placa, data: o.data, valor: o.valor })),
    parcelas: cronograma.map(p => ({ ...p, status: 'AGUARDANDO', boletoNome: boletos[p.numero]?.name || null })),
  } : null;

  const confirmar = async () => {
    if (!cliente || !modalidade) return;
    setSalvando(true);
    try {
      const p = await parcelamentoApi.create({
        clientId: cliente.id, quoteIds: escolhidos.map(o => o.id), modalidade,
        modalidadeDescricao: modalidade === 'OUTRO' ? modalidadeDescricao : undefined,
        quantidadeParcelas: qtd, dataPrimeiraParcela: primeira, observacoes, chaveConfirmacao,
      }, boletos);
      toast.success(p.jaGerado
        ? `O parcelamento ${p.codigo} já tinha sido gerado. Nenhum lançamento foi duplicado.`
        : `Parcelamento ${p.codigo} criado: ${p.quantidadeParcelas} parcela${p.quantidadeParcelas > 1 ? 's' : ''} lançada${p.quantidadeParcelas > 1 ? 's' : ''} em Contas a Receber.`);
      navigate(`/financial/parcelamentos/${p.id}`, { replace: true });
    } catch (e) {
      toast.error(apiError(e, 'Não foi possível criar o parcelamento.'));
      setSalvando(false);
    }
  };

  /** previa: só o cronograma (etapa 4); boletos: anexos por parcela (etapa 5); confirmar: tudo, sem edição. */
  const tabelaParcelas = (modo: 'previa' | 'boletos' | 'confirmar') => {
    const comBoleto = modalidade === 'BOLETO' && modo !== 'previa';
    const editavel = modo === 'boletos';
    return (
    <div className="w-full overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/40 border-b border-border text-muted-foreground text-xs">
          <tr>
            <th className="px-3 py-2 font-medium">Parcela</th>
            <th className="px-3 py-2 font-medium">Vencimento</th>
            <th className="px-3 py-2 font-medium">Orçamentos</th>
            <th className="px-3 py-2 font-medium text-right">Valor</th>
            {comBoleto && <th className="px-3 py-2 font-medium">Boleto (PDF)</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {cronograma.map(p => (
            <tr key={p.numero}>
              <td className="px-3 py-2 text-foreground font-medium">{rotuloParcela(p.numero, cronograma.length)}</td>
              <td className="px-3 py-2 text-foreground tabular-nums">{formatDia(p.vencimento)}</td>
              <td className="px-3 py-2 text-muted-foreground">{p.orcamentos.map(o => `#${o.numeroOrcamento}`).join(', ')}</td>
              <td className="px-3 py-2 text-right font-semibold text-foreground tabular-nums">{formatBRL(p.valor)}</td>
              {comBoleto && (
                <td className="px-3 py-2">
                  {boletos[p.numero] ? (
                    <span className="inline-flex items-center gap-2 text-foreground">
                      <Paperclip size={14} className="text-muted-foreground" />
                      <span className="max-w-[180px] truncate" title={boletos[p.numero].name}>{boletos[p.numero].name}</span>
                      {editavel && (
                        <button type="button" aria-label={`Remover boleto da parcela ${p.numero}`} onClick={() => setBoletos(prev => { const n = { ...prev }; delete n[p.numero]; return n; })} className="text-rose-600 hover:text-rose-700"><Trash2 size={14} /></button>
                      )}
                    </span>
                  ) : editavel ? (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-primary hover:underline">
                      <Paperclip size={14} /> Anexar PDF
                      <input type="file" accept="application/pdf,.pdf" className="hidden" aria-label={`Boleto da parcela ${p.numero}`} onChange={e => { escolherBoleto(p.numero, e.target.files?.[0]); e.target.value = ''; }} />
                    </label>
                  ) : <span className="text-muted-foreground">Sem boleto</span>}
                </td>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border bg-muted/30">
            <td className="px-3 py-2 font-bold text-foreground" colSpan={3}>Total</td>
            <td className="px-3 py-2 text-right font-bold text-foreground tabular-nums">{formatBRL(cronograma.reduce((s, p) => s + Math.round(p.valor * 100), 0) / 100)}</td>
            {comBoleto && <td />}
          </tr>
        </tfoot>
      </table>
    </div>
    );
  };

  const tabelaOrcamentosEscolhidos = (
    <div className="w-full overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/40 border-b border-border text-muted-foreground text-xs">
          <tr><th className="px-3 py-2 font-medium">Orçamento</th><th className="px-3 py-2 font-medium">Veículo</th><th className="px-3 py-2 font-medium">Placa</th><th className="px-3 py-2 font-medium text-right">Valor</th></tr>
        </thead>
        <tbody className="divide-y divide-border">
          {escolhidos.map(o => (
            <tr key={o.id}>
              <td className="px-3 py-2 font-medium text-foreground">#{o.numeroOrcamento}</td>
              <td className="px-3 py-2 text-foreground">{o.veiculo || '—'}</td>
              <td className="px-3 py-2 text-foreground">{o.placa || '—'}</td>
              <td className="px-3 py-2 text-right text-foreground tabular-nums">{formatBRL(o.valor)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr className="border-t border-border bg-muted/30"><td className="px-3 py-2 font-bold text-foreground" colSpan={3}>Total</td><td className="px-3 py-2 text-right font-bold text-foreground tabular-nums">{formatBRL(total)}</td></tr></tfoot>
      </table>
    </div>
  );

  if (etapa === 'confirmar' && cliente && pdfData) {
    const qtdBoletos = Object.keys(boletos).length;
    return (
      <div className="space-y-6 pb-12 max-w-5xl">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Confirmar parcelamento</h1>
          <p className="text-muted-foreground text-sm">Confira os dados. Ao confirmar, as parcelas são lançadas em Contas a Receber e os orçamentos ficam vinculados a este parcelamento.</p>
        </div>
        <div className={card}>
          <h2 className={sectionTitle}>Cliente</h2>
          <p className="mt-2 text-sm text-foreground"><span className="font-semibold">{cliente.empresa || cliente.nome}</span> — CPF/CNPJ: {cliente.cnpj ? formatDocumento(cliente.cnpj) : 'não informado'}</p>
        </div>
        <div className={card}>
          <h2 className={`${sectionTitle} mb-3`}>Orçamentos selecionados</h2>
          {tabelaOrcamentosEscolhidos}
        </div>
        <div className={card}>
          <h2 className={sectionTitle}>Resumo financeiro</h2>
          <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4 text-sm">
            <div><dt className="text-muted-foreground">Valor total</dt><dd className="font-semibold text-foreground">{formatBRL(total)}</dd></div>
            <div><dt className="text-muted-foreground">Parcelas</dt><dd className="font-semibold text-foreground">{qtd}x</dd></div>
            <div><dt className="text-muted-foreground">Modalidade</dt><dd className="font-semibold text-foreground">{mLabel}</dd></div>
            <div><dt className="text-muted-foreground">1ª parcela</dt><dd className="font-semibold text-foreground">{formatDia(primeira)}</dd></div>
          </dl>
          {observacoes.trim() && <p className="mt-3 text-sm text-foreground"><span className="text-muted-foreground">Observações:</span> {observacoes}</p>}
        </div>
        <div className={card}>
          <h2 className={`${sectionTitle} mb-3`}>Parcelas{modalidade === 'BOLETO' ? ` • ${qtdBoletos} de ${qtd} com boleto` : ''}</h2>
          {tabelaParcelas('confirmar')}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <button type="button" className={btnSecondary} onClick={() => setEtapa('editar')} disabled={salvando}><ArrowLeft size={16} /> Voltar e editar</button>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" className={btnSecondary} disabled={isGeneratingPdf} onClick={() => generatePdf(pdfRef.current, 'parcelamento-previa.pdf', { title: 'Prévia do parcelamento' })}>
              <FileDown size={16} /> {isGeneratingPdf ? 'Gerando…' : 'Pré-visualizar PDF'}
            </button>
            <button type="button" className={btnPrimary} onClick={confirmar} disabled={salvando}>
              {salvando ? <RefreshCw size={16} className="animate-spin" /> : <Check size={16} />} {salvando ? 'Confirmando…' : 'Confirmar parcelamento'}
            </button>
          </div>
        </div>
        <div className="absolute left-[-9999px] top-[-9999px]" aria-hidden="true">
          <ParcelamentoPdfTemplate ref={pdfRef} data={pdfData} empresa={empresa} />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12 max-w-5xl">
      <div className="flex items-center gap-3">
        <Link to="/financial/parcelamentos" className="p-2 rounded-lg hover:bg-muted text-muted-foreground" aria-label="Voltar"><ArrowLeft size={18} /></Link>
        <div>
          <h1 className="text-2xl font-bold text-foreground">Novo Parcelamento</h1>
          <p className="text-muted-foreground text-sm">Os valores dos orçamentos não são alterados: o parcelamento só organiza o recebimento.</p>
        </div>
      </div>

      <section className={card}>
        <h2 className={`${sectionTitle} mb-3`}>1. Cliente <span className="text-rose-600">*</span></h2>
        <ClienteCombobox value={cliente} onChange={escolherCliente} />
      </section>

      {cliente && (
        <section className={card}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className={sectionTitle}>2. Orçamentos do cliente</h2>
            {elegiveis.length > 1 && (
              <button type="button" onClick={toggleTodos} className="text-sm font-medium text-primary hover:underline">
                {selecionados.size === elegiveis.length ? 'Desmarcar todos' : 'Selecionar todos'}
              </button>
            )}
          </div>
          {loadingOrc ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Carregando orçamentos…</p>
          ) : orcamentos.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Este cliente não tem orçamentos disponíveis para parcelamento (pagos e já parcelados não aparecem).</p>
          ) : (
            <div className="w-full overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted/40 border-b border-border text-muted-foreground text-xs">
                  <tr>
                    <th className="px-3 py-2 w-10"><span className="sr-only">Selecionar</span></th>
                    <th className="px-3 py-2 font-medium">Orçamento</th>
                    <th className="px-3 py-2 font-medium hidden sm:table-cell">Veículo</th>
                    <th className="px-3 py-2 font-medium">Placa</th>
                    <th className="px-3 py-2 font-medium hidden md:table-cell">Data</th>
                    <th className="px-3 py-2 font-medium text-right">Valor</th>
                    <th className="px-3 py-2 font-medium hidden md:table-cell">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {orcamentos.map(o => (
                    <tr key={o.id} className={o.elegivel ? 'cursor-pointer hover:bg-muted/30' : 'opacity-60'} onClick={() => o.elegivel && toggle(o.id)}>
                      <td className="px-3 py-2">
                        <input type="checkbox" checked={selecionados.has(o.id)} disabled={!o.elegivel} onChange={() => toggle(o.id)} onClick={e => e.stopPropagation()} aria-label={`Selecionar orçamento ${o.numeroOrcamento}`} className="h-4 w-4 accent-primary" />
                      </td>
                      <td className="px-3 py-2 font-medium text-foreground">
                        #{o.numeroOrcamento}
                        {o.motivo && <span className="block text-xs font-normal text-amber-700 dark:text-amber-300">{o.motivo}</span>}
                      </td>
                      <td className="px-3 py-2 text-foreground hidden sm:table-cell">{o.veiculo || '—'}</td>
                      <td className="px-3 py-2 text-foreground">{o.placa || '—'}</td>
                      <td className="px-3 py-2 text-foreground hidden md:table-cell">{formatInstante(o.data)}</td>
                      <td className="px-3 py-2 text-right font-semibold text-foreground tabular-nums">{formatBRL(o.valor)}</td>
                      <td className="px-3 py-2 text-muted-foreground hidden md:table-cell">{o.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {cliente && (
        <section className={card}>
          <h2 className={`${sectionTitle} mb-3`}>3. Resumo financeiro</h2>
          {escolhidos.length > 0 ? tabelaOrcamentosEscolhidos : <p className="py-2 text-sm text-muted-foreground">Selecione os orçamentos acima: a lista e o total aparecem aqui.</p>}
        </section>
      )}

      {cliente && (
      <section className={card}>
        <h2 className={`${sectionTitle} mb-3`}>4. Pagamento e parcelas</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-foreground">Modalidade <span className="text-rose-600">*</span></span>
            <select value={modalidade} onChange={e => setModalidade(e.target.value as Modalidade)} className={inputCls}>
              <option value="">Selecione…</option>
              {MODALIDADES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-foreground">Quantidade de parcelas <span className="text-rose-600">*</span></span>
            <input type="number" min={1} max={MAX_PARCELAS} value={quantidade} onChange={e => setQuantidade(e.target.value)} className={inputCls} />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-foreground">Data da 1ª parcela <span className="text-rose-600">*</span></span>
            <input type="date" value={primeira} onChange={e => setPrimeira(e.target.value)} className={inputCls} />
          </label>
          {modalidade === 'OUTRO' && (
            <label className="block space-y-1.5 sm:col-span-3">
              <span className="text-sm font-medium text-foreground">Descrição da modalidade</span>
              <input value={modalidadeDescricao} maxLength={120} onChange={e => setModalidadeDescricao(e.target.value)} placeholder="Ex.: cheque, cartão…" className={inputCls} />
            </label>
          )}
          <label className="block space-y-1.5 sm:col-span-3">
            <span className="text-sm font-medium text-foreground">Observações</span>
            <textarea value={observacoes} onChange={e => setObservacoes(e.target.value)} rows={2} className={`${inputCls} h-auto py-2`} />
          </label>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Vencimentos mensais a partir da 1ª parcela; nos meses mais curtos, o vencimento vai para o último dia do mês. A diferença de centavos fica na última parcela.
        </p>
        {cronograma.length > 0 && <div className="mt-4">{tabelaParcelas('previa')}</div>}
      </section>
      )}

      {cliente && modalidade === 'BOLETO' && cronograma.length > 0 && (
        <section className={card}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className={sectionTitle}>5. Anexar boletos</h2>
            <span className="text-sm text-muted-foreground">{Object.keys(boletos).length} de {cronograma.length} parcela{cronograma.length > 1 ? 's' : ''} com boleto</span>
          </div>
          <p className="mb-3 text-xs text-muted-foreground">Anexe o boleto (PDF, até 10 MB) de cada parcela. Não é obrigatório agora: os boletos também podem ser enviados, substituídos ou excluídos depois, na visualização do parcelamento.</p>
          {tabelaParcelas('boletos')}
        </section>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <ul className="text-sm text-muted-foreground">{problemas.slice(0, 2).map(p => <li key={p}>• {p}</li>)}</ul>
        <div className="flex gap-2">
          <Link to="/financial/parcelamentos" className={btnSecondary}>Cancelar</Link>
          <button type="button" className={btnPrimary} disabled={problemas.length > 0} onClick={() => { setEtapa('confirmar'); window.scrollTo(0, 0); }}>Revisar e confirmar</button>
        </div>
      </div>
    </div>
  );
}
