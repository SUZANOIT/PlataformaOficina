import { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowDownRight, ArrowUpRight, BarChart3, ChevronDown, Info, Minus, Table2, X } from 'lucide-react';
import { portalGestorApi } from '../../../services/portalGestor';
import { Card, EmptyState, Loadable, PageHeader, formatCurrency, formatDate, inputClass, useLoad } from '../ui';
import { RegistroModal } from './registros';
import type { DashboardCombustivel as Dados, GranularidadeDashboard, IntervaloCombustivel, PontoSerieCombustivel, VeiculoCombustivel } from './tipos';
import { useRegistroAberto } from './util';

/**
 * Dashboard de Combustível (Portal do Cliente).
 *
 * Duas grandezas lado a lado, nunca misturadas:
 *  - ABASTECIDO: quantidade, litros, valor e R$/L dos abastecimentos do período;
 *  - CONSUMIDO: km, litros, km/l e custo/km dos intervalos de tanque cheio a tanque cheio.
 * Cada gráfico mostra uma grandeza (sem eixo duplo) e tem a sua versão em tabela.
 */

// Paleta categórica validada (mesma do gráfico de Gastos por Veículo)
const AZUL = '#2a78d6';
const LARANJA = '#eb6834';
const EIXO = { fontSize: 12, fill: 'hsl(var(--muted-foreground))' };

const num = (v: number | null | undefined, casas = 0) =>
  v == null ? '—' : v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const litros = (v: number | null | undefined) => (v == null ? '—' : `${num(v, v % 1 ? 1 : 0)} L`);
const km = (v: number | null | undefined) => (v == null ? '—' : `${num(v)} km`);
const kml = (v: number | null | undefined) => (v == null ? '—' : `${num(v, 2)} km/l`);
const custoKm = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 3, maximumFractionDigits: 3 }));
const precoL = custoKm;
const compacto = (v: number) => new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(v);
const compactoBRL = (v: number) => new Intl.NumberFormat('pt-BR', { notation: 'compact', style: 'currency', currency: 'BRL', maximumFractionDigits: 1 }).format(v);

/** AAAA-MM-DD no fuso do navegador. */
const isoDia = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const diasAtras = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return isoDia(d); };

const GRANULARIDADES: { valor: GranularidadeDashboard; rotulo: string }[] = [
  { valor: 'dia', rotulo: 'Por dia' }, { valor: 'semana', rotulo: 'Por semana' }, { valor: 'mes', rotulo: 'Por mês' },
];
const ATALHOS = [{ dias: 30, rotulo: '30 dias' }, { dias: 90, rotulo: '90 dias' }, { dias: 180, rotulo: '6 meses' }, { dias: 365, rotulo: '12 meses' }];

const AGUARDANDO = 'Aguardando abastecimentos de referência.';

// ---------------------------------------------------------------- Filtros

interface Filtros { de: string; ate: string; granularidade: GranularidadeDashboard; veiculos: string[]; placa: string; motoristaId: string; combustivel: string }

function SeletorVeiculos({ valor, onChange }: { valor: string[]; onChange: (v: string[]) => void }) {
  const [opcoes, setOpcoes] = useState<{ id: string; placa: string; marca: string; modelo: string }[]>([]);
  const [aberto, setAberto] = useState(false);
  useEffect(() => { portalGestorApi.gestaoVeiculos.veiculos().then(setOpcoes).catch(() => setOpcoes([])); }, []);
  const marcar = (id: string) => onChange(valor.includes(id) ? valor.filter(x => x !== id) : [...valor, id]);
  const texto = valor.length === 0 ? 'Todos os veículos'
    : valor.length === 1 ? (opcoes.find(o => o.id === valor[0])?.placa || '1 veículo') : `${valor.length} veículos`;
  return (
    <div className="relative">
      <button type="button" aria-haspopup="listbox" aria-expanded={aberto} onClick={() => setAberto(a => !a)}
        className={`${inputClass} flex items-center justify-between gap-2 text-left`}>
        <span className="truncate">{texto}</span><ChevronDown size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      {aberto && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setAberto(false)} aria-hidden="true" />
          <div role="listbox" aria-multiselectable="true" aria-label="Veículos"
            className="absolute z-20 mt-1 max-h-72 w-full min-w-[16rem] overflow-y-auto rounded-lg border border-border bg-card p-1 shadow-lg">
            <button type="button" onClick={() => onChange([])} className="w-full rounded-md px-2 py-1.5 text-left text-xs text-link hover:bg-muted">Limpar seleção (todos)</button>
            {opcoes.map(o => (
              <label key={o.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                <input type="checkbox" checked={valor.includes(o.id)} onChange={() => marcar(o.id)} />
                <span className="font-medium">{o.placa}</span>
                <span className="truncate text-xs text-muted-foreground">{o.marca} {o.modelo}</span>
              </label>
            ))}
            {opcoes.length === 0 && <p className="px-2 py-2 text-xs text-muted-foreground">Nenhum veículo.</p>}
          </div>
        </>
      )}
    </div>
  );
}

