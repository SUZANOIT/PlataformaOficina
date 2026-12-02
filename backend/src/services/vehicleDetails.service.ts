/**
 * Montagem das seções do cockpit do veículo (Orçamentos, OS, Manutenção, Peças,
 * Documentos e Finanças/DRE) a partir dos dados já carregados.
 *
 * Usado por:
 *  - Gestão de Frotas (fleetController.getVehicleDetails) com audience 'admin'
 *  - Portal do Gestor de Frota com audience 'portal', que remove dados internos
 *    da oficina (contas a pagar, anexos de fornecedores e custo de compra de peças).
 */

import { codigoParcelamento } from './parcelamento.rules';

export type VehicleDetailsAudience = 'admin' | 'portal';

/** Include da conta a receber no cockpit: anexos + parcela do Pagamento (Financeiro > Pagamento) de origem. */
export const VEHICLE_RECEIVABLE_INCLUDE = {
  attachments: true,
  parcelamentoParcela: { select: { numero: true, parcelamento: { select: { numero: true, quantidadeParcelas: true } } } },
} as const;

const RECEBIDO = ['RECEBIDA', 'LIQUIDADO', 'PAGO', 'PAGA'];
const SEM_EFEITO = ['CANCELADA', 'REPROVADA'];

// Status que caracterizam uma Ordem de Serviço (mesma regra do cockpit da frota)
export const OS_STATUSES = ['Aprovado', 'Emitir Nota Fiscal', 'Cobertura', 'Pago'];
export const BILLED_STATUSES = ['Pago', 'Aprovado', 'Emitir Nota Fiscal', 'Cobertura'];

export const isOrdemServico = (q: { status: string; osExterna?: string | null }) =>
  OS_STATUSES.includes(q.status) || !!q.osExterna;

/** Remove campos internos (custo de compra do fornecedor) dos itens de um orçamento. */
export function sanitizeQuoteItemForPortal(item: any) {
  const { valorCompraFornecedor, ...rest } = item;
  return rest;
}

/** Remove relações e campos internos de um orçamento antes de enviar ao portal. */
export function sanitizeQuoteForPortal(q: any) {
  const {
    linkedPayables,
    financialReceivables,
    linkedReceivables,
    company,
    mecanico,
    mecanicoId,
    isCloned,
    clonedFromId,
    history,
    ...rest
  } = q;
  return {
    ...rest,
    items: (q.items || []).map(sanitizeQuoteItemForPortal),
  };
}

