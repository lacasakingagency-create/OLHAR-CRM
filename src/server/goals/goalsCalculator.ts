import type { Lead, OrganizationMemberRecord } from '../../types/crm.js';
import type { Branch, Company, SalesTeam } from '../../types/enterprise.js';
import type {
  CommercialRevenue,
  CommissionEntry,
  CommissionRule,
  ComputedGoalAlert,
  GoalAiForecast,
  GoalAlertPreference,
  GoalsDashboardFilter,
  GoalsDashboardMetrics,
  SalesGoal,
  SellerPerformanceRow,
  UnitPerformanceRow,
} from '../../types/goals.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_ALERT_PREFERENCES: Omit<
  GoalAlertPreference,
  'id' | 'organizationId' | 'updatedAt'
> = {
  userId: null,
  nearGoalThresholdPct: 85,
  atRiskThresholdPct: 60,
  daysBeforeEndAlert: 7,
  notifyNearGoal: true,
  notifyExceeded: true,
  notifyAtRisk: true,
  notifySellerStalled: true,
  notifyBranchBelow: true,
  notifyPaymentOverdue: true,
  notifyCommissionApproved: true,
  notifyPeriodEnding: true,
};

export function validateGoalInput(input: {
  name: string;
  targetAmount: number;
  targetDealsCount?: number | null;
  startDate: string;
  endDate: string;
}): { ok: true } | { ok: false; error: string } {
  if (!input.name || input.name.trim().length < 2) {
    return { ok: false, error: 'O nome da meta deve ter pelo menos 2 caracteres.' };
  }
  if (!Number.isFinite(input.targetAmount) || input.targetAmount < 0) {
    return { ok: false, error: 'O valor da meta não pode ser negativo.' };
  }
  if (
    input.targetDealsCount !== null &&
    input.targetDealsCount !== undefined &&
    (!Number.isFinite(input.targetDealsCount) || input.targetDealsCount < 0)
  ) {
    return { ok: false, error: 'O número de negócios não pode ser negativo.' };
  }
  const startMs = Date.parse(input.startDate);
  const endMs = Date.parse(input.endDate);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return { ok: false, error: 'Datas de início e encerramento inválidas.' };
  }
  if (endMs < startMs) {
    return {
      ok: false,
      error: 'A data de encerramento não pode ser anterior à data de início.',
    };
  }
  return { ok: true };
}

