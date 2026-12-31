import type {
  BankTransferAccount,
  BillingCycle,
  FeatureKey,
  GlobalSubscriptionSettings,
  OrganizationSubscription,
  PlanCode,
  PlanFeatureItem,
  SubscriptionPlanConfig,
  SubscriptionQuote,
  SupportedBillingCurrency,
  TrialStatusSummary,
} from '../../types/subscriptions';

export const DEFAULT_GLOBAL_SUBSCRIPTION_SETTINGS: GlobalSubscriptionSettings = {
  newTrialsEnabled: true,
  defaultTrialDays: 30,
  trialRequiresPaymentMethod: false,
  maxTrialExtensions: 2,
  preventRepeatTrials: true,
  gracePeriodDays: 7,
  allowPastDueAccess: true,
  allowPendingPaymentAccess: false,
  allowExpiredReadOnly: false,
  defaultCurrency: 'USD',
  reminderDays: [7, 3, 1, 0],
};

export const SUPPORTED_BILLING_CURRENCIES: {
  code: SupportedBillingCurrency;
  label: string;
  symbol: string;
  flagLabel: string;
}[] = [
  { code: 'EUR', label: 'Euro (EUR)', symbol: '€', flagLabel: 'EUR' },
  { code: 'USD', label: 'Dólar (USD)', symbol: '$', flagLabel: 'USD' },
  { code: 'GBP', label: 'Libra (GBP)', symbol: '£', flagLabel: 'GBP' },
  { code: 'AOA', label: 'Kwanza (Kz)', symbol: 'Kz', flagLabel: 'AOA / Kz' },
  { code: 'BRL', label: 'Real Brasil (BRL)', symbol: 'R$', flagLabel: 'BRL' },
];

export const PLAN_FEATURE_CATALOG: PlanFeatureItem[] = [
  {
    featureKey: 'crm_core',
    category: 'CRM',
    label: 'Dashboard, Contactos, Clientes, Leads, Funil e Agenda',
    description: 'Gestão comercial completa, oportunidades, tarefas e histórico.',
    enabledInPro: true,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'crm_branches_teams',
    category: 'CRM',
    label: 'Empresas, Filiais e Gestão de Equipas',
    description: 'Estrutura multiorganizacional e atribuição de equipas.',
    enabledInPro: true,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'crm_goals_reports',
    category: 'CRM',
    label: 'Metas e Relatórios Comerciais',
    description: 'Acompanhamento de objetivos e faturamento em tempo real.',
    enabledInPro: true,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'brain_basic',
    category: 'ABIZMAR BRAIN',
    label: 'Assistente inteligente e apoio à gestão',
    description: 'Consultas autorizadas do CRM e recomendações comerciais.',
    enabledInPro: true,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'brain_multi_agent',
    category: 'ABIZMAR BRAIN ADVANCED',
    label: 'Orquestração multi-agente e análises estratégicas',
    description: 'Coordenação entre agentes e diagnósticos contextualizados.',
    enabledInPro: false,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'agents_standard',
    category: 'AGENTES IA',
    label: 'Agentes padrão do ABIZMAR',
    description: 'Conversação individual e tarefas compatíveis com o plano.',
    enabledInPro: true,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'agents_custom_advanced',
    category: 'AGENTES IA AVANÇADOS',
    label: 'Agentes personalizados e processos complexos',
    description: 'Coordenação avançada, configurações e permissões dedicadas.',
    enabledInPro: false,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'comm_standard',
    category: 'COMUNICAÇÃO',
    label: 'Canais, histórico e apoio inteligente ao atendimento',
    description: 'Gestão de conversas nos canais disponíveis no plano.',
    enabledInPro: true,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'comm_auto_routing',
    category: 'COMUNICAÇÃO AVANÇADA',
    label: 'Encaminhamento automático e fluxos multicanal',
    description: 'Distribuição inteligente e integração avançada com IA.',
    enabledInPro: false,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'knowledge_docs',
    category: 'ABIZMAR KNOWLEDGE',
    label: 'Upload de documentos e consulta inteligente',
    description: 'Organização do conhecimento fundamentada nas fontes disponíveis.',
    enabledInPro: true,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'knowledge_semantic',
    category: 'ABIZMAR KNOWLEDGE ADVANCED',
    label: 'Pesquisa semântica e recuperação contextual',
    description: 'Integração avançada com múltiplos agentes e fontes autorizadas.',
    enabledInPro: false,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'board_basic',
    category: 'ABIZMAR BOARD',
    label: 'Canvas visual, post-its e mapas mentais',
    description: 'Organização visual de ideias e planeamento básico.',
    enabledInPro: true,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'board_full_export',
    category: 'ABIZMAR BOARD COMPLETO',
    label: 'Fluxogramas, Kanban, Timelines, Exportação e CRM',
    description: 'Colaboração em tempo real, partilha e conversão em tarefas CRM.',
    enabledInPro: false,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'automations_basic',
    category: 'AUTOMAÇÕES',
    label: 'Automações básicas e regras comerciais',
    description: 'Tarefas automatizadas compatíveis com o plano.',
    enabledInPro: true,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'automations_conditional',
    category: 'AUTOMAÇÕES AVANÇADAS',
    label: 'Workflows condicionais e coordenação entre módulos',
    description: 'Processos empresariais executados com agentes IA.',
    enabledInPro: false,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'reports_ai_forecast',
    category: 'RELATÓRIOS AVANÇADOS',
    label: 'Previsões de vendas com IA e performance avançada',
    description: 'Indicadores empresariais e previsões baseadas em evidência.',
    enabledInPro: false,
    enabledInAdvanced: true,
  },
  {
    featureKey: 'admin_advanced_audit_api',
    category: 'ADMINISTRAÇÃO',
    label: 'Permissões avançadas, auditoria e API',
    description: 'Controlo granular de departamentos, filiais e integrações.',
    enabledInPro: false,
    enabledInAdvanced: true,
  },
];

