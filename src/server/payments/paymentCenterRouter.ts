import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { isBootstrapOwner } from '../../features/admin/bootstrapOwner.js';
import {
  calculateSubscriptionQuote,
  DEFAULT_SUBSCRIPTION_PLANS,
} from '../../features/subscriptions/billingCalculator.js';
import type {
  BankAccountRecord,
  CheckoutEligibleMethod,
  CheckoutOptionsPayload,
  CommercialEntityRecord,
  CurrencyMetricsBucket,
  ExchangeRateRecord,
  FinancialInstrumentRecord,
  PaymentAuditLogRecord,
  PaymentCenterOverviewPayload,
  PaymentCenterTransactionRow,
  PaymentMethodConfigRecord,
  PaymentProviderRecord,
  PaymentRefundRecord,
  PaymentWebhookEventRecord,
  SupportedCurrencyRecord,
  TransactionLifecycleStatus,
} from '../../types/paymentCenter.js';
import type {
  BillingCycle,
  PlanCode,
  SubscriptionPlanConfig,
  SupportedBillingCurrency,
} from '../../types/subscriptions.js';
import type { ApiResponseShape } from '../ai/httpRouter.js';
import {
  getSupabaseServerConfig,
  verifyServerRequestAuth,
  type RuntimeEnvironmentMode,
} from '../auth/authMiddleware.js';
import { verifyPaymentWebhookSignature } from '../subscriptions/paymentProviders.js';
import {
  createPayPalOrder,
  getPayPalRuntimeInfo,
  testPayPalConnectivity,
} from './providers/paypalAdapter.js';
import {
  createStripeCheckoutSession,
  createStripeRefund,
  getStripeRuntimeInfo,
  mapStripeEventToLifecycle,
  testStripeConnectivity,
  verifyStripeWebhookSignature,
} from './providers/stripeAdapter.js';
import { getAirTmRuntimeInfo, testAirTmConnectivity } from './providers/airtmAdapter.js';
import { getEmisRuntimeInfo, testEmisConnectivity } from './providers/emisAdapter.js';
import {
  canBankAccountBeExposedInCheckout,
  decryptSensitiveBankPayload,
  encryptSensitiveBankPayload,
  evaluateMethodCheckoutEligibility,
  generateBankTransferReference,
  generatePaymentIdempotencyKey,
  isAllowedTransactionTransition,
  isBankEncryptionConfigured,
  maskAccountIdentifier,
  sanitizeAuditSnapshot,
} from './securityCrypto.js';

interface RouterRuntimeOptions {
  headers?: Record<string, string | string[] | undefined>;
  overrideAuthMode?: RuntimeEnvironmentMode;
}

const CURRENCIES = ['AOA', 'USD', 'EUR', 'GBP', 'BRL'] as const;
const LIFECYCLE_STATES = [
  'NOT_CONFIGURED',
  'CONFIGURED',
  'PENDING_VERIFICATION',
  'PENDING_COMMERCIAL_APPROVAL',
  'TEST_MODE',
  'ACTIVE',
  'SUSPENDED',
  'ERROR',
  'RESTRICTED',
  'DISCONNECTED',
] as const;

