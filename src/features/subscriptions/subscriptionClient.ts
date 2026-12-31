import { supabase } from '../../lib/supabase';
import {
  calculateSubscriptionQuote,
  computeFeatureAccessMap,
  computeTrialStatus,
  DEFAULT_BANK_ACCOUNTS,
  DEFAULT_SUBSCRIPTION_PLANS,
  PLAN_FEATURE_CATALOG,
} from './billingCalculator';
import type {
  BankTransferAccount,
  BillingCycle,
  OrganizationSubscription,
  PaymentGatewayStatus,
  PaymentMethodType,
  PlanCode,
  PortalSubscriptionsOverview,
  SubscriptionPlanConfig,
  SubscriptionStatePayload,
  SupportedBillingCurrency,
} from '../../types/subscriptions';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!supabase) return headers;
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function readJsonSafely<T>(res: Response): Promise<T | null> {
  const text = await res.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function getLocalSubKey(orgId: string): string {
  return `abizmar_subscription_local_v1:${orgId || 'default'}`;
}

export function loadLocalSubscription(orgId: string): OrganizationSubscription | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getLocalSubKey(orgId));
    if (!raw) return null;
    return JSON.parse(raw) as OrganizationSubscription;
  } catch {
    return null;
  }
}

function saveLocalSubscription(orgId: string, sub: OrganizationSubscription): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getLocalSubKey(orgId), JSON.stringify(sub));
    window.dispatchEvent(new CustomEvent('abizmar:subscription-updated', { detail: { orgId } }));
  } catch {
    // ignore storage errors
  }
}

const DEFAULT_CLIENT_GATEWAYS: PaymentGatewayStatus[] = [
  {
    provider: 'stripe',
    label: 'Stripe (Cartão de débito / crédito)',
    configured: false,
    requiresExternalSetup: true,
    supportedCurrencies: ['EUR', 'USD', 'GBP', 'BRL'],
    envHint: 'STRIPE_SECRET_KEY + STRIPE_WEBHOOK_SECRET',
    note: 'Tokenização segura no servidor — nunca armazenamos dados do cartão ou CVV.',
  },
  {
    provider: 'emis_mcx',
    label: 'EMIS MCX (Multicaixa Express)',
    configured: false,
    requiresExternalSetup: true,
    supportedCurrencies: ['AOA'],
    envHint: 'EMIS_MCX_MERCHANT_ID + EMIS_MCX_API_KEY',
    note: 'Validação de pagamento efetuada por webhook assinado no servidor.',
  },
  {
    provider: 'pix',
    label: 'Pix (Brasil)',
    configured: false,
    requiresExternalSetup: true,
    supportedCurrencies: ['BRL'],
    envHint: 'PIX_PROVIDER_KEY + PIX_WEBHOOK_SECRET',
    note: 'Confirmação instantânea validada exclusivamente no servidor.',
  },
  {
    provider: 'bank_transfer',
    label: 'Transferência Bancária (EUR, USD, GBP, Kz, BRL)',
    configured: true,
    requiresExternalSetup: false,
    supportedCurrencies: ['EUR', 'USD', 'GBP', 'AOA', 'BRL'],
    envHint: 'Configurado pelo Super Admin no Portal',
    note: 'Confirmação manual segura após verificação do comprovativo.',
  },
];

export async function fetchSubscriptionPlans(): Promise<{
  schemaReady: boolean;
  plans: SubscriptionPlanConfig[];
  bankAccounts: BankTransferAccount[];
  gateways: PaymentGatewayStatus[];
}> {
  try {
    const res = await fetch('/api/subscriptions/plans', { method: 'GET' });
    const data = await readJsonSafely<{
      schemaReady?: boolean;
      plans?: SubscriptionPlanConfig[];
      bankAccounts?: BankTransferAccount[];
      gateways?: PaymentGatewayStatus[];
    }>(res);
    if (res.ok && data?.plans && data.plans.length > 0) {
      return {
        schemaReady: Boolean(data.schemaReady),
        plans: data.plans,
        bankAccounts:
          data.bankAccounts && data.bankAccounts.length > 0
            ? data.bankAccounts
            : DEFAULT_BANK_ACCOUNTS,
        gateways:
          data.gateways && data.gateways.length > 0
            ? data.gateways
            : DEFAULT_CLIENT_GATEWAYS,
      };
    }
  } catch {
    // Fallback below
  }
  return {
    schemaReady: false,
    plans: DEFAULT_SUBSCRIPTION_PLANS,
    bankAccounts: DEFAULT_BANK_ACCOUNTS,
    gateways: DEFAULT_CLIENT_GATEWAYS,
  };
}

