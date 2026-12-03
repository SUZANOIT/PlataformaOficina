import { ShieldCheck, ShieldAlert, ShieldOff, Clock } from 'lucide-react';

/**
 * Garantia da OS calculada pelo backend (services/warranty.service.ts).
 * Os componentes abaixo só exibem esses dados: nenhum cálculo é feito no frontend,
 * para que a oficina e o Portal do Cliente mostrem sempre o mesmo prazo e as mesmas datas.
 */
export interface GarantiaInfo {
  status: 'ATIVA' | 'EXPIRADA' | 'AGUARDANDO_PAGAMENTO' | 'SEM_GARANTIA';
  prazoDias: number;
  inicio: string | null;
  termino: string | null;
  diasRestantes: number | null;
  proximaDoVencimento: boolean;
  /** Início pelo pagamento da OS ou pela geração do parcelamento. */
  origem?: 'PAGAMENTO' | 'PARCELAMENTO' | null;
  descricao: string;
}

const inicioPor = (g: GarantiaInfo) => (g.origem === 'PARCELAMENTO' ? ' (pagamento parcelado)' : g.origem === 'PAGAMENTO' ? ' (OS paga)' : '');

/** 'AAAA-MM-DD' -> 'DD/MM/AAAA' (apenas formatação). */
const formatDay = (day?: string | null) => (day ? day.split('-').reverse().join('/') : '—');

const tone = (g: GarantiaInfo) =>
  g.status === 'ATIVA'
    ? g.proximaDoVencimento
      ? { cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-200', Icon: ShieldAlert }
      : { cls: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200', Icon: ShieldCheck }
    : g.status === 'EXPIRADA'
      ? { cls: 'bg-rose-500/15 text-rose-800 dark:text-rose-200', Icon: ShieldOff }
      : g.status === 'AGUARDANDO_PAGAMENTO'
        ? { cls: 'bg-muted text-muted-foreground', Icon: Clock }
        : { cls: 'bg-muted text-muted-foreground', Icon: ShieldOff };

/** Selo compacto para listas (ao lado do valor total). */
export function WarrantyBadge({ garantia, className = '' }: { garantia?: GarantiaInfo | null; className?: string }) {
  if (!garantia) return null;
  const { cls, Icon } = tone(garantia);
  const curto = garantia.status === 'AGUARDANDO_PAGAMENTO' ? 'Garantia após pagamento' : garantia.descricao;
  const title = garantia.inicio
    ? `${garantia.descricao} · ${garantia.prazoDias} dias, de ${formatDay(garantia.inicio)} a ${formatDay(garantia.termino)}${garantia.origem === 'PARCELAMENTO' ? ' · iniciada na geração do pagamento parcelado (Financeiro > Pagamento)' : ''}`
    : garantia.descricao;
  return (
    <span title={title} className={`inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ${cls} ${className}`}>
      <Icon size={12} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{curto}</span>
    </span>
  );
}

/** Bloco completo para a tela de detalhes (prazo, início, término e dias restantes). */
export function WarrantyDetails({ garantia, className = '' }: { garantia?: GarantiaInfo | null; className?: string }) {
  if (!garantia) return null;
  const { cls, Icon } = tone(garantia);
  const itens: [string, string][] = [
    ['Prazo', `${garantia.prazoDias} dias`],
    ['Início', garantia.inicio ? `${formatDay(garantia.inicio)}${inicioPor(garantia)}` : '—'],
    ['Término', formatDay(garantia.termino)],
    ['Dias restantes', garantia.diasRestantes === null ? '—' : String(garantia.diasRestantes)],
  ];
  return (
    <section aria-label="Garantia" className={`rounded-lg border border-border p-3 text-left ${className}`}>
      <p className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${cls}`}>
        <Icon size={14} aria-hidden="true" /> {garantia.descricao}
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        {itens.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
