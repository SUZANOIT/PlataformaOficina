import { useEffect, useState } from 'react';
import { Truck, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../services/api';
import {
  VEHICLE_STATUS_OPTIONS,
  VEHICLE_STATUS_STYLES,
  formatDateTime,
  type VehicleStatusHistoryEntry,
} from '../utils/vehicleStatus';

/** Selo do Status do Veículo (sem status: "Não informado"). */
export function VehicleStatusBadge({ status, className = '' }: { status?: string | null; className?: string }) {
  const style = status ? VEHICLE_STATUS_STYLES[status] : undefined;
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-4 ${
        style ? style.badge : 'border-border bg-muted text-muted-foreground'
      } ${className}`}
      title={status ? `Status do veículo: ${status}` : 'Status do veículo não informado'}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${style ? style.dot : 'bg-muted-foreground/50'}`} aria-hidden="true" />
      <span className="truncate">{status || 'Não informado'}</span>
    </span>
  );
}

/** Linha do tempo das movimentações (mais recente primeiro). */
export function VehicleStatusTimeline({ entries, showUser = false }: { entries: VehicleStatusHistoryEntry[]; showUser?: boolean }) {
  if (entries.length === 0) {
    return <p className="text-xs text-muted-foreground">Nenhuma movimentação registrada.</p>;
  }
  return (
    <ol className="space-y-2">
      {entries.map((e, i) => (
        <li key={`${e.data}-${i}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="w-[7.5rem] shrink-0 tabular-nums text-muted-foreground">{formatDateTime(e.data)}</span>
          <VehicleStatusBadge status={e.status} />
          {e.statusAnterior && e.statusAnterior !== 'Não informado' && (
            <span className="text-muted-foreground">(antes: {e.statusAnterior})</span>
          )}
          {showUser && e.usuario && <span className="text-muted-foreground">· {e.usuario}</span>}
        </li>
      ))}
    </ol>
  );
}

type VehicleStatusState = {
  statusVeiculo: string | null;
  statusVeiculoAtualizadoEm: string | null;
  statusVeiculoAtualizadoPor: string | null;
};

/**
 * (Monte com key={quoteId}: o estado inicial vem de `initial` só na montagem.)
 * Cartão da oficina: mostra e altera o Status do Veículo do orçamento. A alteração é salva na hora
 * (independente do botão Salvar do orçamento) e não muda status, aprovação nem financeiro.
 */
export function VehicleStatusCard({
  quoteId,
  initial,
  veiculo,
}: {
  quoteId: string;
  initial: VehicleStatusState;
  veiculo?: string;
}) {
  const [state, setState] = useState<VehicleStatusState>(initial);
  const [history, setHistory] = useState<VehicleStatusHistoryEntry[]>([]);
  const [saving, setSaving] = useState(false);

  const loadHistory = () =>
    api.get(`/quotes/${quoteId}/status-veiculo`)
      .then((res) => setHistory(res.data || []))
      .catch(() => setHistory([]));

  useEffect(() => {
    loadHistory();
  }, [quoteId]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = async (status: string) => {
    if (!status || status === state.statusVeiculo) return;
    setSaving(true);
    try {
      const res = await api.patch(`/quotes/${quoteId}/status-veiculo`, { status });
      setState(res.data);
      toast.success(`Status do veículo: ${status}`);
      loadHistory();
    } catch (error: unknown) {
      const msg = (error as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Não foi possível atualizar o status do veículo.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-card border border-border p-6 rounded-xl shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Truck size={20} className="text-primary" aria-hidden="true" />
          Status do Veículo
        </h2>
        <VehicleStatusBadge status={state.statusVeiculo} className="self-start sm:self-auto text-xs px-3 py-1" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2">
          <label htmlFor="status-veiculo" className="text-sm font-medium">Situação do atendimento</label>
          <div className="relative">
            <select
              id="status-veiculo"
              value={state.statusVeiculo || ''}
              disabled={saving}
              onChange={(e) => change(e.target.value)}
              className="w-full px-4 py-2 bg-input/50 border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50 disabled:opacity-60"
            >
              {!state.statusVeiculo && <option value="">Selecione o status</option>}
              {VEHICLE_STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            {saving && <Loader2 size={16} className="absolute right-9 top-1/2 -translate-y-1/2 animate-spin text-muted-foreground" />}
          </div>
          <p className="text-xs text-muted-foreground">
            {veiculo ? `${veiculo} · ` : ''}
            {state.statusVeiculoAtualizadoEm
              ? `Atualizado em ${formatDateTime(state.statusVeiculoAtualizadoEm)}${state.statusVeiculoAtualizadoPor ? ` por ${state.statusVeiculoAtualizadoPor}` : ''}`
              : 'Ainda não informado'}
          </p>
          <p className="text-xs text-muted-foreground">Não altera o status do orçamento, a aprovação nem o financeiro. O cliente acompanha pelo portal.</p>
        </div>
        <div className="space-y-2">
          <span className="text-sm font-medium">Histórico</span>
          <VehicleStatusTimeline entries={history} showUser />
        </div>
      </div>
    </div>
  );
}
