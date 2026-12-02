import { useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { apiErrorMessage, portalGestorApi } from '../../services/portalGestor';
import { PortalParcelamentos } from './PortalParcelamentos';
import { Card, EmptyState, Loadable, PageHeader, Stat, StatusBadge, Table, formatCurrency, formatDate, useLoad } from './ui';

const SITUACAO: Record<string, { label: string; className: string }> = {
  EM_ABERTO: { label: 'Em aberto', className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  VENCIDO: { label: 'Vencido', className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' },
  PAGO: { label: 'Pago', className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  CANCELADO: { label: 'Cancelado', className: 'bg-muted text-muted-foreground' },
};

function SituacaoBadge({ situacao }: { situacao: string }) {
  const s = SITUACAO[situacao] || SITUACAO.EM_ABERTO;
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${s.className}`}>{s.label}</span>;
}

/** Financeiro do Portal do Gestor: boletos anexados pela oficina às OS da empresa. */
export function PortalFinanceiro() {
  const state = useLoad(() => portalGestorApi.boletos());
  const [busy, setBusy] = useState<string | null>(null);

  const baixar = async (b: any) => {
    setBusy(b.id);
    try {
      const { url } = await portalGestorApi.download(b.downloadPath);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      toast.error(apiErrorMessage(e, 'Não foi possível abrir o boleto.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader title="Financeiro" description="Boletos e parcelamentos emitidos pela oficina para a sua empresa." />
      <Loadable state={state}>
        {(data) => (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Stat label="Boletos" value={data.quantidade} hint={`Total ${formatCurrency(data.valorTotal)}`} />
              <Stat label="Em aberto" value={formatCurrency(data.valorEmAberto)} tone={data.valorEmAberto > 0 ? 'warn' : 'default'} />
              <Stat label="Vencido" value={formatCurrency(data.valorVencido)} tone={data.valorVencido > 0 ? 'danger' : 'default'} />
            </div>
            <Card>
              {data.boletos.length === 0 ? <EmptyState message="Nenhum boleto disponível." /> : (
                <Table head={['Boleto', 'OS', 'Veículo', 'Valor', 'Próximo vencimento', 'Situação', '']}>
                  {data.boletos.map((b: any) => (
                    <tr key={b.id}>
                      <td className="px-4 py-2.5 font-medium">
                        {b.nome}
                        {b.observacao && <span className="block text-xs text-muted-foreground">{b.observacao}</span>}
                      </td>
                      <td className="px-4 py-2.5">
                        {b.osNumeros?.length ? b.osNumeros.map((n: number) => `OS #${n}`).join(', ') : b.os ? `OS #${b.os}` : '—'}
                        {b.statusOs && <span className="mt-1 block"><StatusBadge status={b.statusOs} /></span>}
                      </td>
                      <td className="px-4 py-2.5">{b.placa || '—'}</td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {b.valor === null ? '—' : formatCurrency(b.valor)}
                        {b.totalParcelas > 1 && (
                          <details className="mt-1 text-xs text-muted-foreground">
                            <summary className="cursor-pointer select-none">{b.totalParcelas} parcelas • {b.parcelasPagas} paga{b.parcelasPagas === 1 ? '' : 's'}</summary>
                            <ul className="mt-1 space-y-0.5">
                              {b.parcelas.map((p: { numero: number; valor: number; vencimento: string; situacao: string }) => (
                                <li key={p.numero} className="flex items-center gap-2 whitespace-nowrap">
                                  {p.numero}/{b.parcelas.length} • {formatCurrency(p.valor)} • {formatDate(p.vencimento)}
                                  <SituacaoBadge situacao={p.situacao} />
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">{formatDate(b.vencimento)}</td>
                      <td className="px-4 py-2.5">
                        <SituacaoBadge situacao={b.situacao} />
                        {b.dataPagamento && <span className="mt-1 block text-xs text-muted-foreground">em {formatDate(b.dataPagamento)}</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button type="button" disabled={busy === b.id} onClick={() => baixar(b)} className="inline-flex items-center gap-1.5 text-sm font-medium text-link hover:underline disabled:opacity-50">
                          <Download size={14} /> {busy === b.id ? 'Abrindo…' : 'Baixar'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          </div>
        )}
      </Loadable>
      <PortalParcelamentos />
    </>
  );
}
