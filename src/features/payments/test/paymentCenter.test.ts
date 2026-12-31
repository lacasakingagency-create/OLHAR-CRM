import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  aggregateMetricsByCurrency,
  handleGetPaymentCenterOverview,
  handlePostPaymentCenterAction,
} from '../../../server/payments/paymentCenterRouter.js';
import {
  canBankAccountBeExposedInCheckout,
  decryptSensitiveBankPayload,
  encryptSensitiveBankPayload,
  evaluateMethodCheckoutEligibility,
  isAllowedTransactionTransition,
  maskAccountIdentifier,
  sanitizeAuditSnapshot,
} from '../../../server/payments/securityCrypto.js';

describe('ABIZMAR Payment Center — Security & Integrity', () => {
  it('encrypts sensitive bank payloads with AES-256-GCM and refuses plaintext when key is absent', () => {
    const prevKey = process.env.BANK_DATA_ENCRYPTION_KEY;
    try {
      delete process.env.BANK_DATA_ENCRYPTION_KEY;
      const failEnc = encryptSensitiveBankPayload({ iban: 'AO06004000001234567890123' });
      assert.equal(failEnc.ok, false);

      process.env.BANK_DATA_ENCRYPTION_KEY = 'abizmar-test-bank-encryption-key-2026-secure';
      const enc = encryptSensitiveBankPayload({
        iban: 'AO06004000001234567890123',
        accountNumber: '123456789',
      });
      assert.equal(enc.ok, true);
      if (enc.ok) {
        assert.ok(enc.ciphertext.startsWith('v1:'));
        assert.equal(enc.ciphertext.includes('AO06'), false);
        const dec = decryptSensitiveBankPayload(enc.ciphertext);
        assert.equal(dec.ok, true);
        if (dec.ok) {
          assert.equal(dec.data.iban, 'AO06004000001234567890123');
          assert.equal(dec.data.accountNumber, '123456789');
        }
      }
    } finally {
      if (prevKey === undefined) delete process.env.BANK_DATA_ENCRYPTION_KEY;
      else process.env.BANK_DATA_ENCRYPTION_KEY = prevKey;
    }
  });

  it('masks account identifiers and strips secrets from audit snapshots', () => {
    assert.equal(maskAccountIdentifier('AO06004000001234567890123'), 'AO06 •••• •••• 0123');
    assert.equal(maskAccountIdentifier(''), 'Não definido');

    const sanitized = sanitizeAuditSnapshot({
      accountName: 'Conta AOA',
      iban: 'AO06004000001234567890123',
      apiKey: 'secret_value',
      currencyCode: 'AOA',
    });
    assert.equal(sanitized?.accountName, 'Conta AOA');
    assert.equal(sanitized?.currencyCode, 'AOA');
    assert.equal(sanitized?.iban, '[PROTECTED]');
    assert.equal(sanitized?.apiKey, '[PROTECTED]');
  });

  it('blocks PERSONAL bank accounts from checkout even when verified/active', () => {
    assert.equal(
      canBankAccountBeExposedInCheckout({
        ownershipType: 'PERSONAL',
        allowedUsage: 'checkout_bank_transfer',
        validationStatus: 'VERIFIED',
        operationalStatus: 'ACTIVE',
      }),
      false,
    );
    assert.equal(
      canBankAccountBeExposedInCheckout({
        ownershipType: 'BUSINESS',
        allowedUsage: 'checkout_bank_transfer',
        validationStatus: 'VERIFIED',
        operationalStatus: 'ACTIVE',
      }),
      true,
    );
    assert.equal(
      canBankAccountBeExposedInCheckout({
        ownershipType: 'BUSINESS',
        allowedUsage: 'internal_only',
        validationStatus: 'VERIFIED',
        operationalStatus: 'ACTIVE',
      }),
      false,
    );
  });

  it('requires all 6 mandatory criteria for checkout method eligibility', () => {
    const baseMethod = {
      integrationStatus: 'ACTIVE' as const,
      commercialEligibilityStatus: 'ACTIVE' as const,
      operationalStatus: 'ACTIVE' as const,
      testsPassed: true,
      superadminAuthorized: true,
      supportedCountries: ['AO', 'PT'],
      supportedCurrencies: ['AOA', 'EUR'] as ('AOA' | 'EUR')[],
    };

    assert.equal(
      evaluateMethodCheckoutEligibility({
        method: baseMethod,
        runtimeConfigured: true,
        countryCode: 'AO',
        currencyCode: 'AOA',
      }),
      true,
    );
    assert.equal(
      evaluateMethodCheckoutEligibility({
        method: baseMethod,
        runtimeConfigured: false,
        countryCode: 'AO',
        currencyCode: 'AOA',
      }),
      false,
    );
    assert.equal(
      evaluateMethodCheckoutEligibility({
        method: { ...baseMethod, superadminAuthorized: false },
        runtimeConfigured: true,
        countryCode: 'AO',
        currencyCode: 'AOA',
      }),
      false,
    );
    assert.equal(
      evaluateMethodCheckoutEligibility({
        method: baseMethod,
        runtimeConfigured: true,
        countryCode: 'BR',
        currencyCode: 'BRL',
      }),
      false,
    );
  });

  it('enforces immutable transaction lifecycle transitions', () => {
    assert.equal(isAllowedTransactionTransition('PAID', 'PENDING', false), false);
    assert.equal(isAllowedTransactionTransition('PAID', 'FAILED', false), false);
    assert.equal(isAllowedTransactionTransition('PAID', 'REFUNDED', false), false);
    assert.equal(isAllowedTransactionTransition('PAID', 'REFUNDED', true), true);
    assert.equal(isAllowedTransactionTransition('REFUNDED', 'PAID', true), false);
  });

  it('separates revenue and MRR/ARR strictly by currency without silent cross-currency sums', () => {
    const buckets = aggregateMetricsByCurrency(
      [
        { currencyCode: 'USD', grossAmount: 200, feeAmount: 10, netAmount: 190, lifecycleStatus: 'PAID', status: 'succeeded' },
        { currencyCode: 'AOA', grossAmount: 150000, feeAmount: 0, netAmount: 150000, lifecycleStatus: 'PAID', status: 'succeeded' },
        { currencyCode: 'EUR', grossAmount: 90, feeAmount: 0, netAmount: 90, lifecycleStatus: 'PENDING', status: 'pending' },
      ],
      [
        { currencyCode: 'USD', status: 'active', billingCycle: 'monthly', totalAmount: 100, extraSeatsAmount: 20 },
        { currencyCode: 'AOA', status: 'active', billingCycle: 'annual', totalAmount: 120000, extraSeatsAmount: 0 },
      ],
    );

    const usd = buckets.find((b) => b.currencyCode === 'USD')!;
    const aoa = buckets.find((b) => b.currencyCode === 'AOA')!;
    const eur = buckets.find((b) => b.currencyCode === 'EUR')!;

    assert.equal(usd.grossReceived, 200);
    assert.equal(usd.netReceived, 190);
    assert.equal(usd.mrr, 100);
    assert.equal(usd.arr, 1200);
    assert.equal(aoa.grossReceived, 150000);
    assert.equal(aoa.mrr, 10000);
    assert.equal(eur.pendingCount, 1);
    assert.equal(eur.grossReceived, 0);
  });

  it('fails closed on Payment Center portal endpoints when unauthenticated', async () => {
    const getRes = await handleGetPaymentCenterOverview({}, { headers: {}, overrideAuthMode: 'supabase-auth' });
    assert.ok(getRes.status === 401 || getRes.status === 403);

    const postRes = await handlePostPaymentCenterAction(
      { action: 'test_provider_connectivity', providerCode: 'stripe' },
      { headers: {}, overrideAuthMode: 'supabase-auth' },
    );
    assert.ok(postRes.status === 401 || postRes.status === 403);
  });
});
