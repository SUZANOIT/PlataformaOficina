import { useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { apiErrorMessage, portalGestorApi } from '../../services/portalGestor';
import { Card, EmptyState, Loadable, PageHeader, Stat, StatusBadge, Table, formatCurrency, formatDate, useLoad } from './ui';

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
      <PageHeader title="Financeiro" description="Boletos emitidos pela oficina para as ordens de serviço da sua empresa." />
      <Loadable state={state}>
        {(data) => (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Stat label="Boletos" value={data.quantidade} />
              <Stat label="Valor total" value={formatCurrency(data.valorTotal)} />
            </div>
            <Card>
              {data.boletos.length === 0 ? <EmptyState message="Nenhum boleto disponível." /> : (
                <Table head={['Boleto', 'OS', 'Veículo', 'Valor', 'Enviado em', '']}>
                  {data.boletos.map((b: any) => (
                    <tr key={b.id}>
                      <td className="px-4 py-2.5 font-medium">
                        {b.nome}
                        {b.observacao && <span className="block text-xs text-muted-foreground">{b.observacao}</span>}
                      </td>
                      <td className="px-4 py-2.5">
                        {b.os ? `OS #${b.os}` : '—'}
                        {b.statusOs && <span className="mt-1 block"><StatusBadge status={b.statusOs} /></span>}
                      </td>
                      <td className="px-4 py-2.5">{b.placa || '—'}</td>
                      <td className="px-4 py-2.5 tabular-nums">{formatCurrency(b.valor)}</td>
                      <td className="px-4 py-2.5">{formatDate(b.data)}</td>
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
    </>
  );
}
