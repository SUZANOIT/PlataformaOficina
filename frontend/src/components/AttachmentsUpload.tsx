import { useState, useEffect } from 'react';
import { Paperclip, Upload, Trash2, Download, Eye, FileText, Image as ImageIcon, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

interface BoletoCandidate {
  id: string;
  numeroOrcamento: number;
  placa?: string | null;
  status: string;
  total: number;
  saldo: number;
  atual: boolean;
}

/** '1.234,56' ou '1234,56' ou '1234.56' -> '1234.56' (vazio se inválido). */
const normalizeMoney = (v: string) => {
  const s = v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v;
  const n = Number(s);
  return s && Number.isFinite(n) ? n.toFixed(2) : '';
};

interface AnexoNF {
  id: string;
  quoteId: string;
  quote?: { numeroOrcamento: number } | null;
  tipo: string;
  nomeOriginal: string;
  arquivo: string;
  bucket: string;
  contentType: string;
  tamanho: number;
  valor?: number | null;
  comentario?: string | null;
  vencimento?: string | null;
  receivable?: { id: string; numeroRecebimento: number; status: string } | null;
  parcelasReceber?: {
    id: string; numeroRecebimento: number; status: string; valor: number; vencimento: string;
    linkedQuotes?: { quoteId: string; valorVinculado: number; quote?: { numeroOrcamento: number } | null }[];
  }[];
  usuarioUpload: string;
  createdAt: string;
  url: string;
}

interface AttachmentsUploadProps {
  quoteId: string;
  readOnly?: boolean;
}

export function AttachmentsUpload({ quoteId, readOnly = false }: AttachmentsUploadProps) {
  const [anexos, setAnexos] = useState<AnexoNF[]>([]);
  const [quoteDetails, setQuoteDetails] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  // States for input fields
  const [valorPeca, setValorPeca] = useState<string>('');
  const [comentarioPeca, setComentarioPeca] = useState<string>('');
  const [valorServico, setValorServico] = useState<string>('');
  const [comentarioServico, setComentarioServico] = useState<string>('');
  const [valorPOS, setValorPOS] = useState<string>('');
  const [comentarioPOS, setComentarioPOS] = useState<string>('');
  const [parcelasBoleto, setParcelasBoleto] = useState<number>(1);
  const [comentarioBoleto, setComentarioBoleto] = useState<string>('');
  const [vencimentoBoleto, setVencimentoBoleto] = useState<string>('');
  const [lancarReceber, setLancarReceber] = useState(true);
  // OS do mesmo cliente que podem entrar no boleto e valor total (padrão: soma dos saldos)
  const [candidatos, setCandidatos] = useState<BoletoCandidate[]>([]);
  const [osBoleto, setOsBoleto] = useState<string[]>([]);
  const [valorTotalBoleto, setValorTotalBoleto] = useState<string>('');

  const fetchAnexos = async () => {
    try {
      setLoading(true);
      const token = localStorage.getItem('token');
      const res = await fetch(`/quotes/${quoteId}/s3-attachments`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setAnexos(data);
      }

      const resQuote = await fetch(`/quotes/${quoteId}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (resQuote.ok) {
        setQuoteDetails(await resQuote.json());
      }

      if (!readOnly) {
        const resCand = await fetch(`/quotes/${quoteId}/boleto-candidates`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (resCand.ok) setCandidatos(await resCand.json());
      }
    } catch (error) {
      console.error('Erro ao carregar anexos', error);
      toast.error('Erro ao carregar anexos.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (quoteId) {
      fetchAnexos();
    }
  }, [quoteId]);

  const handleUpload = async (file: File, tipo: string, valor?: string, comentario?: string, boleto?: { vencimento: string; lancarReceber: boolean; parcelas: number; quoteIds: string[]; valorTotal: string }) => {
    if (file.size > 20 * 1024 * 1024) {
      toast.error('O arquivo deve ter no máximo 20MB.');
      return;
    }

    // Boleto não tem valor: o saldo da OS é dividido nas parcelas
    if (!boleto && (!valor || parseFloat(valor.replace(',', '.')) <= 0)) {
      toast.error('Por favor, informe o Valor R$ antes de anexar.');
      return;
    }

    if (boleto && !boleto.vencimento) {
      toast.error('Informe a data do 1º vencimento antes de anexar o boleto.');
      return;
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('tipo', tipo);
    if (!boleto && valor) formData.append('valor', valor);
    if (comentario) formData.append('comentario', comentario);
    if (boleto) {
      formData.append('vencimento', boleto.vencimento);
      formData.append('lancarReceber', String(boleto.lancarReceber));
      formData.append('parcelas', String(boleto.parcelas));
      formData.append('boletoQuoteIds', JSON.stringify(boleto.quoteIds));
      if (boleto.valorTotal) formData.append('valorTotal', boleto.valorTotal);
    }

    try {
      setUploading(true);
      // Simulação de progresso, já que fetch padrão não suporta onUploadProgress facilmente
      // Usaremos XMLHttpRequest para ter progresso real
      const token = localStorage.getItem('token');
      
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/quotes/${quoteId}/s3-attachments`, true);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const percentComplete = (e.loaded / e.total) * 100;
          setUploadProgress(percentComplete);
        }
      };

      xhr.onload = () => {
        if (xhr.status === 201) {
          toast.success(boleto?.lancarReceber
            ? `Boleto anexado e lançado em Contas a Receber (${boleto.parcelas} parcela${boleto.parcelas > 1 ? 's' : ''}).`
            : 'Upload concluído com sucesso!');
          fetchAnexos();
        } else {
          try {
            const err = JSON.parse(xhr.responseText);
            toast.error(err.error || 'Erro ao realizar upload.');
          } catch {
            toast.error('Erro ao realizar upload.');
          }
        }
        setUploading(false);
        setUploadProgress(0);
      };

      xhr.onerror = () => {
        toast.error('Falha na rede durante o upload.');
        setUploading(false);
        setUploadProgress(0);
      };

      xhr.send(formData);
    } catch (error) {
      console.error('Erro no upload', error);
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Tem certeza que deseja excluir este anexo?')) return;

    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`/quotes/${quoteId}/s3-attachments/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (res.ok) {
        toast.success('Anexo excluído com sucesso.');
        setAnexos(anexos.filter(a => a.id !== id));
      } else {
        toast.error('Erro ao excluir anexo.');
      }
    } catch (error) {
      console.error('Erro ao deletar', error);
      toast.error('Erro de conexão ao excluir.');
    }
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return bytes + ' B';
    else if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    else return (bytes / 1048576).toFixed(1) + ' MB';
  };

  const formatCurrency = (val: number | null | undefined) => {
    if (val === null || val === undefined) return '—';
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
  };

  const nfPeca = anexos.filter(a => a.tipo === 'NF_PECA');
  const nfServico = anexos.filter(a => a.tipo === 'NF_SERVICO');
  const boletos = anexos.filter(a => a.tipo === 'BOLETO');
  const osSelecionadas = candidatos.filter(c => c.atual || osBoleto.includes(c.id));
  const somaSaldos = Math.round(osSelecionadas.reduce((acc, c) => acc + c.saldo, 0) * 100) / 100;
  const outrasOs = candidatos.filter(c => !c.atual);
  const toggleOs = (id: string) => setOsBoleto(list => (list.includes(id) ? list.filter(x => x !== id) : [...list, id]));
  const comprovantePOS = anexos.find(a => a.tipo === 'COMPROVANTE_POS' || a.tipo === 'COMPROVANTE_CIELO');

  const totalPecas = quoteDetails?.items?.filter((i: any) => i.tipo === 'Peça').reduce((acc: number, i: any) => acc + i.valorTotal, 0) || 0;
  const totalServicos = quoteDetails?.items?.filter((i: any) => i.tipo === 'Mão de Obra').reduce((acc: number, i: any) => acc + i.valorTotal, 0) || 0;
  const totalQuote = quoteDetails?.total || 0;

  const renderFileRow = (anexo: AnexoNF) => (
    <div key={anexo.id} className="flex items-center justify-between p-3 border border-border rounded-lg bg-background hover:bg-muted/50 transition">
      <div className="flex items-center gap-3 overflow-hidden">
        {anexo.contentType === 'application/pdf' ? <FileText className="text-rose-500 flex-shrink-0" size={20} /> : <ImageIcon className="text-sky-500 flex-shrink-0" size={20} />}
        <div className="flex flex-col overflow-hidden">
          <span className="text-sm font-medium truncate" title={anexo.nomeOriginal}>{anexo.nomeOriginal}</span>
          <span className="text-xs text-muted-foreground font-semibold text-emerald-600">
            {anexo.valor !== null && anexo.valor !== undefined ? formatCurrency(anexo.valor) : anexo.tipo === 'BOLETO' ? 'Sem lançamento em Contas a Receber' : 'Sem valor'}
          </span>
          <span className="text-[10px] text-muted-foreground">
            {formatSize(anexo.tamanho)} • Enviado por {anexo.usuarioUpload} em {new Date(anexo.createdAt).toLocaleDateString()}
          </span>
          {anexo.quoteId !== quoteId && anexo.quote && (
            <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
              Anexado na OS #{anexo.quote.numeroOrcamento} (boleto que também cobra esta OS)
            </span>
          )}
          {anexo.tipo === 'BOLETO' && (() => {
            const nums = [...new Set((anexo.parcelasReceber || []).flatMap(p => (p.linkedQuotes || []).map(l => l.quote?.numeroOrcamento)).filter((n): n is number => n != null))].sort((a, b) => a - b);
            return nums.length > 1 ? <span className="text-xs text-muted-foreground">OS do boleto: {nums.map(n => `#${n}`).join(', ')}</span> : null;
          })()}
          {anexo.parcelasReceber && anexo.parcelasReceber.length > 0 ? (
            <ul className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
              {anexo.parcelasReceber.map((p, i, all) => (
                <li key={p.id}>
                  {all.length > 1 ? `Parcela ${i + 1}/${all.length}` : 'Parcela única'}: <strong className="text-foreground">{formatCurrency(p.valor)}</strong>
                  {' '}• venc. {new Date(p.vencimento).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}
                  {' '}• Contas a Receber #{p.numeroRecebimento} ({p.status})
                </li>
              ))}
            </ul>
          ) : anexo.vencimento && (
            <span className="text-xs text-muted-foreground">
              Vencimento: <strong className="text-foreground">{new Date(anexo.vencimento).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}</strong>
              {anexo.receivable && <> • Contas a Receber #{anexo.receivable.numeroRecebimento} ({anexo.receivable.status})</>}
            </span>
          )}
          {anexo.comentario && (
            <span className="text-xs text-muted-foreground italic mt-0.5 break-words">
              Obs: {anexo.comentario}
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 flex-shrink-0 ml-4">
        <a href={anexo.url} target="_blank" rel="noreferrer" className="p-1.5 text-muted-foreground hover:text-foreground bg-muted hover:bg-border rounded-md transition" title="Visualizar">
          <Eye size={16} />
        </a>
        <a href={anexo.url} download={anexo.nomeOriginal} className="p-1.5 text-muted-foreground hover:text-foreground bg-muted hover:bg-border rounded-md transition" title="Download">
          <Download size={16} />
        </a>
        {!readOnly && anexo.quoteId === quoteId && (
          <button onClick={() => handleDelete(anexo.id)} className="p-1.5 text-rose-500 hover:text-rose-600 bg-rose-500/10 hover:bg-rose-500/20 rounded-md transition" title="Excluir">
            <Trash2 size={16} />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between border-b border-border pb-3">
        <h3 className="text-lg font-bold flex items-center gap-2">
          <Paperclip className="text-primary" size={20} />
          Anexos (Notas Fiscais, Boletos e Comprovantes)
        </h3>
      </div>

      {uploading && (
        <div className="p-4 border border-border rounded-lg bg-muted/20 space-y-2">
          <div className="flex justify-between text-sm text-muted-foreground">
            <span>Fazendo upload...</span>
            <span>{Math.round(uploadProgress)}%</span>
          </div>
          <div className="w-full bg-border rounded-full h-2">
            <div className="bg-primary h-2 rounded-full transition-all duration-300" style={{ width: `${uploadProgress}%` }}></div>
          </div>
        </div>
      )}

      {loading && <div className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="animate-spin" size={16} /> Carregando anexos...</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* NF Peça */}
        <div className="space-y-4">
          <div className="flex justify-between items-end border-b border-border pb-2">
            <div>
              <h4 className="font-semibold text-foreground">Nota Fiscal de Peça</h4>
              {quoteDetails && <span className="text-xs text-muted-foreground">Esperado: <strong className="text-emerald-600">{formatCurrency(totalPecas)}</strong></span>}
            </div>
          </div>
          {!readOnly && (
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">R$</span>
                <input 
                  type="text" 
                  value={valorPeca}
                  onChange={(e) => setValorPeca(e.target.value.replace(/[^0-9,.]/g, ''))}
                  placeholder="0,00"
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-border bg-background text-sm"
                />
              </div>
              <div className="flex-1 min-w-[150px]">
                <input 
                  type="text" 
                  value={comentarioPeca}
                  onChange={(e) => setComentarioPeca(e.target.value)}
                  placeholder="Comentário (opcional)"
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-sm"
                />
              </div>
              <label className="cursor-pointer bg-primary text-primary-foreground px-3 py-1.5 rounded-lg text-sm font-medium hover:bg-primary/90 flex items-center gap-2 transition whitespace-nowrap">
                <Upload size={14} /> Anexar
                <input 
                  type="file" 
                  className="hidden" 
                  accept="application/pdf, text/xml, application/xml"
                  multiple
                  onChange={(e) => {
                    if (e.target.files) {
                      Array.from(e.target.files).forEach(file => {
                        handleUpload(file, 'NF_PECA', valorPeca, comentarioPeca);
                      });
                      setValorPeca('');
                      setComentarioPeca('');
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          )}
          <div className="space-y-2">
            {nfPeca.length === 0 ? (
              <p className="text-sm text-muted-foreground italic bg-muted/10 p-4 rounded-lg border border-dashed border-border text-center">
                Nenhuma nota fiscal de peça anexada.
              </p>
            ) : (
              nfPeca.map(renderFileRow)
            )}
          </div>
        </div>

        {/* NF Serviço */}
        <div className="space-y-4">
          <div className="flex justify-between items-end border-b border-border pb-2">
            <div>
              <h4 className="font-semibold text-foreground">Nota Fiscal de Serviço</h4>
              {quoteDetails && <span className="text-xs text-muted-foreground">Esperado: <strong className="text-emerald-600">{formatCurrency(totalServicos)}</strong></span>}
            </div>
          </div>
          {!readOnly && (
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">R$</span>
                <input 
                  type="text" 
                  value={valorServico}
                  onChange={(e) => setValorServico(e.target.value.replace(/[^0-9,.]/g, ''))}
                  placeholder="0,00"
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-border bg-background text-sm"
                />
              </div>
              <div className="flex-1 min-w-[150px]">
                <input 
                  type="text" 
                  value={comentarioServico}
                  onChange={(e) => setComentarioServico(e.target.value)}
                  placeholder="Comentário (opcional)"
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-sm"
                />
              </div>
              <label className="cursor-pointer bg-primary text-primary-foreground px-3 py-1.5 rounded-lg text-sm font-medium hover:bg-primary/90 flex items-center gap-2 transition whitespace-nowrap">
                <Upload size={14} /> Anexar
                <input 
                  type="file" 
                  className="hidden" 
                  accept="application/pdf, text/xml, application/xml"
                  multiple
                  onChange={(e) => {
                    if (e.target.files) {
                      Array.from(e.target.files).forEach(file => {
                        handleUpload(file, 'NF_SERVICO', valorServico, comentarioServico);
                      });
                      setValorServico('');
                      setComentarioServico('');
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          )}
          <div className="space-y-2">
            {nfServico.length === 0 ? (
              <p className="text-sm text-muted-foreground italic bg-muted/10 p-4 rounded-lg border border-dashed border-border text-center">
                Nenhuma nota fiscal de serviço anexada.
              </p>
            ) : (
              nfServico.map(renderFileRow)
            )}
          </div>
        </div>

        {/* Boleto */}
        <div className="space-y-4">
          <div className="flex justify-between items-end border-b border-border pb-2">
            <div>
              <h4 className="font-semibold text-foreground">Boleto</h4>
            </div>
          </div>
          {!readOnly && (
            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-[140px]">
                <input
                  type="date"
                  value={vencimentoBoleto}
                  onChange={(e) => setVencimentoBoleto(e.target.value)}
                  aria-label="Data do 1º vencimento do boleto"
                  title="1º vencimento"
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-sm"
                />
              </div>
              <div className="w-28">
                <select
                  value={parcelasBoleto}
                  onChange={(e) => setParcelasBoleto(Number(e.target.value))}
                  aria-label="Número de parcelas"
                  title="Número de parcelas (mensais)"
                  className="w-full px-2 py-1.5 rounded-lg border border-border bg-background text-sm"
                >
                  {Array.from({ length: 24 }, (_, i) => i + 1).map(n => (
                    <option key={n} value={n}>{n === 1 ? 'À vista' : `${n}x`}</option>
                  ))}
                </select>
              </div>
              <div className="flex-1 min-w-[150px]">
                <input
                  type="text"
                  value={comentarioBoleto}
                  onChange={(e) => setComentarioBoleto(e.target.value)}
                  placeholder="Observação (opcional)"
                  aria-label="Comentário do boleto"
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-sm"
                />
              </div>
              <label className="cursor-pointer bg-primary text-primary-foreground px-3 py-1.5 rounded-lg text-sm font-medium hover:bg-primary/90 flex items-center gap-2 transition whitespace-nowrap">
                <Upload size={14} /> Anexar
                <input
                  type="file"
                  className="hidden"
                  accept="application/pdf, image/png, image/jpeg, image/jpg"
                  onChange={(e) => {
                    // Um arquivo por vez: cada boleto lança o saldo da OS nas parcelas escolhidas
                    const file = e.target.files?.[0];
                    if (file) {
                      handleUpload(file, 'BOLETO', undefined, comentarioBoleto, {
                        vencimento: vencimentoBoleto,
                        lancarReceber,
                        parcelas: parcelasBoleto,
                        quoteIds: osSelecionadas.map(c => c.id),
                        valorTotal: normalizeMoney(valorTotalBoleto),
                      });
                      setComentarioBoleto('');
                      setVencimentoBoleto('');
                      setParcelasBoleto(1);
                      setOsBoleto([]);
                      setValorTotalBoleto('');
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          )}
          {!readOnly && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={lancarReceber} onChange={(e) => setLancarReceber(e.target.checked)} className="h-4 w-4 rounded border-border" />
              Lançar em Contas a Receber em parcelas mensais, a partir do 1º vencimento
            </label>
          )}
          {!readOnly && lancarReceber && (
            <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3 text-sm">
              <div>
                <p className="text-xs font-medium text-muted-foreground">OS cobradas neste boleto</p>
                <ul className="mt-1.5 space-y-1">
                  {candidatos.filter(c => c.atual).map(c => (
                    <li key={c.id} className="flex items-center gap-2">
                      <input type="checkbox" checked disabled className="h-4 w-4" aria-label={`OS #${c.numeroOrcamento} (esta OS)`} />
                      <span className="font-medium">OS #{c.numeroOrcamento}</span>
                      <span className="text-muted-foreground">(esta OS){c.placa ? ` · ${c.placa}` : ''} · saldo {formatCurrency(c.saldo)}</span>
                    </li>
                  ))}
                  {outrasOs.map(c => (
                    <li key={c.id}>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input type="checkbox" checked={osBoleto.includes(c.id)} onChange={() => toggleOs(c.id)} className="h-4 w-4" />
                        <span className="font-medium">OS #{c.numeroOrcamento}</span>
                        <span className="text-muted-foreground">{c.placa ? `${c.placa} · ` : ''}saldo {formatCurrency(c.saldo)}</span>
                      </label>
                    </li>
                  ))}
                </ul>
                {outrasOs.length === 0 && candidatos.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">Nenhuma outra OS deste cliente com saldo a lançar.</p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor={`valor-boleto-${quoteId}`} className="text-xs font-medium text-muted-foreground">Valor total do boleto</label>
                <div className="relative w-40">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">R$</span>
                  <input
                    id={`valor-boleto-${quoteId}`}
                    type="text"
                    inputMode="decimal"
                    value={valorTotalBoleto}
                    onChange={(e) => setValorTotalBoleto(e.target.value.replace(/[^0-9,.]/g, ''))}
                    placeholder={somaSaldos.toFixed(2).replace('.', ',')}
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-border bg-background text-sm"
                  />
                </div>
                <span className="text-xs text-muted-foreground">
                  Soma dos saldos: <strong className="text-foreground">{formatCurrency(somaSaldos)}</strong>
                  {valorTotalBoleto ? ' · ' : ' (usada se o campo ficar vazio)'}
                  {valorTotalBoleto && <button type="button" onClick={() => setValorTotalBoleto('')} className="text-link hover:underline">usar a soma</button>}
                </span>
              </div>
            </div>
          )}
          <div className="space-y-2">
            {boletos.length === 0 ? (
              <p className="text-sm text-muted-foreground italic bg-muted/10 p-4 rounded-lg border border-dashed border-border text-center">
                Nenhum boleto anexado.
              </p>
            ) : (
              boletos.map(renderFileRow)
            )}
          </div>
        </div>

        {/* Comprovante */}
        <div className="space-y-4">
          <div className="flex justify-between items-end border-b border-border pb-2">
            <div>
              <h4 className="font-semibold text-foreground">Comprovante</h4>
              {quoteDetails && <span className="text-xs text-muted-foreground">Esperado: <strong className="text-emerald-600">{formatCurrency(totalQuote)}</strong></span>}
            </div>
          </div>
          {!readOnly && (
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">R$</span>
                <input 
                  type="text" 
                  value={valorPOS}
                  onChange={(e) => setValorPOS(e.target.value.replace(/[^0-9,.]/g, ''))}
                  placeholder="0,00"
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-border bg-background text-sm"
                />
              </div>
              <div className="flex-1 min-w-[150px]">
                <input 
                  type="text" 
                  value={comentarioPOS}
                  onChange={(e) => setComentarioPOS(e.target.value)}
                  placeholder="Comentário (opcional)"
                  className="w-full px-3 py-1.5 rounded-lg border border-border bg-background text-sm"
                />
              </div>
              <label className="cursor-pointer bg-primary text-primary-foreground px-3 py-1.5 rounded-lg text-sm font-medium hover:bg-primary/90 flex items-center gap-2 transition whitespace-nowrap">
                <Upload size={14} /> {comprovantePOS ? 'Substituir' : 'Anexar'}
                <input 
                  type="file" 
                  className="hidden" 
                  accept="application/pdf, image/png, image/jpeg, image/jpg"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      handleUpload(file, 'COMPROVANTE_POS', valorPOS, comentarioPOS);
                      setValorPOS('');
                      setComentarioPOS('');
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          )}
          <div className="space-y-2">
            {comprovantePOS ? (
              renderFileRow(comprovantePOS)
            ) : (
              <p className="text-sm text-muted-foreground italic bg-muted/10 p-4 rounded-lg border border-dashed border-border text-center">
                Nenhum comprovante anexado.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
