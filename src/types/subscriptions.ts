export type PlanCode = 'PRO' | 'ADVANCED';
export type BillingCycle = 'monthly' | 'annual';
export type SubscriptionStatus =
  | 'trialing'
  | 'active'
  | 'pending_payment'
  | 'past_due'
  | 'expired'
  | 'cancelled';

export type SupportedBillingCurrency = 'EUR' | 'USD' | 'GBP' | 'AOA' | 'BRL';

export type PaymentMethodType =
  | 'none_trial'
  | 'stripe'
  | 'emis_mcx'
  | 'pix'
  | 'bank_transfer';

export type PaymentTransactionStatus =
  | 'pending'
  | 'pending_verification'
  | 'succeeded'
  | 'failed'
  | 'refunded'
  | 'cancelled';

export type FeatureKey =
  | 'crm_core'
  | 'crm_branches_teams'
  | 'crm_goals_reports'
  | 'brain_basic'
  | 'brain_multi_agent'
  | 'agents_standard'
  | 'agents_custom_advanced'
  | 'comm_standard'
  | 'comm_auto_routing'
  | 'knowledge_docs'
  | 'knowledge_semantic'
  | 'board_basic'
  | 'board_full_export'
  | 'automations_basic'
  | 'automations_conditional'
  | 'reports_ai_forecast'
  | 'admin_advanced_audit_api';

export interface PlanFeatureItem {
  featureKey: FeatureKey;
  category: string;
  label: string;
  description: string;
  enabledInPro: boolean;
  enabledInAdvanced: boolean;
}

export interface SubscriptionPlanConfig {
  code: PlanCode;
  name: string;
  description: string;
  isPriceConfigured: boolean;
  currencyCode: SupportedBillingCurrency;
  monthlyPrice: number;
  annualMonthsMultiplier: number; // default 10 (pague 10 meses, utilize 12)
  annualDiscountPercent: number; // ~16.67%
  includedSeats: number; // PRO: 5, ADVANCED: 20
  additionalSeatMonthlyPrice: number;
  additionalSeatAnnualPrice: number;
  trialDays: number; // default 30
  enabledFeatures: FeatureKey[];
  updatedAt?: string;
}

export interface BankTransferAccount {
  id: string;
  currencyCode: SupportedBillingCurrency;
  bankName: string;
  accountHolder: string;
  ibanOrAccount: string;
  swiftOrBic?: string;
  pixOrReferenceNote?: string;
  isActive: boolean;
}

export interface PaymentGatewayStatus {
  provider: PaymentMethodType;
  label: string;
  configured: boolean;
  requiresExternalSetup: boolean;
  supportedCurrencies: SupportedBillingCurrency[];
  envHint: string;
  note: string;
}

export interface SubscriptionQuote {
  planCode: PlanCode;
  billingCycle: BillingCycle;
  currencyCode: SupportedBillingCurrency;
  isPriceConfigured: boolean;
  monthlyReferencePrice: number;
  planCyclePrice: number;
  annualFullReferencePrice: number;
  annualDiscountAmount: number;
  effectiveDiscountPercent: number;
  includedSeats: number;
  additionalSeats: number;
  totalSeats: number;
  additionalSeatUnitPrice: number;
  additionalSeatsSubtotal: number;
  totalCycleAmount: number;
  trialDays: number;
  dueDuringTrial: number;
  trialStartDate: string;
  trialEndDate: string;
  firstChargeDate: string;
  nextRenewalDate: string;
}

export interface OrganizationSubscription {
  id: string;
  organizationId: string;
  planCode: PlanCode;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  currencyCode: SupportedBillingCurrency;
  includedSeats: number;
  additionalSeats: number;
  pendingRemovalSeats: number;
  totalSeats: number;
  paymentMethodType: PaymentMethodType;
  trialStartsAt: string | null;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  baseAmount: number;
  extraSeatsAmount: number;
  totalAmount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentMethodSummary {
  id: string;
  organizationId: string;
  provider: PaymentMethodType;
  methodType: string;
  brand?: string;
  last4?: string;
  expMonth?: number;
  expYear?: number;
  currencyCode: SupportedBillingCurrency;
  isDefault: boolean;
  createdAt: string;
}

export interface PaymentTransactionRecord {
  id: string;
  organizationId: string;
  subscriptionId: string | null;
  provider: PaymentMethodType;
  currencyCode: SupportedBillingCurrency;
  amount: number;
  status: PaymentTransactionStatus;
  referenceCode: string;
  proofNote?: string | null;
  verifiedAt?: string | null;
  createdAt: string;
}

export interface SubscriptionInvoiceRecord {
  id: string;
  organizationId: string;
  invoiceNumber: string;
  planCode: PlanCode;
  billingCycle: BillingCycle;
  currencyCode: SupportedBillingCurrency;
  subtotalAmount: number;
  extraSeatsAmount: number;
  totalAmount: number;
  status: 'draft' | 'open' | 'paid' | 'void' | 'uncollectible';
  dueDate: string;
  paidAt?: string | null;
  createdAt: string;
}

export interface SubscriptionEventRecord {
  id: string;
  organizationId: string;
  eventType: string;
  summary: string;
  createdAt: string;
}

export interface LicenseSummary {
  includedSeats: number;
  additionalSeats: number;
  pendingRemovalSeats: number;
  totalSeats: number;
  usedSeats: number;
  pendingInvites: number;
  availableSeats: number;
}

export interface TrialStatusSummary {
  isTrialing: boolean;
  isExpired: boolean;
  daysRemaining: number;
  totalTrialDays: number;
  trialEndsAt: string | null;
  reminderStage: '7d' | '3d' | '1d' | '0d' | null;
  message: string;
}

export interface SubscriptionStatePayload {
  schemaReady: boolean;
  persistenceMode: 'supabase' | 'local';
  warning?: string;
  organizationId: string;
  plans: SubscriptionPlanConfig[];
  featureCatalog: PlanFeatureItem[];
  bankAccounts: BankTransferAccount[];
  gateways: PaymentGatewayStatus[];
  subscription: OrganizationSubscription | null;
  licenses: LicenseSummary;
  trialStatus: TrialStatusSummary;
  paymentMethods: PaymentMethodSummary[];
  transactions: PaymentTransactionRecord[];
  invoices: SubscriptionInvoiceRecord[];
  events: SubscriptionEventRecord[];
  featureAccess: Record<FeatureKey, boolean>;
}

export interface PortalSubscriptionsOverview {
  schemaReady: boolean;
  plans: SubscriptionPlanConfig[];
  featureCatalog: PlanFeatureItem[];
  bankAccounts: BankTransferAccount[];
  gateways: PaymentGatewayStatus[];
  kpis: {
    mrr: number;
    arr: number;
    activeSubscriptions: number;
    trialingSubscriptions: number;
    expiredTrials: number;
    convertedFromTrial: number;
    conversionRatePercent: number;
    cancelledSubscriptions: number;
    pendingPayments: number;
    additionalSeatsRevenue: number;
    currencyCode: SupportedBillingCurrency;
  };
  subscriptions: (OrganizationSubscription & {
    organizationName: string;
    usedSeats: number;
  })[];
  pendingTransactions: (PaymentTransactionRecord & {
    organizationName: string;
  })[];
}
