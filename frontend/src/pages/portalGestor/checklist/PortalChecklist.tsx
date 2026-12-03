import { useState } from 'react';
import { Camera, History, ListChecks, MessageSquare, Pencil, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { useAuth } from '../../../hooks/useAuth';
import { apiErrorMessage, portalGestorApi } from '../../../services/portalGestor';
import { Card, EmptyState, Field, Loadable, Modal, PageHeader, Table, btnDanger, btnPrimary, btnSecondary, inputClass, useLoad } from '../ui';
import type { Aplicacao, Categoria, CategoriaForm, Configuracao, Gravidade, Item, ItemForm, TipoResposta } from './tipos';

/**
 * Portal do Cliente → Gestão de Checklist.
 * O gestor configura as categorias e os itens que o motorista responde no App Motorista
 * (check-in na saída e check-out no retorno). Cada alteração gera uma nova versão;
 * nada é apagado do histórico.
 */

const GRAVIDADE_ROTULO: Record<Gravidade, string> = { CRITICA: 'Crítica', ALTA: 'Alta', MEDIA: 'Média', BAIXA: 'Baixa' };
const APLICACAO_CURTA: Record<Aplicacao, string> = { CHECKIN: 'Check-in', CHECKOUT: 'Check-out', AMBOS: 'Check-in e check-out' };
const TIPO_CURTO: Record<TipoResposta, string> = {
  OK_NAO_OK: 'OK / Não OK', SIM_NAO: 'Sim / Não', CONFORME: 'Conforme / Não conforme',
  BOM_REGULAR_RUIM: 'Bom / Regular / Ruim', NUMERICO: 'Numérico', TEXTO: 'Texto livre',
};
const VALOR_ROTULO: Record<string, string> = { NAO_OK: 'Não OK', NAO: 'Não', NAO_CONFORME: 'Não conforme', RUIM: 'Ruim' };
const semFalha = (t: TipoResposta) => t === 'NUMERICO' || t === 'TEXTO';

type Edicao =
  | { tipo: 'categoria'; categoria?: Categoria }
  | { tipo: 'item'; item?: Item; categoriaId: string }
  | { tipo: 'excluirCategoria'; categoria: Categoria }
  | { tipo: 'excluirItem'; item: Item }
  | { tipo: 'versoes' };

export function PortalChecklist() {
  const { user } = useAuth();
  const somenteLeitura = !!user?.impersonatedBy;
  const state = useLoad(() => portalGestorApi.checklist.configuracao());
  const [edicao, setEdicao] = useState<Edicao | null>(null);
  const [aviso, setAviso] = useState<{ tom: 'ok' | 'erro'; texto: string } | null>(null);
  const [personalizando, setPersonalizando] = useState(false);

  /** Grava, atualiza a tela com a configuração devolvida e trata o conflito de versão. */
  const executar = async (fn: () => Promise<Configuracao>, sucesso: string) => {
    try {
      state.setData(await fn());
      setEdicao(null);
      setAviso({ tom: 'ok', texto: sucesso });
      return true;
    } catch (e) {
      const conflito = (e as { response?: { data?: { code?: string } } })?.response?.data?.code === 'VERSAO_DESATUALIZADA';
      setAviso({ tom: 'erro', texto: apiErrorMessage(e, 'Não foi possível salvar.') });
      if (conflito) { setEdicao(null); state.reload(); }
      return false;
    }
  };

  const personalizar = async () => {
    setPersonalizando(true);
    await executar(() => portalGestorApi.checklist.personalizar(), 'Checklist personalizado. Agora você pode ajustar categorias e itens.');
    setPersonalizando(false);
  };

  return (
    <div>
      <PageHeader
        title="Gestão de Checklist"
        description="Perguntas que o motorista responde no App Motorista ao sair (check-in) e ao voltar (check-out)."
        actions={state.data?.personalizado ? (
          <>
            <button type="button" className={btnSecondary} onClick={() => setEdicao({ tipo: 'versoes' })}>
              <History size={16} aria-hidden="true" /> Versões
            </button>
            {!somenteLeitura && (
              <button type="button" className={btnPrimary} onClick={() => setEdicao({ tipo: 'categoria' })}>
                <Plus size={16} aria-hidden="true" /> Nova categoria
              </button>
            )}
          </>
        ) : undefined}
      />

      {aviso && (
        <div role={aviso.tom === 'erro' ? 'alert' : 'status'}
          className={`mb-4 rounded-lg border px-4 py-3 text-sm ${aviso.tom === 'erro' ? 'border-rose-500/30 bg-rose-500/10 text-rose-800' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800'}`}>
          {aviso.texto}
        </div>
      )}

      <Loadable state={state}>
        {cfg => (
          <div className="space-y-4">
            {cfg.personalizado ? (
              <Resumo cfg={cfg} />
            ) : (
              <Card className="flex flex-col gap-3 border-sky-500/30 bg-sky-500/5 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <p className="font-medium text-foreground">Sua frota usa o checklist padrão da oficina</p>
                  <p className="text-sm text-muted-foreground">
                    Personalize para criar categorias, escolher o tipo de resposta de cada item (Sim/Não, Conforme, Bom/Regular/Ruim,
                    número ou texto) e definir o que vale no check-in e no check-out. O checklist abaixo é copiado como ponto de partida.
                  </p>
                </div>
                {!somenteLeitura && (
                  <button type="button" className={`${btnPrimary} shrink-0`} onClick={personalizar} disabled={personalizando}>
                    <ListChecks size={16} aria-hidden="true" /> {personalizando ? 'Personalizando…' : 'Personalizar checklist'}
                  </button>
                )}
              </Card>
            )}

            {cfg.categorias.length === 0 && <Card><EmptyState message="Nenhuma categoria. Crie a primeira em “Nova categoria”." /></Card>}

            {cfg.categorias.map(c => (
              <CategoriaCard key={c.id} categoria={c} editavel={cfg.personalizado && !somenteLeitura}
                onEditar={() => setEdicao({ tipo: 'categoria', categoria: c })}
                onExcluir={() => setEdicao({ tipo: 'excluirCategoria', categoria: c })}
                onNovoItem={() => setEdicao({ tipo: 'item', categoriaId: c.id })}
                onEditarItem={it => setEdicao({ tipo: 'item', item: it, categoriaId: c.id })}
                onExcluirItem={it => setEdicao({ tipo: 'excluirItem', item: it })} />
            ))}

            {edicao?.tipo === 'categoria' && (
              <CategoriaModal categoria={edicao.categoria} proximaOrdem={Math.max(0, ...cfg.categorias.map(c => c.ordem)) + 1}
                onClose={() => setEdicao(null)}
                onSalvar={f => executar(() => portalGestorApi.checklist.salvarCategoria({ ...f, versao: cfg.modelo!.versao }, edicao.categoria?.id),
                  edicao.categoria ? `Categoria “${f.nome}” atualizada.` : `Categoria “${f.nome}” criada.`)} />
            )}
            {edicao?.tipo === 'item' && (
              <ItemModal cfg={cfg} item={edicao.item} categoriaId={edicao.categoriaId}
                onClose={() => setEdicao(null)}
                onSalvar={f => executar(() => portalGestorApi.checklist.salvarItem({ ...f, versao: cfg.modelo!.versao }, edicao.item?.id),
                  edicao.item ? `Item “${f.descricao}” atualizado.` : `Item “${f.descricao}” criado.`)} />
            )}
            {edicao?.tipo === 'excluirCategoria' && (
              <ConfirmarExclusao titulo={`Excluir a categoria “${edicao.categoria.nome}”?`}
                texto={`A categoria e os ${edicao.categoria.itens.length} item(ns) dela deixam de aparecer nos próximos checklists. Os checklists já realizados continuam com as respostas, fotos e observações.`}
                onClose={() => setEdicao(null)}
                onConfirmar={() => executar(() => portalGestorApi.checklist.excluirCategoria(edicao.categoria.id, cfg.modelo!.versao), `Categoria “${edicao.categoria.nome}” excluída.`)} />
            )}
            {edicao?.tipo === 'excluirItem' && (
              <ConfirmarExclusao titulo={`Excluir o item “${edicao.item.descricao}”?`}
                texto="O item deixa de aparecer nos próximos checklists. Os checklists já realizados continuam com a pergunta, a resposta, as fotos e as observações."
                onClose={() => setEdicao(null)}
                onConfirmar={() => executar(() => portalGestorApi.checklist.excluirItem(edicao.item.id, cfg.modelo!.versao), `Item “${edicao.item.descricao}” excluído.`)} />
            )}
            {edicao?.tipo === 'versoes' && <VersoesModal onClose={() => setEdicao(null)} />}
          </div>
        )}
      </Loadable>
    </div>
  );
}

function Resumo({ cfg }: { cfg: Configuracao }) {
  const itens = cfg.categorias.flatMap(c => c.itens);
  const ativos = itens.filter(it => it.ativo && cfg.categorias.find(c => c.id === it.categoriaId)?.ativo);
  const conta = (a: Aplicacao) => ativos.filter(it => it.aplicacao === a || it.aplicacao === 'AMBOS').length;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Card className="p-4"><p className="text-xs text-muted-foreground">Versão em uso</p><p className="mt-1 text-2xl font-semibold tabular-nums">v{cfg.modelo?.versao}</p>
        <p className="mt-1 text-xs text-muted-foreground">{cfg.modelo ? `Atualizada em ${new Date(cfg.modelo.atualizadoEm).toLocaleString('pt-BR')}` : ''}</p></Card>
      <Card className="p-4"><p className="text-xs text-muted-foreground">Itens no check-in</p><p className="mt-1 text-2xl font-semibold tabular-nums">{conta('CHECKIN')}</p></Card>
      <Card className="p-4"><p className="text-xs text-muted-foreground">Itens no check-out</p><p className="mt-1 text-2xl font-semibold tabular-nums">{conta('CHECKOUT')}</p></Card>
      <Card className="p-4"><p className="text-xs text-muted-foreground">Impeditivos</p><p className="mt-1 text-2xl font-semibold tabular-nums text-rose-600">{ativos.filter(it => it.impeditivo).length}</p>
        <p className="mt-1 text-xs text-muted-foreground">Bloqueiam o caminhão quando há problema</p></Card>
    </div>
  );
}

