import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { isBootstrapOwner } from '../../features/admin/bootstrapOwner.js';
import {
  calculateSubscriptionQuote,
  computeFeatureAccessMap,
  computeTrialStatus,
  DEFAULT_BANK_ACCOUNTS,
  DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS,
  DEFAULT_SUBSCRIPTION_PLANS,
  PLAN_FEATURE_CATALOG,
} from '../../features/subscriptions/billingCalculator.js';
import type {
  BankTransferAccount,
  BillingCycle,
  FeatureKey,
  GlobalSubscriptionSettings,
  LicenseSummary,
  OrganizationSubscription,
  PaymentMethodSummary,
  PaymentMethodType,
  PaymentTransactionRecord,
  PlanCode,
  PlanStatus,
  PortalOrganizationSubscriptionRow,
  PortalSubscriptionsOverview,
  SubscriptionAdminAuditLog,
  SubscriptionEventRecord,
  SubscriptionInvoiceRecord,
  SubscriptionPlanConfig,
  SubscriptionStatePayload,
  SupportedBillingCurrency,
} from '../../types/subscriptions.js';
import type { ApiResponseShape, RouterRuntimeOptions } from '../ai/httpRouter.js';
import {
  getSupabaseServerConfig,
  verifyServerRequestAuth,
} from '../auth/authMiddleware.js';
import {
  evaluateSubscriptionAccess,
  mapGlobalSettingsRow,
  resolveMemberInvitationAndBillingFlags,
} from './accessGate.js';
import {
  getPaymentGatewayStatuses,
  verifyPaymentWebhookSignature,
} from './paymentProviders.js';

