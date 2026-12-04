import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Ban, CheckCircle2, ChevronRight, ClipboardCheck, FileText, Fuel, History, Pencil, Plus, Route, Search, Truck, UserRound, UserX, Wrench, X } from 'lucide-react';
import { portalGestorApi } from '../../../services/portalGestor';
import { formatDateTime, isVehicleInactive } from '../../../utils/vehicleStatus';
import { VehicleStatusBadge } from '../../../components/VehicleStatus';
import { Card, EmptyState, Loadable, PageHeader, Stat, Table, btnPrimary, btnSecondary, formatCurrency, formatDate, inputClass, useLoad } from '../ui';
import { ChecklistStatus, FiltrosBar, LinhaDoTempo, RegistroModal, SituacaoBadge } from './registros';
import { BASE_GESTAO as BASE, kmTexto, litrosTexto, precoLitro, useFiltrosUrl, useRegistroAberto, type FiltrosTela } from './util';
import type { AtendimentoManutencao, CockpitVeiculo, RegistroRef, VeiculoGestao } from './tipos';
import { OPCOES_STATUS, SEM_CONTRATO, contratos, filtrarVeiculos, indicadores, type FiltroVeiculos, type Indicadores } from './indicadores';
import { VeiculoFormModal } from './VeiculoForm';
import { AbaDados, AbaHistorico, AbaMonitoramento, AbaMotorista, type SecaoHistorico } from './abasVeiculo';

/**
 * Gestão de Veículos (Portal do Cliente): tela única da frota — cadastro, status, motoristas e
 * o que os motoristas enviam pelo App Motorista (registros do app são imutáveis).
 *   /portal/gestao-veiculos                  indicadores + veículos (cadastrar/editar)
 *   /portal/gestao-veiculos/veiculos/:id     detalhe com abas Dados cadastrais, Motorista, Checklist,
 *                                            Abastecimento, Monitoramento e Histórico
 *   /portal/veiculos[/:id]                   rota antiga: redireciona para as acima
 *   /portal/gestao-veiculos/checklists       Checklist de Veículos
 *   /portal/gestao-veiculos/abastecimentos   Histórico de Abastecimento
 *   /portal/gestao-veiculos/historico        Histórico de Veículos
 */

const gv = portalGestorApi.gestaoVeiculos;
function Cabecalho({ titulo, descricao }: { titulo: string; descricao: string }) {
  return <PageHeader title={titulo} description={descricao} />;
}

// ================================================================== tela principal
/** Cadastro: novo veículo, ou edição (carrega o cadastro completo antes de abrir o formulário). */
function CadastroVeiculo({ vehicleId, contratos, onClose, onSaved, onDeleted }: { vehicleId: string | null; contratos: string[]; onClose: () => void; onSaved: (id: string) => void; onDeleted: () => void }) {
  const state = useLoad<CockpitVeiculo | null>(() => (vehicleId ? portalGestorApi.veiculo(vehicleId) : Promise.resolve(null)), [vehicleId]);
  if (!vehicleId) return <VeiculoFormModal contratos={contratos} onClose={onClose} onSaved={onSaved} />;
  if (!state.data) return null;
  return <VeiculoFormModal veiculo={state.data.infoCadastral} contratos={contratos} onClose={onClose} onSaved={onSaved} onDeleted={onDeleted} />;
}

const CARDS: { chave: keyof Indicadores; filtro: string; rotulo: string; icone: typeof Truck; tom: string }[] = [
  { chave: 'total', filtro: '', rotulo: 'Total de veículos', icone: Truck, tom: 'text-foreground' },
  { chave: 'ativos', filtro: 'ATIVOS', rotulo: 'Ativos', icone: CheckCircle2, tom: 'text-emerald-600' },
  { chave: 'inativos', filtro: 'INATIVOS', rotulo: 'Inativos', icone: Ban, tom: 'text-slate-500' },
  { chave: 'emOperacao', filtro: 'OPERACAO', rotulo: 'Em operação', icone: Route, tom: 'text-sky-600' },
  { chave: 'emManutencao', filtro: 'MANUTENCAO', rotulo: 'Em manutenção', icone: Wrench, tom: 'text-orange-600' },
  { chave: 'semMotorista', filtro: 'SEM_MOTORISTA', rotulo: 'Sem motorista', icone: UserX, tom: 'text-amber-600' },
];

