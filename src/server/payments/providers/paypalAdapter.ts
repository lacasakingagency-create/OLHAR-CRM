import type { PaymentEnvironment } from '../../../types/paymentCenter.js';

export function getPayPalRuntimeInfo(): {
  configured: boolean;
  webhookConfigured: boolean;
  environment: PaymentEnvironment | 'UNSET';
  baseUrl: string;
} {
  const clientId = process.env.PAYPAL_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET?.trim() || '';
  const webhookId = process.env.PAYPAL_WEBHOOK_ID?.trim() || '';
  const envRaw = (process.env.PAYPAL_ENV || 'sandbox').toLowerCase();
  const isLive = envRaw === 'live' || envRaw === 'production';
  const configured = Boolean(clientId && clientSecret);
  return {
    configured,
    webhookConfigured: Boolean(webhookId),
    environment: configured ? (isLive ? 'LIVE' : 'TEST') : 'UNSET',
    baseUrl: isLive ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com',
  };
}

async function fetchPayPalAccessToken(): Promise<
  { ok: true; accessToken: string; baseUrl: string } | { ok: false; error: string }
> {
  const info = getPayPalRuntimeInfo();
  if (!info.configured) {
    return {
      ok: false,
      error: 'PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET não estão configuradas no servidor.',
    };
  }
  const basic = Buffer.from(
    `${process.env.PAYPAL_CLIENT_ID!.trim()}:${process.env.PAYPAL_CLIENT_SECRET!.trim()}`,
    'utf8',
  ).toString('base64');

  try {
    const res = await fetch(`${info.baseUrl}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    const data = (await res.json()) as { access_token?: string; error_description?: string };
    if (!res.ok || !data.access_token) {
      return { ok: false, error: data.error_description || `Erro OAuth PayPal HTTP ${res.status}` };
    }
    return { ok: true, accessToken: data.access_token, baseUrl: info.baseUrl };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro de rede ao contactar PayPal.' };
  }
}

export async function testPayPalConnectivity(): Promise<{
  ok: boolean;
  environment: PaymentEnvironment | 'UNSET';
  message: string;
}> {
  const info = getPayPalRuntimeInfo();
  const token = await fetchPayPalAccessToken();
  if (!token.ok) {
    return { ok: false, environment: info.environment, message: token.error };
  }
  return {
    ok: true,
    environment: info.environment,
    message: `OAuth PayPal (${info.environment}) validado. Confirme a elegibilidade comercial da entidade antes de ativar recebimentos.`,
  };
}

export async function createPayPalOrder(params: {
  amountDecimal: number;
  currencyCode: string;
  referenceCode: string;
  description: string;
  returnUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
}): Promise<{ ok: true; orderId: string; approveUrl: string | null } | { ok: false; error: string }> {
  const auth = await fetchPayPalAccessToken();
  if (!auth.ok) return auth;

  try {
    const res = await fetch(`${auth.baseUrl}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
        'PayPal-Request-Id': params.idempotencyKey,
      },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [
          {
            reference_id: params.referenceCode,
            description: params.description,
            amount: {
              currency_code: params.currencyCode.toUpperCase(),
              value: params.amountDecimal.toFixed(2),
            },
          },
        ],
        application_context: {
          return_url: params.returnUrl,
          cancel_url: params.cancelUrl,
        },
      }),
    });
    const data = (await res.json()) as {
      id?: string;
      links?: { rel: string; href: string }[];
      message?: string;
    };
    if (!res.ok || !data.id) {
      return { ok: false, error: data.message || `Erro ao criar ordem PayPal (HTTP ${res.status})` };
    }
    const approveUrl = data.links?.find((l) => l.rel === 'approve')?.href || null;
    return { ok: true, orderId: data.id, approveUrl };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Falha de rede no PayPal.' };
  }
}

export async function capturePayPalOrder(
  orderId: string,
  idempotencyKey: string,
): Promise<{ ok: true; captureId: string; status: string } | { ok: false; error: string }> {
  const auth = await fetchPayPalAccessToken();
  if (!auth.ok) return auth;

  try {
    const res = await fetch(`${auth.baseUrl}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
        'PayPal-Request-Id': idempotencyKey,
      },
    });
    const data = (await res.json()) as { id?: string; status?: string; message?: string };
    if (!res.ok || !data.id) {
      return { ok: false, error: data.message || `Erro ao capturar ordem PayPal (HTTP ${res.status})` };
    }
    return { ok: true, captureId: data.id, status: data.status || 'COMPLETED' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Falha ao capturar ordem PayPal.' };
  }
}
