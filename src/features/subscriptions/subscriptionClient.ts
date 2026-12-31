import { supabase } from '../../lib/supabase';
import {
  computeFeatureAccessMap,
  computeTrialStatus,
  DEFAULT_BANK_ACCOUNTS,
  DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS,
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

function notifySubscriptionUpdated(orgId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent('abizmar:subscription-updated', { detail: { orgId } }),
    );
  } catch {
    // ignore dispatch errors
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
    // Graceful server-unavailable metadata fallback (never grants workspace access)
  }
  return {
    schemaReady: false,
    plans: DEFAULT_SUBSCRIPTION_PLANS,
    bankAccounts: DEFAULT_BANK_ACCOUNTS,
    gateways: DEFAULT_CLIENT_GATEWAYS,
  };
}

/**
 * Consulta o estado autoritativo da subscrição no servidor/Supabase.
 * NÃO utiliza localStorage como fonte de verdade para subscrições ou pagamentos.
 */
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
    const data = await readJsonSafely<SubscriptionStatePayload & { error?: string }>(res);
    if (res.ok && data && data.accessCheck) {
      return data;
    }
    const errText =
      data?.error ||
      `Não foi possível validar a subscrição no servidor (HTTP ${res.status}).`;
    return {
      schemaReady: false,
      persistenceMode: 'unavailable',
      warning: errText,
      organizationId,
      plans: DEFAULT_SUBSCRIPTION_PLANS,
      featureCatalog: PLAN_FEATURE_CATALOG,
      bankAccounts: DEFAULT_BANK_ACCOUNTS,
      gateways: DEFAULT_CLIENT_GATEWAYS,
      globalSettings: DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS,
      accessCheck: {
        workspaceAllowed: false,
        isSuperAdmin: false,
        memberRole: null,
        canManageBilling: false,
        accessDecision: 'schema_pending',
        gateReason: errText,
        organizationId,
        subscriptionStatus: null,
        planCode: null,
        trialEndsAt: null,
        gracePeriodEndsAt: null,
      },
      subscription: null,
      licenses: {
        includedSeats: 5,
        additionalSeats: 0,
        pendingRemovalSeats: 0,
        totalSeats: 5,
        usedSeats: 0,
        pendingInvites: 0,
        availableSeats: 0,
      },
      trialStatus: computeTrialStatus(null),
      paymentMethods: [],
      transactions: [],
      invoices: [],
      events: [],
      featureAccess: computeFeatureAccessMap(DEFAULT_SUBSCRIPTION_PLANS[0], {
        id: 'none',
        organizationId,
        planCode: 'PRO',
        status: 'expired',
        billingCycle: 'monthly',
        currencyCode: 'USD',
        includedSeats: 5,
        additionalSeats: 0,
        pendingRemovalSeats: 0,
        totalSeats: 5,
        paymentMethodType: 'none_trial',
        trialStartsAt: null,
        trialEndsAt: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        baseAmount: 0,
        extraSeatsAmount: 0,
        totalAmount: 0,
        createdAt: '',
        updatedAt: '',
      }),
    };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'Servidor de validação de subscrições inacessível.';
    return {
      schemaReady: false,
      persistenceMode: 'unavailable',
      warning: msg,
      organizationId,
      plans: DEFAULT_SUBSCRIPTION_PLANS,
      featureCatalog: PLAN_FEATURE_CATALOG,
      bankAccounts: DEFAULT_BANK_ACCOUNTS,
      gateways: DEFAULT_CLIENT_GATEWAYS,
      globalSettings: DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS,
      accessCheck: {
        workspaceAllowed: false,
        isSuperAdmin: false,
        memberRole: null,
        canManageBilling: false,
        accessDecision: 'schema_pending',
        gateReason: msg,
        organizationId,
        subscriptionStatus: null,
        planCode: null,
        trialEndsAt: null,
        gracePeriodEndsAt: null,
      },
      subscription: null,
      licenses: {
        includedSeats: 5,
        additionalSeats: 0,
        pendingRemovalSeats: 0,
        totalSeats: 5,
        usedSeats: 0,
        pendingInvites: 0,
        availableSeats: 0,
      },
      trialStatus: computeTrialStatus(null),
      paymentMethods: [],
      transactions: [],
      invoices: [],
      events: [],
      featureAccess: computeFeatureAccessMap(DEFAULT_SUBSCRIPTION_PLANS[0], {
        id: 'none',
        organizationId,
        planCode: 'PRO',
        status: 'expired',
        billingCycle: 'monthly',
        currencyCode: 'USD',
        includedSeats: 5,
        additionalSeats: 0,
        pendingRemovalSeats: 0,
        totalSeats: 5,
        paymentMethodType: 'none_trial',
        trialStartsAt: null,
        trialEndsAt: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        baseAmount: 0,
        extraSeatsAmount: 0,
        totalAmount: 0,
        createdAt: '',
        updatedAt: '',
      }),
    };
  }
}

/**
 * Ativa o período experimental EXCLUSIVAMENTE no servidor/Supabase.
 * Sem fallback para localStorage — nunca simula subscrição ou pagamento.
 */
export async function activateSubscriptionTrial(params: {
  organizationId: string;
  planCode: PlanCode;
  billingCycle: BillingCycle;
  additionalSeats: number;
  currencyCode: SupportedBillingCurrency;
  paymentMethodType: PaymentMethodType;
  referenceNote?: string;
  plans?: SubscriptionPlanConfig[];
}): Promise<{
  ok: boolean;
  subscription?: OrganizationSubscription;
  error?: string;
}> {
  const {
    organizationId,
    planCode,
    billingCycle,
    additionalSeats,
    currencyCode,
    paymentMethodType,
    referenceNote,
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
      notifySubscriptionUpdated(organizationId);
      return { ok: true, subscription: data.subscription };
    }
    return {
      ok: false,
      error:
        data?.error ||
        `Não foi possível ativar o período experimental no servidor (HTTP ${res.status}).`,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Erro de ligação ao servidor ao ativar subscrição.',
    };
  }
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
      if (typeof body.organizationId === 'string') {
        notifySubscriptionUpdated(body.organizationId);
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
