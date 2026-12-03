import assert from 'node:assert';
import { VEHICLE_STATUSES, VehicleStatusConflictError, applyVehicleStatus, effectiveVehicleStatus, isVehicleStatus, toVehicleStatusHistory, vehicleStatusAfterChecklist } from './vehicleStatus.service';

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

check('orçamento: status vem só do cadastro do veículo; colunas antigas do orçamento são ignoradas', () => {
  const d = new Date('2026-12-01T10:00:00Z');
  const comVeiculo = { statusVeiculo: 'Em Diagnóstico', veiculo: { status: 'EM_MANUTENCAO', statusAtualizadoEm: d, statusAtualizadoPor: 'Ana' } } as any;
  assert.deepStrictEqual(effectiveVehicleStatus(comVeiculo), { statusVeiculo: 'Em Manutenção', statusVeiculoAtualizadoEm: d, statusVeiculoAtualizadoPor: 'Ana' });
  const semVeiculo = { statusVeiculo: 'Em Diagnóstico', statusVeiculoAtualizadoEm: d, veiculo: null } as any;
  assert.deepStrictEqual(effectiveVehicleStatus(semVeiculo), { statusVeiculo: null, statusVeiculoAtualizadoEm: null, statusVeiculoAtualizadoPor: null });
});

check('checklist: check-out põe Em Uso, check-in devolve Disponível, sem sobrescrever status da oficina', () => {
  assert.strictEqual(vehicleStatusAfterChecklist('PRE_VIAGEM', 'APROVADO', 'Disponível'), 'Em Uso');
  assert.strictEqual(vehicleStatusAfterChecklist('PRE_VIAGEM', 'AGUARDANDO_AVALIACAO', 'Reservado'), 'Em Uso');
  assert.strictEqual(vehicleStatusAfterChecklist('PRE_VIAGEM', 'APROVADO', 'ATIVO'), 'Em Uso');
  assert.strictEqual(vehicleStatusAfterChecklist('PRE_VIAGEM', 'REPROVADO', 'Disponível'), null);
  assert.strictEqual(vehicleStatusAfterChecklist('RETORNO', 'APROVADO', 'Em Uso'), 'Disponível');
  for (const s of ['Em Manutenção', 'Aguardando Peça', 'Em Diagnóstico', 'Indisponível', 'Baixado']) {
    assert.strictEqual(vehicleStatusAfterChecklist('PRE_VIAGEM', 'APROVADO', s), null);
    assert.strictEqual(vehicleStatusAfterChecklist('RETORNO', 'APROVADO', s), null);
  }
  assert.strictEqual(vehicleStatusAfterChecklist('RETORNO', 'APROVADO', 'Disponível'), null);
});

/** Banco em memória com o mínimo usado por applyVehicleStatus. */
function fakeDb(status: string) {
  const v = { id: 'v1', status, statusAtualizadoEm: null as Date | null, statusAtualizadoPor: null as string | null };
  const eventos: any[] = [];
  let antesDoUpdate: (() => void) | null = null;
  return {
    v, eventos,
    mudarAntesDoUpdate(fn: () => void) { antesDoUpdate = fn; },
    vehicle: {
      findFirst: async () => ({ ...v }),
      updateMany: async ({ where, data }: any) => {
        if (antesDoUpdate) { antesDoUpdate(); antesDoUpdate = null; }
        if (where.status !== v.status) return { count: 0 };
        Object.assign(v, data);
        return { count: 1 };
      },
    },
    vehicleEvent: { create: async ({ data }: any) => { eventos.push(data); } },
  };
}

async function asyncChecks() {
  {
    const db = fakeDb('Disponível');
    assert.strictEqual(await applyVehicleStatus(db, 'v1', 'Em Manutenção', 'Frota', 'Ana'), true);
    assert.strictEqual(db.v.status, 'Em Manutenção');
    assert.strictEqual(db.v.statusAtualizadoPor, 'Ana');
    assert.strictEqual(db.eventos.length, 1);
    assert.match(db.eventos[0].descricao, /de "Disponível" para "Em Manutenção" \(Frota\)/);
    // Mesmo status: não grava nem duplica evento
    assert.strictEqual(await applyVehicleStatus(db, 'v1', 'Em Manutenção', 'Portal'), false);
    assert.strictEqual(db.eventos.length, 1);
    n++; console.log('ok - grava no cadastro com autor e evento; mesmo status não duplica');
  }
  {
    const db = fakeDb('Em Diagnóstico');
    await assert.rejects(applyVehicleStatus(db, 'v1', 'Disponível', 'orçamento', 'Ana', 'Disponível'), VehicleStatusConflictError);
    assert.strictEqual(db.v.status, 'Em Diagnóstico');
    const db2 = fakeDb('Disponível');
    db2.mudarAntesDoUpdate(() => { db2.v.status = 'Aguardando Peça'; });
    await assert.rejects(applyVehicleStatus(db2, 'v1', 'Em Uso', 'App', 'Motorista'), VehicleStatusConflictError);
    assert.strictEqual(db2.v.status, 'Aguardando Peça');
    assert.strictEqual(db2.eventos.length, 0);
    n++; console.log('ok - não sobrescreve status alterado por outro processo');
  }
}

asyncChecks().then(() => console.log(`${n} cenários ok`)).catch(e => { console.error(e); process.exit(1); });
