import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { LogIn, LogOut, Pencil, Route, UserRound } from 'lucide-react';
import { portalGestorApi } from '../../../services/portalGestor';
import { useAuth } from '../../../hooks/useAuth';
import { VehicleStatusBadge } from '../../../components/VehicleStatus';
import { VehicleCockpitTabs, type VehicleCockpitTab } from '../../../components/fleet/VehicleCockpitTabs';
import { VEHICLE_STATUS_OPTIONS, formatDateTime, isVehicleInactive, normalizeVehicleStatus } from '../../../utils/vehicleStatus';
import { Card, EmptyState, Loadable, Stat, Table, btnPrimary, btnSecondary, formatDate, inputClass, useLoad } from '../ui';
import { ChecklistStatus, LinhaDoTempo, SituacaoBadge } from './registros';
import { duracaoTexto, viagens } from './monitoramento';
import { kmTexto, type FiltrosTela } from './util';
import type { CockpitVeiculo, EventoVeiculo, MotoristaPortal, RegistroRef, VeiculoDetalhe } from './tipos';

const gv = portalGestorApi.gestaoVeiculos;
const vazio = <span className="text-muted-foreground">—</span>;
const formatCpf = (v?: string | null) => {
  const d = (v || '').replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : v || '—';
};

/** Cockpit do portal (GET /portal-gestor/veiculos/:id), carregado uma vez pelo detalhe. */
type Cockpit = { data: CockpitVeiculo | null; loading: boolean; error: string | null; reload: () => void };

