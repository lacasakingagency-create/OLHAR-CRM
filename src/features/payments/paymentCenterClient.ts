import { supabase } from '../../lib/supabase';
import type {
  CheckoutOptionsPayload,
  PaymentCenterOverviewPayload,
} from '../../types/paymentCenter';
import type { BillingCycle, PlanCode, SupportedBillingCurrency } from '../../types/subscriptions';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!supabase) return headers;
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function readJson<T>(res: Response): Promise<T | null> {
  const text = await res.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function fetchPaymentCenterOverview(filters?: {
  range?: string;
  startDate?: string;
  endDate?: string;
  country?: string;
  currency?: string;
  gateway?: string;
  plan?: string;
  organizationId?: string;
}): Promise<{ ok: boolean; status: number; data?: PaymentCenterOverviewPayload; error?: string }> {
  try {
    const headers = await getAuthHeaders();
    const qs = new URLSearchParams();
    if (filters?.range) qs.set('range', filters.range);
    if (filters?.startDate) qs.set('startDate', filters.startDate);
    if (filters?.endDate) qs.set('endDate', filters.endDate);
    if (filters?.country) qs.set('country', filters.country);
    if (filters?.currency) qs.set('currency', filters.currency);
    if (filters?.gateway) qs.set('gateway', filters.gateway);
    if (filters?.plan) qs.set('plan', filters.plan);
    if (filters?.organizationId) qs.set('organizationId', filters.organizationId);
    const res = await fetch(`/api/portal/payment-center?${qs.toString()}`, {
      method: 'GET',
      headers,
    });
    const data = await readJson<PaymentCenterOverviewPayload & { error?: string }>(res);
    if (res.ok && data) return { ok: true, status: res.status, data };
    return { ok: false, status: res.status, error: data?.error || `Erro HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, status: 500, error: err instanceof Error ? err.message : 'Erro de ligação.' };
  }
}

export async function postPaymentCenterAction<T = Record<string, unknown>>(
  body: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/portal/payment-center/action', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const data = await readJson<T & { error?: string }>(res);
    if (res.ok && data) return { ok: true, status: res.status, data };
    return { ok: false, status: res.status, error: data?.error || `Erro HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, status: 500, error: err instanceof Error ? err.message : 'Erro de ligação.' };
  }
}

export async function fetchCheckoutOptions(params: {
  organizationId: string;
  countryCode?: string;
}): Promise<{ ok: boolean; data?: CheckoutOptionsPayload; error?: string }> {
  try {
    const headers = await getAuthHeaders();
    const qs = new URLSearchParams({ organizationId: params.organizationId });
    if (params.countryCode) qs.set('countryCode', params.countryCode);
    const res = await fetch(`/api/payments/checkout-options?${qs.toString()}`, {
      method: 'GET',
      headers,
    });
    const data = await readJson<CheckoutOptionsPayload & { error?: string }>(res);
    if (res.ok && data) return { ok: true, data };
    return { ok: false, error: data?.error || `Erro HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro de ligação.' };
  }
}

export async function createCheckoutSession(params: {
  organizationId: string;
  planCode: PlanCode;
  billingCycle: BillingCycle;
  additionalSeats: number;
  currencyCode: SupportedBillingCurrency;
  methodKey: string;
  countryCode: string;
}): Promise<{
  ok: boolean;
  mode?: 'redirect' | 'bank_transfer';
  checkoutUrl?: string;
  referenceCode?: string;
  expiresAt?: string;
  error?: string;
}> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/payments/checkout/session', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = await readJson<{
      ok?: boolean;
      mode?: 'redirect' | 'bank_transfer';
      checkoutUrl?: string;
      referenceCode?: string;
      expiresAt?: string;
      error?: string;
    }>(res);
    if (res.ok && data?.ok) {
      return {
        ok: true,
        mode: data.mode,
        checkoutUrl: data.checkoutUrl,
        referenceCode: data.referenceCode,
        expiresAt: data.expiresAt,
      };
    }
    return { ok: false, error: data?.error || `Erro HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro de ligação.' };
  }
}
