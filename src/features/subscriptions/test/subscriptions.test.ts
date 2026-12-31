import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import {
  calculateSubscriptionQuote,
  computeFeatureAccessMap,
  computeTrialStatus,
  DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS,
  DEFAULT_SUBSCRIPTION_PLANS,
  formatBillingMoney,
} from '../billingCalculator.js';
import {
  evaluateSubscriptionAccess,
  enforceWorkspaceSubscriptionGate,
} from '../../../server/subscriptions/accessGate.js';
import { verifyPaymentWebhookSignature } from '../../../server/subscriptions/paymentProviders.js';
import {
  handleGetPortalSubscriptions,
  handlePostPaymentWebhook,
  handlePostPortalSubscriptionsAction,
  handlePostSubscriptionAction,
} from '../../../server/subscriptions/subscriptionsRouter.js';
import type { OrganizationSubscription } from '../../../types/subscriptions.js';
import {
  convertCurrencyValue,
  countryCodeToCurrency,
  currencyIsoToSymbol,
  type ExchangeRatesSnapshot,
} from '../../../utils/currencyConverter.js';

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

    assert.equal(quote.planCyclePrice, 1200);
    assert.equal(quote.annualFullReferencePrice, 1440);
    assert.equal(quote.annualDiscountAmount, 240);
    assert.equal(quote.effectiveDiscountPercent, 16.67);
    assert.equal(quote.additionalSeatUnitPrice, 150);
    assert.equal(quote.additionalSeatsSubtotal, 450);
    assert.equal(quote.totalCycleAmount, 1650);
    assert.equal(quote.totalSeats, 8);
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
    assert.equal(expiredAccess.crm_core, true);
    assert.equal(expiredAccess.brain_multi_agent, false);
  });
});

