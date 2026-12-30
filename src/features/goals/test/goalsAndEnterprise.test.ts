import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEvidenceBasedForecast,
  calculateCommissionForRule,
  computeBranchPerformanceRanking,
  computeGoalsDashboardMetrics,
  deduplicateRevenues,
  generateGoalAlerts,
  validateGoalInput,
} from '../../../server/goals/goalsCalculator.js';
import { handleGetPortalOverview } from '../../../server/goals/goalsRouter.js';
import type { Lead } from '../../../types/crm.js';
import type { Branch, Company } from '../../../types/enterprise.js';
import type { CommercialRevenue, CommissionRule, SalesGoal } from '../../../types/goals.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';

function makeGoal(overrides: Partial<SalesGoal> = {}): SalesGoal {
  return {
    id: 'goal-1',
    organizationId: ORG_ID,
    name: 'Meta Mensal Geral',
    description: '',
    goalKind: 'financial',
    scopeType: 'organization',
    targetAmount: 1_000_000,
    currencyCode: 'AOA',
    periodicity: 'monthly',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    trackingIndicators: [],
    status: 'active',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

function makeRev(overrides: Partial<CommercialRevenue> = {}): CommercialRevenue {
  return {
    id: 'rev-1',
    organizationId: ORG_ID,
    title: 'Contrato A',
    idempotencyKey: 'key-1',
    opportunityAmount: 0,
    closedAmount: 200_000,
    invoicedAmount: 200_000,
    receivedAmount: 150_000,
    pendingAmount: 50_000,
    currencyCode: 'AOA',
    saleDate: '2026-12-10',
    paymentStatus: 'partial',
    isFiscalInvoice: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

test('validateGoalInput rejeita valores negativos e datas inválidas', () => {
  const neg = validateGoalInput({
    name: 'Meta Inválida',
    targetAmount: -100,
    startDate: '2026-12-01',
    endDate: '2026-12-31',
  });
  assert.equal(neg.ok, false);

  const badDates = validateGoalInput({
    name: 'Meta Datas',
    targetAmount: 1000,
    startDate: '2026-12-31',
    endDate: '2026-12-01',
  });
  assert.equal(badDates.ok, false);

  const valid = validateGoalInput({
    name: 'Meta Válida',
    targetAmount: 500_000,
    startDate: '2026-12-01',
    endDate: '2026-12-31',
  });
  assert.equal(valid.ok, true);
});

test('deduplicateRevenues elimina duplicados por organizationId + idempotencyKey', () => {
  const r1 = makeRev({ id: 'r1', idempotencyKey: 'dup-1', closedAmount: 100_000 });
  const r2 = makeRev({ id: 'r2', idempotencyKey: 'dup-1', closedAmount: 100_000 });
  const r3 = makeRev({ id: 'r3', idempotencyKey: 'unique-2', closedAmount: 50_000 });

  const deduped = deduplicateRevenues([r1, r2, r3]);
  assert.equal(deduped.length, 2);
});

test('computeGoalsDashboardMetrics separa rigorosamente oportunidade, fechado, recebido, pendente, vencido e cancelado', () => {
  const goal = makeGoal({ targetAmount: 1_000_000 });
  const revenues: CommercialRevenue[] = [
    makeRev({ id: 'opp', idempotencyKey: 'k-opp', paymentStatus: 'opportunity', opportunityAmount: 400_000, closedAmount: 0, invoicedAmount: 0, receivedAmount: 0, pendingAmount: 0 }),
    makeRev({ id: 'paid', idempotencyKey: 'k-paid', paymentStatus: 'paid', closedAmount: 300_000, invoicedAmount: 300_000, receivedAmount: 300_000, pendingAmount: 0 }),
    makeRev({ id: 'overdue', idempotencyKey: 'k-over', paymentStatus: 'overdue', closedAmount: 200_000, invoicedAmount: 200_000, receivedAmount: 50_000, pendingAmount: 150_000, dueDate: '2026-12-05' }),
    makeRev({ id: 'cancel', idempotencyKey: 'k-can', paymentStatus: 'cancelled', closedAmount: 100_000, invoicedAmount: 100_000, receivedAmount: 0, pendingAmount: 0 }),
    // Duplicado intencional com mesma idempotencyKey
    makeRev({ id: 'paid-dup', idempotencyKey: 'k-paid', paymentStatus: 'paid', closedAmount: 300_000, invoicedAmount: 300_000, receivedAmount: 300_000, pendingAmount: 0 }),
  ];

  const leads: Lead[] = [
    {
      id: 'lead-open',
      name: 'Lead Aberto',
      contact: 'Ana',
      phone: '923000000',
      product: 'CRM',
      stage: 'Proposta',
      source: 'Visita',
      estimatedValue: 250_000,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      events: [],
      next: null,
    },
  ];

  const metrics = computeGoalsDashboardMetrics({
    goals: [goal],
    revenues,
    leads,
    commissions: [],
    todayStr: '2026-12-20',
  });

  assert.equal(metrics.totalGoalAmount, 1_000_000);
  assert.equal(metrics.realizedRevenue, 500_000); // 300k + 200k (sem opp, sem cancelado, sem duplicado)
  assert.equal(metrics.receivedRevenue, 350_000); // 300k + 50k
  assert.equal(metrics.pendingRevenue, 150_000);
  assert.equal(metrics.overdueRevenue, 150_000);
  assert.equal(metrics.cancelledOrRefundedRevenue, 100_000);
  assert.equal(metrics.opportunityPipelineAmount, 650_000); // 400k + 250k
  assert.equal(metrics.completionPercent, 50);
  assert.equal(metrics.remainingAmount, 500_000);
  assert.ok(metrics.dailyTarget > 0);
  assert.ok(metrics.weeklyTarget > 0);
  assert.ok(metrics.monthlyTarget > 0);
  assert.ok(metrics.quarterlyTarget > 0);
  assert.ok(metrics.annualTarget > 0);
});

test('computeBranchPerformanceRanking consolida filiais sem dupla contagem', () => {
  const companies: Company[] = [
    { id: 'c1', organizationId: ORG_ID, name: 'Grupo Alpha', country: 'Angola', isPrimary: true, status: 'active', createdAt: 1, updatedAt: 1 },
  ];
  const branches: Branch[] = [
    { id: 'b1', organizationId: ORG_ID, companyId: 'c1', name: 'Luanda', isHeadquarters: true, country: 'Angola', status: 'active', createdAt: 1, updatedAt: 1 },
    { id: 'b2', organizationId: ORG_ID, companyId: 'c1', name: 'Benguela', isHeadquarters: false, country: 'Angola', status: 'active', createdAt: 1, updatedAt: 1 },
  ];
  const goals = [
    makeGoal({ id: 'gb1', scopeType: 'branch', branchId: 'b1', targetAmount: 500_000 }),
    makeGoal({ id: 'gb2', scopeType: 'branch', branchId: 'b2', targetAmount: 200_000 }),
  ];
  const revenues = [
    makeRev({ id: 'rb1', idempotencyKey: 'rb1', branchId: 'b1', closedAmount: 400_000, receivedAmount: 400_000, pendingAmount: 0, paymentStatus: 'paid' }),
    makeRev({ id: 'rb1-dup', idempotencyKey: 'rb1', branchId: 'b1', closedAmount: 400_000, receivedAmount: 400_000, pendingAmount: 0, paymentStatus: 'paid' }),
    makeRev({ id: 'rb2', idempotencyKey: 'rb2', branchId: 'b2', closedAmount: 250_000, receivedAmount: 250_000, pendingAmount: 0, paymentStatus: 'paid' }),
  ];

  const ranking = computeBranchPerformanceRanking({ companies, branches, goals, revenues, leads: [] });
  assert.equal(ranking[0].unitName, 'Benguela'); // 125%
  assert.equal(ranking[0].rank, 1);
  assert.equal(ranking[1].unitName, 'Luanda'); // 80% sem duplicar
  assert.equal(ranking[1].realizedAmount, 400_000);
});

test('calculateCommissionForRule suporta percentage, fixed_per_sale e goal_bonus com bases closed e received', () => {
  const rev = makeRev({
    closedAmount: 500_000,
    receivedAmount: 200_000,
    pendingAmount: 300_000,
    paymentStatus: 'partial',
    sellerUserId: 'u1',
  });

  const pctReceived: CommissionRule = {
    id: 'ru1',
    organizationId: ORG_ID,
    name: '10% recebido',
    scopeType: 'organization',
    ruleType: 'percentage',
    triggerBasis: 'received',
    ratePercent: 10,
    fixedAmount: 0,
    minGoalPercent: 0,
    currencyCode: 'AOA',
    isActive: true,
    createdAt: 1,
    updatedAt: 1,
  };
  const res1 = calculateCommissionForRule({ rule: pctReceived, revenue: rev });
  assert.equal(res1.eligible, true);
  assert.equal(res1.commissionAmount, 20_000);

  const fixedClosed: CommissionRule = {
    ...pctReceived,
    id: 'ru2',
    ruleType: 'fixed_per_sale',
    triggerBasis: 'closed',
    fixedAmount: 15_000,
  };
  const res2 = calculateCommissionForRule({ rule: fixedClosed, revenue: rev });
  assert.equal(res2.eligible, true);
  assert.equal(res2.commissionAmount, 15_000);

  const bonusNotReached: CommissionRule = {
    ...pctReceived,
    id: 'ru3',
    ruleType: 'goal_bonus',
    fixedAmount: 50_000,
    minGoalPercent: 100,
  };
  assert.equal(
    calculateCommissionForRule({ rule: bonusNotReached, revenue: rev, goalCompletionPercent: 80 }).eligible,
    false,
  );
  assert.equal(
    calculateCommissionForRule({ rule: bonusNotReached, revenue: rev, goalCompletionPercent: 105 }).commissionAmount,
    50_000,
  );
});

test('generateGoalAlerts e buildEvidenceBasedForecast produzem alertas e separam confirmado de estimado', () => {
  const metrics = computeGoalsDashboardMetrics({
    goals: [makeGoal({ targetAmount: 1_000_000 })],
    revenues: [
      makeRev({
        closedAmount: 900_000,
        receivedAmount: 700_000,
        pendingAmount: 200_000,
        paymentStatus: 'overdue',
        dueDate: '2026-12-01',
      }),
    ],
    leads: [],
    commissions: [],
    todayStr: '2026-12-20',
  });

  const alerts = generateGoalAlerts({
    metrics,
    goals: [makeGoal({ targetAmount: 1_000_000 })],
    branchRanking: [],
    sellerRanking: [],
    commissions: [],
    todayStr: '2026-12-20',
  });
  assert.ok(alerts.some((a) => a.kind === 'near_goal'));
  assert.ok(alerts.some((a) => a.kind === 'payment_overdue'));

  const forecast = buildEvidenceBasedForecast({
    metrics,
    branchRanking: [],
    sellerRanking: [],
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
    currencySymbol: 'Kz',
  });
  assert.equal(forecast.confirmedReceivedRevenue, 700_000);
  assert.equal(forecast.confirmedClosedRevenue, 900_000);
  assert.ok(forecast.assumptions.length > 0);
});

test('handleGetPortalOverview bloqueia utilizador sem permissão superadmin (HTTP 403)', async () => {
  const res = await handleGetPortalOverview(
    { organizationId: ORG_ID, userId: '22222222-2222-4222-8222-222222222222' },
    {
      overrideAuthMode: 'isolated-test',
    },
  );
  assert.equal(res.status, 403);
});
