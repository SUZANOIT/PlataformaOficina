import { forwardRef } from 'react';
import { mcaLogoBase64 } from '../assets/mcaLogoBase64';
import type { EmpresaPdf } from '../services/parcelamento';
import { formatBRL, formatDia, formatDocumento, formatInstante, STATUS_PARCELA, formatCondicaoPagamento, rotuloParcela } from '../utils/parcelamento';

/**
 * Dados mínimos do demonstrativo. Serve para o parcelamento salvo (visualização
 * admin e portal) e para a pré-visualização do cadastro (antes de confirmar).
 */
export interface ParcelamentoPdfData {
  codigo?: string | null;
  status?: string | null;
  modalidadeLabel: string;
  observacoes?: string | null;
  valorTotal: number;
  createdAt?: string | null;
  cliente: { nome: string; documento?: string | null; email?: string | null; telefone?: string | null; cidade?: string | null; estado?: string | null };
  orcamentos: { numeroOrcamento: number; veiculo?: string | null; placa?: string | null; data?: string | null; valor: number; status?: string | null }[];
  parcelas: {
    numero: number; valor: number; vencimento: string; status?: string | null;
    orcamentos: { numeroOrcamento: number; valor: number }[]; boletoNome?: string | null;
    /** Dados da baixa (parcela paga). */
    dataPagamento?: string | null; valorPago?: number | null; formaPagamentoLabel?: string | null;
    comprovantes?: string[];
  }[];
  resumo?: { valorPago: number; valorEmAberto: number; valorVencido: number } | null;
}

const isMcaCompany = (c?: EmpresaPdf | null) =>
  !!c && ((c.cnpj || '').replace(/\D/g, '') === '30021766000113' || /mca/i.test(c.razaoSocial || '') || /mca/i.test(c.nomeFantasia || ''));

const SITUACAO: Record<string, string> = { ATIVO: 'Ativo', CONCLUIDO: 'Concluído', CANCELADO: 'Cancelado' };
/** Rótulos curtos para caber na coluna da tabela. */
const STATUS_CURTO: Record<string, string> = { AGUARDANDO: 'Aguardando', VENCIDO: 'Vencido', PAGO: 'Pago', CANCELADO: 'Cancelado' };

// Mesmas medidas das tabelas do PDF do orçamento
const th = 'py-1.5 px-3 text-[9px] font-bold uppercase tracking-wider';
const td = 'py-1 px-3 text-[11px]';
const secao = 'text-[11px] font-bold uppercase tracking-wider text-slate-800 border-b border-slate-900 pb-1.5 mb-2';
const rotulo = 'font-semibold text-slate-400 text-[10px] uppercase tracking-wide block';

function Campo({ label, children, width = '100%' }: { label: string; children: React.ReactNode; width?: string }) {
  return (
    <div style={{ width, minWidth: '120px' }}>
      <span className={rotulo}>{label}</span>
      <p className="font-medium text-slate-900 mt-0.5">{children}</p>
    </div>
  );
}