function createAdminDb(): SupabaseClient | null {
  const cfg = getSupabaseServerConfig();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!cfg || !serviceKey) return null;
  return createClient(cfg.url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function createScopedDb(jwt?: string): SupabaseClient | null {
  const cfg = getSupabaseServerConfig();
  if (!cfg || !jwt) return null;
  return createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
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

async function isVerifiedSuperAdmin(userId: string, scopedClient: SupabaseClient | null): Promise<boolean> {
  if (isBootstrapOwner(userId)) return true;
  if (!scopedClient) return false;
  try {
    const { data } = await scopedClient.rpc('is_platform_superadmin');
    return data === true;
  } catch {
    return false;
  }
}

export function resolveProviderRuntimeInfo(code: string): {
  configured: boolean;
  environment: 'TEST' | 'LIVE' | 'UNSET';
} {
  if (code === 'stripe') {
    const s = getStripeRuntimeInfo();
    return { configured: s.configured, environment: s.environment };
  }
  if (code === 'paypal') {
    const p = getPayPalRuntimeInfo();
    return { configured: p.configured, environment: p.environment };
  }
  if (code === 'airtm') {
    const a = getAirTmRuntimeInfo();
    return { configured: a.configured, environment: a.environment };
  }
  if (code === 'emis_mcx') {
    const e = getEmisRuntimeInfo();
    return { configured: e.configured, environment: e.environment };
  }
  if (code === 'pix') {
    const ok = Boolean(process.env.PIX_PROVIDER_KEY?.trim() && process.env.PIX_WEBHOOK_SECRET?.trim());
    return { configured: ok, environment: ok ? 'LIVE' : 'UNSET' };
  }
  if (code === 'bank_transfer') {
    return { configured: true, environment: 'LIVE' };
  }
  return { configured: false, environment: 'UNSET' };
}

/**
 * Agregação pura e rigorosa por moeda — NUNCA soma moedas diferentes sem conversão explícita.
 */
export function aggregateMetricsByCurrency(
  transactions: Pick<
    PaymentCenterTransactionRow,
    'currencyCode' | 'grossAmount' | 'feeAmount' | 'netAmount' | 'lifecycleStatus' | 'status'
  >[],
  subscriptions: {
    currencyCode: SupportedBillingCurrency;
    status: string;
    billingCycle: string;
    totalAmount: number;
    extraSeatsAmount: number;
  }[],
): CurrencyMetricsBucket[] {
  const map = new Map<SupportedBillingCurrency, CurrencyMetricsBucket>();
  const ensure = (cur: SupportedBillingCurrency): CurrencyMetricsBucket => {
    const existing = map.get(cur);
    if (existing) return existing;
    const created: CurrencyMetricsBucket = {
      currencyCode: cur,
      grossReceived: 0,
      feesTotal: 0,
      netReceived: 0,
      refundsTotal: 0,
      mrr: 0,
      arr: 0,
      paidCount: 0,
      pendingCount: 0,
      failedCount: 0,
      refundedCount: 0,
      extraSeatsRevenue: 0,
    };
    map.set(cur, created);
    return created;
  };

  for (const tx of transactions) {
    const cur = (CURRENCIES.includes(tx.currencyCode) ? tx.currencyCode : 'USD') as SupportedBillingCurrency;
    const b = ensure(cur);
    const lc = (tx.lifecycleStatus || '').toUpperCase();
    const legacy = (tx.status || '').toLowerCase();
    const isPaid = lc === 'PAID' || legacy === 'succeeded';
    const isRefunded = lc === 'REFUNDED' || lc === 'PARTIALLY_REFUNDED' || legacy === 'refunded';
    const isFailed = lc === 'FAILED' || legacy === 'failed';
    const isPending =
      lc === 'PENDING' ||
      lc === 'PROCESSING' ||
      lc === 'UNDER_REVIEW' ||
      lc === 'CREATED' ||
      legacy === 'pending' ||
      legacy === 'pending_verification';

    if (isPaid) {
      b.grossReceived += tx.grossAmount;
      b.feesTotal += tx.feeAmount;
      b.netReceived += tx.netAmount;
      b.paidCount += 1;
    } else if (isRefunded) {
      b.refundsTotal += tx.grossAmount;
      b.refundedCount += 1;
    } else if (isFailed) {
      b.failedCount += 1;
    } else if (isPending) {
      b.pendingCount += 1;
    }
  }

  for (const s of subscriptions) {
    if (s.status !== 'active') continue;
    const cur = (CURRENCIES.includes(s.currencyCode) ? s.currencyCode : 'USD') as SupportedBillingCurrency;
    const b = ensure(cur);
    const monthly = s.billingCycle === 'annual' ? s.totalAmount / 12 : s.totalAmount;
    const seatsMonthly = s.billingCycle === 'annual' ? s.extraSeatsAmount / 12 : s.extraSeatsAmount;
    b.mrr += monthly;
    b.arr += monthly * 12;
    b.extraSeatsRevenue += seatsMonthly;
  }

  return Array.from(map.values()).map((b) => ({
    ...b,
    grossReceived: round2(b.grossReceived),
    feesTotal: round2(b.feesTotal),
    netReceived: round2(b.netReceived),
    refundsTotal: round2(b.refundsTotal),
    mrr: round2(b.mrr),
    arr: round2(b.arr),
    extraSeatsRevenue: round2(b.extraSeatsRevenue),
  }));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function computeDateCutoff(range: string, startDate?: string, endDate?: string): { from?: number; to?: number } {
  const now = new Date();
  if (range === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return { from: start };
  }
  if (range === '7d') return { from: now.getTime() - 7 * 86_400_000 };
  if (range === '30d') return { from: now.getTime() - 30 * 86_400_000 };
  if (range === 'month') {
    return { from: new Date(now.getFullYear(), now.getMonth(), 1).getTime() };
  }
  if (range === 'year') {
    return { from: new Date(now.getFullYear(), 0, 1).getTime() };
  }
  if (range === 'custom') {
    return {
      from: startDate ? new Date(startDate).getTime() : undefined,
      to: endDate ? new Date(endDate).getTime() + 86_399_999 : undefined,
    };
  }
  return {};
}

function fallbackProviders(): PaymentProviderRecord[] {
  const defs: Array<Omit<PaymentProviderRecord, 'runtimeConfigured' | 'detectedEnvironment'>> = [
    {
      code: 'stripe',
      displayName: 'Stripe',
      category: 'GATEWAY',
      hasBackendAdapter: true,
      isAutomatic: true,
      supportsOneTime: true,
      supportsRecurring: true,
      envKeysHint: 'STRIPE_SECRET_KEY + STRIPE_WEBHOOK_SECRET',
      documentationNote: 'Checkout, subscrições recorrentes, reembolsos e webhooks assinados.',
    },
    {
      code: 'paypal',
      displayName: 'PayPal',
      category: 'WALLET',
      hasBackendAdapter: true,
      isAutomatic: true,
      supportsOneTime: true,
      supportsRecurring: false,
      envKeysHint: 'PAYPAL_CLIENT_ID + PAYPAL_CLIENT_SECRET + PAYPAL_WEBHOOK_ID',
      documentationNote: 'Orders v2 REST API. Confirmar elegibilidade comercial da entidade.',
    },
    {
      code: 'airtm',
      displayName: 'AirTM Payins',
      category: 'WALLET',
      hasBackendAdapter: true,
      isAutomatic: true,
      supportsOneTime: true,
      supportsRecurring: false,
      envKeysHint: 'AIRTM_API_KEY + AIRTM_PAYINS_BASE_URL + AIRTM_WEBHOOK_SECRET',
      documentationNote: 'Totalmente separado das contas virtuais pessoais e do cartão de despesas.',
    },
    {
      code: 'emis_mcx',
      displayName: 'EMIS / MULTICAIXA Express & GPO',
      category: 'LOCAL_PAYMENT',
      hasBackendAdapter: true,
      isAutomatic: true,
      supportsOneTime: true,
      supportsRecurring: false,
      envKeysHint: 'EMIS_MCX_MERCHANT_ID + EMIS_MCX_API_KEY + EMIS_MCX_WEBHOOK_SECRET',
      documentationNote: 'PENDING_COMMERCIAL_APPROVAL até conclusão do contrato comercial.',
    },
    {
      code: 'pix',
      displayName: 'Pix (Brasil)',
      category: 'LOCAL_PAYMENT',
      hasBackendAdapter: true,
      isAutomatic: true,
      supportsOneTime: true,
      supportsRecurring: false,
      envKeysHint: 'PIX_PROVIDER_KEY + PIX_WEBHOOK_SECRET',
      documentationNote: 'Requer entidade brasileira registada e provedor Pix.',
    },
    {
      code: 'bank_transfer',
      displayName: 'Transferência Bancária Manual',
      category: 'BANK_TRANSFER',
      hasBackendAdapter: true,
      isAutomatic: false,
      supportsOneTime: true,
      supportsRecurring: false,
      envKeysHint: 'Contas BUSINESS verificadas no Payment Center',
      documentationNote: 'Validação humana obrigatória pelo Super Admin após conferência bancária.',
    },
  ];
  return defs.map((d) => {
    const rt = resolveProviderRuntimeInfo(d.code);
    return { ...d, runtimeConfigured: rt.configured, detectedEnvironment: rt.environment };
  });
}

async function writePaymentAuditLog(
  db: SupabaseClient | null,
  params: {
    actorUserId: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    organizationId?: string | null;
    commercialEntityId?: string | null;
    previousValue?: Record<string, unknown> | null;
    newValue?: Record<string, unknown> | null;
    reason: string;
  },
): Promise<void> {
  if (!db) return;
  try {
    await db.from('payment_audit_logs').insert({
      actor_user_id: params.actorUserId,
      action: params.action,
      target_type: params.targetType,
      target_id: params.targetId || null,
      organization_id: params.organizationId || null,
      commercial_entity_id: params.commercialEntityId || null,
      previous_value: sanitizeAuditSnapshot(params.previousValue),
      new_value: sanitizeAuditSnapshot(params.newValue),
      reason: params.reason,
    });
  } catch {
    // Non-blocking audit fallback if migration 0016 not yet applied
  }
}

export async function handleGetPaymentCenterOverview(
  query: {
    range?: string;
    startDate?: string;
    endDate?: string;
    country?: string;
    currency?: string;
    gateway?: string;
    plan?: string;
    organizationId?: string;
  },
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    overrideMode: options?.overrideAuthMode,
  });
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }
  const scoped = createScopedDb(auth.context.userJwt);
  const superAdmin = await isVerifiedSuperAdmin(auth.context.authenticatedUserId, scoped);
  if (!superAdmin) {
    return {
      status: 403,
      body: {
        error: 'Acesso exclusivo ao Super Admin autorizado.',
        code: 'PAYMENT_CENTER_SUPERADMIN_REQUIRED',
      },
    };
  }

  const range = query.range || '30d';
  const db = createAdminDb() || scoped;
  const baseProviders = fallbackProviders();

  const emptyPayload: PaymentCenterOverviewPayload = {
    schemaReady: false,
    warning: db
      ? 'Execute a migration 0016_abizmar_payment_center.sql no Supabase para ativar o histórico completo.'
      : 'SUPABASE_SERVICE_ROLE_KEY pendente no servidor para leitura global do Payment Center.',
    encryptionConfigured: isBankEncryptionConfigured(),
    filtersApplied: {
      range,
      country: query.country,
      currency: query.currency,
      gateway: query.gateway,
      plan: query.plan,
      organizationId: query.organizationId,
      startDate: query.startDate,
      endDate: query.endDate,
    },
    totals: {
      activeSubscriptions: 0,
      trialingSubscriptions: 0,
      expiredSubscriptions: 0,
      cancelledSubscriptions: 0,
      pendingPayments: 0,
      failedPayments: 0,
      refundedPayments: 0,
      conversionRatePercent: 0,
    },
    byCurrency: [],
    byPlan: [],
    byGateway: [],
    byCountry: [],
    entities: [],
    providers: baseProviders,
    methods: [],
    bankAccounts: [],
    expenseInstruments: [],
    currencies: [],
    exchangeRates: [],
    transactions: [],
    refunds: [],
    webhookEvents: [],
    auditLogs: [],
  };

  if (!db) return { status: 200, body: emptyPayload };

  const [
    entRes,
    provRes,
    methRes,
    bankRes,
    instRes,
    curRes,
    fxRes,
    orgsRes,
    subsRes,
    txRes,
    refRes,
    whRes,
    auditRes,
  ] = await Promise.all([
    db.from('commercial_entities').select('*').order('is_primary', { ascending: false }),
    db.from('payment_providers').select('*').order('code'),
    db.from('payment_methods_config').select('*').order('category').order('name'),
    db.from('bank_accounts').select('*').order('created_at', { ascending: false }),
    db.from('financial_instruments').select('*').order('created_at', { ascending: false }),
    db.from('supported_currencies').select('*').order('is_default', { ascending: false }),
    db.from('currency_exchange_rates').select('*').order('effective_at', { ascending: false }).limit(50),
    db.from('organizations').select('id, name'),
    db.from('subscriptions').select('*'),
    db.from('payment_transactions').select('*').order('created_at', { ascending: false }).limit(300),
    db.from('payment_refunds').select('*').order('created_at', { ascending: false }).limit(100),
    db.from('payment_webhook_events').select('*').order('received_at', { ascending: false }).limit(100),
    db.from('payment_audit_logs').select('*').order('created_at', { ascending: false }).limit(120),
  ]);

  if (entRes.error && isMissingRelation(entRes.error)) {
    return { status: 200, body: emptyPayload };
  }

  const orgNameMap = new Map<string, string>();
  for (const o of (orgsRes.data || []) as Record<string, unknown>[]) {
    orgNameMap.set(String(o.id), String(o.name || 'Organização'));
  }

  const entities: CommercialEntityRecord[] = ((entRes.data || []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    code: String(r.code),
    legalName: String(r.legal_name),
    tradeName: String(r.trade_name),
    countryCode: String(r.country_code),
    registrationNumber: String(r.registration_number || ''),
    taxId: String(r.tax_id || ''),
    address: String(r.address || ''),
    allowedCurrencies: (Array.isArray(r.allowed_currencies) ? r.allowed_currencies : ['AOA']) as SupportedBillingCurrency[],
    responsibleName: String(r.responsible_name || ''),
    isPrimary: Boolean(r.is_primary),
    verificationStatus: (r.verification_status as CommercialEntityRecord['verificationStatus']) || 'PENDING_VERIFICATION',
    createdAt: r.created_at ? String(r.created_at) : undefined,
  }));
  const entityNameMap = new Map(entities.map((e) => [e.id, e.tradeName]));

  const providers: PaymentProviderRecord[] =
    (provRes.data || []).length > 0
      ? ((provRes.data || []) as Record<string, unknown>[]).map((r) => {
          const code = String(r.code);
          const rt = resolveProviderRuntimeInfo(code);
          return {
            code,
            displayName: String(r.display_name),
            category: r.category as PaymentProviderRecord['category'],
            hasBackendAdapter: Boolean(r.has_backend_adapter),
            isAutomatic: Boolean(r.is_automatic),
            supportsOneTime: Boolean(r.supports_one_time),
            supportsRecurring: Boolean(r.supports_recurring),
            envKeysHint: String(r.env_keys_hint || ''),
            documentationNote: String(r.documentation_note || ''),
            runtimeConfigured: rt.configured,
            detectedEnvironment: rt.environment,
          };
        })
      : baseProviders;
  const provRuntimeMap = new Map(providers.map((p) => [p.code, p.runtimeConfigured]));

  const methods: PaymentMethodConfigRecord[] = ((methRes.data || []) as Record<string, unknown>[]).map((r) => {
    const providerCode = String(r.provider_code);
    const rec: PaymentMethodConfigRecord = {
      id: String(r.id),
      internalKey: String(r.internal_key),
      name: String(r.name),
      category: r.category as PaymentMethodConfigRecord['category'],
      providerCode,
      commercialEntityId: r.commercial_entity_id ? String(r.commercial_entity_id) : null,
      commercialEntityName: r.commercial_entity_id ? entityNameMap.get(String(r.commercial_entity_id)) || null : null,
      supportedCountries: Array.isArray(r.supported_countries) ? (r.supported_countries as string[]) : [],
      supportedCurrencies: (Array.isArray(r.supported_currencies) ? r.supported_currencies : []) as SupportedBillingCurrency[],
      isAutomatic: Boolean(r.is_automatic),
      supportsOneTime: Boolean(r.supports_one_time),
      supportsRecurring: Boolean(r.supports_recurring),
      environment: r.environment === 'LIVE' ? 'LIVE' : 'TEST',
      credentialsRef: String(r.credentials_ref || ''),
      integrationStatus: (r.integration_status as PaymentMethodConfigRecord['integrationStatus']) || 'NOT_CONFIGURED',
      commercialEligibilityStatus: (r.commercial_eligibility_status as PaymentMethodConfigRecord['commercialEligibilityStatus']) || 'PENDING_COMMERCIAL_APPROVAL',
      operationalStatus: (r.operational_status as PaymentMethodConfigRecord['operationalStatus']) || 'NOT_CONFIGURED',
      testsPassed: Boolean(r.tests_passed),
      superadminAuthorized: Boolean(r.superadmin_authorized),
      feePercent: Number(r.fee_percent ?? 0),
      feeFixed: Number(r.fee_fixed ?? 0),
      confirmationEta: String(r.confirmation_eta || ''),
      instructions: String(r.instructions || ''),
      lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : null,
      lastError: r.last_error ? String(r.last_error) : null,
      checkoutEligible: false,
    };
    rec.checkoutEligible = evaluateMethodCheckoutEligibility({
      method: rec,
      runtimeConfigured: Boolean(provRuntimeMap.get(providerCode)),
    });
    return rec;
  });

  const bankAccounts: BankAccountRecord[] = ((bankRes.data || []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    providerCode: String(r.provider_code || 'bank_transfer'),
    accountName: String(r.account_name),
    institutionName: String(r.institution_name),
    accountHolder: String(r.account_holder),
    ownershipType: r.ownership_type === 'BUSINESS' ? 'BUSINESS' : 'PERSONAL',
    countryCode: String(r.country_code),
    currencyCode: r.currency_code as SupportedBillingCurrency,
    accountType: String(r.account_type || 'checking'),
    maskedIdentifier: String(r.masked_identifier || 'Não definido'),
    swiftOrBic: String(r.swift_or_bic || ''),
    localBankCode: String(r.local_bank_code || ''),
    accountReference: String(r.account_reference || ''),
    commercialEntityId: r.commercial_entity_id ? String(r.commercial_entity_id) : null,
    commercialEntityName: r.commercial_entity_id ? entityNameMap.get(String(r.commercial_entity_id)) || null : null,
    allowedUsage: (r.allowed_usage as BankAccountRecord['allowedUsage']) || 'internal_only',
    restrictions: String(r.restrictions || ''),
    proofRef: String(r.proof_ref || ''),
    validationStatus: (r.validation_status as BankAccountRecord['validationStatus']) || 'PENDING_VERIFICATION',
    operationalStatus: (r.operational_status as BankAccountRecord['operationalStatus']) || 'PENDING_VERIFICATION',
    isCheckoutEligible: Boolean(r.is_checkout_eligible),
    hasEncryptedPayload: Boolean(r.encrypted_sensitive_payload),
    createdAt: r.created_at ? String(r.created_at) : undefined,
  }));

  const expenseInstruments: FinancialInstrumentRecord[] = ((instRes.data || []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    providerCode: String(r.provider_code || 'airtm'),
    label: String(r.label),
    instrumentType: (r.instrument_type as FinancialInstrumentRecord['instrumentType']) || 'virtual_card',
    currencyCode: r.currency_code as SupportedBillingCurrency,
    holderName: String(r.holder_name),
    last4: r.last4 ? String(r.last4) : null,
    commercialEntityId: r.commercial_entity_id ? String(r.commercial_entity_id) : null,
    purposeNote: String(r.purpose_note || ''),
    status: (r.status as FinancialInstrumentRecord['status']) || 'ACTIVE',
  }));

  const currencies: SupportedCurrencyRecord[] = ((curRes.data || []) as Record<string, unknown>[]).map((r) => ({
    code: r.code as SupportedBillingCurrency,
    name: String(r.name),
    symbol: String(r.symbol),
    decimalPlaces: Number(r.decimal_places ?? 2),
    roundingMode: (r.rounding_mode as SupportedCurrencyRecord['roundingMode']) || 'half_up',
    isDefault: Boolean(r.is_default),
    isActive: Boolean(r.is_active),
    allowedCountries: Array.isArray(r.allowed_countries) ? (r.allowed_countries as string[]) : [],
    allowedProviders: Array.isArray(r.allowed_providers) ? (r.allowed_providers as string[]) : [],
  }));

  const exchangeRates: ExchangeRateRecord[] = ((fxRes.data || []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    baseCurrency: r.base_currency as SupportedBillingCurrency,
    quoteCurrency: r.quote_currency as SupportedBillingCurrency,
    rate: Number(r.rate),
    source: String(r.source || 'superadmin_manual'),
    effectiveAt: String(r.effective_at),
  }));

  const allSubs = ((subsRes.data || []) as Record<string, unknown>[]).map((s) => ({
    id: String(s.id),
    organizationId: String(s.organization_id),
    planCode: String(s.plan_code || 'PRO'),
    status: String(s.status || 'expired'),
    billingCycle: String(s.billing_cycle || 'annual'),
    currencyCode: (s.currency_code as SupportedBillingCurrency) || 'USD',
    totalAmount: Number(s.total_amount ?? 0),
    extraSeatsAmount: Number(s.extra_seats_amount ?? 0),
  }));
  const subById = new Map(allSubs.map((s) => [s.id, s]));

  const cutoff = computeDateCutoff(range, query.startDate, query.endDate);
  const allTxRows: PaymentCenterTransactionRow[] = ((txRes.data || []) as Record<string, unknown>[]).map((r) => {
    const gross = Number(r.gross_amount ?? r.amount ?? 0);
    const fee = Number(r.fee_amount ?? 0);
    const net = Number(r.net_amount ?? Math.max(0, gross - fee));
    const legacy = String(r.status || 'pending');
    const derivedLifecycle: TransactionLifecycleStatus =
      (r.lifecycle_status as TransactionLifecycleStatus) ||
      (legacy === 'succeeded'
        ? 'PAID'
        : legacy === 'failed'
          ? 'FAILED'
          : legacy === 'refunded'
            ? 'REFUNDED'
            : legacy === 'cancelled'
              ? 'CANCELLED'
              : legacy === 'pending_verification'
                ? 'UNDER_REVIEW'
                : 'PENDING');
    return {
      id: String(r.id),
      organizationId: String(r.organization_id),
      organizationName: orgNameMap.get(String(r.organization_id)) || 'Organização',
      subscriptionId: r.subscription_id ? String(r.subscription_id) : null,
      commercialEntityId: r.commercial_entity_id ? String(r.commercial_entity_id) : null,
      commercialEntityName: r.commercial_entity_id ? entityNameMap.get(String(r.commercial_entity_id)) || null : null,
      provider: String(r.provider || 'bank_transfer'),
      countryCode: r.country_code ? String(r.country_code) : null,
      currencyCode: (r.currency_code as SupportedBillingCurrency) || 'USD',
      grossAmount: gross,
      feeAmount: fee,
      netAmount: net,
      chargedCurrency: String(r.charged_currency || r.currency_code || 'USD'),
      settledCurrency: r.settled_currency ? String(r.settled_currency) : null,
      settlementAmount: r.settlement_amount !== null && r.settlement_amount !== undefined ? Number(r.settlement_amount) : null,
      exchangeRateUsed: r.exchange_rate_used !== null && r.exchange_rate_used !== undefined ? Number(r.exchange_rate_used) : null,
      exchangeRateDate: r.exchange_rate_date ? String(r.exchange_rate_date) : null,
      status: legacy,
      lifecycleStatus: derivedLifecycle,
      referenceCode: String(r.reference_code || ''),
      externalTransactionId: r.external_transaction_id ? String(r.external_transaction_id) : null,
      proofNote: r.proof_note ? String(r.proof_note) : null,
      proofFileRef: r.proof_file_ref ? String(r.proof_file_ref) : null,
      expiresAt: r.expires_at ? String(r.expires_at) : null,
      verifiedAt: r.verified_at ? String(r.verified_at) : null,
      createdAt: String(r.created_at),
    };
  });

  const filteredTx = allTxRows.filter((tx) => {
    const t = new Date(tx.createdAt).getTime();
    if (cutoff.from && t < cutoff.from) return false;
    if (cutoff.to && t > cutoff.to) return false;
    if (query.currency && query.currency !== 'ALL' && tx.currencyCode !== query.currency) return false;
    if (query.gateway && query.gateway !== 'ALL' && tx.provider !== query.gateway) return false;
    if (query.country && query.country !== 'ALL' && (tx.countryCode || '').toUpperCase() !== query.country.toUpperCase()) return false;
    if (query.organizationId && query.organizationId !== 'ALL' && tx.organizationId !== query.organizationId) return false;
    if (query.plan && query.plan !== 'ALL') {
      const s = tx.subscriptionId ? subById.get(tx.subscriptionId) : null;
      if (!s || s.planCode !== query.plan) return false;
    }
    return true;
  });

  const filteredSubs = allSubs.filter((s) => {
    if (query.currency && query.currency !== 'ALL' && s.currencyCode !== query.currency) return false;
    if (query.plan && query.plan !== 'ALL' && s.planCode !== query.plan) return false;
    if (query.organizationId && query.organizationId !== 'ALL' && s.organizationId !== query.organizationId) return false;
    return true;
  });

  const byCurrency = aggregateMetricsByCurrency(filteredTx, filteredSubs);

  const planAgg = new Map<string, { planCode: string; currencyCode: SupportedBillingCurrency; amount: number; count: number }>();
  const gwAgg = new Map<string, { provider: string; currencyCode: SupportedBillingCurrency; amount: number; count: number }>();
  const ctryAgg = new Map<string, { countryCode: string; currencyCode: SupportedBillingCurrency; amount: number; count: number }>();

  for (const tx of filteredTx) {
    if (tx.lifecycleStatus !== 'PAID' && tx.status !== 'succeeded') continue;
    const planCode = (tx.subscriptionId ? subById.get(tx.subscriptionId)?.planCode : null) || 'N/D';
    const pk = `${planCode}:${tx.currencyCode}`;
    const pCur = planAgg.get(pk) || { planCode, currencyCode: tx.currencyCode, amount: 0, count: 0 };
    pCur.amount = round2(pCur.amount + tx.netAmount);
    pCur.count += 1;
    planAgg.set(pk, pCur);

    const gk = `${tx.provider}:${tx.currencyCode}`;
    const gCur = gwAgg.get(gk) || { provider: tx.provider, currencyCode: tx.currencyCode, amount: 0, count: 0 };
    gCur.amount = round2(gCur.amount + tx.netAmount);
    gCur.count += 1;
    gwAgg.set(gk, gCur);

    const cc = tx.countryCode || 'N/D';
    const ck = `${cc}:${tx.currencyCode}`;
    const cCur = ctryAgg.get(ck) || { countryCode: cc, currencyCode: tx.currencyCode, amount: 0, count: 0 };
    cCur.amount = round2(cCur.amount + tx.netAmount);
    cCur.count += 1;
    ctryAgg.set(ck, cCur);
  }

  const activeSubs = filteredSubs.filter((s) => s.status === 'active').length;
  const trialingSubs = filteredSubs.filter((s) => s.status === 'trialing').length;
  const expiredSubs = filteredSubs.filter((s) => s.status === 'expired').length;
  const cancelledSubs = filteredSubs.filter((s) => s.status === 'cancelled').length;
  const denom = activeSubs + trialingSubs + expiredSubs;
  const conversionRatePercent = denom > 0 ? round2((activeSubs / denom) * 100) : 0;

  const refunds: PaymentRefundRecord[] = ((refRes.data || []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    transactionId: String(r.transaction_id),
    organizationId: String(r.organization_id),
    amount: Number(r.amount),
    currencyCode: r.currency_code as SupportedBillingCurrency,
    reason: String(r.reason),
    externalRefundId: r.external_refund_id ? String(r.external_refund_id) : null,
    status: r.status as PaymentRefundRecord['status'],
    createdAt: String(r.created_at),
  }));

  const webhookEvents: PaymentWebhookEventRecord[] = ((whRes.data || []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    providerCode: String(r.provider_code),
    externalEventId: String(r.external_event_id),
    eventType: String(r.event_type),
    signatureValid: Boolean(r.signature_valid),
    processingStatus: r.processing_status as PaymentWebhookEventRecord['processingStatus'],
    errorMessage: r.error_message ? String(r.error_message) : null,
    receivedAt: String(r.received_at),
    processedAt: r.processed_at ? String(r.processed_at) : null,
  }));

  const auditLogs: PaymentAuditLogRecord[] = ((auditRes.data || []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
    action: String(r.action),
    targetType: String(r.target_type),
    targetId: r.target_id ? String(r.target_id) : null,
    organizationId: r.organization_id ? String(r.organization_id) : null,
    commercialEntityId: r.commercial_entity_id ? String(r.commercial_entity_id) : null,
    previousValue: (r.previous_value as Record<string, unknown> | null) || null,
    newValue: (r.new_value as Record<string, unknown> | null) || null,
    reason: String(r.reason || ''),
    createdAt: String(r.created_at),
  }));

  const payload: PaymentCenterOverviewPayload = {
    schemaReady: true,
    encryptionConfigured: isBankEncryptionConfigured(),
    filtersApplied: emptyPayload.filtersApplied,
    totals: {
      activeSubscriptions: activeSubs,
      trialingSubscriptions: trialingSubs,
      expiredSubscriptions: expiredSubs,
      cancelledSubscriptions: cancelledSubs,
      pendingPayments: filteredTx.filter(
        (t) =>
          t.lifecycleStatus === 'PENDING' ||
          t.lifecycleStatus === 'UNDER_REVIEW' ||
          t.lifecycleStatus === 'PROCESSING' ||
          t.status === 'pending' ||
          t.status === 'pending_verification',
      ).length,
      failedPayments: filteredTx.filter((t) => t.lifecycleStatus === 'FAILED' || t.status === 'failed').length,
      refundedPayments: filteredTx.filter(
        (t) => t.lifecycleStatus === 'REFUNDED' || t.lifecycleStatus === 'PARTIALLY_REFUNDED',
      ).length,
      conversionRatePercent,
    },
    byCurrency,
    byPlan: Array.from(planAgg.values()),
    byGateway: Array.from(gwAgg.values()),
    byCountry: Array.from(ctryAgg.values()),
    entities,
    providers,
    methods,
    bankAccounts,
    expenseInstruments,
    currencies,
    exchangeRates,
    transactions: filteredTx,
    refunds,
    webhookEvents,
    auditLogs,
  };

  return { status: 200, body: payload };
}

const paymentCenterActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('upsert_entity'),
    id: z.string().uuid().optional(),
    code: z.string().trim().min(2).max(40),
    legalName: z.string().trim().min(2).max(200),
    tradeName: z.string().trim().min(2).max(160),
    countryCode: z.string().trim().length(2),
    registrationNumber: z.string().max(80).default(''),
    taxId: z.string().max(80).default(''),
    address: z.string().max(300).default(''),
    allowedCurrencies: z.array(z.enum(CURRENCIES)).min(1),
    responsibleName: z.string().max(120).default(''),
    isPrimary: z.boolean().default(false),
    verificationStatus: z.enum(['PENDING_VERIFICATION', 'VERIFIED', 'RESTRICTED', 'SUSPENDED']).default('PENDING_VERIFICATION'),
    reason: z.string().trim().min(3).max(400),
  }),
  z.object({
    action: z.literal('upsert_payment_method'),
    id: z.string().uuid().optional(),
    internalKey: z.string().trim().min(2).max(80),
    name: z.string().trim().min(2).max(160),
    category: z.enum(['GATEWAY', 'WALLET', 'LOCAL_PAYMENT', 'BANK_TRANSFER']),
    providerCode: z.string().trim().min(2).max(40),
    commercialEntityId: z.string().uuid().nullable().optional(),
    supportedCountries: z.array(z.string().trim().length(2)).default([]),
    supportedCurrencies: z.array(z.enum(CURRENCIES)).min(1),
    isAutomatic: z.boolean().default(false),
    supportsOneTime: z.boolean().default(true),
    supportsRecurring: z.boolean().default(false),
    environment: z.enum(['TEST', 'LIVE']).default('TEST'),
    credentialsRef: z.string().max(160).default(''),
    integrationStatus: z.enum(LIFECYCLE_STATES),
    commercialEligibilityStatus: z.enum(LIFECYCLE_STATES),
    operationalStatus: z.enum(LIFECYCLE_STATES),
    testsPassed: z.boolean().default(false),
    superadminAuthorized: z.boolean().default(false),
    feePercent: z.number().min(0).max(50).default(0),
    feeFixed: z.number().min(0).max(10000).default(0),
    confirmationEta: z.string().max(120).default(''),
    instructions: z.string().max(600).default(''),
    reason: z.string().trim().min(3).max(400),
  }),
  z.object({
    action: z.literal('test_provider_connectivity'),
    providerCode: z.enum(['stripe', 'paypal', 'airtm', 'emis_mcx', 'pix', 'bank_transfer']),
    methodId: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal('upsert_bank_account'),
    id: z.string().uuid().optional(),
    providerCode: z.string().trim().min(2).max(40).default('bank_transfer'),
    accountName: z.string().trim().min(2).max(160),
    institutionName: z.string().trim().min(2).max(160),
    accountHolder: z.string().trim().min(2).max(160),
    ownershipType: z.enum(['PERSONAL', 'BUSINESS']),
    countryCode: z.string().trim().length(2),
    currencyCode: z.enum(CURRENCIES),
    accountType: z.string().max(60).default('checking'),
    iban: z.string().max(80).optional(),
    accountNumber: z.string().max(80).optional(),
    routingNumber: z.string().max(60).optional(),
    swiftOrBic: z.string().max(40).default(''),
    localBankCode: z.string().max(40).default(''),
    accountReference: z.string().max(120).default(''),
    commercialEntityId: z.string().uuid().nullable().optional(),
    allowedUsage: z.enum(['internal_only', 'business_settlement', 'checkout_bank_transfer']).default('internal_only'),
    restrictions: z.string().max(500).default(''),
    proofRef: z.string().max(240).default(''),
    validationStatus: z.enum(['PENDING_VERIFICATION', 'PENDING_COMMERCIAL_APPROVAL', 'VERIFIED', 'RESTRICTED', 'REJECTED']).default('PENDING_VERIFICATION'),
    operationalStatus: z.enum(LIFECYCLE_STATES).default('PENDING_VERIFICATION'),
    isCheckoutEligible: z.boolean().default(false),
    confirmSettlementChange: z.boolean().optional(),
    reason: z.string().trim().min(3).max(400),
  }),
  z.object({
    action: z.literal('reveal_bank_account'),
    bankAccountId: z.string().uuid(),
    reason: z.string().trim().min(5, 'Justificação obrigatória para visualizar dados bancários completos.').max(300),
  }),
  z.object({
    action: z.literal('upsert_expense_instrument'),
    providerCode: z.string().trim().default('airtm'),
    label: z.string().trim().min(2).max(120),
    instrumentType: z.enum(['virtual_card', 'physical_card', 'expense_wallet']).default('virtual_card'),
    currencyCode: z.enum(CURRENCIES),
    holderName: z.string().trim().min(2).max(140),
    last4: z.string().regex(/^\d{4}$/).optional(),
    commercialEntityId: z.string().uuid().nullable().optional(),
    purposeNote: z.string().max(300).default('Controlo interno de despesas — nunca gateway de recebimento.'),
    status: z.enum(['ACTIVE', 'SUSPENDED', 'CLOSED']).default('ACTIVE'),
    reason: z.string().trim().min(3).max(300),
  }),
  z.object({
    action: z.literal('upsert_currency'),
    code: z.enum(CURRENCIES),
    isDefault: z.boolean().default(false),
    isActive: z.boolean().default(true),
    decimalPlaces: z.number().int().min(0).max(4).default(2),
    roundingMode: z.enum(['half_up', 'ceil', 'floor']).default('half_up'),
    allowedCountries: z.array(z.string().trim().length(2)).default([]),
    allowedProviders: z.array(z.string().trim().min(2)).default([]),
    reason: z.string().trim().min(3).max(300),
  }),
  z.object({
    action: z.literal('upsert_fx_rate'),
    baseCurrency: z.enum(CURRENCIES),
    quoteCurrency: z.enum(CURRENCIES),
    rate: z.number().positive(),
    source: z.string().trim().max(80).default('superadmin_manual'),
    reason: z.string().trim().min(3).max(300),
  }),
  z.object({
    action: z.literal('verify_bank_transfer'),
    transactionId: z.string().uuid(),
    decision: z.enum(['approve', 'reject']),
    settledCurrency: z.enum(CURRENCIES).optional(),
    settlementAmount: z.number().min(0).optional(),
    reason: z.string().trim().min(3).max(400),
  }),
  z.object({
    action: z.literal('initiate_refund'),
    transactionId: z.string().uuid(),
    amount: z.number().positive(),
    reason: z.string().trim().min(5, 'Motivo obrigatório para reembolso.').max(400),
  }),
  z.object({
    action: z.literal('reconcile_transaction'),
    transactionId: z.string().uuid(),
    bankAccountId: z.string().uuid().nullable().optional(),
    status: z.enum(['MATCHED', 'DISCREPANCY', 'RECONCILED']).default('RECONCILED'),
    settledAmount: z.number().min(0),
    settledCurrency: z.enum(CURRENCIES),
    notes: z.string().trim().min(3).max(500),
  }),
]);