export function buildVehicleSections(vehicle: any, quotes: any[], audience: VehicleDetailsAudience = 'admin') {
  const isPortal = audience === 'portal';

  const orcamentosRaw = quotes.filter(q => !isOrdemServico(q));
  const ordensServicoRaw = quotes.filter(q => isOrdemServico(q));

  // Histórico de manutenção: combine trocas de óleo and general events
  const manutencoes = [
    ...(vehicle.trocasOleoMotor || []).map((t: any) => ({
      id: t.id,
      tipo: 'TROCA_OLEO_MOTOR',
      data: t.dataTroca,
      km: t.kmTroca,
      descricao: `Troca de Óleo do Motor (${t.tipoOleo || 'N/A'}) - Oficina: ${t.oficina?.nome || 'MCA'}`,
      valor: t.valor,
      proximaTroca: `Próxima: ${t.proximaTrocaKm} KM ou ${t.proximaTrocaData.toLocaleDateString('pt-BR')}`
    })),
    ...(vehicle.trocasOleoCambio || []).map((t: any) => ({
      id: t.id,
      tipo: 'TROCA_OLEO_CAMBIO',
      data: t.dataTroca,
      km: t.kmTroca,
      descricao: `Troca de Óleo do Câmbio (${t.tipoCambio}) - Oficina: ${t.oficina?.nome || 'MCA'}`,
      valor: t.valor,
      proximaTroca: `Próxima: ${t.proximaTrocaKm} KM ou ${t.proximaTrocaData.toLocaleDateString('pt-BR')}`
    })),
    ...(vehicle.events || []).map((e: any) => ({
      id: e.id,
      tipo: e.tipo,
      data: e.data,
      km: e.km,
      descricao: e.descricao,
      valor: e.valor || 0,
      proximaTroca: null as any
    }))
  ].sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime());

  // Peças utilizadas: extract items from quotes/OS where tipo is "Peça" or "Peca"
  const pecas: any[] = [];
  const pecasSet = new Set<string>();

  quotes.forEach(q => {
    (q.items || []).forEach((item: any) => {
      if (item.tipo && (item.tipo.toLowerCase() === 'peça' || item.tipo.toLowerCase() === 'peca')) {
        const key = `${item.descricao.toLowerCase()}_${item.valorUnitario}`;
        if (!pecasSet.has(key)) {
          pecasSet.add(key);
          pecas.push({
            descricao: item.descricao,
            codigoPeca: item.codigoPeca || null,
            tipoPeca: item.tipoPeca || null,
            quantidade: item.quantidade,
            valorUnitario: item.valorUnitario,
            valorTotal: item.valorTotal,
            data: q.createdAt,
            numeroOrcamento: q.numeroOrcamento,
            status: q.status
          });
        } else {
          // Aggregate quantity/totals
          const existing = pecas.find(p => p.descricao.toLowerCase() === item.descricao.toLowerCase() && p.valorUnitario === item.valorUnitario);
          if (existing) {
            existing.quantidade += item.quantidade;
            existing.valorTotal += item.valorTotal;
          }
        }
      }
    });
  });

  // Anexos e documentos: gather from financial payables/receivables linked to quotes
  const documentos: any[] = [];
  const docUrls = new Set<string>();

  const pushDoc = (att: any, origem: string) => {
    if (docUrls.has(att.fileUrl)) return;
    docUrls.add(att.fileUrl);
    documentos.push({
      id: att.id,
      nome: att.fileName,
      tipo: att.fileType,
      url: att.fileUrl,
      origem,
      data: att.createdAt
    });
  };

  quotes.forEach(q => {
    (q.financialReceivables || []).forEach((r: any) => {
      (r.attachments || []).forEach((att: any) => pushDoc(att, `Recebível #${r.numeroRecebimento} - ${r.descricao}`));
    });

    (q.linkedReceivables || []).forEach((link: any) => {
      (link.receivable?.attachments || []).forEach((att: any) =>
        pushDoc(att, `Recebível #${link.receivable.numeroRecebimento} - ${link.receivable.descricao}`));
    });

    // Anexos de Contas a Pagar são documentos internos da oficina (NF de fornecedor etc.)
    if (!isPortal) {
      (q.linkedPayables || []).forEach((link: any) => {
        (link.payable?.attachments || []).forEach((att: any) =>
          pushDoc(att, `Contas a Pagar #${link.payable.numeroLancamento} - ${link.payable.descricao}`));
      });
    }
  });

  // Histórico financeiro: Payables and Receivables
  const financeiro: any[] = [];
  // OS em um Pagamento (Financeiro > Pagamento): uma linha por OS com o valor da OS (não as parcelas)
  const osEmPagamento = new Map<string, any>();

  quotes.forEach(q => {
    (q.financialReceivables || []).forEach((r: any) => {
      financeiro.push({
        id: r.id,
        tipo: 'RECEITA',
        numero: r.numeroRecebimento,
        descricao: r.descricao,
        valor: r.valor,
        vencimento: r.vencimento,
        dataLiquidacao: r.dataRecebimento,
        status: r.status
      });
    });

    (q.linkedReceivables || []).forEach((link: any) => {
      const r = link.receivable;
      const parcela = r.parcelamentoParcela;
      if (parcela?.parcelamento) {
        if (SEM_EFEITO.includes(String(r.status).toUpperCase())) return;
        const key = `${q.id}:${parcela.parcelamento.numero}`;
        let os = osEmPagamento.get(key);
        if (!os) {
          os = {
            id: `os-${key}`,
            tipo: 'RECEITA',
            numero: q.numeroOrcamento,
            titulo: `OS #${q.numeroOrcamento}`,
            pagamento: codigoParcelamento(parcela.parcelamento.numero),
            valor: 0,
            parcelas: [] as { vencimento: Date; pago: boolean; dataLiquidacao: Date | null }[],
          };
          osEmPagamento.set(key, os);
          financeiro.push(os);
        }
        os.valor = Math.round((os.valor + link.valorVinculado) * 100) / 100;
        os.parcelas.push({ vencimento: r.vencimento, pago: RECEBIDO.includes(String(r.status).toUpperCase()), dataLiquidacao: r.dataRecebimento });
        return;
      }
      financeiro.push({
        id: r.id,
        tipo: 'RECEITA',
        numero: r.numeroRecebimento,
        descricao: r.descricao,
        valor: link.valorVinculado,
        vencimento: r.vencimento,
        dataLiquidacao: r.dataRecebimento,
        status: r.status
      });
    });

    // Contas a Pagar = custo interno da oficina: nunca exibido no portal
    if (!isPortal) {
      (q.linkedPayables || []).forEach((link: any) => {
        financeiro.push({
          id: link.payable.id,
          tipo: 'DESPESA',
          numero: link.payable.numeroLancamento,
          descricao: link.payable.descricao,
          valor: link.valorVinculado,
          vencimento: link.payable.vencimento,
          dataLiquidacao: link.payable.dataPagamento,
          status: link.payable.status
        });
      });
    }

    // Fallback faturamento: If the quote has no direct receivables and no linked receivables, but it is an approved or paid quote,
    // we add the quote itself as a faturamento entry so that it does not show R$ 0,00.
    if ((q.financialReceivables || []).length === 0 && (q.linkedReceivables || []).length === 0 && BILLED_STATUSES.includes(q.status)) {
      financeiro.push({
        id: `quote-${q.id}`,
        tipo: 'RECEITA',
        numero: q.numeroOrcamento,
        descricao: `Faturamento ref. Orçamento #${q.numeroOrcamento} (${q.status})`,
        valor: q.total,
        vencimento: q.updatedAt,
        dataLiquidacao: q.updatedAt,
        status: q.status === 'Pago' ? 'RECEBIDA' : 'PENDENTE'
      });
    }
  });

  // Add maintenance events that have a cost (valor) to the financial history as DESPESA
  // (somente na Gestão de Frotas; o Portal do Gestor mostra apenas os valores das OS)
  manutencoes.forEach(m => {
    if (!isPortal && m.valor > 0) {
      financeiro.push({
        id: m.id,
        tipo: 'DESPESA_MANUTENCAO',
        numero: null,
        descricao: m.descricao,
        valor: m.valor,
        vencimento: m.data,
        dataLiquidacao: m.data,
        status: 'PAGO'
      });
    }
  });

  // OS em Pagamento: valor da OS; data = próximo vencimento em aberto (ou o último, se tudo pago)
  osEmPagamento.forEach(os => {
    const ordenadas = [...os.parcelas].sort((a: any, b: any) => new Date(a.vencimento).getTime() - new Date(b.vencimento).getTime());
    const pagas = ordenadas.filter((p: any) => p.pago).length;
    const aberta = ordenadas.find((p: any) => !p.pago);
    const total = ordenadas.length;
    os.vencimento = (aberta || ordenadas[total - 1]).vencimento;
    os.dataLiquidacao = aberta ? null : ordenadas[total - 1].dataLiquidacao;
    os.status = aberta ? 'PENDENTE' : 'RECEBIDA';
    os.descricao = `Pagamento ${os.pagamento} em ${total} parcela${total > 1 ? 's' : ''} · ${pagas} de ${total} paga${pagas === 1 ? '' : 's'}`;
    delete os.parcelas;
    delete os.pagamento;
  });

  financeiro.sort((a, b) => new Date(b.vencimento).getTime() - new Date(a.vencimento).getTime());

  const orcamentos = isPortal ? orcamentosRaw.map(sanitizeQuoteForPortal) : orcamentosRaw;
  const ordensServico = isPortal ? ordensServicoRaw.map(sanitizeQuoteForPortal) : ordensServicoRaw;

  return { orcamentos, ordensServico, manutencoes, pecas, documentos, financeiro };
}