/**
 * Planos oficiais iniciais.
 * IMPORTANTE: isPriceConfigured inicia como false até o Super Admin definir
 * os preços oficiais no Portal Super Admin — nunca apresentamos preços fictícios
 * como se fossem oficiais.
 */
export const DEFAULT_SUBSCRIPTION_PLANS: SubscriptionPlanConfig[] = [
  {
    code: 'PRO',
    name: 'PRO',
    description:
      'Todas as ferramentas essenciais para gerir clientes, vendas, equipas e fazer crescer o seu negócio.',
    isPriceConfigured: false,
    currencyCode: 'USD',
    monthlyPrice: 0,
    annualMonthsMultiplier: 10,
    annualDiscountPercent: Number((((12 - 10) / 12) * 100).toFixed(2)),
    includedSeats: 5,
    additionalSeatMonthlyPrice: 0,
    additionalSeatAnnualPrice: 0,
    trialDays: 30,
    enabledFeatures: PLAN_FEATURE_CATALOG.filter((f) => f.enabledInPro).map(
      (f) => f.featureKey,
    ),
  },
  {
    code: 'ADVANCED',
    name: 'ADVANCED',
    description:
      'Inteligência artificial, automação e controlo empresarial avançado para organizações que querem operar em maior escala.',
    isPriceConfigured: false,
    currencyCode: 'USD',
    monthlyPrice: 0,
    annualMonthsMultiplier: 10,
    annualDiscountPercent: Number((((12 - 10) / 12) * 100).toFixed(2)),
    includedSeats: 20,
    additionalSeatMonthlyPrice: 0,
    additionalSeatAnnualPrice: 0,
    trialDays: 30,
    enabledFeatures: PLAN_FEATURE_CATALOG.filter((f) => f.enabledInAdvanced).map(
      (f) => f.featureKey,
    ),
  },
];