export async function handlePostPaymentCenterAction(
  body: unknown,
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  // Autenticação e papel Super Admin SEMPRE antes de validar o payload
  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    overrideMode: options?.overrideAuthMode,
  });
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }
  const scoped = createScopedDb(auth.context.userJwt);
  const superAdmin = await isVerifiedSuperAdmin(auth.context.authenticatedUserId, scoped);
  if (!superAdmin) {
    return {
      status: 403,
      body: { error: 'Operação exclusiva do Super Admin autorizado.', code: 'PAYMENT_CENTER_SUPERADMIN_REQUIRED' },
    };
  }

  const parsed = paymentCenterActionSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Dados inválidos.', details: parsed.error.flatten() } };
  }
  const input = parsed.data;
  const actorId = auth.context.authenticatedUserId;
  const db = createAdminDb() || scoped;
  if (!db) {
    return { status: 503, body: { error: 'Base de dados Supabase indisponível no servidor.' } };
  }

  if (input.action === 'test_provider_connectivity') {
    let result: { ok: boolean; environment: string; message: string };
    if (input.providerCode === 'stripe') {
      result = await testStripeConnectivity();
    } else if (input.providerCode === 'paypal') {
      result = await testPayPalConnectivity();
    } else if (input.providerCode === 'airtm') {
      result = await testAirTmConnectivity();
    } else if (input.providerCode === 'emis_mcx') {
      result = await testEmisConnectivity();
    } else if (input.providerCode === 'pix') {
      const ok = Boolean(process.env.PIX_PROVIDER_KEY?.trim() && process.env.PIX_WEBHOOK_SECRET?.trim());
      result = {
        ok,
        environment: ok ? 'LIVE' : 'UNSET',
        message: ok
          ? 'Credenciais Pix detetadas no servidor.'
          : 'PIX_PROVIDER_KEY / PIX_WEBHOOK_SECRET pendentes no servidor.',
      };
    } else {
      result = {
        ok: true,
        environment: 'LIVE',
        message: 'Transferência bancária manual operacional; exige pelo menos 1 conta BUSINESS verificada para surgir no checkout.',
      };
    }

    if (input.methodId) {
      await db
        .from('payment_methods_config')
        .update({
          last_checked_at: new Date().toISOString(),
          last_error: result.ok ? null : result.message,
        })
        .eq('id', input.methodId);
    }

    await writePaymentAuditLog(db, {
      actorUserId: actorId,
      action: 'test_provider_connectivity',
      targetType: 'payment_provider',
      targetId: input.providerCode,
      newValue: result as unknown as Record<string, unknown>,
      reason: `Teste de conectividade: ${input.providerCode}`,
    });

    return { status: 200, body: { ok: true, result } };
  }

  if (input.action === 'upsert_entity') {
    const row = {
      code: input.code.toUpperCase(),
      legal_name: input.legalName,
      trade_name: input.tradeName,
      country_code: input.countryCode.toUpperCase(),
      registration_number: input.registrationNumber,
      tax_id: input.taxId,
      address: input.address,
      allowed_currencies: input.allowedCurrencies,
      responsible_name: input.responsibleName,
      is_primary: input.isPrimary,
      verification_status: input.verificationStatus,
    };
    const q = input.id
      ? db.from('commercial_entities').update(row).eq('id', input.id).select().single()
      : db.from('commercial_entities').upsert(row, { onConflict: 'code' }).select().single();
    const { data, error } = await q;
    if (error) return { status: 500, body: { error: error.message } };
    await writePaymentAuditLog(db, {
      actorUserId: actorId,
      action: 'upsert_entity',
      targetType: 'commercial_entity',
      targetId: String(data?.id || input.code),
      commercialEntityId: data?.id ? String(data.id) : null,
      newValue: row,
      reason: input.reason,
    });
    return { status: 200, body: { ok: true, entity: data } };
  }

  if (input.action === 'upsert_payment_method') {
    const { data: providerRow } = await db
      .from('payment_providers')
      .select('has_backend_adapter')
      .eq('code', input.providerCode)
      .maybeSingle();

    if (input.isAutomatic && input.operationalStatus === 'ACTIVE' && providerRow && !providerRow.has_backend_adapter) {
      return {
        status: 400,
        body: {
          error: 'Um gateway automático sem adaptador validado no backend não pode ser marcado como ACTIVE.',
        },
      };
    }

    const row = {
      internal_key: input.internalKey,
      name: input.name,
      category: input.category,
      provider_code: input.providerCode,
      commercial_entity_id: input.commercialEntityId || null,
      supported_countries: input.supportedCountries.map((c) => c.toUpperCase()),
      supported_currencies: input.supportedCurrencies,
      is_automatic: input.isAutomatic,
      supports_one_time: input.supportsOneTime,
      supports_recurring: input.supportsRecurring,
      environment: input.environment,
      credentials_ref: input.credentialsRef,
      integration_status: input.integrationStatus,
      commercial_eligibility_status: input.commercialEligibilityStatus,
      operational_status: input.operationalStatus,
      tests_passed: input.testsPassed,
      superadmin_authorized: input.superadminAuthorized,
      fee_percent: input.feePercent,
      fee_fixed: input.feeFixed,
      confirmation_eta: input.confirmationEta,
      instructions: input.instructions,
    };

    const q = input.id
      ? db.from('payment_methods_config').update(row).eq('id', input.id).select().single()
      : db.from('payment_methods_config').upsert(row, { onConflict: 'internal_key' }).select().single();
    const { data, error } = await q;
    if (error) return { status: 500, body: { error: error.message } };

    await writePaymentAuditLog(db, {
      actorUserId: actorId,
      action: 'upsert_payment_method',
      targetType: 'payment_method_config',
      targetId: String(data?.id || input.internalKey),
      commercialEntityId: input.commercialEntityId || null,
      newValue: row,
      reason: input.reason,
    });
    return { status: 200, body: { ok: true, method: data } };
  }

  if (input.action === 'upsert_bank_account') {
    // Regra absoluta: contas PERSONAL nunca podem ser liquidação empresarial nem expostas no checkout
    if (
      input.ownershipType === 'PERSONAL' &&
      (input.allowedUsage !== 'internal_only' || input.isCheckoutEligible)
    ) {
      return {
        status: 400,
        body: {
          error:
            'Contas com titularidade PERSONAL só podem ser registadas como uso interno (internal_only) e não podem aparecer no checkout nem servir de liquidação empresarial automática.',
          code: 'PERSONAL_ACCOUNT_RESTRICTED',
        },
      };
    }
    if (input.isCheckoutEligible && !input.confirmSettlementChange) {
      return {
        status: 400,
        body: { error: 'Confirme explicitamente a ativação desta conta para liquidação/checkout.' },
      };
    }

    let encryptedPayload: string | undefined;
    let masked = '';
    const hasSensitive = Boolean(input.iban?.trim() || input.accountNumber?.trim() || input.routingNumber?.trim());
    if (hasSensitive) {
      const enc = encryptSensitiveBankPayload({
        iban: input.iban,
        accountNumber: input.accountNumber,
        routingNumber: input.routingNumber,
      });
      if (!enc.ok) {
        return { status: 503, body: { error: enc.error, code: 'ENCRYPTION_KEY_MISSING' } };
      }
      encryptedPayload = enc.ciphertext;
      masked = maskAccountIdentifier(input.iban || input.accountNumber || input.routingNumber);
    }

    const row: Record<string, unknown> = {
      provider_code: input.providerCode,
      account_name: input.accountName,
      institution_name: input.institutionName,
      account_holder: input.accountHolder,
      ownership_type: input.ownershipType,
      country_code: input.countryCode.toUpperCase(),
      currency_code: input.currencyCode,
      account_type: input.accountType,
      swift_or_bic: input.swiftOrBic,
      local_bank_code: input.localBankCode,
      account_reference: input.accountReference,
      commercial_entity_id: input.commercialEntityId || null,
      allowed_usage: input.allowedUsage,
      restrictions: input.restrictions,
      proof_ref: input.proofRef,
      validation_status: input.validationStatus,
      operational_status: input.operationalStatus,
      is_checkout_eligible: input.ownershipType === 'BUSINESS' ? input.isCheckoutEligible : false,
    };
    if (encryptedPayload) {
      row.encrypted_sensitive_payload = encryptedPayload;
      row.masked_identifier = masked;
    }

    const q = input.id
      ? db.from('bank_accounts').update(row).eq('id', input.id).select().single()
      : db.from('bank_accounts').insert(row).select().single();
    const { data, error } = await q;
    if (error) return { status: 500, body: { error: error.message } };

    await writePaymentAuditLog(db, {
      actorUserId: actorId,
      action: 'upsert_bank_account',
      targetType: 'bank_account',
      targetId: String(data?.id || ''),
      commercialEntityId: input.commercialEntityId || null,
      newValue: row,
      reason: input.reason,
    });
    return { status: 200, body: { ok: true, bankAccountId: data?.id } };
  }

  if (input.action === 'reveal_bank_account') {
    const { data: acc, error } = await db
      .from('bank_accounts')
      .select('id, account_name, encrypted_sensitive_payload, commercial_entity_id')
      .eq('id', input.bankAccountId)
      .maybeSingle();
    if (error || !acc) return { status: 404, body: { error: 'Conta bancária não encontrada.' } };

    const dec = decryptSensitiveBankPayload(acc.encrypted_sensitive_payload as string | null);
    if (!dec.ok) return { status: 503, body: { error: dec.error } };

    await writePaymentAuditLog(db, {
      actorUserId: actorId,
      action: 'reveal_bank_account',
      targetType: 'bank_account',
      targetId: String(acc.id),
      commercialEntityId: acc.commercial_entity_id ? String(acc.commercial_entity_id) : null,
      newValue: { revealed: true },
      reason: input.reason,
    });
    return { status: 200, body: { ok: true, data: dec.data } };
  }

  if (input.action === 'upsert_expense_instrument') {
    const row = {
      provider_code: input.providerCode,
      label: input.label,
      instrument_type: input.instrumentType,
      currency_code: input.currencyCode,
      holder_name: input.holderName,
      last4: input.last4 || null,
      commercial_entity_id: input.commercialEntityId || null,
      purpose_note: input.purposeNote,
      status: input.status,
    };
    const { data, error } = await db.from('financial_instruments').insert(row).select().single();
    if (error) return { status: 500, body: { error: error.message } };
    await writePaymentAuditLog(db, {
      actorUserId: actorId,
      action: 'upsert_expense_instrument',
      targetType: 'financial_instrument',
      targetId: String(data?.id || ''),
      newValue: row,
      reason: input.reason,
    });
    return { status: 200, body: { ok: true, instrument: data } };
  }

  if (input.action === 'upsert_currency') {
    if (input.isDefault) {
      await db.from('supported_currencies').update({ is_default: false }).neq('code', input.code);
    }
    const { error } = await db
      .from('supported_currencies')
      .update({
        is_default: input.isDefault,
        is_active: input.isActive,
        decimal_places: input.decimalPlaces,
        rounding_mode: input.roundingMode,
        allowed_countries: input.allowedCountries.map((c) => c.toUpperCase()),
        allowed_providers: input.allowedProviders,
      })
      .eq('code', input.code);
    if (error) return { status: 500, body: { error: error.message } };
    await writePaymentAuditLog(db, {
      actorUserId: actorId,
      action: 'upsert_currency',
      targetType: 'supported_currency',
      targetId: input.code,
      newValue: input,
      reason: input.reason,
    });
    return { status: 200, body: { ok: true } };
  }

  if (input.action === 'upsert_fx_rate') {
    if (input.baseCurrency === input.quoteCurrency) {
      return { status: 400, body: { error: 'Moeda base e destino devem ser diferentes.' } };
    }
    const { data, error } = await db
      .from('currency_exchange_rates')
      .insert({
        base_currency: input.baseCurrency,
        quote_currency: input.quoteCurrency,
        rate: input.rate,
        source: input.source,
        created_by: actorId,
      })
      .select()
      .single();
    if (error) return { status: 500, body: { error: error.message } };
    await writePaymentAuditLog(db, {
      actorUserId: actorId,
      action: 'upsert_fx_rate',
      targetType: 'exchange_rate',
      targetId: String(data?.id || ''),
      newValue: input,
      reason: input.reason,
    });
    return { status: 200, body: { ok: true, rate: data } };
  }

  if (input.action === 'verify_bank_transfer') {
    const { data: tx } = await db
      .from('payment_transactions')
      .select('*')
      .eq('id', input.transactionId)
      .maybeSingle();
    if (!tx) return { status: 404, body: { error: 'Transação não encontrada.' } };

    const currentLc = (tx.lifecycle_status as TransactionLifecycleStatus) || 'UNDER_REVIEW';
    const nextLc: TransactionLifecycleStatus = input.decision === 'approve' ? 'PAID' : 'FAILED';
    if (!isAllowedTransactionTransition(currentLc, nextLc)) {
      return {
        status: 409,
        body: { error: `Transação no estado ${currentLc} não pode ser alterada para ${nextLc} manualmente.` },
      };
    }

    const now = new Date().toISOString();
    await db
      .from('payment_transactions')
      .update({
        status: input.decision === 'approve' ? 'succeeded' : 'failed',
        lifecycle_status: nextLc,
        settled_currency: input.settledCurrency || tx.currency_code,
        settlement_amount: input.settlementAmount ?? tx.amount,
        verified_by: actorId,
        verified_at: now,
      })
      .eq('id', tx.id);

    await db.from('payment_transaction_events').insert({
      transaction_id: tx.id,
      previous_status: currentLc,
      new_status: nextLc,
      reason: input.reason,
      actor_user_id: actorId,
    });

    if (input.decision === 'approve' && tx.subscription_id) {
      const { data: sub } = await db
        .from('subscriptions')
        .select('id, billing_cycle')
        .eq('id', tx.subscription_id)
        .maybeSingle();
      if (sub) {
        const end = new Date();
        if (sub.billing_cycle === 'annual') end.setFullYear(end.getFullYear() + 1);
        else end.setMonth(end.getMonth() + 1);
        await db
          .from('subscriptions')
          .update({
            status: 'active',
            suspended_at: null,
            suspension_reason: null,
            current_period_start: now,
            current_period_end: end.toISOString(),
            last_payment_status: 'succeeded',
            last_payment_at: now,
          })
          .eq('id', sub.id);
      }
    }

    await writePaymentAuditLog(db, {
      actorUserId: actorId,
      action: 'verify_bank_transfer',
      targetType: 'payment_transaction',
      targetId: String(tx.id),
      organizationId: String(tx.organization_id),
      previousValue: { status: tx.status, lifecycleStatus: currentLc },
      newValue: { decision: input.decision, lifecycleStatus: nextLc },
      reason: input.reason,
    });
    return { status: 200, body: { ok: true } };
  }

  if (input.action === 'initiate_refund') {
    const { data: tx } = await db
      .from('payment_transactions')
      .select('*')
      .eq('id', input.transactionId)
      .maybeSingle();
    if (!tx) return { status: 404, body: { error: 'Transação não encontrada.' } };

    const gross = Number(tx.gross_amount ?? tx.amount ?? 0);
    if (input.amount > gross) {
      return { status: 400, body: { error: 'O valor do reembolso não pode exceder o valor bruto pago.' } };
    }

    const currentLc = (tx.lifecycle_status as TransactionLifecycleStatus) || (tx.status === 'succeeded' ? 'PAID' : 'PENDING');
    const nextLc: TransactionLifecycleStatus = input.amount < gross ? 'PARTIALLY_REFUNDED' : 'REFUNDED';
    if (!isAllowedTransactionTransition(currentLc, nextLc, true)) {
      return {
        status: 409,
        body: { error: `Apenas transações PAID podem ser reembolsadas (estado atual: ${currentLc}).` },
      };
    }

    let externalRefundId: string | null = null;
    let refundStatus: 'PENDING' | 'SUCCEEDED' | 'FAILED' = 'PENDING';
    if (tx.provider === 'stripe' && typeof tx.external_transaction_id === 'string' && tx.external_transaction_id.startsWith('pi_')) {
      const sr = await createStripeRefund({
        paymentIntentId: tx.external_transaction_id,
        amountDecimal: input.amount,
        reason: input.reason,
        idempotencyKey: generatePaymentIdempotencyKey('refund', tx.id),
      });
      if (!sr.ok) return { status: 502, body: { error: sr.error } };
      externalRefundId = sr.refundId;
      refundStatus = 'SUCCEEDED';
    }

    const { data: refundRow, error } = await db
      .from('payment_refunds')
      .insert({
        transaction_id: tx.id,
        organization_id: tx.organization_id,
        amount: input.amount,
        currency_code: tx.currency_code,
        reason: input.reason,
        external_refund_id: externalRefundId,
        status: refundStatus,
        requested_by: actorId,
      })
      .select()
      .single();
    if (error) return { status: 500, body: { error: error.message } };

    await db
      .from('payment_transactions')
      .update({
        status: nextLc === 'REFUNDED' ? 'refunded' : tx.status,
        lifecycle_status: nextLc,
      })
      .eq('id', tx.id);

    await db.from('payment_transaction_events').insert({
      transaction_id: tx.id,
      previous_status: currentLc,
      new_status: nextLc,
      reason: `Reembolso (${input.amount} ${tx.currency_code}): ${input.reason}`,
      actor_user_id: actorId,
    });

    await writePaymentAuditLog(db, {
      actorUserId: actorId,
      action: 'initiate_refund',
      targetType: 'payment_transaction',
      targetId: String(tx.id),
      organizationId: String(tx.organization_id),
      previousValue: { lifecycleStatus: currentLc },
      newValue: { lifecycleStatus: nextLc, refundAmount: input.amount },
      reason: input.reason,
    });

    return { status: 200, body: { ok: true, refund: refundRow } };
  }

  if (input.action === 'reconcile_transaction') {
    const { data, error } = await db
      .from('payment_reconciliations')
      .insert({
        transaction_id: input.transactionId,
        bank_account_id: input.bankAccountId || null,
        status: input.status,
        settled_amount: input.settledAmount,
        settled_currency: input.settledCurrency,
        notes: input.notes,
        reconciled_by: actorId,
      })
      .select()
      .single();
    if (error) return { status: 500, body: { error: error.message } };

    await writePaymentAuditLog(db, {
      actorUserId: actorId,
      action: 'reconcile_transaction',
      targetType: 'payment_reconciliation',
      targetId: String(data?.id || input.transactionId),
      newValue: input,
      reason: input.notes,
    });
    return { status: 200, body: { ok: true, reconciliation: data } };
  }

  return { status: 400, body: { error: 'Ação não reconhecida.' } };
}

