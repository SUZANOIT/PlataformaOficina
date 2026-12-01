import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Copy, Pencil, Plus, Smartphone, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiErrorMessage, portalGestorApi } from '../../services/portalGestor';
import { Card, EmptyState, Field, Loadable, Modal, PageHeader, StatusBadge, Table, btnDanger, btnPrimary, btnSecondary, formatDate, inputClass, useLoad } from './ui';

const EMPTY = { nome: '', cpf: '', cnh: '', categoriaCnh: '', validadeCnh: '', telefone: '', email: '', vehicleIds: [] as string[], status: 'ATIVO', observacoes: '' };

const placas = (d: any) => (d.veiculos || []).map((v: any) => v.placa).join(', ');

/** Seleção de um ou mais caminhões autorizados para o motorista. */
function VeiculosSelect({ vehicles, value, onChange }: { vehicles: any[]; value: string[]; onChange: (ids: string[]) => void }) {
  const [busca, setBusca] = useState('');
  const termo = busca.trim().toLowerCase();
  const lista = termo ? vehicles.filter(v => `${v.placa} ${v.marca} ${v.modelo} ${v.frota || ''} ${v.prefixo || ''}`.toLowerCase().includes(termo)) : vehicles;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter(x => x !== id) : [...value, id]);
  if (vehicles.length === 0) return <p className="text-sm text-muted-foreground">Nenhum veículo cadastrado para a empresa.</p>;
  return (
    <div className="rounded-md border border-border">
      {vehicles.length > 6 && (
        <div className="border-b border-border p-2">
          <input className={inputClass} value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por placa, modelo ou frota" aria-label="Buscar caminhão" />
        </div>
      )}
      <ul className="max-h-48 divide-y divide-border overflow-y-auto">
        {lista.map(v => (
          <li key={v.id}>
            <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/40">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={value.includes(v.id)} onChange={() => toggle(v.id)} />
              <span className="font-medium tabular-nums">{v.placa}</span>
              <span className="truncate text-muted-foreground">{v.marca} {v.modelo}{v.prefixo || v.frota ? ` · Frota ${v.prefixo || v.frota}` : ''}</span>
              {v.status && v.status !== 'ATIVO' && <span className="ml-auto"><StatusBadge status={v.status} /></span>}
            </label>
          </li>
        ))}
        {lista.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">Nenhum caminhão encontrado.</li>}
      </ul>
      <p className="border-t border-border px-3 py-1.5 text-xs text-muted-foreground">{value.length} selecionado(s) · o motorista só verá estes caminhões no aplicativo</p>
    </div>
  );
}

const formatCpf = (v?: string | null) => {
  const d = (v || '').replace(/\D/g, '');
  return d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : v || '—';
};

