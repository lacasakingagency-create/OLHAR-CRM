import { isRealOrganizationUuid, supabase } from '../../../lib/supabase';
import type { OrganizationMemberRecord } from '../../../types/crm';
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
