import { useRef, useState } from 'react';
import { Download, FileDown } from 'lucide-react';
import { toast } from 'sonner';
import { apiErrorMessage, portalGestorApi } from '../../services/portalGestor';
import type { EmpresaPdf, ParcelamentoDetalhe } from '../../services/parcelamento';
import { ParcelamentoPdfTemplate } from '../../components/ParcelamentoPdfTemplate';
import { useGeneratePdf } from '../../hooks/useGeneratePdf';
import { formatBRL, formatDia, formatInstante, STATUS_PARCELA, STATUS_PARCELAMENTO, formatCondicaoPagamento, toPdfData, rotuloParcela } from '../../utils/parcelamento';
import { Card, EmptyState, Loadable, Stat, Table, btnSecondary, useLoad } from './ui';

function Badge({ map, status }: { map: Record<string, { label: string; className: string }>; status: string }) {
  const s = map[status] || { label: status, className: 'bg-muted text-muted-foreground' };
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${s.className}`}>{s.label}</span>;
}

function ParcelamentoCard({ p, empresa }: { p: ParcelamentoDetalhe; empresa: EmpresaPdf | null }) {
  const [busy, setBusy] = useState<string | null>(null);
  const pdfRef = useRef<HTMLDivElement>(null);
  const { generatePdf, isGeneratingPdf } = useGeneratePdf();

  const baixar = async (parcelaId: string) => {
    setBusy(parcelaId);
    try {
      const { url } = await portalGestorApi.download(`/portal-gestor/parcelamentos/${p.id}/parcelas/${parcelaId}/boleto`);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Não foi possível abrir o boleto.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-foreground">{p.codigo}</h3>
            <Badge map={STATUS_PARCELAMENTO} status={p.status} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {formatBRL(p.valorTotal)} • {formatCondicaoPagamento(p.quantidadeParcelas)} • {p.modalidadeLabel} • criado em {formatInstante(p.createdAt)}
          </p>
        </div>
        <button
          type="button"
          className={btnSecondary}
          disabled={isGeneratingPdf}
          onClick={() => generatePdf(pdfRef.current, `parcelamento-${p.codigo}.pdf`, { title: `Pagamento ${p.codigo}`, viewerPath: `/portal/parcelamentos/${p.id}/pdf` })}
        >
          <FileDown size={16} /> {isGeneratingPdf ? 'Gerando…' : 'Gerar PDF'}
        </button>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 text-sm">
        <div><p className="text-muted-foreground">Pago</p><p className="font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">{formatBRL(p.resumo.valorPago)}</p></div>
        <div><p className="text-muted-foreground">Em aberto</p><p className="font-semibold text-foreground tabular-nums">{formatBRL(p.resumo.valorEmAberto)}</p></div>
        <div><p className="text-muted-foreground">Vencido</p><p className={`font-semibold tabular-nums ${p.resumo.valorVencido > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-foreground'}`}>{formatBRL(p.resumo.valorVencido)}</p></div>
        <div><p className="text-muted-foreground">Próximo vencimento</p><p className="font-semibold text-foreground tabular-nums">{formatDia(p.resumo.proximoVencimento)}</p></div>
      </div>

      <h4 className="mb-2 text-sm font-semibold text-foreground">Orçamentos incluídos neste pagamento</h4>
      <div className="mb-4 rounded-lg border border-border">
        <Table head={['Orçamento', 'Veículo', 'Placa', 'Valor', 'Status']}>
          {p.orcamentos.map(o => (
            <tr key={o.id}>
              <td className="px-4 py-2.5 font-medium text-foreground">#{o.numeroOrcamento}</td>
              <td className="px-4 py-2.5 text-foreground">{o.veiculo || '—'}</td>
              <td className="px-4 py-2.5 text-foreground">{o.placa || '—'}</td>
              <td className="px-4 py-2.5 tabular-nums text-foreground">{formatBRL(o.valor)}</td>
              <td className="px-4 py-2.5"><span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${o.status === 'Pago' ? STATUS_PARCELA.PAGO.className : 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'}`}>{o.status}</span></td>
            </tr>
          ))}
          <tr className="bg-muted/30">
            <td className="px-4 py-2.5 font-semibold text-foreground" colSpan={3}>Total</td>
            <td className="px-4 py-2.5 font-semibold tabular-nums text-foreground">{formatBRL(p.valorTotal)}</td>
            <td />
          </tr>
        </Table>
      </div>

      <h4 className="mb-2 text-sm font-semibold text-foreground">Parcelas</h4>
      <div className="rounded-lg border border-border">
        <Table head={['Parcela', 'Vencimento', 'Valor', 'Status', 'Boleto']}>
          {p.parcelas.map(x => (
            <tr key={x.id}>
              <td className="px-4 py-2.5 font-medium text-foreground">{rotuloParcela(x.numero, p.quantidadeParcelas)}</td>
              <td className="px-4 py-2.5 tabular-nums text-foreground">{formatDia(x.vencimento)}</td>
              <td className="px-4 py-2.5 tabular-nums text-foreground">{formatBRL(x.valor)}</td>
              <td className="px-4 py-2.5">
                <Badge map={STATUS_PARCELA} status={x.status} />
                {x.dataPagamento && <span className="mt-1 block text-xs text-muted-foreground">em {formatDia(x.dataPagamento)}</span>}
              </td>
              <td className="px-4 py-2.5">
                {x.boleto ? (
                  <button type="button" disabled={busy === x.id} onClick={() => baixar(x.id)} className="inline-flex items-center gap-1.5 text-sm font-medium text-link hover:underline disabled:opacity-50">
                    <Download size={14} /> {busy === x.id ? 'Abrindo…' : 'Baixar'}
                  </button>
                ) : <span className="text-muted-foreground">—</span>}
              </td>
            </tr>
          ))}
        </Table>
      </div>
      {p.observacoes && <p className="mt-3 text-sm text-muted-foreground">Observações: {p.observacoes}</p>}

      <div className="absolute left-[-9999px] top-[-9999px]" aria-hidden="true">
        <ParcelamentoPdfTemplate ref={pdfRef} data={toPdfData(p)} empresa={empresa} />
      </div>
    </Card>
  );
}

/** Portal do Cliente > Financeiro > Parcelamentos (somente leitura). */
export function PortalParcelamentos() {
  const state = useLoad(() => portalGestorApi.parcelamentos());
  return (
    <section aria-labelledby="portal-parcelamentos">
      <h2 id="portal-parcelamentos" className="mb-1 text-lg font-semibold text-foreground">Pagamentos</h2>
      <p className="mb-4 text-sm text-muted-foreground">Orçamentos que a oficina reuniu em um pagamento, com o cronograma das parcelas.</p>
      <Loadable state={state}>
        {(data) => data.parcelamentos.length === 0 ? (
          <Card><EmptyState message="Nenhum pagamento." /></Card>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Stat label="Pagamentos" value={data.resumo.quantidade} hint={`${data.resumo.ativos} ativo${data.resumo.ativos === 1 ? '' : 's'}`} />
              <Stat label="Valor parcelado" value={formatBRL(data.resumo.valorTotal)} />
              <Stat label="Em aberto" value={formatBRL(data.resumo.valorEmAberto)} tone={data.resumo.valorEmAberto > 0 ? 'warn' : 'default'} />
              <Stat label="Vencido" value={formatBRL(data.resumo.valorVencido)} tone={data.resumo.valorVencido > 0 ? 'danger' : 'default'} />
            </div>
            {data.parcelamentos.map(p => <ParcelamentoCard key={p.id} p={p} empresa={data.empresa} />)}
          </div>
        )}
      </Loadable>
    </section>
  );
}