export function roundMoney(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

export function deduplicateRevenues(revenues: CommercialRevenue[]): CommercialRevenue[] {
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const out: CommercialRevenue[] = [];
  for (const rev of revenues) {
    const key = `${rev.organizationId}:${rev.idempotencyKey}`;
    if (seenIds.has(rev.id) || seenKeys.has(key)) continue;
    seenIds.add(rev.id);
    seenKeys.add(key);
    out.push(rev);
  }
  return out;
}

function isWithinPeriod(dateStr: string | null | undefined, start?: string, end?: string): boolean {
  if (!dateStr) return true;
  if (start && dateStr < start) return false;
  if (end && dateStr > end) return false;
  return true;
}

function isOverdueRevenue(rev: CommercialRevenue, todayStr: string): boolean {
  if (rev.paymentStatus === 'cancelled' || rev.paymentStatus === 'refunded' || rev.paymentStatus === 'paid') {
    return false;
  }
  if (rev.paymentStatus === 'overdue') return true;
  return Boolean(
    rev.dueDate &&
      rev.dueDate < todayStr &&
      rev.pendingAmount > 0 &&
      rev.paymentStatus !== 'opportunity',
  );
}

export function daysBetweenInclusive(startDate: string, endDate: string): number {
  const s = Date.parse(startDate);
  const e = Date.parse(endDate);
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return 1;
  return Math.max(1, Math.floor((e - s) / DAY_MS) + 1);
}

export function filterGoalsAndData(params: {
  goals: SalesGoal[];
  revenues: CommercialRevenue[];
  leads: Lead[];
  commissions: CommissionEntry[];
  filter?: Partial<GoalsDashboardFilter>;
}) {
  const f = params.filter || {};
  const activeGoals = params.goals.filter((g) => !g.archivedAt && g.status !== 'cancelled');

  const goals = activeGoals.filter((g) => {
    if (f.companyId && f.companyId !== 'all' && g.companyId !== f.companyId) return false;
    if (f.branchId && f.branchId !== 'all' && g.branchId !== f.branchId) return false;
    if (f.departmentId && f.departmentId !== 'all' && g.departmentId !== f.departmentId) return false;
    if (f.teamId && f.teamId !== 'all' && g.teamId !== f.teamId) return false;
    if (f.sellerUserId && f.sellerUserId !== 'all' && g.ownerUserId !== f.sellerUserId) return false;
    if (f.ownerUserId && f.ownerUserId !== 'all' && g.ownerUserId !== f.ownerUserId) return false;
    if (f.periodStart && g.endDate < f.periodStart) return false;
    if (f.periodEnd && g.startDate > f.periodEnd) return false;
    return true;
  });

  const revenues = deduplicateRevenues(params.revenues).filter((r) => {
    if (f.companyId && f.companyId !== 'all' && r.companyId !== f.companyId) return false;
    if (f.branchId && f.branchId !== 'all' && r.branchId !== f.branchId) return false;
    if (f.departmentId && f.departmentId !== 'all' && r.departmentId !== f.departmentId) return false;
    if (f.teamId && f.teamId !== 'all' && r.teamId !== f.teamId) return false;
    if (f.sellerUserId && f.sellerUserId !== 'all' && r.sellerUserId !== f.sellerUserId) return false;
    if (f.ownerUserId && f.ownerUserId !== 'all' && r.sellerUserId !== f.ownerUserId) return false;
    if (!isWithinPeriod(r.saleDate, f.periodStart, f.periodEnd)) return false;
    return true;
  });

  const leads = params.leads.filter((l) => {
    if (f.companyId && f.companyId !== 'all' && l.companyId !== f.companyId) return false;
    if (f.branchId && f.branchId !== 'all' && l.branchId !== f.branchId) return false;
    if (f.departmentId && f.departmentId !== 'all' && l.departmentId !== f.departmentId) return false;
    if (f.teamId && f.teamId !== 'all' && l.teamId !== f.teamId) return false;
    if (f.sellerUserId && f.sellerUserId !== 'all' && l.assignedTo !== f.sellerUserId) return false;
    if (f.ownerUserId && f.ownerUserId !== 'all' && l.assignedTo !== f.ownerUserId) return false;
    return true;
  });

  const commissions = params.commissions.filter((c) => {
    if (f.companyId && f.companyId !== 'all' && c.companyId !== f.companyId) return false;
    if (f.branchId && f.branchId !== 'all' && c.branchId !== f.branchId) return false;
    if (f.sellerUserId && f.sellerUserId !== 'all' && c.sellerUserId !== f.sellerUserId) return false;
    return true;
  });

  return { goals, revenues, leads, commissions };
}

export function computeGoalsDashboardMetrics(params: {
  goals: SalesGoal[];
  revenues: CommercialRevenue[];
  leads: Lead[];
  commissions: CommissionEntry[];
  filter?: Partial<GoalsDashboardFilter>;
  todayStr?: string;
}): GoalsDashboardMetrics {
  const todayStr = params.todayStr || new Date().toISOString().slice(0, 10);
  const { goals, revenues, leads, commissions } = filterGoalsAndData(params);

  // Separação estrita de receitas (NUNCA contabilizar oportunidade como receita recebida)
  let realizedRevenue = 0; // Vendas fechadas confirmadas (exclui oportunidade, cancelado, estornado)
  let receivedRevenue = 0;
  let pendingRevenue = 0;
  let overdueRevenue = 0;
  let cancelledOrRefundedRevenue = 0;
  let invoicedCommercialAmount = 0;
  let revenueOpportunitiesAmount = 0;

  const wonLeadIdsWithRevenue = new Set<string>();
  let closedDealsFromRevenue = 0;

  for (const rev of revenues) {
    if (rev.paymentStatus === 'cancelled' || rev.paymentStatus === 'refunded') {
      cancelledOrRefundedRevenue += rev.closedAmount || rev.invoicedAmount || rev.opportunityAmount;
      continue;
    }

    if (rev.paymentStatus === 'opportunity') {
      revenueOpportunitiesAmount += rev.opportunityAmount;
      continue;
    }

    realizedRevenue += rev.closedAmount;
    invoicedCommercialAmount += rev.invoicedAmount;
    receivedRevenue += rev.receivedAmount;

    const remainingPending =
      rev.pendingAmount > 0
        ? rev.pendingAmount
        : Math.max(0, (rev.invoicedAmount || rev.closedAmount) - rev.receivedAmount);

    if (isOverdueRevenue(rev, todayStr)) {
      overdueRevenue += remainingPending;
      pendingRevenue += remainingPending;
    } else if (rev.paymentStatus !== 'paid') {
      pendingRevenue += remainingPending;
    }

    if (rev.closedAmount > 0 || rev.paymentStatus === 'paid' || rev.paymentStatus === 'closed') {
      closedDealsFromRevenue += 1;
      if (rev.leadId) wonLeadIdsWithRevenue.add(rev.leadId);
    }
  }

  // Oportunidades abertas no funil (leads que não são Ganho nem Perdido)
  const openPipelineFromLeads = leads
    .filter((l) => l.stage !== 'Ganho' && l.stage !== 'Perdido')
    .reduce((sum, l) => sum + (l.estimatedValue || 0), 0);

  // Leads ganhos sem registo duplicado em commercial_revenues (vendas fechadas apenas, NÃO recebidas!)
  const extraWonLeads = leads.filter(
    (l) => l.stage === 'Ganho' && !wonLeadIdsWithRevenue.has(l.id),
  );
  const extraWonLeadsAmount = extraWonLeads.reduce(
    (sum, l) => sum + (l.estimatedValue || 0),
    0,
  );
  const totalRealized = roundMoney(realizedRevenue + extraWonLeadsAmount);
  const totalClosedDeals = closedDealsFromRevenue + extraWonLeads.length;

  // Evitar dupla contagem de metas: priorizar metas da organização quando sem filtro de unidade;
  // se não existirem metas globais, somar as metas do nível mais alto presente.
  const financialGoals = goals.filter((g) => g.goalKind === 'financial');
  const orgLevelGoals = financialGoals.filter((g) => g.scopeType === 'organization');
  const hasSpecificUnitFilter = Boolean(
    (params.filter?.companyId && params.filter.companyId !== 'all') ||
      (params.filter?.branchId && params.filter.branchId !== 'all') ||
      (params.filter?.departmentId && params.filter.departmentId !== 'all') ||
      (params.filter?.teamId && params.filter.teamId !== 'all') ||
      (params.filter?.sellerUserId && params.filter.sellerUserId !== 'all'),
  );
  const baseGoalsForTotal =
    !hasSpecificUnitFilter && orgLevelGoals.length > 0
      ? orgLevelGoals
      : financialGoals;

  const totalGoalAmount = roundMoney(
    baseGoalsForTotal.reduce((sum, g) => sum + g.targetAmount, 0),
  );

  // Calcular metas diária, semanal, mensal, trimestral e anual (pro-rata pelas datas reais)
  let dailyTarget = 0;
  let monthlyTarget = 0;
  for (const g of baseGoalsForTotal) {
    const days = daysBetweenInclusive(g.startDate, g.endDate);
    const perDay = g.targetAmount / days;
    dailyTarget += perDay;
    monthlyTarget += g.periodicity === 'monthly' ? g.targetAmount : perDay * 30;
  }
  const weeklyTarget = roundMoney(dailyTarget * 7);
  const quarterlyTarget = roundMoney(monthlyTarget * 3);
  const annualTarget = roundMoney(monthlyTarget * 12);

  const remainingAmount = roundMoney(Math.max(0, totalGoalAmount - totalRealized));
  const completionPercent =
    totalGoalAmount > 0
      ? roundMoney((totalRealized / totalGoalAmount) * 100)
      : 0;

  const totalLeadsCount = leads.length;
  const conversionRatePercent =
    totalLeadsCount > 0
      ? roundMoney((totalClosedDeals / totalLeadsCount) * 100)
      : 0;

  const commissionProjected = roundMoney(
    commissions
      .filter((c) => c.status === 'projected')
      .reduce((s, c) => s + c.commissionAmount, 0),
  );
  const commissionApproved = roundMoney(
    commissions
      .filter((c) => c.status === 'approved')
      .reduce((s, c) => s + c.commissionAmount, 0),
  );
  const commissionPaid = roundMoney(
    commissions
      .filter((c) => c.status === 'paid')
      .reduce((s, c) => s + c.commissionAmount, 0),
  );
  const commissionPending = roundMoney(
    commissions
      .filter((c) => c.status === 'pending' || c.status === 'projected')
      .reduce((s, c) => s + c.commissionAmount, 0),
  );

  return {
    totalGoalAmount,
    realizedRevenue: totalRealized,
    receivedRevenue: roundMoney(receivedRevenue),
    pendingRevenue: roundMoney(pendingRevenue),
    overdueRevenue: roundMoney(overdueRevenue),
    cancelledOrRefundedRevenue: roundMoney(cancelledOrRefundedRevenue),
    opportunityPipelineAmount: roundMoney(openPipelineFromLeads + revenueOpportunitiesAmount),
    invoicedCommercialAmount: roundMoney(invoicedCommercialAmount),
    remainingAmount,
    completionPercent,
    dailyTarget: roundMoney(dailyTarget),
    weeklyTarget,
    monthlyTarget: roundMoney(monthlyTarget),
    quarterlyTarget,
    annualTarget,
    closedDealsCount: totalClosedDeals,
    totalLeadsCount,
    conversionRatePercent,
    commissionProjected,
    commissionApproved,
    commissionPaid,
    commissionPending,
    deduplicatedRevenueCount: revenues.length,
  };
}

export function computeBranchPerformanceRanking(params: {
  companies: Company[];
  branches: Branch[];
  goals: SalesGoal[];
  revenues: CommercialRevenue[];
  leads: Lead[];
  todayStr?: string;
}): UnitPerformanceRow[] {
  const todayStr = params.todayStr || new Date().toISOString().slice(0, 10);
  const companyMap = new Map(params.companies.map((c) => [c.id, c.name]));
  const dedupRevs = deduplicateRevenues(params.revenues);

  const rows: UnitPerformanceRow[] = params.branches
    .filter((b) => b.status === 'active')
    .map((branch) => {
      const branchGoals = params.goals.filter(
        (g) =>
          !g.archivedAt &&
          g.status !== 'cancelled' &&
          g.goalKind === 'financial' &&
          g.branchId === branch.id,
      );
      const branchRevs = dedupRevs.filter(
        (r) =>
          r.branchId === branch.id &&
          r.paymentStatus !== 'cancelled' &&
          r.paymentStatus !== 'refunded' &&
          r.paymentStatus !== 'opportunity',
      );
      const revLeadIds = new Set(branchRevs.map((r) => r.leadId).filter(Boolean));
      const extraWonLeads = params.leads.filter(
        (l) =>
          l.branchId === branch.id &&
          l.stage === 'Ganho' &&
          !revLeadIds.has(l.id),
      );

      const goalAmount = roundMoney(
        branchGoals.reduce((s, g) => s + g.targetAmount, 0),
      );
      const realizedAmount = roundMoney(
        branchRevs.reduce((s, r) => s + r.closedAmount, 0) +
          extraWonLeads.reduce((s, l) => s + (l.estimatedValue || 0), 0),
      );
      const receivedAmount = roundMoney(
        branchRevs.reduce((s, r) => s + r.receivedAmount, 0),
      );
      const pendingAmount = roundMoney(
        branchRevs
          .filter((r) => r.paymentStatus !== 'paid')
          .reduce(
            (s, r) =>
              s +
              (r.pendingAmount > 0
                ? r.pendingAmount
                : Math.max(0, (r.invoicedAmount || r.closedAmount) - r.receivedAmount)),
            0,
          ),
      );
      const overdueAmount = roundMoney(
        branchRevs
          .filter((r) => isOverdueRevenue(r, todayStr))
          .reduce(
            (s, r) =>
              s +
              (r.pendingAmount > 0
                ? r.pendingAmount
                : Math.max(0, (r.invoicedAmount || r.closedAmount) - r.receivedAmount)),
            0,
          ),
      );
      const closedDeals = branchRevs.length + extraWonLeads.length;
      const completionPercent =
        goalAmount > 0 ? roundMoney((realizedAmount / goalAmount) * 100) : 0;

      return {
        unitId: branch.id,
        unitName: branch.name,
        companyId: branch.companyId,
        companyName: companyMap.get(branch.companyId) || '',
        isHeadquarters: branch.isHeadquarters,
        goalAmount,
        realizedAmount,
        receivedAmount,
        pendingAmount,
        overdueAmount,
        completionPercent,
        closedDeals,
        rank: 0,
      };
    });

  rows.sort((a, b) => {
    if (b.completionPercent !== a.completionPercent) {
      return b.completionPercent - a.completionPercent;
    }
    return b.realizedAmount - a.realizedAmount;
  });

  return rows.map((row, idx) => ({ ...row, rank: idx + 1 }));
}

export function computeSellerPerformanceRanking(params: {
  members: OrganizationMemberRecord[];
  goals: SalesGoal[];
  revenues: CommercialRevenue[];
  leads: Lead[];
}): SellerPerformanceRow[] {
  const dedupRevs = deduplicateRevenues(params.revenues);
  const sellerIds = new Set<string>();
  params.members.forEach((m) => sellerIds.add(m.userId));
  params.goals.forEach((g) => {
    if (g.scopeType === 'individual' && g.ownerUserId) sellerIds.add(g.ownerUserId);
  });
  dedupRevs.forEach((r) => {
    if (r.sellerUserId) sellerIds.add(r.sellerUserId);
  });
  params.leads.forEach((l) => {
    if (l.assignedTo) sellerIds.add(l.assignedTo);
  });

  const memberMap = new Map(params.members.map((m) => [m.userId, m.displayName]));

  const rows: SellerPerformanceRow[] = Array.from(sellerIds).map((userId) => {
    const sellerGoals = params.goals.filter(
      (g) =>
        !g.archivedAt &&
        g.status !== 'cancelled' &&
        g.scopeType === 'individual' &&
        g.ownerUserId === userId &&
        g.goalKind === 'financial',
    );
    const sellerRevs = dedupRevs.filter(
      (r) =>
        r.sellerUserId === userId &&
        r.paymentStatus !== 'cancelled' &&
        r.paymentStatus !== 'refunded' &&
        r.paymentStatus !== 'opportunity',
    );
    const revLeadIds = new Set(sellerRevs.map((r) => r.leadId).filter(Boolean));
    const sellerLeads = params.leads.filter((l) => l.assignedTo === userId);
    const extraWonLeads = sellerLeads.filter(
      (l) => l.stage === 'Ganho' && !revLeadIds.has(l.id),
    );

    const goalAmount = roundMoney(
      sellerGoals.reduce((s, g) => s + g.targetAmount, 0),
    );
    const salesDoneAmount = roundMoney(
      sellerRevs.reduce((s, r) => s + r.closedAmount, 0) +
        extraWonLeads.reduce((s, l) => s + (l.estimatedValue || 0), 0),
    );
    const billedAmount = roundMoney(
      sellerRevs.reduce((s, r) => s + r.invoicedAmount, 0),
    );
    const receivedAmount = roundMoney(
      sellerRevs.reduce((s, r) => s + r.receivedAmount, 0),
    );
    const closedDeals = sellerRevs.length + extraWonLeads.length;
    const totalOpportunities = sellerLeads.length + sellerRevs.length;
    const completionPercent =
      goalAmount > 0 ? roundMoney((salesDoneAmount / goalAmount) * 100) : 0;
    const conversionRatePercent =
      totalOpportunities > 0
        ? roundMoney((closedDeals / totalOpportunities) * 100)
        : 0;

    return {
      userId,
      displayName: memberMap.get(userId) || `Vendedor ${userId.slice(0, 6)}`,
      goalAmount,
      salesDoneAmount,
      billedAmount,
      receivedAmount,
      completionPercent,
      closedDeals,
      totalOpportunities,
      conversionRatePercent,
      rank: 0,
    };
  });

  rows.sort((a, b) => {
    if (b.salesDoneAmount !== a.salesDoneAmount) {
      return b.salesDoneAmount - a.salesDoneAmount;
    }
    return b.completionPercent - a.completionPercent;
  });

  return rows.map((row, idx) => ({ ...row, rank: idx + 1 }));
}

export function computeTeamPerformanceRanking(params: {
  teams: SalesTeam[];
  goals: SalesGoal[];
  revenues: CommercialRevenue[];
  leads: Lead[];
}): UnitPerformanceRow[] {
  const dedupRevs = deduplicateRevenues(params.revenues);
  const rows: UnitPerformanceRow[] = params.teams
    .filter((t) => t.status === 'active')
    .map((team) => {
      const teamGoals = params.goals.filter(
        (g) =>
          !g.archivedAt &&
          g.status !== 'cancelled' &&
          g.goalKind === 'financial' &&
          g.teamId === team.id,
      );
      const teamRevs = dedupRevs.filter(
        (r) =>
          r.teamId === team.id &&
          r.paymentStatus !== 'cancelled' &&
          r.paymentStatus !== 'refunded' &&
          r.paymentStatus !== 'opportunity',
      );
      const revLeadIds = new Set(teamRevs.map((r) => r.leadId).filter(Boolean));
      const extraWonLeads = params.leads.filter(
        (l) => l.teamId === team.id && l.stage === 'Ganho' && !revLeadIds.has(l.id),
      );

      const goalAmount = roundMoney(teamGoals.reduce((s, g) => s + g.targetAmount, 0));
      const realizedAmount = roundMoney(
        teamRevs.reduce((s, r) => s + r.closedAmount, 0) +
          extraWonLeads.reduce((s, l) => s + (l.estimatedValue || 0), 0),
      );
      const receivedAmount = roundMoney(
        teamRevs.reduce((s, r) => s + r.receivedAmount, 0),
      );
      const pendingAmount = roundMoney(
        teamRevs
          .filter((r) => r.paymentStatus !== 'paid')
          .reduce((s, r) => s + Math.max(0, r.pendingAmount), 0),
      );
      const completionPercent =
        goalAmount > 0 ? roundMoney((realizedAmount / goalAmount) * 100) : 0;

      return {
        unitId: team.id,
        unitName: team.name,
        companyId: team.companyId,
        goalAmount,
        realizedAmount,
        receivedAmount,
        pendingAmount,
        overdueAmount: 0,
        completionPercent,
        closedDeals: teamRevs.length + extraWonLeads.length,
        rank: 0,
      };
    });

  rows.sort((a, b) => b.completionPercent - a.completionPercent);
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}

export function calculateCommissionForRule(params: {
  rule: CommissionRule;
  revenue: CommercialRevenue;
  goalCompletionPercent?: number;
}): { eligible: boolean; baseAmount: number; commissionAmount: number; basisType: 'closed' | 'received' | 'goal_bonus' } {
  const { rule, revenue, goalCompletionPercent = 0 } = params;
  if (!rule.isActive) {
    return { eligible: false, baseAmount: 0, commissionAmount: 0, basisType: rule.triggerBasis };
  }
  if (
    revenue.paymentStatus === 'cancelled' ||
    revenue.paymentStatus === 'refunded' ||
    revenue.paymentStatus === 'opportunity'
  ) {
    return { eligible: false, baseAmount: 0, commissionAmount: 0, basisType: rule.triggerBasis };
  }

  // Verificar escopo da regra
  if (rule.scopeType === 'company' && rule.companyId && revenue.companyId !== rule.companyId) {
    return { eligible: false, baseAmount: 0, commissionAmount: 0, basisType: rule.triggerBasis };
  }
  if (rule.scopeType === 'branch' && rule.branchId && revenue.branchId !== rule.branchId) {
    return { eligible: false, baseAmount: 0, commissionAmount: 0, basisType: rule.triggerBasis };
  }
  if (rule.scopeType === 'team' && rule.teamId && revenue.teamId !== rule.teamId) {
    return { eligible: false, baseAmount: 0, commissionAmount: 0, basisType: rule.triggerBasis };
  }
  if (
    rule.scopeType === 'individual' &&
    rule.sellerUserId &&
    revenue.sellerUserId !== rule.sellerUserId
  ) {
    return { eligible: false, baseAmount: 0, commissionAmount: 0, basisType: rule.triggerBasis };
  }
  if (
    rule.scopeType === 'product' &&
    rule.productName &&
    (revenue.productName || '').toLowerCase() !== rule.productName.toLowerCase()
  ) {
    return { eligible: false, baseAmount: 0, commissionAmount: 0, basisType: rule.triggerBasis };
  }

  const baseAmount =
    rule.triggerBasis === 'received'
      ? revenue.receivedAmount
      : revenue.closedAmount;

  if (baseAmount <= 0) {
    return { eligible: false, baseAmount: 0, commissionAmount: 0, basisType: rule.triggerBasis };
  }

  if (rule.ruleType === 'percentage') {
    return {
      eligible: true,
      baseAmount: roundMoney(baseAmount),
      commissionAmount: roundMoney((baseAmount * rule.ratePercent) / 100),
      basisType: rule.triggerBasis,
    };
  }

  if (rule.ruleType === 'fixed_per_sale') {
    return {
      eligible: true,
      baseAmount: roundMoney(baseAmount),
      commissionAmount: roundMoney(rule.fixedAmount),
      basisType: rule.triggerBasis,
    };
  }

  // goal_bonus
  if (goalCompletionPercent >= rule.minGoalPercent) {
    const bonus =
      rule.fixedAmount > 0
        ? rule.fixedAmount
        : (baseAmount * rule.ratePercent) / 100;
    return {
      eligible: bonus > 0,
      baseAmount: roundMoney(baseAmount),
      commissionAmount: roundMoney(bonus),
      basisType: 'goal_bonus',
    };
  }

  return { eligible: false, baseAmount: roundMoney(baseAmount), commissionAmount: 0, basisType: 'goal_bonus' };
}

export function generateGoalAlerts(params: {
  metrics: GoalsDashboardMetrics;
  goals: SalesGoal[];
  branchRanking: UnitPerformanceRow[];
  sellerRanking: SellerPerformanceRow[];
  commissions: CommissionEntry[];
  preferences?: Partial<GoalAlertPreference>;
  todayStr?: string;
}): ComputedGoalAlert[] {
  const todayStr = params.todayStr || new Date().toISOString().slice(0, 10);
  const prefs = { ...DEFAULT_ALERT_PREFERENCES, ...(params.preferences || {}) };
  const alerts: ComputedGoalAlert[] = [];

  if (params.metrics.totalGoalAmount > 0) {
    if (prefs.notifyExceeded && params.metrics.completionPercent >= 100) {
      alerts.push({
        id: 'alert-exceeded-total',
        kind: 'exceeded',
        severity: 'success',
        title: 'Meta ultrapassada',
        message: `O faturamento realizado atingiu ${params.metrics.completionPercent.toFixed(1)}% da meta definida.`,
      });
    } else if (
      prefs.notifyNearGoal &&
      params.metrics.completionPercent >= prefs.nearGoalThresholdPct
    ) {
      alerts.push({
        id: 'alert-near-total',
        kind: 'near_goal',
        severity: 'info',
        title: 'Meta próxima de ser atingida',
        message: `Progresso atual em ${params.metrics.completionPercent.toFixed(1)}% (limiar configurado: ${prefs.nearGoalThresholdPct}%).`,
      });
    } else if (
      prefs.notifyAtRisk &&
      params.metrics.completionPercent < prefs.atRiskThresholdPct
    ) {
      alerts.push({
        id: 'alert-risk-total',
        kind: 'at_risk',
        severity: 'warning',
        title: 'Meta em risco',
        message: `Apenas ${params.metrics.completionPercent.toFixed(1)}% da meta atingida (abaixo do limiar de risco de ${prefs.atRiskThresholdPct}%).`,
      });
    }
  }

  if (prefs.notifyBranchBelow) {
    for (const branch of params.branchRanking) {
      if (branch.goalAmount > 0 && branch.completionPercent < prefs.atRiskThresholdPct) {
        alerts.push({
          id: `alert-branch-${branch.unitId}`,
          kind: 'branch_below_target',
          severity: 'warning',
          title: `Filial abaixo do objetivo: ${branch.unitName}`,
          message: `A filial atingiu ${branch.completionPercent.toFixed(1)}% da meta atribuída.`,
          entityId: branch.unitId,
        });
      }
    }
  }

  if (prefs.notifySellerStalled) {
    for (const seller of params.sellerRanking) {
      if (seller.goalAmount > 0 && seller.salesDoneAmount === 0) {
        alerts.push({
          id: `alert-seller-${seller.userId}`,
          kind: 'seller_stalled',
          severity: 'warning',
          title: `Vendedor sem progresso: ${seller.displayName}`,
          message: 'Ainda não existem vendas fechadas registadas para a meta atribuída neste período.',
          entityId: seller.userId,
        });
      }
    }
  }

  if (prefs.notifyPaymentOverdue && params.metrics.overdueRevenue > 0) {
    alerts.push({
      id: 'alert-overdue-rev',
      kind: 'payment_overdue',
      severity: 'critical',
      title: 'Pagamentos vencidos',
      message: `Existem valores vencidos pendentes de recebimento (${params.metrics.overdueRevenue.toLocaleString('pt-PT')}).`,
    });
  }

  if (prefs.notifyCommissionApproved && params.metrics.commissionApproved > 0) {
    alerts.push({
      id: 'alert-comm-approved',
      kind: 'commission_approved',
      severity: 'info',
      title: 'Comissões aprovadas aguardando pagamento',
      message: `Total de comissões aprovadas ainda não pagas: ${params.metrics.commissionApproved.toLocaleString('pt-PT')}.`,
    });
  }

  if (prefs.notifyPeriodEnding) {
    const todayMs = Date.parse(todayStr);
    for (const g of params.goals) {
      if (g.archivedAt || g.status !== 'active') continue;
      const endMs = Date.parse(g.endDate);
      if (Number.isNaN(endMs) || endMs < todayMs) continue;
      const daysLeft = Math.ceil((endMs - todayMs) / DAY_MS);
      if (daysLeft <= prefs.daysBeforeEndAlert) {
        alerts.push({
          id: `alert-ending-${g.id}`,
          kind: 'period_ending',
          severity: 'info',
          title: `Meta próxima do encerramento: ${g.name}`,
          message: `Faltam ${daysLeft} dia(s) para o encerramento (${g.endDate}).`,
          entityId: g.id,
        });
      }
    }
  }

  return alerts;
}

export function buildEvidenceBasedForecast(params: {
  metrics: GoalsDashboardMetrics;
  branchRanking: UnitPerformanceRow[];
  sellerRanking: SellerPerformanceRow[];
  periodStart: string;
  periodEnd: string;
  currencySymbol: string;
  todayStr?: string;
}): GoalAiForecast {
  const todayStr = params.todayStr || new Date().toISOString().slice(0, 10);
  const daysTotal = daysBetweenInclusive(params.periodStart, params.periodEnd);
  const rawElapsed = daysBetweenInclusive(params.periodStart, todayStr);
  const daysElapsed = Math.min(daysTotal, Math.max(1, todayStr < params.periodStart ? 1 : rawElapsed));

  const confirmedClosed = params.metrics.realizedRevenue;
  const confirmedReceived = params.metrics.receivedRevenue;
  const runRateDaily = daysElapsed > 0 ? confirmedClosed / daysElapsed : 0;

  // Ponderação conservadora do pipeline (25% quando sem histórico suficiente)
  const conversionWeight =
    params.metrics.conversionRatePercent > 0
      ? Math.min(0.6, Math.max(0.1, params.metrics.conversionRatePercent / 100))
      : 0.25;
  const weightedPipelineEstimate = roundMoney(
    params.metrics.opportunityPipelineAmount * conversionWeight,
  );
  const projectedByRunRate = runRateDaily * daysTotal;
  const projectedRevenueEstimate = roundMoney(
    Math.max(confirmedClosed, (projectedByRunRate + (confirmedClosed + weightedPipelineEstimate)) / 2),
  );

  const insights: string[] = [];
  const recommendations: string[] = [];
  const assumptions: string[] = [
    `Base confirmada: vendas fechadas (${confirmedClosed.toLocaleString('pt-PT')} ${params.currencySymbol}) e valores recebidos (${confirmedReceived.toLocaleString('pt-PT')} ${params.currencySymbol}).`,
    `Ritmo diário observado: ${roundMoney(runRateDaily).toLocaleString('pt-PT')} ${params.currencySymbol}/dia em ${daysElapsed} de ${daysTotal} dias decorridos.`,
    `Pipeline ponderado (estimativa): ${Math.round(conversionWeight * 100)}% das oportunidades abertas (${params.metrics.opportunityPipelineAmount.toLocaleString('pt-PT')} ${params.currencySymbol}).`,
    'Todas as projeções são estimativas baseadas nos dados atuais e não constituem garantia de resultado.',
  ];

  let status: GoalAiForecast['status'] = 'insufficient_data';
  if (params.metrics.totalGoalAmount === 0 && confirmedClosed === 0) {
    insights.push('Ainda não existem metas nem vendas fechadas registadas neste período.');
    recommendations.push('Defina uma meta financeira ou comercial e registe as vendas confirmadas para ativar projeções.');
  } else if (params.metrics.completionPercent >= 100) {
    status = 'exceeded';
    insights.push(`A meta do período já foi atingida (${params.metrics.completionPercent.toFixed(1)}%).`);
    recommendations.push('Rever o pipeline aberto para antecipar metas do próximo período e garantir o recebimento dos valores pendentes.');
  } else if (projectedRevenueEstimate >= params.metrics.totalGoalAmount && params.metrics.totalGoalAmount > 0) {
    status = 'on_track';
    insights.push(`Mantendo o ritmo atual e a conversão estimada do pipeline, a previsão (${projectedRevenueEstimate.toLocaleString('pt-PT')} ${params.currencySymbol}) cobre a meta.`);
    recommendations.push('Priorizar oportunidades em fase de Proposta e Negociação para converter o pipeline em receita recebida.');
  } else {
    status = 'at_risk';
    const gap = roundMoney(Math.max(0, params.metrics.totalGoalAmount - projectedRevenueEstimate));
    insights.push(
      `Com ${params.metrics.completionPercent.toFixed(1)}% da meta atingida, existe risco estimado de défice de ${gap.toLocaleString('pt-PT')} ${params.currencySymbol} mantendo o ritmo atual.`,
    );
    recommendations.push('Aumentar o acompanhamento das oportunidades comerciais em negociação e focar nos leads com maior valor estimado.');
  }

  for (const branch of params.branchRanking.filter((b) => b.goalAmount > 0 && b.completionPercent < 75).slice(0, 3)) {
    insights.push(
      `A filial "${branch.unitName}" atingiu ${branch.completionPercent.toFixed(1)}% da meta definida.`,
    );
    recommendations.push(
      `Reforçar a cadência de follow-ups e visitas comerciais na filial "${branch.unitName}".`,
    );
  }

  if (params.metrics.overdueRevenue > 0) {
    insights.push(
      `Existem ${params.metrics.overdueRevenue.toLocaleString('pt-PT')} ${params.currencySymbol} vencidos pendentes de recebimento.`,
    );
    recommendations.push('Acionar cobrança preventiva para reduzir a diferença entre faturado e recebido.');
  }

  return {
    projectedRevenueEstimate,
    confirmedReceivedRevenue: confirmedReceived,
    confirmedClosedRevenue: confirmedClosed,
    weightedPipelineEstimate,
    daysElapsed,
    daysTotal,
    runRateDaily: roundMoney(runRateDaily),
    status,
    assumptions,
    insights,
    recommendations,
    generatedAt: Date.now(),
  };
}
