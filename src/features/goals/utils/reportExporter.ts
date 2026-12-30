import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type {
  CommercialRevenue,
  CommissionEntry,
  SalesGoal,
  SellerPerformanceRow,
  UnitPerformanceRow,
} from '../../../types/goals';

export type ReportId =
  | 'monthly_billing'
  | 'annual_billing'
  | 'goals_achieved'
  | 'branch_performance'
  | 'seller_performance'
  | 'commissions'
  | 'received_vs_pending'
  | 'period_comparison';

export interface ReportDataset {
  id: ReportId;
  title: string;
  subtitle: string;
  headers: string[];
  rows: (string | number)[][];
}

export interface ReportBuildInput {
  revenues: CommercialRevenue[];
  goals: SalesGoal[];
  branchRanking: UnitPerformanceRow[];
  sellerRanking: SellerPerformanceRow[];
  commissions: CommissionEntry[];
  currencySymbol: string;
  memberNames?: Map<string, string>;
}

const fmtMoney = (value: number, sym: string): string =>
  `${Number(value || 0).toLocaleString('pt-PT', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })} ${sym}`;

export function buildReportDataset(
  id: ReportId,
  input: ReportBuildInput,
): ReportDataset {
  const sym = input.currencySymbol || 'Kz';
  const nowYear = new Date().getFullYear();

  switch (id) {
    case 'monthly_billing': {
      const byMonth = new Map<
        string,
        { closed: number; invoiced: number; received: number; pending: number; overdue: number }
      >();
      for (const r of input.revenues) {
        if (r.paymentStatus === 'opportunity' || r.paymentStatus === 'cancelled' || r.paymentStatus === 'refunded') {
          continue;
        }
        const month = r.saleDate.slice(0, 7);
        const cur = byMonth.get(month) || { closed: 0, invoiced: 0, received: 0, pending: 0, overdue: 0 };
        cur.closed += r.closedAmount;
        cur.invoiced += r.invoicedAmount;
        cur.received += r.receivedAmount;
        cur.pending += r.pendingAmount;
        if (r.paymentStatus === 'overdue') cur.overdue += r.pendingAmount || r.invoicedAmount;
        byMonth.set(month, cur);
      }
      const rows = Array.from(byMonth.entries())
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([month, v]) => [
          month,
          fmtMoney(v.closed, sym),
          fmtMoney(v.invoiced, sym),
          fmtMoney(v.received, sym),
          fmtMoney(v.pending, sym),
          fmtMoney(v.overdue, sym),
        ]);
      return {
        id,
        title: 'Faturamento Mensal',
        subtitle: 'Resumo comercial consolidado por mês (valores fiscais dependem de emissão certificada)',
        headers: ['Mês', 'Venda Fechada', 'Emitido Comercial', 'Recebido', 'Pendente', 'Vencido'],
        rows,
      };
    }

    case 'annual_billing': {
      const byYear = new Map<string, { closed: number; invoiced: number; received: number; pending: number }>();
      for (const r of input.revenues) {
        if (r.paymentStatus === 'opportunity' || r.paymentStatus === 'cancelled' || r.paymentStatus === 'refunded') {
          continue;
        }
        const year = r.saleDate.slice(0, 4);
        const cur = byYear.get(year) || { closed: 0, invoiced: 0, received: 0, pending: 0 };
        cur.closed += r.closedAmount;
        cur.invoiced += r.invoicedAmount;
        cur.received += r.receivedAmount;
        cur.pending += r.pendingAmount;
        byYear.set(year, cur);
      }
      const rows = Array.from(byYear.entries())
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([year, v]) => [
          year,
          fmtMoney(v.closed, sym),
          fmtMoney(v.invoiced, sym),
          fmtMoney(v.received, sym),
          fmtMoney(v.pending, sym),
        ]);
      return {
        id,
        title: 'Faturamento Anual',
        subtitle: `Consolidado anual de receitas comerciais (ano corrente: ${nowYear})`,
        headers: ['Ano', 'Vendas Fechadas', 'Emitido Comercial', 'Recebido', 'Pendente'],
        rows,
      };
    }

    case 'goals_achieved': {
      const rows = input.goals.map((g) => [
        g.name,
        g.goalKind === 'financial' ? 'Financeira' : 'Comercial',
        g.scopeType,
        `${g.startDate} → ${g.endDate}`,
        fmtMoney(g.targetAmount, g.currencyCode || sym),
        g.status,
      ]);
      return {
        id,
        title: 'Metas Atingidas e Não Atingidas',
        subtitle: 'Estado de todas as metas registadas no sistema',
        headers: ['Meta', 'Tipo', 'Escopo', 'Período', 'Objetivo', 'Estado'],
        rows,
      };
    }

    case 'branch_performance': {
      const rows = input.branchRanking.map((b) => [
        `#${b.rank}`,
        b.unitName,
        b.companyName || '-',
        fmtMoney(b.goalAmount, sym),
        fmtMoney(b.realizedAmount, sym),
        fmtMoney(b.receivedAmount, sym),
        `${b.completionPercent.toFixed(1)}%`,
        b.closedDeals,
      ]);
      return {
        id,
        title: 'Desempenho por Filial',
        subtitle: 'Ranking consolidado de filiais sem dupla contagem de receitas',
        headers: ['Pos.', 'Filial', 'Empresa', 'Meta', 'Realizado', 'Recebido', 'Cumprimento', 'Vendas'],
        rows,
      };
    }

    case 'seller_performance': {
      const rows = input.sellerRanking.map((s) => [
        `#${s.rank}`,
        s.displayName,
        fmtMoney(s.goalAmount, sym),
        fmtMoney(s.salesDoneAmount, sym),
        fmtMoney(s.billedAmount, sym),
        fmtMoney(s.receivedAmount, sym),
        `${s.conversionRatePercent.toFixed(1)}%`,
        `${s.completionPercent.toFixed(1)}%`,
      ]);
      return {
        id,
        title: 'Desempenho por Vendedor',
        subtitle: 'Ranking individual com vendas fechadas, faturado, recebido e conversão',
        headers: ['Pos.', 'Vendedor', 'Meta', 'Vendas Fechadas', 'Faturado', 'Recebido', 'Conversão', 'Cumprimento'],
        rows,
      };
    }

    case 'commissions': {
      const rows = input.commissions.map((c) => [
        input.memberNames?.get(c.sellerUserId) || c.sellerUserId.slice(0, 8),
        c.basisType,
        fmtMoney(c.baseAmount, c.currencyCode || sym),
        fmtMoney(c.commissionAmount, c.currencyCode || sym),
        c.status,
        c.approvedAt ? new Date(c.approvedAt).toLocaleDateString('pt-PT') : '-',
        c.paidAt ? new Date(c.paidAt).toLocaleDateString('pt-PT') : '-',
      ]);
      return {
        id,
        title: 'Relatório de Comissões',
        subtitle: 'Comissões previstas, aprovadas e pagas (pagamento exige aprovação prévia)',
        headers: ['Vendedor', 'Base', 'Valor Base', 'Comissão', 'Estado', 'Aprovada em', 'Paga em'],
        rows,
      };
    }

    case 'received_vs_pending': {
      const rows = input.revenues
        .filter((r) => r.paymentStatus !== 'opportunity')
        .map((r) => [
          r.saleDate,
          r.title,
          r.paymentStatus,
          fmtMoney(r.closedAmount, r.currencyCode || sym),
          fmtMoney(r.receivedAmount, r.currencyCode || sym),
          fmtMoney(r.pendingAmount, r.currencyCode || sym),
          r.dueDate || '-',
          r.isFiscalInvoice ? 'Fiscal' : 'Comercial (não fiscal)',
        ]);
      return {
        id,
        title: 'Vendas Recebidas e Pendentes',
        subtitle: 'Separação estrita entre recebimentos efetivos, pendências, vencidos e cancelados',
        headers: ['Data', 'Descrição', 'Estado', 'Fechado', 'Recebido', 'Pendente', 'Vencimento', 'Tipo Doc.'],
        rows,
      };
    }

    case 'period_comparison': {
      const now = new Date();
      const thisMonth = now.toISOString().slice(0, 7);
      const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const prevMonth = prevDate.toISOString().slice(0, 7);
      const agg = (m: string) => {
        let closed = 0;
        let received = 0;
        let count = 0;
        for (const r of input.revenues) {
          if (r.saleDate.startsWith(m) && r.paymentStatus !== 'opportunity' && r.paymentStatus !== 'cancelled' && r.paymentStatus !== 'refunded') {
            closed += r.closedAmount;
            received += r.receivedAmount;
            count += 1;
          }
        }
        return { closed, received, count };
      };
      const cur = agg(thisMonth);
      const prev = agg(prevMonth);
      const diffPct = (a: number, b: number) =>
        b > 0 ? `${(((a - b) / b) * 100).toFixed(1)}%` : a > 0 ? '+100%' : '0%';
      return {
        id,
        title: 'Comparativo entre Períodos',
        subtitle: `Comparação mensal: ${prevMonth} vs ${thisMonth}`,
        headers: ['Indicador', prevMonth, thisMonth, 'Variação'],
        rows: [
          ['Vendas Fechadas', fmtMoney(prev.closed, sym), fmtMoney(cur.closed, sym), diffPct(cur.closed, prev.closed)],
          ['Recebido', fmtMoney(prev.received, sym), fmtMoney(cur.received, sym), diffPct(cur.received, prev.received)],
          ['Nº Registos', prev.count, cur.count, diffPct(cur.count, prev.count)],
        ],
      };
    }
  }
}

