/**
 * Troca o código antigo dos pagamentos (PARC-00001) pelo novo (PAG-00001) nos
 * textos já gravados no banco. As telas já montam o código novo na leitura; este
 * script só corrige o texto salvo em:
 *   - FinancialReceivable.descricao / observacoes (contas a receber das parcelas)
 *   - FinancialAudit.changes                       (histórico das contas a receber)
 *   - parcelamento_historico.descricao             (histórico do pagamento)
 *   - QuoteHistory.description / details           (histórico dos orçamentos)
 *
 * Só troca "PARC-" seguido de 5 ou mais dígitos, como palavra inteira.
 *
 * Prévia (padrão, não altera nada):
 *   DATABASE_URL=... npx ts-node --transpile-only scripts/renomear-codigo-pagamento.ts
 * Aplicar (uma transação; tudo ou nada):
 *   DATABASE_URL=... npx ts-node --transpile-only scripts/renomear-codigo-pagamento.ts --aplicar
 */
import { PrismaClient } from '@prisma/client';

const ALVOS: { tabela: string; coluna: string }[] = [
  { tabela: 'FinancialReceivable', coluna: 'descricao' },
  { tabela: 'FinancialReceivable', coluna: 'observacoes' },
  { tabela: 'FinancialAudit', coluna: 'changes' },
  { tabela: 'parcelamento_historico', coluna: 'descricao' },
  { tabela: 'QuoteHistory', coluna: 'description' },
  { tabela: 'QuoteHistory', coluna: 'details' },
];

// \m = início de palavra no Postgres
const PADRAO = '\\mPARC-([0-9]{5,})';
const TROCA = 'PAG-\\1';

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

async function main() {
  const aplicar = process.argv.includes('--aplicar');
  const prisma = new PrismaClient();
  try {
    let total = 0;
    for (const { tabela, coluna } of ALVOS) {
      const where = `${ident(coluna)} ~ $1`;
      const [{ n }] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
        `SELECT COUNT(*)::bigint AS n FROM ${ident(tabela)} WHERE ${where}`, PADRAO);
      const qtd = Number(n);
      total += qtd;
      console.log(`${tabela}.${coluna}: ${qtd} registro(s)`);
      if (qtd > 0) {
        const exemplos = await prisma.$queryRawUnsafe<{ antes: string; depois: string }[]>(
          `SELECT LEFT(${ident(coluna)}, 120) AS antes, LEFT(regexp_replace(${ident(coluna)}, $1, $2, 'g'), 120) AS depois
             FROM ${ident(tabela)} WHERE ${where} LIMIT 3`, PADRAO, TROCA);
        for (const e of exemplos) console.log(`   antes:  ${e.antes}\n   depois: ${e.depois}`);
      }
    }
    console.log(`\nTotal: ${total} registro(s) com PARC-.`);

    if (!aplicar) {
      console.log('Prévia apenas. Rode com --aplicar para gravar.');
      return;
    }
    const alterados = await prisma.$transaction(async tx => {
      let soma = 0;
      for (const { tabela, coluna } of ALVOS) {
        soma += await tx.$executeRawUnsafe(
          `UPDATE ${ident(tabela)} SET ${ident(coluna)} = regexp_replace(${ident(coluna)}, $1, $2, 'g') WHERE ${ident(coluna)} ~ $1`,
          PADRAO, TROCA);
      }
      return soma;
    });
    console.log(`Aplicado: ${alterados} registro(s) alterado(s).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