describe('ABIZMAR Subscriptions Gate — Access Matrix', () => {
  const nowMs = new Date('2026-01-10T00:00:00.000Z').getTime();

  it('directs new org owner/admin without subscription to mandatory onboarding', () => {
    const res = evaluateSubscriptionAccess({
      organizationId: 'org-new',
      isSuperAdmin: false,
      memberRole: 'owner',
      schemaReady: true,
      subscription: null,
      nowMs,
    });
    assert.equal(res.workspaceAllowed, false);
    assert.equal(res.accessDecision, 'onboarding_required');
    assert.equal(res.canManageBilling, true);
  });

  it('blocks collaborator/manager of unsubscribed org without onboarding option', () => {
    const res = evaluateSubscriptionAccess({
      organizationId: 'org-new',
      isSuperAdmin: false,
      memberRole: 'member',
      schemaReady: true,
      subscription: null,
      nowMs,
    });
    assert.equal(res.workspaceAllowed, false);
    assert.equal(res.accessDecision, 'org_blocked_collaborator');
    assert.equal(res.canManageBilling, false);
  });

  it('allows returning org owner/admin and collaborator directly when trial is valid', () => {
    const sub = makeSub({ status: 'trialing' });
    const ownerRes = evaluateSubscriptionAccess({
      organizationId: 'org-test-1',
      isSuperAdmin: false,
      memberRole: 'owner',
      schemaReady: true,
      subscription: sub,
      nowMs,
    });
    assert.equal(ownerRes.workspaceAllowed, true);
    assert.equal(ownerRes.accessDecision, 'trialing');

    const collabRes = evaluateSubscriptionAccess({
      organizationId: 'org-test-1',
      isSuperAdmin: false,
      memberRole: 'seller',
      schemaReady: true,
      subscription: sub,
      nowMs,
    });
    assert.equal(collabRes.workspaceAllowed, true);
    assert.equal(collabRes.accessDecision, 'trialing');
    assert.equal(collabRes.canManageBilling, false);
  });

  it('allows active paid org members directly into workspace', () => {
    const res = evaluateSubscriptionAccess({
      organizationId: 'org-paid',
      isSuperAdmin: false,
      memberRole: 'manager',
      schemaReady: true,
      subscription: makeSub({ status: 'active', planCode: 'ADVANCED' }),
      nowMs,
    });
    assert.equal(res.workspaceAllowed, true);
    assert.equal(res.accessDecision, 'active');
    assert.equal(res.planCode, 'ADVANCED');
  });

  it('blocks expired trial without grace period, allows during explicit grace period', () => {
    const expiredSub = makeSub({
      status: 'trialing',
      trialEndsAt: new Date(nowMs - 86_400_000).toISOString(),
      gracePeriodEndsAt: null,
    });
    const blockedOwner = evaluateSubscriptionAccess({
      organizationId: 'org-exp',
      isSuperAdmin: false,
      memberRole: 'admin',
      schemaReady: true,
      subscription: expiredSub,
      nowMs,
    });
    assert.equal(blockedOwner.workspaceAllowed, false);
    assert.equal(blockedOwner.accessDecision, 'onboarding_required');

    const blockedMember = evaluateSubscriptionAccess({
      organizationId: 'org-exp',
      isSuperAdmin: false,
      memberRole: 'member',
      schemaReady: true,
      subscription: expiredSub,
      nowMs,
    });
    assert.equal(blockedMember.workspaceAllowed, false);
    assert.equal(blockedMember.accessDecision, 'org_blocked_collaborator');

    const graceSub = makeSub({
      status: 'trialing',
      trialEndsAt: new Date(nowMs - 86_400_000).toISOString(),
      gracePeriodEndsAt: new Date(nowMs + 2 * 86_400_000).toISOString(),
    });
    const graceAllowed = evaluateSubscriptionAccess({
      organizationId: 'org-exp',
      isSuperAdmin: false,
      memberRole: 'member',
      schemaReady: true,
      subscription: graceSub,
      nowMs,
    });
    assert.equal(graceAllowed.workspaceAllowed, true);
    assert.equal(graceAllowed.accessDecision, 'grace_period');
  });

  it('blocks pending_payment by default and honors Super Admin global rule override', () => {
    const pendingSub = makeSub({ status: 'pending_payment' });
    const defaultBlocked = evaluateSubscriptionAccess({
      organizationId: 'org-pending',
      isSuperAdmin: false,
      memberRole: 'owner',
      schemaReady: true,
      subscription: pendingSub,
      globalSettings: { ...DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS, allowPendingPaymentAccess: false },
      nowMs,
    });
    assert.equal(defaultBlocked.workspaceAllowed, false);
    assert.equal(defaultBlocked.subscriptionStatus, 'pending_payment');

    const explicitAllowed = evaluateSubscriptionAccess({
      organizationId: 'org-pending',
      isSuperAdmin: false,
      memberRole: 'owner',
      schemaReady: true,
      subscription: pendingSub,
      globalSettings: { ...DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS, allowPendingPaymentAccess: true },
      nowMs,
    });
    assert.equal(explicitAllowed.workspaceAllowed, true);
    assert.equal(explicitAllowed.accessDecision, 'pending_allowed');
  });

  it('blocks suspended, cancelled, and past_due outside tolerance while preserving plan context', () => {
    const suspended = evaluateSubscriptionAccess({
      organizationId: 'org-susp',
      isSuperAdmin: false,
      memberRole: 'owner',
      schemaReady: true,
      subscription: makeSub({
        status: 'active',
        suspendedAt: new Date(nowMs - 1000).toISOString(),
        suspensionReason: 'Revisão administrativa',
      }),
      nowMs,
    });
    assert.equal(suspended.workspaceAllowed, false);
    assert.match(suspended.gateReason, /Revisão administrativa/);

    const cancelled = evaluateSubscriptionAccess({
      organizationId: 'org-canc',
      isSuperAdmin: false,
      memberRole: 'owner',
      schemaReady: true,
      subscription: makeSub({ status: 'cancelled' }),
      nowMs,
    });
    assert.equal(cancelled.workspaceAllowed, false);
    assert.match(cancelled.gateReason, /preservados/i);

    const pastDueBlocked = evaluateSubscriptionAccess({
      organizationId: 'org-pd',
      isSuperAdmin: false,
      memberRole: 'member',
      schemaReady: true,
      subscription: makeSub({ status: 'past_due', gracePeriodEndsAt: null }),
      globalSettings: { ...DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS, allowPastDueAccess: false },
      nowMs,
    });
    assert.equal(pastDueBlocked.workspaceAllowed, false);
  });

  it('always bypasses subscription gate for verified Super Admin (even with null subscription or pending schema)', () => {
    const bypass = evaluateSubscriptionAccess({
      organizationId: 'platform',
      isSuperAdmin: true,
      memberRole: null,
      schemaReady: false,
      subscription: null,
      nowMs,
    });
    assert.equal(bypass.workspaceAllowed, true);
    assert.equal(bypass.accessDecision, 'superadmin_bypass');
    assert.equal(bypass.isSuperAdmin, true);
  });

  it('blocks regular users with schema_pending when database migrations are missing', () => {
    const pending = evaluateSubscriptionAccess({
      organizationId: 'org-1',
      isSuperAdmin: false,
      memberRole: 'owner',
      schemaReady: false,
      subscription: null,
      nowMs,
    });
    assert.equal(pending.workspaceAllowed, false);
    assert.equal(pending.accessDecision, 'schema_pending');
  });
});

