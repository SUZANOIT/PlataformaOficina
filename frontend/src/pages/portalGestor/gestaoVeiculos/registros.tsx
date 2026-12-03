import { useEffect, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, ClipboardCheck, Fuel, ImageOff, Loader2, MapPin, Paperclip, RotateCcw, XCircle,
} from 'lucide-react';
import { portalGestorApi } from '../../../services/portalGestor';
import { formatDateTime } from '../../../utils/vehicleStatus';
import { EmptyState, Loadable, Modal, formatCurrency, inputClass, btnSecondary, useLoad } from '../ui';
import type { Localizacao as Loc, RegistroRef, RespostaChecklist, Situacao } from './tipos';
import { TANQUE_OPCOES, TIPOS_REGISTRO, TITULO_REGISTRO, kmTexto, litrosTexto, precoLitro, veiculoTexto, type FiltrosTela } from './util';

/** Componentes compartilhados da Gestão de Veículos (filtros, fotos, registros e linha do tempo). */

const gv = portalGestorApi.gestaoVeiculos;

// ------------------------------------------------------------------ status
const SITUACAO_TOM: Record<string, string> = {
  BLOQUEADO: 'bg-rose-500/10 text-rose-800 border-rose-500/30',
  EM_MANUTENCAO: 'bg-amber-500/15 text-amber-800 border-amber-500/30',
  AGUARDANDO_AVALIACAO: 'bg-amber-500/15 text-amber-800 border-amber-500/30',
  LIBERADO: 'bg-emerald-500/15 text-emerald-800 border-emerald-500/30',
  DISPONIVEL: 'bg-slate-500/10 text-slate-700 border-slate-500/20',
};
export function SituacaoBadge({ situacao }: { situacao?: Situacao | null }) {
  if (!situacao) return null;
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${SITUACAO_TOM[situacao.codigo] || SITUACAO_TOM.DISPONIVEL}`}>
      {situacao.descricao}
    </span>
  );
}

const CHECK_TOM: Record<string, string> = {
  APROVADO: 'bg-emerald-500/15 text-emerald-800',
  AGUARDANDO_AVALIACAO: 'bg-amber-500/15 text-amber-800',
  AGUARDANDO_MANUTENCAO: 'bg-amber-500/15 text-amber-800',
  REPROVADO: 'bg-rose-500/10 text-rose-800',
};
export function ChecklistStatus({ status, descricao }: { status: string; descricao?: string }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${CHECK_TOM[status] || 'bg-muted text-muted-foreground'}`}>{descricao || status}</span>;
}

