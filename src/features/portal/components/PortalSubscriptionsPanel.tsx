import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Building2,
  CheckCircle2,
  CreditCard,
  History,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  XCircle,
} from 'lucide-react';
import {
  formatBillingMoney,
  SUPPORTED_BILLING_CURRENCIES,
} from '../../subscriptions/billingCalculator';
import {
  fetchPortalSubscriptions,
  postPortalSubscriptionsAction,
} from '../../subscriptions/subscriptionClient';
import type {
  BankTransferAccount,
  FeatureKey,
  GlobalSubscriptionSettings,
  PlanStatus,
  PortalSubscriptionsOverview,
  SubscriptionPlanConfig,
  SupportedBillingCurrency,
} from '../../../types/subscriptions';

interface PortalSubscriptionsPanelProps {
  organizationId?: string;
  userId: string;
}

type ControlSection =
  | 'kpis'
  | 'plans'
  | 'settings'
  | 'orgs'
  | 'payments'
  | 'audit';

export function PortalSubscriptionsPanel({
  organizationId,
  userId,
}: PortalSubscriptionsPanelProps) {
  const [section, setSection] = useState<ControlSection>('kpis');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusCode, setStatusCode] = useState(200);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [overview, setOverview] = useState<PortalSubscriptionsOverview | null>(null);
  const [planDrafts, setPlanDrafts] = useState<Record<string, SubscriptionPlanConfig>>(
    {},
  );
  const [bankDrafts, setBankDrafts] = useState<Record<string, BankTransferAccount>>({});
  const [settingsDraft, setSettingsDraft] = useState<GlobalSubscriptionSettings | null>(
    null,
  );
  const [reasonByOrg, setReasonByOrg] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchPortalSubscriptions(organizationId, userId);
    setStatusCode(res.status);
    if (res.ok && res.data) {
      setOverview(res.data);
      const pMap: Record<string, SubscriptionPlanConfig> = {};
      for (const p of res.data.plans) pMap[p.code] = { ...p };
      setPlanDrafts(pMap);
      const bMap: Record<string, BankTransferAccount> = {};
      for (const b of res.data.bankAccounts) bMap[b.currencyCode] = { ...b };
      setBankDrafts(bMap);
      setSettingsDraft({ ...res.data.globalSettings });
    } else {
      setError(res.error || 'Acesso restrito ao módulo comercial.');
    }
    setLoading(false);
  }, [organizationId, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSavePlan = async (code: 'PRO' | 'ADVANCED') => {
    const draft = planDrafts[code];
    if (!draft) return;
    setBusyId(`plan-${code}`);
    setNotice(null);
    setError(null);
    const res = await postPortalSubscriptionsAction({
      action: 'update_plan',
      code,
      name: draft.name,
      description: draft.description,
      status: draft.status || 'active',
      isFeatured: Boolean(draft.isFeatured),
      sortOrder: Number(draft.sortOrder ?? (code === 'PRO' ? 1 : 2)),
      currencyCode: draft.currencyCode,
      monthlyPrice: Number(draft.monthlyPrice) || 0,
      annualMonthsMultiplier: Number(draft.annualMonthsMultiplier) || 10,
      annualPriceOverride:
        draft.annualPriceOverride !== undefined && draft.annualPriceOverride !== null
          ? Number(draft.annualPriceOverride)
          : null,
      includedSeats: Number(draft.includedSeats) || (code === 'PRO' ? 5 : 20),
      additionalSeatMonthlyPrice: Number(draft.additionalSeatMonthlyPrice) || 0,
      additionalSeatAnnualPrice: Number(draft.additionalSeatAnnualPrice) || 0,
      maxAdditionalSeats:
        draft.maxAdditionalSeats !== undefined && draft.maxAdditionalSeats !== null
          ? Number(draft.maxAdditionalSeats)
          : null,
      trialDays: Number(draft.trialDays) || 30,
      trialEnabled: draft.trialEnabled !== false,
      requiresPaymentMethodForTrial: Boolean(draft.requiresPaymentMethodForTrial),
      specialConditions: draft.specialConditions || '',
      isPriceConfigured: Number(draft.monthlyPrice) > 0,
      enabledFeatures: draft.enabledFeatures,
    });
    setBusyId(null);
    if (res.ok) {
      setNotice(`Plano ${code} guardado e registado em auditoria.`);
      await load();
    } else {
      setError(res.error || `Erro ao guardar plano ${code}.`);
    }
  };

  const handleSaveGlobalSettings = async () => {
    if (!settingsDraft) return;
    setBusyId('global-settings');
    setNotice(null);
    setError(null);
    const res = await postPortalSubscriptionsAction({
      action: 'update_global_settings',
      newTrialsEnabled: settingsDraft.newTrialsEnabled,
      defaultTrialDays: Number(settingsDraft.defaultTrialDays) || 30,
      trialRequiresPaymentMethod: settingsDraft.trialRequiresPaymentMethod,
      maxTrialExtensions: Number(settingsDraft.maxTrialExtensions) || 0,
      preventRepeatTrials: settingsDraft.preventRepeatTrials,
      gracePeriodDays: Number(settingsDraft.gracePeriodDays) || 0,
      allowPastDueAccess: settingsDraft.allowPastDueAccess,
      allowPendingPaymentAccess: settingsDraft.allowPendingPaymentAccess,
      allowExpiredReadOnly: settingsDraft.allowExpiredReadOnly,
      defaultCurrency: settingsDraft.defaultCurrency,
    });
    setBusyId(null);
    if (res.ok) {
      setNotice('Regras globais de trial e inadimplência guardadas e auditadas.');
      await load();
    } else {
      setError(res.error || 'Erro ao guardar regras globais.');
    }
  };

  const handleSaveBank = async (currency: SupportedBillingCurrency) => {
    const draft = bankDrafts[currency];
    if (!draft) return;
    setBusyId(`bank-${currency}`);
    setNotice(null);
    setError(null);
    const res = await postPortalSubscriptionsAction({
      action: 'update_bank_account',
      currencyCode: currency,
      bankName: draft.bankName,
      accountHolder: draft.accountHolder,
      ibanOrAccount: draft.ibanOrAccount,
      swiftOrBic: draft.swiftOrBic || '',
      pixOrReferenceNote: draft.pixOrReferenceNote || '',
      isActive: draft.isActive,
    });
    setBusyId(null);
    if (res.ok) {
      setNotice(`Conta bancária ${currency} atualizada e auditada.`);
      await load();
    } else {
      setError(res.error || `Erro ao atualizar conta ${currency}.`);
    }
  };

  const handleVerifyTx = async (txId: string, approve: boolean) => {
    setBusyId(`tx-${txId}`);
    setNotice(null);
    setError(null);
    const res = await postPortalSubscriptionsAction({
      action: 'verify_transaction',
      transactionId: txId,
      decision: approve ? 'approve' : 'reject',
    });
    setBusyId(null);
    if (res.ok) {
      setNotice(
        approve
          ? 'Transferência aprovada e subscrição ativada.'
          : 'Transferência rejeitada.',
      );
      await load();
    } else {
      setError(res.error || 'Erro ao processar verificação.');
    }
  };

  const handleManageOrg = async (
    orgId: string,
    operation:
      | 'activate'
      | 'suspend'
      | 'reactivate'
      | 'cancel'
      | 'extend_trial'
      | 'change_plan'
      | 'mark_legacy_transition',
    extra?: { planCode?: 'PRO' | 'ADVANCED'; extendDays?: number },
  ) => {
    const reason = (reasonByOrg[orgId] || '').trim();
    if (reason.length < 3) {
      setError(
        'Indique um motivo (mín. 3 caracteres) antes de executar uma intervenção manual numa organização.',
      );
      return;
    }
    setBusyId(`org-${orgId}-${operation}`);
    setNotice(null);
    setError(null);
    const res = await postPortalSubscriptionsAction({
      action: 'manage_subscription',
      organizationId: orgId,
      operation,
      reason,
      ...extra,
    });
    setBusyId(null);
    if (res.ok) {
      setNotice(`Operação "${operation}" executada e registada em auditoria.`);
      setReasonByOrg((p) => ({ ...p, [orgId]: '' }));
      await load();
    } else {
      setError(res.error || 'Erro ao executar intervenção manual.');
    }
  };

  const toggleFeature = (code: 'PRO' | 'ADVANCED', featureKey: FeatureKey) => {
    setPlanDrafts((prev) => {
      const current = prev[code];
      if (!current) return prev;
      const set = new Set(current.enabledFeatures);
      if (set.has(featureKey)) set.delete(featureKey);
      else set.add(featureKey);
      return {
        ...prev,
        [code]: {
          ...current,
          enabledFeatures: Array.from(set),
        },
      };
    });
  };

  if (statusCode === 403 && !loading) {
    return (
      <div
        role="alert"
        className="flex items-start gap-3 rounded-2xl border border-[#C2410C]/40 bg-[#FDEADF] p-6 text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]"
      >
        <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0" />
        <div>
          <h2 className="font-display text-base font-bold">
            Acesso restrito ao Super Admin (HTTP 403)
          </h2>
          <p className="mt-1 text-xs">{error}</p>
        </div>
      </div>
    );
  }

  const navItems: { id: ControlSection; label: string; icon: typeof BarChart3 }[] = [
    { id: 'kpis', label: 'Relatórios & KPIs', icon: BarChart3 },
    { id: 'plans', label: 'Planos & Funcionalidades', icon: CreditCard },
    { id: 'settings', label: 'Trial & Regras Globais', icon: Sliders },
    { id: 'orgs', label: 'Organizações & Subscrições', icon: Building2 },
    { id: 'payments', label: 'Pagamentos & Gateways', icon: ShieldCheck },
    { id: 'audit', label: 'Auditoria', icon: History },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#6a381f]/25 bg-[#ffffb3] px-4 py-3 dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
        <div>
          <h2 className="font-display text-base font-extrabold tracking-tight">
            ABIZMAR SUBSCRIPTIONS &amp; BILLING CONTROL
          </h2>
          <p className="text-[11px] opacity-80">
            Centro global exclusivo do Super Admin para planos, regras de trial, licenças, inadimplência, gateways, métricas reais e auditoria.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-3 text-xs font-bold hover:bg-[#eae88e] disabled:opacity-50 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar</span>
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-colors ${
                active
                  ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                  : 'border border-[#6a381f]/20 bg-[#ffffb3] text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:text-[#ffffb3]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#C2410C]/40 bg-[#FDEADF] px-4 py-2.5 text-xs font-semibold text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-xl border border-[#15803D]/35 bg-[#E2F4EC] px-4 py-2.5 text-xs font-semibold text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]"
        >
          {notice}
        </div>
      )}

      {overview && !overview.schemaReady && (
        <div className="rounded-xl border border-[#6a381f]/30 bg-[#f4f49e] px-4 py-3 text-xs font-semibold">
          Execute as migrations <code className="font-mono">0014_abizmar_subscriptions.sql</code> e{' '}
          <code className="font-mono">0015_subscriptions_gate_and_billing_control.sql</code> no Supabase para ativar persistência central e auditoria imutável.
        </div>
      )}

      {overview && section === 'kpis' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3.5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="text-[10px] font-bold uppercase opacity-70">MRR</p>
              <p className="mt-1 font-mono-num text-xl font-extrabold">
                {formatBillingMoney(overview.kpis.mrr, overview.kpis.currencyCode, true)}
              </p>
            </div>
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3.5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="text-[10px] font-bold uppercase opacity-70">ARR</p>
              <p className="mt-1 font-mono-num text-xl font-extrabold">
                {formatBillingMoney(overview.kpis.arr, overview.kpis.currencyCode, true)}
              </p>
            </div>
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3.5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="text-[10px] font-bold uppercase opacity-70">Organizações</p>
              <p className="mt-1 font-mono-num text-xl font-extrabold">
                {overview.kpis.totalOrganizations}
              </p>
              <p className="text-[10px] opacity-70">
                {overview.kpis.organizationsWithoutSubscription} sem subscrição
              </p>
            </div>
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3.5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="text-[10px] font-bold uppercase opacity-70">
                Conversão Trial
              </p>
              <p className="mt-1 font-mono-num text-xl font-extrabold">
                {overview.kpis.conversionRatePercent}%
              </p>
              <p className="text-[10px] opacity-70">
                Churn: {overview.kpis.churnRatePercent}%
              </p>
            </div>
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3.5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="text-[10px] font-bold uppercase opacity-70">
                Pagamentos Pendentes
              </p>
              <p className="mt-1 font-mono-num text-xl font-extrabold">
                {overview.kpis.pendingPayments}
              </p>
              <p className="text-[10px] opacity-70">
                {overview.kpis.confirmedPayments} confirm. · {overview.kpis.failedPayments} falh.
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/65 p-3 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
              PRO: <strong>{overview.kpis.proSubscriptions}</strong> · ADVANCED:{' '}
              <strong>{overview.kpis.advancedSubscriptions}</strong>
            </div>
            <div className="rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/65 p-3 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
              Ativas: <strong>{overview.kpis.activeSubscriptions}</strong> · Trial:{' '}
              <strong>{overview.kpis.trialingSubscriptions}</strong>
            </div>
            <div className="rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/65 p-3 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
              Em atraso: <strong>{overview.kpis.pastDueSubscriptions}</strong> · Expiradas:{' '}
              <strong>{overview.kpis.expiredTrials}</strong> · Canceladas:{' '}
              <strong>{overview.kpis.cancelledSubscriptions}</strong>
            </div>
            <div className="rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/65 p-3 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
              Licenças Extras:{' '}
              <strong>
                {formatBillingMoney(
                  overview.kpis.additionalSeatsRevenue,
                  overview.kpis.currencyCode,
                  true,
                )}
              </strong>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="font-display mb-2 text-sm font-bold">Receita Mensal por Plano</p>
              <div className="space-y-1.5">
                <p>
                  PRO:{' '}
                  <strong className="font-mono-num">
                    {formatBillingMoney(
                      overview.kpis.revenueByPlan.PRO,
                      overview.kpis.currencyCode,
                      true,
                    )}
                  </strong>
                </p>
                <p>
                  ADVANCED:{' '}
                  <strong className="font-mono-num">
                    {formatBillingMoney(
                      overview.kpis.revenueByPlan.ADVANCED,
                      overview.kpis.currencyCode,
                      true,
                    )}
                  </strong>
                </p>
              </div>
            </div>
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="font-display mb-2 text-sm font-bold">
                Receita Mensal por Modalidade
              </p>
              <div className="space-y-1.5">
                <p>
                  Mensal ({overview.kpis.monthlySubscriptions}):{' '}
                  <strong className="font-mono-num">
                    {formatBillingMoney(
                      overview.kpis.revenueByCycle.monthly,
                      overview.kpis.currencyCode,
                      true,
                    )}
                  </strong>
                </p>
                <p>
                  Anual ({overview.kpis.annualSubscriptions}):{' '}
                  <strong className="font-mono-num">
                    {formatBillingMoney(
                      overview.kpis.revenueByCycle.annual,
                      overview.kpis.currencyCode,
                      true,
                    )}
                  </strong>
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {overview && section === 'plans' && (
        <div className="grid gap-4 lg:grid-cols-2">
          {(['PRO', 'ADVANCED'] as const).map((code) => {
            const draft = planDrafts[code];
            if (!draft) return null;
            return (
              <section
                key={code}
                className="rounded-xl border border-[#6a381f]/25 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display flex items-center gap-2 text-base font-extrabold">
                    <CreditCard className="h-4 w-4" aria-hidden="true" />
                    <span>Plano {code}</span>
                  </h3>
                  <select
                    value={draft.status || 'active'}
                    onChange={(e) =>
                      setPlanDrafts((p) => ({
                        ...p,
                        [code]: { ...p[code], status: e.target.value as PlanStatus },
                      }))
                    }
                    className="rounded-md border border-[#6a381f]/25 bg-[#f4f49e] px-2 py-1 text-[10px] font-bold uppercase dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                  >
                    <option value="active">Ativo</option>
                    <option value="inactive">Inativo</option>
                    <option value="archived">Arquivado</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <label className="col-span-2 space-y-1">
                    <span className="font-semibold opacity-80">Descrição comercial</span>
                    <input
                      type="text"
                      value={draft.description}
                      onChange={(e) =>
                        setPlanDrafts((p) => ({
                          ...p,
                          [code]: { ...p[code], description: e.target.value },
                        }))
                      }
                      className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-semibold opacity-80">Moeda base</span>
                    <select
                      value={draft.currencyCode}
                      onChange={(e) =>
                        setPlanDrafts((p) => ({
                          ...p,
                          [code]: {
                            ...p[code],
                            currencyCode: e.target.value as SupportedBillingCurrency,
                          },
                        }))
                      }
                      className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    >
                      {SUPPORTED_BILLING_CURRENCIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="font-semibold opacity-80">Preço mensal oficial</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={draft.monthlyPrice}
                      onChange={(e) =>
                        setPlanDrafts((p) => ({
                          ...p,
                          [code]: { ...p[code], monthlyPrice: Number(e.target.value) },
                        }))
                      }
                      className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-semibold opacity-80">
                      Meses cobrados (anual, padrão 10)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={draft.annualMonthsMultiplier}
                      onChange={(e) =>
                        setPlanDrafts((p) => ({
                          ...p,
                          [code]: {
                            ...p[code],
                            annualMonthsMultiplier: Number(e.target.value),
                          },
                        }))
                      }
                      className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-semibold opacity-80">Utilizadores incluídos</span>
                    <input
                      type="number"
                      min={1}
                      value={draft.includedSeats}
                      onChange={(e) =>
                        setPlanDrafts((p) => ({
                          ...p,
                          [code]: { ...p[code], includedSeats: Number(e.target.value) },
                        }))
                      }
                      className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-semibold opacity-80">
                      Licença extra (mensal)
                    </span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={draft.additionalSeatMonthlyPrice}
                      onChange={(e) =>
                        setPlanDrafts((p) => ({
                          ...p,
                          [code]: {
                            ...p[code],
                            additionalSeatMonthlyPrice: Number(e.target.value),
                          },
                        }))
                      }
                      className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-semibold opacity-80">Dias de Trial</span>
                    <input
                      type="number"
                      min={0}
                      value={draft.trialDays}
                      onChange={(e) =>
                        setPlanDrafts((p) => ({
                          ...p,
                          [code]: { ...p[code], trialDays: Number(e.target.value) },
                        }))
                      }
                      className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    />
                  </label>
                </div>

                <div className="mt-3 flex flex-wrap gap-4 text-[11px]">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={draft.trialEnabled !== false}
                      onChange={(e) =>
                        setPlanDrafts((p) => ({
                          ...p,
                          [code]: { ...p[code], trialEnabled: e.target.checked },
                        }))
                      }
                      className="accent-[#6a381f]"
                    />
                    <span>Permitir trial neste plano</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.isFeatured)}
                      onChange={(e) =>
                        setPlanDrafts((p) => ({
                          ...p,
                          [code]: { ...p[code], isFeatured: e.target.checked },
                        }))
                      }
                      className="accent-[#6a381f]"
                    />
                    <span>Destaque comercial</span>
                  </label>
                </div>

                <div className="mt-3 max-h-[180px] space-y-1 overflow-y-auto rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/45 p-2.5 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
                  <p className="mb-1 text-[10px] font-bold uppercase opacity-70">
                    Matriz de funcionalidades (verificada no backend)
                  </p>
                  {overview.featureCatalog.map((feat) => (
                    <label
                      key={feat.featureKey}
                      className="flex cursor-pointer items-center gap-2 text-[11px]"
                    >
                      <input
                        type="checkbox"
                        checked={draft.enabledFeatures.includes(feat.featureKey)}
                        onChange={() => toggleFeature(code, feat.featureKey)}
                        className="accent-[#6a381f]"
                      />
                      <span>{feat.label}</span>
                    </label>
                  ))}
                </div>

                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    disabled={busyId === `plan-${code}`}
                    onClick={() => void handleSavePlan(code)}
                    className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f]"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Guardar Plano {code}</span>
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {overview && section === 'settings' && settingsDraft && (
        <section className="rounded-xl border border-[#6a381f]/25 bg-[#ffffb3] p-5 dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
          <h3 className="font-display mb-3 text-base font-extrabold">
            Regras Globais de Trial, Conversão e Inadimplência
          </h3>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold">Duração padrão do trial (dias)</span>
              <input
                type="number"
                min={0}
                max={365}
                value={settingsDraft.defaultTrialDays}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    defaultTrialDays: Number(e.target.value),
                  })
                }
                className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Máx. extensões de trial</span>
              <input
                type="number"
                min={0}
                max={20}
                value={settingsDraft.maxTrialExtensions}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    maxTrialExtensions: Number(e.target.value),
                  })
                }
                className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Período de tolerância (dias)</span>
              <input
                type="number"
                min={0}
                max={90}
                value={settingsDraft.gracePeriodDays}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    gracePeriodDays: Number(e.target.value),
                  })
                }
                className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">Moeda padrão da plataforma</span>
              <select
                value={settingsDraft.defaultCurrency}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    defaultCurrency: e.target.value as SupportedBillingCurrency,
                  })
                }
                className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
              >
                {SUPPORTED_BILLING_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="mt-4 grid gap-2.5 sm:grid-cols-2 text-xs">
            {[
              ['newTrialsEnabled', 'Ativar novos períodos experimentais'],
              ['preventRepeatTrials', 'Impedir novo trial pela mesma organização'],
              [
                'trialRequiresPaymentMethod',
                'Exigir método de pagamento no registo do trial',
              ],
              ['allowPastDueAccess', 'Permitir acesso durante atraso (past_due)'],
              [
                'allowPendingPaymentAccess',
                'Permitir acesso provisório em pagamento pendente',
              ],
              ['allowExpiredReadOnly', 'Modo leitura após expiração (dados preservados)'],
            ].map(([key, label]) => (
              <label
                key={key}
                className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/45 px-3 py-2 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]"
              >
                <input
                  type="checkbox"
                  checked={Boolean(
                    settingsDraft[key as keyof GlobalSubscriptionSettings],
                  )}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      [key]: e.target.checked,
                    })
                  }
                  className="accent-[#6a381f]"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <div className="mt-4 flex justify-end">
            <button
              type="button"
              disabled={busyId === 'global-settings'}
              onClick={() => void handleSaveGlobalSettings()}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg bg-[#6a381f] px-5 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>Guardar regras globais</span>
            </button>
          </div>
        </section>
      )}

      {overview && section === 'orgs' && (
        <section className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <h3 className="font-display mb-2 text-base font-bold">
            Todas as Organizações &amp; Intervenção Administrativa
          </h3>
          <p className="mb-3 text-[11px] opacity-75">
            Inclui organizações sem subscrição (transição controlada). Qualquer intervenção exige motivo obrigatório e gera registo imutável de auditoria.
          </p>
          <div className="space-y-3">
            {overview.organizations.length === 0 ? (
              <p className="py-6 text-center text-xs opacity-70">
                Nenhuma organização encontrada.
              </p>
            ) : (
              overview.organizations.map((org) => {
                const sub = org.subscription;
                return (
                  <div
                    key={org.organizationId}
                    className="rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/45 p-3.5 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-bold">{org.organizationName}</p>
                        <p className="font-mono-num text-[10px] opacity-70">
                          ID: {org.organizationId} · Utilizadores ativos: {org.usedSeats}
                          {sub
                            ? ` / ${sub.totalSeats} (${sub.includedSeats} incl. + ${sub.additionalSeats} extra)`
                            : ''}
                        </p>
                      </div>
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                          sub?.suspendedAt
                            ? 'bg-[#FDEADF] text-[#9A3412]'
                            : sub?.status === 'active'
                              ? 'bg-[#E2F4EC] text-[#15803D]'
                              : sub?.status === 'trialing'
                                ? 'bg-[#6a381f] text-[#ffffb3]'
                                : 'bg-[#6a381f]/15 text-[#6a381f] dark:bg-[#ffffb3]/15 dark:text-[#ffffb3]'
                        }`}
                      >
                        {sub?.suspendedAt
                          ? 'Suspensa'
                          : sub
                            ? `${sub.planCode} · ${sub.status}`
                            : 'Sem subscrição'}
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={reasonByOrg[org.organizationId] || ''}
                        onChange={(e) =>
                          setReasonByOrg((p) => ({
                            ...p,
                            [org.organizationId]: e.target.value,
                          }))
                        }
                        placeholder="Motivo obrigatório para auditoria..."
                        className="min-h-[32px] min-w-[220px] flex-1 rounded border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 text-[11px] dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
                      />
                      <button
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() =>
                          void handleManageOrg(org.organizationId, 'extend_trial', {
                            extendDays: 14,
                          })
                        }
                        className="min-h-[32px] cursor-pointer rounded border border-[#6a381f]/30 bg-[#ffffb3] px-2.5 text-[10px] font-bold hover:bg-[#eae88e] disabled:opacity-50 dark:border-[#ffffb3]/30 dark:bg-[#24140b]"
                      >
                        +14d Trial
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() =>
                          void handleManageOrg(
                            org.organizationId,
                            'mark_legacy_transition',
                            { extendDays: 30 },
                          )
                        }
                        className="min-h-[32px] cursor-pointer rounded border border-[#6a381f]/30 bg-[#ffffb3] px-2.5 text-[10px] font-bold hover:bg-[#eae88e] disabled:opacity-50 dark:border-[#ffffb3]/30 dark:bg-[#24140b]"
                      >
                        Transição 30d
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() =>
                          void handleManageOrg(org.organizationId, 'activate', {
                            planCode: sub?.planCode || 'PRO',
                          })
                        }
                        className="min-h-[32px] cursor-pointer rounded bg-[#15803D] px-2.5 text-[10px] font-bold text-white hover:bg-[#166534] disabled:opacity-50"
                      >
                        Ativar
                      </button>
                      {sub?.suspendedAt ? (
                        <button
                          type="button"
                          disabled={Boolean(busyId)}
                          onClick={() =>
                            void handleManageOrg(org.organizationId, 'reactivate')
                          }
                          className="min-h-[32px] cursor-pointer rounded bg-[#6a381f] px-2.5 text-[10px] font-bold text-[#ffffb3] disabled:opacity-50"
                        >
                          Reativar
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={Boolean(busyId)}
                          onClick={() =>
                            void handleManageOrg(org.organizationId, 'suspend')
                          }
                          className="min-h-[32px] cursor-pointer rounded border border-[#C2410C]/45 px-2.5 text-[10px] font-bold text-[#9A3412] hover:bg-[#FDEADF] disabled:opacity-50"
                        >
                          Suspender
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      {overview && section === 'payments' && (
        <div className="space-y-4">
          {/* Gateways Status */}
          <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h3 className="font-display mb-3 text-base font-bold">
              Gateways &amp; Métodos de Pagamento (Servidor)
            </h3>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {overview.gateways.map((g) => (
                <div
                  key={g.provider}
                  className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/45 p-3 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">{g.label}</span>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                        g.configured
                          ? 'bg-[#E2F4EC] text-[#15803D]'
                          : 'bg-[#FDEADF] text-[#9A3412]'
                      }`}
                    >
                      {g.configured ? 'Configurado' : 'Pendente'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] opacity-75">{g.note}</p>
                  <p className="mt-1 font-mono text-[10px] opacity-65">{g.envHint}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Pending Bank Transfers */}
          <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h3 className="font-display mb-3 text-base font-bold">
              Transferências Bancárias Pendentes de Verificação
            </h3>
            {overview.pendingTransactions.length === 0 ? (
              <p className="text-xs opacity-70">Sem transferências pendentes.</p>
            ) : (
              <div className="space-y-2">
                {overview.pendingTransactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/50 px-3 py-2.5 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]"
                  >
                    <div>
                      <p className="font-bold">
                        {tx.organizationName} ·{' '}
                        {formatBillingMoney(tx.amount, tx.currencyCode, true)}
                      </p>
                      <p className="text-[11px] opacity-75">
                        Ref: {tx.referenceCode}
                        {tx.proofNote ? ` · ${tx.proofNote}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === `tx-${tx.id}`}
                        onClick={() => void handleVerifyTx(tx.id, true)}
                        className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg bg-[#15803D] px-3 text-[11px] font-bold text-white hover:bg-[#166534] disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Aprovar</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === `tx-${tx.id}`}
                        onClick={() => void handleVerifyTx(tx.id, false)}
                        className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-[#C2410C]/40 px-3 text-[11px] font-bold text-[#9A3412] hover:bg-[#FDEADF] disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Rejeitar</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Bank Accounts per Currency */}
          <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h3 className="font-display mb-3 text-base font-bold">
              Contas Bancárias Multimoeda
            </h3>
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {SUPPORTED_BILLING_CURRENCIES.map((c) => {
                const draft = bankDrafts[c.code];
                if (!draft) return null;
                return (
                  <div
                    key={c.code}
                    className="space-y-2 rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/45 p-3 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]"
                  >
                    <span className="font-extrabold">{c.flagLabel}</span>
                    <input
                      type="text"
                      value={draft.bankName}
                      onChange={(e) =>
                        setBankDrafts((p) => ({
                          ...p,
                          [c.code]: { ...p[c.code], bankName: e.target.value },
                        }))
                      }
                      placeholder="Banco"
                      className="min-h-[34px] w-full rounded border border-[#6a381f]/20 bg-[#ffffb3] px-2.5 text-[11px] dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                    />
                    <input
                      type="text"
                      value={draft.accountHolder}
                      onChange={(e) =>
                        setBankDrafts((p) => ({
                          ...p,
                          [c.code]: { ...p[c.code], accountHolder: e.target.value },
                        }))
                      }
                      placeholder="Titular"
                      className="min-h-[34px] w-full rounded border border-[#6a381f]/20 bg-[#ffffb3] px-2.5 text-[11px] dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                    />
                    <input
                      type="text"
                      value={draft.ibanOrAccount}
                      onChange={(e) =>
                        setBankDrafts((p) => ({
                          ...p,
                          [c.code]: { ...p[c.code], ibanOrAccount: e.target.value },
                        }))
                      }
                      placeholder="IBAN / Conta"
                      className="min-h-[34px] w-full rounded border border-[#6a381f]/20 bg-[#ffffb3] px-2.5 font-mono-num text-[11px] dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                    />
                    <button
                      type="button"
                      disabled={busyId === `bank-${c.code}`}
                      onClick={() => void handleSaveBank(c.code)}
                      className="inline-flex min-h-[32px] w-full cursor-pointer items-center justify-center gap-1 rounded bg-[#6a381f] text-[11px] font-bold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f]"
                    >
                      <Save className="h-3 w-3" />
                      <span>Guardar {c.code}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {/* All Transactions Ledger */}
          <section className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h3 className="font-display mb-3 text-base font-bold">
              Histórico Global de Transações
            </h3>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#6a381f]/20 text-[10px] uppercase dark:border-[#ffffb3]/20">
                <tr>
                  <th className="py-2 pr-4">Organização</th>
                  <th className="py-2 pr-4">Gateway</th>
                  <th className="py-2 pr-4">Referência</th>
                  <th className="py-2 pr-4">Valor</th>
                  <th className="py-2">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
                {overview.allTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-4 text-center opacity-70">
                      Sem transações registadas.
                    </td>
                  </tr>
                ) : (
                  overview.allTransactions.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2 pr-4 font-semibold">{tx.organizationName}</td>
                      <td className="py-2 pr-4 uppercase">{tx.provider}</td>
                      <td className="py-2 pr-4 font-mono-num">{tx.referenceCode}</td>
                      <td className="py-2 pr-4 font-mono-num">
                        {formatBillingMoney(tx.amount, tx.currencyCode, true)}
                      </td>
                      <td className="py-2 uppercase font-bold">{tx.status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {overview && section === 'audit' && (
        <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <h3 className="font-display mb-3 text-base font-bold">
            Registos Imutáveis de Auditoria Administrativa
          </h3>
          {overview.auditLogs.length === 0 ? (
            <p className="text-xs opacity-70">
              Ainda não existem alterações administrativas registadas.
            </p>
          ) : (
            <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1 text-xs">
              {overview.auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/45 px-3 py-2.5 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold uppercase">{log.action}</span>
                    <span className="font-mono-num text-[10px] opacity-70">
                      {new Date(log.createdAt).toLocaleString('pt-PT')}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px]">{log.reason}</p>
                  <p className="mt-0.5 font-mono-num text-[10px] opacity-65">
                    Admin: {log.actorUserId || '—'}
                    {log.organizationName ? ` · Org: ${log.organizationName}` : ''}
                    {` · Origem: ${log.origin}`}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
