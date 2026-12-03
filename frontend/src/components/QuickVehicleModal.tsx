import { useState } from 'react';
import { X, Loader2 } from 'lucide-react';
import { api } from '../services/api';

type CreatedVehicle = { id: string; placa: string };

/**
 * Cadastro rápido de veículo do cliente, dentro do orçamento (usa POST /fleet/vehicles).
 * Depois de salvar, o orçamento atualiza a lista de veículos e já seleciona o novo.
 */
export function QuickVehicleModal({
  clienteId,
  clienteNome,
  onClose,
  onCreated,
}: {
  clienteId: string;
  clienteNome?: string;
  onClose: () => void;
  onCreated: (vehicle: CreatedVehicle) => void;
}) {
  const anoAtual = new Date().getFullYear();
  const [form, setForm] = useState({
    placa: '',
    marca: '',
    modelo: '',
    anoFabricacao: String(anoAtual),
    anoModelo: String(anoAtual),
    frota: '',
    prefixo: '',
    chassi: '',
    kmAtual: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const set = (field: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [field]: field === 'placa' ? e.target.value.toUpperCase() : e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const anoFabricacao = Number(form.anoFabricacao);
    const anoModelo = Number(form.anoModelo);
    if (!form.placa.trim() || !form.prefixo.trim() || !form.marca.trim() || !form.modelo.trim()) {
      setError('Informe placa, prefixo, marca e modelo.');
      return;
    }
    if (!Number.isInteger(anoFabricacao) || !Number.isInteger(anoModelo) || anoFabricacao < 1950 || anoModelo < 1950 || anoFabricacao > anoAtual + 1 || anoModelo > anoAtual + 2) {
      setError('Informe anos de fabricação e modelo válidos.');
      return;
    }
    setSaving(true);
    try {
      const res = await api.post('/fleet/vehicles', {
        clienteId,
        placa: form.placa.trim(),
        marca: form.marca.trim(),
        modelo: form.modelo.trim(),
        anoFabricacao,
        anoModelo,
        prefixo: form.prefixo.trim(),
        frota: form.frota.trim() || null,
        chassi: form.chassi.trim() || null,
        vin: form.chassi.trim() || null,
        kmAtual: Number(form.kmAtual.replace(/\D/g, '')) || 0,
      });
      onCreated(res.data);
    } catch (err: unknown) {
      const data = (err as { response?: { status?: number; data?: { error?: unknown } } })?.response;
      if (data?.status === 409) setError('Já existe um veículo cadastrado com esta placa.');
      else if (typeof data?.data?.error === 'string') setError(data.data.error);
      else setError('Não foi possível cadastrar o veículo. Confira os dados.');
    } finally {
      setSaving(false);
    }
  };

  const input = 'w-full px-3 py-2 bg-input/50 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/50';
  const label = 'text-xs font-semibold uppercase tracking-wider text-muted-foreground';

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="quick-vehicle-title">
      <form onSubmit={submit} className="w-full max-w-lg rounded-xl border border-border bg-card shadow-xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div>
            <h3 id="quick-vehicle-title" className="text-base font-semibold">Cadastrar veículo</h3>
            {clienteNome && <p className="text-xs text-muted-foreground">Cliente: {clienteNome}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-muted-foreground hover:bg-muted" aria-label="Fechar">
            <X size={18} />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 px-5 py-4">
          <div className="space-y-1.5">
            <label htmlFor="qv-placa" className={label}>Placa *</label>
            <input id="qv-placa" value={form.placa} onChange={set('placa')} maxLength={8} placeholder="ABC1D23" className={input} autoFocus />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="qv-prefixo" className={label}>Prefixo *</label>
            <input id="qv-prefixo" value={form.prefixo} onChange={set('prefixo')} placeholder="Ex: PFX-102" className={input} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="qv-frota" className={label}>Nº da frota</label>
            <input id="qv-frota" value={form.frota} onChange={set('frota')} className={input} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="qv-marca" className={label}>Marca *</label>
            <input id="qv-marca" value={form.marca} onChange={set('marca')} className={input} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="qv-modelo" className={label}>Modelo *</label>
            <input id="qv-modelo" value={form.modelo} onChange={set('modelo')} className={input} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="qv-anofab" className={label}>Ano fabricação *</label>
            <input id="qv-anofab" inputMode="numeric" value={form.anoFabricacao} onChange={set('anoFabricacao')} maxLength={4} className={input} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="qv-anomod" className={label}>Ano modelo *</label>
            <input id="qv-anomod" inputMode="numeric" value={form.anoModelo} onChange={set('anoModelo')} maxLength={4} className={input} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="qv-chassi" className={label}>Chassi</label>
            <input id="qv-chassi" value={form.chassi} onChange={set('chassi')} className={input} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="qv-km" className={label}>KM atual</label>
            <input id="qv-km" inputMode="numeric" value={form.kmAtual} onChange={set('kmAtual')} className={input} />
          </div>
          {error && <p className="col-span-2 text-sm text-destructive" role="alert">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-muted">Cancelar</button>
          <button type="submit" disabled={saving} className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60">
            {saving && <Loader2 size={14} className="animate-spin" />} Cadastrar e selecionar
          </button>
        </div>
      </form>
    </div>
  );
}
