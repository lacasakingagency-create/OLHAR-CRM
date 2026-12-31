import type { PaymentEnvironment } from '../../../types/paymentCenter.js';

/**
 * Módulo dedicado AIRTM PAYINS INTEGRATION.
 * Totalmente separado de contas bancárias virtuais (USD/EUR/GBP) e cartões de despesa.
 * NÃO inventa endpoints nem parâmetros não confirmados na documentação oficial da AirTM.
 */
export function getAirTmRuntimeInfo(): {
  configured: boolean;
  webhookConfigured: boolean;
  environment: PaymentEnvironment | 'UNSET';
  note: string;
} {
  const apiKey = process.env.AIRTM_API_KEY?.trim() || '';
  const webhookSecret = process.env.AIRTM_WEBHOOK_SECRET?.trim() || '';
  const baseUrl = process.env.AIRTM_PAYINS_BASE_URL?.trim() || '';
  const configured = Boolean(apiKey && baseUrl);
  return {
    configured,
    webhookConfigured: Boolean(webhookSecret),
    environment: configured
      ? (process.env.AIRTM_ENV || 'TEST').toUpperCase() === 'LIVE'
        ? 'LIVE'
        : 'TEST'
      : 'UNSET',
    note: configured
      ? 'Credenciais AirTM Payins detetadas. Confirme endpoints oficiais e elegibilidade comercial antes de ativar.'
      : 'AirTM Payins API pendente (AIRTM_API_KEY + AIRTM_PAYINS_BASE_URL). Contas virtuais pessoais e cartão virtual não ativam recebimentos automáticos.',
  };
}

export async function testAirTmConnectivity(): Promise<{
  ok: boolean;
  environment: PaymentEnvironment | 'UNSET';
  message: string;
}> {
  const info = getAirTmRuntimeInfo();
  if (!info.configured) {
    return { ok: false, environment: 'UNSET', message: info.note };
  }
  return {
    ok: false,
    environment: info.environment,
    message:
      'Variáveis AirTM presentes, mas a validação em tempo real requer o endpoint oficial da versão contratada da AirTM Payins API (mantido como PENDING_COMMERCIAL_APPROVAL).',
  };
}
