import { isRealOrganizationUuid, supabase } from '../../../lib/supabase';
import {
  buildEvidenceBasedForecast,
  computeBranchPerformanceRanking,
  computeGoalsDashboardMetrics,
  computeSellerPerformanceRanking,
  computeTeamPerformanceRanking,
  DEFAULT_ALERT_PREFERENCES,
  generateGoalAlerts,
} from '../../../server/goals/goalsCalculator';
import type { Lead, OrganizationMemberRecord } from '../../../types/crm';
import type { Branch, Company, Department, SalesTeam } from '../../../types/enterprise';
import type {
  CommercialRevenue,
  CommissionEntry,
  CommissionRule,
  ComputedGoalAlert,
  GoalAiForecast,
  GoalAlertPreference,
  GoalHistoryEntry,
  GoalsDashboardFilter,
  GoalsDashboardMetrics,
  SalesGoal,
  SellerPerformanceRow,
  UnitPerformanceRow,
} from '../../../types/goals';
import type { PlatformOverviewPayload } from '../../../types/portal';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!supabase) return headers;
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function readJsonSafely<T>(
  res: Response,
): Promise<{ data: T | null; rawText: string }> {
  const rawText = await res.text();
  if (!rawText.trim()) return { data: null, rawText: '' };
  try {
    return { data: JSON.parse(rawText) as T, rawText };
  } catch {
    return { data: null, rawText };
  }
}

function buildNonJsonError(res: Response, rawText: string, fallback: string): string {
  const snippet = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (snippet) {
    return `Erro HTTP ${res.status} no servidor: ${snippet}`;
  }
  return `${fallback} (HTTP ${res.status}).`;
}

export interface GoalsStateResponse {
  schemaReady: boolean;
  organizationId: string;
  warning?: string;
  goals: SalesGoal[];
  revenues: CommercialRevenue[];
  commissionRules: CommissionRule[];
  commissions: CommissionEntry[];
  companies: Company[];
  branches: Branch[];
  departments: Department[];
  teams: SalesTeam[];
  members: OrganizationMemberRecord[];
  preferences?: Partial<GoalAlertPreference>;
  metrics: GoalsDashboardMetrics;
  branchRanking: UnitPerformanceRow[];
  teamRanking: UnitPerformanceRow[];
  sellerRanking: SellerPerformanceRow[];
  alerts: ComputedGoalAlert[];
  forecast: GoalAiForecast | null;
}

function isMissingRelationError(
  err: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(err.message || '')
  );
}

