import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ChevronRight, ClipboardCheck, Fuel, History, Search, Wrench, X } from 'lucide-react';
import { portalGestorApi } from '../../../services/portalGestor';
import { formatDateTime } from '../../../utils/vehicleStatus';
import { VehicleStatusBadge } from '../../../components/VehicleStatus';
import { Card, EmptyState, Loadable, PageHeader, Stat, Table, formatCurrency, formatDate, inputClass, useLoad } from '../ui';
import { ChecklistStatus, FiltrosBar, LinhaDoTempo, RegistroModal, SituacaoBadge } from './registros';
import { BASE_GESTAO as BASE, kmTexto, litrosTexto, precoLitro, useFiltrosUrl, useRegistroAberto, type FiltrosTela } from './util';
import type { AtendimentoManutencao, RegistroRef } from './tipos';

/**
 * Gestão de Veículos (Portal do Cliente): o que os motoristas enviam pelo App
 * Motorista. Somente leitura; os registros do app são imutáveis.
 *   /portal/gestao-veiculos                  veículos do cliente
 *   /portal/gestao-veiculos/veiculos/:id     detalhe com abas Checklist, Abastecimento, Histórico e Manutenção
 *   /portal/gestao-veiculos/checklists       Checklist de Veículos
 *   /portal/gestao-veiculos/abastecimentos   Histórico de Abastecimento
 *   /portal/gestao-veiculos/historico        Histórico de Veículos
 */

const gv = portalGestorApi.gestaoVeiculos;
function Cabecalho({ titulo, descricao }: { titulo: string; descricao: string }) {
  return <PageHeader title={titulo} description={descricao} />;
}

