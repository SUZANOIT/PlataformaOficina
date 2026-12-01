import assert from 'node:assert';
import { VEHICLE_STATUSES, isVehicleStatus, toVehicleStatusHistory } from './vehicleStatus.service';

/** Status do Veículo: lista fixa e leitura do histórico (QuoteHistory). */
let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log(`ok - ${name}`); };

check('oito status, na ordem definida', () => {
  assert.deepStrictEqual([...VEHICLE_STATUSES], ['Disponível', 'Em Uso', 'Reservado', 'Em Manutenção', 'Aguardando Peça', 'Em Diagnóstico', 'Indisponível', 'Baixado']);
});

check('valida só os status da lista', () => {
  for (const s of VEHICLE_STATUSES) assert.ok(isVehicleStatus(s));
  for (const s of ['', 'disponível', 'Pronto', 'Diagnóstico', 'Manutenção', 'Pago', 'Aprovado', null, undefined, 1]) assert.ok(!isVehicleStatus(s));
});

check('histórico: usuário só quando pedido; registros inválidos ignorados', () => {
  const d = new Date('2026-11-30T12:00:00Z');
  const rows = [
    { createdAt: d, details: JSON.stringify({ de: 'Diagnóstico', para: 'Manutenção' }), userName: 'Ana' },
    { createdAt: d, details: JSON.stringify({ de: 'Não informado', para: 'Diagnóstico' }), userName: 'Ana' },
    { createdAt: d, details: 'não é json', userName: 'Ana' },
    { createdAt: d, details: null, userName: 'Ana' },
  ];
  const oficina = toVehicleStatusHistory(rows, { incluirUsuario: true });
  assert.strictEqual(oficina.length, 2);
  assert.deepStrictEqual(oficina[0], { data: d, statusAnterior: 'Diagnóstico', status: 'Manutenção', usuario: 'Ana' });
  const portal = toVehicleStatusHistory(rows, { incluirUsuario: false });
  assert.ok(portal.every(e => !('usuario' in e)));
});

console.log(`${n} cenários ok`);