async function fetchGoalsStateFromBrowserSupabase(params: {
  organizationId: string;
  filter?: Partial<GoalsDashboardFilter>;
}): Promise<{ ok: boolean; data?: GoalsStateResponse; error?: string } | null> {
  if (!supabase || !isRealOrganizationUuid(params.organizationId)) return null;
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) return null;

  const orgId = params.organizationId;
  const [
    goalsRes,
    revsRes,
    rulesRes,
    entriesRes,
    compRes,
    brRes,
    depRes,
    tmRes,
    memRes,
    leadsRes,
    prefsRes,
  ] = await Promise.all([
    supabase
      .from('sales_goals')
      .select('*')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false }),
    supabase
      .from('commercial_revenues')
      .select('*')
      .eq('organization_id', orgId)
      .order('sale_date', { ascending: false }),
    supabase
      .from('commission_rules')
      .select('*')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false }),
    supabase
      .from('commission_entries')
      .select('*')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false }),
    supabase.from('companies').select('*').eq('organization_id', orgId),
    supabase.from('branches').select('*').eq('organization_id', orgId),
    supabase.from('departments').select('*').eq('organization_id', orgId),
    supabase.from('sales_teams').select('*').eq('organization_id', orgId),
    supabase
      .from('organization_members')
      .select('*')
      .eq('organization_id', orgId)
      .eq('status', 'active'),
    supabase.from('leads').select('*').eq('organization_id', orgId),
    supabase
      .from('goal_alert_preferences')
      .select('*')
      .eq('organization_id', orgId)
      .maybeSingle(),
  ]);

  const missingTable = [
    goalsRes.error,
    revsRes.error,
    rulesRes.error,
    entriesRes.error,
  ].find(isMissingRelationError);

  if (missingTable) {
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
    return {
      ok: true,
      data: {
        schemaReady: false,
        organizationId: orgId,
        warning:
          'As tabelas da migration 0011 (Metas e Faturamento) ainda não existem no Supabase remoto.',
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
        metrics: computeGoalsDashboardMetrics({
          goals: [],
          revenues: [],
          leads,
          commissions: [],
          filter: params.filter,
        }),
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
    targetDealsCount:
      r.target_deals_count === null || r.target_deals_count === undefined
        ? null
        : Number(r.target_deals_count),
    currencyCode: String(r.currency_code || 'AOA'),
    periodicity: r.periodicity as SalesGoal['periodicity'],
    startDate: String(r.start_date),
    endDate: String(r.end_date),
    trackingIndicators: Array.isArray(r.tracking_indicators)
      ? (r.tracking_indicators as string[])
      : [],
    status: r.status as SalesGoal['status'],
    archivedAt: r.archived_at ? new Date(String(r.archived_at)).getTime() : null,
    createdBy: (r.created_by as string) || null,
    createdAt: new Date(String(r.created_at)).getTime(),
    updatedAt: new Date(String(r.updated_at)).getTime(),
  }));

  const revenues: CommercialRevenue[] = (revsRes.data || []).map(
    (r: Record<string, unknown>) => ({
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
    }),
  );

  const commissionRules: CommissionRule[] = (rulesRes.data || []).map(
    (r: Record<string, unknown>) => ({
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
    }),
  );

  const commissions: CommissionEntry[] = (entriesRes.data || []).map(
    (r: Record<string, unknown>) => ({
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
    }),
  );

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

  const departments: Department[] = (depRes.data || []).map(
    (r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      companyId: (r.company_id as string) || null,
      branchId: (r.branch_id as string) || null,
      name: String(r.name),
      description: String(r.description || ''),
      status: (r.status as Department['status']) || 'active',
      createdAt: new Date(String(r.created_at)).getTime(),
      updatedAt: new Date(String(r.updated_at)).getTime(),
    }),
  );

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

  const members: OrganizationMemberRecord[] = (memRes.data || []).map(
    (r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      userId: String(r.user_id),
      role: r.role as OrganizationMemberRecord['role'],
      status: r.status as OrganizationMemberRecord['status'],
      displayName: String(r.display_name || 'Membro'),
      joinedAt: new Date(String(r.created_at)).getTime(),
    }),
  );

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
        nearGoalThresholdPct: Number(
          rawPrefs.near_goal_threshold_pct ??
            DEFAULT_ALERT_PREFERENCES.nearGoalThresholdPct,
        ),
        atRiskThresholdPct: Number(
          rawPrefs.at_risk_threshold_pct ??
            DEFAULT_ALERT_PREFERENCES.atRiskThresholdPct,
        ),
        daysBeforeEndAlert: Number(
          rawPrefs.days_before_end_alert ??
            DEFAULT_ALERT_PREFERENCES.daysBeforeEndAlert,
        ),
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
    filter: params.filter,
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

  const now = new Date();
  const periodStart =
    params.filter?.periodStart || `${now.toISOString().slice(0, 7)}-01`;
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0)
    .toISOString()
    .slice(0, 10);
  const forecast = buildEvidenceBasedForecast({
    metrics,
    branchRanking,
    sellerRanking,
    periodStart,
    periodEnd: params.filter?.periodEnd || lastDay,
    currencySymbol: 'Kz',
  });

  return {
    ok: true,
    data: {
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
}

export async function fetchGoalsState(params: {
  organizationId: string;
  userId?: string;
  filter?: Partial<GoalsDashboardFilter>;
}): Promise<{ ok: boolean; data?: GoalsStateResponse; error?: string }> {
  if (!isRealOrganizationUuid(params.organizationId)) {
    return { ok: false, error: 'Organização ativa inválida.' };
  }
  const qs = new URLSearchParams({ organizationId: params.organizationId });
  if (params.userId) qs.set('userId', params.userId);
  if (params.filter?.periodStart) qs.set('periodStart', params.filter.periodStart);
  if (params.filter?.periodEnd) qs.set('periodEnd', params.filter.periodEnd);
  if (params.filter?.companyId) qs.set('companyId', params.filter.companyId);
  if (params.filter?.branchId) qs.set('branchId', params.filter.branchId);
  if (params.filter?.departmentId) qs.set('departmentId', params.filter.departmentId);
  if (params.filter?.teamId) qs.set('teamId', params.filter.teamId);
  if (params.filter?.sellerUserId) qs.set('sellerUserId', params.filter.sellerUserId);

  try {
    const res = await fetch(`/api/goals/state?${qs.toString()}`, {
      method: 'GET',
      headers: await getAuthHeaders(),
    });
    const { data: json, rawText } = await readJsonSafely<
      GoalsStateResponse & { error?: string }
    >(res);
    if (res.ok && json && json.schemaReady) {
      return { ok: true, data: json };
    }

    // Se o servidor não tiver SUPABASE_URL/SUPABASE_ANON_KEY ou devolver erro,
    // consulta diretamente as tabelas reais do Supabase com a sessão JWT autenticada (RLS).
    const directRes = await fetchGoalsStateFromBrowserSupabase({
      organizationId: params.organizationId,
      filter: params.filter,
    });
    if (directRes) return directRes;

    if (!json) {
      return {
        ok: false,
        error: buildNonJsonError(res, rawText, 'Resposta inválida do servidor ao carregar Metas'),
      };
    }
    if (!res.ok) {
      return { ok: false, error: json.error || `Erro HTTP ${res.status}` };
    }
    return { ok: true, data: json };
  } catch (err) {
    const directRes = await fetchGoalsStateFromBrowserSupabase({
      organizationId: params.organizationId,
      filter: params.filter,
    });
    if (directRes) return directRes;
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro de rede ao carregar Metas.',
    };
  }
}

