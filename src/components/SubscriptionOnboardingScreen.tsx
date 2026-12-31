import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  CreditCard,
  Lock,
  LogOut,
  Minus,
  Plus,
  QrCode,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
} from 'lucide-react';
import {
  calculateSubscriptionQuote,
  formatBillingMoney,
  PLAN_FEATURE_CATALOG,
  SUPPORTED_BILLING_CURRENCIES,
} from '../features/subscriptions/billingCalculator';
import {
  activateSubscriptionTrial,
  fetchSubscriptionPlans,
} from '../features/subscriptions/subscriptionClient';
import type {
  BankTransferAccount,
  BillingCycle,
  OrganizationSubscription,
  PaymentGatewayStatus,
  PaymentMethodType,
  PlanCode,
  SubscriptionPlanConfig,
  SupportedBillingCurrency,
} from '../types/subscriptions';
import {
  convertCurrencyValue,
  detectCountryAndCurrency,
  detectLocalCurrencySync,
  fetchLiveExchangeRates,
  loadCachedExchangeRates,
  type DetectedLocaleCurrency,
  type ExchangeRatesSnapshot,
} from '../utils/currencyConverter';

interface SubscriptionOnboardingScreenProps {
  organizationId: string;
  userName?: string;
  onComplete: (subscription: OrganizationSubscription) => void;
  onLogout?: () => void;
  exchangeRates?: ExchangeRatesSnapshot;
  detectedLocale?: DetectedLocaleCurrency | null;
}

type CheckoutStep = 'plan' | 'billing' | 'seats' | 'summary' | 'payment';

const PRO_GROUPS = [
  {
    title: 'CRM',
    items: [
      'Dashboard empresarial e funil de vendas',
      'Contactos, clientes, leads e oportunidades',
      'Agenda, tarefas, empresas, filiais e equipas',
      'Metas e relatórios comerciais',
    ],
  },
  {
    title: 'ABIZMAR BRAIN & AGENTES IA',
    items: [
      'Assistente inteligente com dados autorizados do CRM',
      'Acesso aos agentes padrão disponibilizados no PRO',
      'Conversação individual e tarefas compatíveis',
    ],
  },
  {
    title: 'COMUNICAÇÃO, KNOWLEDGE & BOARD',
    items: [
      'Canais, histórico de comunicação e apoio inteligente',
      'Upload e consulta inteligente de documentos',
      'Canvas visual, post-its e mapas mentais',
    ],
  },
  {
    title: 'AUTOMAÇÕES & LICENCIAMENTO',
    items: [
      'Automações básicas e regras comerciais',
      '5 utilizadores incluídos (+ licenças adicionais pagas)',
    ],
  },
];

const ADVANCED_GROUPS = [
  {
    title: 'TUDO DO PLANO PRO, MAIS:',
    items: [
      'ABIZMAR BRAIN Advanced com orquestração multi-agente',
      'Agentes IA personalizados e processos complexos',
      'Comunicação avançada com encaminhamento automático',
      'Knowledge Advanced com pesquisa semântica',
    ],
  },
  {
    title: 'ABIZMAR BOARD COMPLETO',
    items: [
      'Canvas infinito, fluxogramas, diagramas e organogramas',
      'Kanban, tabelas visuais, timelines e colaboração em tempo real',
      'Exportação e conversão em tarefas e projetos do CRM',
    ],
  },
  {
    title: 'AUTOMAÇÕES, RELATÓRIOS & ADMINISTRAÇÃO',
    items: [
      'Workflows condicionais e previsões de vendas com IA',
      'Permissões avançadas, departamentos, auditoria e API',
      '20 utilizadores incluídos (+ licenças adicionais pagas)',
    ],
  },
];

