/**
 * Cadastro de veículo pelo Portal do Cliente (Gestão de Veículos), sem banco.
 *
 *   npx ts-node --transpile-only src/portalGestor/portalGestor.vehicle.test.ts
 */
import assert from 'node:assert';
import { describeVehicleChanges, portalVehicleSchema, portalVehicleUpdateSchema } from './portalGestor.vehicle';
import { vehicleStatusHistoryFromEvents } from '../services/vehicleStatus.service';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log(`✔ ${name}`); };

const base = { placa: 'abc-1d23', prefixo: 'P-10', marca: 'Volvo', modelo: 'FH 540', anoFabricacao: 2022, anoModelo: 2023 };

t('cadastro: placa normalizada como na Frota e KM inicial 0', () => {
  const d = portalVehicleSchema.parse(base);
  assert.equal(d.placa, 'ABC1D23');
  assert.equal(d.kmAtual, 0);
});

t('cadastro: cliente e status do corpo são ignorados (vêm do escopo / serviço oficial)', () => {
  const d = portalVehicleSchema.parse({ ...base, clienteId: 'outro-cliente', status: 'Baixado' }) as Record<string, unknown>;
  assert.equal('clienteId' in d, false);
  assert.equal('status' in d, false);
});

t('cadastro: prefixo obrigatório (mesma regra da Frota)', () => {
  assert.throws(() => portalVehicleSchema.parse({ ...base, prefixo: '  ' }));
});

t('edição parcial não zera a KM', () => {
  const d = portalVehicleUpdateSchema.parse({ prefixo: 'P-11' });
  assert.equal(d.kmAtual, undefined);
  assert.deepEqual(Object.keys(d), ['prefixo']);
});

t('edição: KM negativa recusada', () => {
  assert.throws(() => portalVehicleUpdateSchema.parse({ kmAtual: -5 }));
});

t('alterações cadastrais descritas só para campos alterados', () => {
  const r = describeVehicleChanges({ prefixo: 'P-10', subfrota: null, cor: 'Branco' }, { prefixo: 'P-11', subfrota: 'Contrato X', cor: 'Branco' });
  assert.deepEqual(r, ['Prefixo: P-10 → P-11', 'Contrato/subfrota: — → Contrato X']);
});

t('alteração cadastral não é lida como mudança de status do veículo', () => {
  const r = describeVehicleChanges({ observacoes: null }, { observacoes: 'de "Disponível" para "Baixado"' });
  const hist = vehicleStatusHistoryFromEvents([{ data: new Date(), descricao: `Alteração cadastral (Portal do Cliente — X): ${r.join('; ')}` }]);
  assert.equal(hist.length, 0);
});

console.log(`\n${n} testes ok`);