export async function postGoalsAction<T = Record<string, unknown>>(
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; data?: T; error?: string }> {
  try {
    const res = await fetch('/api/goals/action', {
      method: 'POST',
      headers: await getAuthHeaders(),
      body: JSON.stringify(payload),
    });
    const { data: json, rawText } = await readJsonSafely<T & { error?: string }>(res);
    if (!json) {
      return {
        ok: false,
        error: buildNonJsonError(res, rawText, 'Resposta inválida do servidor ao executar ação'),
      };
    }
    if (!res.ok) {
      return { ok: false, error: json.error || `Erro HTTP ${res.status}` };
    }
    return { ok: true, data: json };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro de rede ao executar ação.',
    };
  }
}

export async function fetchGoalHistory(
  organizationId: string,
): Promise<GoalHistoryEntry[]> {
  if (!supabase || !isRealOrganizationUuid(organizationId)) return [];
  const { data, error } = await supabase
    .from('goal_history')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error || !data) return [];
  return data.map((r: Record<string, unknown>) => ({
    id: String(r.id),
    organizationId: String(r.organization_id),
    goalId: String(r.goal_id),
    changedBy: (r.changed_by as string) || null,
    action: r.action as GoalHistoryEntry['action'],
    previousValue: (r.previous_value as Record<string, unknown>) || null,
    newValue: (r.new_value as Record<string, unknown>) || null,
    createdAt: r.created_at ? new Date(String(r.created_at)).getTime() : Date.now(),
  }));
}

