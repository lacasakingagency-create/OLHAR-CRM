import crypto from 'crypto';
import type { PaymentEnvironment, TransactionLifecycleStatus } from '../../../types/paymentCenter.js';

export const STRIPE_HANDLED_EVENTS = [
  'checkout.session.completed',
  'invoice.paid',
  'invoice.payment_failed',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'charge.refunded',
] as const;

export type StripeHandledEvent = (typeof STRIPE_HANDLED_EVENTS)[number];

export function getStripeRuntimeInfo(): {
  configured: boolean;
  webhookConfigured: boolean;
  environment: PaymentEnvironment | 'UNSET';
} {
  const key = process.env.STRIPE_SECRET_KEY?.trim() || '';
  const wh = process.env.STRIPE_WEBHOOK_SECRET?.trim() || '';
  const environment: PaymentEnvironment | 'UNSET' = !key
    ? 'UNSET'
    : key.startsWith('sk_live_') || key.startsWith('rk_live_')
      ? 'LIVE'
      : 'TEST';
  return {
    configured: Boolean(key),
    webhookConfigured: Boolean(wh),
    environment,
  };
}

/**
 * Verificação de assinatura Stripe (`Stripe-Signature: t=...,v1=...`)
 * com tolerância anti-replay opcional (default 5 minutos).
 */
