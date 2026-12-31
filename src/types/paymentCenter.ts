import type { SupportedBillingCurrency } from './subscriptions';

export type PaymentLifecycleState =
  | 'NOT_CONFIGURED'
  | 'CONFIGURED'
  | 'PENDING_VERIFICATION'
  | 'PENDING_COMMERCIAL_APPROVAL'
  | 'TEST_MODE'
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'ERROR'
  | 'RESTRICTED'
  | 'DISCONNECTED';

export type PaymentMethodCategory =
  | 'GATEWAY'
  | 'WALLET'
  | 'LOCAL_PAYMENT'
  | 'BANK_TRANSFER';

export type PaymentEnvironment = 'TEST' | 'LIVE';

export type TransactionLifecycleStatus =
  | 'CREATED'
  | 'PENDING'
  | 'PROCESSING'
  | 'PAID'
  | 'FAILED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'REFUNDED'
  | 'PARTIALLY_REFUNDED'
  | 'UNDER_REVIEW';

export type BankAccountOwnershipType = 'PERSONAL' | 'BUSINESS';

export type BankAccountAllowedUsage =
  | 'internal_only'
  | 'business_settlement'
  | 'checkout_bank_transfer';

export interface CommercialEntityRecord {
  id: string;
  code: string;
  legalName: string;
  tradeName: string;
  countryCode: string;
  registrationNumber: string;
  taxId: string;
  address: string;
  allowedCurrencies: SupportedBillingCurrency[];
  responsibleName: string;
  isPrimary: boolean;
  verificationStatus: 'PENDING_VERIFICATION' | 'VERIFIED' | 'RESTRICTED' | 'SUSPENDED';
  createdAt?: string;
}

export interface PaymentProviderRecord {
  code: string;
  displayName: string;
  category: PaymentMethodCategory;
  hasBackendAdapter: boolean;
  isAutomatic: boolean;
  supportsOneTime: boolean;
  supportsRecurring: boolean;
  envKeysHint: string;
  documentationNote: string;
  runtimeConfigured: boolean;
  detectedEnvironment: PaymentEnvironment | 'UNSET';
}

export interface PaymentMethodConfigRecord {
  id: string;
  internalKey: string;
  name: string;
  category: PaymentMethodCategory;
  providerCode: string;
  commercialEntityId: string | null;
  commercialEntityName?: string | null;
  supportedCountries: string[];
  supportedCurrencies: SupportedBillingCurrency[];
  isAutomatic: boolean;
  supportsOneTime: boolean;
  supportsRecurring: boolean;
  environment: PaymentEnvironment;
  credentialsRef: string;
  integrationStatus: PaymentLifecycleState;
  commercialEligibilityStatus: PaymentLifecycleState;
  operationalStatus: PaymentLifecycleState;
  testsPassed: boolean;
  superadminAuthorized: boolean;
  feePercent: number;
  feeFixed: number;
  confirmationEta: string;
  instructions: string;
  lastCheckedAt: string | null;
  lastError: string | null;
  /** Calculado no servidor: true apenas quando os 6 critérios obrigatórios estão cumpridos */
  checkoutEligible: boolean;
}

export interface BankAccountRecord {
  id: string;
  providerCode: string;
  accountName: string;
  institutionName: string;
  accountHolder: string;
  ownershipType: BankAccountOwnershipType;
  countryCode: string;
  currencyCode: SupportedBillingCurrency;
  accountType: string;
  maskedIdentifier: string;
  swiftOrBic: string;
  localBankCode: string;
  accountReference: string;
  commercialEntityId: string | null;
  commercialEntityName?: string | null;
  allowedUsage: BankAccountAllowedUsage;
  restrictions: string;
  proofRef: string;
  validationStatus:
    | 'PENDING_VERIFICATION'
    | 'PENDING_COMMERCIAL_APPROVAL'
    | 'VERIFIED'
    | 'RESTRICTED'
    | 'REJECTED';
  operationalStatus: PaymentLifecycleState;
  isCheckoutEligible: boolean;
  hasEncryptedPayload: boolean;
  createdAt?: string;
}

export interface FinancialInstrumentRecord {
  id: string;
  providerCode: string;
  label: string;
  instrumentType: 'virtual_card' | 'physical_card' | 'expense_wallet';
  currencyCode: SupportedBillingCurrency;
  holderName: string;
  last4: string | null;
  commercialEntityId: string | null;
  purposeNote: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'CLOSED';
}

export interface SupportedCurrencyRecord {
  code: SupportedBillingCurrency;
  name: string;
  symbol: string;
  decimalPlaces: number;
  roundingMode: 'half_up' | 'ceil' | 'floor';
  isDefault: boolean;
  isActive: boolean;
  allowedCountries: string[];
  allowedProviders: string[];
}

export interface ExchangeRateRecord {
  id: string;
  baseCurrency: SupportedBillingCurrency;
  quoteCurrency: SupportedBillingCurrency;
  rate: number;
  source: string;
  effectiveAt: string;
}