/**
 * Devolve ao checkout do cliente EXCLUSIVAMENTE moedas e métodos elegíveis, ativos e autorizados.
 * Contas PERSONAL nunca são incluídas.
 */
export async function handleGetCheckoutOptions(
  query: { countryCode?: string; organizationId?: string },
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: query.organizationId,
    overrideMode: options?.overrideAuthMode,
  });
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const countryCode = (query.countryCode || 'AO').toUpperCase().slice(0, 2);
  const db = createAdminDb() || createScopedDb(auth.context.userJwt);

  const defaultPayload: CheckoutOptionsPayload = {
    schemaReady: false,
    countryCode,
    commercialEntityName: 'ABIZMAR',
    eligibleCurrencies: [],
    eligibleMethods: [],
    pendingMethods: [
      { internalKey: 'stripe_global', name: 'Stripe — Cartões Internacionais', category: 'GATEWAY', providerCode: 'stripe', reasonStatus: 'NOT_CONFIGURED', supportedCurrencies: ['EUR', 'USD', 'GBP', 'BRL'] },
      { internalKey: 'paypal_global', name: 'PayPal Checkout', category: 'WALLET', providerCode: 'paypal', reasonStatus: 'PENDING_COMMERCIAL_APPROVAL', supportedCurrencies: ['EUR', 'USD', 'GBP', 'BRL'] },
      { internalKey: 'airtm_payins', name: 'AirTM Payins API', category: 'WALLET', providerCode: 'airtm', reasonStatus: 'NOT_CONFIGURED', supportedCurrencies: ['USD', 'EUR', 'GBP'] },
      { internalKey: 'emis_gpo_mcx', name: 'MULTICAIXA Express / EMIS GPO', category: 'LOCAL_PAYMENT', providerCode: 'emis_mcx', reasonStatus: 'PENDING_COMMERCIAL_APPROVAL', supportedCurrencies: ['AOA'] },
    ],
    trialWithoutCardAvailable: true,
  };

  if (!db) return { status: 200, body: defaultPayload };

  const [methRes, bankRes, entRes, curRes] = await Promise.all([
    db.from('payment_methods_config').select('*').order('category').order('name'),
    db
      .from('bank_accounts')
      .select('*')
      .eq('ownership_type', 'BUSINESS')
      .eq('allowed_usage', 'checkout_bank_transfer')
      .eq('validation_status', 'VERIFIED')
      .eq('operational_status', 'ACTIVE')
      .eq('is_checkout_eligible', true),
    db.from('commercial_entities').select('id, trade_name, country_code, is_primary'),
    db.from('supported_currencies').select('code, is_active').eq('is_active', true),
  ]);

  if (methRes.error && isMissingRelation(methRes.error)) {
    return { status: 200, body: defaultPayload };
  }

  const activeCurrencySet = new Set(
    ((curRes.data || []) as Record<string, unknown>[]).map((c) => String(c.code)),
  );
  const entities = (entRes.data || []) as Record<string, unknown>[];
  const matchedEntity =
    entities.find((e) => String(e.country_code).toUpperCase() === countryCode) ||
    entities.find((e) => e.is_primary) ||
    null;

  const approvedBanks = ((bankRes.data || []) as Record<string, unknown>[]).filter((b) =>
    canBankAccountBeExposedInCheckout({
      ownershipType: b.ownership_type === 'BUSINESS' ? 'BUSINESS' : 'PERSONAL',
      allowedUsage: String(b.allowed_usage || ''),
      validationStatus: String(b.validation_status || ''),
      operationalStatus: (b.operational_status as BankAccountRecord['operationalStatus']) || 'PENDING_VERIFICATION',
    }),
  );

  const eligibleMethods: CheckoutEligibleMethod[] = [];
  const pendingMethods: CheckoutOptionsPayload['pendingMethods'] = [];
  const eligibleCurSet = new Set<SupportedBillingCurrency>();

  for (const r of (methRes.data || []) as Record<string, unknown>[]) {
    const providerCode = String(r.provider_code);
    const rt = resolveProviderRuntimeInfo(providerCode);
    const rawCurs = (Array.isArray(r.supported_currencies) ? r.supported_currencies : []) as SupportedBillingCurrency[];
    const activeCurs = rawCurs.filter((c) => activeCurrencySet.size === 0 || activeCurrencySet.has(c));

    const isEligible = evaluateMethodCheckoutEligibility({
      method: {
        integrationStatus: r.integration_status as PaymentMethodConfigRecord['integrationStatus'],
        commercialEligibilityStatus: r.commercial_eligibility_status as PaymentMethodConfigRecord['commercialEligibilityStatus'],
        operationalStatus: r.operational_status as PaymentMethodConfigRecord['operationalStatus'],
        testsPassed: Boolean(r.tests_passed),
        superadminAuthorized: Boolean(r.superadmin_authorized),
        supportedCountries: Array.isArray(r.supported_countries) ? (r.supported_countries as string[]) : [],
        supportedCurrencies: activeCurs,
      },
      runtimeConfigured: rt.configured,
      countryCode,
    });

    if (providerCode === 'bank_transfer') {
      const bankMatch = approvedBanks.find((b) => activeCurs.includes(b.currency_code as SupportedBillingCurrency));
      if (isEligible && bankMatch) {
        eligibleMethods.push({
          id: String(r.id),
          internalKey: String(r.internal_key),
          name: String(r.name),
          category: r.category as CheckoutEligibleMethod['category'],
          providerCode,
          supportedCurrencies: [bankMatch.currency_code as SupportedBillingCurrency],
          isAutomatic: false,
          supportsOneTime: true,
          supportsRecurring: false,
          feePercent: Number(r.fee_percent ?? 0),
          feeFixed: Number(r.fee_fixed ?? 0),
          confirmationEta: String(r.confirmation_eta || ''),
          instructions: String(r.instructions || ''),
          environment: 'LIVE',
          bankAccountSummary: {
            id: String(bankMatch.id),
            bankName: String(bankMatch.institution_name),
            accountHolder: String(bankMatch.account_holder),
            maskedIdentifier: String(bankMatch.masked_identifier || 'Ver referência no checkout'),
            swiftOrBic: String(bankMatch.swift_or_bic || ''),
            currencyCode: bankMatch.currency_code as SupportedBillingCurrency,
          },
        });
        eligibleCurSet.add(bankMatch.currency_code as SupportedBillingCurrency);
      } else {
        pendingMethods.push({
          internalKey: String(r.internal_key),
          name: String(r.name),
          category: r.category as CheckoutEligibleMethod['category'],
          providerCode,
          reasonStatus: !bankMatch ? 'PENDING_VERIFICATION' : (r.operational_status as PaymentMethodConfigRecord['operationalStatus']),
          supportedCurrencies: activeCurs,
        });
      }
      continue;
    }

    if (isEligible && activeCurs.length > 0) {
      eligibleMethods.push({
        id: String(r.id),
        internalKey: String(r.internal_key),
        name: String(r.name),
        category: r.category as CheckoutEligibleMethod['category'],
        providerCode,
        supportedCurrencies: activeCurs,
        isAutomatic: Boolean(r.is_automatic),
        supportsOneTime: Boolean(r.supports_one_time),
        supportsRecurring: Boolean(r.supports_recurring),
        feePercent: Number(r.fee_percent ?? 0),
        feeFixed: Number(r.fee_fixed ?? 0),
        confirmationEta: String(r.confirmation_eta || ''),
        instructions: String(r.instructions || ''),
        environment: r.environment === 'LIVE' ? 'LIVE' : 'TEST',
      });
      for (const c of activeCurs) eligibleCurSet.add(c);
    } else {
      pendingMethods.push({
        internalKey: String(r.internal_key),
        name: String(r.name),
        category: r.category as CheckoutEligibleMethod['category'],
        providerCode,
        reasonStatus: (r.operational_status as PaymentMethodConfigRecord['operationalStatus']) || 'NOT_CONFIGURED',
        supportedCurrencies: activeCurs,
      });
    }
  }

  return {
    status: 200,
    body: {
      schemaReady: true,
      countryCode,
      commercialEntityName: matchedEntity ? String(matchedEntity.trade_name) : null,
      eligibleCurrencies: Array.from(eligibleCurSet),
      eligibleMethods,
      pendingMethods,
      trialWithoutCardAvailable: true,
    } satisfies CheckoutOptionsPayload,
  };
}

