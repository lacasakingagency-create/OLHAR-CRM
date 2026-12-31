import type { PaymentEnvironment } from '../../../types/paymentCenter.js';

/**
 * Módulo dedicado EMIS / MULTICAIXA Express & GPO.
 * Enquanto não houver contrato comercial, entidade adquirente, identificação do comerciante
 * e documentação oficial de callbacks, permanece honestamente como PENDING_COMMERCIAL_APPROVAL.
 * NÃO inventa endpoints nem parâmetros da EMIS.
 */
export function getEmisRuntimeInfo(): {
  configured: boolean;
  webhookConfigured: boolean;
  environment: PaymentEnvironment | 'UNSET';
  note: string;
} {
  const merchantId = process.env.EMIS_MCX_MERCHANT_ID?.trim() || '';
  const apiKey = process.env.EMIS_MCX_API_KEY?.trim() || '';
  const gpoToken = process.env.EMIS_GPO_FRAME_TOKEN?.trim() || '';
  const webhookSecret = process.env.EMIS_MCX_WEBHOOK_SECRET?.trim() || '';
  const configured = Boolean(merchantId && (apiKey || gpoToken));
  return {
    configured,
    webhookConfigured: Boolean(webhookSecret),
    environment: configured
      ? (process.env.EMIS_ENV || 'TEST').toUpperCase() === 'LIVE'
        ? 'LIVE'
        : 'TEST'
      : 'UNSET',
    note: configured
      ? 'Identificadores EMIS configurados. Conclua homologação junto da entidade adquirente antes de ativar em produção.'
      : 'PENDING_COMMERCIAL_APPROVAL: aguarda contrato comercial com entidade adquirente, Merchant ID e credenciais oficiais EMIS / GPO.',
  };
}

export async function testEmisConnectivity(): Promise<{
  ok: boolean;
  environment: PaymentEnvironment | 'UNSET';
  message: string;
}> {
  const info = getEmisRuntimeInfo();
  if (!info.configured) {
    return { ok: false, environment: 'UNSET', message: info.note };
  }
  return {
    ok: false,
    environment: info.environment,
    message:
      'Credenciais EMIS detetadas, mas a verificação automática requer URL oficial de homologação da entidade adquirente.',
  };
}
