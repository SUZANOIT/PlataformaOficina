import { z } from 'zod';
import { createVehicleSchema } from '../controllers/fleet.controller';

/**
 * Cadastro do veículo pelo Portal do Cliente: as mesmas regras da Gestão de Frota, sem cliente
 * (sempre o do escopo) e sem status (só pelo PUT /veiculos/:id/status, a fonte única).
 */
export const portalVehicleSchema = createVehicleSchema.omit({ clienteId: true, status: true });
// Edição parcial: sem o default de kmAtual (zod 4 aplica o default mesmo em .partial() e zeraria a KM)
export const portalVehicleUpdateSchema = portalVehicleSchema.partial().extend({ kmAtual: z.number().int().min(0).optional() });

const CAMPOS_CADASTRO: Record<string, string> = {
  placa: 'Placa', prefixo: 'Prefixo', frota: 'Frota', subfrota: 'Contrato/subfrota', chassi: 'Chassi', renavam: 'Renavam', vin: 'VIN',
  marca: 'Marca', modelo: 'Modelo', versao: 'Versão', anoFabricacao: 'Ano de fabricação', anoModelo: 'Ano do modelo',
  cor: 'Cor', combustivel: 'Combustível', tipoVeiculo: 'Tipo', observacoes: 'Observações',
};

/** "Prefixo: A1 → B2" para cada campo cadastral alterado (KM tem evento próprio). */
export function describeVehicleChanges(atual: Record<string, any>, novo: Record<string, any>): string[] {
  const txt = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v).replace(/"/g, ''));
  return Object.entries(CAMPOS_CADASTRO)
    .filter(([k]) => novo[k] !== undefined && (novo[k] ?? '') !== (atual[k] ?? ''))
    .map(([k, rotulo]) => `${rotulo}: ${txt(atual[k])} → ${txt(novo[k])}`);
}