// ================================================================== Dados cadastrais
/** Cliente altera o Status do Veículo (fonte única; registrado nos eventos do veículo). */
function StatusEditor({ vehicleId, status, atualizadoEm, onSaved }: { vehicleId: string; status: string | null; atualizadoEm?: string | null; onSaved: () => void }) {
  const [valor, setValor] = useState(status || '');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const salvar = async () => {
    setSalvando(true);
    setErro('');
    try {
      await portalGestorApi.atualizarStatusVeiculo(vehicleId, valor);
      toast.success(`Status do veículo: ${valor}`);
      onSaved();
    } catch (e: unknown) {
      setErro((e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Não foi possível salvar o status.');
    } finally {
      setSalvando(false);
    }
  };
  return (
    <div className="rounded-xl border border-border bg-muted/30 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[14rem] flex-1">
          <label htmlFor="portal-status-veiculo" className="text-xs font-medium text-muted-foreground">Status do veículo</label>
          <select id="portal-status-veiculo" value={valor} onChange={e => setValor(e.target.value)} className={`${inputClass} mt-1`}>
            {!valor && <option value="">Selecione</option>}
            {VEHICLE_STATUS_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <button type="button" onClick={salvar} disabled={!valor || valor === status || salvando} className={btnPrimary}>
          {salvando ? 'Salvando...' : 'Salvar status'}
        </button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {atualizadoEm ? `Atualizado em ${formatDateTime(atualizadoEm)}. ` : ''}Mesmo status exibido nas Ordens de Serviço e no App Motorista.
      </p>
      {erro && <p className="mt-2 text-sm text-rose-600" role="alert">{erro}</p>}
    </div>
  );
}

function Dado({ rotulo, children, mono }: { rotulo: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted-foreground">{rotulo}</dt>
      <dd className={`mt-0.5 text-sm text-foreground ${mono ? 'font-mono tracking-wide' : ''}`}>{children ?? vazio}</dd>
    </div>
  );
}
const ou = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));

export function AbaDados({ cockpit, onEditar, onStatusSalvo }: { cockpit: Cockpit; onEditar: () => void; onStatusSalvo: () => void }) {
  return (
    <Loadable state={cockpit}>
      {d => {
        const v = d.infoCadastral;
        const status = normalizeVehicleStatus(v.status);
        return (
          <div className="space-y-6 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Situação cadastral:</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${isVehicleInactive(status) ? 'bg-slate-500/15 text-slate-700' : 'bg-emerald-500/15 text-emerald-800'}`}>
                  {isVehicleInactive(status) ? 'Inativo' : 'Ativo'}
                </span>
                <VehicleStatusBadge status={status} />
              </div>
              <button type="button" className={`${btnSecondary} h-9 sm:hidden`} onClick={onEditar}><Pencil size={15} aria-hidden="true" /> Editar cadastro</button>
            </div>
            <section aria-labelledby="dados-identificacao">
              <h3 id="dados-identificacao" className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Identificação</h3>
              <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
                <Dado rotulo="Placa" mono>{v.placa}</Dado>
                <Dado rotulo="Prefixo">{ou(v.prefixo)}</Dado>
                <Dado rotulo="Chassi" mono>{ou(v.chassi)}</Dado>
                <Dado rotulo="Renavam" mono>{ou(v.renavam)}</Dado>
                <Dado rotulo="Contrato / subfrota">{ou(v.subfrota)}</Dado>
                <Dado rotulo="Frota">{ou(v.frota)}</Dado>
              </dl>
            </section>
            <section aria-labelledby="dados-veiculo">
              <h3 id="dados-veiculo" className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Veículo</h3>
              <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
                <Dado rotulo="Marca">{v.marca}</Dado>
                <Dado rotulo="Modelo">{[v.modelo, v.versao].filter(Boolean).join(' ')}</Dado>
                <Dado rotulo="Ano (fabricação / modelo)">{`${v.anoFabricacao} / ${v.anoModelo}`}</Dado>
                <Dado rotulo="Quilometragem atual"><span className="tabular-nums">{kmTexto(v.kmAtual)}</span></Dado>
                <Dado rotulo="Combustível">{ou(v.combustivel)}</Dado>
                <Dado rotulo="Tipo">{ou(v.tipoVeiculo)}</Dado>
                <Dado rotulo="Cor">{ou(v.cor)}</Dado>
              </dl>
              {v.observacoes && <p className="mt-4 whitespace-pre-line rounded-lg bg-muted/40 p-3 text-sm">{v.observacoes}</p>}
            </section>
            <StatusEditor key={`${v.id}-${v.status}`} vehicleId={v.id} status={status} atualizadoEm={v.statusAtualizadoEm} onSaved={onStatusSalvo} />
          </div>
        );
      }}
    </Loadable>
  );
}

// ================================================================== Motorista
export function AbaMotorista({ vehicleId }: { vehicleId: string }) {
  const motoristas = useLoad(() => portalGestorApi.motoristas() as Promise<MotoristaPortal[]>, []);
  // Quem operou o veículo (checklists do App Motorista): histórico real de uso, inclusive de vínculos já desfeitos
  const checklists = useLoad(() => gv.checklists({ vehicleId, limite: 200 }), [vehicleId]);
  const operadores = useMemo(() => {
    const m = new Map<string, { nome: string; cpf: string; primeiro: string; ultimo: string; checklists: number }>();
    for (const c of checklists.data || []) {
      const k = c.motorista.cpf || c.motorista.nome;
      const a = m.get(k) || { nome: c.motorista.nome, cpf: c.motorista.cpf, primeiro: c.finalizadaEm, ultimo: c.finalizadaEm, checklists: 0 };
      a.checklists++;
      if (c.finalizadaEm < a.primeiro) a.primeiro = c.finalizadaEm;
      if (c.finalizadaEm > a.ultimo) a.ultimo = c.finalizadaEm;
      m.set(k, a);
    }
    return [...m.values()].sort((a, b) => b.ultimo.localeCompare(a.ultimo));
  }, [checklists.data]);

  return (
    <div className="space-y-6 p-4 sm:p-5">
      <section aria-labelledby="motoristas-vinculados">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 id="motoristas-vinculados" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Motoristas vinculados</h3>
          <Link to="/portal/motoristas" className="text-sm font-medium text-link hover:underline">Gerenciar vínculos em Motoristas</Link>
        </div>
        <Loadable state={motoristas}>
          {lista => {
            const vinculados = lista.filter(d => (d.vehicleIds || []).includes(vehicleId));
            if (!vinculados.length) return <EmptyState message="Nenhum motorista vinculado a este veículo." />;
            return (
              <ul className="grid gap-3 md:grid-cols-2">
                {vinculados.map(d => {
                  const vinculo = (d.veiculos || []).find(x => x.id === vehicleId);
                  return (
                    <li key={d.id} className="rounded-xl border border-border p-4">
                      <div className="flex items-start justify-between gap-2">
                        <p className="flex items-center gap-2 font-semibold"><UserRound size={16} className="text-muted-foreground" aria-hidden="true" />{d.nome}</p>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${d.status === 'ATIVO' ? 'bg-emerald-500/15 text-emerald-800' : 'bg-slate-500/15 text-slate-700'}`}>{d.status === 'ATIVO' ? 'Ativo' : 'Inativo'}</span>
                      </div>
                      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
                        <Dado rotulo="CPF"><span className="tabular-nums">{formatCpf(d.cpf)}</span></Dado>
                        <Dado rotulo="Telefone">{ou(d.telefone)}</Dado>
                        <Dado rotulo="CNH">{d.cnh ? `${d.cnh}${d.categoriaCnh ? ` · ${d.categoriaCnh}` : ''}` : null}</Dado>
                        <Dado rotulo="Vinculado desde">{vinculo?.vinculadoEm ? formatDate(vinculo.vinculadoEm) : null}</Dado>
                      </dl>
                    </li>
                  );
                })}
              </ul>
            );
          }}
        </Loadable>
      </section>
      <section aria-labelledby="historico-vinculos">
        <h3 id="historico-vinculos" className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Histórico de vínculos e uso</h3>
        <p className="mb-3 text-xs text-muted-foreground">Motoristas que enviaram checklists deste veículo pelo App Motorista (últimos 200 checklists).</p>
        <Loadable state={checklists}>
          {() => !operadores.length ? <EmptyState message="Nenhum motorista enviou checklist deste veículo." /> : (
            <Table head={['Motorista', 'CPF', 'Primeiro registro', 'Último registro', 'Checklists']}>
              {operadores.map(o => (
                <tr key={o.cpf || o.nome}>
                  <td className="px-4 py-3 font-medium">{o.nome}</td>
                  <td className="px-4 py-3 tabular-nums">{o.cpf}</td>
                  <td className="whitespace-nowrap px-4 py-3">{formatDateTime(o.primeiro)}</td>
                  <td className="whitespace-nowrap px-4 py-3">{formatDateTime(o.ultimo)}</td>
                  <td className="px-4 py-3 tabular-nums">{o.checklists}</td>
                </tr>
              ))}
            </Table>
          )}
        </Loadable>
      </section>
    </div>
  );
}

// ================================================================== Monitoramento
export function AbaMonitoramento({ veiculo, abrir }: { veiculo: VeiculoDetalhe | null; abrir: (r: RegistroRef) => void }) {
  const state = useLoad(() => (veiculo ? gv.checklists({ vehicleId: veiculo.id, limite: 200 }) : Promise.resolve([])), [veiculo?.id]);
  return (
    <Loadable state={state}>
      {lista => {
        const vs = viagens(lista);
        const atual = vs.find(v => v.emAndamento) || null;
        const ultSaida = vs.find(v => v.saida)?.saida || null;
        const ultRetorno = vs.find(v => v.retorno)?.retorno || null;
        return (
          <div className="space-y-5 p-4 sm:p-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Card className="p-4">
                <p className="text-xs font-medium text-muted-foreground">Status operacional</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {veiculo && <VehicleStatusBadge status={veiculo.status} />}
                  {veiculo && <SituacaoBadge situacao={veiculo.situacao} />}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{atual ? `Em viagem desde ${formatDateTime(atual.saida?.finalizadaEm)}` : 'Sem viagem em andamento'}</p>
              </Card>
              <Stat label="Último check-out (saída)" value={ultSaida ? formatDateTime(ultSaida.finalizadaEm) : '—'} hint={ultSaida ? `${ultSaida.motorista.nome} · ${kmTexto(ultSaida.km)}` : undefined} />
              <Stat label="Último check-in (retorno)" value={ultRetorno ? formatDateTime(ultRetorno.finalizadaEm) : '—'} hint={ultRetorno ? `${ultRetorno.motorista.nome} · ${kmTexto(ultRetorno.km)}` : undefined} />
              <Stat label="Quilometragem atual" value={veiculo ? kmTexto(veiculo.kmAtual) : '—'} />
            </div>
            {!vs.length ? <EmptyState message="Nenhum check-out ou check-in registrado no App Motorista." /> : (
              <Card className="overflow-hidden">
                <Table head={['Saída (check-out)', 'Retorno (check-in)', 'Motorista', 'KM inicial', 'KM final', 'Distância', 'Duração', 'Situação']}>
                  {vs.map((v, i) => (
                    <tr key={v.saida?.id || v.retorno?.id || i}>
                      <td className="whitespace-nowrap px-4 py-3">
                        {v.saida ? <button type="button" className="inline-flex items-center gap-1.5 text-link hover:underline" onClick={() => abrir({ tipo: 'CHECKLIST', id: v.saida!.id })}><LogOut size={14} aria-hidden="true" />{formatDateTime(v.saida.finalizadaEm)}</button> : vazio}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {v.retorno ? <button type="button" className="inline-flex items-center gap-1.5 text-link hover:underline" onClick={() => abrir({ tipo: 'CHECKLIST', id: v.retorno!.id })}><LogIn size={14} aria-hidden="true" />{formatDateTime(v.retorno.finalizadaEm)}</button> : vazio}
                      </td>
                      <td className="px-4 py-3">{(v.saida || v.retorno)?.motorista.nome}</td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums">{v.kmInicial != null ? kmTexto(v.kmInicial) : vazio}</td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums">{v.kmFinal != null ? kmTexto(v.kmFinal) : vazio}</td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums">{v.distancia != null ? kmTexto(v.distancia) : vazio}</td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums">{duracaoTexto(v.duracaoMin)}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {v.emAndamento
                          ? <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-xs font-semibold text-sky-800"><Route size={12} aria-hidden="true" /> Em viagem</span>
                          : v.saida && !v.retorno ? <ChecklistStatus status={v.saida.status} descricao={v.saida.status === 'REPROVADO' ? 'Saída reprovada' : 'Sem retorno'} />
                            : v.retorno && !v.saida ? <span className="text-xs text-muted-foreground">Retorno sem saída</span>
                              : <span className="text-xs text-muted-foreground">Concluída</span>}
                      </td>
                    </tr>
                  ))}
                </Table>
              </Card>
            )}
          </div>
        );
      }}
    </Loadable>
  );
}

// ================================================================== Histórico
const SECOES = [
  { id: 'operacional', label: 'Registros operacionais' },
  { id: 'cadastro', label: 'Alterações cadastrais e de status' },
  { id: 'manutencao', label: 'Manutenção' },
  { id: 'oficina', label: 'Orçamentos, OS e custos' },
] as const;
export type SecaoHistorico = (typeof SECOES)[number]['id'];

export function AbaHistorico({ vehicleId, cockpit, secao, setSecao, filtros, filtrosBar, abrir, manutencao }: {
  vehicleId: string; cockpit: Cockpit; secao: SecaoHistorico; setSecao: (s: SecaoHistorico) => void;
  filtros: FiltrosTela; filtrosBar: React.ReactNode; abrir: (r: RegistroRef) => void; manutencao: React.ReactNode;
}) {
  const { user } = useAuth();
  const [abaOficina, setAbaOficina] = useState<VehicleCockpitTab>('maintenance');
  return (
    <div>
      <div role="group" aria-label="Seção do histórico" className="flex flex-wrap gap-2 border-b border-border p-4">
        {SECOES.map(s => (
          <button key={s.id} type="button" aria-pressed={secao === s.id} onClick={() => setSecao(s.id)}
            className={`rounded-full border px-3 py-1 text-sm font-medium transition-colors ${secao === s.id ? 'border-foreground bg-foreground text-background' : 'border-border bg-background hover:bg-muted'}`}>
            {s.label}
          </button>
        ))}
      </div>
      {secao === 'operacional' && <>{filtrosBar}<LinhaDoTempo filtros={{ ...filtros, vehicleId }} abrir={abrir} mostrarVeiculo={false} /></>}
      {secao === 'cadastro' && (
        <Loadable state={cockpit}>
          {d => {
            const eventos = (d.manutencoes || []).filter((e: EventoVeiculo) => e.tipo === 'ALTERACAO' || e.tipo === 'KM');
            return !eventos.length ? <EmptyState message="Nenhuma alteração registrada." /> : (
              <ol className="divide-y divide-border">
                {eventos.map(e => (
                  <li key={e.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
                    <span className="whitespace-nowrap text-xs text-muted-foreground sm:w-36">{formatDateTime(e.data)}</span>
                    <span className="w-28 shrink-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{e.tipo === 'KM' ? 'Quilometragem' : /status/i.test(e.descricao) ? 'Status' : 'Cadastro'}</span>
                    <span className="text-sm">{e.descricao}</span>
                  </li>
                ))}
              </ol>
            );
          }}
        </Loadable>
      )}
      {secao === 'manutencao' && <div className="p-4">{manutencao}</div>}
      {secao === 'oficina' && (
        <Loadable state={cockpit}>
          {d => (
            <VehicleCockpitTabs
              vehicleDetails={{ ...d, infoCadastral: { ...d.infoCadastral, auditAlerts: [], cliente: user?.cliente || null } }}
              detailsTab={abaOficina} setDetailsTab={setAbaOficina} audience="portal" hiddenTabs={['info']} />
          )}
        </Loadable>
      )}
    </div>
  );
}
