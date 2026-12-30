import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { isBootstrapOwner } from '../../features/admin/bootstrapOwner.js';
import type { ApiResponseShape, RouterRuntimeOptions } from '../ai/httpRouter.js';
import { OLHAR_AGENTS } from '../ai/agents/definitions.js';
import {
  getSupabaseServerConfig,
  redactSensitiveText,
  verifyServerRequestAuth,
} from '../auth/authMiddleware.js';
import { getActiveServerProviderInfo } from '../providers/aiProvider.js';
import {
  buildEvidenceBasedForecast,
  calculateCommissionForRule,
  computeBranchPerformanceRanking,
  computeGoalsDashboardMetrics,
  computeSellerPerformanceRanking,
  computeTeamPerformanceRanking,
  DEFAULT_ALERT_PREFERENCES,
  generateGoalAlerts,
  validateGoalInput,
} from './goalsCalculator.js';
import type { Lead, OrganizationMemberRecord } from '../../types/crm.js';
import type { Branch, Company, Department, SalesTeam } from '../../types/enterprise.js';
import type {
  CommercialRevenue,
  CommissionEntry,
  CommissionRule,
  GoalAlertPreference,
  SalesGoal,
} from '../../types/goals.js';

function createScopedSupabaseClient(userJwt?: string): SupabaseClient | null {
  const cfg = getSupabaseServerConfig();
  if (!cfg || !userJwt) return null;
  return createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${userJwt}` } },
  });
}

function isMissingRelation(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(err.message || '')
  );
}

const goalInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2, 'Nome da meta obrigatório.').max(160),
  description: z.string().max(1000).default(''),
  goalKind: z.enum(['financial', 'commercial']).default('financial'),
  scopeType: z.enum(['organization', 'company', 'branch', 'department', 'team', 'individual']),
  companyId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  teamId: z.string().uuid().nullable().optional(),
  ownerUserId: z.string().uuid().nullable().optional(),
  targetAmount: z.number().nonnegative('O valor da meta não pode ser negativo.'),
  targetDealsCount: z.number().int().nonnegative().nullable().optional(),
  currencyCode: z.string().min(2).max(8).default('AOA'),
  periodicity: z.enum(['daily', 'weekly', 'monthly', 'quarterly', 'annual', 'custom']).default('monthly'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de início inválida (YYYY-MM-DD).'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de encerramento inválida (YYYY-MM-DD).'),
  trackingIndicators: z.array(z.string().max(80)).default([]),
  status: z.enum(['planned', 'active', 'completed', 'suspended', 'cancelled']).default('active'),
});

const revenueInputSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(2).max(160),
  referenceCode: z.string().max(80).nullable().optional(),
  idempotencyKey: z.string().min(4).max(160),
  companyId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  teamId: z.string().uuid().nullable().optional(),
  leadId: z.string().nullable().optional(),
  clientId: z.string().nullable().optional(),
  sellerUserId: z.string().uuid().nullable().optional(),
  productName: z.string().max(120).nullable().optional(),
  opportunityAmount: z.number().nonnegative().default(0),
  closedAmount: z.number().nonnegative().default(0),
  invoicedAmount: z.number().nonnegative().default(0),
  receivedAmount: z.number().nonnegative().default(0),
  pendingAmount: z.number().nonnegative().default(0),
  currencyCode: z.string().min(2).max(8).default('AOA'),
  saleDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  paymentStatus: z.enum([
    'opportunity',
    'closed',
    'invoiced',
    'partial',
    'paid',
    'pending',
    'overdue',
    'cancelled',
    'refunded',
  ]),
  paymentMethod: z.string().max(60).nullable().optional(),
  isFiscalInvoice: z.boolean().default(false),
  notes: z.string().max(1000).nullable().optional(),
});

const commissionRuleSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(160),
  scopeType: z.enum(['organization', 'company', 'branch', 'team', 'individual', 'product']),
  ruleType: z.enum(['percentage', 'fixed_per_sale', 'goal_bonus']),
  triggerBasis: z.enum(['closed', 'received']).default('received'),
  ratePercent: z.number().min(0).max(100).default(0),
  fixedAmount: z.number().nonnegative().default(0),
  minGoalPercent: z.number().nonnegative().default(100),
  currencyCode: z.string().min(2).max(8).default('AOA'),
  companyId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  teamId: z.string().uuid().nullable().optional(),
  sellerUserId: z.string().uuid().nullable().optional(),
  productName: z.string().max(120).nullable().optional(),
  isActive: z.boolean().default(true),
});

const goalsActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('upsert_goal'), organizationId: z.string().min(1), goal: goalInputSchema }),
  z.object({ action: z.literal('archive_goal'), organizationId: z.string().min(1), goalId: z.string().uuid() }),
  z.object({ action: z.literal('upsert_revenue'), organizationId: z.string().min(1), revenue: revenueInputSchema }),
  z.object({ action: z.literal('upsert_commission_rule'), organizationId: z.string().min(1), rule: commissionRuleSchema }),
  z.object({ action: z.literal('sync_commissions'), organizationId: z.string().min(1) }),
  z.object({
    action: z.literal('update_commission_status'),
    organizationId: z.string().min(1),
    entryId: z.string().uuid(),
    status: z.enum(['approved', 'paid', 'cancelled']),
    notes: z.string().max(500).optional(),
  }),
]);

export async function handleGetGoalsState(
  query: {
    organizationId?: string;
    userId?: string;
    periodStart?: string;
    periodEnd?: string;
    companyId?: string;
    branchId?: string;
    departmentId?: string;
    teamId?: string;
    sellerUserId?: string;
  },
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: query.organizationId,
    requestedUserId: query.userId,
    overrideMode: options?.overrideAuthMode,
    jwtVerifier: options?.jwtVerifier,
    repositoryFactory: options?.repositoryFactory,
    fallbackTestRepo: options?.fallbackTestRepo,
  });

  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const orgId = auth.context.organizationId;
  const client = createScopedSupabaseClient(auth.context.userJwt);

  if (!client) {
    return {
      status: 200,
      body: {
        schemaReady: false,
        organizationId: orgId,
        warning:
          'Persistência Supabase não configurada neste ambiente servidor. Execute a migration 0011 e configure SUPABASE_URL / SUPABASE_ANON_KEY.',
        goals: [],
        revenues: [],
        commissionRules: [],
        commissions: [],
        companies: [],
        branches: [],
        departments: [],
        teams: [],
        members: [],
        alerts: [],
        branchRanking: [],
        teamRanking: [],
        sellerRanking: [],
        metrics: computeGoalsDashboardMetrics({ goals: [], revenues: [], leads: [], commissions: [] }),
        forecast: buildEvidenceBasedForecast({
          metrics: computeGoalsDashboardMetrics({ goals: [], revenues: [], leads: [], commissions: [] }),
          branchRanking: [],
          sellerRanking: [],
          periodStart: query.periodStart || new Date().toISOString().slice(0, 7) + '-01',
          periodEnd: query.periodEnd || new Date().toISOString().slice(0, 10),
          currencySymbol: 'Kz',
        }),
      },
    };
  }

  try {
    const [goalsRes, revsRes, rulesRes, entriesRes, compRes, brRes, depRes, tmRes, memRes, leadsRes, prefsRes] =
      await Promise.all([
        client.from('sales_goals').select('*').eq('organization_id', orgId).order('created_at', { ascending: false }),
        client.from('commercial_revenues').select('*').eq('organization_id', orgId).order('sale_date', { ascending: false }),
        client.from('commission_rules').select('*').eq('organization_id', orgId).order('created_at', { ascending: false }),
        client.from('commission_entries').select('*').eq('organization_id', orgId).order('created_at', { ascending: false }),
        client.from('companies').select('*').eq('organization_id', orgId),
        client.from('branches').select('*').eq('organization_id', orgId),
        client.from('departments').select('*').eq('organization_id', orgId),
        client.from('sales_teams').select('*').eq('organization_id', orgId),
        client.from('organization_members').select('*').eq('organization_id', orgId).eq('status', 'active'),
        client.from('leads').select('*').eq('organization_id', orgId),
        client.from('goal_alert_preferences').select('*').eq('organization_id', orgId).maybeSingle(),
      ]);

    const firstMissing = [goalsRes.error, revsRes.error, rulesRes.error, entriesRes.error].find(isMissingRelation);
    if (firstMissing) {
      return {
        status: 200,
        body: {
          schemaReady: false,
          organizationId: orgId,
          warning: 'As tabelas da migration 0011 (Metas e Faturamento) ainda não existem no Supabase remoto.',
          goals: [],
          revenues: [],
          commissionRules: [],
          commissions: [],
          companies: [],
          branches: [],
          departments: [],
          teams: [],
          members: [],
          alerts: [],
          branchRanking: [],
          teamRanking: [],
          sellerRanking: [],
          metrics: computeGoalsDashboardMetrics({ goals: [], revenues: [], leads: [], commissions: [] }),
          forecast: null,
        },
      };
    }

    const goals: SalesGoal[] = (goalsRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      name: String(r.name),
      description: String(r.description || ''),
      goalKind: r.goal_kind as SalesGoal['goalKind'],
      scopeType: r.scope_type as SalesGoal['scopeType'],
      companyId: (r.company_id as string) || null,
      branchId: (r.branch_id as string) || null,
      departmentId: (r.department_id as string) || null,
      teamId: (r.team_id as string) || null,
      ownerUserId: (r.owner_user_id as string) || null,
      targetAmount: Number(r.target_amount || 0),
      targetDealsCount: r.target_deals_count === null ? null : Number(r.target_deals_count),
      currencyCode: String(r.currency_code || 'AOA'),
      periodicity: r.periodicity as SalesGoal['periodicity'],
      startDate: String(r.start_date),
      endDate: String(r.end_date),
      trackingIndicators: Array.isArray(r.tracking_indicators) ? (r.tracking_indicators as string[]) : [],
      status: r.status as SalesGoal['status'],
      archivedAt: r.archived_at ? new Date(String(r.archived_at)).getTime() : null,
      createdBy: (r.created_by as string) || null,
      createdAt: new Date(String(r.created_at)).getTime(),
      updatedAt: new Date(String(r.updated_at)).getTime(),
    }));

    const revenues: CommercialRevenue[] = (revsRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      companyId: (r.company_id as string) || null,
      branchId: (r.branch_id as string) || null,
      departmentId: (r.department_id as string) || null,
      teamId: (r.team_id as string) || null,
      leadId: (r.lead_id as string) || null,
      clientId: (r.client_id as string) || null,
      sellerUserId: (r.seller_user_id as string) || null,
      title: String(r.title),
      referenceCode: (r.reference_code as string) || null,
      idempotencyKey: String(r.idempotency_key),
      productName: (r.product_name as string) || null,
      opportunityAmount: Number(r.opportunity_amount || 0),
      closedAmount: Number(r.closed_amount || 0),
      invoicedAmount: Number(r.invoiced_amount || 0),
      receivedAmount: Number(r.received_amount || 0),
      pendingAmount: Number(r.pending_amount || 0),
      currencyCode: String(r.currency_code || 'AOA'),
      saleDate: String(r.sale_date),
      dueDate: (r.due_date as string) || null,
      paidDate: (r.paid_date as string) || null,
      paymentStatus: r.payment_status as CommercialRevenue['paymentStatus'],
      paymentMethod: (r.payment_method as string) || null,
      isFiscalInvoice: Boolean(r.is_fiscal_invoice),
      notes: (r.notes as string) || null,
      createdBy: (r.created_by as string) || null,
      createdAt: new Date(String(r.created_at)).getTime(),
      updatedAt: new Date(String(r.updated_at)).getTime(),
    }));

    const commissionRules: CommissionRule[] = (rulesRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      name: String(r.name),
      scopeType: r.scope_type as CommissionRule['scopeType'],
      ruleType: r.rule_type as CommissionRule['ruleType'],
      triggerBasis: r.trigger_basis as CommissionRule['triggerBasis'],
      ratePercent: Number(r.rate_percent || 0),
      fixedAmount: Number(r.fixed_amount || 0),
      minGoalPercent: Number(r.min_goal_percent || 100),
      currencyCode: String(r.currency_code || 'AOA'),
      companyId: (r.company_id as string) || null,
      branchId: (r.branch_id as string) || null,
      teamId: (r.team_id as string) || null,
      sellerUserId: (r.seller_user_id as string) || null,
      productName: (r.product_name as string) || null,
      isActive: Boolean(r.is_active),
      createdBy: (r.created_by as string) || null,
      createdAt: new Date(String(r.created_at)).getTime(),
      updatedAt: new Date(String(r.updated_at)).getTime(),
    }));

    const commissions: CommissionEntry[] = (entriesRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      ruleId: (r.rule_id as string) || null,
      revenueId: (r.revenue_id as string) || null,
      goalId: (r.goal_id as string) || null,
      sellerUserId: String(r.seller_user_id),
      companyId: (r.company_id as string) || null,
      branchId: (r.branch_id as string) || null,
      baseAmount: Number(r.base_amount || 0),
      commissionAmount: Number(r.commission_amount || 0),
      currencyCode: String(r.currency_code || 'AOA'),
      basisType: r.basis_type as CommissionEntry['basisType'],
      status: r.status as CommissionEntry['status'],
      approvedBy: (r.approved_by as string) || null,
      approvedAt: r.approved_at ? new Date(String(r.approved_at)).getTime() : null,
      paidBy: (r.paid_by as string) || null,
      paidAt: r.paid_at ? new Date(String(r.paid_at)).getTime() : null,
      notes: (r.notes as string) || null,
      createdAt: new Date(String(r.created_at)).getTime(),
      updatedAt: new Date(String(r.updated_at)).getTime(),
    }));

    const companies: Company[] = (compRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      name: String(r.name),
      country: String(r.country || 'Angola'),
      isPrimary: Boolean(r.is_primary),
      status: (r.status as Company['status']) || 'active',
      createdAt: new Date(String(r.created_at)).getTime(),
      updatedAt: new Date(String(r.updated_at)).getTime(),
    }));

    const branches: Branch[] = (brRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      companyId: String(r.company_id),
      code: (r.code as string) || undefined,
      name: String(r.name),
      isHeadquarters: Boolean(r.is_headquarters),
      city: (r.city as string) || undefined,
      country: String(r.country || 'Angola'),
      status: (r.status as Branch['status']) || 'active',
      createdAt: new Date(String(r.created_at)).getTime(),
      updatedAt: new Date(String(r.updated_at)).getTime(),
    }));

    const departments: Department[] = (depRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      companyId: (r.company_id as string) || null,
      branchId: (r.branch_id as string) || null,
      name: String(r.name),
      description: String(r.description || ''),
      status: (r.status as Department['status']) || 'active',
      createdAt: new Date(String(r.created_at)).getTime(),
      updatedAt: new Date(String(r.updated_at)).getTime(),
    }));

    const teams: SalesTeam[] = (tmRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      companyId: (r.company_id as string) || null,
      branchId: (r.branch_id as string) || null,
      departmentId: (r.department_id as string) || null,
      name: String(r.name),
      description: String(r.description || ''),
      status: (r.status as SalesTeam['status']) || 'active',
      createdAt: new Date(String(r.created_at)).getTime(),
      updatedAt: new Date(String(r.updated_at)).getTime(),
    }));

    const members: OrganizationMemberRecord[] = (memRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      userId: String(r.user_id),
      role: r.role as OrganizationMemberRecord['role'],
      status: r.status as OrganizationMemberRecord['status'],
      displayName: String(r.display_name || 'Membro'),
      joinedAt: new Date(String(r.created_at)).getTime(),
    }));

    const leads: Lead[] = (leadsRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      companyId: (r.company_id as string) || null,
      branchId: (r.branch_id as string) || null,
      departmentId: (r.department_id as string) || null,
      teamId: (r.team_id as string) || null,
      assignedTo: (r.assigned_to as string) || null,
      name: String(r.name),
      contact: String(r.contact || ''),
      phone: String(r.phone || ''),
      product: String(r.product || ''),
      stage: r.stage as Lead['stage'],
      source: String(r.source || ''),
      estimatedValue: r.estimated_value === null ? undefined : Number(r.estimated_value),
      createdAt: Number(r.created_at || Date.now()),
      updatedAt: Number(r.updated_at || Date.now()),
      events: [],
      next: null,
    }));

    const rawPrefs = prefsRes.data as Record<string, unknown> | null;
    const preferences: Partial<GoalAlertPreference> = rawPrefs
      ? {
          nearGoalThresholdPct: Number(rawPrefs.near_goal_threshold_pct ?? DEFAULT_ALERT_PREFERENCES.nearGoalThresholdPct),
          atRiskThresholdPct: Number(rawPrefs.at_risk_threshold_pct ?? DEFAULT_ALERT_PREFERENCES.atRiskThresholdPct),
          daysBeforeEndAlert: Number(rawPrefs.days_before_end_alert ?? DEFAULT_ALERT_PREFERENCES.daysBeforeEndAlert),
          notifyNearGoal: Boolean(rawPrefs.notify_near_goal ?? true),
          notifyExceeded: Boolean(rawPrefs.notify_exceeded ?? true),
          notifyAtRisk: Boolean(rawPrefs.notify_at_risk ?? true),
          notifySellerStalled: Boolean(rawPrefs.notify_seller_stalled ?? true),
          notifyBranchBelow: Boolean(rawPrefs.notify_branch_below ?? true),
          notifyPaymentOverdue: Boolean(rawPrefs.notify_payment_overdue ?? true),
          notifyCommissionApproved: Boolean(rawPrefs.notify_commission_approved ?? true),
          notifyPeriodEnding: Boolean(rawPrefs.notify_period_ending ?? true),
        }
      : DEFAULT_ALERT_PREFERENCES;

    const metrics = computeGoalsDashboardMetrics({
      goals,
      revenues,
      leads,
      commissions,
      filter: query,
    });
    const branchRanking = computeBranchPerformanceRanking({
      companies,
      branches,
      goals,
      revenues,
      leads,
    });
    const teamRanking = computeTeamPerformanceRanking({
      teams,
      goals,
      revenues,
      leads,
    });
    const sellerRanking = computeSellerPerformanceRanking({
      members,
      goals,
      revenues,
      leads,
    });
    const alerts = generateGoalAlerts({
      metrics,
      goals,
      branchRanking,
      sellerRanking,
      commissions,
      preferences,
    });

    const periodStart =
      query.periodStart || `${new Date().toISOString().slice(0, 7)}-01`;
    const now = new Date();
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0)
      .toISOString()
      .slice(0, 10);
    const forecast = buildEvidenceBasedForecast({
      metrics,
      branchRanking,
      sellerRanking,
      periodStart,
      periodEnd: query.periodEnd || lastDay,
      currencySymbol: 'Kz',
    });

    return {
      status: 200,
      body: {
        schemaReady: true,
        organizationId: orgId,
        goals,
        revenues,
        commissionRules,
        commissions,
        companies,
        branches,
        departments,
        teams,
        members,
        preferences,
        metrics,
        branchRanking,
        teamRanking,
        sellerRanking,
        alerts,
        forecast,
      },
    };
  } catch (err) {
    return {
      status: 500,
      body: {
        error: redactSensitiveText(
          err instanceof Error ? err.message : 'Erro ao carregar Metas e Faturamento.',
        ),
      },
    };
  }
}

export async function handlePostGoalsAction(
  rawBody: unknown,
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const parsed = goalsActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message || 'Payload inválido.' },
    };
  }

  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: parsed.data.organizationId,
    overrideMode: options?.overrideAuthMode,
    jwtVerifier: options?.jwtVerifier,
    repositoryFactory: options?.repositoryFactory,
    fallbackTestRepo: options?.fallbackTestRepo,
  });

  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  if (auth.context.orgContext.role === 'viewer') {
    return { status: 403, body: { error: 'Utilizadores com papel viewer não têm permissão de escrita.' } };
  }

  const client = createScopedSupabaseClient(auth.context.userJwt);
  if (!client) {
    return {
      status: 503,
      body: {
        error: 'Supabase servidor não configurado ou sessão JWT ausente.',
        code: 'SUPABASE_UNAVAILABLE',
      },
    };
  }

  const orgId = auth.context.organizationId;
  const uid = auth.context.authenticatedUserId;

  try {
    switch (parsed.data.action) {
      case 'upsert_goal': {
        const g = parsed.data.goal;
        const v = validateGoalInput(g);
        if (!v.ok) return { status: 400, body: { error: v.error } };
        const row = {
          ...(g.id ? { id: g.id } : {}),
          organization_id: orgId,
          name: g.name,
          description: g.description,
          goal_kind: g.goalKind,
          scope_type: g.scopeType,
          company_id: g.companyId ?? null,
          branch_id: g.branchId ?? null,
          department_id: g.departmentId ?? null,
          team_id: g.teamId ?? null,
          owner_user_id: g.ownerUserId ?? null,
          target_amount: g.targetAmount,
          target_deals_count: g.targetDealsCount ?? null,
          currency_code: g.currencyCode,
          periodicity: g.periodicity,
          start_date: g.startDate,
          end_date: g.endDate,
          tracking_indicators: g.trackingIndicators,
          status: g.status,
          created_by: uid,
        };
        const { data, error } = await client.from('sales_goals').upsert(row).select().single();
        if (error) return { status: 400, body: { error: redactSensitiveText(error.message) } };
        return { status: 200, body: { ok: true, goal: data } };
      }

      case 'archive_goal': {
        const { error } = await client
          .from('sales_goals')
          .update({ archived_at: new Date().toISOString(), status: 'cancelled' })
          .eq('organization_id', orgId)
          .eq('id', parsed.data.goalId);
        if (error) return { status: 400, body: { error: redactSensitiveText(error.message) } };
        return { status: 200, body: { ok: true } };
      }

      case 'upsert_revenue': {
        const r = parsed.data.revenue;
        const row = {
          ...(r.id ? { id: r.id } : {}),
          organization_id: orgId,
          title: r.title,
          reference_code: r.referenceCode ?? null,
          idempotency_key: r.idempotencyKey,
          company_id: r.companyId ?? null,
          branch_id: r.branchId ?? null,
          department_id: r.departmentId ?? null,
          team_id: r.teamId ?? null,
          lead_id: r.leadId ?? null,
          client_id: r.clientId ?? null,
          seller_user_id: r.sellerUserId ?? uid,
          product_name: r.productName ?? null,
          opportunity_amount: r.opportunityAmount,
          closed_amount: r.closedAmount,
          invoiced_amount: r.invoicedAmount,
          received_amount: r.receivedAmount,
          pending_amount: r.pendingAmount,
          currency_code: r.currencyCode,
          sale_date: r.saleDate,
          due_date: r.dueDate ?? null,
          paid_date: r.paidDate ?? null,
          payment_status: r.paymentStatus,
          payment_method: r.paymentMethod ?? null,
          is_fiscal_invoice: r.isFiscalInvoice,
          notes: r.notes ?? null,
          created_by: uid,
        };
        const { data, error } = await client
          .from('commercial_revenues')
          .upsert(row, { onConflict: 'organization_id,idempotency_key' })
          .select()
          .single();
        if (error) return { status: 400, body: { error: redactSensitiveText(error.message) } };
        return { status: 200, body: { ok: true, revenue: data } };
      }

      case 'upsert_commission_rule': {
        if (auth.context.orgContext.role !== 'owner' && auth.context.orgContext.role !== 'admin' && auth.context.orgContext.role !== 'manager') {
          return { status: 403, body: { error: 'Apenas administradores ou gestores podem configurar regras de comissão.' } };
        }
        const ru = parsed.data.rule;
        const row = {
          ...(ru.id ? { id: ru.id } : {}),
          organization_id: orgId,
          name: ru.name,
          scope_type: ru.scopeType,
          rule_type: ru.ruleType,
          trigger_basis: ru.triggerBasis,
          rate_percent: ru.ratePercent,
          fixed_amount: ru.fixedAmount,
          min_goal_percent: ru.minGoalPercent,
          currency_code: ru.currencyCode,
          company_id: ru.companyId ?? null,
          branch_id: ru.branchId ?? null,
          team_id: ru.teamId ?? null,
          seller_user_id: ru.sellerUserId ?? null,
          product_name: ru.productName ?? null,
          is_active: ru.isActive,
          created_by: uid,
        };
        const { data, error } = await client.from('commission_rules').upsert(row).select().single();
        if (error) return { status: 400, body: { error: redactSensitiveText(error.message) } };
        return { status: 200, body: { ok: true, rule: data } };
      }

      case 'sync_commissions': {
        const [rulesRes, revsRes] = await Promise.all([
          client.from('commission_rules').select('*').eq('organization_id', orgId).eq('is_active', true),
          client.from('commercial_revenues').select('*').eq('organization_id', orgId),
        ]);
        if (rulesRes.error || revsRes.error) {
          return { status: 400, body: { error: 'Erro ao sincronizar regras e receitas para comissões.' } };
        }
        let synced = 0;
        for (const rRaw of (rulesRes.data || []) as Record<string, unknown>[]) {
          const rule: CommissionRule = {
            id: String(rRaw.id),
            organizationId: orgId,
            name: String(rRaw.name),
            scopeType: rRaw.scope_type as CommissionRule['scopeType'],
            ruleType: rRaw.rule_type as CommissionRule['ruleType'],
            triggerBasis: rRaw.trigger_basis as CommissionRule['triggerBasis'],
            ratePercent: Number(rRaw.rate_percent || 0),
            fixedAmount: Number(rRaw.fixed_amount || 0),
            minGoalPercent: Number(rRaw.min_goal_percent || 100),
            currencyCode: String(rRaw.currency_code || 'AOA'),
            companyId: (rRaw.company_id as string) || null,
            branchId: (rRaw.branch_id as string) || null,
            teamId: (rRaw.team_id as string) || null,
            sellerUserId: (rRaw.seller_user_id as string) || null,
            productName: (rRaw.product_name as string) || null,
            isActive: Boolean(rRaw.is_active),
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          for (const revRaw of (revsRes.data || []) as Record<string, unknown>[]) {
            const sellerId = (revRaw.seller_user_id as string) || '';
            if (!sellerId) continue;
            const revenue: CommercialRevenue = {
              id: String(revRaw.id),
              organizationId: orgId,
              companyId: (revRaw.company_id as string) || null,
              branchId: (revRaw.branch_id as string) || null,
              departmentId: (revRaw.department_id as string) || null,
              teamId: (revRaw.team_id as string) || null,
              sellerUserId: sellerId,
              title: String(revRaw.title),
              idempotencyKey: String(revRaw.idempotency_key),
              productName: (revRaw.product_name as string) || null,
              opportunityAmount: Number(revRaw.opportunity_amount || 0),
              closedAmount: Number(revRaw.closed_amount || 0),
              invoicedAmount: Number(revRaw.invoiced_amount || 0),
              receivedAmount: Number(revRaw.received_amount || 0),
              pendingAmount: Number(revRaw.pending_amount || 0),
              currencyCode: String(revRaw.currency_code || 'AOA'),
              saleDate: String(revRaw.sale_date),
              paymentStatus: revRaw.payment_status as CommercialRevenue['paymentStatus'],
              isFiscalInvoice: Boolean(revRaw.is_fiscal_invoice),
              createdAt: Date.now(),
              updatedAt: Date.now(),
            };
            const calc = calculateCommissionForRule({ rule, revenue });
            if (!calc.eligible) continue;
            await client.from('commission_entries').upsert(
              {
                organization_id: orgId,
                rule_id: rule.id,
                revenue_id: revenue.id,
                seller_user_id: sellerId,
                company_id: revenue.companyId,
                branch_id: revenue.branchId,
                base_amount: calc.baseAmount,
                commission_amount: calc.commissionAmount,
                currency_code: revenue.currencyCode,
                basis_type: calc.basisType,
                status: 'projected',
              },
              { onConflict: 'organization_id,rule_id,revenue_id,seller_user_id', ignoreDuplicates: true },
            );
            synced += 1;
          }
        }
        return { status: 200, body: { ok: true, synced } };
      }

      case 'update_commission_status': {
        if (auth.context.orgContext.role !== 'owner' && auth.context.orgContext.role !== 'admin') {
          return { status: 403, body: { error: 'Apenas administradores da organização podem aprovar ou registar pagamento de comissões.' } };
        }
        const patch: Record<string, unknown> = {
          status: parsed.data.status,
          notes: parsed.data.notes ?? null,
        };
        if (parsed.data.status === 'approved') {
          patch.approved_by = uid;
          patch.approved_at = new Date().toISOString();
        } else if (parsed.data.status === 'paid') {
          patch.paid_by = uid;
          patch.paid_at = new Date().toISOString();
        }
        const { error } = await client
          .from('commission_entries')
          .update(patch)
          .eq('organization_id', orgId)
          .eq('id', parsed.data.entryId);
        if (error) return { status: 400, body: { error: redactSensitiveText(error.message) } };
        return { status: 200, body: { ok: true } };
      }
    }
  } catch (err) {
    return {
      status: 500,
      body: { error: redactSensitiveText(err instanceof Error ? err.message : 'Erro interno.') },
    };
  }
}

export async function handleGetPortalOverview(
  query: { organizationId?: string; userId?: string },
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: query.organizationId,
    requestedUserId: query.userId,
    overrideMode: options?.overrideAuthMode,
    jwtVerifier: options?.jwtVerifier,
    repositoryFactory: options?.repositoryFactory,
    fallbackTestRepo: options?.fallbackTestRepo,
  });

  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const client = createScopedSupabaseClient(auth.context.userJwt);
  let isSuperAdmin = isBootstrapOwner(auth.context.authenticatedUserId);

  if (!isSuperAdmin && client) {
    try {
      const { data } = await client.rpc('is_platform_superadmin');
      if (data === true) isSuperAdmin = true;
    } catch {
      // RPC pode não existir antes da migration 0011
    }
  }

  if (!isSuperAdmin) {
    return {
      status: 403,
      body: {
        error: 'Acesso restrito aos superadministradores autorizados do Abizmar.',
        code: 'PORTAL_SUPERADMIN_REQUIRED',
      },
    };
  }

  const providerInfo = getActiveServerProviderInfo();
  const supaCfg = getSupabaseServerConfig();

  const services = [
    {
      service: 'Supabase PostgreSQL',
      status: supaCfg ? 'configured' : 'pending',
      detail: supaCfg ? 'URL e chave anon configuradas no servidor.' : 'SUPABASE_URL / SUPABASE_ANON_KEY pendentes.',
    },
    {
      service: 'Motor de IA (Gemini / OpenAI / Claude)',
      status: providerInfo.configured ? 'configured' : 'pending',
      detail: providerInfo.configured
        ? `Provedor ativo: ${providerInfo.origin}`
        : 'Defina GEMINI_API_KEY, OPENAI_API_KEY ou ANTHROPIC_API_KEY.',
    },
    {
      service: 'Twilio WhatsApp / Voz',
      status: process.env.TWILIO_ACCOUNT_SID ? 'configured' : 'pending',
      detail: process.env.TWILIO_ACCOUNT_SID ? 'Credenciais Twilio detetadas.' : 'Credenciais Twilio pendentes.',
    },
    {
      service: 'Inngest / Automações',
      status: 'operational',
      detail: 'Contratos auditáveis registados no backend.',
    },
  ];

  let organizations: Record<string, unknown>[] = [];
  let modules: Record<string, unknown>[] = [];
  let auditLogs: Record<string, unknown>[] = [];
  let userCount = 0;

  if (client) {
    const [orgsRes, modsRes, auditRes, membersRes] = await Promise.all([
      client.from('organizations').select('id, name, slug, status, is_personal, created_at').order('created_at', { ascending: false }),
      client.from('platform_modules_config').select('*').order('module_key', { ascending: true }),
      client.from('security_audit_logs').select('id, organization_id, event_name, target_table, target_id, created_at').order('created_at', { ascending: false }).limit(30),
      client.from('organization_members').select('user_id', { count: 'exact', head: true }),
    ]);
    organizations = (orgsRes.data || []) as Record<string, unknown>[];
    modules = (modsRes.data || []) as Record<string, unknown>[];
    auditLogs = (auditRes.data || []) as Record<string, unknown>[];
    userCount = membersRes.count ?? 0;
  }

  return {
    status: 200,
    body: {
      authorized: true,
      generatedAt: Date.now(),
      totals: {
        organizations: organizations.length,
        activeOrganizations: organizations.filter((o) => o.status === 'active').length,
        users: userCount,
        auditLogs: auditLogs.length,
        activeAiAgents: OLHAR_AGENTS.filter((a) => a.active).length,
      },
      organizations: organizations.map((o) => ({
        id: String(o.id),
        name: String(o.name),
        slug: String(o.slug || ''),
        status: (o.status as 'active' | 'suspended' | 'archived') || 'active',
        isPersonal: Boolean(o.is_personal),
        memberCount: 0,
        createdAt: o.created_at ? new Date(String(o.created_at)).getTime() : Date.now(),
      })),
      modules: modules.map((m) => ({
        moduleKey: String(m.module_key),
        label: String(m.label),
        description: String(m.description || ''),
        isEnabled: Boolean(m.is_enabled),
        updatedAt: m.updated_at ? new Date(String(m.updated_at)).getTime() : Date.now(),
      })),
      services,
      recentAuditLogs: auditLogs.map((l) => ({
        id: String(l.id),
        organizationId: (l.organization_id as string) || null,
        eventName: String(l.event_name),
        targetTable: String(l.target_table),
        targetId: (l.target_id as string) || null,
        createdAt: l.created_at ? new Date(String(l.created_at)).getTime() : Date.now(),
      })),
      aiAgents: OLHAR_AGENTS.map((a) => ({
        id: a.id,
        name: a.name,
        specialty: a.specialty,
        active: a.active,
      })),
    },
  };
}

const portalActionSchema = z.object({
  action: z.literal('toggle_module'),
  moduleKey: z.string().min(1).max(60),
  isEnabled: z.boolean(),
});

export async function handlePostPortalAction(
  rawBody: unknown,
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const parsed = portalActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: parsed.error.issues[0]?.message || 'Payload inválido.' } };
  }

  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    overrideMode: options?.overrideAuthMode,
    jwtVerifier: options?.jwtVerifier,
    repositoryFactory: options?.repositoryFactory,
    fallbackTestRepo: options?.fallbackTestRepo,
  });

  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const client = createScopedSupabaseClient(auth.context.userJwt);
  let isSuperAdmin = isBootstrapOwner(auth.context.authenticatedUserId);
  if (!isSuperAdmin && client) {
    try {
      const { data } = await client.rpc('is_platform_superadmin');
      if (data === true) isSuperAdmin = true;
    } catch {
      // ignore if RPC missing
    }
  }
  if (!isSuperAdmin) {
    return { status: 403, body: { error: 'Apenas superadministradores do Abizmar podem alterar módulos globais.' } };
  }
  if (!client) {
    return { status: 503, body: { error: 'Supabase servidor não configurado.' } };
  }

  const { error } = await client
    .from('platform_modules_config')
    .update({
      is_enabled: parsed.data.isEnabled,
      updated_by: auth.context.authenticatedUserId,
      updated_at: new Date().toISOString(),
    })
    .eq('module_key', parsed.data.moduleKey);

  if (error) {
    return { status: 400, body: { error: redactSensitiveText(error.message) } };
  }

  return { status: 200, body: { ok: true } };
}