function Selo({ children, tom = 'neutro' }: { children: React.ReactNode; tom?: 'neutro' | 'perigo' | 'apagado' }) {
  const cls = tom === 'perigo' ? 'bg-rose-500/10 text-rose-700' : tom === 'apagado' ? 'bg-slate-500/15 text-slate-600' : 'bg-muted text-muted-foreground';
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{children}</span>;
}

function CategoriaCard({ categoria: c, editavel, onEditar, onExcluir, onNovoItem, onEditarItem, onExcluirItem }: {
  categoria: Categoria; editavel: boolean;
  onEditar: () => void; onExcluir: () => void; onNovoItem: () => void; onEditarItem: (it: Item) => void; onExcluirItem: (it: Item) => void;
}) {
  return (
    <Card className={c.ativo ? '' : 'opacity-70'}>
      <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-foreground">{c.nome}</h2>
            <Selo>{c.itens.length} item(ns)</Selo>
            {!c.ativo && <Selo tom="apagado">Inativa</Selo>}
          </div>
          {c.descricao && <p className="mt-0.5 text-sm text-muted-foreground">{c.descricao}</p>}
        </div>
        {editavel && (
          <div className="flex shrink-0 gap-2">
            <button type="button" className={btnSecondary} onClick={onNovoItem}><Plus size={16} aria-hidden="true" /> Item</button>
            <button type="button" className={btnSecondary} onClick={onEditar} aria-label={`Editar categoria ${c.nome}`}><Pencil size={16} aria-hidden="true" /></button>
            <button type="button" className={btnDanger} onClick={onExcluir} aria-label={`Excluir categoria ${c.nome}`}><Trash2 size={16} aria-hidden="true" /></button>
          </div>
        )}
      </div>
      {c.itens.length === 0 ? (
        <EmptyState message="Nenhum item nesta categoria." />
      ) : (
        <Table head={['Item', 'Resposta', 'Quando', 'Regras', 'Gravidade', ...(editavel ? [''] : [])]}>
          {c.itens.map(it => (
            <tr key={it.id} className={it.ativo ? '' : 'text-muted-foreground'}>
              <td className="px-4 py-2.5">
                <p className="font-medium text-foreground">{it.descricao}</p>
                {it.detalhe && <p className="text-xs text-muted-foreground">{it.detalhe}</p>}
                {!it.ativo && <Selo tom="apagado">Inativo</Selo>}
              </td>
              <td className="whitespace-nowrap px-4 py-2.5">{TIPO_CURTO[it.tipoResposta]}</td>
              <td className="whitespace-nowrap px-4 py-2.5">{APLICACAO_CURTA[it.aplicacao]}</td>
              <td className="px-4 py-2.5">
                <div className="flex flex-wrap gap-1">
                  <Selo>{it.obrigatorio ? 'Obrigatório' : 'Opcional'}</Selo>
                  {it.permiteObservacao && <span title="Permite observação"><Selo><MessageSquare size={12} className="mr-1" aria-hidden="true" />Obs.</Selo></span>}
                  {it.permiteFoto && <span title="Permite fotografia"><Selo><Camera size={12} className="mr-1" aria-hidden="true" />Foto</Selo></span>}
                  {it.permiteNa && <Selo>N/A</Selo>}
                </div>
              </td>
              <td className="whitespace-nowrap px-4 py-2.5">
                {semFalha(it.tipoResposta) ? <span className="text-muted-foreground">—</span> : (
                  <span className="flex items-center gap-1.5">
                    {GRAVIDADE_ROTULO[it.gravidade]}
                    {it.impeditivo && <Selo tom="perigo"><ShieldAlert size={12} className="mr-1" aria-hidden="true" />Impeditivo</Selo>}
                  </span>
                )}
              </td>
              {editavel && (
                <td className="whitespace-nowrap px-4 py-2.5 text-right">
                  <button type="button" className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => onEditarItem(it)} aria-label={`Editar ${it.descricao}`}><Pencil size={16} /></button>
                  <button type="button" className="rounded-md p-2 text-rose-600 hover:bg-rose-500/10" onClick={() => onExcluirItem(it)} aria-label={`Excluir ${it.descricao}`}><Trash2 size={16} /></button>
                </td>
              )}
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

function Rodape({ salvando, onClose, rotulo = 'Salvar', perigo }: { salvando: boolean; onClose: () => void; rotulo?: string; perigo?: boolean }) {
  return (
    <>
      <button type="button" className={btnSecondary} onClick={onClose}>Cancelar</button>
      <button type="submit" form="form-checklist" className={perigo ? btnDanger : btnPrimary} disabled={salvando}>{salvando ? 'Salvando…' : rotulo}</button>
    </>
  );
}

function CategoriaModal({ categoria, proximaOrdem, onClose, onSalvar }: {
  categoria?: Categoria; proximaOrdem: number; onClose: () => void; onSalvar: (f: CategoriaForm) => Promise<boolean>;
}) {
  const [f, setF] = useState<CategoriaForm>({
    nome: categoria?.nome || '', descricao: categoria?.descricao || '', ordem: categoria?.ordem ?? proximaOrdem, ativo: categoria?.ativo ?? true,
  });
  const [salvando, setSalvando] = useState(false);
  return (
    <Modal title={categoria ? 'Editar categoria' : 'Nova categoria'} onClose={onClose} footer={<Rodape salvando={salvando} onClose={onClose} />}>
      <form id="form-checklist" className="space-y-4" onSubmit={async e => { e.preventDefault(); setSalvando(true); await onSalvar(f); setSalvando(false); }}>
        <Field label="Nome da categoria">
          <input className={inputClass} required minLength={2} maxLength={80} value={f.nome} onChange={e => setF({ ...f, nome: e.target.value })} placeholder="Ex.: Elétrica" autoFocus />
        </Field>
        <Field label="Descrição (opcional)">
          <input className={inputClass} maxLength={300} value={f.descricao} onChange={e => setF({ ...f, descricao: e.target.value })} placeholder="Ex.: Faróis, setas e luzes" />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Ordem de exibição" hint="Menor aparece primeiro no app">
            <input type="number" min={0} max={9999} className={inputClass} value={f.ordem} onChange={e => setF({ ...f, ordem: Number(e.target.value) })} />
          </Field>
          <Field label="Situação">
            <select className={inputClass} value={f.ativo ? '1' : '0'} onChange={e => setF({ ...f, ativo: e.target.value === '1' })}>
              <option value="1">Ativa</option>
              <option value="0">Inativa (não aparece no app)</option>
            </select>
          </Field>
        </div>
        {categoria && <p className="text-xs text-muted-foreground">Salvar cria uma nova versão do checklist. Os checklists já feitos não mudam.</p>}
      </form>
    </Modal>
  );
}

function Opcao({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={`flex items-start gap-3 rounded-lg border border-border p-3 ${disabled ? 'opacity-60' : 'cursor-pointer hover:bg-muted/50'}`}>
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      <span>
        <span className="block text-sm font-medium text-foreground">{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

function ItemModal({ cfg, item, categoriaId, onClose, onSalvar }: {
  cfg: Configuracao; item?: Item; categoriaId: string; onClose: () => void; onSalvar: (f: ItemForm) => Promise<boolean>;
}) {
  const cat = cfg.categorias.find(c => c.id === categoriaId);
  const [f, setF] = useState<ItemForm>({
    categoriaId, descricao: item?.descricao || '', detalhe: item?.detalhe || '', tipoResposta: item?.tipoResposta || 'SIM_NAO',
    obrigatorio: item?.obrigatorio ?? true, permiteObservacao: item?.permiteObservacao ?? true, permiteFoto: item?.permiteFoto ?? true,
    permiteNa: item?.permiteNa ?? false, aplicacao: item?.aplicacao || 'AMBOS', gravidade: item?.gravidade || 'MEDIA',
    impeditivo: item?.impeditivo ?? false, ordem: item?.ordem ?? Math.max(0, ...(cat?.itens || []).map(i => i.ordem)) + 1, ativo: item?.ativo ?? true,
  });
  const [salvando, setSalvando] = useState(false);
  const tipo = cfg.opcoes.tiposResposta.find(t => t.codigo === f.tipoResposta);
  const informativo = semFalha(f.tipoResposta);
  return (
    <Modal title={item ? 'Editar item' : `Novo item em ${cat?.nome || 'categoria'}`} onClose={onClose} wide footer={<Rodape salvando={salvando} onClose={onClose} />}>
      <form id="form-checklist" className="grid gap-5 md:grid-cols-2" onSubmit={async e => {
        e.preventDefault(); setSalvando(true);
        await onSalvar({ ...f, impeditivo: informativo ? false : f.impeditivo });
        setSalvando(false);
      }}>
        <div className="space-y-4">
          <Field label="Nome do item" hint="Escreva como uma verificação positiva: “Faróis funcionando”.">
            <input className={inputClass} required minLength={2} maxLength={120} value={f.descricao} onChange={e => setF({ ...f, descricao: e.target.value })} autoFocus />
          </Field>
          <Field label="Descrição (opcional)" hint="Aparece abaixo da pergunta no app.">
            <input className={inputClass} maxLength={300} value={f.detalhe} onChange={e => setF({ ...f, detalhe: e.target.value })} placeholder="Ex.: Ligar farol baixo e alto" />
          </Field>
          <Field label="Categoria">
            <select className={inputClass} value={f.categoriaId} onChange={e => setF({ ...f, categoriaId: e.target.value })}>
              {cfg.categorias.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </Field>
          <Field label="Tipo de resposta"
            hint={tipo?.falha ? `A resposta “${VALOR_ROTULO[tipo.falha] || tipo.falha}” indica problema e gera ocorrência.` : 'Informativo: não gera ocorrência.'}>
            <select className={inputClass} value={f.tipoResposta} onChange={e => setF({ ...f, tipoResposta: e.target.value as TipoResposta })}>
              {cfg.opcoes.tiposResposta.map(t => <option key={t.codigo} value={t.codigo}>{t.rotulo}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Aplicação">
              <select className={inputClass} value={f.aplicacao} onChange={e => setF({ ...f, aplicacao: e.target.value as Aplicacao })}>
                {cfg.opcoes.aplicacoes.map(a => <option key={a.codigo} value={a.codigo}>{a.rotulo}</option>)}
              </select>
            </Field>
            <Field label="Ordem de exibição">
              <input type="number" min={0} max={9999} className={inputClass} value={f.ordem} onChange={e => setF({ ...f, ordem: Number(e.target.value) })} />
            </Field>
          </div>
        </div>
        <div className="space-y-3">
          <Opcao label="Obrigatório" hint="O motorista não envia o checklist sem responder." checked={f.obrigatorio} onChange={v => setF({ ...f, obrigatorio: v })} />
          <Opcao label="Permitir observação" hint="Em problema, o motorista descreve o que encontrou." checked={f.permiteObservacao} onChange={v => setF({ ...f, permiteObservacao: v })} />
          <Opcao label="Permitir fotografia" checked={f.permiteFoto} onChange={v => setF({ ...f, permiteFoto: v })} />
          <Opcao label="Permitir “Não se aplica”" hint="Ex.: itens que só existem em alguns veículos." checked={f.permiteNa} onChange={v => setF({ ...f, permiteNa: v })} />
          <div className="grid grid-cols-2 gap-4 pt-1">
            <Field label="Gravidade do problema">
              <select className={inputClass} value={f.gravidade} disabled={informativo} onChange={e => setF({ ...f, gravidade: e.target.value as Gravidade })}>
                {cfg.opcoes.gravidades.map(g => <option key={g} value={g}>{GRAVIDADE_ROTULO[g]}</option>)}
              </select>
            </Field>
            <Field label="Situação">
              <select className={inputClass} value={f.ativo ? '1' : '0'} onChange={e => setF({ ...f, ativo: e.target.value === '1' })}>
                <option value="1">Ativo</option>
                <option value="0">Inativo</option>
              </select>
            </Field>
          </div>
          <Opcao label="Impeditivo" checked={!informativo && f.impeditivo} disabled={informativo}
            hint={informativo ? 'Respostas numéricas e de texto não geram problema.' : 'Com problema, o checklist é reprovado e o caminhão fica bloqueado até a oficina resolver.'}
            onChange={v => setF({ ...f, impeditivo: v })} />
          {item && <p className="text-xs text-muted-foreground">Salvar cria uma nova versão. Os checklists já feitos continuam com a pergunta e a configuração da época.</p>}
        </div>
      </form>
    </Modal>
  );
}

function ConfirmarExclusao({ titulo, texto, onClose, onConfirmar }: { titulo: string; texto: string; onClose: () => void; onConfirmar: () => Promise<boolean> }) {
  const [salvando, setSalvando] = useState(false);
  return (
    <Modal title={titulo} onClose={onClose} footer={<Rodape salvando={salvando} onClose={onClose} rotulo="Excluir" perigo />}>
      <form id="form-checklist" onSubmit={async e => { e.preventDefault(); setSalvando(true); await onConfirmar(); setSalvando(false); }}>
        <p className="text-sm text-foreground">{texto}</p>
      </form>
    </Modal>
  );
}

function VersoesModal({ onClose }: { onClose: () => void }) {
  const state = useLoad(() => portalGestorApi.checklist.versoes());
  return (
    <Modal title="Versões do checklist" onClose={onClose} wide>
      <Loadable state={state}>
        {d => d.versoes.length === 0 ? <EmptyState message="Nenhuma versão registrada." /> : (
          <Table head={['Versão', 'Publicada em', 'Por', 'Categorias', 'Itens ativos', 'Checklists realizados']}>
            {d.versoes.map(v => (
              <tr key={v.versao}>
                <td className="px-4 py-2.5 font-medium">v{v.versao}{v.atual && <span className="ml-2"><Selo>Em uso</Selo></span>}</td>
                <td className="whitespace-nowrap px-4 py-2.5">{new Date(v.criadaEm).toLocaleString('pt-BR')}</td>
                <td className="px-4 py-2.5">{v.criadaPor || '—'}</td>
                <td className="px-4 py-2.5 tabular-nums">{v.totalCategorias}</td>
                <td className="px-4 py-2.5 tabular-nums">{v.totalItens}</td>
                <td className="px-4 py-2.5 tabular-nums">{v.checklistsRealizados}</td>
              </tr>
            ))}
          </Table>
        )}
      </Loadable>
      <p className="mt-3 text-xs text-muted-foreground">Cada checklist realizado guarda a versão usada e mostra sempre as perguntas daquela versão.</p>
    </Modal>
  );
}
