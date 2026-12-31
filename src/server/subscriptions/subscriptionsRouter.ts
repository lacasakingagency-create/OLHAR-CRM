import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { isBootstrapOwner } from '../../features/admin/bootstrapOwner.js';
import {
  calculateSubscriptionQuote,
  computeFeatureAccessMap,
  computeTrialStatus,
  DEFAULT_BANK_ACCOUNTS,
  DEFAULT_SUBSCRIPTION_PLANS,
  PLAN_FEATURE_CATALOG,
} from '../../features/subscriptions/billingCalculator.js';
import type {
  BankTransferAccount,
  BillingCycle,
  FeatureKey,
  LicenseSummary,
  OrganizationSubscription,
  PaymentMethodSummary,
  PaymentMethodType,
  PaymentTransactionRecord,
  PlanCode,
  PortalSubscriptionsOverview,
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
    isPriceConfigured: Boolean(row.is_price_configured),
    currencyCode: (row.currency_code as SupportedBillingCurrency) || defaults.currencyCode,
    monthlyPrice: Number(row.monthly_price ?? 0),
    annualMonthsMultiplier: Number.isFinite(mult) && mult > 0 ? mult : 10,
    annualDiscountPercent: Number((((12 - (Number.isFinite(mult) ? mult : 10)) / 12) * 100).toFixed(2)),
    includedSeats: Number(row.included_seats ?? defaults.includedSeats),
    additionalSeatMonthlyPrice: Number(row.additional_seat_monthly_price ?? 0),
    additionalSeatAnnualPrice: Number(row.additional_seat_annual_price ?? 0),
    trialDays: Number(row.trial_days ?? 30),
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
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

async function loadCatalog(client: SupabaseClient | null): Promise<{
  schemaReady: boolean;
  plans: SubscriptionPlanConfig[];
  bankAccounts: BankTransferAccount[];
}> {
  if (!client) {
    return {
      schemaReady: false,
      plans: DEFAULT_SUBSCRIPTION_PLANS,
      bankAccounts: DEFAULT_BANK_ACCOUNTS,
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
      };
    }
    return {
      schemaReady: false,
      plans: DEFAULT_SUBSCRIPTION_PLANS,
      bankAccounts: DEFAULT_BANK_ACCOUNTS,
    };
  }

  const { data: featureRows } = await client.from('plan_features').select('*');
  const { data: bankRows } = await client
    .from('subscription_bank_accounts')
    .select('*')
    .order('currency_code', { ascending: true });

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

  return { schemaReady: true, plans, bankAccounts };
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
  const client = createScopedSupabaseClient(auth.context.userJwt);
  const catalog = await loadCatalog(client);

  let subscription: OrganizationSubscription | null = null;
  let paymentMethods: PaymentMethodSummary[] = [];
  let transactions: PaymentTransactionRecord[] = [];
  let invoices: SubscriptionInvoiceRecord[] = [];
  let events: SubscriptionEventRecord[] = [];
  let usedSeats = 1;
  let pendingInvites = 0;

  if (client && catalog.schemaReady) {
    const [subRes, membersRes, invitesRes, pmRes, txRes, invRes, evRes] =
      await Promise.all([
        client
          .from('subscriptions')
          .select('*')
          .eq('organization_id', orgId)
          .maybeSingle(),
        client
          .from('organization_members')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', orgId)
          .eq('status', 'active'),
        client
          .from('organization_invitations')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', orgId)
          .eq('status', 'pending'),
        client
          .from('payment_methods')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false }),
        client
          .from('payment_transactions')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(30),
        client
          .from('invoices')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(30),
        client
          .from('subscription_events')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(30),
      ]);

    if (subRes.data) {
      subscription = mapSubscriptionRow(subRes.data as Record<string, unknown>);
    }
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
    persistenceMode: catalog.schemaReady ? 'supabase' : 'local',
    warning: catalog.schemaReady
      ? undefined
      : 'Execute a migration 0014_abizmar_subscriptions.sql no Supabase para persistência completa no servidor.',
    organizationId: orgId,
    plans: catalog.plans,
    featureCatalog: PLAN_FEATURE_CATALOG,
    bankAccounts: catalog.bankAccounts.filter((b) => b.isActive),
    gateways: getPaymentGatewayStatuses(),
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
  const parsed = subscriptionActionSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: 'Dados inválidos.', details: parsed.error.flatten() },
    };
  }
  const input = parsed.data;

  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: input.organizationId,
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

  if (input.action === 'start_trial') {
    const plan = catalog.plans.find((p) => p.code === input.planCode)!;
    const quote = calculateSubscriptionQuote({
      plan,
      billingCycle: input.billingCycle,
      additionalSeats: input.additionalSeats,
      currencyOverride: input.currencyCode,
    });

    const { data: existing } = await db
      .from('subscriptions')
      .select('*')
      .eq('organization_id', orgId)
      .maybeSingle();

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
      trial_starts_at: existing?.trial_starts_at || quote.trialStartDate,
      trial_ends_at: existing?.trial_ends_at || quote.trialEndDate,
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

  if (orgId && /succeeded|paid|confirmed/i.test(eventType)) {
    const { data: sub } = await adminClient
      .from('subscriptions')
      .select('id, billing_cycle')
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
        })
        .eq('id', sub.id);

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

  let subscriptions: PortalSubscriptionsOverview['subscriptions'] = [];
  let pendingTransactions: PortalSubscriptionsOverview['pendingTransactions'] = [];

  if (db && catalog.schemaReady) {
    const [subsRes, orgsRes, txRes, membersRes] = await Promise.all([
      db.from('subscriptions').select('*').order('updated_at', { ascending: false }),
      db.from('organizations').select('id, name'),
      db
        .from('payment_transactions')
        .select('*')
        .eq('status', 'pending_verification')
        .order('created_at', { ascending: false }),
      db.from('organization_members').select('organization_id').eq('status', 'active'),
    ]);

    const orgNames = new Map<string, string>();
    for (const o of orgsRes.data || []) {
      orgNames.set(String((o as Record<string, unknown>).id), String((o as Record<string, unknown>).name));
    }

    const memberCounts = new Map<string, number>();
    for (const m of membersRes.data || []) {
      const oid = String((m as Record<string, unknown>).organization_id);
      memberCounts.set(oid, (memberCounts.get(oid) || 0) + 1);
    }

    subscriptions = (subsRes.data || []).map((row) => {
      const s = mapSubscriptionRow(row as Record<string, unknown>);
      return {
        ...s,
        organizationName: orgNames.get(s.organizationId) || s.organizationId,
        usedSeats: memberCounts.get(s.organizationId) || 1,
      };
    });

    pendingTransactions = (txRes.data || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      organizationName: orgNames.get(String(r.organization_id)) || String(r.organization_id),
      subscriptionId: r.subscription_id ? String(r.subscription_id) : null,
      provider: r.provider as PaymentMethodType,
      currencyCode: (r.currency_code as SupportedBillingCurrency) || 'USD',
      amount: Number(r.amount ?? 0),
      status: String(r.status || 'pending_verification') as PaymentTransactionRecord['status'],
      referenceCode: String(r.reference_code || ''),
      proofNote: r.proof_note ? String(r.proof_note) : null,
      createdAt: String(r.created_at),
    }));
  }

  let mrr = 0;
  let arr = 0;
  let additionalSeatsRevenue = 0;
  let activeSubscriptions = 0;
  let trialingSubscriptions = 0;
  let expiredTrials = 0;
  let cancelledSubscriptions = 0;

  for (const s of subscriptions) {
    if (s.status === 'active') {
      activeSubscriptions += 1;
      const monthlyEq = s.billingCycle === 'annual' ? s.totalAmount / 12 : s.totalAmount;
      mrr += monthlyEq;
      arr += s.billingCycle === 'annual' ? s.totalAmount : s.totalAmount * 12;
      additionalSeatsRevenue +=
        s.billingCycle === 'annual' ? s.extraSeatsAmount : s.extraSeatsAmount * 12;
    } else if (s.status === 'trialing') {
      trialingSubscriptions += 1;
    } else if (s.status === 'expired') {
      expiredTrials += 1;
    } else if (s.status === 'cancelled') {
      cancelledSubscriptions += 1;
    }
  }

  const totalEverTrial = activeSubscriptions + expiredTrials + trialingSubscriptions;
  const conversionRatePercent =
    totalEverTrial > 0 ? Math.round((activeSubscriptions / totalEverTrial) * 100) : 0;

  const payload: PortalSubscriptionsOverview = {
    schemaReady: catalog.schemaReady,
    plans: catalog.plans,
    featureCatalog: PLAN_FEATURE_CATALOG,
    bankAccounts: catalog.bankAccounts,
    gateways: getPaymentGatewayStatuses(),
    kpis: {
      mrr: Math.round(mrr * 100) / 100,
      arr: Math.round(arr * 100) / 100,
      activeSubscriptions,
      trialingSubscriptions,
      expiredTrials,
      convertedFromTrial: activeSubscriptions,
      conversionRatePercent,
      cancelledSubscriptions,
      pendingPayments: pendingTransactions.length,
      additionalSeatsRevenue: Math.round(additionalSeatsRevenue * 100) / 100,
      currencyCode: catalog.plans[0]?.currencyCode || 'USD',
    },
    subscriptions,
    pendingTransactions,
  };

  return { status: 200, body: payload };
}

const portalSubActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_plan'),
    code: z.enum(['PRO', 'ADVANCED']),
    currencyCode: z.enum(['EUR', 'USD', 'GBP', 'AOA', 'BRL']),
    monthlyPrice: z.number().min(0),
    annualMonthsMultiplier: z.number().min(1).max(12),
    includedSeats: z.number().int().min(1).max(10000),
    additionalSeatMonthlyPrice: z.number().min(0),
    additionalSeatAnnualPrice: z.number().min(0),
    trialDays: z.number().int().min(0).max(365),
    isPriceConfigured: z.boolean(),
    enabledFeatures: z.array(z.string()).optional(),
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
  }),
]);

export async function handlePostPortalSubscriptionsAction(
  body: unknown,
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const parsed = portalSubActionSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Dados inválidos.', details: parsed.error.flatten() } };
  }
  const input = parsed.data;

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

  const db = createAdminSupabaseClient() || scopedClient;
  if (!db) {
    return { status: 503, body: { error: 'Base de dados Supabase indisponível no servidor.' } };
  }

  if (input.action === 'update_plan') {
    const { error } = await db
      .from('subscription_plans')
      .update({
        currency_code: input.currencyCode,
        monthly_price: input.monthlyPrice,
        annual_months_multiplier: input.annualMonthsMultiplier,
        included_seats: input.includedSeats,
        additional_seat_monthly_price: input.additionalSeatMonthlyPrice,
        additional_seat_annual_price: input.additionalSeatAnnualPrice,
        trial_days: input.trialDays,
        is_price_configured: input.isPriceConfigured,
      })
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
        verified_by: auth.context.authenticatedUserId,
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
            current_period_start: now.toISOString(),
            current_period_end: end.toISOString(),
          })
          .eq('id', sub.id);

        await db.from('subscription_events').insert({
          organization_id: sub.organization_id,
          subscription_id: sub.id,
          actor_user_id: auth.context.authenticatedUserId,
          event_type: 'bank_transfer_verified',
          summary: `Transferência bancária ref. ${tx.reference_code} aprovada pelo Super Admin. Subscrição ativa.`,
        });
      }
    }

    return { status: 200, body: { ok: true, status: nextStatus } };
  }

  return { status: 400, body: { error: 'Ação inválida.' } };
}
