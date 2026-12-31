import crypto from 'crypto';
import type {
  PaymentGatewayStatus,
  PaymentMethodType,
  SupportedBillingCurrency,
} from '../../types/subscriptions.js';

export function getPaymentGatewayStatuses(): PaymentGatewayStatus[] {
  const stripeReady = Boolean(
    process.env.STRIPE_SECRET_KEY?.trim() &&
      process.env.STRIPE_WEBHOOK_SECRET?.trim(),
  );
  const emisReady = Boolean(
    process.env.EMIS_MCX_MERCHANT_ID?.trim() &&
      process.env.EMIS_MCX_API_KEY?.trim(),
  );
  const pixReady = Boolean(
    process.env.PIX_PROVIDER_KEY?.trim() &&
      process.env.PIX_WEBHOOK_SECRET?.trim(),
  );

  return [
    {
      provider: 'stripe',
      label: 'Stripe (Cartão de débito / crédito)',
      configured: stripeReady,
      requiresExternalSetup: true,
      supportedCurrencies: ['EUR', 'USD', 'GBP', 'BRL'],
      envHint: 'STRIPE_SECRET_KEY + STRIPE_WEBHOOK_SECRET',
      note: stripeReady
        ? 'Gateway ativo com tokenização segura — sem armazenamento de cartão ou CVV.'
        : 'Credenciais Stripe pendentes no servidor. Pode ativar os 30 dias gratuitos e concluir depois.',
    },
    {
      provider: 'emis_mcx',
      label: 'EMIS MCX (Multicaixa Express)',
      configured: emisReady,
      requiresExternalSetup: true,
      supportedCurrencies: ['AOA'],
      envHint: 'EMIS_MCX_MERCHANT_ID + EMIS_MCX_API_KEY',
      note: emisReady
        ? 'Gateway EMIS Multicaixa Express ativo para pagamentos em Kwanzas (AOA).'
        : 'Credenciais EMIS MCX pendentes no servidor. Pagamentos serão validados via webhook assinado.',
    },
    {
      provider: 'pix',
      label: 'Pix (Brasil)',
      configured: pixReady,
      requiresExternalSetup: true,
      supportedCurrencies: ['BRL'],
      envHint: 'PIX_PROVIDER_KEY + PIX_WEBHOOK_SECRET',
      note: pixReady
        ? 'Gateway Pix ativo com confirmação instantânea por webhook.'
        : 'Credenciais do provedor Pix pendentes no servidor.',
    },
    {
      provider: 'bank_transfer',
      label: 'Transferência Bancária (EUR, USD, GBP, Kz, BRL)',
      configured: true,
      requiresExternalSetup: false,
      supportedCurrencies: ['EUR', 'USD', 'GBP', 'AOA', 'BRL'],
      envHint: 'Configurado pelo Super Admin no Portal',
      note: 'Transferências ficam com estado pendente até confirmação manual/segura do comprovativo.',
    },
  ];
}

export function isCurrencySupportedByProvider(
  provider: PaymentMethodType,
  currency: SupportedBillingCurrency,
): boolean {
  if (provider === 'none_trial' || provider === 'bank_transfer') return true;
  const g = getPaymentGatewayStatuses().find((x) => x.provider === provider);
  return g ? g.supportedCurrencies.includes(currency) : false;
}

/**
 * Validação criptográfica HMAC-SHA256 para webhooks de pagamento.
 * Rejeita qualquer chamada não assinada ou com assinatura divergente.
 */
export function verifyPaymentWebhookSignature(params: {
  provider: 'stripe' | 'emis_mcx' | 'pix';
  rawBody: string;
  signatureHeader?: string;
}): { ok: boolean; reason?: string } {
  const secret =
    params.provider === 'stripe'
      ? process.env.STRIPE_WEBHOOK_SECRET?.trim()
      : params.provider === 'emis_mcx'
        ? process.env.EMIS_MCX_WEBHOOK_SECRET?.trim()
        : process.env.PIX_WEBHOOK_SECRET?.trim();

  if (!secret) {
    return {
      ok: false,
      reason: `Segredo de webhook (${params.provider}) não configurado no servidor.`,
    };
  }
  if (!params.signatureHeader) {
    return {
      ok: false,
      reason: 'Cabeçalho de assinatura do webhook ausente.',
    };
  }

  let providedHex = params.signatureHeader.trim();
  // Suporta formato Stripe "t=...,v1=..."
  if (params.provider === 'stripe' && providedHex.includes('v1=')) {
    const parts = providedHex.split(',');
    const ts = parts.find((p) => p.startsWith('t='))?.slice(2);
    const v1 = parts.find((p) => p.startsWith('v1='))?.slice(3);
    if (!ts || !v1) {
      return { ok: false, reason: 'Assinatura Stripe malformada.' };
    }
    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${ts}.${params.rawBody}`, 'utf8')
      .digest('hex');
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(v1, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, reason: 'Assinatura Stripe inválida.' };
    }
    return { ok: true };
  }

  providedHex = providedHex.replace(/^sha256=/i, '');
  const expected = crypto
    .createHmac('sha256', secret)
    .update(params.rawBody, 'utf8')
    .digest('hex');

  try {
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(providedHex, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, reason: 'Assinatura do webhook inválida.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'Formato de assinatura inválido.' };
  }
}