function createScopedSupabaseClient(userJwt?: string): SupabaseClient | null {
  const cfg = getSupabaseServerConfig();
  if (!cfg || !userJwt) return null;
  return createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${userJwt}` } },
  });
}

function createAdminSupabaseClient(): SupabaseClient | null {
  const cfg = getSupabaseServerConfig();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!cfg || !serviceKey) return null;
  return createClient(cfg.url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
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

function mapPlanRow(
  row: Record<string, unknown>,
  featureRows: Record<string, unknown>[],
): SubscriptionPlanConfig {
  const code = (row.code === 'ADVANCED' ? 'ADVANCED' : 'PRO') as PlanCode;
  const defaults = DEFAULT_SUBSCRIPTION_PLANS.find((p) => p.code === code)!;
  const mult = Number(row.annual_months_multiplier ?? defaults.annualMonthsMultiplier);
  const enabledFromDb = featureRows
    .filter((f) => f.plan_code === code && f.is_enabled === true)
    .map((f) => String(f.feature_key) as FeatureKey);

  return {
    code,
    name: String(row.name || defaults.name),
    description: String(row.description || defaults.description),
    status: (row.status as PlanStatus) || 'active',
    isFeatured: Boolean(row.is_featured),
    sortOrder: Number(row.sort_order ?? (code === 'PRO' ? 1 : 2)),
    isPriceConfigured: Boolean(row.is_price_configured),
    currencyCode: (row.currency_code as SupportedBillingCurrency) || defaults.currencyCode,
    monthlyPrice: Number(row.monthly_price ?? 0),
    annualPriceOverride:
      row.annual_price_override !== null && row.annual_price_override !== undefined
        ? Number(row.annual_price_override)
        : null,
    annualMonthsMultiplier: Number.isFinite(mult) && mult > 0 ? mult : 10,
    annualDiscountPercent: Number((((12 - (Number.isFinite(mult) ? mult : 10)) / 12) * 100).toFixed(2)),
    includedSeats: Number(row.included_seats ?? defaults.includedSeats),
    additionalSeatMonthlyPrice: Number(row.additional_seat_monthly_price ?? 0),
    additionalSeatAnnualPrice: Number(row.additional_seat_annual_price ?? 0),
    maxAdditionalSeats:
      row.max_additional_seats !== null && row.max_additional_seats !== undefined
        ? Number(row.max_additional_seats)
        : null,
    trialDays: Number(row.trial_days ?? 30),
    trialEnabled: row.trial_enabled !== false,
    requiresPaymentMethodForTrial: Boolean(row.requires_payment_method_for_trial),
    specialConditions: row.special_conditions ? String(row.special_conditions) : '',
    enabledFeatures:
      enabledFromDb.length > 0 ? enabledFromDb : defaults.enabledFeatures,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapBankRow(row: Record<string, unknown>): BankTransferAccount {
  return {
    id: String(row.id),
    currencyCode: row.currency_code as SupportedBillingCurrency,
    bankName: String(row.bank_name || ''),
    accountHolder: String(row.account_holder || 'ABIZMAR'),
    ibanOrAccount: String(row.iban_or_account || ''),
    swiftOrBic: row.swift_or_bic ? String(row.swift_or_bic) : '',
    pixOrReferenceNote: row.pix_or_reference_note ? String(row.pix_or_reference_note) : '',
    isActive: row.is_active !== false,
  };
}

function mapSubscriptionRow(row: Record<string, unknown>): OrganizationSubscription {
  const included = Number(row.included_seats ?? 5);
  const additional = Number(row.additional_seats ?? 0);
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    planCode: (row.plan_code === 'ADVANCED' ? 'ADVANCED' : 'PRO') as PlanCode,
    status: String(row.status || 'trialing') as OrganizationSubscription['status'],
    billingCycle: (row.billing_cycle === 'monthly' ? 'monthly' : 'annual') as BillingCycle,
    currencyCode: (row.currency_code as SupportedBillingCurrency) || 'USD',
    includedSeats: included,
    additionalSeats: additional,
    pendingRemovalSeats: Number(row.pending_removal_seats ?? 0),
    totalSeats: Number(row.total_seats ?? included + additional),
    paymentMethodType: (row.payment_method_type as PaymentMethodType) || 'none_trial',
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
    trialExtensionsCount: Number(row.trial_extensions_count ?? 0),
    isLegacyTransition: Boolean(row.is_legacy_transition),
    lastPaymentStatus: row.last_payment_status ? String(row.last_payment_status) : null,
    lastPaymentAt: row.last_payment_at ? String(row.last_payment_at) : null,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

async function writeAdminAuditLog(
  db: SupabaseClient,
  entry: {
    actorUserId: string;
    action: string;
    organizationId?: string | null;
    previousValue?: Record<string, unknown> | null;
    newValue?: Record<string, unknown> | null;
    reason: string;
    origin?: string;
  },
): Promise<void> {
  try {
    await db.from('subscription_admin_audit_logs').insert({
      actor_user_id: entry.actorUserId,
      action: entry.action,
      organization_id: entry.organizationId || null,
      previous_value: entry.previousValue ?? null,
      new_value: entry.newValue ?? null,
      reason: entry.reason,
      origin: entry.origin || 'portal_superadmin',
    });
  } catch {
    // Non-fatal if migration 0015 pending
  }
}

async function loadCatalog(client: SupabaseClient | null): Promise<{
  schemaReady: boolean;
  plans: SubscriptionPlanConfig[];
  bankAccounts: BankTransferAccount[];
  globalSettings: GlobalSubscriptionSettings;
}> {
  if (!client) {
    return {
      schemaReady: false,
      plans: DEFAULT_SUBSCRIPTION_PLANS,
      bankAccounts: DEFAULT_BANK_ACCOUNTS,
      globalSettings: { ...DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS },
    };
  }
  const { data: planRows, error: planErr } = await client
    .from('subscription_plans')
    .select('*')
    .order('included_seats', { ascending: true });

  if (planErr) {
    if (isMissingRelation(planErr)) {
      return {
        schemaReady: false,
        plans: DEFAULT_SUBSCRIPTION_PLANS,
        bankAccounts: DEFAULT_BANK_ACCOUNTS,
        globalSettings: { ...DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS },
      };
    }
    return {
      schemaReady: false,
      plans: DEFAULT_SUBSCRIPTION_PLANS,
      bankAccounts: DEFAULT_BANK_ACCOUNTS,
      globalSettings: { ...DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS },
    };
  }

  const [{ data: featureRows }, { data: bankRows }, { data: settingsRow }] =
    await Promise.all([
      client.from('plan_features').select('*'),
      client
        .from('subscription_bank_accounts')
        .select('*')
        .order('currency_code', { ascending: true }),
      client
        .from('subscription_global_settings')
        .select('*')
        .eq('id', 'default')
        .maybeSingle(),
    ]);

  const plans =
    Array.isArray(planRows) && planRows.length > 0
      ? planRows.map((r) =>
          mapPlanRow(r as Record<string, unknown>, (featureRows || []) as Record<string, unknown>[]),
        )
      : DEFAULT_SUBSCRIPTION_PLANS;

  const bankAccounts =
    Array.isArray(bankRows) && bankRows.length > 0
      ? bankRows.map((r) => mapBankRow(r as Record<string, unknown>))
      : DEFAULT_BANK_ACCOUNTS;

  return {
    schemaReady: true,
    plans,
    bankAccounts,
    globalSettings: mapGlobalSettingsRow(
      (settingsRow as Record<string, unknown> | null) || null,
    ),
  };
}

async function checkIsSuperAdmin(
  authenticatedUserId: string,
  client: SupabaseClient | null,
): Promise<boolean> {
  if (isBootstrapOwner(authenticatedUserId)) return true;
  if (!client) return false;
  try {
    const { data } = await client.rpc('is_platform_superadmin');
    return data === true;
  } catch {
    return false;
  }
}

export async function handleGetSubscriptionPlans(
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const adminClient = createAdminSupabaseClient();
  const cfg = getSupabaseServerConfig();
  const anonClient =
    adminClient ||
    (cfg
      ? createClient(cfg.url, cfg.anonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : null);

  const catalog = await loadCatalog(anonClient);
  // Suppress linter warning for unused options parameter
  void options;

  return {
    status: 200,
    body: {
      schemaReady: catalog.schemaReady,
      plans: catalog.plans,
      featureCatalog: PLAN_FEATURE_CATALOG,
      bankAccounts: catalog.bankAccounts.filter((b) => b.isActive),
      gateways: getPaymentGatewayStatuses(),
    },
  };
}

export async function handleGetSubscriptionState(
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

  const orgId = auth.context.organizationId;
  const userId = auth.context.authenticatedUserId;
  const client = createScopedSupabaseClient(auth.context.userJwt);
  const adminClient = createAdminSupabaseClient();
  const db = adminClient || client;
  const isSuperAdmin = await checkIsSuperAdmin(userId, client);
  const catalog = await loadCatalog(db);

  let subscription: OrganizationSubscription | null = null;
  let paymentMethods: PaymentMethodSummary[] = [];
  let transactions: PaymentTransactionRecord[] = [];
  let invoices: SubscriptionInvoiceRecord[] = [];
  let events: SubscriptionEventRecord[] = [];
  let memberRole: string | null = null;
  let usedSeats = 1;
  let pendingInvites = 0;

  if (db && catalog.schemaReady) {
    const [subRes, myMemberRes, membersRes, invitesRes, pmRes, txRes, invRes, evRes] =
      await Promise.all([
        db
          .from('subscriptions')
          .select('*')
          .eq('organization_id', orgId)
          .maybeSingle(),
        db
          .from('organization_members')
          .select('role, invited_by')
          .eq('organization_id', orgId)
          .eq('user_id', userId)
          .eq('status', 'active')
          .maybeSingle(),
        db
          .from('organization_members')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', orgId)
          .eq('status', 'active'),
        db
          .from('organization_invitations')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', orgId)
          .eq('status', 'pending'),
        db
          .from('payment_methods')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false }),
        db
          .from('payment_transactions')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(30),
        db
          .from('invoices')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(30),
        db
          .from('subscription_events')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(30),
      ]);

    if (subRes.data) {
      subscription = mapSubscriptionRow(subRes.data as Record<string, unknown>);
    }
    memberRole = myMemberRes.data
      ? String((myMemberRes.data as Record<string, unknown>).role)
      : null;
    usedSeats = Math.max(1, membersRes.count ?? 1);
    pendingInvites = invitesRes.count ?? 0;

    paymentMethods = (pmRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      provider: r.provider as PaymentMethodType,
      methodType: String(r.method_type || 'token'),
      brand: r.brand ? String(r.brand) : undefined,
      last4: r.last4 ? String(r.last4) : undefined,
      expMonth: r.exp_month ? Number(r.exp_month) : undefined,
      expYear: r.exp_year ? Number(r.exp_year) : undefined,
      currencyCode: (r.currency_code as SupportedBillingCurrency) || 'USD',
      isDefault: Boolean(r.is_default),
      createdAt: String(r.created_at),
    }));

    transactions = (txRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      subscriptionId: r.subscription_id ? String(r.subscription_id) : null,
      provider: r.provider as PaymentMethodType,
      currencyCode: (r.currency_code as SupportedBillingCurrency) || 'USD',
      amount: Number(r.amount ?? 0),
      status: String(r.status || 'pending') as PaymentTransactionRecord['status'],
      referenceCode: String(r.reference_code || ''),
      proofNote: r.proof_note ? String(r.proof_note) : null,
      verifiedAt: r.verified_at ? String(r.verified_at) : null,
      createdAt: String(r.created_at),
    }));

    invoices = (invRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      invoiceNumber: String(r.invoice_number || ''),
      planCode: (r.plan_code === 'ADVANCED' ? 'ADVANCED' : 'PRO') as PlanCode,
      billingCycle: (r.billing_cycle === 'monthly' ? 'monthly' : 'annual') as BillingCycle,
      currencyCode: (r.currency_code as SupportedBillingCurrency) || 'USD',
      subtotalAmount: Number(r.subtotal_amount ?? 0),
      extraSeatsAmount: Number(r.extra_seats_amount ?? 0),
      totalAmount: Number(r.total_amount ?? 0),
      status: String(r.status || 'open') as SubscriptionInvoiceRecord['status'],
      dueDate: String(r.due_date || ''),
      paidAt: r.paid_at ? String(r.paid_at) : null,
      createdAt: String(r.created_at),
    }));

    events = (evRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      eventType: String(r.event_type || ''),
      summary: String(r.summary || ''),
      createdAt: String(r.created_at),
    }));
  }

  let isInvitedMember = false;
  let hasBillingPermission = false;
  if (db && !isSuperAdmin) {
    const { data: myMemberRow } = await db
      .from('organization_members')
      .select('role, invited_by')
      .eq('organization_id', orgId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle();
    const flags = await resolveMemberInvitationAndBillingFlags(
      db,
      orgId,
      userId,
      (myMemberRow as Record<string, unknown> | null) || null,
    );
    isInvitedMember = flags.isInvitedMember;
    hasBillingPermission = flags.hasBillingPermission;
  }

  const accessCheck = evaluateSubscriptionAccess({
    organizationId: orgId,
    isSuperAdmin,
    memberRole,
    isInvitedMember,
    hasBillingPermission,
    schemaReady: catalog.schemaReady,
    subscription,
    globalSettings: catalog.globalSettings,
  });

  const activePlan = catalog.plans.find((p) => p.code === (subscription?.planCode || 'PRO'));
  const includedSeats = subscription?.includedSeats ?? activePlan?.includedSeats ?? 5;
  const additionalSeats = subscription?.additionalSeats ?? 0;
  const totalSeats = includedSeats + additionalSeats;

  const licenses: LicenseSummary = {
    includedSeats,
    additionalSeats,
    pendingRemovalSeats: subscription?.pendingRemovalSeats ?? 0,
    totalSeats,
    usedSeats,
    pendingInvites,
    availableSeats: Math.max(0, totalSeats - usedSeats - pendingInvites),
  };

  const payload: SubscriptionStatePayload = {
    schemaReady: catalog.schemaReady,
    persistenceMode: catalog.schemaReady ? 'supabase' : 'unavailable',
    warning: catalog.schemaReady
      ? undefined
      : 'Execute as migrations 0014 e 0015 no Supabase para ativar o controlo completo de subscrições.',
    organizationId: orgId,
    plans: catalog.plans,
    featureCatalog: PLAN_FEATURE_CATALOG,
    bankAccounts: catalog.bankAccounts.filter((b) => b.isActive),
    gateways: getPaymentGatewayStatuses(),
    globalSettings: catalog.globalSettings,
    accessCheck,
    subscription,
    licenses,
    trialStatus: computeTrialStatus(subscription),
    paymentMethods,
    transactions,
    invoices,
    events,
    featureAccess: computeFeatureAccessMap(activePlan, subscription),
  };

  return { status: 200, body: payload };
}

const subscriptionActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('start_trial'),
    organizationId: z.string().min(1),
    planCode: z.enum(['PRO', 'ADVANCED']),
    billingCycle: z.enum(['monthly', 'annual']),
    additionalSeats: z.number().int().min(0).max(500).default(0),
    currencyCode: z.enum(['EUR', 'USD', 'GBP', 'AOA', 'BRL']).default('USD'),
    paymentMethodType: z.enum(['none_trial', 'stripe', 'emis_mcx', 'pix', 'bank_transfer']).default('none_trial'),
    referenceNote: z.string().max(300).optional(),
  }),
  z.object({
    action: z.literal('update_seats'),
    organizationId: z.string().min(1),
    additionalSeats: z.number().int().min(0).max(500),
  }),
  z.object({
    action: z.literal('change_plan'),
    organizationId: z.string().min(1),
    planCode: z.enum(['PRO', 'ADVANCED']),
  }),
  z.object({
    action: z.literal('change_billing_cycle'),
    organizationId: z.string().min(1),
    billingCycle: z.enum(['monthly', 'annual']),
  }),
  z.object({
    action: z.literal('submit_bank_transfer'),
    organizationId: z.string().min(1),
    currencyCode: z.enum(['EUR', 'USD', 'GBP', 'AOA', 'BRL']),
    referenceCode: z.string().trim().min(3).max(120),
    proofNote: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal('cancel_renewal'),
    organizationId: z.string().min(1),
  }),
  z.object({
    action: z.literal('resume_renewal'),
    organizationId: z.string().min(1),
  }),
  z.object({
    action: z.literal('check_feature_access'),
    organizationId: z.string().min(1),
    featureKey: z.string().min(2).max(80),
  }),
]);

export async function handlePostSubscriptionAction(
  body: unknown,
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const requestedOrgId =
    body && typeof body === 'object' && typeof (body as Record<string, unknown>).organizationId === 'string'
      ? String((body as Record<string, unknown>).organizationId)
      : undefined;

  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: requestedOrgId,
    overrideMode: options?.overrideAuthMode,
    jwtVerifier: options?.jwtVerifier,
    repositoryFactory: options?.repositoryFactory,
    fallbackTestRepo: options?.fallbackTestRepo,
  });
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const parsed = subscriptionActionSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: 'Dados inválidos.', details: parsed.error.flatten() },
    };
  }
  const input = parsed.data;

  const orgId = auth.context.organizationId;
  const userId = auth.context.authenticatedUserId;
  const adminClient = createAdminSupabaseClient();
  const scopedClient = createScopedSupabaseClient(auth.context.userJwt);
  const db = adminClient || scopedClient;
  const catalog = await loadCatalog(db);

  if (!db || !catalog.schemaReady) {
    return {
      status: 503,
      body: {
        error:
          'Tabela de subscrições ainda não está disponível. Execute a migration 0014_abizmar_subscriptions.sql no Supabase.',
        code: 'SUBSCRIPTIONS_SCHEMA_PENDING',
      },
    };
  }

  if (input.action === 'check_feature_access') {
    const { data: subRow } = await db
      .from('subscriptions')
      .select('*')
      .eq('organization_id', orgId)
      .maybeSingle();
    const sub = subRow ? mapSubscriptionRow(subRow as Record<string, unknown>) : null;
    const plan = catalog.plans.find((p) => p.code === (sub?.planCode || 'PRO'));
    const access = computeFeatureAccessMap(plan, sub);
    return {
      status: 200,
      body: {
        featureKey: input.featureKey,
        allowed: Boolean(access[input.featureKey as FeatureKey]),
        planCode: sub?.planCode || 'PRO',
        status: sub?.status || 'trialing',
      },
    };
  }

  const isSuperAdmin = await checkIsSuperAdmin(userId, scopedClient);
  if (!isSuperAdmin) {
    const { data: myMember } = await db
      .from('organization_members')
      .select('role, invited_by')
      .eq('organization_id', orgId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle();
    const memberRow = (myMember as Record<string, unknown> | null) || null;
    const role = String(memberRow?.role || '').toLowerCase();
    const flags = await resolveMemberInvitationAndBillingFlags(db, orgId, userId, memberRow);

    if (input.action === 'start_trial' && flags.isInvitedMember) {
      return {
        status: 403,
        body: {
          error:
            'Utilizadores convidados não podem ativar um período experimental ou criar uma segunda subscrição. O acesso depende da subscrição da organização.',
          code: 'INVITED_MEMBER_CANNOT_START_TRIAL',
        },
      };
    }

    const canManage =
      (role === 'owner' && !flags.isInvitedMember) ||
      (role === 'admin' && !flags.isInvitedMember) ||
      flags.hasBillingPermission;

    if (!canManage) {
      return {
        status: 403,
        body: {
          error:
            'Apenas o proprietário ou administrador autorizado da organização pode gerir o plano e a faturação.',
          code: 'ORG_ADMIN_REQUIRED',
        },
      };
    }
  }

  if (input.action === 'start_trial') {
    const plan = catalog.plans.find((p) => p.code === input.planCode);
    if (!plan || plan.status === 'inactive' || plan.status === 'archived') {
      return {
        status: 400,
        body: { error: 'Plano indisponível para novas subscrições.' },
      };
    }

    const { data: existing } = await db
      .from('subscriptions')
      .select('*')
      .eq('organization_id', orgId)
      .maybeSingle();

    if (!isSuperAdmin) {
      if (existing && catalog.globalSettings.preventRepeatTrials) {
        return {
          status: 409,
          body: {
            error:
              'Esta organização já utilizou um período experimental. Regularize a subscrição ou contacte o suporte.',
            code: 'TRIAL_ALREADY_USED',
          },
        };
      }
      if (!catalog.globalSettings.newTrialsEnabled || plan.trialEnabled === false) {
        return {
          status: 403,
          body: {
            error: 'Novos períodos experimentais estão temporariamente desativados pela administração.',
            code: 'TRIALS_DISABLED',
          },
        };
      }
    }

    const quote = calculateSubscriptionQuote({
      plan: {
        ...plan,
        trialDays: plan.trialDays || catalog.globalSettings.defaultTrialDays || 30,
      },
      billingCycle: input.billingCycle,
      additionalSeats: input.additionalSeats,
      currencyOverride: input.currencyCode,
    });

    const subPayload = {
      organization_id: orgId,
      plan_code: quote.planCode,
      status: 'trialing',
      billing_cycle: quote.billingCycle,
      currency_code: quote.currencyCode,
      included_seats: quote.includedSeats,
      additional_seats: quote.additionalSeats,
      pending_removal_seats: 0,
      payment_method_type: input.paymentMethodType,
      trial_starts_at: quote.trialStartDate,
      trial_ends_at: quote.trialEndDate,
      current_period_start: quote.trialStartDate,
      current_period_end: quote.trialEndDate,
      cancel_at_period_end: false,
      base_amount: quote.planCyclePrice,
      extra_seats_amount: quote.additionalSeatsSubtotal,
      total_amount: quote.totalCycleAmount,
    };

    const { data: savedSub, error: subErr } = await db
      .from('subscriptions')
      .upsert(subPayload, { onConflict: 'organization_id' })
      .select('*')
      .single();

    if (subErr || !savedSub) {
      return {
        status: 500,
        body: { error: subErr?.message || 'Erro ao ativar período experimental.' },
      };
    }

    await db.from('subscription_items').upsert(
      [
        {
          subscription_id: savedSub.id,
          item_type: 'base_plan',
          quantity: 1,
          unit_amount: quote.planCyclePrice,
          currency_code: quote.currencyCode,
        },
        {
          subscription_id: savedSub.id,
          item_type: 'additional_seat',
          quantity: quote.additionalSeats,
          unit_amount: quote.additionalSeatUnitPrice,
          currency_code: quote.currencyCode,
        },
      ],
      { onConflict: 'subscription_id,item_type' },
    );

    if (input.paymentMethodType === 'bank_transfer' && input.referenceNote) {
      await db.from('payment_transactions').insert({
        organization_id: orgId,
        subscription_id: savedSub.id,
        provider: 'bank_transfer',
        currency_code: quote.currencyCode,
        amount: quote.totalCycleAmount,
        status: 'pending_verification',
        reference_code: input.referenceNote.slice(0, 80),
        proof_note: 'Comprovativo de intenção submetido no registo (verificação pendente).',
      });
    }

    await db.from('subscription_events').insert({
      organization_id: orgId,
      subscription_id: savedSub.id,
      actor_user_id: userId,
      event_type: 'trial_started',
      summary: `Período experimental de ${quote.trialDays} dias ativado no plano ${quote.planCode} (${quote.billingCycle === 'annual' ? 'Anual' : 'Mensal'}, ${quote.totalSeats} licenças).`,
    });

    return {
      status: 200,
      body: {
        ok: true,
        subscription: mapSubscriptionRow(savedSub as Record<string, unknown>),
        quote,
      },
    };
  }

  // Subsequent mutations require an existing subscription
  const { data: currentRow } = await db
    .from('subscriptions')
    .select('*')
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!currentRow) {
    return { status: 404, body: { error: 'Subscrição não encontrada para esta organização.' } };
  }
  const current = mapSubscriptionRow(currentRow as Record<string, unknown>);
  const plan = catalog.plans.find((p) => p.code === current.planCode)!;

  if (input.action === 'update_seats') {
    const isReduction = input.additionalSeats < current.additionalSeats;
    const nextAdditional = isReduction ? current.additionalSeats : input.additionalSeats;
    const pendingRemoval = isReduction
      ? current.additionalSeats - input.additionalSeats
      : 0;

    const quote = calculateSubscriptionQuote({
      plan,
      billingCycle: current.billingCycle,
      additionalSeats: nextAdditional,
      currencyOverride: current.currencyCode,
    });

    const { data: updated, error } = await db
      .from('subscriptions')
      .update({
        additional_seats: nextAdditional,
        pending_removal_seats: pendingRemoval,
        extra_seats_amount: quote.additionalSeatsSubtotal,
        total_amount: quote.totalCycleAmount,
      })
      .eq('id', current.id)
      .select('*')
      .single();

    if (error || !updated) {
      return { status: 500, body: { error: error?.message || 'Erro ao atualizar licenças.' } };
    }

    await db.from('subscription_events').insert({
      organization_id: orgId,
      subscription_id: current.id,
      actor_user_id: userId,
      event_type: isReduction ? 'seats_removal_scheduled' : 'seats_added',
      summary: isReduction
        ? `Remoção de ${pendingRemoval} licença(s) adicional(is) agendada para a próxima renovação.`
        : `Licenças adicionais atualizadas para ${nextAdditional} (total: ${quote.totalSeats}).`,
    });

    return {
      status: 200,
      body: { ok: true, subscription: mapSubscriptionRow(updated as Record<string, unknown>) },
    };
  }

  if (input.action === 'change_plan') {
    const nextPlan = catalog.plans.find((p) => p.code === input.planCode)!;
    const quote = calculateSubscriptionQuote({
      plan: nextPlan,
      billingCycle: current.billingCycle,
      additionalSeats: current.additionalSeats,
      currencyOverride: current.currencyCode,
    });

    const { data: updated, error } = await db
      .from('subscriptions')
      .update({
        plan_code: nextPlan.code,
        included_seats: nextPlan.includedSeats,
        base_amount: quote.planCyclePrice,
        extra_seats_amount: quote.additionalSeatsSubtotal,
        total_amount: quote.totalCycleAmount,
      })
      .eq('id', current.id)
      .select('*')
      .single();

    if (error || !updated) {
      return { status: 500, body: { error: error?.message || 'Erro ao alterar plano.' } };
    }

    await db.from('subscription_events').insert({
      organization_id: orgId,
      subscription_id: current.id,
      actor_user_id: userId,
      event_type: 'plan_changed',
      summary: `Plano alterado de ${current.planCode} para ${nextPlan.code}.`,
    });

    return {
      status: 200,
      body: { ok: true, subscription: mapSubscriptionRow(updated as Record<string, unknown>) },
    };
  }

  if (input.action === 'change_billing_cycle') {
    const quote = calculateSubscriptionQuote({
      plan,
      billingCycle: input.billingCycle,
      additionalSeats: current.additionalSeats,
      currencyOverride: current.currencyCode,
    });

    const { data: updated, error } = await db
      .from('subscriptions')
      .update({
        billing_cycle: input.billingCycle,
        base_amount: quote.planCyclePrice,
        extra_seats_amount: quote.additionalSeatsSubtotal,
        total_amount: quote.totalCycleAmount,
      })
      .eq('id', current.id)
      .select('*')
      .single();

    if (error || !updated) {
      return { status: 500, body: { error: error?.message || 'Erro ao alterar modalidade.' } };
    }

    await db.from('subscription_events').insert({
      organization_id: orgId,
      subscription_id: current.id,
      actor_user_id: userId,
      event_type: 'billing_cycle_changed',
      summary: `Modalidade alterada para ${input.billingCycle === 'annual' ? 'Anual (10 meses / 12)' : 'Mensal'}.`,
    });

    return {
      status: 200,
      body: { ok: true, subscription: mapSubscriptionRow(updated as Record<string, unknown>) },
    };
  }

  if (input.action === 'submit_bank_transfer') {
    const { data: tx, error } = await db
      .from('payment_transactions')
      .insert({
        organization_id: orgId,
        subscription_id: current.id,
        provider: 'bank_transfer',
        currency_code: input.currencyCode,
        amount: current.totalAmount,
        status: 'pending_verification',
        reference_code: input.referenceCode,
        proof_note: input.proofNote || 'Aguardando confirmação pelo Super Admin.',
      })
      .select('*')
      .single();

    if (error || !tx) {
      return { status: 500, body: { error: error?.message || 'Erro ao registar transferência.' } };
    }

    await db
      .from('subscriptions')
      .update({ payment_method_type: 'bank_transfer' })
      .eq('id', current.id);

    await db.from('subscription_events').insert({
      organization_id: orgId,
      subscription_id: current.id,
      actor_user_id: userId,
      event_type: 'bank_transfer_submitted',
      summary: `Transferência bancária submetida (${input.currencyCode}) ref. ${input.referenceCode}. Aguarda verificação.`,
    });

    return { status: 200, body: { ok: true, transaction: tx } };
  }

  if (input.action === 'cancel_renewal' || input.action === 'resume_renewal') {
    const cancelAtEnd = input.action === 'cancel_renewal';
    const { data: updated, error } = await db
      .from('subscriptions')
      .update({ cancel_at_period_end: cancelAtEnd })
      .eq('id', current.id)
      .select('*')
      .single();

    if (error || !updated) {
      return { status: 500, body: { error: error?.message || 'Erro ao atualizar renovação.' } };
    }

    await db.from('subscription_events').insert({
      organization_id: orgId,
      subscription_id: current.id,
      actor_user_id: userId,
      event_type: cancelAtEnd ? 'renewal_cancelled' : 'renewal_resumed',
      summary: cancelAtEnd
        ? 'Renovação automática cancelada (dados preservados integralmente).'
        : 'Renovação automática reativada.',
    });

    return {
      status: 200,
      body: { ok: true, subscription: mapSubscriptionRow(updated as Record<string, unknown>) },
    };
  }

  return { status: 400, body: { error: 'Ação não reconhecida.' } };
}

export async function handlePostPaymentWebhook(
  params: {
    provider: 'stripe' | 'emis_mcx' | 'pix';
    rawBody: string;
    signatureHeader?: string;
    body: unknown;
  },
): Promise<ApiResponseShape> {
  const sig = verifyPaymentWebhookSignature({
    provider: params.provider,
    rawBody: params.rawBody,
    signatureHeader: params.signatureHeader,
  });

  if (!sig.ok) {
    return {
      status: 401,
      body: { error: sig.reason || 'Assinatura do webhook inválida.', code: 'INVALID_WEBHOOK_SIGNATURE' },
    };
  }

  const adminClient = createAdminSupabaseClient();
  if (!adminClient) {
    return { status: 503, body: { error: 'SUPABASE_SERVICE_ROLE_KEY pendente no servidor.' } };
  }

  // Webhook validado criptograficamente; regista auditoria sem expor dados sensíveis
  const ev = (params.body && typeof params.body === 'object' ? params.body : {}) as Record<string, unknown>;
  const externalRef = String(ev.id || ev.reference || `wh-${Date.now()}`);
  const orgId = typeof ev.organizationId === 'string' ? ev.organizationId : null;
  const eventType = String(ev.type || 'payment_webhook');

  if (orgId && /failed|declined|error/i.test(eventType)) {
    const { data: sub } = await adminClient
      .from('subscriptions')
      .select('id, currency_code, total_amount')
      .eq('organization_id', orgId)
      .maybeSingle();
    if (sub) {
      await adminClient.from('payment_transactions').insert({
        organization_id: orgId,
        subscription_id: sub.id,
        provider: params.provider,
        currency_code: String(sub.currency_code || 'USD'),
        amount: Number(sub.total_amount ?? 0),
        status: 'failed',
        reference_code: externalRef,
        external_transaction_id: externalRef,
        proof_note: `Pagamento falhado recebido via webhook (${eventType}). Subscrição não ativada.`,
      });
      await adminClient
        .from('subscriptions')
        .update({ last_payment_status: 'failed', last_payment_at: new Date().toISOString() })
        .eq('id', sub.id);
      await adminClient.from('subscription_events').insert({
        organization_id: orgId,
        subscription_id: sub.id,
        event_type: 'payment_failed_webhook',
        summary: `Pagamento falhado via webhook (${params.provider}) ref. ${externalRef}. Nenhuma ativação efetuada.`,
      });
    }
  } else if (orgId && /succeeded|paid|confirmed/i.test(eventType)) {
    const { data: sub } = await adminClient
      .from('subscriptions')
      .select('id, billing_cycle, currency_code, total_amount')
      .eq('organization_id', orgId)
      .maybeSingle();

    if (sub) {
      const now = new Date();
      const periodEnd = new Date(now.getTime());
      if (sub.billing_cycle === 'annual') periodEnd.setFullYear(periodEnd.getFullYear() + 1);
      else periodEnd.setMonth(periodEnd.getMonth() + 1);

      await adminClient
        .from('subscriptions')
        .update({
          status: 'active',
          current_period_start: now.toISOString(),
          current_period_end: periodEnd.toISOString(),
          last_payment_status: 'succeeded',
          last_payment_at: now.toISOString(),
        })
        .eq('id', sub.id);

      await adminClient.from('payment_transactions').insert({
        organization_id: orgId,
        subscription_id: sub.id,
        provider: params.provider,
        currency_code: String(sub.currency_code || 'USD'),
        amount: Number(sub.total_amount ?? 0),
        status: 'succeeded',
        reference_code: externalRef,
        external_transaction_id: externalRef,
        verified_at: now.toISOString(),
      });

      await adminClient.from('subscription_events').insert({
        organization_id: orgId,
        subscription_id: sub.id,
        event_type: 'payment_confirmed_webhook',
        summary: `Pagamento confirmado por webhook assinado (${params.provider}) ref. ${externalRef}.`,
      });
    }
  }

  return { status: 200, body: { ok: true, received: true, reference: externalRef } };
}

export async function handleGetPortalSubscriptions(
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

  const scopedClient = createScopedSupabaseClient(auth.context.userJwt);
  const isSuperAdmin = await checkIsSuperAdmin(auth.context.authenticatedUserId, scopedClient);
  if (!isSuperAdmin) {
    return {
      status: 403,
      body: {
        error: 'Acesso restrito aos superadministradores do Abizmar.',
        code: 'PORTAL_SUPERADMIN_REQUIRED',
      },
    };
  }

  const db = createAdminSupabaseClient() || scopedClient;
  const catalog = await loadCatalog(db);

  let organizations: PortalOrganizationSubscriptionRow[] = [];
  let subscriptions: PortalSubscriptionsOverview['subscriptions'] = [];
  let pendingTransactions: PortalSubscriptionsOverview['pendingTransactions'] = [];
  let allTransactions: PortalSubscriptionsOverview['allTransactions'] = [];
  let auditLogs: SubscriptionAdminAuditLog[] = [];

  if (db && catalog.schemaReady) {
    const [subsRes, orgsRes, txRes, membersRes, auditRes] = await Promise.all([
      db.from('subscriptions').select('*').order('updated_at', { ascending: false }),
      db.from('organizations').select('id, name, created_by'),
      db
        .from('payment_transactions')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100),
      db.from('organization_members').select('organization_id, user_id, role').eq('status', 'active'),
      db
        .from('subscription_admin_audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100),
    ]);

    const orgNames = new Map<string, string>();
    const orgOwners = new Map<string, string | null>();
    for (const o of orgsRes.data || []) {
      const rec = o as Record<string, unknown>;
      const oid = String(rec.id);
      orgNames.set(oid, String(rec.name));
      orgOwners.set(oid, rec.created_by ? String(rec.created_by) : null);
    }

    const memberCounts = new Map<string, number>();
    for (const m of membersRes.data || []) {
      const rec = m as Record<string, unknown>;
      const oid = String(rec.organization_id);
      memberCounts.set(oid, (memberCounts.get(oid) || 0) + 1);
      if ((rec.role === 'owner' || rec.role === 'admin') && !orgOwners.get(oid)) {
        orgOwners.set(oid, String(rec.user_id));
      }
    }

    const subByOrg = new Map<string, OrganizationSubscription>();
    subscriptions = (subsRes.data || []).map((row) => {
      const s = mapSubscriptionRow(row as Record<string, unknown>);
      subByOrg.set(s.organizationId, s);
      return {
        ...s,
        organizationName: orgNames.get(s.organizationId) || s.organizationId,
        usedSeats: memberCounts.get(s.organizationId) || 1,
      };
    });

    organizations = (orgsRes.data || []).map((o) => {
      const oid = String((o as Record<string, unknown>).id);
      return {
        organizationId: oid,
        organizationName: orgNames.get(oid) || oid,
        adminUserId: orgOwners.get(oid) ?? null,
        usedSeats: memberCounts.get(oid) || 1,
        subscription: subByOrg.get(oid) ?? null,
      };
    });

    allTransactions = (txRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      organizationName: orgNames.get(String(r.organization_id)) || String(r.organization_id),
      subscriptionId: r.subscription_id ? String(r.subscription_id) : null,
      provider: r.provider as PaymentMethodType,
      currencyCode: (r.currency_code as SupportedBillingCurrency) || 'USD',
      amount: Number(r.amount ?? 0),
      status: String(r.status || 'pending') as PaymentTransactionRecord['status'],
      referenceCode: String(r.reference_code || ''),
      proofNote: r.proof_note ? String(r.proof_note) : null,
      verifiedAt: r.verified_at ? String(r.verified_at) : null,
      createdAt: String(r.created_at),
    }));

    pendingTransactions = allTransactions.filter(
      (t) => t.status === 'pending_verification' || t.status === 'pending',
    );

    if (!auditRes.error && Array.isArray(auditRes.data)) {
      auditLogs = auditRes.data.map((r: Record<string, unknown>) => ({
        id: String(r.id),
        actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
        action: String(r.action || ''),
        organizationId: r.organization_id ? String(r.organization_id) : null,
        organizationName: r.organization_id
          ? orgNames.get(String(r.organization_id)) || String(r.organization_id)
          : null,
        previousValue: (r.previous_value as Record<string, unknown> | null) ?? null,
        newValue: (r.new_value as Record<string, unknown> | null) ?? null,
        reason: String(r.reason || ''),
        origin: String(r.origin || 'portal_superadmin'),
        createdAt: String(r.created_at),
      }));
    }
  }

  let mrr = 0;
  let arr = 0;
  let additionalSeatsRevenue = 0;
  let proSubscriptions = 0;
  let advancedSubscriptions = 0;
  let monthlySubscriptions = 0;
  let annualSubscriptions = 0;
  let activeSubscriptions = 0;
  let trialingSubscriptions = 0;
  let pastDueSubscriptions = 0;
  let expiredTrials = 0;
  let cancelledSubscriptions = 0;
  const revenueByPlan = { PRO: 0, ADVANCED: 0 };
  const revenueByCycle = { monthly: 0, annual: 0 };

  for (const s of subscriptions) {
    if (s.planCode === 'PRO') proSubscriptions += 1;
    if (s.planCode === 'ADVANCED') advancedSubscriptions += 1;
    if (s.billingCycle === 'monthly') monthlySubscriptions += 1;
    else annualSubscriptions += 1;

    if (s.status === 'active') {
      activeSubscriptions += 1;
      const monthlyEq = s.billingCycle === 'annual' ? s.totalAmount / 12 : s.totalAmount;
      const annualEq = s.billingCycle === 'annual' ? s.totalAmount : s.totalAmount * 12;
      mrr += monthlyEq;
      arr += annualEq;
      revenueByPlan[s.planCode] += monthlyEq;
      revenueByCycle[s.billingCycle] += monthlyEq;
      additionalSeatsRevenue +=
        s.billingCycle === 'annual' ? s.extraSeatsAmount : s.extraSeatsAmount * 12;
    } else if (s.status === 'trialing') {
      trialingSubscriptions += 1;
    } else if (s.status === 'past_due') {
      pastDueSubscriptions += 1;
    } else if (s.status === 'expired') {
      expiredTrials += 1;
    } else if (s.status === 'cancelled') {
      cancelledSubscriptions += 1;
    }
  }

  const totalEverTrial = activeSubscriptions + expiredTrials + trialingSubscriptions;
  const conversionRatePercent =
    totalEverTrial > 0 ? Math.round((activeSubscriptions / totalEverTrial) * 100) : 0;
  const churnBase = activeSubscriptions + cancelledSubscriptions;
  const churnRatePercent =
    churnBase > 0 ? Math.round((cancelledSubscriptions / churnBase) * 100) : 0;

  const confirmedPayments = allTransactions.filter((t) => t.status === 'succeeded').length;
  const failedPayments = allTransactions.filter((t) => t.status === 'failed').length;

  const payload: PortalSubscriptionsOverview = {
    schemaReady: catalog.schemaReady,
    plans: catalog.plans,
    featureCatalog: PLAN_FEATURE_CATALOG,
    bankAccounts: catalog.bankAccounts,
    gateways: getPaymentGatewayStatuses(),
    globalSettings: catalog.globalSettings,
    kpis: {
      totalOrganizations: organizations.length,
      organizationsWithoutSubscription: organizations.filter((o) => !o.subscription).length,
      mrr: Math.round(mrr * 100) / 100,
      arr: Math.round(arr * 100) / 100,
      proSubscriptions,
      advancedSubscriptions,
      monthlySubscriptions,
      annualSubscriptions,
      activeSubscriptions,
      trialingSubscriptions,
      pastDueSubscriptions,
      expiredTrials,
      convertedFromTrial: activeSubscriptions,
      conversionRatePercent,
      churnRatePercent,
      cancelledSubscriptions,
      pendingPayments: pendingTransactions.length,
      confirmedPayments,
      failedPayments,
      revenueByPlan: {
        PRO: Math.round(revenueByPlan.PRO * 100) / 100,
        ADVANCED: Math.round(revenueByPlan.ADVANCED * 100) / 100,
      },
      revenueByCycle: {
        monthly: Math.round(revenueByCycle.monthly * 100) / 100,
        annual: Math.round(revenueByCycle.annual * 100) / 100,
      },
      additionalSeatsRevenue: Math.round(additionalSeatsRevenue * 100) / 100,
      currencyCode: catalog.plans[0]?.currencyCode || 'USD',
    },
    organizations,
    subscriptions,
    pendingTransactions,
    allTransactions,
    auditLogs,
  };

  return { status: 200, body: payload };
}

const portalSubActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_plan'),
    code: z.enum(['PRO', 'ADVANCED']),
    name: z.string().min(2).max(80).optional(),
    description: z.string().max(400).optional(),
    status: z.enum(['active', 'inactive', 'archived']).optional(),
    isFeatured: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(100).optional(),
    currencyCode: z.enum(['EUR', 'USD', 'GBP', 'AOA', 'BRL']),
    monthlyPrice: z.number().min(0),
    annualMonthsMultiplier: z.number().min(1).max(12),
    annualPriceOverride: z.number().min(0).nullable().optional(),
    includedSeats: z.number().int().min(1).max(10000),
    additionalSeatMonthlyPrice: z.number().min(0),
    additionalSeatAnnualPrice: z.number().min(0),
    maxAdditionalSeats: z.number().int().min(0).max(10000).nullable().optional(),
    trialDays: z.number().int().min(0).max(365),
    trialEnabled: z.boolean().optional(),
    requiresPaymentMethodForTrial: z.boolean().optional(),
    specialConditions: z.string().max(500).optional(),
    isPriceConfigured: z.boolean(),
    enabledFeatures: z.array(z.string()).optional(),
    reason: z.string().max(400).optional(),
  }),
  z.object({
    action: z.literal('update_global_settings'),
    newTrialsEnabled: z.boolean(),
    defaultTrialDays: z.number().int().min(0).max(365),
    trialRequiresPaymentMethod: z.boolean(),
    maxTrialExtensions: z.number().int().min(0).max(20),
    preventRepeatTrials: z.boolean(),
    gracePeriodDays: z.number().int().min(0).max(90),
    allowPastDueAccess: z.boolean(),
    allowPendingPaymentAccess: z.boolean(),
    allowExpiredReadOnly: z.boolean(),
    defaultCurrency: z.enum(['EUR', 'USD', 'GBP', 'AOA', 'BRL']),
    reason: z.string().max(400).optional(),
  }),
  z.object({
    action: z.literal('update_bank_account'),
    currencyCode: z.enum(['EUR', 'USD', 'GBP', 'AOA', 'BRL']),
    bankName: z.string().max(160),
    accountHolder: z.string().max(160),
    ibanOrAccount: z.string().max(120),
    swiftOrBic: z.string().max(40).optional(),
    pixOrReferenceNote: z.string().max(240).optional(),
    isActive: z.boolean().default(true),
  }),
  z.object({
    action: z.literal('verify_transaction'),
    transactionId: z.string().uuid(),
    decision: z.enum(['approve', 'reject']),
    reason: z.string().max(400).optional(),
  }),
  z.object({
    action: z.literal('manage_subscription'),
    organizationId: z.string().min(1),
    operation: z.enum([
      'activate',
      'suspend',
      'reactivate',
      'cancel',
      'extend_trial',
      'change_plan',
      'mark_legacy_transition',
    ]),
    planCode: z.enum(['PRO', 'ADVANCED']).optional(),
    billingCycle: z.enum(['monthly', 'annual']).optional(),
    extendDays: z.number().int().min(1).max(365).optional(),
    reason: z.string().trim().min(3, 'Informe o motivo obrigatório para auditoria.').max(500),
  }),
]);

export async function handlePostPortalSubscriptionsAction(
  body: unknown,
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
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

  const scopedClient = createScopedSupabaseClient(auth.context.userJwt);
  const isSuperAdmin = await checkIsSuperAdmin(auth.context.authenticatedUserId, scopedClient);
  if (!isSuperAdmin) {
    return {
      status: 403,
      body: { error: 'Apenas superadministradores podem alterar planos e confirmar pagamentos.' },
    };
  }

  const parsed = portalSubActionSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Dados inválidos.', details: parsed.error.flatten() } };
  }
  const input = parsed.data;

  const db = createAdminSupabaseClient() || scopedClient;
  if (!db) {
    return { status: 503, body: { error: 'Base de dados Supabase indisponível no servidor.' } };
  }

  const actorId = auth.context.authenticatedUserId;

  if (input.action === 'update_plan') {
    const { data: prevPlan } = await db
      .from('subscription_plans')
      .select('*')
      .eq('code', input.code)
      .maybeSingle();

    const updatePayload: Record<string, unknown> = {
      currency_code: input.currencyCode,
      monthly_price: input.monthlyPrice,
      annual_months_multiplier: input.annualMonthsMultiplier,
      included_seats: input.includedSeats,
      additional_seat_monthly_price: input.additionalSeatMonthlyPrice,
      additional_seat_annual_price: input.additionalSeatAnnualPrice,
      trial_days: input.trialDays,
      is_price_configured: input.isPriceConfigured,
    };
    if (input.name !== undefined) updatePayload.name = input.name;
    if (input.description !== undefined) updatePayload.description = input.description;
    if (input.status !== undefined) updatePayload.status = input.status;
    if (input.isFeatured !== undefined) updatePayload.is_featured = input.isFeatured;
    if (input.sortOrder !== undefined) updatePayload.sort_order = input.sortOrder;
    if (input.annualPriceOverride !== undefined)
      updatePayload.annual_price_override = input.annualPriceOverride;
    if (input.maxAdditionalSeats !== undefined)
      updatePayload.max_additional_seats = input.maxAdditionalSeats;
    if (input.trialEnabled !== undefined) updatePayload.trial_enabled = input.trialEnabled;
    if (input.requiresPaymentMethodForTrial !== undefined)
      updatePayload.requires_payment_method_for_trial = input.requiresPaymentMethodForTrial;
    if (input.specialConditions !== undefined)
      updatePayload.special_conditions = input.specialConditions;

    const { error } = await db
      .from('subscription_plans')
      .update(updatePayload)
      .eq('code', input.code);

    if (error) {
      return { status: 500, body: { error: error.message } };
    }

    if (Array.isArray(input.enabledFeatures)) {
      const enabledSet = new Set(input.enabledFeatures);
      const rows = PLAN_FEATURE_CATALOG.map((f) => ({
        plan_code: input.code,
        feature_key: f.featureKey,
        is_enabled: enabledSet.has(f.featureKey),
      }));
      await db.from('plan_features').upsert(rows, { onConflict: 'plan_code,feature_key' });
    }

    await writeAdminAuditLog(db, {
      actorUserId: actorId,
      action: 'plan_updated',
      previousValue: (prevPlan as Record<string, unknown> | null) ?? null,
      newValue: updatePayload,
      reason: input.reason || `Atualização comercial do plano ${input.code}`,
    });

    return { status: 200, body: { ok: true } };
  }

  if (input.action === 'update_global_settings') {
    const { data: prev } = await db
      .from('subscription_global_settings')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    const payload = {
      id: 'default',
      new_trials_enabled: input.newTrialsEnabled,
      default_trial_days: input.defaultTrialDays,
      trial_requires_payment_method: input.trialRequiresPaymentMethod,
      max_trial_extensions: input.maxTrialExtensions,
      prevent_repeat_trials: input.preventRepeatTrials,
      grace_period_days: input.gracePeriodDays,
      allow_past_due_access: input.allowPastDueAccess,
      allow_pending_payment_access: input.allowPendingPaymentAccess,
      allow_expired_read_only: input.allowExpiredReadOnly,
      default_currency: input.defaultCurrency,
    };

    const { error } = await db
      .from('subscription_global_settings')
      .upsert(payload, { onConflict: 'id' });
    if (error) return { status: 500, body: { error: error.message } };

    await writeAdminAuditLog(db, {
      actorUserId: actorId,
      action: 'global_settings_updated',
      previousValue: (prev as Record<string, unknown> | null) ?? null,
      newValue: payload,
      reason: input.reason || 'Atualização das regras globais de trial e inadimplência',
    });

    return { status: 200, body: { ok: true } };
  }

  if (input.action === 'update_bank_account') {
    const { error } = await db.from('subscription_bank_accounts').upsert(
      {
        id: `bank-${input.currencyCode.toLowerCase()}`,
        currency_code: input.currencyCode,
        bank_name: input.bankName,
        account_holder: input.accountHolder,
        iban_or_account: input.ibanOrAccount,
        swift_or_bic: input.swiftOrBic || '',
        pix_or_reference_note: input.pixOrReferenceNote || '',
        is_active: input.isActive,
      },
      { onConflict: 'currency_code' },
    );
    if (error) return { status: 500, body: { error: error.message } };

    await writeAdminAuditLog(db, {
      actorUserId: actorId,
      action: 'bank_account_updated',
      newValue: {
        currencyCode: input.currencyCode,
        bankName: input.bankName,
        isActive: input.isActive,
      },
      reason: `Atualização da conta bancária oficial (${input.currencyCode})`,
    });

    return { status: 200, body: { ok: true } };
  }

  if (input.action === 'verify_transaction') {
    const { data: tx } = await db
      .from('payment_transactions')
      .select('*')
      .eq('id', input.transactionId)
      .maybeSingle();
    if (!tx) return { status: 404, body: { error: 'Transação não encontrada.' } };

    const nextStatus = input.decision === 'approve' ? 'succeeded' : 'failed';
    await db
      .from('payment_transactions')
      .update({
        status: nextStatus,
        verified_by: actorId,
        verified_at: new Date().toISOString(),
      })
      .eq('id', input.transactionId);

    if (input.decision === 'approve' && tx.subscription_id) {
      const now = new Date();
      const { data: sub } = await db
        .from('subscriptions')
        .select('id, billing_cycle, organization_id')
        .eq('id', tx.subscription_id)
        .maybeSingle();

      if (sub) {
        const end = new Date(now.getTime());
        if (sub.billing_cycle === 'annual') end.setFullYear(end.getFullYear() + 1);
        else end.setMonth(end.getMonth() + 1);

        await db
          .from('subscriptions')
          .update({
            status: 'active',
            suspended_at: null,
            suspension_reason: null,
            current_period_start: now.toISOString(),
            current_period_end: end.toISOString(),
            last_payment_status: 'succeeded',
            last_payment_at: now.toISOString(),
          })
          .eq('id', sub.id);

        await db.from('subscription_events').insert({
          organization_id: sub.organization_id,
          subscription_id: sub.id,
          actor_user_id: actorId,
          event_type: 'bank_transfer_verified',
          summary: `Transferência bancária ref. ${tx.reference_code} aprovada pelo Super Admin. Subscrição ativa.`,
        });
      }
    }

    await writeAdminAuditLog(db, {
      actorUserId: actorId,
      action: input.decision === 'approve' ? 'payment_approved' : 'payment_rejected',
      organizationId: tx.organization_id ? String(tx.organization_id) : null,
      previousValue: { status: tx.status, reference: tx.reference_code },
      newValue: { status: nextStatus },
      reason: input.reason || `Decisão manual (${input.decision}) sobre transferência ${tx.reference_code}`,
    });

    return { status: 200, body: { ok: true, status: nextStatus } };
  }

  if (input.action === 'manage_subscription') {
    const { data: prevSub } = await db
      .from('subscriptions')
      .select('*')
      .eq('organization_id', input.organizationId)
      .maybeSingle();

    const now = new Date();
    const planCode: PlanCode = input.planCode || (prevSub?.plan_code === 'ADVANCED' ? 'ADVANCED' : 'PRO');
    const cycle: BillingCycle =
      input.billingCycle || (prevSub?.billing_cycle === 'monthly' ? 'monthly' : 'annual');
    const updateData: Record<string, unknown> = {};

    if (input.operation === 'suspend') {
      updateData.suspended_at = now.toISOString();
      updateData.suspension_reason = input.reason;
    } else if (input.operation === 'reactivate') {
      updateData.suspended_at = null;
      updateData.suspension_reason = null;
      updateData.status = prevSub?.status === 'cancelled' || prevSub?.status === 'expired' ? 'active' : prevSub?.status || 'active';
    } else if (input.operation === 'cancel') {
      updateData.status = 'cancelled';
      updateData.cancel_at_period_end = true;
    } else if (input.operation === 'activate') {
      const end = new Date(now.getTime());
      if (cycle === 'annual') end.setFullYear(end.getFullYear() + 1);
      else end.setMonth(end.getMonth() + 1);
      updateData.plan_code = planCode;
      updateData.billing_cycle = cycle;
      updateData.status = 'active';
      updateData.suspended_at = null;
      updateData.suspension_reason = null;
      updateData.current_period_start = now.toISOString();
      updateData.current_period_end = end.toISOString();
    } else if (input.operation === 'extend_trial') {
      const extraDays = input.extendDays ?? 14;
      const baseEnd = prevSub?.trial_ends_at
        ? new Date(Math.max(now.getTime(), new Date(String(prevSub.trial_ends_at)).getTime()))
        : now;
      const nextEnd = new Date(baseEnd.getTime() + extraDays * 24 * 60 * 60 * 1000);
      updateData.status = 'trialing';
      updateData.trial_ends_at = nextEnd.toISOString();
      updateData.current_period_end = nextEnd.toISOString();
      updateData.trial_extensions_count = Number(prevSub?.trial_extensions_count ?? 0) + 1;
      updateData.trial_extended_by = actorId;
      updateData.suspended_at = null;
      updateData.suspension_reason = null;
    } else if (input.operation === 'change_plan') {
      updateData.plan_code = planCode;
      updateData.included_seats = planCode === 'ADVANCED' ? 20 : 5;
    } else if (input.operation === 'mark_legacy_transition') {
      updateData.is_legacy_transition = true;
      updateData.grace_period_ends_at = new Date(
        now.getTime() + (input.extendDays ?? 30) * 24 * 60 * 60 * 1000,
      ).toISOString();
    }

    if (prevSub) {
      const { error } = await db
        .from('subscriptions')
        .update(updateData)
        .eq('id', prevSub.id);
      if (error) return { status: 500, body: { error: error.message } };
    } else {
      const trialEnd = new Date(now.getTime() + (input.extendDays ?? 30) * 24 * 60 * 60 * 1000);
      const { error } = await db.from('subscriptions').insert({
        organization_id: input.organizationId,
        plan_code: planCode,
        billing_cycle: cycle,
        status: input.operation === 'activate' ? 'active' : 'trialing',
        included_seats: planCode === 'ADVANCED' ? 20 : 5,
        trial_starts_at: now.toISOString(),
        trial_ends_at: trialEnd.toISOString(),
        current_period_start: now.toISOString(),
        current_period_end: trialEnd.toISOString(),
        ...updateData,
      });
      if (error) return { status: 500, body: { error: error.message } };
    }

    await db.from('subscription_events').insert({
      organization_id: input.organizationId,
      subscription_id: prevSub?.id ?? null,
      actor_user_id: actorId,
      event_type: `admin_${input.operation}`,
      summary: `Intervenção Super Admin (${input.operation}): ${input.reason}`,
    });

    await writeAdminAuditLog(db, {
      actorUserId: actorId,
      action: `subscription_${input.operation}`,
      organizationId: input.organizationId,
      previousValue: (prevSub as Record<string, unknown> | null) ?? null,
      newValue: updateData,
      reason: input.reason,
    });

    return { status: 200, body: { ok: true } };
  }

  return { status: 400, body: { error: 'Ação inválida.' } };
}