export const DEFAULT_BANK_ACCOUNTS: BankTransferAccount[] = [
  {
    id: 'bank-eur',
    currencyCode: 'EUR',
    bankName: 'A definir pelo Super Admin',
    accountHolder: 'ABIZMAR',
    ibanOrAccount: '',
    swiftOrBic: '',
    isActive: true,
  },
  {
    id: 'bank-usd',
    currencyCode: 'USD',
    bankName: 'A definir pelo Super Admin',
    accountHolder: 'ABIZMAR',
    ibanOrAccount: '',
    swiftOrBic: '',
    isActive: true,
  },
  {
    id: 'bank-gbp',
    currencyCode: 'GBP',
    bankName: 'A definir pelo Super Admin',
    accountHolder: 'ABIZMAR',
    ibanOrAccount: '',
    swiftOrBic: '',
    isActive: true,
  },
  {
    id: 'bank-aoa',
    currencyCode: 'AOA',
    bankName: 'A definir pelo Super Admin',
    accountHolder: 'ABIZMAR',
    ibanOrAccount: '',
    swiftOrBic: '',
    isActive: true,
  },
  {
    id: 'bank-brl',
    currencyCode: 'BRL',
    bankName: 'A definir pelo Super Admin',
    accountHolder: 'ABIZMAR',
    ibanOrAccount: '',
    pixOrReferenceNote: '',
    isActive: true,
  },
];

function roundMoney(v: number): number {
  return Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;
}

