import { useEffect, useState } from 'react';
import { Copy, Loader2, Smartphone, X } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../../services/api';
import { handleApiError } from '../../utils/toast.helper';

/**
 * Acesso do administrador da oficina ao App Motorista.
 * Com o CPF e a senha provisória, ele entra no app, escolhe um cliente
 * e vê todos os caminhões desse cliente.
 */
interface Acesso {
  possuiAcesso: boolean;
  elegivel: boolean;
  cpf?: string;
  ativo?: boolean;
  aguardandoPrimeiroAcesso?: boolean;
  ultimoAcessoEm?: string | null;
  sessoesAtivas?: number;
}

const soDigitos = (v: string) => v.replace(/\D/g, '').slice(0, 11);
const mascaraCpf = (v: string) => {
  const d = soDigitos(v);
  return d
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2');
};

const btnBase = 'inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition disabled:opacity-50';
const btnPrimary = `${btnBase} bg-primary text-primary-foreground hover:bg-primary/90`;
const btnSecondary = `${btnBase} border border-border bg-background hover:bg-muted`;
const btnDanger = `${btnBase} bg-rose-500/10 text-rose-600 hover:bg-rose-500/20`;

export function AcessoAppAdminModal({ user, onClose }: { user: { id: string; nome?: string; name?: string }; onClose: () => void }) {
  const nome = user.nome || user.name || 'Usuário';
  const [acesso, setAcesso] = useState<Acesso | null>(null);
  const [cpf, setCpf] = useState('');
  const [senha, setSenha] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    api.get(`/users/${user.id}/acesso-app`)
      .then(r => { setAcesso(r.data); setCpf(mascaraCpf(r.data.cpf || '')); })
      .catch(err => { handleApiError(err, 'Não foi possível carregar o acesso ao aplicativo.'); onClose(); });
  }, [user.id, onClose]);

  const gerar = async () => {
    if (soDigitos(cpf).length !== 11) { toast.error('Informe o CPF completo.'); return; }
    setBusy(true);
    try {
      const r = await api.post(`/users/${user.id}/acesso-app`, { cpf: soDigitos(cpf) });
      setAcesso(r.data);
      setSenha(r.data.senhaProvisoria);
      setConfirmReset(false);
    } catch (err) {
      handleApiError(err, 'Não foi possível liberar o acesso.');
    } finally {
      setBusy(false);
    }
  };

  const alterarStatus = async (ativo: boolean) => {
    setBusy(true);
    try {
      const r = await api.put(`/users/${user.id}/acesso-app/status`, { ativo });
      setAcesso(r.data);
      toast.success(ativo ? 'Acesso ao aplicativo liberado.' : 'Acesso bloqueado. O usuário foi desconectado do aplicativo.');
    } catch (err) {
      handleApiError(err, 'Não foi possível alterar o acesso.');
    } finally {
      setBusy(false);
    }
  };

  const copiar = async () => {
    try { await navigator.clipboard.writeText(senha || ''); toast.success('Senha copiada.'); } catch { /* sem permissão */ }
  };

  const status = !acesso?.possuiAcesso
    ? { label: 'Sem acesso', tone: 'bg-muted text-muted-foreground' }
    : !acesso.ativo
      ? { label: 'Bloqueado', tone: 'bg-rose-500/10 text-rose-600' }
      : acesso.aguardandoPrimeiroAcesso
        ? { label: 'Aguardando primeiro acesso', tone: 'bg-amber-500/10 text-amber-600' }
        : { label: 'Ativo', tone: 'bg-emerald-500/10 text-emerald-600' };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-md z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="acesso-app-titulo">
      <div className="bg-card border border-border/80 w-full max-w-lg rounded-2xl shadow-2xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="acesso-app-titulo" className="text-lg font-bold text-foreground flex items-center gap-2">
              <Smartphone className="text-primary" size={20} /> Acesso ao App Motorista
            </h3>
            <p className="text-sm text-muted-foreground mt-1">{nome}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="text-muted-foreground hover:text-foreground p-1.5 rounded-lg hover:bg-muted transition">
            <X size={18} />
          </button>
        </div>

        {!acesso ? (
          <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 size={16} className="animate-spin" /> Carregando…</p>
        ) : (
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              Como administrador, este usuário entra no aplicativo com o CPF, escolhe um cliente da oficina e vê todos os caminhões desse cliente, podendo fazer o checklist.
            </p>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${status.tone}`}>{status.label}</span>
              {acesso.possuiAcesso && (
                <span className="text-xs text-muted-foreground">
                  Último acesso: {acesso.ultimoAcessoEm ? new Date(acesso.ultimoAcessoEm).toLocaleString('pt-BR') : 'nunca'} · Aparelhos conectados: {acesso.sessoesAtivas}
                </span>
              )}
            </div>

            {!acesso.elegivel ? (
              <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
                Só usuários <strong>ativos</strong> com o nível <strong>Administrador</strong> podem acessar o aplicativo como administrador.
              </p>
            ) : (
              <>
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-foreground">CPF (login no aplicativo)</span>
                  <input
                    value={cpf}
                    onChange={e => setCpf(mascaraCpf(e.target.value))}
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="000.000.000-00"
                    className="w-full rounded-xl border border-border bg-background px-3 py-2.5 tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                </label>

                {senha && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
                    <p className="font-semibold">Senha provisória</p>
                    <div className="mt-2 flex items-center gap-3">
                      <code className="select-all rounded-lg bg-background px-3 py-1.5 text-xl font-semibold tracking-widest">{senha}</code>
                      <button type="button" className={btnSecondary} onClick={copiar}><Copy size={15} /> Copiar</button>
                    </div>
                    <p className="mt-2 text-muted-foreground">Ela aparece só agora. No primeiro acesso, o usuário cria uma senha pessoal.</p>
                  </div>
                )}

                {confirmReset ? (
                  <div className="rounded-xl border border-border p-3">
                    <p>Gerar uma nova senha provisória? A senha atual deixa de valer e o usuário é desconectado do aplicativo.</p>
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
                        <button type="button" className={btnSecondary} disabled={busy} onClick={() => setConfirmReset(true)}>Salvar CPF e gerar nova senha</button>
                        {acesso.ativo
                          ? <button type="button" className={btnDanger} disabled={busy} onClick={() => alterarStatus(false)}>Bloquear acesso</button>
                          : <button type="button" className={btnPrimary} disabled={busy} onClick={() => alterarStatus(true)}>Liberar acesso</button>}
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