describe('ABIZMAR Subscriptions — Webhook, API Gate & Portal Security', () => {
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

  it('blocks unauthenticated/non-superadmin access to portal subscriptions read & write endpoints', async () => {
    const getResp = await handleGetPortalSubscriptions({}, { headers: {}, overrideAuthMode: 'supabase-auth' });
    assert.ok(getResp.status === 401 || getResp.status === 403);

    const postResp = await handlePostPortalSubscriptionsAction(
      { action: 'update_global_settings', newTrialsEnabled: false },
      { headers: {}, overrideAuthMode: 'supabase-auth' },
    );
    assert.ok(postResp.status === 401 || postResp.status === 403);
  });

  it('fails closed on subscription mutation endpoint and API gate when unauthenticated in supabase-auth mode', async () => {
    const actionResp = await handlePostSubscriptionAction(
      { action: 'start_trial', organizationId: 'org-1', planCode: 'PRO', billingCycle: 'monthly', additionalSeats: 0, currencyCode: 'EUR', paymentMethodType: 'none_trial' },
      { headers: {}, overrideAuthMode: 'supabase-auth' },
    );
    assert.ok(actionResp.status === 401 || actionResp.status === 403);

    const gateResp = await enforceWorkspaceSubscriptionGate({
      headers: {},
      requestedOrganizationId: 'org-1',
      overrideAuthMode: 'supabase-auth',
    });
    assert.equal(gateResp.ok, false);
    if (!gateResp.ok) {
      assert.ok(gateResp.response.status === 401 || gateResp.response.status === 403);
    }
  });
});

describe('ABIZMAR Real-time Country & Currency Adaptation', () => {
  const sampleRates: ExchangeRatesSnapshot = {
    base: 'USD',
    rates: {
      USD: 1,
      AOA: 915,
      EUR: 0.92,
      BRL: 5.75,
      GBP: 0.79,
    },
    updatedAt: Date.now(),
    source: 'live',
    providerName: 'Test Snapshot',
  };

  it('maps country codes to expected supported billing currencies and symbols', () => {
    assert.equal(countryCodeToCurrency('AO'), 'AOA');
    assert.equal(currencyIsoToSymbol('AOA'), 'Kz');
    assert.equal(countryCodeToCurrency('PT'), 'EUR');
    assert.equal(currencyIsoToSymbol('EUR'), '€');
    assert.equal(countryCodeToCurrency('BR'), 'BRL');
    assert.equal(currencyIsoToSymbol('BRL'), 'R$');
    assert.equal(countryCodeToCurrency('GB'), 'GBP');
    assert.equal(currencyIsoToSymbol('GBP'), '£');
    assert.equal(countryCodeToCurrency('US'), 'USD');
    assert.equal(currencyIsoToSymbol('USD'), 'USD');
  });

  it('converts 100 USD configured by Super Admin into local currencies accurately', () => {
    assert.equal(convertCurrencyValue(100, 'USD', 'AOA', sampleRates), 91500);
    assert.equal(convertCurrencyValue(100, 'USD', 'EUR', sampleRates), 92);
    assert.equal(convertCurrencyValue(100, 'USD', 'BRL', sampleRates), 575);
    assert.equal(convertCurrencyValue(100, 'USD', 'GBP', sampleRates), 79);
    assert.equal(convertCurrencyValue(100, 'USD', 'USD', sampleRates), 100);
  });
});