export function formatBillingMoney(
  amount: number,
  currencyCode: SupportedBillingCurrency,
  isPriceConfigured = true,
): string {
  if (!isPriceConfigured) {
    return 'A definir pelo Super Admin';
  }
  const meta = SUPPORTED_BILLING_CURRENCIES.find((c) => c.code === currencyCode);
  const symbol = meta?.symbol || currencyCode;
  const formatted = new Intl.NumberFormat('pt-PT', {
    minimumFractionDigits: amount % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(roundMoney(amount));
  if (currencyCode === 'AOA') return `${formatted} Kz`;
  return `${formatted} ${symbol}`;
}

/**
 * Calcula cotação transparente de subscrição.
 * Regra anual: Pague 10 meses, utilize 12 meses (≈16,67% desconto).
 * Não acumula descontos adicionais indevidos.
 */
export function calculateSubscriptionQuote(params: {
  plan: SubscriptionPlanConfig;
  billingCycle: BillingCycle;
  additionalSeats: number;
  now?: Date;
  currencyOverride?: SupportedBillingCurrency;
}): SubscriptionQuote {
  const { plan, billingCycle, currencyOverride } = params;
  const additionalSeats = Math.max(0, Math.floor(params.additionalSeats || 0));
  const now = params.now || new Date();
  const trialDays = Math.max(1, Math.floor(plan.trialDays || 30));
  const multiplier = Math.min(12, Math.max(1, Number(plan.annualMonthsMultiplier) || 10));

  const monthlyRef = roundMoney(Math.max(0, plan.monthlyPrice));
  const annualFullRef = roundMoney(monthlyRef * 12);
  const annualPrice = roundMoney(monthlyRef * multiplier);
  const annualDiscountAmount =
    billingCycle === 'annual' ? roundMoney(Math.max(0, annualFullRef - annualPrice)) : 0;
  const effectiveDiscountPercent =
    billingCycle === 'annual' && annualFullRef > 0
      ? roundMoney((annualDiscountAmount / annualFullRef) * 100)
      : 0;

  const planCyclePrice = billingCycle === 'annual' ? annualPrice : monthlyRef;
  const extraMonthly = roundMoney(Math.max(0, plan.additionalSeatMonthlyPrice));
  const extraAnnual =
    plan.additionalSeatAnnualPrice > 0
      ? roundMoney(plan.additionalSeatAnnualPrice)
      : roundMoney(extraMonthly * multiplier);

  const additionalSeatUnitPrice =
    billingCycle === 'annual' ? extraAnnual : extraMonthly;
  const additionalSeatsSubtotal = roundMoney(additionalSeatUnitPrice * additionalSeats);
  const totalCycleAmount = roundMoney(planCyclePrice + additionalSeatsSubtotal);

  const trialEnd = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000);
  const nextRenewal = new Date(trialEnd.getTime());
  if (billingCycle === 'annual') {
    nextRenewal.setFullYear(nextRenewal.getFullYear() + 1);
  } else {
    nextRenewal.setMonth(nextRenewal.getMonth() + 1);
  }

  return {
    planCode: plan.code,
    billingCycle,
    currencyCode: currencyOverride || plan.currencyCode,
    isPriceConfigured: Boolean(plan.isPriceConfigured && monthlyRef > 0),
    monthlyReferencePrice: monthlyRef,
    planCyclePrice,
    annualFullReferencePrice: annualFullRef,
    annualDiscountAmount,
    effectiveDiscountPercent,
    includedSeats: plan.includedSeats,
    additionalSeats,
    totalSeats: plan.includedSeats + additionalSeats,
    additionalSeatUnitPrice,
    additionalSeatsSubtotal,
    totalCycleAmount,
    trialDays,
    dueDuringTrial: 0,
    trialStartDate: now.toISOString(),
    trialEndDate: trialEnd.toISOString(),
    firstChargeDate: trialEnd.toISOString(),
    nextRenewalDate: nextRenewal.toISOString(),
  };
}

export function computeTrialStatus(
  sub: OrganizationSubscription | null,
  nowMs: number = Date.now(),
): TrialStatusSummary {
  if (!sub || !sub.trialEndsAt) {
    return {
      isTrialing: false,
      isExpired: false,
      daysRemaining: 0,
      totalTrialDays: 30,
      trialEndsAt: null,
      reminderStage: null,
      message: '',
    };
  }

  const endMs = new Date(sub.trialEndsAt).getTime();
  const startMs = sub.trialStartsAt
    ? new Date(sub.trialStartsAt).getTime()
    : endMs - 30 * 24 * 60 * 60 * 1000;
  const totalTrialDays = Math.max(
    1,
    Math.round((endMs - startMs) / (24 * 60 * 60 * 1000)),
  );
  const diffMs = endMs - nowMs;
  const daysRemaining = Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));

  if (sub.status === 'expired' || (sub.status === 'trialing' && diffMs <= 0)) {
    return {
      isTrialing: false,
      isExpired: true,
      daysRemaining: 0,
      totalTrialDays,
      trialEndsAt: sub.trialEndsAt,
      reminderStage: '0d',
      message:
        'O seu período experimental terminou. Os seus dados estão preservados — regularize a subscrição para reativar todos os recursos.',
    };
  }

  if (sub.status !== 'trialing') {
    return {
      isTrialing: false,
      isExpired: false,
      daysRemaining: 0,
      totalTrialDays,
      trialEndsAt: sub.trialEndsAt,
      reminderStage: null,
      message: '',
    };
  }

  let reminderStage: TrialStatusSummary['reminderStage'] = null;
  if (daysRemaining <= 0) reminderStage = '0d';
  else if (daysRemaining === 1) reminderStage = '1d';
  else if (daysRemaining <= 3) reminderStage = '3d';
  else if (daysRemaining <= 7) reminderStage = '7d';

  return {
    isTrialing: true,
    isExpired: false,
    daysRemaining,
    totalTrialDays,
    trialEndsAt: sub.trialEndsAt,
    reminderStage,
    message:
      daysRemaining === 1
        ? 'Falta 1 dia para terminar o seu período experimental.'
        : `Faltam ${daysRemaining} dias para terminar o seu período experimental.`,
  };
}

export function computeFeatureAccessMap(
  plan: SubscriptionPlanConfig | undefined,
  sub: OrganizationSubscription | null,
): Record<FeatureKey, boolean> {
  const isAccessible =
    sub === null ||
    sub.status === 'trialing' ||
    sub.status === 'active' ||
    sub.status === 'pending_payment';
  const enabledSet = new Set<FeatureKey>(plan?.enabledFeatures || []);
  const out = {} as Record<FeatureKey, boolean>;
  for (const feat of PLAN_FEATURE_CATALOG) {
    // CRM core stays accessible even on expired so historical data is never lost
    if (feat.featureKey === 'crm_core') {
      out[feat.featureKey] = true;
    } else {
      out[feat.featureKey] = isAccessible && enabledSet.has(feat.featureKey);
    }
  }
  return out;
}

export function isPlanUpgrade(from: PlanCode, to: PlanCode): boolean {
  return from === 'PRO' && to === 'ADVANCED';
}