export async function fetchSubscriptionState(params: {
  organizationId: string;
  userId?: string;
}): Promise<SubscriptionStatePayload> {
  const { organizationId, userId } = params;
  try {
    const headers = await getAuthHeaders();
    const qs = new URLSearchParams({ organizationId });
    if (userId) qs.set('userId', userId);
    const res = await fetch(`/api/subscriptions/state?${qs.toString()}`, {
      method: 'GET',
      headers,
    });
    const data = await readJsonSafely<SubscriptionStatePayload>(res);
    if (res.ok && data) {
      if (!data.subscription) {
        const localSub = loadLocalSubscription(organizationId);
        if (localSub && !data.schemaReady) {
          return {
            ...data,
            subscription: localSub,
            trialStatus: computeTrialStatus(localSub),
          };
        }
      }
      return data;
    }
  } catch {
    // Graceful local fallback below
  }

  const localSub = loadLocalSubscription(organizationId);
  const activePlan =
    DEFAULT_SUBSCRIPTION_PLANS.find((p) => p.code === (localSub?.planCode || 'PRO')) ||
    DEFAULT_SUBSCRIPTION_PLANS[0];
  const includedSeats = localSub?.includedSeats ?? activePlan.includedSeats;
  const additionalSeats = localSub?.additionalSeats ?? 0;
  const totalSeats = includedSeats + additionalSeats;

  return {
    schemaReady: false,
    persistenceMode: 'local',
    warning:
      'A utilizar estado local até executar a migration 0014_abizmar_subscriptions.sql no Supabase.',
    organizationId,
    plans: DEFAULT_SUBSCRIPTION_PLANS,
    featureCatalog: PLAN_FEATURE_CATALOG,
    bankAccounts: DEFAULT_BANK_ACCOUNTS,
    gateways: DEFAULT_CLIENT_GATEWAYS,
    subscription: localSub,
    licenses: {
      includedSeats,
      additionalSeats,
      pendingRemovalSeats: localSub?.pendingRemovalSeats ?? 0,
      totalSeats,
      usedSeats: 1,
      pendingInvites: 0,
      availableSeats: Math.max(0, totalSeats - 1),
    },
    trialStatus: computeTrialStatus(localSub),
    paymentMethods: [],
    transactions: [],
    invoices: [],
    events: [],
    featureAccess: computeFeatureAccessMap(activePlan, localSub),
  };
}

export async function activateSubscriptionTrial(params: {
  organizationId: string;
  planCode: PlanCode;
  billingCycle: BillingCycle;
  additionalSeats: number;
  currencyCode: SupportedBillingCurrency;
  paymentMethodType: PaymentMethodType;
  referenceNote?: string;
  plans: SubscriptionPlanConfig[];
}): Promise<{ ok: boolean; subscription: OrganizationSubscription; warning?: string }> {
  const {
    organizationId,
    planCode,
    billingCycle,
    additionalSeats,
    currencyCode,
    paymentMethodType,
    referenceNote,
    plans,
  } = params;

  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/subscriptions/action', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'start_trial',
        organizationId,
        planCode,
        billingCycle,
        additionalSeats,
        currencyCode,
        paymentMethodType,
        referenceNote,
      }),
    });
    const data = await readJsonSafely<{
      ok?: boolean;
      subscription?: OrganizationSubscription;
      error?: string;
    }>(res);
    if (res.ok && data?.subscription) {
      saveLocalSubscription(organizationId, data.subscription);
      return { ok: true, subscription: data.subscription };
    }
  } catch {
    // Fallback to local state so onboarding never blocks user when migration 0014 is pending
  }

  const plan = plans.find((p) => p.code === planCode) || DEFAULT_SUBSCRIPTION_PLANS[0];
  const quote = calculateSubscriptionQuote({
    plan,
    billingCycle,
    additionalSeats,
    currencyOverride: currencyCode,
  });
  const nowIso = new Date().toISOString();
  const localSub: OrganizationSubscription = {
    id: `local-sub-${Date.now()}`,
    organizationId,
    planCode,
    status: 'trialing',
    billingCycle,
    currencyCode,
    includedSeats: quote.includedSeats,
    additionalSeats: quote.additionalSeats,
    pendingRemovalSeats: 0,
    totalSeats: quote.totalSeats,
    paymentMethodType,
    trialStartsAt: quote.trialStartDate,
    trialEndsAt: quote.trialEndDate,
    currentPeriodStart: quote.trialStartDate,
    currentPeriodEnd: quote.trialEndDate,
    cancelAtPeriodEnd: false,
    baseAmount: quote.planCyclePrice,
    extraSeatsAmount: quote.additionalSeatsSubtotal,
    totalAmount: quote.totalCycleAmount,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  saveLocalSubscription(organizationId, localSub);
  return {
    ok: true,
    subscription: localSub,
    warning:
      'Período experimental ativado. Execute a migration 0014 no Supabase para sincronização central no servidor.',
  };
}

export async function postSubscriptionAction(
  body: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/subscriptions/action', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const data = await readJsonSafely<Record<string, unknown>>(res);
    if (res.ok && data) {
      if (data.subscription && typeof body.organizationId === 'string') {
        saveLocalSubscription(
          body.organizationId,
          data.subscription as OrganizationSubscription,
        );
      }
      return { ok: true, data };
    }
    return {
      ok: false,
      error: (data?.error as string) || `Erro HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro de ligação ao servidor.',
    };
  }
}

export async function fetchPortalSubscriptions(
  organizationId?: string,
  userId?: string,
): Promise<{
  ok: boolean;
  status: number;
  data?: PortalSubscriptionsOverview;
  error?: string;
}> {
  try {
    const headers = await getAuthHeaders();
    const qs = new URLSearchParams();
    if (organizationId) qs.set('organizationId', organizationId);
    if (userId) qs.set('userId', userId);
    const res = await fetch(`/api/portal/subscriptions?${qs.toString()}`, {
      method: 'GET',
      headers,
    });
    const data = await readJsonSafely<PortalSubscriptionsOverview & { error?: string }>(res);
    if (res.ok && data) return { ok: true, status: res.status, data };
    return {
      ok: false,
      status: res.status,
      error: data?.error || `Erro HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro de ligação.',
    };
  }
}

export async function postPortalSubscriptionsAction(
  body: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/portal/subscriptions/action', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const data = await readJsonSafely<{ ok?: boolean; error?: string }>(res);
    if (res.ok) return { ok: true };
    return { ok: false, error: data?.error || `Erro HTTP ${res.status}` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro de ligação.',
    };
  }
}