function BarraFiltros({ f, set }: { f: Filtros; set: (p: Partial<Filtros>) => void }) {
  const [motoristas, setMotoristas] = useState<{ id: string; nome: string }[]>([]);
  const [combustiveis, setCombustiveis] = useState<{ codigo: string; nome: string; ativo: boolean }[]>([]);
  const [placa, setPlaca] = useState(f.placa);
  useEffect(() => {
    portalGestorApi.gestaoVeiculos.motoristas().then(setMotoristas).catch(() => setMotoristas([]));
    portalGestorApi.gestaoVeiculos.combustiveis().then(setCombustiveis).catch(() => setCombustiveis([]));
  }, []);
  // Placa: aplica depois de uma pausa na digitação
  useEffect(() => {
    const t = setTimeout(() => { if (placa !== f.placa) set({ placa }); }, 450);
    return () => clearTimeout(t);
  }, [placa, f.placa, set]);
  const rotulo = 'mb-1 block text-xs font-medium text-muted-foreground';
  return (
    <Card className="mb-6 p-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="sm:col-span-2">
          <span className={rotulo}>Período</span>
          <div className="flex items-center gap-2">
            <input type="date" aria-label="Data inicial" className={inputClass} value={f.de} max={f.ate} onChange={e => e.target.value && set({ de: e.target.value })} />
            <span className="text-xs text-muted-foreground">a</span>
            <input type="date" aria-label="Data final" className={inputClass} value={f.ate} min={f.de} onChange={e => e.target.value && set({ ate: e.target.value })} />
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {ATALHOS.map(a => (
              <button key={a.dias} type="button" onClick={() => set({ de: diasAtras(a.dias - 1), ate: isoDia(new Date()) })}
                className="rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{a.rotulo}</button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className={rotulo}>Agrupar</span>
          <select className={inputClass} value={f.granularidade} onChange={e => set({ granularidade: e.target.value as GranularidadeDashboard })}>
            {GRANULARIDADES.map(g => <option key={g.valor} value={g.valor}>{g.rotulo}</option>)}
          </select>
        </label>
        <div>
          <span className={rotulo}>Veículos</span>
          <SeletorVeiculos valor={f.veiculos} onChange={veiculos => set({ veiculos })} />
        </div>
        <label className="block">
          <span className={rotulo}>Placa</span>
          <input className={inputClass} placeholder="Ex.: ABC1D23" value={placa} maxLength={10} onChange={e => setPlaca(e.target.value)} />
        </label>
        <label className="block">
          <span className={rotulo}>Motorista</span>
          <select className={inputClass} value={f.motoristaId} onChange={e => set({ motoristaId: e.target.value })}>
            <option value="">Todos os motoristas</option>
            {motoristas.map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}
          </select>
        </label>
        <label className="block">
          <span className={rotulo}>Combustível</span>
          <select className={inputClass} value={f.combustivel} onChange={e => set({ combustivel: e.target.value })}>
            <option value="">Todos os combustíveis</option>
            {combustiveis.map(c => <option key={c.codigo} value={c.codigo}>{c.nome}{c.ativo ? '' : ' (desativado)'}</option>)}
          </select>
        </label>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- Indicadores

/** Variação contra o período anterior; "melhor" diz se subir é bom (km/l) ou ruim (custo). */
function Variacao({ pct, melhor }: { pct: number | null; melhor?: 'subir' | 'descer' }) {
  if (pct == null) return <p className="mt-1 text-xs text-muted-foreground">Sem base no período anterior</p>;
  const Icone = pct > 0 ? ArrowUpRight : pct < 0 ? ArrowDownRight : Minus;
  const bom = melhor && pct !== 0 ? (pct > 0) === (melhor === 'subir') : null;
  const tom = bom == null ? 'text-muted-foreground' : bom ? 'text-emerald-700' : 'text-rose-700';
  return (
    <p className={`mt-1 flex items-center gap-1 text-xs ${tom}`}>
      <Icone size={13} aria-hidden="true" />
      <span className="tabular-nums">{pct > 0 ? '+' : ''}{num(pct, 1)}%</span>
      <span className="text-muted-foreground">vs. período anterior{bom == null ? '' : bom ? ' (melhor)' : ' (pior)'}</span>
    </p>
  );
}

function Indicador({ rotulo, valor, pct, melhor, dica }: { rotulo: string; valor: string; pct?: number | null; melhor?: 'subir' | 'descer'; dica?: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-muted-foreground">{rotulo}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{valor}</p>
      {dica ? <p className="mt-1 text-xs text-muted-foreground">{dica}</p> : pct !== undefined && <Variacao pct={pct} melhor={melhor} />}
    </Card>
  );
}

const pctDe = (a: number | null, b: number | null) => (a == null || b == null || b === 0 ? null : Math.round(((a - b) / b) * 1000) / 10);

function Indicadores({ d }: { d: Dados }) {
  const r = d.resumo;
  const semConsumo = r.kml == null;
  return (
    <div className="mb-6 space-y-4">
      <section aria-label="Abastecimentos do período">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Abastecido no período</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Indicador rotulo="Abastecimentos" valor={num(r.quantidade)} pct={d.variacao.quantidade} />
          <Indicador rotulo="Litros abastecidos" valor={litros(r.litros)} pct={d.variacao.litros} />
          <Indicador rotulo="Valor total" valor={formatCurrency(r.valorTotal)} pct={d.variacao.valorTotal} melhor="descer" />
          <Indicador rotulo="Valor médio por litro" valor={precoL(r.valorMedioLitro)} pct={pctDe(r.valorMedioLitro, d.anterior.valorMedioLitro)} melhor="descer" />
        </div>
      </section>
      <section aria-label="Consumo pelo método de tanque cheio">
        <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Consumo (tanque cheio a tanque cheio)
          <span title="Distância entre dois tanques cheios ÷ litros colocados desde o primeiro (parciais + o tanque cheio final). O primeiro tanque cheio só serve de referência.">
            <Info size={13} aria-label="Como o consumo é calculado" />
          </span>
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Indicador rotulo="Km percorridos" valor={semConsumo ? '—' : km(r.distancia)} pct={d.variacao.distancia} dica={semConsumo ? AGUARDANDO : undefined} />
          <Indicador rotulo="Consumo médio" valor={kml(r.kml)} pct={d.variacao.kml} melhor="subir" dica={semConsumo ? AGUARDANDO : undefined} />
          <Indicador rotulo="Custo por km" valor={custoKm(r.custoKm)} pct={d.variacao.custoKm} melhor="descer" dica={semConsumo ? AGUARDANDO : undefined} />
          <Indicador rotulo="Litros consumidos" valor={semConsumo ? '—' : litros(r.litrosConsumidos)}
            dica={semConsumo ? AGUARDANDO : `${r.intervalosValidos} intervalo${r.intervalosValidos === 1 ? '' : 's'} válido${r.intervalosValidos === 1 ? '' : 's'}${r.intervalosInconsistentes ? ` · ${r.intervalosInconsistentes} com inconsistência` : ''}`} />
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- Gráficos

function Alternar({ vista, set }: { vista: 'grafico' | 'tabela'; set: (v: 'grafico' | 'tabela') => void }) {
  return (
    <div role="tablist" aria-label="Forma de exibição" className="flex shrink-0 rounded-lg border border-border p-0.5">
      {([['grafico', 'Gráfico', BarChart3], ['tabela', 'Tabela', Table2]] as const).map(([k, rotulo, Icone]) => (
        <button key={k} type="button" role="tab" aria-selected={vista === k} onClick={() => set(k)}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium ${vista === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
          <Icone size={13} aria-hidden="true" /> {rotulo}
        </button>
      ))}
    </div>
  );
}

function CartaoGrafico({ titulo, descricao, acoes, grafico, tabela, vazio }: {
  titulo: string; descricao: string; acoes?: React.ReactNode; grafico: () => React.ReactNode; tabela: () => React.ReactNode; vazio?: string | null;
}) {
  const [vista, setVista] = useState<'grafico' | 'tabela'>('grafico');
  return (
    <Card className="flex flex-col">
      <div className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold">{titulo}</h2>
          <p className="text-xs text-muted-foreground">{descricao}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">{acoes}<Alternar vista={vista} set={setVista} /></div>
      </div>
      {vazio ? <EmptyState message={vazio} /> : vista === 'grafico' ? <div className="px-2 py-4 sm:px-4">{grafico()}</div> : <div className="max-h-96 overflow-auto">{tabela()}</div>}
    </Card>
  );
}

type LinhaDica = [string, (p: PontoSerieCombustivel) => string, string?];
function Dica({ active, payload, label, linhas }: { active?: boolean; payload?: { payload: PontoSerieCombustivel }[]; label?: string; linhas: LinhaDica[] }) {
  if (!active || !payload?.length) return null;
  const p: PontoSerieCombustivel = payload[0].payload;
  return (
    <div className="min-w-[12rem] rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-foreground">{label}</p>
      {linhas.map(([rotulo, valor, cor]) => (
        <div key={rotulo} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            {cor && <span className="h-2 w-2 rounded-sm" style={{ background: cor }} aria-hidden="true" />}{rotulo}
          </span>
          <span className="font-medium tabular-nums text-foreground">{valor(p)}</span>
        </div>
      ))}
    </div>
  );
}

function TabelaSerie({ serie, colunas }: { serie: PontoSerieCombustivel[]; colunas: [string, (p: PontoSerieCombustivel) => string][] }) {
  return (
    <table className="w-full text-left text-sm">
      <thead className="sticky top-0 border-b border-border bg-muted text-xs text-muted-foreground">
        <tr><th className="px-4 py-2 font-medium">Período</th>{colunas.map(([c]) => <th key={c} className="px-4 py-2 text-right font-medium">{c}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-border">
        {serie.map(p => (
          <tr key={p.inicio}><td className="whitespace-nowrap px-4 py-1.5">{p.rotulo}</td>
            {colunas.map(([c, f]) => <td key={c} className="whitespace-nowrap px-4 py-1.5 text-right tabular-nums">{f(p)}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

const eixoX = (n: number) => ({ dataKey: 'rotulo', axisLine: false, tickLine: false, tick: EIXO, interval: 'preserveStartEnd' as const, minTickGap: n > 20 ? 24 : 8 });
const grade = <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeOpacity={0.6} />;

function GraficoConsumo({ d }: { d: Dados }) {
  const temDado = d.serie.some(p => p.kml != null);
  return (
    <CartaoGrafico titulo="Consumo médio (km/l)"
      descricao={d.porVeiculo.length > 1
        ? 'Média ponderada dos veículos filtrados, no período em que cada intervalo de tanque cheio fecha. Perfis diferentes (carro e caminhão) se misturam: compare por veículo abaixo.'
        : 'Por intervalo de tanque cheio, no período em que o intervalo fecha'}
      vazio={temDado ? null : AGUARDANDO}
      grafico={() => (
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={d.serie} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              {grade}
              <XAxis {...eixoX(d.serie.length)} />
              <YAxis axisLine={false} tickLine={false} width={44} tick={EIXO} tickFormatter={v => num(v, 1)} domain={[0, 'auto']} />
              <Tooltip content={<Dica linhas={[['Consumo', (p: PontoSerieCombustivel) => kml(p.kml)], ['Km percorridos', (p: PontoSerieCombustivel) => km(p.distancia)], ['Litros consumidos', (p: PontoSerieCombustivel) => litros(p.litrosConsumidos)]]} />} cursor={{ stroke: 'hsl(var(--border))' }} />
              <Line type="monotone" dataKey="kml" name="Consumo médio" stroke={AZUL} strokeWidth={2} connectNulls dot={{ r: 4, fill: AZUL, stroke: 'hsl(var(--card))', strokeWidth: 2 }} activeDot={{ r: 6 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      tabela={() => <TabelaSerie serie={d.serie} colunas={[['km/l', p => kml(p.kml)], ['Km', p => (p.kml == null ? '—' : km(p.distancia))], ['Litros consumidos', p => (p.kml == null ? '—' : litros(p.litrosConsumidos))], ['Custo/km', p => custoKm(p.custoKm)]]} />}
    />
  );
}

function GraficoLitros({ d }: { d: Dados }) {
  const temDado = d.serie.some(p => p.litrosAbastecidos || p.litrosConsumidos);
  return (
    <CartaoGrafico titulo="Litros abastecidos × litros consumidos"
      descricao="Abastecidos: tudo o que entrou no tanque. Consumidos: só os litros dos intervalos válidos de tanque cheio."
      vazio={temDado ? null : 'Nenhum abastecimento no período.'}
      grafico={() => (
        <>
          <div className="mb-2 flex flex-wrap gap-4 px-2 text-xs">
            {[['Litros abastecidos', AZUL], ['Litros consumidos', LARANJA]].map(([r, c]) => (
              <span key={r} className="flex items-center gap-1.5 text-foreground"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: c }} aria-hidden="true" />{r}</span>
            ))}
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.serie} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} barGap={2} maxBarSize={22}>
                {grade}
                <XAxis {...eixoX(d.serie.length)} />
                <YAxis axisLine={false} tickLine={false} width={48} tick={EIXO} tickFormatter={compacto} />
                <Tooltip content={<Dica linhas={[['Abastecidos', (p: PontoSerieCombustivel) => litros(p.litrosAbastecidos), AZUL], ['Consumidos', (p: PontoSerieCombustivel) => litros(p.litrosConsumidos), LARANJA]]} />} cursor={{ fill: 'hsl(var(--muted))', opacity: 0.4 }} />
                <Bar dataKey="litrosAbastecidos" name="Litros abastecidos" fill={AZUL} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="litrosConsumidos" name="Litros consumidos" fill={LARANJA} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
      tabela={() => <TabelaSerie serie={d.serie} colunas={[['Abastecidos', p => litros(p.litrosAbastecidos)], ['Consumidos', p => litros(p.litrosConsumidos)]]} />}
    />
  );
}

function GraficoSimples({ d, titulo, descricao, campo, formato, eixo }: {
  d: Dados; titulo: string; descricao: string; campo: 'valor' | 'abastecimentos'; formato: (v: number) => string; eixo: (v: number) => string;
}) {
  const temDado = d.serie.some(p => p[campo]);
  return (
    <CartaoGrafico titulo={titulo} descricao={descricao} vazio={temDado ? null : 'Nenhum abastecimento no período.'}
      grafico={() => (
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={d.serie} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} maxBarSize={28}>
              {grade}
              <XAxis {...eixoX(d.serie.length)} />
              <YAxis axisLine={false} tickLine={false} width={56} tick={EIXO} tickFormatter={eixo} allowDecimals={campo === 'valor'} />
              <Tooltip content={<Dica linhas={[[titulo, (p: PontoSerieCombustivel) => formato(p[campo])]]} />} cursor={{ fill: 'hsl(var(--muted))', opacity: 0.4 }} />
              <Bar dataKey={campo} name={titulo} fill={AZUL} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      tabela={() => <TabelaSerie serie={d.serie} colunas={[[titulo, p => formato(p[campo])]]} />}
    />
  );
}

// ---------------------------------------------------------------- Comparativo entre veículos

type ChaveMetrica = 'kml' | 'valor' | 'litros' | 'custoKm' | 'abastecimentosPor30Dias';
const METRICAS: { chave: ChaveMetrica; rotulo: string; formato: (v: number | null) => string; eixo: (v: number) => string }[] = [
  { chave: 'kml', rotulo: 'Consumo (km/l)', formato: kml, eixo: v => num(v, 1) },
  { chave: 'valor', rotulo: 'Gastos (R$)', formato: formatCurrency, eixo: compactoBRL },
  { chave: 'litros', rotulo: 'Litros abastecidos', formato: litros, eixo: compacto },
  { chave: 'custoKm', rotulo: 'Custo por km', formato: custoKm, eixo: v => num(v, 2) },
  { chave: 'abastecimentosPor30Dias', rotulo: 'Frequência (abast. a cada 30 dias)', formato: v => num(v, 1), eixo: v => num(v, 1) },
];
const MAX_BARRAS = 15;

function Comparativo({ d, analisar }: { d: Dados; analisar: (id: string) => void }) {
  const [metrica, setMetrica] = useState(0);
  const m = METRICAS[metrica];
  const linhas = useMemo(() => d.porVeiculo
    .filter(v => v[m.chave] != null && Number(v[m.chave]) > 0)
    .sort((a, b) => Number(b[m.chave]) - Number(a[m.chave])), [d.porVeiculo, m.chave]);
  const barras = linhas.slice(0, MAX_BARRAS);
  const vazio = d.porVeiculo.length === 0 ? 'Nenhum veículo para os filtros escolhidos.' : null;
  return (
    <CartaoGrafico titulo="Comparativo entre veículos"
      descricao={linhas.length > MAX_BARRAS ? `Os ${MAX_BARRAS} maiores de ${linhas.length} veículos; a tabela mostra todos` : 'Cada barra é um veículo; a tabela mostra também a situação do consumo'}
      vazio={vazio}
      acoes={(
        <select aria-label="Métrica do comparativo" className="h-8 rounded-lg border border-input bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring" value={metrica} onChange={e => setMetrica(Number(e.target.value))}>
          {METRICAS.map((x, i) => <option key={x.chave} value={i}>{x.rotulo}</option>)}
        </select>
      )}
      grafico={() => barras.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">{m.chave === 'kml' || m.chave === 'custoKm' ? AGUARDANDO : 'Sem valores no período.'}</p>
      ) : (
        <div style={{ height: barras.length * 34 + 24 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={barras} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }} barCategoryGap={6}>
              <CartesianGrid horizontal={false} stroke="hsl(var(--border))" strokeOpacity={0.6} />
              <XAxis type="number" axisLine={false} tickLine={false} tick={EIXO} tickFormatter={m.eixo} />
              <YAxis type="category" dataKey="placa" axisLine={false} tickLine={false} width={84} tick={{ ...EIXO, fill: 'hsl(var(--foreground))' }} />
              <Tooltip cursor={{ fill: 'hsl(var(--muted))', opacity: 0.4 }} content={({ active, payload }: { active?: boolean; payload?: readonly { payload?: VeiculoCombustivel }[] }) => {
                if (!active || !payload?.length) return null;
                const v = payload[0].payload;
                if (!v) return null;
                return (
                  <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-lg">
                    <p className="font-semibold text-foreground">{v.placa}</p>
                    <p className="text-muted-foreground">{v.descricao}</p>
                    <p className="mt-1 flex justify-between gap-4"><span className="text-muted-foreground">{m.rotulo}</span><span className="font-medium tabular-nums">{m.formato(v[m.chave])}</span></p>
                  </div>
                );
              }} />
              <Bar dataKey={m.chave} name={m.rotulo} fill={AZUL} radius={[0, 4, 4, 0]} maxBarSize={20} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      tabela={() => (
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 border-b border-border bg-muted text-xs text-muted-foreground">
            <tr>
              {['Veículo', 'Abast.', 'Litros', 'Gastos', 'R$/L', 'Km', 'km/l', 'Custo/km', 'Frequência', 'Situação', ''].map((h, i) => (
                <th key={i} className={`whitespace-nowrap px-3 py-2 font-medium ${i > 0 && i < 9 ? 'text-right' : ''}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {d.porVeiculo.map(v => (
              <tr key={v.id}>
                <td className="whitespace-nowrap px-3 py-1.5"><span className="font-medium">{v.placa}</span><span className="block text-xs text-muted-foreground">{v.descricao}{v.numeroFrota ? ` · Frota ${v.numeroFrota}` : ''}</span></td>
                <td className="px-3 py-1.5 text-right tabular-nums">{v.abastecimentos}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{litros(v.litros)}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{formatCurrency(v.valor)}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{precoL(v.valorMedioLitro)}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{v.kml == null ? '—' : km(v.distancia)}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{kml(v.kml)}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{custoKm(v.custoKm)}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right text-xs tabular-nums">
                  {num(v.abastecimentosPor30Dias, 1)}/30 dias{v.diasEntreAbastecimentos != null && <span className="block text-muted-foreground">a cada {num(v.diasEntreAbastecimentos, 1)} dias</span>}
                </td>
                <td className="min-w-[9rem] max-w-[14rem] px-3 py-1.5 text-xs text-muted-foreground">{v.situacao.codigo === 'CALCULADO' ? 'Calculado' : v.situacao.descricao}</td>
                <td className="px-3 py-1.5"><button type="button" onClick={() => analisar(v.id)} className="whitespace-nowrap text-xs font-medium text-link hover:underline">Analisar</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    />
  );
}

// ---------------------------------------------------------------- Análise individual

function AnaliseIndividual({ d, limpar }: { d: Dados; limpar: () => void }) {
  const v = d.porVeiculo[0];
  const { atual, abrir, fechar } = useRegistroAberto();
  const [aberto, setAberto] = useState<string | null>(null);
  if (!v) return null;
  const ints: IntervaloCombustivel[] = d.intervalos || [];
  return (
    <Card>
      <div className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold">Análise do veículo {v.placa}</h2>
          <p className="text-xs text-muted-foreground">
            {v.descricao} · {v.situacao.codigo === 'CALCULADO' ? `${kml(v.kml)} em ${km(v.distancia)}` : v.situacao.descricao}
          </p>
        </div>
        <button type="button" onClick={limpar} className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"><X size={13} aria-hidden="true" /> Ver todos os veículos</button>
      </div>
      {ints.length === 0 ? <EmptyState message={`Nenhum intervalo de tanque cheio a tanque cheio fechado no período. ${AGUARDANDO}`} /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
              <tr>
                {['Tanque cheio de referência', 'Tanque cheio final', 'Distância', 'Litros', 'Valor', 'km/l', 'Custo/km', 'Situação', 'Abastecimentos'].map((h, i) => (
                  <th key={h} className={`whitespace-nowrap px-3 py-2 font-medium ${i >= 2 && i <= 6 ? 'text-right' : ''}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {ints.map(i => (
                <FragmentoIntervalo key={i.fechamento.id} i={i} aberto={aberto === i.fechamento.id} alternar={() => setAberto(a => (a === i.fechamento.id ? null : i.fechamento.id))} abrir={id => abrir({ tipo: 'ABASTECIMENTO', id })} />
              ))}
            </tbody>
          </table>
          <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
            Litros do intervalo = abastecimentos parciais + o tanque cheio final (os litros do tanque cheio de referência não entram).
            {d.familiasForaDoConsumo.includes('ARLA') && ' Arla 32 não entra no consumo.'} Intervalos com inconsistência ficam fora das médias.
          </p>
        </div>
      )}
      <RegistroModal registro={atual} onClose={fechar} abrir={abrir} />
    </Card>
  );
}

function FragmentoIntervalo({ i, aberto, alternar, abrir }: { i: IntervaloCombustivel; aberto: boolean; alternar: () => void; abrir: (id: string) => void }) {
  return (
    <>
      <tr className={i.valido ? '' : 'bg-amber-500/5'}>
        <td className="whitespace-nowrap px-3 py-2">{formatDate(i.referencia.data)}<span className="block text-xs text-muted-foreground">{km(i.referencia.km)}</span></td>
        <td className="whitespace-nowrap px-3 py-2">{formatDate(i.fechamento.data)}<span className="block text-xs text-muted-foreground">{km(i.fechamento.km)}</span></td>
        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{km(i.distancia)}</td>
        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{litros(i.litros)}</td>
        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatCurrency(i.valor)}</td>
        <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">{kml(i.kml)}</td>
        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{custoKm(i.custoKm)}</td>
        <td className="min-w-[12rem] px-3 py-2 text-xs">
          {i.valido ? <span className="text-muted-foreground">Válido</span> : <span className="font-medium text-amber-800">⚠ {i.motivo}</span>}
        </td>
        <td className="whitespace-nowrap px-3 py-2">
          <button type="button" aria-expanded={aberto} onClick={alternar} className="text-xs font-medium text-link hover:underline">
            {i.abastecimentos} abastecimento{i.abastecimentos === 1 ? '' : 's'} {aberto ? '▴' : '▾'}
          </button>
        </td>
      </tr>
      {aberto && (
        <tr className="bg-muted/30">
          <td colSpan={9} className="px-3 py-2 text-xs">
            <span className="mr-2 text-muted-foreground">Abastecimentos somados:</span>
            {i.abastecimentoIds.map((id, n) => (
              <button key={id} type="button" onClick={() => abrir(id)} className="mr-3 text-link hover:underline">
                {n === i.abastecimentoIds.length - 1 ? 'Tanque cheio final' : `Parcial ${n + 1}`}
              </button>
            ))}
            <button type="button" onClick={() => abrir(i.referencia.id)} className="text-muted-foreground hover:underline">(ver tanque cheio de referência)</button>
          </td>
        </tr>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Página

export function DashboardCombustivel() {
  const [f, setF] = useState<Filtros>(() => ({ de: diasAtras(89), ate: isoDia(new Date()), granularidade: 'semana', veiculos: [], placa: '', motoristaId: '', combustivel: '' }));
  const set = useMemo(() => (p: Partial<Filtros>) => setF(atual => ({ ...atual, ...p })), []);
  const invalido = !f.de || !f.ate || f.de > f.ate;
  const state = useLoad(
    () => (invalido ? Promise.resolve(null as unknown as Dados) : portalGestorApi.gestaoVeiculos.dashboardCombustivel({
      de: f.de, ate: f.ate, granularidade: f.granularidade, veiculos: f.veiculos.join(',') || undefined,
      placa: f.placa || undefined, motoristaId: f.motoristaId || undefined, combustivel: f.combustivel || undefined,
    })),
    [f.de, f.ate, f.granularidade, f.veiculos.join(','), f.placa, f.motoristaId, f.combustivel],
  );

  return (
    <div>
      <PageHeader title="Dashboard de Combustível" description="Abastecimentos, gastos e consumo médio da frota pelo método de tanque cheio a tanque cheio." />
      <BarraFiltros f={f} set={set} />
      {invalido ? (
        <EmptyState message="Escolha a data inicial e a final (a inicial não pode ser depois da final)." />
      ) : (
        <Loadable state={state}>
          {d => (
            <div className={state.loading ? 'opacity-60 transition-opacity' : ''}>
              {d.situacao.codigo === 'AGUARDANDO' && d.resumo.quantidade > 0 && (
                <div role="status" className="mb-4 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-900">
                  <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <p><strong>{AGUARDANDO}</strong> O consumo aparece quando um veículo tem dois abastecimentos com tanque cheio, com KM crescente, e o segundo cai neste período.</p>
                </div>
              )}
              <Indicadores d={d} />
              <div className="grid gap-4 xl:grid-cols-2">
                <GraficoConsumo d={d} />
                <GraficoLitros d={d} />
                <GraficoSimples d={d} titulo="Gastos com combustível" descricao="Valor total dos abastecimentos" campo="valor" formato={formatCurrency} eixo={compactoBRL} />
                <GraficoSimples d={d} titulo="Quantidade de abastecimentos" descricao="Abastecimentos registrados no App Motorista" campo="abastecimentos" formato={v => num(v)} eixo={v => num(v)} />
              </div>
              <div className="mt-4 space-y-4">
                {d.intervalos ? <AnaliseIndividual d={d} limpar={() => set({ veiculos: [] })} /> : <Comparativo d={d} analisar={id => set({ veiculos: [id] })} />}
              </div>
            </div>
          )}
        </Loadable>
      )}
    </div>
  );
}
