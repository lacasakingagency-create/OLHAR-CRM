import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isBootstrapOwner } from '../../features/admin/bootstrapOwner.js';
import { DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS } from '../../features/subscriptions/billingCalculator.js';
import type {
  GlobalSubscriptionSettings,
  OrganizationSubscription,
  PlanCode,
  SubscriptionAccessCheckResult,
  SupportedBillingCurrency,
} from '../../types/subscriptions.js';
import type { ApiResponseShape } from '../ai/httpRouter.js';
import {
  getSupabaseServerConfig,
  verifyServerRequestAuth,
  type RuntimeEnvironmentMode,
} from '../auth/authMiddleware.js';

export function mapGlobalSettingsRow(
  row?: Record<string, unknown> | null,
): GlobalSubscriptionSettings {
  if (!row) return { ...DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS };
  return {
    newTrialsEnabled: row.new_trials_enabled !== false,
    defaultTrialDays: Number(
      row.default_trial_days ?? DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS.defaultTrialDays,
    ),
    trialRequiresPaymentMethod: Boolean(row.trial_requires_payment_method),
    maxTrialExtensions: Number(
      row.max_trial_extensions ?? DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS.maxTrialExtensions,
    ),
    preventRepeatTrials: row.prevent_repeat_trials !== false,
    gracePeriodDays: Number(
      row.grace_period_days ?? DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS.gracePeriodDays,
    ),
    allowPastDueAccess: row.allow_past_due_access !== false,
    allowPendingPaymentAccess: Boolean(row.allow_pending_payment_access),
    allowExpiredReadOnly: Boolean(row.allow_expired_read_only),
    defaultCurrency:
      (row.default_currency as SupportedBillingCurrency) ||
      DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS.defaultCurrency,
    reminderDays: Array.isArray(row.reminder_days)
      ? (row.reminder_days as number[]).map((n) => Number(n)).filter((n) => Number.isFinite(n))
      : [...DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS.reminderDays],
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

/**
 * Avaliador puro e auditável da matriz obrigatória de acesso por subscrição.
 * Nunca confia no frontend — recebe apenas dados validados no servidor.
 */
export function evaluateSubscriptionAccess(params: {
  organizationId: string;
  isSuperAdmin: boolean;
  memberRole: string | null;
  schemaReady: boolean;
  subscription: OrganizationSubscription | null;
  globalSettings?: GlobalSubscriptionSettings;
  nowMs?: number;
}): SubscriptionAccessCheckResult {
  const {
    organizationId,
    isSuperAdmin,
    memberRole,
    schemaReady,
    subscription,
  } = params;
  const settings = params.globalSettings || DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS;
  const nowMs = params.nowMs ?? Date.now();
  const normalizedRole = (memberRole || '').toLowerCase();
  const isOrgAdmin = normalizedRole === 'owner' || normalizedRole === 'admin';

  // Regra absoluta: Super Admin tem acesso total e sem restrições de subscrição
  if (isSuperAdmin) {
    return {
      workspaceAllowed: true,
      isSuperAdmin: true,
      memberRole: memberRole || 'superadmin',
      canManageBilling: true,
      accessDecision: 'superadmin_bypass',
      gateReason: 'Acesso global autorizado para Super Admin sem restrição de subscrição.',
      organizationId,
      subscriptionStatus: subscription?.status ?? null,
      planCode: subscription?.planCode ?? null,
      trialEndsAt: subscription?.trialEndsAt ?? null,
      gracePeriodEndsAt: subscription?.gracePeriodEndsAt ?? null,
    };
  }

  if (!schemaReady) {
    return {
      workspaceAllowed: false,
      isSuperAdmin: false,
      memberRole,
      canManageBilling: isOrgAdmin,
      accessDecision: 'schema_pending',
      gateReason:
        'O schema de subscrições (migrations 0014 e 0015) ainda não está disponível no Supabase.',
      organizationId,
      subscriptionStatus: null,
      planCode: null,
      trialEndsAt: null,
      gracePeriodEndsAt: null,
    };
  }

  const blockDecision = isOrgAdmin
    ? 'onboarding_required'
    : 'org_blocked_collaborator';

  if (!subscription) {
    return {
      workspaceAllowed: false,
      isSuperAdmin: false,
      memberRole,
      canManageBilling: isOrgAdmin,
      accessDecision: blockDecision,
      gateReason: isOrgAdmin
        ? 'A organização ainda não possui uma subscrição válida. Escolha um plano e ative o período experimental.'
        : 'O acesso desta organização está bloqueado até que o administrador regularize a subscrição.',
      organizationId,
      subscriptionStatus: null,
      planCode: null,
      trialEndsAt: null,
      gracePeriodEndsAt: null,
    };
  }

  // Organização suspensa manualmente pelo Super Admin
  if (subscription.suspendedAt) {
    return {
      workspaceAllowed: false,
      isSuperAdmin: false,
      memberRole,
      canManageBilling: isOrgAdmin,
      accessDecision: blockDecision,
      gateReason:
        subscription.suspensionReason ||
        'A subscrição da organização encontra-se temporariamente suspensa pela administração.',
      organizationId,
      subscriptionStatus: subscription.status,
      planCode: subscription.planCode,
      trialEndsAt: subscription.trialEndsAt,
      gracePeriodEndsAt: subscription.gracePeriodEndsAt ?? null,
    };
  }

  if (subscription.status === 'active') {
    return {
      workspaceAllowed: true,
      isSuperAdmin: false,
      memberRole,
      canManageBilling: isOrgAdmin,
      accessDecision: 'active',
      gateReason: 'Subscrição ativa.',
      organizationId,
      subscriptionStatus: 'active',
      planCode: subscription.planCode,
      trialEndsAt: subscription.trialEndsAt,
      gracePeriodEndsAt: subscription.gracePeriodEndsAt ?? null,
    };
  }

  const trialEndMs = subscription.trialEndsAt
    ? new Date(subscription.trialEndsAt).getTime()
    : 0;
  const graceEndMs = subscription.gracePeriodEndsAt
    ? new Date(subscription.gracePeriodEndsAt).getTime()
    : 0;

  if (subscription.status === 'trialing') {
    if (trialEndMs > nowMs) {
      return {
        workspaceAllowed: true,
        isSuperAdmin: false,
        memberRole,
        canManageBilling: isOrgAdmin,
        accessDecision: 'trialing',
        gateReason: 'Período experimental válido.',
        organizationId,
        subscriptionStatus: 'trialing',
        planCode: subscription.planCode,
        trialEndsAt: subscription.trialEndsAt,
        gracePeriodEndsAt: subscription.gracePeriodEndsAt ?? null,
      };
    }
    if (graceEndMs > nowMs) {
      return {
        workspaceAllowed: true,
        isSuperAdmin: false,
        memberRole,
        canManageBilling: isOrgAdmin,
        accessDecision: 'grace_period',
        gateReason: 'Período de tolerância ativo após o término do trial.',
        organizationId,
        subscriptionStatus: 'trialing',
        planCode: subscription.planCode,
        trialEndsAt: subscription.trialEndsAt,
        gracePeriodEndsAt: subscription.gracePeriodEndsAt ?? null,
      };
    }
    return {
      workspaceAllowed: false,
      isSuperAdmin: false,
      memberRole,
      canManageBilling: isOrgAdmin,
      accessDecision: blockDecision,
      gateReason:
        'O período experimental da organização terminou. Os dados estão preservados — regularize a subscrição para continuar.',
      organizationId,
      subscriptionStatus: 'expired',
      planCode: subscription.planCode,
      trialEndsAt: subscription.trialEndsAt,
      gracePeriodEndsAt: subscription.gracePeriodEndsAt ?? null,
    };
  }

  if (subscription.status === 'past_due') {
    if (settings.allowPastDueAccess || graceEndMs > nowMs) {
      return {
        workspaceAllowed: true,
        isSuperAdmin: false,
        memberRole,
        canManageBilling: isOrgAdmin,
        accessDecision: 'grace_period',
        gateReason: 'Pagamento em atraso — período de tolerância autorizado.',
        organizationId,
        subscriptionStatus: 'past_due',
        planCode: subscription.planCode,
        trialEndsAt: subscription.trialEndsAt,
        gracePeriodEndsAt: subscription.gracePeriodEndsAt ?? null,
      };
    }
    return {
      workspaceAllowed: false,
      isSuperAdmin: false,
      memberRole,
      canManageBilling: isOrgAdmin,
      accessDecision: blockDecision,
      gateReason:
        'Pagamento em atraso fora do período de tolerância. Regularize para restabelecer o acesso.',
      organizationId,
      subscriptionStatus: 'past_due',
      planCode: subscription.planCode,
      trialEndsAt: subscription.trialEndsAt,
      gracePeriodEndsAt: subscription.gracePeriodEndsAt ?? null,
    };
  }

  if (subscription.status === 'pending_payment') {
    if (settings.allowPendingPaymentAccess) {
      return {
        workspaceAllowed: true,
        isSuperAdmin: false,
        memberRole,
        canManageBilling: isOrgAdmin,
        accessDecision: 'pending_allowed',
        gateReason: 'Pagamento pendente de confirmação com acesso provisório autorizado.',
        organizationId,
        subscriptionStatus: 'pending_payment',
        planCode: subscription.planCode,
        trialEndsAt: subscription.trialEndsAt,
        gracePeriodEndsAt: subscription.gracePeriodEndsAt ?? null,
      };
    }
    return {
      workspaceAllowed: false,
      isSuperAdmin: false,
      memberRole,
      canManageBilling: isOrgAdmin,
      accessDecision: blockDecision,
      gateReason:
        'Pagamento pendente de confirmação pelo servidor/gateway. Um pagamento pendente não é considerado confirmado.',
      organizationId,
      subscriptionStatus: 'pending_payment',
      planCode: subscription.planCode,
      trialEndsAt: subscription.trialEndsAt,
      gracePeriodEndsAt: subscription.gracePeriodEndsAt ?? null,
    };
  }

  // 'expired' | 'cancelled'
  return {
    workspaceAllowed: false,
    isSuperAdmin: false,
    memberRole,
    canManageBilling: isOrgAdmin,
    accessDecision: blockDecision,
    gateReason:
      subscription.status === 'cancelled'
        ? 'A subscrição foi cancelada. Os dados empresariais permanecem preservados.'
        : 'A subscrição expirou. Regularize o plano para retomar o acesso.',
    organizationId,
    subscriptionStatus: subscription.status,
    planCode: subscription.planCode,
    trialEndsAt: subscription.trialEndsAt,
    gracePeriodEndsAt: subscription.gracePeriodEndsAt ?? null,
  };
}

function createAdminClient(): SupabaseClient | null {
  const cfg = getSupabaseServerConfig();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!cfg || !serviceKey) return null;
  return createClient(cfg.url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function createScopedClient(userJwt?: string): SupabaseClient | null {
  const cfg = getSupabaseServerConfig();
  if (!cfg || !userJwt) return null;
  return createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${userJwt}` } },
  });
}

function isMissingRelation(
  err: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(err.message || '')
  );
}

/**
 * Verificação server-side reutilizável para bloquear APIs protegidas quando a
 * organização não possui subscrição válida. Super Admin passa sempre.
 */
export async function enforceWorkspaceSubscriptionGate(params: {
  headers?: Record<string, string | string[] | undefined>;
  requestedOrganizationId?: string;
  overrideAuthMode?: RuntimeEnvironmentMode;
}): Promise<{ ok: true } | { ok: false; response: ApiResponseShape }> {
  const auth = await verifyServerRequestAuth({
    headers: params.headers,
    requestedOrganizationId: params.requestedOrganizationId,
    overrideMode: params.overrideAuthMode,
  });

  if (!auth.ok) {
    return {
      ok: false,
      response: {
        status: auth.status,
        body: { error: auth.error, code: auth.code },
      },
    };
  }

  // Em testes isolados ou live-workspace sem Supabase real, não bloqueia fixtures de unidade
  if (auth.context.authMode !== 'supabase-auth') {
    return { ok: true };
  }

  const scopedClient = createScopedClient(auth.context.userJwt);
  const userId = auth.context.authenticatedUserId;
  const orgId = auth.context.organizationId;

  let isSuperAdmin = isBootstrapOwner(userId);
  if (!isSuperAdmin && scopedClient) {
    try {
      const { data } = await scopedClient.rpc('is_platform_superadmin');
      isSuperAdmin = data === true;
    } catch {
      isSuperAdmin = false;
    }
  }

  if (isSuperAdmin) return { ok: true };

  const db = createAdminClient() || scopedClient;
  if (!db) {
    return {
      ok: false,
      response: {
        status: 503,
        body: {
          error: 'Serviço de validação de subscrição temporariamente indisponível.',
          code: 'SUBSCRIPTION_CHECK_UNAVAILABLE',
        },
      },
    };
  }

  const [subRes, settingsRes, memberRes] = await Promise.all([
    db.from('subscriptions').select('*').eq('organization_id', orgId).maybeSingle(),
    db.from('subscription_global_settings').select('*').eq('id', 'default').maybeSingle(),
    db
      .from('organization_members')
      .select('role')
      .eq('organization_id', orgId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle(),
  ]);

  if (subRes.error && isMissingRelation(subRes.error)) {
    return {
      ok: false,
      response: {
        status: 503,
        body: {
          error: 'Schema de subscrições pendente (migrations 0014 e 0015).',
          code: 'SUBSCRIPTIONS_SCHEMA_PENDING',
        },
      },
    };
  }

  const row = subRes.data as Record<string, unknown> | null;
  const subscription: OrganizationSubscription | null = row
    ? {
        id: String(row.id),
        organizationId: String(row.organization_id),
        planCode: (row.plan_code === 'ADVANCED' ? 'ADVANCED' : 'PRO') as PlanCode,
        status: String(row.status || 'expired') as OrganizationSubscription['status'],
        billingCycle: row.billing_cycle === 'monthly' ? 'monthly' : 'annual',
        currencyCode: (row.currency_code as SupportedBillingCurrency) || 'USD',
        includedSeats: Number(row.included_seats ?? 5),
        additionalSeats: Number(row.additional_seats ?? 0),
        pendingRemovalSeats: Number(row.pending_removal_seats ?? 0),
        totalSeats: Number(row.total_seats ?? 5),
        paymentMethodType:
          (row.payment_method_type as OrganizationSubscription['paymentMethodType']) ||
          'none_trial',
        trialStartsAt: row.trial_starts_at ? String(row.trial_starts_at) : null,
        trialEndsAt: row.trial_ends_at ? String(row.trial_ends_at) : null,
        currentPeriodStart: row.current_period_start ? String(row.current_period_start) : null,
        currentPeriodEnd: row.current_period_end ? String(row.current_period_end) : null,
        cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
        baseAmount: Number(row.base_amount ?? 0),
        extraSeatsAmount: Number(row.extra_seats_amount ?? 0),
        totalAmount: Number(row.total_amount ?? 0),
        suspendedAt: row.suspended_at ? String(row.suspended_at) : null,
        suspensionReason: row.suspension_reason ? String(row.suspension_reason) : null,
        gracePeriodEndsAt: row.grace_period_ends_at ? String(row.grace_period_ends_at) : null,
        createdAt: String(row.created_at || ''),
        updatedAt: String(row.updated_at || ''),
      }
    : null;

  const access = evaluateSubscriptionAccess({
    organizationId: orgId,
    isSuperAdmin: false,
    memberRole: memberRes.data ? String((memberRes.data as Record<string, unknown>).role) : null,
    schemaReady: true,
    subscription,
    globalSettings: mapGlobalSettingsRow(
      (settingsRes.data as Record<string, unknown> | null) || null,
    ),
  });

  if (!access.workspaceAllowed) {
    return {
      ok: false,
      response: {
        status: 402,
        body: {
          error: access.gateReason,
          code: 'SUBSCRIPTION_REQUIRED',
          accessDecision: access.accessDecision,
          organizationId: orgId,
        },
      },
    };
  }

  return { ok: true };
}