const createCheckoutSessionSchema = z.object({
  organizationId: z.string().min(1),
  planCode: z.enum(['PRO', 'ADVANCED']),
  billingCycle: z.enum(['monthly', 'annual']),
  additionalSeats: z.number().int().min(0).max(500).default(0),
  currencyCode: z.enum(CURRENCIES),
  methodKey: z.string().min(2).max(80),
  countryCode: z.string().length(2).default('AO'),
  returnUrl: z.string().url().optional(),
  cancelUrl: z.string().url().optional(),
});

/**
 * Cria sessão de pagamento server-authoritative (NUNCA confia em preço enviado pelo browser).
 */
export async function handlePostCreateCheckoutSession(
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
  });
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const parsed = createCheckoutSessionSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Dados de checkout inválidos.', details: parsed.error.flatten() } };
  }
  const input = parsed.data;
  const db = createAdminDb() || createScopedDb(auth.context.userJwt);
  if (!db) {
    return { status: 503, body: { error: 'Base de dados Supabase indisponível no servidor.' } };
  }

  // Verificar papel owner/admin fundador ou autorização explícita de faturação (ou Super Admin)
  const scoped = createScopedDb(auth.context.userJwt);
  const superAdmin = await isVerifiedSuperAdmin(auth.context.authenticatedUserId, scoped);
  if (!superAdmin) {
    const { data: m } = await db
      .from('organization_members')
      .select('role, invited_by')
      .eq('organization_id', auth.context.organizationId)
      .eq('user_id', auth.context.authenticatedUserId)
      .eq('status', 'active')
      .maybeSingle();
    const memberRow = (m as Record<string, unknown> | null) || null;
    const role = String(memberRow?.role || '').toLowerCase();
    const isInvited = Boolean(memberRow?.invited_by);

    let hasBillingPermission = false;
    if (isInvited) {
      const { data: ov } = await db
        .from('member_permission_overrides')
        .select('permissions_json')
        .eq('organization_id', auth.context.organizationId)
        .eq('user_id', auth.context.authenticatedUserId)
        .maybeSingle();
      const permsJson = (ov as Record<string, unknown> | null)?.permissions_json as
        | Record<string, Record<string, boolean>>
        | undefined
        | null;
      hasBillingPermission = Boolean(
        permsJson?.billing && (permsJson.billing.manage === true || permsJson.billing.edit === true),
      );
    }

    const canCheckout =
      (!isInvited && (role === 'owner' || role === 'admin')) || hasBillingPermission;
    if (!canCheckout) {
      return {
        status: 403,
        body: {
          error: isInvited
            ? 'Utilizadores convidados não realizam checkout individual. Contacte o administrador da organização.'
            : 'Apenas o administrador da organização pode iniciar pagamentos.',
          code: isInvited ? 'INVITED_MEMBER_CHECKOUT_BLOCKED' : 'ORG_ADMIN_REQUIRED',
        },
      };
    }
  }

  // Carregar plano e preço EXCLUSIVAMENTE do servidor
  const { data: planRow } = await db
    .from('subscription_plans')
    .select('*')
    .eq('code', input.planCode)
    .maybeSingle();
  const basePlan: SubscriptionPlanConfig = planRow
    ? {
        code: planRow.code as PlanCode,
        name: String(planRow.name),
        description: String(planRow.description || ''),
        isPriceConfigured: Boolean(planRow.is_price_configured),
        currencyCode: planRow.currency_code as SupportedBillingCurrency,
        monthlyPrice: Number(planRow.monthly_price ?? 0),
        annualMonthsMultiplier: Number(planRow.annual_months_multiplier ?? 10),
        annualDiscountPercent: round2(((12 - Number(planRow.annual_months_multiplier ?? 10)) / 12) * 100),
        includedSeats: Number(planRow.included_seats ?? 5),
        additionalSeatMonthlyPrice: Number(planRow.additional_seat_monthly_price ?? 0),
        additionalSeatAnnualPrice: Number(planRow.additional_seat_annual_price ?? 0),
        trialDays: Number(planRow.trial_days ?? 30),
        enabledFeatures: [],
      }
    : DEFAULT_SUBSCRIPTION_PLANS.find((p) => p.code === input.planCode)!;

  if (!basePlan.isPriceConfigured || basePlan.monthlyPrice <= 0) {
    return {
      status: 400,
      body: { error: 'Os preços oficiais deste plano ainda não foram definidos pelo Super Admin.' },
    };
  }

  const quote = calculateSubscriptionQuote({
    plan: basePlan,
    billingCycle: input.billingCycle as BillingCycle,
    additionalSeats: input.additionalSeats,
    currencyOverride: input.currencyCode,
  });

  const { data: methodRow } = await db
    .from('payment_methods_config')
    .select('*')
    .eq('internal_key', input.methodKey)
    .maybeSingle();
  if (!methodRow) {
    return { status: 400, body: { error: 'Método de pagamento inválido.' } };
  }

  const providerCode = String(methodRow.provider_code);
  const rt = resolveProviderRuntimeInfo(providerCode);
  const eligible = evaluateMethodCheckoutEligibility({
    method: {
      integrationStatus: methodRow.integration_status as PaymentMethodConfigRecord['integrationStatus'],
      commercialEligibilityStatus: methodRow.commercial_eligibility_status as PaymentMethodConfigRecord['commercialEligibilityStatus'],
      operationalStatus: methodRow.operational_status as PaymentMethodConfigRecord['operationalStatus'],
      testsPassed: Boolean(methodRow.tests_passed),
      superadminAuthorized: Boolean(methodRow.superadmin_authorized),
      supportedCountries: Array.isArray(methodRow.supported_countries) ? (methodRow.supported_countries as string[]) : [],
      supportedCurrencies: (Array.isArray(methodRow.supported_currencies) ? methodRow.supported_currencies : []) as SupportedBillingCurrency[],
    },
    runtimeConfigured: rt.configured,
    countryCode: input.countryCode,
    currencyCode: input.currencyCode,
  });

  if (!eligible) {
    return {
      status: 403,
      body: {
        error: 'Este método de pagamento ainda não está elegível ou autorizado para este país/moeda.',
        code: 'PAYMENT_METHOD_NOT_ELIGIBLE',
      },
    };
  }

  const refCode = generateBankTransferReference(input.currencyCode);
  const idempotencyKey = generatePaymentIdempotencyKey('chk', `${auth.context.organizationId}:${input.methodKey}`);
  const appBase = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const returnUrl = input.returnUrl || `${appBase}/?payment=success&ref=${refCode}`;
  const cancelUrl = input.cancelUrl || `${appBase}/?payment=cancelled&ref=${refCode}`;

  const { data: subRow } = await db
    .from('subscriptions')
    .select('id')
    .eq('organization_id', auth.context.organizationId)
    .maybeSingle();

  const feeEstimate = round2((quote.totalCycleAmount * Number(methodRow.fee_percent ?? 0)) / 100 + Number(methodRow.fee_fixed ?? 0));

  if (providerCode === 'bank_transfer') {
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const { data: tx } = await db
      .from('payment_transactions')
      .insert({
        organization_id: auth.context.organizationId,
        subscription_id: subRow?.id || null,
        commercial_entity_id: methodRow.commercial_entity_id || null,
        payment_method_config_id: methodRow.id,
        provider: 'bank_transfer',
        country_code: input.countryCode.toUpperCase(),
        currency_code: input.currencyCode,
        charged_currency: input.currencyCode,
        amount: quote.totalCycleAmount,
        gross_amount: quote.totalCycleAmount,
        fee_amount: feeEstimate,
        net_amount: round2(Math.max(0, quote.totalCycleAmount - feeEstimate)),
        status: 'pending_verification',
        lifecycle_status: 'UNDER_REVIEW',
        reference_code: refCode,
        idempotency_key: idempotencyKey,
        expires_at: expiresAt,
      })
      .select()
      .single();

    return {
      status: 200,
      body: {
        ok: true,
        mode: 'bank_transfer',
        referenceCode: refCode,
        expiresAt,
        amount: quote.totalCycleAmount,
        currencyCode: input.currencyCode,
        transactionId: tx?.id,
      },
    };
  }

  if (providerCode === 'stripe') {
    const sess = await createStripeCheckoutSession({
      amountDecimal: quote.totalCycleAmount,
      currencyCode: input.currencyCode,
      productName: `ABIZMAR ${input.planCode} (${input.billingCycle}) + ${input.additionalSeats} licença(s)`,
      mode: methodRow.supports_recurring ? 'subscription' : 'payment',
      interval: input.billingCycle === 'annual' ? 'year' : 'month',
      organizationId: auth.context.organizationId,
      referenceCode: refCode,
      successUrl: returnUrl,
      cancelUrl,
      idempotencyKey,
    });
    if (!sess.ok) return { status: 502, body: { error: sess.error } };

    await db.from('payment_transactions').insert({
      organization_id: auth.context.organizationId,
      subscription_id: subRow?.id || null,
      commercial_entity_id: methodRow.commercial_entity_id || null,
      payment_method_config_id: methodRow.id,
      provider: 'stripe',
      country_code: input.countryCode.toUpperCase(),
      currency_code: input.currencyCode,
      charged_currency: input.currencyCode,
      amount: quote.totalCycleAmount,
      gross_amount: quote.totalCycleAmount,
      fee_amount: feeEstimate,
      net_amount: round2(Math.max(0, quote.totalCycleAmount - feeEstimate)),
      status: 'pending',
      lifecycle_status: 'PROCESSING',
      reference_code: refCode,
      external_transaction_id: sess.sessionId,
      idempotency_key: idempotencyKey,
    });

    return {
      status: 200,
      body: { ok: true, mode: 'redirect', checkoutUrl: sess.checkoutUrl, sessionId: sess.sessionId, referenceCode: refCode },
    };
  }

  if (providerCode === 'paypal') {
    const order = await createPayPalOrder({
      amountDecimal: quote.totalCycleAmount,
      currencyCode: input.currencyCode,
      referenceCode: refCode,
      description: `ABIZMAR ${input.planCode} (${input.billingCycle})`,
      returnUrl,
      cancelUrl,
      idempotencyKey,
    });
    if (!order.ok) return { status: 502, body: { error: order.error } };

    await db.from('payment_transactions').insert({
      organization_id: auth.context.organizationId,
      subscription_id: subRow?.id || null,
      commercial_entity_id: methodRow.commercial_entity_id || null,
      payment_method_config_id: methodRow.id,
      provider: 'paypal',
      country_code: input.countryCode.toUpperCase(),
      currency_code: input.currencyCode,
      charged_currency: input.currencyCode,
      amount: quote.totalCycleAmount,
      gross_amount: quote.totalCycleAmount,
      fee_amount: feeEstimate,
      net_amount: round2(Math.max(0, quote.totalCycleAmount - feeEstimate)),
      status: 'pending',
      lifecycle_status: 'PROCESSING',
      reference_code: refCode,
      external_transaction_id: order.orderId,
      idempotency_key: idempotencyKey,
    });

    return {
      status: 200,
      body: { ok: true, mode: 'redirect', checkoutUrl: order.approveUrl, orderId: order.orderId, referenceCode: refCode },
    };
  }

  return {
    status: 501,
    body: {
      error: `Adaptador automático para "${providerCode}" ainda aguarda homologação e documentação oficial.`,
      code: 'PROVIDER_PENDING_COMMERCIAL_APPROVAL',
    },
  };
}

