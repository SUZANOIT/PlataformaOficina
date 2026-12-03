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
  parcelas: { numero: number; valor: number; vencimento: string; status?: string | null; orcamentos: { numeroOrcamento: number; valor: number }[]; boletoNome?: string | null }[];
  resumo?: { valorPago: number; valorEmAberto: number; valorVencido: number } | null;
}

const isMcaCompany = (c?: EmpresaPdf | null) =>
  !!c && ((c.cnpj || '').replace(/\D/g, '') === '30021766000113' || /mca/i.test(c.razaoSocial || '') || /mca/i.test(c.nomeFantasia || ''));

const th = 'py-1.5 px-2 text-[9px] font-bold uppercase tracking-wider';
const td = 'py-1 px-2 text-[11px]';

/** Demonstrativo de Parcelamento (A4, mesmo padrão visual do PDF do orçamento). */
export const ParcelamentoPdfTemplate = forwardRef<HTMLDivElement, { data: ParcelamentoPdfData; empresa?: EmpresaPdf | null }>(({ data, empresa }, ref) => {
  const logo = empresa?.logo || (isMcaCompany(empresa) ? mcaLogoBase64 : null);
  const totalOrc = data.orcamentos.reduce((s, o) => s + Math.round(o.valor * 100), 0) / 100;
  const totalParc = data.parcelas.reduce((s, p) => s + Math.round(p.valor * 100), 0) / 100;
  const boletos = data.parcelas.filter(p => p.boletoNome);
  const emissao = new Date().toLocaleDateString('pt-BR');

  return (
    <div ref={ref} className="bg-white text-slate-900 p-10 w-[718px]" style={{ fontFamily: "'Inter', 'Arial', sans-serif" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap');
        .avoid-page-break { page-break-inside: avoid !important; break-inside: avoid !important; }
      `}</style>

      {/* Cabeçalho */}
      <div className="flex flex-row justify-between items-start border-b-2 border-slate-900 pb-5 mb-6">
        <div className="text-left">
          <h1 className="text-[26px] font-extrabold text-slate-900 tracking-tight uppercase leading-tight">Demonstrativo de Pagamento</h1>
          <p className="text-[15px] font-extrabold text-slate-700 mt-2 uppercase tracking-wide">{data.codigo || 'Prévia — não confirmado'}</p>
          <p className="text-[11px] text-slate-500 mt-1 font-medium">
            Emitido em {emissao}{data.createdAt ? ` • Criado em ${formatInstante(data.createdAt)}` : ''}
            {data.status ? ` • Situação: ${data.status === 'CONCLUIDO' ? 'Concluído' : data.status === 'CANCELADO' ? 'Cancelado' : 'Ativo'}` : ''}
          </p>
        </div>
        <div className="flex gap-3 items-center">
          {logo && <img src={logo} alt="Logo" className="w-20 h-20 object-contain" />}
          <div className="text-right">
            <h2 className="text-base font-bold text-slate-900 leading-tight">{empresa?.nomeFantasia || empresa?.razaoSocial || 'Empresa Emissora'}</h2>
            {empresa?.nomeFantasia && empresa?.razaoSocial && <p className="text-[10px] text-slate-500 font-medium mt-0.5">{empresa.razaoSocial}</p>}
            <div className="text-[10px] text-slate-500 mt-1.5 space-y-0.5 font-medium">
              {empresa?.cnpj && <p>CNPJ: {empresa.cnpj}</p>}
              {empresa?.endereco && <p>{empresa.endereco}</p>}
              {(empresa?.telefone || empresa?.email) && <p>{[empresa?.telefone, empresa?.email].filter(Boolean).join(' • ')}</p>}
            </div>
          </div>
        </div>
      </div>

      {/* Cliente */}
      <div className="bg-slate-50 border border-slate-200 p-4 rounded-lg mb-6 avoid-page-break">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200 pb-2 mb-3">Dados do Cliente</h3>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 20px' }} className="text-[12px]">
          <div style={{ width: '60%' }}>
            <span className="font-semibold text-slate-400 text-[10px] uppercase tracking-wide block">Cliente / Razão Social</span>
            <p className="font-medium text-slate-900 mt-0.5">{data.cliente.nome}</p>
          </div>
          <div>
            <span className="font-semibold text-slate-400 text-[10px] uppercase tracking-wide block">CPF / CNPJ</span>
            <p className="font-medium text-slate-900 mt-0.5">{formatDocumento(data.cliente.documento)}</p>
          </div>
          {(data.cliente.email || data.cliente.telefone) && (
            <div style={{ width: '60%' }}>
              <span className="font-semibold text-slate-400 text-[10px] uppercase tracking-wide block">Contato</span>
              <p className="font-medium text-slate-900 mt-0.5">{[data.cliente.email, data.cliente.telefone].filter(Boolean).join(' • ')}</p>
            </div>
          )}
          {(data.cliente.cidade || data.cliente.estado) && (
            <div>
              <span className="font-semibold text-slate-400 text-[10px] uppercase tracking-wide block">Cidade / UF</span>
              <p className="font-medium text-slate-900 mt-0.5">{[data.cliente.cidade, data.cliente.estado].filter(Boolean).join(' / ')}</p>
            </div>
          )}
        </div>
      </div>

      {/* Orçamentos */}
      <div className="mb-6">
        <h3 className="text-[12px] font-bold uppercase tracking-wider text-slate-800 mb-2">Orçamentos incluídos</h3>
        <div className="flex bg-slate-900 text-white rounded-t-md">
          <div className={`${th} text-left`} style={{ width: '14%' }}>Orçamento</div>
          <div className={`${th} text-left`} style={{ width: '30%' }}>Veículo</div>
          <div className={`${th} text-left`} style={{ width: '14%' }}>Placa</div>
          <div className={`${th} text-left`} style={{ width: '14%' }}>Data</div>
          <div className={`${th} text-right`} style={{ width: '28%' }}>Valor</div>
        </div>
        <div className="border-x border-b border-slate-200 rounded-b-md overflow-hidden">
          {data.orcamentos.map(o => (
            <div key={o.numeroOrcamento} className="flex border-b border-slate-100 odd:bg-slate-50/50 even:bg-white avoid-page-break">
              <div className={`${td} font-semibold text-slate-900`} style={{ width: '14%' }}>#{o.numeroOrcamento}</div>
              <div className={`${td} text-slate-700 break-words`} style={{ width: '30%' }}>{o.veiculo || '—'}</div>
              <div className={`${td} text-slate-700`} style={{ width: '14%' }}>{o.placa || '—'}</div>
              <div className={`${td} text-slate-700`} style={{ width: '14%' }}>{formatInstante(o.data)}</div>
              <div className={`${td} text-right font-semibold text-slate-900`} style={{ width: '28%' }}>{formatBRL(o.valor)}</div>
            </div>
          ))}
          <div className="flex bg-slate-100 avoid-page-break">
            <div className={`${td} font-extrabold uppercase text-slate-900`} style={{ width: '72%' }}>Total</div>
            <div className={`${td} text-right font-extrabold text-slate-900`} style={{ width: '28%' }}>{formatBRL(totalOrc)}</div>
          </div>
        </div>
      </div>

      {/* Resumo */}
      <div className="mb-6 avoid-page-break" style={{ display: 'flex', gap: '12px' }}>
        {[
          ['Valor total', formatBRL(data.valorTotal)],
          ['Condição', formatCondicaoPagamento(data.parcelas.length)],
          ['Modalidade', data.modalidadeLabel],
          ...(data.resumo ? [['Pago', formatBRL(data.resumo.valorPago)], ['Em aberto', formatBRL(data.resumo.valorEmAberto)]] : []),
        ].map(([label, value]) => (
          <div key={label} className="border border-slate-200 rounded-lg px-3 py-2" style={{ flex: 1 }}>
            <span className="font-semibold text-slate-400 text-[9px] uppercase tracking-wide block">{label}</span>
            <p className="text-[12px] font-bold text-slate-900 mt-0.5">{value}</p>
          </div>
        ))}
      </div>

      {/* Cronograma */}
      <div className="mb-6">
        <h3 className="text-[12px] font-bold uppercase tracking-wider text-slate-800 mb-2">Cronograma de parcelas</h3>
        <div className="flex bg-slate-900 text-white rounded-t-md">
          <div className={`${th} text-left`} style={{ width: '10%' }}>Parcela</div>
          <div className={`${th} text-left`} style={{ width: '14%' }}>Vencimento</div>
          <div className={`${th} text-left`} style={{ width: '26%' }}>Orçamentos</div>
          <div className={`${th} text-right`} style={{ width: '16%' }}>Valor</div>
          <div className={`${th} text-left`} style={{ width: '16%' }}>Modalidade</div>
          <div className={`${th} text-left`} style={{ width: '18%' }}>Status</div>
        </div>
        <div className="border-x border-b border-slate-200 rounded-b-md overflow-hidden">
          {data.parcelas.map(p => (
            <div key={p.numero} className="flex border-b border-slate-100 odd:bg-slate-50/50 even:bg-white avoid-page-break">
              <div className={`${td} font-semibold text-slate-900`} style={{ width: '10%' }}>{rotuloParcela(p.numero, data.parcelas.length)}</div>
              <div className={`${td} text-slate-700`} style={{ width: '14%' }}>{formatDia(p.vencimento)}</div>
              <div className={`${td} text-slate-700 break-words`} style={{ width: '26%' }}>{p.orcamentos.map(o => `#${o.numeroOrcamento}`).join(', ')}</div>
              <div className={`${td} text-right font-semibold text-slate-900`} style={{ width: '16%' }}>{formatBRL(p.valor)}</div>
              <div className={`${td} text-slate-700`} style={{ width: '16%' }}>{data.modalidadeLabel}</div>
              <div className={`${td} text-slate-700`} style={{ width: '18%' }}>{STATUS_PARCELA[p.status || 'AGUARDANDO']?.label || p.status}</div>
            </div>
          ))}
          <div className="flex bg-slate-100 avoid-page-break">
            <div className={`${td} font-extrabold uppercase text-slate-900`} style={{ width: '50%' }}>Total</div>
            <div className={`${td} text-right font-extrabold text-slate-900`} style={{ width: '16%' }}>{formatBRL(totalParc)}</div>
            <div style={{ width: '34%' }} />
          </div>
        </div>
      </div>

      {/* Observações e boletos */}
      {(data.observacoes || boletos.length > 0) && (
        <div className="border border-slate-200 rounded-lg p-4 avoid-page-break">
          {data.observacoes && (
            <div className={boletos.length ? 'mb-3' : ''}>
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Observações</h3>
              <p className="text-[11px] text-slate-800 whitespace-pre-wrap">{data.observacoes}</p>
            </div>
          )}
          {boletos.length > 0 && (
            <div>
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Boletos anexados</h3>
              {boletos.map(p => (
                <p key={p.numero} className="text-[11px] text-slate-800">Parcela {p.numero}: {p.boletoNome}</p>
              ))}
            </div>
          )}
        </div>
      )}

      <p className="text-[9px] text-slate-400 mt-6 text-center">
        Os valores dos orçamentos não foram alterados pelo pagamento. O pagamento de cada parcela é confirmado pela empresa emissora.
      </p>
    </div>
  );
});
ParcelamentoPdfTemplate.displayName = 'ParcelamentoPdfTemplate';