export function exportReportToPdf(dataset: ReportDataset): void {
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFillColor(106, 56, 31); // #6A381F
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 22, 'F');
  doc.setTextColor(255, 255, 179); // #FFFFB3
  doc.setFontSize(14);
  doc.text(`Abizmar CRM — ${dataset.title}`, 14, 14);

  doc.setTextColor(60, 40, 28);
  doc.setFontSize(9);
  doc.text(dataset.subtitle, 14, 29);
  doc.text(`Gerado em: ${new Date().toLocaleString('pt-PT')}`, 14, 34);

  autoTable(doc, {
    startY: 39,
    head: [dataset.headers],
    body: dataset.rows.length > 0 ? dataset.rows : [['Sem dados reais registados para este período.']],
    headStyles: {
      fillColor: [106, 56, 31],
      textColor: [255, 255, 179],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [252, 252, 214],
    },
    styles: {
      fontSize: 8,
      cellPadding: 2.5,
    },
  });

  doc.save(`abizmar_${dataset.id}_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportReportToExcel(dataset: ReportDataset): void {
  const aoa = [
    [`Abizmar CRM — ${dataset.title}`],
    [dataset.subtitle],
    [`Gerado em: ${new Date().toLocaleString('pt-PT')}`],
    [],
    dataset.headers,
    ...(dataset.rows.length > 0
      ? dataset.rows
      : [['Sem dados reais registados para este período.']]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, dataset.title.slice(0, 31));
  XLSX.writeFile(wb, `abizmar_${dataset.id}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export const ALL_REPORTS_CATALOG: { id: ReportId; label: string; description: string }[] = [
  { id: 'monthly_billing', label: 'Faturamento Mensal', description: 'Receitas fechadas, emitidas, recebidas, pendentes e vencidas por mês.' },
  { id: 'annual_billing', label: 'Faturamento Anual', description: 'Consolidado anual de desempenho financeiro comercial.' },
  { id: 'goals_achieved', label: 'Metas Atingidas e Não Atingidas', description: 'Todas as metas registadas com período, escopo e estado.' },
  { id: 'branch_performance', label: 'Desempenho por Filial', description: 'Ranking consolidado de filiais sem dupla contagem.' },
  { id: 'seller_performance', label: 'Desempenho por Vendedor', description: 'Ranking individual com vendas, faturamento e taxa de conversão.' },
  { id: 'commissions', label: 'Comissões', description: 'Registos previstos, aprovados e pagos com rastreabilidade.' },
  { id: 'received_vs_pending', label: 'Vendas Recebidas e Pendentes', description: 'Separação entre recebimentos efetivos, pendências e natureza fiscal.' },
  { id: 'period_comparison', label: 'Comparativo entre Períodos', description: 'Evolução percentual entre o mês anterior e o mês atual.' },
];