export function verifyStripeWebhookSignature(params: {
  rawBody: string;
  signatureHeader?: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): { ok: boolean; reason?: string } {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return { ok: false, reason: 'STRIPE_WEBHOOK_SECRET não configurado no servidor.' };
  }
  if (!params.signatureHeader) {
    return { ok: false, reason: 'Cabeçalho Stripe-Signature ausente.' };
  }

  const parts = params.signatureHeader.split(',').map((s) => s.trim());
  const tsRaw = parts.find((p) => p.startsWith('t='))?.slice(2);
  const v1 = parts.find((p) => p.startsWith('v1='))?.slice(3);
  if (!tsRaw || !v1 || !/^\d+$/.test(tsRaw)) {
    return { ok: false, reason: 'Assinatura Stripe malformada.' };
  }

  if (params.toleranceSeconds && params.toleranceSeconds > 0) {
    const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
    const tsNum = Number(tsRaw);
    if (Math.abs(nowSec - tsNum) > params.toleranceSeconds) {
      return { ok: false, reason: 'Timestamp do webhook Stripe fora da janela de tolerância.' };
    }
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${tsRaw}.${params.rawBody}`, 'utf8')
    .digest('hex');

  try {
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(v1, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, reason: 'Assinatura Stripe inválida.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'Formato hexadecimal de assinatura inválido.' };
  }
}

export function mapStripeEventToLifecycle(eventType: string): TransactionLifecycleStatus | null {
  switch (eventType) {
    case 'checkout.session.completed':
    case 'invoice.paid':
    case 'payment_intent.succeeded':
      return 'PAID';
    case 'invoice.payment_failed':
    case 'payment_intent.payment_failed':
      return 'FAILED';
    case 'customer.subscription.deleted':
      return 'CANCELLED';
    case 'charge.refunded':
      return 'REFUNDED';
    default:
      return null;
  }
}

export async function testStripeConnectivity(): Promise<{
  ok: boolean;
  environment: PaymentEnvironment | 'UNSET';
  message: string;
  accountCountry?: string;
}> {
  const info = getStripeRuntimeInfo();
  if (!info.configured) {
    return {
      ok: false,
      environment: 'UNSET',
      message: 'STRIPE_SECRET_KEY não está configurada no servidor.',
    };
  }
  const secretKey = process.env.STRIPE_SECRET_KEY!.trim();
  try {
    const res = await fetch('https://api.stripe.com/v1/account', {
      method: 'GET',
      headers: { Authorization: `Bearer ${secretKey}` },
    });
    if (!res.ok) {
      return {
        ok: false,
        environment: info.environment,
        message: `Stripe respondeu HTTP ${res.status}. Verifique a chave API.`,
      };
    }
    const data = (await res.json()) as { country?: string; charges_enabled?: boolean };
    return {
      ok: true,
      environment: info.environment,
      accountCountry: data.country,
      message: `Ligação Stripe (${info.environment}) validada. País da conta: ${data.country || 'N/D'} · Cobranças ativas: ${data.charges_enabled ? 'Sim' : 'Não'}.`,
    };
  } catch (err) {
    return {
      ok: false,
      environment: info.environment,
      message: err instanceof Error ? err.message : 'Erro de rede ao contactar Stripe.',
    };
  }
}

export async function createStripeCheckoutSession(params: {
  amountDecimal: number;
  currencyCode: string;
  productName: string;
  mode: 'payment' | 'subscription';
  interval?: 'month' | 'year';
  organizationId: string;
  referenceCode: string;
  customerEmail?: string;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
  trialDays?: number;
}): Promise<{ ok: true; sessionId: string; checkoutUrl: string } | { ok: false; error: string }> {
  const info = getStripeRuntimeInfo();
  if (!info.configured) {
    return { ok: false, error: 'Stripe não está configurada no servidor.' };
  }
  const secretKey = process.env.STRIPE_SECRET_KEY!.trim();
  const unitAmountCents = Math.max(0, Math.round(params.amountDecimal * 100));
  const form = new URLSearchParams();
  form.set('mode', params.mode);
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);
  form.set('client_reference_id', params.referenceCode);
  form.set('metadata[organization_id]', params.organizationId);
  form.set('metadata[reference_code]', params.referenceCode);
  if (params.customerEmail) form.set('customer_email', params.customerEmail);

  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', params.currencyCode.toLowerCase());
  form.set('line_items[0][price_data][unit_amount]', String(unitAmountCents));
  form.set('line_items[0][price_data][product_data][name]', params.productName);
  if (params.mode === 'subscription' && params.interval) {
    form.set('line_items[0][price_data][recurring][interval]', params.interval);
    if (params.trialDays && params.trialDays > 0) {
      form.set('subscription_data[trial_period_days]', String(params.trialDays));
    }
    form.set('subscription_data[metadata][organization_id]', params.organizationId);
  }

  try {
    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': params.idempotencyKey,
      },
      body: form.toString(),
    });
    const data = (await res.json()) as { id?: string; url?: string; error?: { message?: string } };
    if (!res.ok || !data.id || !data.url) {
      return { ok: false, error: data.error?.message || `Erro Stripe HTTP ${res.status}` };
    }
    return { ok: true, sessionId: data.id, checkoutUrl: data.url };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Falha ao criar sessão Stripe.' };
  }
}

export async function createStripeRefund(params: {
  paymentIntentId: string;
  amountDecimal?: number;
  reason?: string;
  idempotencyKey: string;
}): Promise<{ ok: true; refundId: string; status: string } | { ok: false; error: string }> {
  const info = getStripeRuntimeInfo();
  if (!info.configured) {
    return { ok: false, error: 'Stripe não está configurada no servidor.' };
  }
  const form = new URLSearchParams();
  form.set('payment_intent', params.paymentIntentId);
  if (params.amountDecimal && params.amountDecimal > 0) {
    form.set('amount', String(Math.round(params.amountDecimal * 100)));
  }
  form.set('reason', 'requested_by_customer');
  try {
    const res = await fetch('https://api.stripe.com/v1/refunds', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY!.trim()}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': params.idempotencyKey,
      },
      body: form.toString(),
    });
    const data = (await res.json()) as { id?: string; status?: string; error?: { message?: string } };
    if (!res.ok || !data.id) {
      return { ok: false, error: data.error?.message || `Erro ao reembolsar na Stripe (HTTP ${res.status})` };
    }
    return { ok: true, refundId: data.id, status: data.status || 'succeeded' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Falha de rede no reembolso Stripe.' };
  }
}