/** Demonstrativo de Pagamento (A4, mesmo padrão visual do PDF do orçamento). */
export const ParcelamentoPdfTemplate = forwardRef<HTMLDivElement, { data: ParcelamentoPdfData; empresa?: EmpresaPdf | null }>(({ data, empresa }, ref) => {
  const logo = empresa?.logo || (isMcaCompany(empresa) ? mcaLogoBase64 : null);
  const totalOrc = data.orcamentos.reduce((s, o) => s + Math.round(o.valor * 100), 0) / 100;
  const totalParc = data.parcelas.reduce((s, p) => s + Math.round(p.valor * 100), 0) / 100;
  const boletos = data.parcelas.filter(p => p.boletoNome);
  const comprovantes = data.parcelas.filter(p => p.comprovantes?.length);
  const temPagos = data.parcelas.some(p => p.status === 'PAGO');
  const emissao = new Date().toLocaleDateString('pt-BR');
  const empresaNome = empresa?.nomeFantasia || empresa?.razaoSocial || 'Empresa Emissora';
  // Com parcelas pagas, a tabela mostra a data, o valor e a forma de cada pagamento
  const cols = temPagos
    ? { parcela: '10%', venc: '13%', valor: '15%', status: '13%', pagoEm: '13%', valorPago: '15%', forma: '21%' }
    : { parcela: '14%', venc: '22%', valor: '24%', status: '40%' };

  return (
    <div ref={ref} className="bg-white text-slate-900 p-10 w-[718px]" style={{ fontFamily: "'Inter', 'Arial', sans-serif" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap');
        tr { page-break-inside: avoid !important; break-inside: avoid !important; }
        .avoid-page-break { page-break-inside: avoid !important; break-inside: avoid !important; }
      `}</style>

      {/* Cabeçalho (mesmo do orçamento) */}
      <div className="flex flex-row justify-between items-start border-b-2 border-slate-900 pb-6 mb-8">
        <div className="text-left">
          <h1 className="text-4xl font-extrabold text-slate-900 tracking-tight uppercase">Pagamento</h1>
          <p className="text-[18px] font-extrabold text-slate-700 mt-2 uppercase tracking-wide">
            {data.codigo ? `Pagamento Nº ${data.codigo}` : 'Prévia — não confirmado'}
          </p>
          <p className="text-[11px] font-bold text-slate-500 mt-2 uppercase tracking-wide">Demonstrativo de pagamento</p>
        </div>
        <div className="flex gap-4 items-center">
          {logo && <img src={logo} alt="Logo" className="w-24 h-24 object-contain rounded-full overflow-hidden" />}
          <div className="text-right">
            <h2 className="text-lg font-bold text-slate-900 leading-tight">{empresaNome}</h2>
            {empresa?.nomeFantasia && empresa?.razaoSocial && <p className="text-xs text-slate-500 font-medium mt-0.5">{empresa.razaoSocial}</p>}
            <div className="text-xs text-slate-500 mt-2 space-y-0.5 font-medium">
              {empresa?.cnpj && <p>CNPJ: {empresa.cnpj}</p>}
              {empresa?.inscricaoEstadual && <p>I.E.: {empresa.inscricaoEstadual}</p>}
              {(empresa?.telefone || empresa?.email) && <p>{[empresa?.telefone, empresa?.email].filter(Boolean).join(' • ')}</p>}
            </div>
          </div>
        </div>
      </div>

      {/* Dados do Cliente e do Pagamento (lado a lado, como Cliente e Veículo no orçamento) */}
      <div className="mb-8 avoid-page-break" style={{ display: 'flex', flexDirection: 'row', gap: '20px', width: '100%' }}>
        <div className="bg-slate-50 border border-slate-200/80 p-4 rounded-lg" style={{ flex: 1, width: '48%' }}>
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200/80 pb-2 mb-3">Dados do Cliente</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px 15px' }} className="text-[12px]">
            <Campo label="Cliente / Razão Social">{data.cliente.nome}</Campo>
            <Campo label="CNPJ / CPF">{formatDocumento(data.cliente.documento)}</Campo>
            {data.cliente.email && <Campo label="E-mail">{data.cliente.email}</Campo>}
            {data.cliente.telefone && <Campo label="Telefone">{data.cliente.telefone}</Campo>}
            {(data.cliente.cidade || data.cliente.estado) && <Campo label="Cidade / UF">{[data.cliente.cidade, data.cliente.estado].filter(Boolean).join(' - ')}</Campo>}
          </div>
        </div>
        <div className="bg-slate-50 border border-slate-200/80 p-4 rounded-lg" style={{ flex: 1, width: '48%' }}>
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200/80 pb-2 mb-3">Dados do Pagamento</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px 15px' }} className="text-[12px]">
            <Campo label="Modalidade" width="45%">{data.modalidadeLabel}</Campo>
            <Campo label="Condição" width="45%">{formatCondicaoPagamento(data.parcelas.length)}</Campo>
            {data.status && <Campo label="Situação" width="45%">{SITUACAO[data.status] || data.status}</Campo>}
            <Campo label="Orçamentos" width="45%">{data.orcamentos.map(o => `#${o.numeroOrcamento}`).join(', ') || '—'}</Campo>
            {data.createdAt && <Campo label="Criado em" width="45%">{formatInstante(data.createdAt)}</Campo>}
            <Campo label="Emitido em" width="45%">{emissao}</Campo>
          </div>
        </div>
      </div>

      {/* Orçamentos */}
      <div className="mb-6 avoid-page-break">
        <h3 className={secao}>Orçamentos incluídos</h3>
        <div className="flex bg-slate-900 text-white rounded-t-md">
          <div className={`${th} text-left`} style={{ width: '15%' }}>Orçamento</div>
          <div className={`${th} text-left`} style={{ width: '33%' }}>Veículo</div>
          <div className={`${th} text-left`} style={{ width: '16%' }}>Placa</div>
          <div className={`${th} text-left`} style={{ width: '16%' }}>Data</div>
          <div className={`${th} text-right`} style={{ width: '20%' }}>Valor</div>
        </div>
        <div className="border-x border-b border-slate-200 rounded-b-md overflow-hidden shadow-sm">
          {data.orcamentos.map(o => (
            <div key={o.numeroOrcamento} className="flex border-b border-slate-100 last:border-b-0 odd:bg-slate-50/50 even:bg-white avoid-page-break">
              <div className={`${td} font-semibold text-slate-900`} style={{ width: '15%' }}>#{o.numeroOrcamento}</div>
              <div className={`${td} font-medium text-slate-800 break-words`} style={{ width: '33%' }}>{o.veiculo || '—'}</div>
              <div className={`${td} font-medium text-slate-600`} style={{ width: '16%' }}>{o.placa || '—'}</div>
              <div className={`${td} font-medium text-slate-600`} style={{ width: '16%' }}>{formatInstante(o.data)}</div>
              <div className={`${td} text-right font-semibold text-slate-900`} style={{ width: '20%' }}>{formatBRL(o.valor)}</div>
            </div>
          ))}
        </div>
        <div className="flex justify-end mt-1 text-[11px] font-semibold text-slate-500 mr-2">
          Total dos orçamentos: <span className="ml-1 text-slate-800">{formatBRL(totalOrc)}</span>
        </div>
      </div>

      {/* Cronograma */}
      <div className="mb-6">
        <h3 className={secao}>Cronograma de parcelas</h3>
        <div className="flex bg-slate-900 text-white rounded-t-md avoid-page-break">
          <div className={`${th} text-left`} style={{ width: cols.parcela }}>Parcela</div>
          <div className={`${th} text-left`} style={{ width: cols.venc }}>Vencimento</div>
          <div className={`${th} text-right`} style={{ width: cols.valor }}>Valor</div>
          <div className={`${th} text-left`} style={{ width: cols.status }}>Situação</div>
          {temPagos && <>
            <div className={`${th} text-left`} style={{ width: cols.pagoEm }}>Pago em</div>
            <div className={`${th} text-right`} style={{ width: cols.valorPago }}>Valor pago</div>
            <div className={`${th} text-left`} style={{ width: cols.forma }}>Forma</div>
          </>}
        </div>
        <div className="border-x border-b border-slate-200 rounded-b-md overflow-hidden shadow-sm">
          {data.parcelas.map(p => {
            const pago = p.status === 'PAGO';
            return (
              <div key={p.numero} className="flex border-b border-slate-100 last:border-b-0 odd:bg-slate-50/50 even:bg-white avoid-page-break">
                <div className={`${td} font-semibold text-slate-900`} style={{ width: cols.parcela }}>{rotuloParcela(p.numero, data.parcelas.length)}</div>
                <div className={`${td} font-medium text-slate-600`} style={{ width: cols.venc }}>{formatDia(p.vencimento)}</div>
                <div className={`${td} text-right font-semibold text-slate-900`} style={{ width: cols.valor }}>{formatBRL(p.valor)}</div>
                <div className={`${td} font-semibold ${pago ? 'text-emerald-700' : p.status === 'VENCIDO' ? 'text-rose-700' : 'text-slate-600'}`} style={{ width: cols.status }}>
                  {temPagos ? STATUS_CURTO[p.status || 'AGUARDANDO'] || p.status : STATUS_PARCELA[p.status || 'AGUARDANDO']?.label || p.status}
                </div>
                {temPagos && <>
                  <div className={`${td} font-medium text-slate-600`} style={{ width: cols.pagoEm }}>{pago ? formatDia(p.dataPagamento) : '—'}</div>
                  <div className={`${td} text-right font-medium text-slate-800`} style={{ width: cols.valorPago }}>{pago && p.valorPago != null ? formatBRL(p.valorPago) : '—'}</div>
                  <div className={`${td} font-medium text-slate-600 break-words`} style={{ width: cols.forma }}>{pago ? p.formaPagamentoLabel || '—' : '—'}</div>
                </>}
              </div>
            );
          })}
        </div>
      </div>

      {/* Totais (mesmo quadro do orçamento) */}
      <div className="flex justify-end mb-8 avoid-page-break">
        <div className="w-[320px] bg-slate-50 border border-slate-200 p-4 rounded-lg">
          <div className="flex justify-between items-center mb-1 text-[12px] text-slate-500 font-medium">
            <span>Parcelas:</span>
            <span className="font-semibold text-slate-800">{data.parcelas.length} • {formatBRL(totalParc)}</span>
          </div>
          {data.resumo && <>
            <div className="flex justify-between items-center mb-1 text-[12px] text-slate-500 font-medium">
              <span>Pago:</span>
              <span className="font-semibold text-emerald-700">{formatBRL(data.resumo.valorPago)}</span>
            </div>
            <div className="flex justify-between items-center mb-1 text-[12px] text-slate-500 font-medium">
              <span>Em aberto:</span>
              <span className="font-semibold text-slate-800">{formatBRL(data.resumo.valorEmAberto)}</span>
            </div>
            {data.resumo.valorVencido > 0 && (
              <div className="flex justify-between items-center mb-1 text-[12px] text-slate-500 font-medium">
                <span>Vencido:</span>
                <span className="font-semibold text-rose-700">{formatBRL(data.resumo.valorVencido)}</span>
              </div>
            )}
          </>}
          <div className="flex justify-between items-center text-[14px] font-black border-t text-slate-900 border-slate-200/80 pt-2 mt-2">
            <span>VALOR TOTAL:</span>
            <span className="underline decoration-double text-slate-900 decoration-slate-900 underline-offset-4">{formatBRL(data.valorTotal)}</span>
          </div>
        </div>
      </div>

      {/* Documentos anexados */}
      {(boletos.length > 0 || comprovantes.length > 0) && (
        <div className="mb-6 avoid-page-break">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-800 border-b border-slate-200 pb-2 mb-3">Documentos anexados</h3>
          <div className="grid grid-cols-2 gap-y-1.5 gap-x-8 text-[11px] text-slate-600">
            {boletos.map(p => (
              <p key={`b${p.numero}`}><span className="font-semibold text-slate-800">Boleto {rotuloParcela(p.numero, data.parcelas.length)}:</span> {p.boletoNome}</p>
            ))}
            {comprovantes.map(p => (
              <p key={`c${p.numero}`} className="break-words"><span className="font-semibold text-slate-800">Comprovante{p.comprovantes!.length > 1 ? 's' : ''} {rotuloParcela(p.numero, data.parcelas.length)}:</span> {p.comprovantes!.join(', ')}</p>
            ))}
          </div>
        </div>
      )}

      {data.observacoes && (
        <div className="text-xs text-slate-600 mt-5 p-4 bg-slate-50/80 border-l-4 border-slate-900 rounded-lg whitespace-pre-wrap shadow-sm leading-relaxed avoid-page-break">
          <span className="font-bold text-slate-900 block mb-1.5 uppercase tracking-wide">Observações:</span>
          {data.observacoes}
        </div>
      )}

      <p className="text-[9px] text-slate-400 mt-6 text-center">
        Os valores dos orçamentos não foram alterados pelo pagamento. O pagamento de cada parcela é confirmado pela empresa emissora.
      </p>

      {/* Assinatura no rodapé (mesma do orçamento) */}
      <div className="mt-14 text-center avoid-page-break">
        <div className="w-[320px] mx-auto border-t border-slate-900 pt-2.5">
          <p className="font-bold text-slate-900 text-sm">{empresa?.razaoSocial || empresaNome}</p>
          <p className="text-xs text-slate-500 mt-1 font-medium">Assinatura do Responsável</p>
        </div>
      </div>
    </div>
  );
});
ParcelamentoPdfTemplate.displayName = 'ParcelamentoPdfTemplate';