/** Situação do acesso ao App Motorista, a partir do resumo devolvido na lista. */
function acessoAppInfo(c?: { ativo: boolean; mustChangePassword: boolean } | null) {
  if (!c) return { label: 'Sem acesso', tone: 'bg-muted text-muted-foreground' };
  if (!c.ativo) return { label: 'Bloqueado', tone: 'bg-rose-500/10 text-rose-700 dark:text-rose-300' };
  if (c.mustChangePassword) return { label: 'Aguardando 1º acesso', tone: 'bg-amber-500/10 text-amber-700 dark:text-amber-300' };
  return { label: 'Ativo', tone: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' };
}

function AcessoAppModal({ driver, onClose, onChanged }: { driver: any; onClose: () => void; onChanged: () => void }) {
  const [acesso, setAcesso] = useState<any | null>(null);
  const [senha, setSenha] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    portalGestorApi.acessoApp(driver.id).then(setAcesso).catch(err => { toast.error(apiErrorMessage(err)); onClose(); });
  }, [driver.id, onClose]);

  const gerar = async () => {
    setBusy(true);
    try {
      const r = await portalGestorApi.gerarAcessoApp(driver.id);
      setSenha(r.senhaProvisoria);
      setAcesso(r);
      setConfirmReset(false);
      onChanged();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const alterarStatus = async (ativo: boolean) => {
    setBusy(true);
    try {
      setAcesso(await portalGestorApi.statusAcessoApp(driver.id, ativo));
      toast.success(ativo ? 'Acesso ao aplicativo liberado.' : 'Acesso bloqueado. O motorista foi desconectado do aplicativo.');
      onChanged();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const copiar = async () => {
    try { await navigator.clipboard.writeText(senha || ''); toast.success('Senha copiada.'); } catch { /* sem permissão de área de transferência */ }
  };

  const info = acesso?.possuiAcesso ? acessoAppInfo({ ativo: acesso.ativo, mustChangePassword: acesso.aguardandoPrimeiroAcesso }) : acessoAppInfo(null);

  return (
    <Modal title={`Acesso ao app — ${driver.nome}`} onClose={onClose}
      footer={<button type="button" className={btnSecondary} onClick={onClose}>Fechar</button>}>
      {!acesso ? <p className="text-sm text-muted-foreground">Carregando…</p> : (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-muted-foreground">Login no aplicativo: <strong className="tabular-nums text-foreground">{formatCpf(driver.cpf)}</strong></p>
              {acesso.possuiAcesso && (
                <p className="text-muted-foreground">Último acesso: {acesso.ultimoAcessoEm ? formatDate(acesso.ultimoAcessoEm) : 'nunca'} · Aparelhos conectados: {acesso.sessoesAtivas}</p>
              )}
            </div>
            <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${info.tone}`}>{info.label}</span>
          </div>

          {(driver.veiculos || []).length === 0 && (
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
              Este motorista não tem caminhão vinculado. Ele conseguirá entrar no aplicativo, mas não poderá fazer checklist até você vincular um caminhão em <strong>Editar</strong>.
            </p>
          )}

          {senha && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4">
              <p className="font-medium">Senha provisória</p>
              <div className="mt-2 flex items-center gap-3">
                <code className="select-all rounded bg-background px-3 py-1.5 text-xl font-semibold tracking-widest">{senha}</code>
                <button type="button" className={btnSecondary} onClick={copiar}><Copy size={15} /> Copiar</button>
              </div>
              <p className="mt-2 text-muted-foreground">Entregue ao motorista. Ela aparece só agora e será trocada por uma senha pessoal no primeiro acesso.</p>
            </div>
          )}

          {driver.status !== 'ATIVO' ? (
            <p className="text-muted-foreground">Ative o cadastro do motorista para liberar o acesso ao aplicativo.</p>
          ) : confirmReset ? (
            <div className="rounded-lg border border-border p-3">
              <p>Gerar uma nova senha provisória? A senha atual deixa de valer e o motorista é desconectado do aplicativo.</p>
              <div className="mt-3 flex gap-2">
                <button type="button" className={btnPrimary} disabled={busy} onClick={gerar}>Gerar nova senha</button>
                <button type="button" className={btnSecondary} onClick={() => setConfirmReset(false)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {!acesso.possuiAcesso ? (
                <button type="button" className={btnPrimary} disabled={busy} onClick={gerar}><Smartphone size={16} /> Liberar acesso e gerar senha</button>
              ) : (
                <>
                  <button type="button" className={btnSecondary} disabled={busy} onClick={() => setConfirmReset(true)}>Gerar nova senha provisória</button>
                  {acesso.ativo
                    ? <button type="button" className={btnDanger} disabled={busy} onClick={() => alterarStatus(false)}>Bloquear acesso</button>
                    : <button type="button" className={btnPrimary} disabled={busy} onClick={() => alterarStatus(true)}>Liberar acesso</button>}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export function PortalMotoristas() {
  const state = useLoad(() => portalGestorApi.motoristas());
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [editing, setEditing] = useState<any | null>(null);
  const [form, setForm] = useState<any>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<any | null>(null);
  const [appDriver, setAppDriver] = useState<any | null>(null);
  const closeApp = useCallback(() => setAppDriver(null), []);

  useEffect(() => { portalGestorApi.veiculos({ status: 'all' }).then(setVehicles).catch(() => setVehicles([])); }, []);

  const open = (d?: any) => {
    setEditing(d || {});
    setForm(d ? {
      ...EMPTY, ...Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v ?? ''])),
      validadeCnh: d.validadeCnh ? String(d.validadeCnh).slice(0, 10) : '',
      vehicleIds: d.vehicleIds || [],
    } : EMPTY);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const payload = {
      nome: form.nome, cpf: form.cpf, cnh: form.cnh || null, categoriaCnh: form.categoriaCnh || null,
      validadeCnh: form.validadeCnh || null, telefone: form.telefone || null, email: form.email || '',
      vehicleIds: form.vehicleIds, status: form.status, observacoes: form.observacoes || null,
    };
    try {
      if (editing?.id) await portalGestorApi.atualizarMotorista(editing.id, payload);
      else await portalGestorApi.criarMotorista(payload);
      toast.success(editing?.id ? 'Motorista atualizado.' : 'Motorista cadastrado.');
      setEditing(null);
      state.reload();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    try {
      await portalGestorApi.excluirMotorista(deleting.id);
      toast.success('Motorista excluído.');
      setDeleting(null);
      state.reload();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });
  const in30 = Date.now() + 30 * 86400000;

  return (
    <>
      <PageHeader title="Motoristas" description="Cadastre os motoristas da sua empresa e vincule-os aos veículos da frota."
        actions={<button type="button" className={btnPrimary} onClick={() => open()}><Plus size={16} /> Novo motorista</button>} />
      <Card>
        <Loadable state={state}>
          {(rows: any[]) => rows.length === 0 ? <EmptyState message="Nenhum motorista cadastrado." /> : (
            <Table head={['Nome', 'CPF', 'CNH', 'Validade CNH', 'Caminhões', 'Contato', 'Status', 'App', '']}>
              {rows.map(d => {
                const vencendo = d.validadeCnh && new Date(d.validadeCnh).getTime() <= in30;
                return (
                  <tr key={d.id} className="hover:bg-muted/40">
                    <td className="px-4 py-2.5 font-medium">{d.nome}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatCpf(d.cpf)}</td>
                    <td className="px-4 py-2.5">{d.cnh || '—'}{d.categoriaCnh ? ` (${d.categoriaCnh})` : ''}</td>
                    <td className={`px-4 py-2.5 ${vencendo ? 'font-medium text-rose-600' : ''}`}>{formatDate(d.validadeCnh)}</td>
                    <td className="max-w-[14rem] truncate px-4 py-2.5 tabular-nums" title={placas(d)}>
                      {placas(d) || <span className="font-medium text-amber-700 dark:text-amber-300">Nenhum</span>}
                    </td>
                    <td className="px-4 py-2.5">{d.telefone || d.email || '—'}</td>
                    <td className="px-4 py-2.5"><StatusBadge status={d.status} /></td>
                    <td className="px-4 py-2.5">
                      {(() => { const a = acessoAppInfo(d.credencial); return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${a.tone}`}>{a.label}</span>; })()}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      <button type="button" aria-label={`Acesso ao app de ${d.nome}`} title="Acesso ao app" onClick={() => setAppDriver(d)} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><Smartphone size={15} /></button>
                      <button type="button" aria-label={`Editar ${d.nome}`} onClick={() => open(d)} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil size={15} /></button>
                      <button type="button" aria-label={`Excluir ${d.nome}`} onClick={() => setDeleting(d)} className="rounded p-1.5 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"><Trash2 size={15} /></button>
                    </td>
                  </tr>
                );
              })}
            </Table>
          )}
        </Loadable>
      </Card>

      {editing && (
        <Modal title={editing.id ? 'Editar motorista' : 'Novo motorista'} onClose={() => setEditing(null)}
          footer={<>
            <button type="button" className={btnSecondary} onClick={() => setEditing(null)}>Cancelar</button>
            <button type="submit" form="driver-form" className={btnPrimary} disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
          </>}>
          <form id="driver-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label="Nome completo"><input required minLength={3} className={inputClass} value={form.nome} onChange={set('nome')} /></Field></div>
            <Field label="CPF"><input required inputMode="numeric" className={inputClass} value={form.cpf} onChange={set('cpf')} placeholder="000.000.000-00" /></Field>
            <Field label="Telefone"><input className={inputClass} value={form.telefone} onChange={set('telefone')} /></Field>
            <Field label="Nº da CNH"><input className={inputClass} value={form.cnh} onChange={set('cnh')} /></Field>
            <Field label="Categoria"><input maxLength={5} className={inputClass} value={form.categoriaCnh} onChange={e => setForm({ ...form, categoriaCnh: e.target.value.toUpperCase() })} placeholder="Ex.: D" /></Field>
            <Field label="Validade da CNH"><input type="date" className={inputClass} value={form.validadeCnh} onChange={set('validadeCnh')} /></Field>
            <Field label="E-mail"><input type="email" className={inputClass} value={form.email} onChange={set('email')} /></Field>
            <Field label="Status">
              <select className={inputClass} value={form.status} onChange={set('status')}>
                <option value="ATIVO">Ativo</option>
                <option value="INATIVO">Inativo</option>
              </select>
            </Field>
            <fieldset className="space-y-1.5 sm:col-span-2">
              <legend className="text-sm font-medium text-foreground">Caminhões autorizados</legend>
              <VeiculosSelect vehicles={vehicles} value={form.vehicleIds} onChange={vehicleIds => setForm({ ...form, vehicleIds })} />
            </fieldset>
            <div className="sm:col-span-2"><Field label="Observações"><textarea rows={2} className={`${inputClass} h-auto py-2`} value={form.observacoes} onChange={set('observacoes')} /></Field></div>
          </form>
        </Modal>
      )}

      {appDriver && <AcessoAppModal driver={appDriver} onClose={closeApp} onChanged={state.reload} />}

      {deleting && (
        <Modal title="Excluir motorista" onClose={() => setDeleting(null)}
          footer={<>
            <button type="button" className={btnSecondary} onClick={() => setDeleting(null)}>Cancelar</button>
            <button type="button" className={btnDanger} onClick={confirmDelete}>Excluir</button>
          </>}>
          <p className="text-sm">Excluir o cadastro de <strong>{deleting.nome}</strong>? Esta ação não pode ser desfeita. Para manter o histórico, você pode marcá-lo como inativo.</p>
        </Modal>
      )}
    </>
  );
}