const hora = (d: string) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const ultimoChecklist = (v: VeiculoGestao) => v.ultimoChecklist ? (
  <>
    <span className="block whitespace-nowrap">{formatDate(v.ultimoChecklist.finalizadaEm)} <span className="text-xs text-muted-foreground">{hora(v.ultimoChecklist.finalizadaEm)}</span></span>
    <ChecklistStatus status={v.ultimoChecklist.status} descricao={v.ultimoChecklist.descricao} />
  </>
) : <span className="text-muted-foreground">Nenhum</span>;
const ultimoAbastecimento = (v: VeiculoGestao) => v.ultimoAbastecimento ? (
  <>
    <span className="block whitespace-nowrap">{formatDate(v.ultimoAbastecimento.abastecidoEm)}</span>
    <span className="text-xs text-muted-foreground">{hora(v.ultimoAbastecimento.abastecidoEm)}</span>
  </>
) : <span className="text-muted-foreground">Nenhum</span>;
/** Situação do App Motorista só quando acrescenta algo ao Status do Veículo (ex.: Liberado, Bloqueado). */
const situacaoExtra = (v: Pick<VeiculoGestao, 'status' | 'situacao'>) =>
  (v.situacao && v.situacao.descricao !== v.status && !isVehicleInactive(v.status) ? v.situacao : null);
const anoTexto = (v: VeiculoGestao) => (v.anoFabricacao ? `${v.anoFabricacao}/${v.anoModelo}` : '—');
const motoristasTexto = (v: VeiculoGestao) => v.motoristas.map(m => m.nome).join(', ');

/**
 * Gestão de Veículos — tela única (unifica as antigas "Meus Veículos" e "Gestão de Veículos"):
 * indicadores, listagem com busca/filtros (guardados na URL) e cadastro/edição.
 */
