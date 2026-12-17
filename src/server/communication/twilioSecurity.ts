import crypto from 'node:crypto';

/**
 * Normaliza números de telefone para formato E.164 (ex: +244923000111).
 */
export function normalizePhoneE164(raw: string): string {
  if (!raw) return '';
  let cleaned = raw.trim().replace(/^whatsapp:/i, '');
  const hasPlus = cleaned.startsWith('+');
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return '';

  // Angola: números locais de 9 dígitos começados por 9 -> +244...
  if (!hasPlus && digits.length === 9 && digits.startsWith('9')) {
    return `+244${digits}`;
  }
  return `+${digits}`;
}

export function isValidE164(phone: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(phone);
}

export function toTwilioWhatsappAddress(phoneE164: string): string {
  const normalized = normalizePhoneE164(phoneE164);
  return normalized ? `whatsapp:${normalized}` : '';
}

/**
 * Calcula a assinatura oficial Twilio X-Twilio-Signature (HMAC-SHA1 Base64).
 */
export function computeTwilioSignature(
  authToken: string,
  fullUrl: string,
  params: Record<string, string | number | boolean | undefined>,
): string {
  const sortedKeys = Object.keys(params).sort();
  let data = fullUrl;
  for (const key of sortedKeys) {
    const val = params[key];
    if (val !== undefined) {
      data += `${key}${String(val)}`;
    }
  }
  return crypto.createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}

/**
 * Valida X-Twilio-Signature em tempo constante.
 */
export function verifyTwilioSignature(params: {
  authToken: string;
  signatureHeader: string | undefined;
  fullUrl: string;
  bodyParams: Record<string, string | number | boolean | undefined>;
}): boolean {
  if (!params.authToken || !params.signatureHeader) return false;
  const expected = computeTwilioSignature(
    params.authToken,
    params.fullUrl,
    params.bodyParams,
  );
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(params.signatureHeader.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isOptOutMessage(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  return /^(stop|parar|pare|cancelar|sair|remover|unsubscribe|optout|opt-out)\b/i.test(
    normalized,
  );
}

export function detectHumanHandoffTrigger(
  text: string,
): { triggered: boolean; reason: string } {
  const lower = text.toLowerCase();
  if (
    /\b(humano|atendente|pessoa\s+real|falar\s+com\s+algu[eé]m|gerente|supervisor|operador|speak\s+to\s+a?\s*human|representative)\b/i.test(
      lower,
    )
  ) {
    return {
      triggered: true,
      reason: 'Cliente solicitou atendimento humano direto.',
    };
  }
  if (
    /\b(reclama[çc][aã]o\s+grave|advogado|processo|fraude|burla|estorno|reembolso|devolu[çc][aã]o|complaint|refund|lawsuit)\b/i.test(
      lower,
    )
  ) {
    return {
      triggered: true,
      reason: 'Reclamação sensível ou risco financeiro/jurídico detetado.',
    };
  }
  if (
    /\b(desconto\s+especial|autoriza[çc][aã]o\s+especial|contrato\s+personalizado|exce[çc][aã]o\s+comercial)\b/i.test(
      lower,
    )
  ) {
    return {
      triggered: true,
      reason: 'Pedido requer autorização comercial especial da equipa.',
    };
  }
  return { triggered: false, reason: '' };
}

/**
 * Proteção contra loops infinitos de resposta automática para o mesmo contacto.
 */
export class CommunicationLoopGuard {
  private recentOutbound = new Map<string, number[]>();
  private readonly maxPerWindow: number;
  private readonly windowMs: number;

  constructor(maxPerWindow = 5, windowMs = 120_000) {
    this.maxPerWindow = maxPerWindow;
    this.windowMs = windowMs;
  }

  canReply(conversationKey: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const recent = (this.recentOutbound.get(conversationKey) || []).filter(
      (t) => t > cutoff,
    );
    if (recent.length >= this.maxPerWindow) {
      this.recentOutbound.set(conversationKey, recent);
      return false;
    }
    recent.push(now);
    this.recentOutbound.set(conversationKey, recent);
    return true;
  }

  reset(): void {
    this.recentOutbound.clear();
  }
}
