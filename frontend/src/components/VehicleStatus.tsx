import { useEffect, useState } from 'react';
import { Truck } from 'lucide-react';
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
 * Cartão da oficina: mostra o Status do Veículo do orçamento e permite escolher um novo.
 * A escolha só é gravada quando o orçamento é salvo ("Atualizar Orçamento"), junto com ele.
 * Não muda status, aprovação nem financeiro. Monte com key que mude após salvar, para recarregar o histórico.
 */
export function VehicleStatusCard({
  quoteId,
  saved,
  value,
  onChange,
  readOnly = false,
  veiculo,
}: {
  quoteId: string;
  saved: VehicleStatusState;
  /** Status escolhido e ainda não salvo (null = sem alteração) */
  value: string | null;
  onChange: (status: string | null) => void;
  readOnly?: boolean;
  veiculo?: string;
}) {
  const [history, setHistory] = useState<VehicleStatusHistoryEntry[]>([]);

  useEffect(() => {
    api.get(`/quotes/${quoteId}/status-veiculo`)
      .then((res) => setHistory(res.data || []))
      .catch(() => setHistory([]));
  }, [quoteId]);

  const current = value ?? saved.statusVeiculo;
  const pendente = value !== null && value !== saved.statusVeiculo;

  return (
    <div className="bg-card border border-border p-6 rounded-xl shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Truck size={20} className="text-primary" aria-hidden="true" />
          Status do Veículo
        </h2>
        <VehicleStatusBadge status={saved.statusVeiculo} className="self-start sm:self-auto text-xs px-3 py-1" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2">
          <label htmlFor="status-veiculo" className="text-sm font-medium">Situação do atendimento</label>
          <select
            id="status-veiculo"
            value={current || ''}
            disabled={readOnly}
            onChange={(e) => onChange(e.target.value === saved.statusVeiculo ? null : e.target.value || null)}
            className={`w-full px-4 py-2 bg-input/50 border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50 disabled:opacity-60 ${pendente ? 'border-amber-500' : 'border-border'}`}
          >
            {!current && <option value="">Selecione o status</option>}
            {VEHICLE_STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          {pendente ? (
            <p className="text-xs font-medium text-amber-700 dark:text-amber-300" role="status">
              Alteração pendente ({saved.statusVeiculo || 'Não informado'} → {value}): será salva ao clicar em Atualizar Orçamento.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {veiculo ? `${veiculo} · ` : ''}
              {saved.statusVeiculoAtualizadoEm
                ? `Atualizado em ${formatDateTime(saved.statusVeiculoAtualizadoEm)}${saved.statusVeiculoAtualizadoPor ? ` por ${saved.statusVeiculoAtualizadoPor}` : ''}`
                : 'Ainda não informado'}
            </p>
          )}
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
