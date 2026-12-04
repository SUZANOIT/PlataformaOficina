import { useState } from 'react';
import { toast } from 'sonner';
import { apiErrorMessage, portalGestorApi } from '../../../services/portalGestor';
import { Trash2 } from 'lucide-react';
import { Field, Modal, btnDanger, btnPrimary, btnSecondary, inputClass } from '../ui';
import type { VeiculoCadastro } from './tipos';

/** Mesmas opções do cadastro da Gestão de Frota. */
const COMBUSTIVEIS = ['Flex', 'Gasolina', 'Etanol', 'Diesel', 'Elétrico', 'Híbrido'];

type Form = Record<keyof VeiculoCadastro, string>;
const CAMPOS: (keyof VeiculoCadastro)[] = ['placa', 'prefixo', 'marca', 'modelo', 'versao', 'anoFabricacao', 'anoModelo', 'kmAtual', 'frota', 'subfrota', 'chassi', 'renavam', 'vin', 'cor', 'combustivel', 'tipoVeiculo', 'observacoes'];
const NUMEROS = new Set<keyof VeiculoCadastro>(['anoFabricacao', 'anoModelo', 'kmAtual']);

const paraForm = (v?: Partial<Record<keyof VeiculoCadastro, unknown>> | null): Form =>
  Object.fromEntries(CAMPOS.map(k => [k, v?.[k] === null || v?.[k] === undefined ? '' : String(v[k])])) as Form;

/** Converte o formulário para a API: números como número, campos opcionais vazios como null. */
function paraApi(f: Form, original?: Form): Partial<VeiculoCadastro> {
  const out: Record<string, unknown> = {};
  for (const k of CAMPOS) {
    if (original && f[k] === original[k]) continue; // edição: só o que mudou
    const v = f[k].trim();
    out[k] = NUMEROS.has(k) ? (v === '' ? (k === 'kmAtual' ? 0 : null) : Number(v)) : v === '' ? null : v;
  }
  return out as Partial<VeiculoCadastro>;
}

/**
 * Cadastro e edição do veículo na Gestão de Veículos. Mesmas regras da Gestão de Frota
 * (placa única, prefixo obrigatório); o Status do Veículo é alterado à parte (fonte única).
 * Na edição, com onDeleted, oferece "Excluir veículo" com confirmação; a API recusa veículos com histórico.
 */