/**
 * Webhook unificado assinado e idempotente (`stripe`, `paypal`, `airtm`, `emis_mcx`, `pix`).
 */
export async function handlePostUnifiedPaymentWebhook(params: {
  provider: 'stripe' | 'paypal' | 'airtm' | 'emis_mcx' | 'pix';
  rawBody: string;
  signatureHeader?: string;
  body: unknown;
}): Promise<ApiResponseShape> {
  let sigOk = false;
  let sigReason = 'Assinatura inválida.';

  if (params.provider === 'stripe') {
    const res = verifyStripeWebhookSignature({
      rawBody: params.rawBody,
      signatureHeader: params.signatureHeader,
      toleranceSeconds: 300,
    });
    sigOk = res.ok;
    sigReason = res.reason || sigReason;
  } else if (params.provider === 'emis_mcx' || params.provider === 'pix') {
    const res = verifyPaymentWebhookSignature({
      provider: params.provider,
      rawBody: params.rawBody,
      signatureHeader: params.signatureHeader,
    });
    sigOk = res.ok;
    sigReason = res.reason || sigReason;
  } else {
    // PayPal / AirTM: fail-closed até validação específica configurada
    return {
      status: 501,
      body: {
        error: `Verificação de webhook para ${params.provider} requer credenciais oficiais configuradas no servidor.`,
        code: 'WEBHOOK_VERIFIER_PENDING',
      },
    };
  }

  if (!sigOk) {
    return { status: 401, body: { error: sigReason, code: 'INVALID_WEBHOOK_SIGNATURE' } };
  }

  const db = createAdminDb();
  if (!db) {
    return { status: 503, body: { error: 'SUPABASE_SERVICE_ROLE_KEY pendente no servidor.' } };
  }

  const ev = (params.body && typeof params.body === 'object' ? params.body : {}) as Record<string, unknown>;
  const externalEventId = String(ev.id || `evt-${Date.now()}`);
  const eventType = String(ev.type || 'unknown');

  // Proteção contra replay / duplicação via UNIQUE (provider_code, external_event_id)
  const { error: insertErr } = await db.from('payment_webhook_events').insert({
    provider_code: params.provider,
    external_event_id: externalEventId,
    event_type: eventType,
    signature_valid: true,
    processing_status: 'RECEIVED',
    payload_summary: { id: externalEventId, type: eventType },
  });

  if (insertErr) {
    if (insertErr.code === '23505') {
      return { status: 200, body: { ok: true, duplicate: true, eventId: externalEventId } };
    }
  }

  if (params.provider === 'stripe') {
    const mapped = mapStripeEventToLifecycle(eventType);
    const dataObj = ((ev.data as Record<string, unknown> | undefined)?.object || {}) as Record<string, unknown>;
    const meta = (dataObj.metadata || {}) as Record<string, unknown>;
    const refCode = String(meta.reference_code || dataObj.client_reference_id || '');
    const orgId = typeof meta.organization_id === 'string' ? meta.organization_id : null;

    if (mapped && (refCode || orgId)) {
      const { data: tx } = refCode
        ? await db.from('payment_transactions').select('*').eq('reference_code', refCode).maybeSingle()
        : await db.from('payment_transactions').select('*').eq('organization_id', orgId!).order('created_at', { ascending: false }).limit(1).maybeSingle();

      if (tx) {
        const currentLc = (tx.lifecycle_status as TransactionLifecycleStatus) || 'PENDING';
        const allowed = isAllowedTransactionTransition(currentLc, mapped, mapped === 'REFUNDED');
        if (allowed) {
          const now = new Date().toISOString();
          await db
            .from('payment_transactions')
            .update({
              lifecycle_status: mapped,
              status: mapped === 'PAID' ? 'succeeded' : mapped === 'FAILED' ? 'failed' : mapped === 'REFUNDED' ? 'refunded' : tx.status,
              external_transaction_id: String(dataObj.payment_intent || dataObj.id || tx.external_transaction_id || ''),
              verified_at: mapped === 'PAID' ? now : tx.verified_at,
            })
            .eq('id', tx.id);

          await db.from('payment_transaction_events').insert({
            transaction_id: tx.id,
            previous_status: currentLc,
            new_status: mapped,
            reason: `Webhook Stripe verificado (${eventType})`,
          });

          if (mapped === 'PAID' && tx.subscription_id) {
            const { data: sub } = await db
              .from('subscriptions')
              .select('id, billing_cycle')
              .eq('id', tx.subscription_id)
              .maybeSingle();
            if (sub) {
              const end = new Date();
              if (sub.billing_cycle === 'annual') end.setFullYear(end.getFullYear() + 1);
              else end.setMonth(end.getMonth() + 1);
              await db
                .from('subscriptions')
                .update({
                  status: 'active',
                  current_period_start: now,
                  current_period_end: end.toISOString(),
                  last_payment_status: 'succeeded',
                  last_payment_at: now,
                })
                .eq('id', sub.id);
            }
          }
        }
      }
    }
  }

  await db
    .from('payment_webhook_events')
    .update({ processing_status: 'PROCESSED', processed_at: new Date().toISOString() })
    .eq('provider_code', params.provider)
    .eq('external_event_id', externalEventId);

  return { status: 200, body: { ok: true, processed: true, eventId: externalEventId } };
}
