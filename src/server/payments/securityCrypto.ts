import crypto from 'crypto';
import type {
  BankAccountOwnershipType,
  PaymentLifecycleState,
  PaymentMethodConfigRecord,
  TransactionLifecycleStatus,
} from '../../types/paymentCenter.js';

/**
 * Chaves privadas permanecem exclusivamente no servidor (process.env.BANK_DATA_ENCRYPTION_KEY).
 * Aceita 64 chars hex (32 bytes) ou qualquer passphrase longa (derivada via SHA-256).
 */
function resolveEncryptionKeyBuffer(): Buffer | null {
  const raw = process.env.BANK_DATA_ENCRYPTION_KEY?.trim();
  if (!raw || raw.length < 16) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function isBankEncryptionConfigured(): boolean {
  return resolveEncryptionKeyBuffer() !== null;
}

export interface SensitiveBankPayload {
  iban?: string;
  accountNumber?: string;
  routingNumber?: string;
}

/**
 * Encriptação autenticada AES-256-GCM para IBANs / números de conta / routing numbers.
 * Falha de forma explícita (never plaintext fallback) quando BANK_DATA_ENCRYPTION_KEY não está configurada.
 */
export function encryptSensitiveBankPayload(
  payload: SensitiveBankPayload,
): { ok: true; ciphertext: string } | { ok: false; error: string } {
  const key = resolveEncryptionKeyBuffer();
  if (!key) {
    return {
      ok: false,
      error:
        'BANK_DATA_ENCRYPTION_KEY não configurada no servidor (mín. 16 caracteres). Por segurança, dados bancários sensíveis não são guardados em texto simples.',
    };
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify({
    iban: (payload.iban || '').trim(),
    accountNumber: (payload.accountNumber || '').trim(),
    routingNumber: (payload.routingNumber || '').trim(),
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ok: true,
    ciphertext: `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`,
  };
}

export function decryptSensitiveBankPayload(
  ciphertext: string | null | undefined,
): { ok: true; data: SensitiveBankPayload } | { ok: false; error: string } {
  if (!ciphertext) return { ok: true, data: {} };
  const key = resolveEncryptionKeyBuffer();
  if (!key) {
    return {
      ok: false,
      error: 'BANK_DATA_ENCRYPTION_KEY ausente no servidor para desencriptar dados bancários.',
    };
  }
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    return { ok: false, error: 'Formato encriptado de conta bancária inválido.' };
  }
  try {
    const iv = Buffer.from(parts[1], 'base64');
    const authTag = Buffer.from(parts[2], 'base64');
    const data = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    return { ok: true, data: JSON.parse(decrypted) as SensitiveBankPayload };
  } catch {
    return { ok: false, error: 'Falha ao desencriptar dados bancários (chave divergente ou payload corrompido).' };
  }
}

export function maskAccountIdentifier(raw: string | null | undefined): string {
  const clean = (raw || '').replace(/\s+/g, '').trim();
  if (!clean) return 'Não definido';
  if (clean.length <= 4) return `••••${clean}`;
  const tail = clean.slice(-4);
  const head = clean.length >= 10 ? clean.slice(0, 4) : '';
  return head ? `${head} •••• •••• ${tail}` : `•••• •••• ${tail}`;
}

export function generatePaymentIdempotencyKey(prefix: string, scope: string): string {
  const nonce = crypto.randomBytes(6).toString('hex');
  return `${prefix}:${scope}:${Date.now()}:${nonce}`;
}

export function generateBankTransferReference(currency: string): string {
  const code = crypto.randomBytes(3).toString('hex').toUpperCase();
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `ABZ-${currency.toUpperCase()}-${stamp}-${code}`;
}

/**
 * Avalia os 6 critérios obrigatórios para um método poder aparecer no checkout do cliente.
 */
export function evaluateMethodCheckoutEligibility(params: {
  method: Pick<
    PaymentMethodConfigRecord,
    | 'integrationStatus'
    | 'commercialEligibilityStatus'
    | 'operationalStatus'
    | 'testsPassed'
    | 'superadminAuthorized'
    | 'supportedCountries'
    | 'supportedCurrencies'
  >;
  runtimeConfigured: boolean;
  countryCode?: string;
  currencyCode?: string;
}): boolean {
  const { method, runtimeConfigured, countryCode, currencyCode } = params;
  const criterion1Configured =
    runtimeConfigured &&
    (method.integrationStatus === 'CONFIGURED' ||
      method.integrationStatus === 'ACTIVE' ||
      method.integrationStatus === 'TEST_MODE');
  const criterion2EntityEligible = method.commercialEligibilityStatus === 'ACTIVE';
  const criterion3MarketMatch =
    (!countryCode ||
      method.supportedCountries.length === 0 ||
      method.supportedCountries.includes(countryCode.toUpperCase())) &&
    (!currencyCode ||
      method.supportedCurrencies.includes(currencyCode.toUpperCase() as never));
  const criterion4Operational = method.operationalStatus === 'ACTIVE';
  const criterion5TestsPassed = method.testsPassed === true;
  const criterion6Authorized = method.superadminAuthorized === true;

  return (
    criterion1Configured &&
    criterion2EntityEligible &&
    criterion3MarketMatch &&
    criterion4Operational &&
    criterion5TestsPassed &&
    criterion6Authorized
  );
}

/**
 * Garante que uma conta bancária pessoal (PERSONAL) nunca pode ser usada para liquidação
 * empresarial automática nem exposta no checkout de clientes.
 */
export function canBankAccountBeExposedInCheckout(params: {
  ownershipType: BankAccountOwnershipType;
  allowedUsage: string;
  validationStatus: string;
  operationalStatus: PaymentLifecycleState;
}): boolean {
  if (params.ownershipType !== 'BUSINESS') return false;
  if (params.allowedUsage !== 'checkout_bank_transfer') return false;
  if (params.validationStatus !== 'VERIFIED') return false;
  if (params.operationalStatus !== 'ACTIVE') return false;
  return true;
}

/**
 * Protege o histórico imutável de transações: uma transação PAID não pode mudar livremente
 * para PENDING/FAILED/CANCELLED — apenas transita para REFUNDED ou PARTIALLY_REFUNDED via estorno.
 */
export function isAllowedTransactionTransition(
  current: TransactionLifecycleStatus,
  next: TransactionLifecycleStatus,
  viaRefundFlow = false,
): boolean {
  if (current === next) return true;
  if (current === 'PAID') {
    return viaRefundFlow && (next === 'REFUNDED' || next === 'PARTIALLY_REFUNDED');
  }
  if (current === 'REFUNDED') {
    return false;
  }
  if (current === 'PARTIALLY_REFUNDED') {
    return viaRefundFlow && next === 'REFUNDED';
  }
  return true;
}

/**
 * Remove segredos antes de gravar snapshots em logs de auditoria.
 */
export function sanitizeAuditSnapshot(
  input: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!input) return null;
  const sensitiveKeys = /secret|token|password|api_?key|encrypted|iban|account_?number|routing|cvv|card_?number/i;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (sensitiveKeys.test(k)) {
      out[k] = '[PROTECTED]';
    } else {
      out[k] = v;
    }
  }
  return out;
}