export function GestaoVeiculosLista() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const filtro: FiltroVeiculos = { busca: params.get('q') || '', status: params.get('status') || '', contrato: params.get('contrato') || '', motoristaId: params.get('motorista') || '' };
  const setFiltro = (f: Partial<FiltroVeiculos>) => setParams(p => {
    const n = new URLSearchParams(p);
    const chaves: Record<keyof FiltroVeiculos, string> = { busca: 'q', status: 'status', contrato: 'contrato', motoristaId: 'motorista' };
    (Object.keys(f) as (keyof FiltroVeiculos)[]).forEach(k => { if (f[k]) n.set(chaves[k], f[k]!); else n.delete(chaves[k]); });
    return n;
  }, { replace: true });
  const [cadastro, setCadastro] = useState<{ id: string | null } | null>(null);

  const state = useLoad(() => gv.veiculos(), []);
  const motoristas = useLoad(() => gv.motoristas(), []);
  const todos = useMemo(() => state.data || [], [state.data]);
  const ind = useMemo(() => indicadores(todos), [todos]);
  const listaContratos = useMemo(() => contratos(todos), [todos]);
  const lista = useMemo(() => filtrarVeiculos(todos, filtro), [todos, filtro.busca, filtro.status, filtro.contrato, filtro.motoristaId]); // eslint-disable-line react-hooks/exhaustive-deps
  const temFiltro = !!(filtro.busca || filtro.status || filtro.contrato || filtro.motoristaId);
  const abrir = (id: string) => navigate(`${BASE}/veiculos/${id}`);

  return (
    <>
      <PageHeader
        title="Gestão de Veículos"
        description="Cadastro e operação da frota: status, motoristas, checklists, abastecimentos e histórico de cada veículo."
        actions={<button type="button" className={btnPrimary} onClick={() => setCadastro({ id: null })}><Plus size={16} aria-hidden="true" /> Cadastrar veículo</button>}
      />

      {/* Indicadores (clique para filtrar a lista) */}
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {CARDS.map(c => {
          const Icone = c.icone;
          const ativo = filtro.status === c.filtro && (c.filtro !== '' || !temFiltro);
          return (
            <button key={c.chave} type="button" aria-pressed={ativo} onClick={() => setFiltro({ status: c.filtro })}
              className={`rounded-xl border bg-card p-4 text-left shadow-sm transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${ativo ? 'border-primary ring-1 ring-primary/30' : 'border-border'}`}>
              <span className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                {c.rotulo}<Icone size={16} className={c.tom} aria-hidden="true" />
              </span>
              <span className={`mt-1 block text-2xl font-semibold tabular-nums ${c.tom}`}>{state.data ? ind[c.chave] : '—'}</span>
            </button>
          );
        })}
      </div>

      <Card>
        <div className="grid gap-3 border-b border-border p-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_12rem_12rem_12rem_auto]">
          <div className="relative md:col-span-2 xl:col-span-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input aria-label="Buscar por placa, prefixo ou motorista" className={`${inputClass} pl-9 pr-9`} placeholder="Buscar por placa, prefixo ou motorista"
              value={filtro.busca} onChange={e => setFiltro({ busca: e.target.value })} />
            {filtro.busca && (
              <button type="button" onClick={() => setFiltro({ busca: '' })} aria-label="Limpar busca" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted">
                <X size={15} />
              </button>
            )}
          </div>
          <select aria-label="Filtrar por status" className={inputClass} value={filtro.status} onChange={e => setFiltro({ status: e.target.value })}>
            {OPCOES_STATUS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <select aria-label="Filtrar por contrato" className={inputClass} value={filtro.contrato} onChange={e => setFiltro({ contrato: e.target.value })}>
            <option value="">Todos os contratos</option>
            {listaContratos.map(c => <option key={c} value={c}>{c}</option>)}
            <option value={SEM_CONTRATO}>Sem contrato</option>
          </select>
          <select aria-label="Filtrar por motorista" className={inputClass} value={filtro.motoristaId} onChange={e => setFiltro({ motoristaId: e.target.value })}>
            <option value="">Todos os motoristas</option>
            {(motoristas.data || []).map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}
          </select>
          {temFiltro && (
            <button type="button" className={`${btnSecondary} whitespace-nowrap`} onClick={() => setFiltro({ busca: '', status: '', contrato: '', motoristaId: '' })}>Limpar filtros</button>
          )}
        </div>

        <Loadable state={state}>
          {() => lista.length === 0 ? (
            <EmptyState message={temFiltro ? 'Nenhum veículo encontrado com esses filtros.' : 'Nenhum veículo cadastrado para a sua empresa.'} />
          ) : (
            <>
              {/* Computador: tabela */}
              <div className="hidden xl:block">
                <Table head={['Placa', 'Prefixo', 'Marca', 'Modelo', 'Ano', 'Motorista', 'Status', <span key="c" className="block whitespace-normal leading-tight">Último<br />checklist</span>, <span key="b" className="block whitespace-normal leading-tight">Último<br />abastecimento</span>, <span key="a" className="sr-only">Ações</span>]}>
                  {lista.map(v => (
                    <tr key={v.id} className="cursor-pointer hover:bg-muted/40" onClick={() => abrir(v.id)}>
                      <td className="whitespace-nowrap px-3 py-3">
                        <Link to={`${BASE}/veiculos/${v.id}`} onClick={e => e.stopPropagation()} className="font-mono text-sm font-semibold tracking-wide text-link hover:underline">{v.placa}</Link>
                        {v.subfrota && <span className="block text-xs text-muted-foreground">{v.subfrota}</span>}
                      </td>
                      <td className="px-3 py-3">{v.prefixo || <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-3 py-3">{v.marca}</td>
                      <td className="px-3 py-3">{v.modelo}</td>
                      <td className="whitespace-nowrap px-3 py-3 tabular-nums">{anoTexto(v)}</td>
                      <td className="max-w-[9rem] truncate px-3 py-3" title={motoristasTexto(v)}>{motoristasTexto(v) || <span className="text-amber-700">Sem motorista</span>}</td>
                      <td className="px-3 py-3">
                        <div className="flex max-w-[9.5rem] flex-col items-start gap-1 [&>span]:whitespace-normal">
                          <VehicleStatusBadge status={v.status} />
                          <SituacaoBadge situacao={situacaoExtra(v)} />
                        </div>
                      </td>
                      <td className="px-3 py-3 text-sm">{ultimoChecklist(v)}</td>
                      <td className="px-3 py-3 text-sm">{ultimoAbastecimento(v)}</td>
                      <td className="whitespace-nowrap py-3 pl-1 pr-2 text-right" onClick={e => e.stopPropagation()}>
                        <div className="inline-flex">
                          <button type="button" aria-label={`Editar cadastro de ${v.placa}`} title="Editar cadastro" onClick={() => setCadastro({ id: v.id })}
                            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil size={16} /></button>
                          <Link to={`${BASE}/veiculos/${v.id}`} aria-label={`Ver detalhes de ${v.placa}`} title="Ver detalhes"
                            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><ChevronRight size={16} /></Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </Table>
              </div>

              {/* Celular e tablet: cartões */}
              <ul className="grid gap-3 p-3 sm:grid-cols-2 xl:hidden">
                {lista.map(v => (
                  <li key={v.id} className="rounded-lg border border-border bg-card p-4">
                    <div className="flex items-start justify-between gap-3">
                      <Link to={`${BASE}/veiculos/${v.id}`} className="min-w-0">
                        <p className="font-mono text-base font-semibold tracking-wide text-link">{v.placa}</p>
                        <p className="truncate text-sm font-medium text-foreground">{v.marca} {v.modelo}</p>
                        <p className="text-xs text-muted-foreground">{[anoTexto(v), v.prefixo && `Prefixo ${v.prefixo}`, v.subfrota].filter(Boolean).join(' · ')}</p>
                      </Link>
                      <div className="flex flex-col items-end gap-1"><VehicleStatusBadge status={v.status} /><SituacaoBadge situacao={situacaoExtra(v)} /></div>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                      <div className="col-span-2"><dt className="text-xs text-muted-foreground">Motorista</dt><dd className="truncate">{motoristasTexto(v) || <span className="text-amber-700">Sem motorista</span>}</dd></div>
                      <div><dt className="text-xs text-muted-foreground">Último checklist</dt><dd>{ultimoChecklist(v)}</dd></div>
                      <div><dt className="text-xs text-muted-foreground">Último abastecimento</dt><dd>{ultimoAbastecimento(v)}</dd></div>
                    </dl>
                    <div className="mt-3 flex gap-2">
                      <Link to={`${BASE}/veiculos/${v.id}`} className={`${btnSecondary} h-9 flex-1 text-xs`}>Ver detalhes <ChevronRight size={14} aria-hidden="true" /></Link>
                      <button type="button" className={`${btnSecondary} h-9 text-xs`} onClick={() => setCadastro({ id: v.id })}><Pencil size={14} aria-hidden="true" /> Editar</button>
                    </div>
                  </li>
                ))}
              </ul>

              <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
                {lista.length === todos.length ? `${todos.length} ${todos.length === 1 ? 'veículo' : 'veículos'}` : `${lista.length} de ${todos.length} veículos`}
              </p>
            </>
          )}
        </Loadable>
      </Card>
      {cadastro && (
        <CadastroVeiculo vehicleId={cadastro.id} contratos={listaContratos} onClose={() => setCadastro(null)}
          onSaved={id => { setCadastro(null); if (cadastro.id) state.reload(); else navigate(`${BASE}/veiculos/${id}?aba=dados`); }}
          onDeleted={() => { setCadastro(null); state.reload(); }} />
      )}
    </>
  );
}

// ================================================================== tabelas reutilizadas
function TabelaChecklists({ filtros, abrir, mostrarVeiculo = true }: { filtros: FiltrosTela; abrir: (r: RegistroRef) => void; mostrarVeiculo?: boolean }) {
  const state = useLoad(() => gv.checklists({ ...filtros, limite: 200 }), [JSON.stringify(filtros)]);
  return (
    <Loadable state={state}>
      {lista => lista.length === 0 ? <EmptyState message="Nenhum checklist encontrado." /> : (
        <Table head={['Data e hora', ...(mostrarVeiculo ? ['Veículo'] : []), 'Tipo', 'Motorista', 'Quilometragem', 'Resultado', 'Itens', 'Fotos']}>
          {lista.map(c => (
            <tr key={c.id} className="cursor-pointer hover:bg-muted/40" onClick={() => abrir({ tipo: 'CHECKLIST', id: c.id })}>
              <td className="whitespace-nowrap px-4 py-3">
                <button type="button" className="text-link hover:underline" onClick={e => { e.stopPropagation(); abrir({ tipo: 'CHECKLIST', id: c.id }); }}>{formatDateTime(c.finalizadaEm)}</button>
              </td>
              {mostrarVeiculo && <td className="whitespace-nowrap px-4 py-3 font-medium">{c.veiculo.placa}</td>}
              <td className="px-4 py-3">{c.tipoDescricao}</td>
              <td className="px-4 py-3">{c.motorista.nome}<span className="block text-xs text-muted-foreground">{c.motorista.cpf}</span></td>
              <td className="whitespace-nowrap px-4 py-3 tabular-nums">{kmTexto(c.km)}</td>
              <td className="px-4 py-3"><ChecklistStatus status={c.status} descricao={c.statusDescricao} /></td>
              <td className="whitespace-nowrap px-4 py-3 text-xs">
                <span className="text-emerald-700">{c.totalRespostas - c.totalNaoOk} aprovados</span>
                {c.totalNaoOk > 0 && <span className="block text-rose-700">{c.totalNaoOk} reprovado(s)</span>}
              </td>
              <td className="px-4 py-3 tabular-nums">{c.totalFotos}</td>
            </tr>
          ))}
        </Table>
      )}
    </Loadable>
  );
}

function TabelaAbastecimentos({ filtros, abrir, mostrarVeiculo = true }: { filtros: FiltrosTela; abrir: (r: RegistroRef) => void; mostrarVeiculo?: boolean }) {
  const state = useLoad(() => gv.abastecimentos({ ...filtros, ordem: 'desc', limite: 500 }), [JSON.stringify(filtros)]);
  return (
    <Loadable state={state}>
      {({ abastecimentos, resumo, temMais }) => (
        <>
          <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <Stat label="Abastecimentos" value={resumo.quantidade} hint={resumo.quantidade ? `${resumo.tanquesCheios} com tanque cheio` : undefined} />
            <Stat label="Total de litros" value={litrosTexto(resumo.litros)} />
            <Stat label="Valor total gasto" value={formatCurrency(resumo.valorTotal)} />
            <Stat label="Valor médio por litro" value={resumo.valorMedioLitro != null ? precoLitro(resumo.valorMedioLitro) : '—'} hint="Total gasto ÷ litros" />
            <Stat label="Veículos abastecidos" value={resumo.veiculos} />
          </div>
          {abastecimentos.length === 0 ? <EmptyState message="Nenhum abastecimento encontrado." /> : (
            <Table head={['Data', ...(mostrarVeiculo ? ['Veículo', 'Placa'] : []), 'Motorista', 'Combustível', 'Litros', 'R$/litro', 'Total', 'Quilometragem', 'Tanque', 'Comprovante']}>
              {abastecimentos.map(a => (
                <tr key={a.id} className="cursor-pointer hover:bg-muted/40" onClick={() => abrir({ tipo: 'ABASTECIMENTO', id: a.id })}>
                  <td className="whitespace-nowrap px-4 py-3">
                    <button type="button" className="text-link hover:underline" onClick={e => { e.stopPropagation(); abrir({ tipo: 'ABASTECIMENTO', id: a.id }); }}>{formatDateTime(a.abastecidoEm)}</button>
                    {a.dataAjustada && <span className="block text-[11px] font-semibold text-amber-800" title="Data informada pelo motorista, diferente do momento do registro">data ajustada</span>}
                  </td>
                  {mostrarVeiculo && <td className="min-w-[9rem] px-4 py-3">{[a.veiculo.prefixo || a.veiculo.frota, `${a.veiculo.marca} ${a.veiculo.modelo}`].filter(Boolean).join(' · ')}</td>}
                  {mostrarVeiculo && <td className="whitespace-nowrap px-4 py-3 font-medium">{a.veiculo.placa}</td>}
                  <td className="px-4 py-3">{a.motorista.nome}</td>
                  <td className="px-4 py-3">{a.combustivelDescricao}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums">{litrosTexto(a.litros)}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums">{precoLitro(a.valorLitro)}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-medium tabular-nums">{formatCurrency(a.valorTotal)}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums">{kmTexto(a.km)}</td>
                  <td className="whitespace-nowrap px-4 py-3">{a.tanqueCheio === true ? <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-800">Cheio</span> : a.tanqueCheio === false ? 'Parcial' : <span className="text-muted-foreground" title="Registro anterior à informação do tanque">—</span>}</td>
                  <td className="px-4 py-3">
                    {a.arquivos.length
                      ? <button type="button" className="text-link hover:underline" onClick={e => { e.stopPropagation(); abrir({ tipo: 'ABASTECIMENTO', id: a.id }); }}>Visualizar</button>
                      : <span className="text-muted-foreground">—</span>}
                  </td>
                </tr>
              ))}
            </Table>
          )}
          {temMais && <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">Mostrando os {abastecimentos.length} mais recentes de {resumo.quantidade}. Os indicadores consideram todos. Use os filtros para ver os demais.</p>}
        </>
      )}
    </Loadable>
  );
}

// ================================================================== detalhe do veículo
const ETAPA_TOM: Record<string, string> = {
  PRONTO: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800',
  DIAGNOSTICO: 'border-amber-500/40 bg-amber-500/10 text-amber-800',
  AGUARDANDO_PECA: 'border-amber-500/40 bg-amber-500/10 text-amber-800',
  MANUTENCAO: 'border-amber-500/40 bg-amber-500/10 text-amber-800',
  RECUSADA: 'border-rose-500/40 bg-rose-500/10 text-rose-800',
  SEM_MANUTENCAO: 'border-border bg-muted text-muted-foreground',
};
function EtapaBadge({ etapa }: { etapa: { codigo: string; descricao: string } }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold ${ETAPA_TOM[etapa.codigo] || 'border-sky-500/40 bg-sky-500/10 text-sky-800'}`}>
      {etapa.descricao}
    </span>
  );
}

function AtendimentoCard({ a }: { a: AtendimentoManutencao }) {
  return (
    <div className={`rounded-xl border border-border p-4 ${a.concluido ? 'bg-muted/40' : 'bg-background'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold">{a.rotulo}</h3>
          <EtapaBadge etapa={a.etapa} />
          {a.statusOs ? <span className="text-xs text-muted-foreground">Status da OS: {a.statusOs}</span> : null}
        </div>
        <span className="text-xs text-muted-foreground">
          Aberta em {formatDate(a.abertoEm)}{a.oficina ? ` · ${a.oficina}` : ''}{a.prazoExecucao && !a.concluido ? ` · Prazo: ${a.prazoExecucao}` : ''}
        </span>
      </div>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <div className="space-y-3 text-sm">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Problema informado</p>
            <p className="mt-0.5 whitespace-pre-line">{a.problema || '—'}</p>
          </div>
          {a.servicos.length ? (
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Serviços</p>
              <ul className="mt-0.5 list-disc pl-5">{a.servicos.map((s, i) => <li key={i}>{s}</li>)}</ul>
            </div>
          ) : null}
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Andamento</p>
          <ol className="mt-1 space-y-1.5 border-l border-border pl-4 text-sm">
            {a.andamento.map((p, i) => (
              <li key={i} className="relative">
                <span className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ${i === a.andamento.length - 1 ? 'bg-primary' : 'bg-border'}`} aria-hidden="true" />
                <span className={i === a.andamento.length - 1 ? 'font-medium' : ''}>{p.descricao}</span>
                <span className="ml-2 text-xs text-muted-foreground">{formatDateTime(p.data)}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

/** Status e OS do veículo: os mesmos dados que o motorista vê no App Motorista. */
function PainelManutencao({ vehicleId }: { vehicleId: string }) {
  const state = useLoad(() => gv.manutencao(vehicleId), [vehicleId]);
  return (
    <Loadable state={state}>
      {m => {
        const emAndamento = m.atendimentos.filter(a => !a.concluido);
        const concluidos = m.atendimentos.filter(a => a.concluido);
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted/30 p-4">
              <span className="text-sm text-muted-foreground">Situação na oficina</span>
              <EtapaBadge etapa={m.situacao} />
              <span className="text-sm text-muted-foreground">
                Status do veículo: <span className="font-medium text-foreground">{m.veiculo.status}</span>
                {m.veiculo.statusAtualizadoEm ? ` desde ${formatDateTime(m.veiculo.statusAtualizadoEm)}` : ''}
              </span>
              <span className="ml-auto text-xs text-muted-foreground">O motorista vê estas mesmas informações no App Motorista (sem o status da OS).</span>
            </div>
            {m.ocorrenciasAbertas.length ? (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-sm">
                <p className="mb-1 text-xs font-medium uppercase tracking-wide text-rose-800">Problemas informados no checklist (abertos)</p>
                <ul className="space-y-1">
                  {m.ocorrenciasAbertas.map(o => (
                    <li key={o.id}><span className="font-medium">{o.item}</span>{o.impeditiva ? <span className="ml-1 text-rose-700">· impeditivo</span> : null}<span className="text-muted-foreground"> · {o.categoria} · {formatDate(o.criadaEm)}{o.observacao ? ` · ${o.observacao}` : ''}</span></li>
                  ))}
                </ul>
              </div>
            ) : null}
            {emAndamento.map(a => <AtendimentoCard key={a.id} a={a} />)}
            {concluidos.length ? <p className="pt-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Concluídos nos últimos 30 dias</p> : null}
            {concluidos.map(a => <AtendimentoCard key={a.id} a={a} />)}
            {!m.atendimentos.length ? <EmptyState message="Nenhuma ordem de serviço aberta ou recente para este veículo." /> : null}
          </div>
        );
      }}
    </Loadable>
  );
}

/** /portal/veiculos/:id (antiga "Meus Veículos") → detalhe da Gestão de Veículos, aba Dados cadastrais. */
export function RedirectVeiculoAntigo() {
  const { id = '' } = useParams();
  return <Navigate to={`${BASE}/veiculos/${encodeURIComponent(id)}?aba=dados`} replace />;
}

const ABAS = [
  { id: 'dados', label: 'Dados cadastrais', icon: FileText },
  { id: 'motorista', label: 'Motorista', icon: UserRound },
  { id: 'checklist', label: 'Checklist', icon: ClipboardCheck },
  { id: 'abastecimento', label: 'Abastecimento', icon: Fuel },
  { id: 'monitoramento', label: 'Monitoramento', icon: Route },
  { id: 'historico', label: 'Histórico', icon: History },
] as const;
type Aba = (typeof ABAS)[number]['id'];

/** Links antigos: ?aba=manutencao (Gestão) abre o Histórico na seção Manutenção. */
function lerAba(params: URLSearchParams): { aba: Aba; secao: SecaoHistorico } {
  const a = params.get('aba');
  if (a === 'manutencao') return { aba: 'historico', secao: 'manutencao' };
  const secao = (['operacional', 'cadastro', 'manutencao', 'oficina'].includes(params.get('secao') || '') ? params.get('secao') : 'operacional') as SecaoHistorico;
  return { aba: (ABAS.find(x => x.id === a)?.id || 'dados') as Aba, secao };
}

export function GestaoVeiculoDetalhe() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { aba, secao } = lerAba(params);
  const irPara = (novaAba: Aba, novaSecao?: SecaoHistorico) => setParams(p => {
    const n = new URLSearchParams(p);
    n.set('aba', novaAba);
    n.delete('registro');
    if (novaSecao) n.set('secao', novaSecao); else n.delete('secao');
    return n;
  });
  const [filtros, setFiltros] = useState<FiltrosTela>({});
  const [editando, setEditando] = useState(false);
  const { atual, abrir, fechar } = useRegistroAberto();
  const state = useLoad(() => gv.veiculo(id), [id]);
  const cockpit = useLoad<CockpitVeiculo>(() => portalGestorApi.veiculo(id), [id]);
  const recarregar = () => { state.reload(); cockpit.reload(); };
  const filtrosVeiculo = { ...filtros, vehicleId: id };
  const filtrosBar = <FiltrosBar valor={filtros} onChange={setFiltros} semVeiculo comTipo={aba === 'historico'} />;

  return (
    <>
      <Link to={BASE} className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft size={15} /> Gestão de Veículos</Link>
      <Loadable state={state}>
        {v => (
          <>
            <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0">
                <h1 className="text-2xl font-semibold tracking-tight"><span className="font-mono">{v.placa}</span> <span className="font-normal text-muted-foreground">· {v.marca} {v.modelo}</span></h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  {[v.prefixo && `Prefixo ${v.prefixo}`, v.subfrota && (/^contrato\b/i.test(v.subfrota) ? v.subfrota : `Contrato ${v.subfrota}`), kmTexto(v.kmAtual), v.motoristas.length ? `Motorista: ${v.motoristas.map(m => m.nome).join(', ')}` : 'Sem motorista vinculado'].filter(Boolean).join(' · ')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <VehicleStatusBadge status={v.status} /><SituacaoBadge situacao={situacaoExtra(v)} />
                <button type="button" className={`${btnSecondary} hidden h-9 sm:inline-flex`} onClick={() => setEditando(true)}><Pencil size={15} aria-hidden="true" /> Editar cadastro</button>
              </div>
            </div>
            <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Checklists" value={v.totais.checklists} />
              <Stat label="Abastecimentos" value={v.totais.abastecimentos} />
              <Stat label="Ocorrências abertas" value={v.totais.ocorrenciasAbertas} tone={v.totais.ocorrenciasAbertas ? 'danger' : 'default'} />
              <Stat label="Fotos e anexos" value={v.totais.arquivos} />
            </div>
          </>
        )}
      </Loadable>

      <div role="tablist" aria-label="Detalhes do veículo" className="mb-3 flex gap-1 overflow-x-auto border-b border-border">
        {ABAS.map(a => {
          const Icone = a.icon;
          const ativa = aba === a.id;
          return (
            <button key={a.id} role="tab" aria-selected={ativa} type="button" onClick={() => irPara(a.id)}
              className={`-mb-px inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${ativa ? 'border-primary text-link' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
              <Icone size={16} aria-hidden="true" /> {a.label}
            </button>
          );
        })}
      </div>

      <Card>
        {aba === 'dados' && <AbaDados cockpit={cockpit} onEditar={() => setEditando(true)} onStatusSalvo={recarregar} />}
        {aba === 'motorista' && <AbaMotorista vehicleId={id} />}
        {aba === 'checklist' && <>{filtrosBar}<TabelaChecklists filtros={filtrosVeiculo} abrir={abrir} mostrarVeiculo={false} /></>}
        {aba === 'abastecimento' && <>{filtrosBar}<TabelaAbastecimentos filtros={filtrosVeiculo} abrir={abrir} mostrarVeiculo={false} /></>}
        {aba === 'monitoramento' && <AbaMonitoramento veiculo={state.data} abrir={abrir} />}
        {aba === 'historico' && (
          <AbaHistorico vehicleId={id} cockpit={cockpit} secao={secao} setSecao={s => irPara('historico', s)}
            filtros={filtros} filtrosBar={filtrosBar} abrir={abrir} manutencao={<PainelManutencao vehicleId={id} />} />
        )}
      </Card>
      <RegistroModal registro={atual} onClose={fechar} abrir={abrir} />
      {editando && cockpit.data && (
        <VeiculoFormModal veiculo={cockpit.data.infoCadastral} contratos={[]} onClose={() => setEditando(false)}
          onSaved={() => { setEditando(false); recarregar(); }}
          onDeleted={() => navigate(BASE, { replace: true })} />
      )}
    </>
  );
}

// ================================================================== listas gerais
export function GestaoChecklists() {
  const [filtros, setFiltros] = useFiltrosUrl();
  const { atual, abrir, fechar } = useRegistroAberto();
  return (
    <>
      <Cabecalho titulo="Checklist de Veículos" descricao="Checklists pré-viagem e de retorno enviados pelos motoristas. Clique em um checklist para ver todas as respostas e fotos." />
      <Card>
        <FiltrosBar valor={filtros} onChange={setFiltros} />
        <TabelaChecklists filtros={filtros} abrir={abrir} />
      </Card>
      <RegistroModal registro={atual} onClose={fechar} abrir={abrir} />
    </>
  );
}

export function GestaoAbastecimentos() {
  const [filtros, setFiltros] = useFiltrosUrl();
  const { atual, abrir, fechar } = useRegistroAberto();
  return (
    <>
      <Cabecalho titulo="Histórico de Abastecimento" descricao="Abastecimentos registrados pelos motoristas da frota no App Motorista, do mais recente ao mais antigo." />
      <Card>
        <FiltrosBar valor={filtros} onChange={setFiltros} comAbastecimento />
        <TabelaAbastecimentos filtros={filtros} abrir={abrir} />
      </Card>
      <RegistroModal registro={atual} onClose={fechar} abrir={abrir} />
    </>
  );
}

export function GestaoHistorico() {
  const [filtros, setFiltros] = useFiltrosUrl();
  const { atual, abrir, fechar } = useRegistroAberto();
  return (
    <>
      <Cabecalho titulo="Histórico de Veículos" descricao="Linha do tempo com checklists, abastecimentos, ocorrências, fotos e anexos." />
      <Card>
        <FiltrosBar valor={filtros} onChange={setFiltros} comTipo />
        <LinhaDoTempo filtros={filtros} abrir={abrir} />
      </Card>
      <RegistroModal registro={atual} onClose={fechar} abrir={abrir} />
    </>
  );
}