// ================================================================== tela principal
export function GestaoVeiculosLista() {
  const [busca, setBusca] = useState('');
  const [motoristaId, setMotoristaId] = useState('');
  const state = useLoad(() => gv.veiculos({ motoristaId: motoristaId || undefined }), [motoristaId]);
  const motoristas = useLoad(() => gv.motoristas());
  const termo = busca.trim().toLowerCase();
  const lista = useMemo(() => (state.data || []).filter(v => !termo
    || [v.placa, v.marca, v.modelo, v.prefixo, v.frota, v.subfrota, ...v.motoristas.map(m => m.nome)].some(x => (x || '').toLowerCase().includes(termo))), [state.data, termo]);

  return (
    <>
      <Cabecalho titulo="Gestão de Veículos" descricao="Checklists, abastecimentos e histórico enviados pelos motoristas no App Motorista." />
      <Card>
        <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-[1fr_16rem]">
          <div className="relative">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input aria-label="Buscar veículo" className={`${inputClass} pl-9 pr-9`} placeholder="Buscar por placa, modelo, prefixo, frota ou motorista" value={busca} onChange={e => setBusca(e.target.value)} />
            {busca && (
              <button type="button" onClick={() => setBusca('')} aria-label="Limpar busca" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted">
                <X size={15} />
              </button>
            )}
          </div>
          <select aria-label="Filtrar por motorista" className={inputClass} value={motoristaId} onChange={e => setMotoristaId(e.target.value)}>
            <option value="">Todos os motoristas</option>
            {(motoristas.data || []).map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}
          </select>
        </div>
        <Loadable state={state}>
          {() => lista.length === 0 ? <EmptyState message="Nenhum veículo encontrado." /> : (
            <Table head={['Placa', 'Marca / modelo', 'Prefixo / frota', 'Motorista', 'Status', 'Último checklist', 'Último abastecimento', '']}>
              {lista.map(v => (
                <tr key={v.id} className="hover:bg-muted/40">
                  <td className="whitespace-nowrap px-4 py-3 font-semibold">
                    <Link to={`${BASE}/veiculos/${v.id}`} className="text-link hover:underline">{v.placa}</Link>
                  </td>
                  <td className="px-4 py-3">{v.marca} {v.modelo}</td>
                  <td className="px-4 py-3">{v.numeroFrota || '—'}{v.subfrota ? <span className="block text-xs text-muted-foreground">{v.subfrota}</span> : null}</td>
                  <td className="px-4 py-3">{v.motoristas.map(m => m.nome).join(', ') || <span className="text-muted-foreground">Sem motorista</span>}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col items-start gap-1">
                      <VehicleStatusBadge status={v.status} />
                      <SituacaoBadge situacao={v.situacao} />
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    {v.ultimoChecklist ? (
                      <>
                        {formatDateTime(v.ultimoChecklist.finalizadaEm)}
                        <span className="block"><ChecklistStatus status={v.ultimoChecklist.status} descricao={v.ultimoChecklist.descricao} /></span>
                      </>
                    ) : <span className="text-muted-foreground">Nenhum</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">{v.ultimoAbastecimento ? formatDateTime(v.ultimoAbastecimento.abastecidoEm) : <span className="text-muted-foreground">Nenhum</span>}</td>
                  <td className="px-4 py-3 text-right">
                    <Link to={`${BASE}/veiculos/${v.id}`} aria-label={`Abrir ${v.placa}`} className="inline-flex rounded-md p-1 text-muted-foreground hover:bg-muted"><ChevronRight size={16} /></Link>
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Loadable>
      </Card>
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
const ABAS = [
  { id: 'checklist', label: 'Checklist', icon: ClipboardCheck },
  { id: 'abastecimento', label: 'Abastecimento', icon: Fuel },
  { id: 'historico', label: 'Histórico', icon: History },
  { id: 'manutencao', label: 'Manutenção', icon: Wrench },
] as const;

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

export function GestaoVeiculoDetalhe() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const aba = (ABAS.find(a => a.id === params.get('aba'))?.id || 'checklist') as (typeof ABAS)[number]['id'];
  const [filtros, setFiltros] = useState<FiltrosTela>({});
  const { atual, abrir, fechar } = useRegistroAberto();
  const state = useLoad(() => gv.veiculo(id), [id]);
  const filtrosVeiculo = { ...filtros, vehicleId: id };

  return (
    <>
      <Link to={BASE} className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft size={15} /> Gestão de Veículos</Link>
      <Loadable state={state}>
        {v => (
          <>
            <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">{v.placa} <span className="font-normal text-muted-foreground">· {v.marca} {v.modelo}</span></h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  {[v.numeroFrota && `Frota ${v.numeroFrota}`, v.subfrota, kmTexto(v.kmAtual), v.motoristas.length ? `Motorista: ${v.motoristas.map(m => m.nome).join(', ')}` : 'Sem motorista vinculado'].filter(Boolean).join(' · ')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2"><VehicleStatusBadge status={v.status} /><SituacaoBadge situacao={v.situacao} /></div>
            </div>
            <div className="mb-5 grid gap-3 sm:grid-cols-4">
              <Stat label="Checklists" value={v.totais.checklists} />
              <Stat label="Abastecimentos" value={v.totais.abastecimentos} />
              <Stat label="Ocorrências abertas" value={v.totais.ocorrenciasAbertas} tone={v.totais.ocorrenciasAbertas ? 'danger' : 'default'} />
              <Stat label="Fotos e anexos" value={v.totais.arquivos} />
            </div>
          </>
        )}
      </Loadable>

      <div role="tablist" aria-label="Registros do veículo" className="mb-3 flex gap-1 border-b border-border">
        {ABAS.map(a => {
          const Icone = a.icon;
          const ativa = aba === a.id;
          return (
            <button key={a.id} role="tab" aria-selected={ativa} type="button"
              onClick={() => setParams(p => { const n = new URLSearchParams(p); n.set('aba', a.id); n.delete('registro'); return n; })}
              className={`-mb-px inline-flex items-center gap-2 border-b-2 px-4 py-2 text-sm font-medium ${ativa ? 'border-primary text-link' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
              <Icone size={16} aria-hidden="true" /> {a.label}
            </button>
          );
        })}
      </div>

      <Card>
        {aba !== 'manutencao' && <FiltrosBar valor={filtros} onChange={setFiltros} semVeiculo comTipo={aba === 'historico'} />}
        {aba === 'checklist' && <TabelaChecklists filtros={filtrosVeiculo} abrir={abrir} mostrarVeiculo={false} />}
        {aba === 'abastecimento' && <TabelaAbastecimentos filtros={filtrosVeiculo} abrir={abrir} mostrarVeiculo={false} />}
        {aba === 'historico' && <LinhaDoTempo filtros={filtrosVeiculo} abrir={abrir} mostrarVeiculo={false} />}
        {aba === 'manutencao' && <PainelManutencao vehicleId={id} />}
      </Card>
      <RegistroModal registro={atual} onClose={fechar} abrir={abrir} />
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
