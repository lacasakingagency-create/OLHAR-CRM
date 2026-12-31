import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import {
  calculateSubscriptionQuote,
  computeFeatureAccessMap,
  computeTrialStatus,
  DEFAULT_SUBSCRIPTION_PLANS,
  formatBillingMoney,
} from '../billingCalculator.js';
import { verifyPaymentWebhookSignature } from '../../../server/subscriptions/paymentProviders.js';
import {
  handleGetPortalSubscriptions,
  handlePostPaymentWebhook,
} from '../../../server/subscriptions/subscriptionsRouter.js';
import type { OrganizationSubscription } from '../../../types/subscriptions.js';

function makeSub(overrides: Partial<OrganizationSubscription> = {}): OrganizationSubscription {
  const now = new Date('2026-01-01T00:00:00.000Z');
  const end = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  return {
    id: 'sub-test-1',
    organizationId: 'org-test-1',
    planCode: 'PRO',
    status: 'trialing',
    billingCycle: 'monthly',
    currencyCode: 'EUR',
    includedSeats: 5,
    additionalSeats: 0,
    pendingRemovalSeats: 0,
    totalSeats: 5,
    paymentMethodType: 'none_trial',
    trialStartsAt: now.toISOString(),
    trialEndsAt: end.toISOString(),
    currentPeriodStart: now.toISOString(),
    currentPeriodEnd: end.toISOString(),
    cancelAtPeriodEnd: false,
    baseAmount: 100,
    extraSeatsAmount: 0,
    totalAmount: 100,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    ...overrides,
  };
}

describe('ABIZMAR Subscriptions — Pricing & Rules', () => {
  it('defaults to exclusively two plans (PRO=5 seats, ADVANCED=20 seats) with honest unconfigured prices', () => {
    assert.equal(DEFAULT_SUBSCRIPTION_PLANS.length, 2);
    const pro = DEFAULT_SUBSCRIPTION_PLANS.find((p) => p.code === 'PRO')!;
    const adv = DEFAULT_SUBSCRIPTION_PLANS.find((p) => p.code === 'ADVANCED')!;
    assert.equal(pro.includedSeats, 5);
    assert.equal(adv.includedSeats, 20);
    assert.equal(pro.isPriceConfigured, false);
    assert.equal(adv.isPriceConfigured, false);
    assert.equal(formatBillingMoney(0, 'EUR', false), 'A definir pelo Super Admin');
  });

  it('calculates annual 10/12 rule (~16.67% discount) with zero stacked discounts and extra seats', () => {
    const proConfigured = {
      ...DEFAULT_SUBSCRIPTION_PLANS[0],
      isPriceConfigured: true,
      currencyCode: 'EUR' as const,
      monthlyPrice: 120,
      annualMonthsMultiplier: 10,
      additionalSeatMonthlyPrice: 15,
      additionalSeatAnnualPrice: 0,
    };
    const quote = calculateSubscriptionQuote({
      plan: proConfigured,
      billingCycle: 'annual',
      additionalSeats: 3,
      now: new Date('2026-01-01T00:00:00.000Z'),
    });

    assert.equal(quote.planCyclePrice, 1200); // 120 * 10
    assert.equal(quote.annualFullReferencePrice, 1440); // 120 * 12
    assert.equal(quote.annualDiscountAmount, 240);
    assert.equal(quote.effectiveDiscountPercent, 16.67);
    assert.equal(quote.additionalSeatUnitPrice, 150); // 15 * 10
    assert.equal(quote.additionalSeatsSubtotal, 450); // 150 * 3
    assert.equal(quote.totalCycleAmount, 1650);
    assert.equal(quote.totalSeats, 8); // 5 included + 3 extra
    assert.equal(quote.dueDuringTrial, 0);
  });

  it('handles 30-day free trial reminder stages (7d, 3d, 1d, 0d expired) accurately', () => {
    const start = new Date('2026-01-01T00:00:00.000Z').getTime();
    const sub = makeSub();

    const day10 = computeTrialStatus(sub, start + 10 * 86_400_000);
    assert.equal(day10.isTrialing, true);
    assert.equal(day10.daysRemaining, 20);
    assert.equal(day10.reminderStage, null);

    const day23 = computeTrialStatus(sub, start + 23 * 86_400_000);
    assert.equal(day23.reminderStage, '7d');

    const day27 = computeTrialStatus(sub, start + 27 * 86_400_000);
    assert.equal(day27.reminderStage, '3d');

    const day29 = computeTrialStatus(sub, start + 29 * 86_400_000);
    assert.equal(day29.reminderStage, '1d');

    const day31 = computeTrialStatus(sub, start + 31 * 86_400_000);
    assert.equal(day31.isExpired, true);
    assert.equal(day31.isTrialing, false);
    assert.equal(day31.reminderStage, '0d');
  });

  it('separates PRO vs ADVANCED features and keeps crm_core accessible on expiry', () => {
    const pro = DEFAULT_SUBSCRIPTION_PLANS.find((p) => p.code === 'PRO')!;
    const adv = DEFAULT_SUBSCRIPTION_PLANS.find((p) => p.code === 'ADVANCED')!;

    const proAccess = computeFeatureAccessMap(pro, makeSub({ planCode: 'PRO', status: 'active' }));
    assert.equal(proAccess.crm_core, true);
    assert.equal(proAccess.brain_multi_agent, false);

    const advAccess = computeFeatureAccessMap(adv, makeSub({ planCode: 'ADVANCED', status: 'active' }));
    assert.equal(advAccess.brain_multi_agent, true);
    assert.equal(advAccess.admin_advanced_audit_api, true);

    const expiredAccess = computeFeatureAccessMap(adv, makeSub({ planCode: 'ADVANCED', status: 'expired' }));
    assert.equal(expiredAccess.crm_core, true); // Historical CRM data remains protected
    assert.equal(expiredAccess.brain_multi_agent, false);
  });
});