// ------------------------------------------------------------------ filtros
/** Barra de filtros: veículo, placa, motorista, período e (opcional) tipo. */
export function FiltrosBar({ valor, onChange, comTipo, semVeiculo, comAbastecimento }: { valor: FiltrosTela; onChange: (f: FiltrosTela) => void; comTipo?: boolean; semVeiculo?: boolean; comAbastecimento?: boolean }) {
  const veiculos = useLoad(() => (semVeiculo ? Promise.resolve([]) : gv.veiculos()), [semVeiculo]);
  const motoristas = useLoad(() => gv.motoristas());
  const combustiveis = useLoad(() => (comAbastecimento ? gv.combustiveis() : Promise.resolve([])), [comAbastecimento]);
  const set = (k: keyof FiltrosTela, v: string) => onChange({ ...valor, [k]: v || undefined });
  const algum = Object.values(valor).some(Boolean);
  return (
    <div className={`grid gap-3 border-b border-border p-4 sm:grid-cols-2 ${comAbastecimento ? 'lg:grid-cols-4' : 'lg:grid-cols-6'}`}>
      {!semVeiculo && (
        <select aria-label="Filtrar por veículo" className={inputClass} value={valor.vehicleId || ''} onChange={e => set('vehicleId', e.target.value)}>
          <option value="">Todos os veículos</option>
          {(veiculos.data || []).map(v => <option key={v.id} value={v.id}>{v.placa}{v.numeroFrota ? ` (${v.numeroFrota})` : ''}</option>)}
        </select>
      )}
      {!semVeiculo && (
        <input aria-label="Filtrar por placa" className={inputClass} placeholder="Placa" value={valor.placa || ''} onChange={e => set('placa', e.target.value.toUpperCase())} maxLength={8} />
      )}
      <select aria-label="Filtrar por motorista" className={inputClass} value={valor.motoristaId || ''} onChange={e => set('motoristaId', e.target.value)}>
        <option value="">Todos os motoristas</option>
        {(motoristas.data || []).map(m => <option key={m.id} value={m.id}>{m.nome}{m.status !== 'ATIVO' ? ' (inativo)' : ''}</option>)}
      </select>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="shrink-0">De</span>
        <input type="date" aria-label="Data inicial" className={inputClass} value={valor.de || ''} onChange={e => set('de', e.target.value)} />
      </label>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="shrink-0">Até</span>
        <input type="date" aria-label="Data final" className={inputClass} value={valor.ate || ''} onChange={e => set('ate', e.target.value)} />
      </label>
      {comAbastecimento && (
        <select aria-label="Filtrar por combustível" className={inputClass} value={valor.combustivel || ''} onChange={e => set('combustivel', e.target.value)}>
          <option value="">Todos os combustíveis</option>
          {(combustiveis.data || []).map(c => <option key={c.codigo} value={c.codigo}>{c.nome}{c.ativo ? '' : ' (desativado)'}</option>)}
        </select>
      )}
      <div className="flex gap-2">
        {comAbastecimento && (
          <select aria-label="Filtrar por tanque" className={inputClass} value={valor.tanque || ''} onChange={e => set('tanque', e.target.value)}>
            {TANQUE_OPCOES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        )}
        {comTipo && (
          <select aria-label="Filtrar por tipo" className={inputClass} value={valor.tipo || ''} onChange={e => set('tipo', e.target.value)}>
            {TIPOS_REGISTRO.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        )}
        {algum && (
          <button type="button" className={`${btnSecondary} shrink-0 px-3`} onClick={() => onChange({})} aria-label="Limpar filtros" title="Limpar filtros">
            <RotateCcw size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ fotos
/** Foto/comprovante carregado com o token do portal (o arquivo nunca é público). */
export function Arquivo({ id, contentType, legenda }: { id: string; contentType?: string; legenda?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [erro, setErro] = useState(false);
  useEffect(() => {
    let ativo = true;
    let criado: string | null = null;
    gv.arquivoUrl(id).then(u => { criado = u; if (ativo) setUrl(u); else URL.revokeObjectURL(u); }).catch(() => ativo && setErro(true));
    return () => { ativo = false; if (criado) URL.revokeObjectURL(criado); };
  }, [id]);
  const pdf = contentType === 'application/pdf';
  return (
    <figure className="overflow-hidden rounded-lg border border-border bg-muted/40">
      <div className="flex aspect-[4/3] items-center justify-center">
        {erro ? <ImageOff size={22} className="text-muted-foreground" aria-label="Arquivo indisponível" />
          : !url ? <Loader2 size={18} className="animate-spin text-muted-foreground" aria-label="Carregando arquivo" />
            : pdf ? (
              <a href={url} target="_blank" rel="noreferrer" className="flex flex-col items-center gap-1 text-sm text-link hover:underline">
                <Paperclip size={22} /> Abrir PDF
              </a>
            ) : (
              <a href={url} target="_blank" rel="noreferrer" className="block h-full w-full" title="Abrir em tamanho real">
                <img src={url} alt={legenda || 'Foto enviada pelo motorista'} className="h-full w-full object-cover" />
              </a>
            )}
      </div>
      {legenda && <figcaption className="truncate px-2 py-1 text-[11px] text-muted-foreground" title={legenda}>{legenda}</figcaption>}
    </figure>
  );
}

function Localizacao({ loc }: { loc?: Loc | null }) {
  if (!loc) return <span className="text-muted-foreground">Não informada</span>;
  const q = `${loc.latitude},${loc.longitude}`;
  return (
    <a href={`https://www.google.com/maps?q=${encodeURIComponent(q)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-link hover:underline">
      <MapPin size={14} aria-hidden="true" /> {loc.latitude.toFixed(5)}, {loc.longitude.toFixed(5)}
      {loc.precisaoMetros ? <span className="text-xs text-muted-foreground"> (±{Math.round(loc.precisaoMetros)} m)</span> : null}
    </a>
  );
}

function Dado({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="mt-0.5 text-sm text-foreground">{children ?? '—'}</dd>
    </div>
  );
}

// ------------------------------------------------------------------ registros
function ChecklistDetalhe({ id }: { id: string }) {
  const state = useLoad(() => gv.checklist(id), [id]);
  return (
    <Loadable state={state}>
      {c => (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <ChecklistStatus status={c.status} descricao={c.statusDescricao} />
            <span className="text-sm text-muted-foreground">{c.tipoDescricao} · {veiculoTexto(c.veiculo)}</span>
          </div>
          {c.motivo && <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm">{c.motivo}</p>}
          <dl className="grid gap-4 sm:grid-cols-3">
            <Dado rotulo="Data e hora">{formatDateTime(c.finalizadaEm)}</Dado>
            <Dado rotulo="Motorista">{c.motorista.nome}</Dado>
            <Dado rotulo="CPF">{c.motorista.cpf}</Dado>
            <Dado rotulo="Quilometragem">{kmTexto(c.km)}</Dado>
            <Dado rotulo="Localização"><Localizacao loc={c.localizacao} /></Dado>
            <Dado rotulo="Sincronizado em">{formatDateTime(c.sincronizadaEm)}</Dado>
          </dl>
          <div>
            <h3 className="text-sm font-semibold">Observações</h3>
            <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{c.observacoes || 'Sem observações.'}</p>
          </div>

          <section aria-label="Itens reprovados">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-rose-700">
              <XCircle size={16} aria-hidden="true" /> Reprovados ({c.reprovados.length})
            </h3>
            {c.reprovados.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">Nenhum item reprovado.</p> : (
              <ul className="mt-2 space-y-2">
                {c.reprovados.map((r: RespostaChecklist) => (
                  <li key={r.itemId} className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{r.descricao}{r.valor ? `: ${r.valorRotulo || r.valor}` : ''}</span>
                      <span className="text-xs text-muted-foreground">{r.categoriaNome} · gravidade {r.gravidadeDescricao}</span>
                      {r.impeditivo && <span className="rounded bg-rose-600 px-1.5 text-[10px] font-bold uppercase text-white">Impeditivo</span>}
                      {r.novaAvaria && <span className="rounded bg-amber-500/20 px-1.5 text-[10px] font-bold uppercase text-amber-900">Avaria nova</span>}
                    </div>
                    {r.observacao && <p className="mt-1 text-sm">{r.observacao}</p>}
                    {r.fotos.length > 0 && (
                      <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
                        {r.fotos.map(f => <Arquivo key={f} id={f} />)}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Itens aprovados">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
              <CheckCircle2 size={16} aria-hidden="true" /> Aprovados ({c.aprovados.length})
            </h3>
            <ul className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
              {c.aprovados.map(r => (
                <li key={r.itemId} className="flex items-start gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span>{r.descricao}{r.valor ? <span className="text-muted-foreground">: {r.valorRotulo || r.valor}</span> : null}{r.observacao ? <span className="block text-xs text-muted-foreground">{r.observacao}</span> : null}</span></li>
              ))}
            </ul>
            {c.naoAplicaveis.length > 0 && (
              <p className="mt-2 text-xs text-muted-foreground">Não se aplica: {c.naoAplicaveis.map(r => r.descricao).join(', ')}</p>
            )}
          </section>

          <section aria-label="Fotos">
            <h3 className="text-sm font-semibold">Fotos ({c.fotos.length})</h3>
            {c.fotos.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">Nenhuma foto enviada.</p> : (
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {c.fotos.map(f => <Arquivo key={f.id} id={f.id} contentType={f.contentType} legenda={f.tipoDescricao} />)}
              </div>
            )}
          </section>
          <p className="break-all text-[11px] text-muted-foreground">Registro imutável · id {c.id} · SHA-256 {c.conteudoHash}</p>
        </div>
      )}
    </Loadable>
  );
}

function AbastecimentoDetalhe({ id }: { id: string }) {
  const state = useLoad(() => gv.abastecimento(id), [id]);
  return (
    <Loadable state={state}>
      {a => (
        <div className="space-y-5">
          <p className="text-sm text-muted-foreground">{veiculoTexto(a.veiculo)}{a.subfrota ? ` · ${a.subfrota}` : ''}</p>
          <dl className="grid gap-4 sm:grid-cols-3">
            <Dado rotulo="Data e hora">{formatDateTime(a.abastecidoEm)}{a.dataAjustada && <span className="ml-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800" title="Data informada pelo motorista, diferente do momento do registro">data ajustada</span>}</Dado>
            <Dado rotulo="Motorista">{a.motorista.nome} <span className="text-xs text-muted-foreground">({a.motorista.cpf})</span></Dado>
            <Dado rotulo="Quilometragem">{kmTexto(a.km)}</Dado>
            <Dado rotulo="Combustível">{a.combustivelDescricao}</Dado>
            <Dado rotulo="Tanque após o abastecimento">{a.tanqueDescricao}</Dado>
            <Dado rotulo="Litros">{litrosTexto(a.litros)}</Dado>
            <Dado rotulo="Valor por litro">{precoLitro(a.valorLitro)}</Dado>
            <Dado rotulo="Valor total"><strong>{formatCurrency(a.valorTotal)}</strong></Dado>
            <Dado rotulo="Posto">{a.posto.nome || '—'}</Dado>
            <Dado rotulo="CNPJ do posto">{a.posto.cnpj || '—'}</Dado>
            <Dado rotulo="Localização"><Localizacao loc={a.localizacao} /></Dado>
            <Dado rotulo="Registrado no app">{formatDateTime(a.criadoEm)}</Dado>
            <Dado rotulo="Sincronizado em">{formatDateTime(a.sincronizadoEm)}</Dado>
          </dl>
          <div>
            <h3 className="text-sm font-semibold">Observações</h3>
            <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{a.observacoes || 'Sem observações.'}</p>
          </div>
          <section aria-label="Comprovante">
            <h3 className="text-sm font-semibold">Comprovante / nota fiscal</h3>
            {a.arquivos.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">Nenhum comprovante enviado.</p> : (
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {a.arquivos.map(f => <Arquivo key={f.id} id={f.id} contentType={f.contentType} legenda={f.tipoDescricao} />)}
              </div>
            )}
          </section>
          <p className="break-all text-[11px] text-muted-foreground">Registro imutável · id {a.id} · SHA-256 {a.conteudoHash}</p>
        </div>
      )}
    </Loadable>
  );
}

function OcorrenciaDetalhe({ id, abrir }: { id: string; abrir: (r: RegistroRef) => void }) {
  const state = useLoad(() => gv.ocorrencia(id), [id]);
  return (
    <Loadable state={state}>
      {o => (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${o.status === 'ABERTA' ? 'bg-rose-500/10 text-rose-800' : 'bg-emerald-500/15 text-emerald-800'}`}>
              {o.status === 'ABERTA' ? 'Aberta' : 'Resolvida'}
            </span>
            {o.impeditiva && <span className="rounded bg-rose-600 px-1.5 text-[10px] font-bold uppercase text-white">Impeditiva</span>}
            <span className="text-sm text-muted-foreground">{veiculoTexto(o.veiculo)}</span>
          </div>
          <dl className="grid gap-4 sm:grid-cols-3">
            <Dado rotulo="Item">{o.item}</Dado>
            <Dado rotulo="Categoria">{o.categoriaNome}</Dado>
            <Dado rotulo="Gravidade">{o.gravidadeDescricao}</Dado>
            <Dado rotulo="Registrada em">{formatDateTime(o.criadaEm)}</Dado>
            <Dado rotulo="Motorista">{o.motorista.nome} <span className="text-xs text-muted-foreground">({o.motorista.cpf})</span></Dado>
            <Dado rotulo="Quilometragem">{kmTexto(o.checklist.km)}</Dado>
          </dl>
          <div>
            <h3 className="text-sm font-semibold">Descrição do motorista</h3>
            <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{o.observacao || '—'}</p>
          </div>
          {o.status !== 'ABERTA' && (
            <div>
              <h3 className="text-sm font-semibold">Resolução ({formatDateTime(o.resolvidaEm)})</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{o.resolucao || '—'}</p>
            </div>
          )}
          {o.fotos.length > 0 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {o.fotos.map(f => <Arquivo key={f.id} id={f.id} contentType={f.contentType} />)}
            </div>
          )}
          <button type="button" className={btnSecondary} onClick={() => abrir({ tipo: 'CHECKLIST', id: o.checklist.id })}>
            <ClipboardCheck size={16} /> Abrir checklist de origem
          </button>
        </div>
      )}
    </Loadable>
  );
}

export function RegistroModal({ registro, onClose, abrir }: { registro: RegistroRef | null; onClose: () => void; abrir: (r: RegistroRef) => void }) {
  if (!registro) return null;
  return (
    <Modal title={TITULO_REGISTRO[registro.tipo]} onClose={onClose} wide>
      {registro.tipo === 'CHECKLIST' && <ChecklistDetalhe id={registro.id} />}
      {registro.tipo === 'ABASTECIMENTO' && <AbastecimentoDetalhe id={registro.id} />}
      {registro.tipo === 'OCORRENCIA' && <OcorrenciaDetalhe id={registro.id} abrir={abrir} />}
    </Modal>
  );
}

// ------------------------------------------------------------------ linha do tempo
const EVENTO_ICONE: Record<string, { icon: typeof Fuel; tom: string; rotulo: string }> = {
  CHECKLIST: { icon: ClipboardCheck, tom: 'bg-sky-500/15 text-sky-700', rotulo: 'Checklist' },
  ABASTECIMENTO: { icon: Fuel, tom: 'bg-emerald-500/15 text-emerald-700', rotulo: 'Abastecimento' },
  OCORRENCIA: { icon: AlertTriangle, tom: 'bg-rose-500/10 text-rose-700', rotulo: 'Ocorrência' },
  ARQUIVO: { icon: Paperclip, tom: 'bg-violet-500/15 text-violet-700', rotulo: 'Fotos e anexos' },
};

export function LinhaDoTempo({ filtros, abrir, mostrarVeiculo = true }: { filtros: FiltrosTela; abrir: (r: RegistroRef) => void; mostrarVeiculo?: boolean }) {
  const state = useLoad(() => gv.historico(filtros), [JSON.stringify(filtros)]);
  return (
    <Loadable state={state}>
      {({ eventos, temMais }) => eventos.length === 0 ? <EmptyState message="Nenhum registro encontrado para os filtros escolhidos." /> : (
        <>
          <ol className="relative space-y-1 p-4">
            {eventos.map(e => {
              const cfg = EVENTO_ICONE[e.tipo] || EVENTO_ICONE.ARQUIVO;
              const Icone = cfg.icon;
              const destino: RegistroRef = e.tipo === 'ARQUIVO' && e.registro ? { tipo: e.registro.tipo, id: e.registro.id } : { tipo: e.tipo as RegistroRef['tipo'], id: e.id };
              return (
                <li key={`${e.tipo}-${e.id}`}>
                  <button type="button" onClick={() => abrir(destino)} className="flex w-full items-start gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-muted">
                    <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${cfg.tom}`} aria-hidden="true"><Icone size={16} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-sm font-medium text-foreground">{e.titulo}</span>
                        {e.status && <span className="rounded-full bg-muted px-2 text-[11px] text-muted-foreground">{e.status}</span>}
                      </span>
                      <span className="block text-sm text-muted-foreground">{e.descricao}</span>
                      <span className="block text-xs text-muted-foreground">
                        {formatDateTime(e.data)}
                        {mostrarVeiculo && e.veiculo ? ` · ${e.veiculo.placa}` : ''}
                        {e.motorista ? ` · ${e.motorista}` : ''}
                      </span>
                    </span>
                    <span className="sr-only">Abrir {cfg.rotulo}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          {temMais && <p className="px-4 pb-4 text-xs text-muted-foreground">Mostrando os registros mais recentes. Use os filtros de período para ver os anteriores.</p>}
        </>
      )}
    </Loadable>
  );
}