export async function saveGoalAlertPreferences(params: {
  organizationId: string;
  preferences: Partial<GoalAlertPreference>;
}): Promise<{ ok: boolean; error?: string }> {
  if (!supabase || !isRealOrganizationUuid(params.organizationId)) {
    return { ok: false, error: 'Supabase não configurado.' };
  }
  const p = params.preferences;
  const { error } = await supabase.from('goal_alert_preferences').upsert(
    {
      organization_id: params.organizationId,
      near_goal_threshold_pct: p.nearGoalThresholdPct ?? 80,
      at_risk_threshold_pct: p.atRiskThresholdPct ?? 50,
      days_before_end_alert: p.daysBeforeEndAlert ?? 7,
      notify_near_goal: p.notifyNearGoal ?? true,
      notify_exceeded: p.notifyExceeded ?? true,
      notify_at_risk: p.notifyAtRisk ?? true,
      notify_seller_stalled: p.notifySellerStalled ?? true,
      notify_branch_below: p.notifyBranchBelow ?? true,
      notify_payment_overdue: p.notifyPaymentOverdue ?? true,
      notify_commission_approved: p.notifyCommissionApproved ?? true,
      notify_period_ending: p.notifyPeriodEnding ?? true,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'organization_id' },
  );
  return { ok: !error, error: error?.message };
}

export async function requestAiGoalsForecastAnalysis(params: {
  organizationId: string;
  userId?: string;
  prompt: string;
}): Promise<{ ok: boolean; reply?: string; error?: string }> {
  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: await getAuthHeaders(),
      body: JSON.stringify({
        organizationId: params.organizationId,
        userId: params.userId,
        agentId: 'finance',
        message: params.prompt,
      }),
    });
    const { data: json, rawText } = await readJsonSafely<{
      reply?: string;
      message?: string;
      error?: string;
    }>(res);
    if (!json) {
      return {
        ok: false,
        error: buildNonJsonError(res, rawText, 'Resposta inválida do motor de IA'),
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        error: json.error || 'Motor de IA não configurado neste ambiente.',
      };
    }
    return { ok: true, reply: json.reply || json.message || 'Análise concluída.' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao consultar o assistente IA.',
    };
  }
}

export async function fetchPortalOverview(
  organizationId?: string,
  userId?: string,
): Promise<{ ok: boolean; status: number; data?: PlatformOverviewPayload; error?: string }> {
  const qs = new URLSearchParams();
  if (organizationId) qs.set('organizationId', organizationId);
  if (userId) qs.set('userId', userId);
  try {
    const res = await fetch(`/api/portal/overview?${qs.toString()}`, {
      method: 'GET',
      headers: await getAuthHeaders(),
    });
    const { data: json, rawText } = await readJsonSafely<
      PlatformOverviewPayload & { error?: string }
    >(res);
    if (!json) {
      return {
        ok: false,
        status: res.status || 500,
        error: buildNonJsonError(res, rawText, 'Resposta inválida do servidor ao carregar PORTAL'),
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: json.error || `Acesso negado (HTTP ${res.status}).`,
      };
    }
    return { ok: true, status: res.status, data: json };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao carregar PORTAL.',
    };
  }
}

export async function postPortalToggleModule(
  moduleKey: string,
  isEnabled: boolean,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/portal/action', {
      method: 'POST',
      headers: await getAuthHeaders(),
      body: JSON.stringify({ action: 'toggle_module', moduleKey, isEnabled }),
    });
    const { data: json, rawText } = await readJsonSafely<{ error?: string }>(res);
    if (!json) {
      return {
        ok: false,
        error: buildNonJsonError(res, rawText, 'Resposta inválida do servidor ao atualizar módulo'),
      };
    }
    if (!res.ok) {
      return { ok: false, error: json.error || `Erro HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao atualizar módulo.',
    };
  }
}