export function VeiculoFormModal({ veiculo, contratos, onClose, onSaved, onDeleted }: {
  veiculo?: ({ id: string } & Partial<Record<keyof VeiculoCadastro, unknown>>) | null;
  contratos: string[];
  onClose: () => void;
  onSaved: (id: string) => void;
  onDeleted?: () => void;
}) {
  const editando = !!veiculo?.id;
  const [original] = useState(() => paraForm(veiculo));
  const [form, setForm] = useState<Form>(() => ({ ...paraForm(veiculo), combustivel: (veiculo?.combustivel as string) || (editando ? '' : 'Diesel') }));
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [confirmandoExclusao, setConfirmandoExclusao] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const set = (k: keyof VeiculoCadastro) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm(f => ({ ...f, [k]: e.target.value }));

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro('');
    const faltando = (['placa', 'prefixo', 'marca', 'modelo', 'anoFabricacao', 'anoModelo'] as const).filter(k => !form[k].trim());
    if (faltando.length) { setErro('Preencha placa, prefixo, marca, modelo e os anos.'); return; }
    const dados = paraApi(form, editando ? original : undefined);
    if (editando && !Object.keys(dados).length) { onClose(); return; }
    setSalvando(true);
    try {
      const r = editando
        ? await portalGestorApi.atualizarVeiculo(veiculo!.id, dados)
        : await portalGestorApi.criarVeiculo(dados as VeiculoCadastro);
      toast.success(editando ? 'Cadastro do veículo atualizado.' : `Veículo ${r.placa} cadastrado.`);
      onSaved(r.id);
    } catch (err) {
      setErro(apiErrorMessage(err, 'Não foi possível salvar o veículo.'));
    } finally {
      setSalvando(false);
    }
  };

  const excluir = async () => {
    setErro('');
    setExcluindo(true);
    try {
      await portalGestorApi.excluirVeiculo(veiculo!.id);
      toast.success(`Veículo ${original.placa} excluído.`);
      onDeleted?.();
    } catch (err) {
      setConfirmandoExclusao(false);
      setErro(apiErrorMessage(err, 'Não foi possível excluir o veículo.'));
    } finally {
      setExcluindo(false);
    }
  };

  const rodape = confirmandoExclusao ? (
    <>
      <p className="mr-auto self-center text-sm text-rose-700">Excluir o veículo <span className="font-mono">{original.placa}</span>? Esta ação não pode ser desfeita.</p>
      <button type="button" className={btnSecondary} onClick={() => setConfirmandoExclusao(false)} disabled={excluindo}>Cancelar</button>
      <button type="button" className={btnDanger} onClick={excluir} disabled={excluindo}>{excluindo ? 'Excluindo...' : 'Sim, excluir veículo'}</button>
    </>
  ) : (
    <>
      {editando && onDeleted && (
        <button type="button" className={`${btnDanger} mr-auto`} onClick={() => { setErro(''); setConfirmandoExclusao(true); }} disabled={salvando}>
          <Trash2 size={15} aria-hidden="true" /> Excluir veículo
        </button>
      )}
      <button type="button" className={btnSecondary} onClick={onClose}>Cancelar</button>
      <button type="submit" form="form-veiculo" className={btnPrimary} disabled={salvando}>{salvando ? 'Salvando...' : editando ? 'Salvar alterações' : 'Cadastrar veículo'}</button>
    </>
  );

  const input = (k: keyof VeiculoCadastro, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input id={`veiculo-${k}`} className={inputClass} value={form[k]} onChange={set(k)} {...props} />
  );

  return (
    <Modal wide title={editando ? `Editar cadastro · ${original.placa}` : 'Cadastrar veículo'} onClose={onClose}
      footer={rodape}>
      <form id="form-veiculo" onSubmit={salvar} className="space-y-5" noValidate>
        {erro && <p className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-sm text-rose-700" role="alert">{erro}</p>}
        <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Identificação</legend>
          <Field label="Placa *">{input('placa', { required: true, maxLength: 8, autoCapitalize: 'characters', placeholder: 'ABC1D23', className: `${inputClass} font-mono uppercase` })}</Field>
          <Field label="Prefixo *">{input('prefixo', { required: true })}</Field>
          <Field label="Contrato / subfrota" hint="Agrupa os veículos por contrato.">
            {input('subfrota', { list: 'contratos-veiculo' })}
            <datalist id="contratos-veiculo">{contratos.map(c => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="Frota">{input('frota')}</Field>
          <Field label="Chassi">{input('chassi', { className: `${inputClass} font-mono uppercase` })}</Field>
          <Field label="Renavam">{input('renavam', { inputMode: 'numeric' })}</Field>
          <Field label="VIN">{input('vin', { className: `${inputClass} font-mono uppercase` })}</Field>
        </fieldset>
        <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Veículo</legend>
          <Field label="Marca *">{input('marca', { required: true })}</Field>
          <Field label="Modelo *">{input('modelo', { required: true })}</Field>
          <Field label="Versão">{input('versao')}</Field>
          <Field label="Tipo de veículo">{input('tipoVeiculo', { placeholder: 'Caminhão, Van...' })}</Field>
          <Field label="Ano de fabricação *">{input('anoFabricacao', { required: true, type: 'number', inputMode: 'numeric', min: 1950, max: 2100 })}</Field>
          <Field label="Ano do modelo *">{input('anoModelo', { required: true, type: 'number', inputMode: 'numeric', min: 1950, max: 2100 })}</Field>
          <Field label="Quilometragem atual">{input('kmAtual', { type: 'number', inputMode: 'numeric', min: 0 })}</Field>
          <Field label="Combustível">
            <select id="veiculo-combustivel" className={inputClass} value={form.combustivel} onChange={set('combustivel')}>
              <option value="">Não informado</option>
              {[...new Set([...COMBUSTIVEIS, form.combustivel].filter(Boolean))].map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="Cor">{input('cor')}</Field>
        </fieldset>
        <Field label="Observações">
          <textarea id="veiculo-observacoes" rows={3} className={`${inputClass} h-auto py-2`} value={form.observacoes} onChange={set('observacoes')} />
        </Field>
        <p className="text-xs text-muted-foreground">O status do veículo é alterado na aba Dados cadastrais e fica registrado no histórico.</p>
      </form>
    </Modal>
  );
}