export interface CurrencyMetricsBucket {
  currencyCode: SupportedBillingCurrency;
  grossReceived: number;
  feesTotal: number;
  netReceived: number;
  refundsTotal: number;
  mrr: number;
  arr: number;
  paidCount: number;
  pendingCount: number;
  failedCount: number;
  refundedCount: number;
  extraSeatsRevenue: number;
}

export interface PaymentCenterTransactionRow {
  id: string;
  organizationId: string;
  organizationName: string;
  subscriptionId: string | null;
  commercialEntityId: string | null;
  commercialEntityName?: string | null;
  provider: string;
  countryCode: string | null;
  currencyCode: SupportedBillingCurrency;
  grossAmount: number;
  feeAmount: number;
  netAmount: number;
  chargedCurrency: string;
  settledCurrency: string | null;
  settlementAmount: number | null;
  exchangeRateUsed: number | null;
  exchangeRateDate: string | null;
  status: string;
  lifecycleStatus: TransactionLifecycleStatus;
  referenceCode: string;
  externalTransactionId: string | null;
  proofNote: string | null;
  proofFileRef: string | null;
  expiresAt: string | null;
  verifiedAt: string | null;
  createdAt: string;
}

export interface PaymentWebhookEventRecord {
  id: string;
  providerCode: string;
  externalEventId: string;
  eventType: string;
  signatureValid: boolean;
  processingStatus: 'RECEIVED' | 'PROCESSED' | 'DUPLICATE' | 'FAILED' | 'IGNORED';
  errorMessage: string | null;
  receivedAt: string;
  processedAt: string | null;
}

export interface PaymentAuditLogRecord {
  id: string;
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  organizationId: string | null;
  commercialEntityId: string | null;
  previousValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  reason: string;
  createdAt: string;
}

export interface PaymentRefundRecord {
  id: string;
  transactionId: string;
  organizationId: string;
  amount: number;
  currencyCode: SupportedBillingCurrency;
  reason: string;
  externalRefundId: string | null;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
  createdAt: string;
}

export interface PaymentCenterOverviewPayload {
  schemaReady: boolean;
  warning?: string;
  encryptionConfigured: boolean;
  filtersApplied: {
    range: string;
    country?: string;
    currency?: string;
    gateway?: string;
    plan?: string;
    organizationId?: string;
    startDate?: string;
    endDate?: string;
  };
  totals: {
    activeSubscriptions: number;
    trialingSubscriptions: number;
    expiredSubscriptions: number;
    cancelledSubscriptions: number;
    pendingPayments: number;
    failedPayments: number;
    refundedPayments: number;
    conversionRatePercent: number;
  };
  /** Métricas rigorosamente separadas por moeda — nunca soma moedas diferentes silenciosamente */
  byCurrency: CurrencyMetricsBucket[];
  byPlan: { planCode: string; currencyCode: SupportedBillingCurrency; amount: number; count: number }[];
  byGateway: { provider: string; currencyCode: SupportedBillingCurrency; amount: number; count: number }[];
  byCountry: { countryCode: string; currencyCode: SupportedBillingCurrency; amount: number; count: number }[];
  entities: CommercialEntityRecord[];
  providers: PaymentProviderRecord[];
  methods: PaymentMethodConfigRecord[];
  bankAccounts: BankAccountRecord[];
  expenseInstruments: FinancialInstrumentRecord[];
  currencies: SupportedCurrencyRecord[];
  exchangeRates: ExchangeRateRecord[];
  transactions: PaymentCenterTransactionRow[];
  refunds: PaymentRefundRecord[];
  webhookEvents: PaymentWebhookEventRecord[];
  auditLogs: PaymentAuditLogRecord[];
}

export interface CheckoutEligibleMethod {
  id: string;
  internalKey: string;
  name: string;
  category: PaymentMethodCategory;
  providerCode: string;
  supportedCurrencies: SupportedBillingCurrency[];
  isAutomatic: boolean;
  supportsOneTime: boolean;
  supportsRecurring: boolean;
  feePercent: number;
  feeFixed: number;
  confirmationEta: string;
  instructions: string;
  environment: PaymentEnvironment;
  /** Apenas contas BUSINESS verificadas e aprovadas — nunca PERSONAL */
  bankAccountSummary?: {
    id: string;
    bankName: string;
    accountHolder: string;
    maskedIdentifier: string;
    swiftOrBic: string;
    currencyCode: SupportedBillingCurrency;
  } | null;
}

export interface CheckoutOptionsPayload {
  schemaReady: boolean;
  countryCode: string;
  commercialEntityName: string | null;
  eligibleCurrencies: SupportedBillingCurrency[];
  eligibleMethods: CheckoutEligibleMethod[];
  /** Métodos catalogados mas ainda não ativos (mostrados apenas como indisponíveis/informativos) */
  pendingMethods: {
    internalKey: string;
    name: string;
    category: PaymentMethodCategory;
    providerCode: string;
    reasonStatus: PaymentLifecycleState;
    supportedCurrencies: SupportedBillingCurrency[];
  }[];
  /** Sempre true quando não há gateway recorrente elegível ou quando o trial é sem cartão */
  trialWithoutCardAvailable: boolean;
}
