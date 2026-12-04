import assert from 'node:assert';
import { VEHICLE_HISTORY_COUNT_SELECT, VehicleHistoryCounts, vehicleDeletionBlock } from './vehicleDeletion.service';

/** Exclusão de veículo: só sem histórico; eventos automáticos (KM/ALTERACAO) não contam. */
let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log(`ok - ${name}`); };
const zero = () => Object.fromEntries(Object.keys(VEHICLE_HISTORY_COUNT_SELECT).map(k => [k, 0])) as VehicleHistoryCounts;

check('veículo sem histórico pode ser excluído', () => {
  assert.strictEqual(vehicleDeletionBlock(zero()), null);
});

check('eventos automáticos ficam fora da contagem de eventos', () => {
  assert.deepStrictEqual(VEHICLE_HISTORY_COUNT_SELECT.events, { where: { tipo: { notIn: ['KM', 'ALTERACAO'] } } });
});

check('cada vínculo bloqueia a exclusão e aparece na mensagem', () => {
  const casos: [keyof VehicleHistoryCounts, string][] = [
    ['quotes', 'orçamentos ou ordens de serviço'], ['ordensServico', 'orçamentos ou ordens de serviço'],
    ['solicitacoesOrcamento', 'orçamentos ou ordens de serviço'], ['events', 'manutenções'],
    ['trocasOleoMotor', 'manutenções'], ['trocasOleoCambio', 'manutenções'], ['inspecoes', 'checklists'],
    ['ocorrencias', 'ocorrências'], ['abastecimentos', 'abastecimentos'], ['gestaoArquivos', 'arquivos'],
  ];
  for (const [campo, rotulo] of casos) {
    const msg = vehicleDeletionBlock({ ...zero(), [campo]: 1 });
    assert.ok(msg, campo);
    assert.ok(msg!.includes(`histórico de ${rotulo} e não pode`), msg!);
  }
});

check('vários vínculos são listados juntos', () => {
  const msg = vehicleDeletionBlock({ ...zero(), quotes: 2, inspecoes: 1, abastecimentos: 3 });
  assert.strictEqual(msg, 'Este veículo possui histórico de orçamentos ou ordens de serviço, checklists e abastecimentos e não pode ser excluído. Para tirá-lo de operação, altere o status do veículo para Baixado.');
});

console.log(`\n${n} verificações passaram`);
