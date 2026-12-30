export type GoalKind = 'financial' | 'commercial';

export type GoalScopeType =
  | 'organization'
  | 'company'
  | 'branch'
  | 'department'
  | 'team'
  | 'individual';

export type GoalPeriodicity =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'annual'
  | 'custom';

export type GoalStatus =
  | 'planned'
  | 'active'
  | 'completed'
  | 'suspended'
  | 'cancelled';

export interface SalesGoal {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  goalKind: GoalKind;
  scopeType: GoalScopeType;
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  ownerUserId?: string | null;
  targetAmount: number;
  targetDealsCount?: number | null;
  currencyCode: string;
  periodicity: GoalPeriodicity;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  trackingIndicators: string[];
  status: GoalStatus;
  archivedAt?: number | null;
  createdBy?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface GoalHistoryEntry {
  id: string;
  organizationId: string;
  goalId: string;
  changedBy?: string | null;
  action: 'created' | 'updated' | 'archived' | 'status_changed';
  previousValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  createdAt: number;
}

export type RevenuePaymentStatus =
  | 'opportunity'
  | 'closed'
  | 'invoiced'
  | 'partial'
  | 'paid'
  | 'pending'
  | 'overdue'
  | 'cancelled'
  | 'refunded';

export interface CommercialRevenue {
  id: string;
  organizationId: string;
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  leadId?: string | null;
  clientId?: string | null;
  sellerUserId?: string | null;
  title: string;
  referenceCode?: string | null;
  idempotencyKey: string;
  productName?: string | null;
  opportunityAmount: number;
  closedAmount: number;
  invoicedAmount: number;
  receivedAmount: number;
  pendingAmount: number;
  currencyCode: string;
  saleDate: string; // YYYY-MM-DD
  dueDate?: string | null;
  paidDate?: string | null;
  paymentStatus: RevenuePaymentStatus;
  paymentMethod?: string | null;
  isFiscalInvoice: boolean;
  notes?: string | null;
  createdBy?: string | null;
  createdAt: number;
  updatedAt: number;
}

export type CommissionScopeType =
  | 'organization'
  | 'company'
  | 'branch'
  | 'team'
  | 'individual'
  | 'product';

export type CommissionRuleType = 'percentage' | 'fixed_per_sale' | 'goal_bonus';

export type CommissionTriggerBasis = 'closed' | 'received';

export type CommissionEntryStatus =
  | 'projected'
  | 'approved'
  | 'paid'
  | 'pending'
  | 'cancelled';

export interface CommissionRule {
  id: string;
  organizationId: string;
  name: string;
  scopeType: CommissionScopeType;
  ruleType: CommissionRuleType;
  triggerBasis: CommissionTriggerBasis;
  ratePercent: number;
  fixedAmount: number;
  minGoalPercent: number;
  currencyCode: string;
  companyId?: string | null;
  branchId?: string | null;
  teamId?: string | null;
  sellerUserId?: string | null;
  productName?: string | null;
  isActive: boolean;
  createdBy?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CommissionEntry {
  id: string;
  organizationId: string;
  ruleId?: string | null;
  revenueId?: string | null;
  goalId?: string | null;
  sellerUserId: string;
  companyId?: string | null;
  branchId?: string | null;
  baseAmount: number;
  commissionAmount: number;
  currencyCode: string;
  basisType: 'closed' | 'received' | 'goal_bonus';
  status: CommissionEntryStatus;
  approvedBy?: string | null;
  approvedAt?: number | null;
  paidBy?: string | null;
  paidAt?: number | null;
  notes?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface GoalAlertPreference {
  id: string;
  organizationId: string;
  userId?: string | null;
  nearGoalThresholdPct: number;
  atRiskThresholdPct: number;
  daysBeforeEndAlert: number;
  notifyNearGoal: boolean;
  notifyExceeded: boolean;
  notifyAtRisk: boolean;
  notifySellerStalled: boolean;
  notifyBranchBelow: boolean;
  notifyPaymentOverdue: boolean;
  notifyCommissionApproved: boolean;
  notifyPeriodEnding: boolean;
  updatedAt: number;
}

export interface GoalsDashboardFilter {
  periodStart: string;
  periodEnd: string;
  companyId: string;
  branchId: string;
  departmentId: string;
  teamId: string;
  sellerUserId: string;
  ownerUserId: string;
}

export interface GoalsDashboardMetrics {
  totalGoalAmount: number;
  realizedRevenue: number;
  receivedRevenue: number;
  pendingRevenue: number;
  overdueRevenue: number;
  cancelledOrRefundedRevenue: number;
  opportunityPipelineAmount: number;
  invoicedCommercialAmount: number;
  remainingAmount: number;
  completionPercent: number;
  dailyTarget: number;
  weeklyTarget: number;
  monthlyTarget: number;
  quarterlyTarget: number;
  annualTarget: number;
  closedDealsCount: number;
  totalLeadsCount: number;
  conversionRatePercent: number;
  commissionProjected: number;
  commissionApproved: number;
  commissionPaid: number;
  commissionPending: number;
  deduplicatedRevenueCount: number;
}

export interface UnitPerformanceRow {
  unitId: string;
  unitName: string;
  companyId?: string | null;
  companyName?: string;
  isHeadquarters?: boolean;
  goalAmount: number;
  realizedAmount: number;
  receivedAmount: number;
  pendingAmount: number;
  overdueAmount: number;
  completionPercent: number;
  closedDeals: number;
  rank: number;
}

export interface SellerPerformanceRow {
  userId: string;
  displayName: string;
  goalAmount: number;
  salesDoneAmount: number;
  billedAmount: number;
  receivedAmount: number;
  completionPercent: number;
  closedDeals: number;
  totalOpportunities: number;
  conversionRatePercent: number;
  rank: number;
}

export type GoalAlertKind =
  | 'near_goal'
  | 'exceeded'
  | 'at_risk'
  | 'seller_stalled'
  | 'branch_below_target'
  | 'payment_overdue'
  | 'commission_approved'
  | 'period_ending';

export interface ComputedGoalAlert {
  id: string;
  kind: GoalAlertKind;
  severity: 'info' | 'warning' | 'critical' | 'success';
  title: string;
  message: string;
  entityId?: string;
}

export interface GoalAiForecast {
  projectedRevenueEstimate: number;
  confirmedReceivedRevenue: number;
  confirmedClosedRevenue: number;
  weightedPipelineEstimate: number;
  daysElapsed: number;
  daysTotal: number;
  runRateDaily: number;
  status: 'on_track' | 'at_risk' | 'exceeded' | 'insufficient_data';
  assumptions: string[];
  insights: string[];
  recommendations: string[];
  generatedAt: number;
}