describe('ABIZMAR Subscriptions — Webhook & Portal Security', () => {
  it('rejects unsigned or invalid webhook signatures and accepts valid HMAC-SHA256', async () => {
    const prevSecret = process.env.STRIPE_WEBHOOK_SECRET;
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_abizmar_123';
    try {
      const rawBody = JSON.stringify({ id: 'evt_1', type: 'invoice.paid' });

      const missing = verifyPaymentWebhookSignature({
        provider: 'stripe',
        rawBody,
      });
      assert.equal(missing.ok, false);

      const bad = verifyPaymentWebhookSignature({
        provider: 'stripe',
        rawBody,
        signatureHeader: 't=1700000000,v1=deadbeef',
      });
      assert.equal(bad.ok, false);

      const ts = '1700000000';
      const sig = crypto
        .createHmac('sha256', 'whsec_test_abizmar_123')
        .update(`${ts}.${rawBody}`, 'utf8')
        .digest('hex');

      const good = verifyPaymentWebhookSignature({
        provider: 'stripe',
        rawBody,
        signatureHeader: `t=${ts},v1=${sig}`,
      });
      assert.equal(good.ok, true);

      // Router returns HTTP 401 on invalid webhook signature
      const resp = await handlePostPaymentWebhook({
        provider: 'stripe',
        rawBody,
        signatureHeader: 't=1700000000,v1=0000',
        body: JSON.parse(rawBody),
      });
      assert.equal(resp.status, 401);
    } finally {
      if (prevSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
      else process.env.STRIPE_WEBHOOK_SECRET = prevSecret;
    }
  });

  it('blocks unauthenticated/non-superadmin access to portal subscriptions endpoint', async () => {
    const resp = await handleGetPortalSubscriptions({}, { headers: {} });
    assert.ok(resp.status === 401 || resp.status === 403);
  });
});