export function SubscriptionOnboardingScreen({
  organizationId,
  userName,
  onComplete,
  onLogout,
  exchangeRates: externalRates,
  detectedLocale: externalLocale,
}: SubscriptionOnboardingScreenProps) {
  const [step, setStep] = useState<CheckoutStep>('plan');
  const [plans, setPlans] = useState<SubscriptionPlanConfig[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankTransferAccount[]>([]);
  const [gateways, setGateways] = useState<PaymentGatewayStatus[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);

  const [internalRates, setInternalRates] = useState<ExchangeRatesSnapshot>(
    () => externalRates || loadCachedExchangeRates(),
  );
  const [internalLocale, setInternalLocale] = useState<DetectedLocaleCurrency>(
    () => externalLocale || detectLocalCurrencySync(),
  );
  const [currencyUserSelected, setCurrencyUserSelected] = useState(false);

  const activeRates = externalRates || internalRates;
  const activeLocale = externalLocale || internalLocale;

  const [selectedPlanCode, setSelectedPlanCode] = useState<PlanCode>('ADVANCED');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('annual');
  const [additionalSeats, setAdditionalSeats] = useState(0);
  const [currencyCode, setCurrencyCode] = useState<SupportedBillingCurrency>(
    () => (externalLocale || detectLocalCurrencySync()).currencyCode,
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>('none_trial');
  const [bankReference, setBankReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void fetchSubscriptionPlans().then((res) => {
      if (!mounted) return;
      setPlans(res.plans);
      setBankAccounts(res.bankAccounts);
      setGateways(res.gateways);
      setLoadingCatalog(false);
    });
    if (!externalRates) {
      void fetchLiveExchangeRates().then((rates) => {
        if (mounted) setInternalRates(rates);
      });
    }
    if (!externalLocale) {
      void detectCountryAndCurrency().then((loc) => {
        if (!mounted) return;
        setInternalLocale(loc);
        setCurrencyCode((prev) => (currencyUserSelected ? prev : loc.currencyCode));
      });
    }
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalRates, externalLocale]);

  useEffect(() => {
    if (externalLocale && !currencyUserSelected) {
      setCurrencyCode(externalLocale.currencyCode);
    }
  }, [externalLocale, currencyUserSelected]);

  const selectedPlan = useMemo(
    () => plans.find((p) => p.code === selectedPlanCode) || plans[0],
    [plans, selectedPlanCode],
  );

  const quote = useMemo(() => {
    if (!selectedPlan) return null;
    return calculateSubscriptionQuote({
      plan: selectedPlan,
      billingCycle,
      additionalSeats,
      currencyOverride: currencyCode,
    });
  }, [selectedPlan, billingCycle, additionalSeats, currencyCode]);

  const convertFromPlan = (
    amount: number,
    planCurrency: SupportedBillingCurrency,
    targetCurrency: SupportedBillingCurrency = currencyCode,
  ): number => {
    if (planCurrency === targetCurrency) return amount;
    return (
      convertCurrencyValue(amount, planCurrency, targetCurrency, activeRates) ??
      amount
    );
  };

  const formatConvertedPlanAmount = (
    amount: number,
    planCurrency: SupportedBillingCurrency,
    configured: boolean,
  ): string => {
    if (!configured) return 'Preço oficial a definir no Portal';
    return formatBillingMoney(convertFromPlan(amount, planCurrency), currencyCode, true);
  };

  const selectedBankAccount = useMemo(
    () => bankAccounts.find((b) => b.currencyCode === currencyCode) || bankAccounts[0],
    [bankAccounts, currencyCode],
  );

  const progressStage =
    step === 'plan' || step === 'billing' || step === 'seats'
      ? 1
      : step === 'summary' || step === 'payment'
        ? 2
        : 3;

  const handleActivateTrial = async () => {
    if (!selectedPlan || submitting) return;
    setError(null);
    if (paymentMethod === 'bank_transfer' && bankReference.trim().length > 0 && bankReference.trim().length < 3) {
      setError('Indique uma referência de transferência válida ou deixe em branco para enviar depois.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await activateSubscriptionTrial({
        organizationId,
        planCode: selectedPlan.code,
        billingCycle,
        additionalSeats,
        currencyCode,
        paymentMethodType: paymentMethod,
        referenceNote: bankReference.trim() || undefined,
        plans,
      });
      if (res.ok && res.subscription) {
        onComplete(res.subscription);
      } else {
        setError(res.error || 'Não foi possível ativar o período experimental.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const firstName = userName?.trim().split(/\s+/)[0] || '';

  return (
    <div className="min-h-dvh bg-[#f4f49e] px-4 py-6 text-[#6a381f] sm:px-6 md:py-10 dark:bg-[#1a0e08] dark:text-[#ffffb3]">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Brand Header */}
        <header className="relative flex flex-col items-center text-center">
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="absolute top-0 right-0 inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#6a381f]/25 bg-[#ffffb3]/90 px-3 text-xs font-bold text-[#6a381f] hover:bg-[#ffffb3] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Terminar sessão</span>
            </button>
          )}
          <div className="mb-4 inline-flex items-center justify-center overflow-hidden rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] px-5 py-3 shadow-sm dark:border-[#ffffb3]/25 dark:bg-[#ffffb3]">
            <span className="block w-[220px] overflow-hidden sm:w-[270px]">
              <img
                src="/assets/aistudio/file_00000000537091f4b91038e1cf6a0226_b385203b.png"
                alt="Abizmar CRM"
                className="-mt-[13.5%] -mb-[16%] block h-auto w-full max-w-none"
              />
            </span>
          </div>

          <h1 className="font-display text-2xl font-extrabold tracking-tight sm:text-4xl">
            {firstName ? `Bem-vindo ao ABIZMAR, ${firstName}` : 'Bem-vindo ao ABIZMAR'}
          </h1>
          <p className="mt-2 max-w-2xl text-sm opacity-80 sm:text-base">
            Escolha a solução ideal para gerir, automatizar e fazer crescer a sua empresa.
          </p>

          {/* 30 Days Free Highlight */}
          <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] px-5 py-2.5 shadow-sm dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
            <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="font-display text-xs font-extrabold tracking-wider uppercase sm:text-sm">
              30 DIAS GRATUITOS
            </span>
            <span className="text-xs opacity-80">
              — Experimente todas as funcionalidades do plano escolhido durante 30 dias, sem cobrança.
            </span>
          </div>

          {/* Progress Indicator */}
          <nav
            aria-label="Progresso da contratação"
            className="mt-6 flex flex-wrap items-center justify-center gap-2 text-xs font-bold"
          >
            {[
              { id: 0, label: 'Conta criada' },
              { id: 1, label: 'Plano' },
              { id: 2, label: 'Pagamento' },
              { id: 3, label: 'Boas-vindas' },
            ].map((item, idx, arr) => {
              const done = idx < progressStage;
              const current = idx === progressStage;
              return (
                <div key={item.label} className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 transition-colors ${
                      done
                        ? 'bg-[#6a381f]/15 text-[#6a381f] dark:bg-[#ffffb3]/20 dark:text-[#ffffb3]'
                        : current
                          ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                          : 'bg-[#6a381f]/8 text-[#6a381f]/55 dark:bg-[#ffffb3]/8 dark:text-[#ffffb3]/50'
                    }`}
                  >
                    {done && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                    <span>{item.label}</span>
                  </span>
                  {idx < arr.length - 1 && (
                    <ArrowRight className="h-3.5 w-3.5 opacity-40" aria-hidden="true" />
                  )}
                </div>
              );
            })}
          </nav>
        </header>

        {loadingCatalog || !selectedPlan || !quote ? (
          <div className="rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] p-10 text-center text-sm font-semibold dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            A carregar planos oficiais ABIZMAR...
          </div>
        ) : (
          <main className="rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] p-5 shadow-md sm:p-7 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            {/* Sub-step bar */}
            <div className="mb-6 flex flex-wrap items-center justify-between gap-2 border-b border-[#6a381f]/15 pb-3 text-[11px] font-bold uppercase tracking-wider opacity-75 dark:border-[#ffffb3]/15">
              <span>
                {step === 'plan'
                  ? 'Passo 1 de 5 — Escolher plano'
                  : step === 'billing'
                    ? 'Passo 2 de 5 — Modalidade de pagamento'
                    : step === 'seats'
                      ? 'Passo 3 de 5 — Configurar utilizadores'
                      : step === 'summary'
                        ? 'Passo 4 de 5 — Resumo da contratação'
                        : 'Passo 5 de 5 — Método de pagamento & 30 dias grátis'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ambiente seguro</span>
              </span>
            </div>

            {/* Real-time Country & Local Currency Selector */}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/45 px-3.5 py-2.5 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
              <div>
                <span className="font-bold">
                  Moeda local ({activeLocale.countryName}):
                </span>{' '}
                <span className="opacity-80">
                  {currencyCode !== selectedPlan.currencyCode
                    ? `Valores convertidos em tempo real de ${selectedPlan.currencyCode} para ${currencyCode}.`
                    : `Exibição na moeda oficial configurada (${selectedPlan.currencyCode}).`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {SUPPORTED_BILLING_CURRENCIES.map((c) => (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => {
                      setCurrencyUserSelected(true);
                      setCurrencyCode(c.code);
                    }}
                    className={`min-h-[30px] cursor-pointer rounded-lg border px-2.5 text-[11px] font-bold transition-colors ${
                      currencyCode === c.code
                        ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                        : 'border-[#6a381f]/20 bg-[#ffffb3] hover:bg-[#eae88e] dark:border-[#ffffb3]/20 dark:bg-[#24140b]'
                    }`}
                  >
                    {c.flagLabel}
                  </button>
                ))}
              </div>
            </div>

            {/* STEP 1: PLAN SELECTION (EXCLUSIVELY PRO & ADVANCED) */}
            {step === 'plan' && (
              <div className="space-y-6">
                <div className="grid gap-5 lg:grid-cols-2">
                  {plans.slice(0, 2).map((plan) => {
                    const isSelected = selectedPlanCode === plan.code;
                    const isAdvanced = plan.code === 'ADVANCED';
                    const groups = isAdvanced ? ADVANCED_GROUPS : PRO_GROUPS;
                    const cycleQuote = calculateSubscriptionQuote({
                      plan,
                      billingCycle,
                      additionalSeats: 0,
                      currencyOverride: currencyCode,
                    });

                    return (
                      <article
                        key={plan.code}
                        className={`flex flex-col justify-between rounded-2xl border-2 p-5 transition-all sm:p-6 ${
                          isSelected
                            ? 'border-[#6a381f] bg-[#f4f49e]/65 shadow-md dark:border-[#ffffb3] dark:bg-[#1a0e08]'
                            : 'border-[#6a381f]/20 bg-[#f4f49e]/25 hover:border-[#6a381f]/45 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]/50'
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <span className="font-display text-2xl font-extrabold">
                                {plan.code}
                              </span>
                              <p className="mt-1 text-xs leading-relaxed opacity-80">
                                {plan.description}
                              </p>
                            </div>
                            {isAdvanced && (
                              <span className="shrink-0 rounded-full bg-[#6a381f] px-3 py-1 text-[10px] font-bold uppercase text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">
                                Escala Total
                              </span>
                            )}
                          </div>

                          <div className="mt-4 border-y border-[#6a381f]/15 py-3 dark:border-[#ffffb3]/15">
                            <p className="font-mono-num text-xl font-extrabold sm:text-2xl">
                              {cycleQuote.isPriceConfigured
                                ? `${formatConvertedPlanAmount(cycleQuote.monthlyReferencePrice, plan.currencyCode, true)} / mês`
                                : 'Preço oficial a definir no Portal'}
                            </p>
                            {cycleQuote.isPriceConfigured && currencyCode !== plan.currencyCode && (
                              <p className="mt-0.5 font-mono-num text-[11px] opacity-70">
                                Ref. oficial: {formatBillingMoney(cycleQuote.monthlyReferencePrice, plan.currencyCode, true)} / mês
                              </p>
                            )}
                            <p className="mt-0.5 text-xs font-semibold opacity-75">
                              {plan.includedSeats} utilizadores incluídos · 30 dias gratuitos
                            </p>
                          </div>

                          <div className="mt-4 space-y-3">
                            {groups.map((grp) => (
                              <div key={grp.title}>
                                <p className="text-[11px] font-extrabold tracking-wide uppercase opacity-75">
                                  {grp.title}
                                </p>
                                <ul className="mt-1.5 space-y-1 text-xs">
                                  {grp.items.map((item) => (
                                    <li key={item} className="flex items-start gap-2">
                                      <CheckCircle2
                                        className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-85"
                                        aria-hidden="true"
                                      />
                                      <span>{item}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ))}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedPlanCode(plan.code)}
                          className={`mt-6 min-h-[44px] w-full cursor-pointer rounded-xl px-4 text-sm font-extrabold transition-colors ${
                            isSelected
                              ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                              : 'border border-[#6a381f]/30 bg-transparent hover:bg-[#6a381f]/10 dark:border-[#ffffb3]/30 dark:hover:bg-[#ffffb3]/10'
                          }`}
                        >
                          {isSelected ? `Plano ${plan.code} selecionado` : `Escolher ${plan.code}`}
                        </button>
                      </article>
                    );
                  })}
                </div>

                <p className="text-[11px] opacity-70">
                  Nota: funcionalidades avançadas respeitam o controlo efetivo de permissões da organização ({PLAN_FEATURE_CATALOG.length} módulos catalogados).
                </p>
              </div>
            )}

            {/* STEP 2: BILLING CYCLE */}
            {step === 'billing' && (
              <div className="space-y-5">
                <div>
                  <h2 className="font-display text-xl font-extrabold">
                    Escolha a modalidade de pagamento — Plano {selectedPlan.code}
                  </h2>
                  <p className="mt-1 text-xs opacity-75">
                    Na modalidade anual paga apenas 10 meses e utiliza durante 12 meses (desconto automático de ~16,67%).
                  </p>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  {/* Monthly */}
                  <button
                    type="button"
                    onClick={() => setBillingCycle('monthly')}
                    className={`flex cursor-pointer flex-col items-start justify-between rounded-2xl border-2 p-5 text-left transition-all ${
                      billingCycle === 'monthly'
                        ? 'border-[#6a381f] bg-[#f4f49e]/70 shadow-sm dark:border-[#ffffb3] dark:bg-[#1a0e08]'
                        : 'border-[#6a381f]/20 bg-[#f4f49e]/25 hover:border-[#6a381f]/40 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]/50'
                    }`}
                  >
                    <div>
                      <span className="font-display text-lg font-extrabold">MENSAL</span>
                      <p className="mt-2 font-mono-num text-xl font-extrabold">
                        {selectedPlan.isPriceConfigured && selectedPlan.monthlyPrice > 0
                          ? `${formatConvertedPlanAmount(selectedPlan.monthlyPrice, selectedPlan.currencyCode, true)} / mês`
                          : 'Valor mensal oficial no Portal'}
                      </p>
                      {selectedPlan.isPriceConfigured && selectedPlan.monthlyPrice > 0 && currencyCode !== selectedPlan.currencyCode && (
                        <p className="font-mono-num text-[11px] opacity-70">
                          Ref. oficial: {formatBillingMoney(selectedPlan.monthlyPrice, selectedPlan.currencyCode, true)} / mês
                        </p>
                      )}
                      <ul className="mt-3 space-y-1.5 text-xs opacity-85">
                        <li className="flex items-center gap-2">
                          <Check className="h-3.5 w-3.5" /> Pagamento mensal após 30 dias gratuitos
                        </li>
                        <li className="flex items-center gap-2">
                          <Check className="h-3.5 w-3.5" /> Renovação automática mediante autorização
                        </li>
                        <li className="flex items-center gap-2">
                          <Check className="h-3.5 w-3.5" /> Possibilidade de cancelar a renovação
                        </li>
                      </ul>
                    </div>
                  </button>

                  {/* Annual */}
                  <button
                    type="button"
                    onClick={() => setBillingCycle('annual')}
                    className={`relative flex cursor-pointer flex-col items-start justify-between rounded-2xl border-2 p-5 text-left transition-all ${
                      billingCycle === 'annual'
                        ? 'border-[#6a381f] bg-[#f4f49e]/70 shadow-sm dark:border-[#ffffb3] dark:bg-[#1a0e08]'
                        : 'border-[#6a381f]/20 bg-[#f4f49e]/25 hover:border-[#6a381f]/40 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]/50'
                    }`}
                  >
                    <span className="rounded-full bg-[#6a381f] px-3 py-1 text-[10px] font-extrabold tracking-wide uppercase text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">
                      PAGUE 10 MESES. UTILIZE 12 MESES.
                    </span>
                    <div className="mt-3">
                      <span className="font-display text-lg font-extrabold">ANUAL</span>
                      <p className="mt-1 font-mono-num text-xl font-extrabold">
                        {selectedPlan.isPriceConfigured && selectedPlan.monthlyPrice > 0
                          ? `${formatConvertedPlanAmount(selectedPlan.monthlyPrice * selectedPlan.annualMonthsMultiplier, selectedPlan.currencyCode, true)} / ano`
                          : '10 × mensalidade oficial (2 meses grátis)'}
                      </p>
                      {selectedPlan.isPriceConfigured && selectedPlan.monthlyPrice > 0 && currencyCode !== selectedPlan.currencyCode && (
                        <p className="font-mono-num text-[11px] opacity-70">
                          Ref. oficial: {formatBillingMoney(selectedPlan.monthlyPrice * selectedPlan.annualMonthsMultiplier, selectedPlan.currencyCode, true)} / ano
                        </p>
                      )}
                      <ul className="mt-3 space-y-1.5 text-xs opacity-85">
                        <li className="flex items-center gap-2">
                          <Check className="h-3.5 w-3.5" /> Dois meses gratuitos incluídos
                        </li>
                        <li className="flex items-center gap-2">
                          <Check className="h-3.5 w-3.5" /> Desconto automático de {selectedPlan.annualDiscountPercent}% (sem acumulação)
                        </li>
                        <li className="flex items-center gap-2">
                          <Check className="h-3.5 w-3.5" /> Acesso garantido durante 12 meses após ativação paga
                        </li>
                      </ul>
                    </div>
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3: SEATS / LICENSES */}
            {step === 'seats' && (
              <div className="space-y-6">
                <div>
                  <h2 className="font-display flex items-center gap-2 text-xl font-extrabold">
                    <Users className="h-5 w-5" aria-hidden="true" />
                    <span>Quantas pessoas vão utilizar o ABIZMAR?</span>
                  </h2>
                  <p className="mt-1 text-xs opacity-75">
                    O plano {selectedPlan.code} inclui {selectedPlan.includedSeats} utilizadores. Adicione licenças adicionais sem precisar mudar de plano.
                  </p>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-3 rounded-2xl border border-[#6a381f]/20 bg-[#f4f49e]/45 p-5 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-semibold">Utilizadores incluídos ({selectedPlan.code})</span>
                      <span className="font-mono-num text-lg font-extrabold">
                        {selectedPlan.includedSeats}
                      </span>
                    </div>

                    <div className="flex items-center justify-between border-y border-[#6a381f]/15 py-4 dark:border-[#ffffb3]/15">
                      <div>
                        <p className="text-sm font-bold">Quantidade adicional</p>
                        <p className="text-[11px] opacity-75">
                          {quote.isPriceConfigured
                            ? `${formatConvertedPlanAmount(quote.additionalSeatUnitPrice, selectedPlan.currencyCode, true)} por licença / ${billingCycle === 'annual' ? 'ano' : 'mês'}`
                            : 'Preço adicional definido no Portal Super Admin'}
                        </p>
                        {quote.isPriceConfigured && currencyCode !== selectedPlan.currencyCode && (
                          <p className="font-mono-num text-[10px] opacity-65">
                            Ref. oficial: {formatBillingMoney(quote.additionalSeatUnitPrice, selectedPlan.currencyCode, true)}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setAdditionalSeats((s) => Math.max(0, s - 1))}
                          aria-label="Diminuir licenças adicionais"
                          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-[#6a381f]/30 bg-[#ffffb3] hover:bg-[#f4f49e] dark:border-[#ffffb3]/30 dark:bg-[#24140b]"
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                        <span className="w-10 text-center font-mono-num text-lg font-extrabold">
                          {additionalSeats}
                        </span>
                        <button
                          type="button"
                          onClick={() => setAdditionalSeats((s) => Math.min(500, s + 1))}
                          aria-label="Aumentar licenças adicionais"
                          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-[#6a381f]/30 bg-[#ffffb3] hover:bg-[#f4f49e] dark:border-[#ffffb3]/30 dark:bg-[#24140b]"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-base font-extrabold">
                      <span>Total de licenças</span>
                      <span className="font-mono-num text-xl">{quote.totalSeats}</span>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-2xl border border-[#6a381f]/15 bg-[#f4f49e]/25 p-5 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]/50">
                    <p className="font-bold uppercase opacity-75">Regras das licenças adicionais</p>
                    <ul className="space-y-1.5 opacity-85">
                      <li>• Cada licença adicional corresponde a uma conta individual.</li>
                      <li>• Cada colaborador terá credenciais próprias na mesma organização.</li>
                      <li>• O administrador pode adicionar e suspender utilizadores a qualquer momento.</li>
                      <li>• Remoções de licenças produzem efeitos na próxima renovação, sem apagar dados históricos.</li>
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {/* STEP 4: SUMMARY */}
            {step === 'summary' && (
              <div className="space-y-5">
                <div>
                  <h2 className="font-display text-xl font-extrabold">Resumo da contratação</h2>
                  <p className="mt-1 text-xs opacity-75">
                    Reveja todos os valores, datas e condições antes de confirmar os seus 30 dias gratuitos.
                  </p>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2.5 rounded-2xl border border-[#6a381f]/20 bg-[#f4f49e]/50 p-5 text-sm dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                    <div className="flex justify-between">
                      <span className="opacity-75">Plano</span>
                      <span className="font-extrabold">{quote.planCode}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="opacity-75">Modalidade</span>
                      <span className="font-bold">
                        {quote.billingCycle === 'annual' ? 'Anual (10 meses / 12)' : 'Mensal'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="opacity-75">Preço mensal de referência</span>
                      <span className="font-mono-num font-semibold">
                        {formatConvertedPlanAmount(quote.monthlyReferencePrice, selectedPlan.currencyCode, quote.isPriceConfigured)}
                      </span>
                    </div>
                    {quote.billingCycle === 'annual' && quote.isPriceConfigured && (
                      <div className="flex justify-between text-[#15803D] dark:text-[#4CC38A]">
                        <span>Desconto anual ({quote.effectiveDiscountPercent}%)</span>
                        <span className="font-mono-num font-bold">
                          -{formatConvertedPlanAmount(quote.annualDiscountAmount, selectedPlan.currencyCode, true)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="opacity-75">Utilizadores incluídos</span>
                      <span className="font-mono-num font-bold">{quote.includedSeats}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="opacity-75">Utilizadores adicionais</span>
                      <span className="font-mono-num font-bold">
                        {quote.additionalSeats}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="opacity-75">Licenças adicionais (subtotal)</span>
                      <span className="font-mono-num font-semibold">
                        {formatConvertedPlanAmount(quote.additionalSeatsSubtotal, selectedPlan.currencyCode, quote.isPriceConfigured)}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-[#6a381f]/20 pt-2.5 text-base font-extrabold dark:border-[#ffffb3]/20">
                      <span>TOTAL {quote.billingCycle === 'annual' ? 'ANUAL' : 'MENSAL'} ({currencyCode})</span>
                      <span className="font-mono-num">
                        {formatConvertedPlanAmount(quote.totalCycleAmount, selectedPlan.currencyCode, quote.isPriceConfigured)}
                      </span>
                    </div>
                    {quote.isPriceConfigured && currencyCode !== selectedPlan.currencyCode && (
                      <div className="flex justify-between text-[11px] opacity-75">
                        <span>Referência oficial configurada ({selectedPlan.currencyCode})</span>
                        <span className="font-mono-num font-semibold">
                          {formatBillingMoney(quote.totalCycleAmount, selectedPlan.currencyCode, true)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between rounded-xl bg-[#E2F4EC] px-3 py-2 text-xs font-extrabold text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]">
                      <span>VALOR COBRADO DURANTE O TESTE (30 DIAS)</span>
                      <span className="font-mono-num">0 {currencyCode}</span>
                    </div>
                  </div>

                  <div className="space-y-2.5 rounded-2xl border border-[#6a381f]/20 bg-[#f4f49e]/30 p-5 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]/70">
                    <p className="font-bold uppercase opacity-75">Datas previstas</p>
                    <div className="flex justify-between">
                      <span className="opacity-75">Início do período experimental</span>
                      <span className="font-mono-num font-bold">
                        {new Date(quote.trialStartDate).toLocaleDateString('pt-PT')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="opacity-75">Término do período experimental</span>
                      <span className="font-mono-num font-bold">
                        {new Date(quote.trialEndDate).toLocaleDateString('pt-PT')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="opacity-75">Primeira cobrança prevista</span>
                      <span className="font-mono-num font-bold">
                        {new Date(quote.firstChargeDate).toLocaleDateString('pt-PT')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="opacity-75">Próxima renovação</span>
                      <span className="font-mono-num font-bold">
                        {new Date(quote.nextRenewalDate).toLocaleDateString('pt-PT')}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-[#6a381f]/15 pt-2.5 dark:border-[#ffffb3]/15">
                      <span className="opacity-75">Total de licenças contratadas</span>
                      <span className="font-mono-num font-bold">{quote.totalSeats}</span>
                    </div>
                    {!quote.isPriceConfigured && (
                      <p className="rounded-lg bg-[#FEF3C7] px-3 py-2 text-[11px] font-semibold text-[#78350F]">
                        Os preços oficiais ainda podem ser ajustados pelo Super Admin no Portal antes da primeira cobrança.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* STEP 5: PAYMENT METHOD */}
            {step === 'payment' && (
              <div className="space-y-5">
                <div>
                  <h2 className="font-display text-xl font-extrabold">Adicionar método de pagamento</h2>
                  <p className="mt-1 text-xs opacity-75">
                    Não haverá qualquer cobrança nos primeiros 30 dias gratuitos. Nunca armazenamos dados completos de cartão nem CVV.
                  </p>
                </div>

                {/* Total due after trial in local currency */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#6a381f]/20 bg-[#f4f49e]/60 px-4 py-3 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                  <div>
                    <p className="font-bold">
                      Após 30 dias gratuitos — Plano {quote.planCode} ({quote.billingCycle === 'annual' ? 'Anual' : 'Mensal'})
                    </p>
                    {quote.isPriceConfigured && currencyCode !== selectedPlan.currencyCode && (
                      <p className="opacity-75">
                        Valor oficial configurado: {formatBillingMoney(quote.totalCycleAmount, selectedPlan.currencyCode, true)}
                      </p>
                    )}
                  </div>
                  <p className="font-mono-num text-base font-extrabold">
                    {formatConvertedPlanAmount(quote.totalCycleAmount, selectedPlan.currencyCode, quote.isPriceConfigured)}
                  </p>
                </div>

                {/* Currency Selector */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold opacity-75">Moeda:</span>
                  {SUPPORTED_BILLING_CURRENCIES.map((c) => (
                    <button
                      key={c.code}
                      type="button"
                      onClick={() => {
                        setCurrencyUserSelected(true);
                        setCurrencyCode(c.code);
                      }}
                      className={`min-h-[34px] cursor-pointer rounded-lg border px-3 text-xs font-bold transition-colors ${
                        currencyCode === c.code
                          ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                          : 'border-[#6a381f]/20 bg-[#f4f49e]/45 hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]'
                      }`}
                    >
                      {c.flagLabel}
                    </button>
                  ))}
                </div>

                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {[
                    {
                      id: 'none_trial' as PaymentMethodType,
                      title: 'Iniciar teste sem cartão',
                      desc: 'Comece os 30 dias gratuitos agora e adicione o método depois.',
                      icon: Sparkles,
                      badge: 'Recomendado',
                    },
                    {
                      id: 'stripe' as PaymentMethodType,
                      title: 'Stripe',
                      desc: 'Cartão de débito ou crédito com tokenização segura.',
                      icon: CreditCard,
                      badge: gateways.find((g) => g.provider === 'stripe')?.configured
                        ? 'Ativo'
                        : 'Servidor pendente',
                    },
                    {
                      id: 'emis_mcx' as PaymentMethodType,
                      title: 'EMIS MCX',
                      desc: 'Multicaixa Express (Angola — AOA / Kz).',
                      icon: Smartphone,
                      badge: gateways.find((g) => g.provider === 'emis_mcx')?.configured
                        ? 'Ativo'
                        : 'Servidor pendente',
                    },
                    {
                      id: 'pix' as PaymentMethodType,
                      title: 'Pix',
                      desc: 'Pagamento instantâneo (Brasil — BRL).',
                      icon: QrCode,
                      badge: gateways.find((g) => g.provider === 'pix')?.configured
                        ? 'Ativo'
                        : 'Servidor pendente',
                    },
                    {
                      id: 'bank_transfer' as PaymentMethodType,
                      title: 'Transferência Bancária',
                      desc: `EUR, USD, GBP, Kz e BRL (selecionada: ${currencyCode}).`,
                      icon: Building2,
                      badge: 'Disponível',
                    },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const active = paymentMethod === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPaymentMethod(opt.id)}
                        className={`flex cursor-pointer flex-col items-start justify-between gap-2 rounded-xl border-2 p-4 text-left transition-all ${
                          active
                            ? 'border-[#6a381f] bg-[#f4f49e]/75 shadow-sm dark:border-[#ffffb3] dark:bg-[#1a0e08]'
                            : 'border-[#6a381f]/20 bg-[#f4f49e]/25 hover:border-[#6a381f]/40 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]/45'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                          <span className="text-[10px] font-bold uppercase opacity-75">
                            {opt.badge}
                          </span>
                        </div>
                        <div>
                          <p className="font-display text-sm font-extrabold">{opt.title}</p>
                          <p className="mt-0.5 text-[11px] opacity-75">{opt.desc}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {paymentMethod === 'bank_transfer' && selectedBankAccount && (
                  <div className="space-y-3 rounded-xl border border-[#6a381f]/20 bg-[#f4f49e]/50 p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                    <p className="font-extrabold uppercase">
                      Dados para Transferência Bancária ({selectedBankAccount.currencyCode})
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <p><strong>Banco:</strong> {selectedBankAccount.bankName || 'A definir no Portal'}</p>
                      <p><strong>Titular:</strong> {selectedBankAccount.accountHolder}</p>
                      <p><strong>IBAN / Conta:</strong> {selectedBankAccount.ibanOrAccount || 'A definir pelo Super Admin'}</p>
                      {selectedBankAccount.swiftOrBic && (
                        <p><strong>SWIFT / BIC:</strong> {selectedBankAccount.swiftOrBic}</p>
                      )}
                    </div>
                    <label className="block space-y-1">
                      <span className="font-bold">Referência do comprovativo (opcional durante o teste)</span>
                      <input
                        type="text"
                        value={bankReference}
                        onChange={(e) => setBankReference(e.target.value)}
                        placeholder="Ex.: TRF-ABIZMAR-2026-001"
                        className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-white px-3 text-xs text-[#2D1A0E] outline-none dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
                      />
                    </label>
                    <p className="text-[11px] opacity-75">
                      O pagamento fica como <strong>pendente de verificação</strong> até confirmação segura no Portal Super Admin.
                    </p>
                  </div>
                )}

                {(paymentMethod === 'stripe' || paymentMethod === 'emis_mcx' || paymentMethod === 'pix') && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-[#6a381f]/20 bg-[#f4f49e]/55 p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                    <div>
                      <p className="font-bold">
                        Segurança garantida por tokenização e webhooks assinados
                      </p>
                      <p className="mt-0.5 opacity-80">
                        {gateways.find((g) => g.provider === paymentMethod)?.note} Pode ativar imediatamente os seus 30 dias gratuitos sem cobrança.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="mt-4 rounded-xl bg-[#FDEADF] px-4 py-2.5 text-xs font-bold text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]"
              >
                {error}
              </p>
            )}

            {/* Footer Navigation */}
            <footer className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#6a381f]/15 pt-4 dark:border-[#ffffb3]/15">
              <button
                type="button"
                disabled={step === 'plan' || submitting}
                onClick={() => {
                  const order: CheckoutStep[] = ['plan', 'billing', 'seats', 'summary', 'payment'];
                  const idx = order.indexOf(step);
                  if (idx > 0) setStep(order[idx - 1]);
                }}
                className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-[#6a381f]/25 px-4 text-xs font-bold hover:bg-[#f4f49e] disabled:opacity-40 dark:border-[#ffffb3]/25 dark:hover:bg-[#1a0e08]"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Voltar</span>
              </button>

              {step !== 'payment' ? (
                <button
                  type="button"
                  onClick={() => {
                    const order: CheckoutStep[] = ['plan', 'billing', 'seats', 'summary', 'payment'];
                    const idx = order.indexOf(step);
                    if (idx < order.length - 1) setStep(order[idx + 1]);
                  }}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-[#6a381f] px-6 text-sm font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
                >
                  <span>Continuar</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    void handleActivateTrial();
                  }}
                  className="inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl bg-[#6a381f] px-6 text-sm font-extrabold text-[#ffffb3] shadow-sm hover:bg-[#532a16] disabled:opacity-60 dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {submitting
                      ? 'A ativar período experimental...'
                      : 'Confirmar 30 dias gratuitos e entrar'}
                  </span>
                </button>
              )}
            </footer>
          </main>
        )}
      </div>
    </div>
  );
}
