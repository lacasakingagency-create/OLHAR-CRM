import { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  CreditCard,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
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
  PortalSubscriptionsOverview,
  SubscriptionPlanConfig,
  SupportedBillingCurrency,
} from '../../../types/subscriptions';

interface PortalSubscriptionsPanelProps {
  organizationId?: string;
  userId: string;
}

export function PortalSubscriptionsPanel({
  organizationId,
  userId,
}: PortalSubscriptionsPanelProps) {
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
      planCode: code,
      currencyCode: draft.currencyCode,
      monthlyPrice: Number(draft.monthlyPrice) || 0,
      annualMonthsMultiplier: Number(draft.annualMonthsMultiplier) || 10,
      includedSeats: Number(draft.includedSeats) || (code === 'PRO' ? 5 : 20),
      additionalSeatMonthlyPrice: Number(draft.additionalSeatMonthlyPrice) || 0,
      additionalSeatAnnualPrice: Number(draft.additionalSeatAnnualPrice) || 0,
      trialDays: Number(draft.trialDays) || 30,
      isPriceConfigured: Number(draft.monthlyPrice) > 0,
      enabledFeatures: draft.enabledFeatures,
    });
    setBusyId(null);
    if (res.ok) {
      setNotice(`Plano ${code} guardado com sucesso.`);
      await load();
    } else {
      setError(res.error || `Erro ao guardar plano ${code}.`);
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
      setNotice(`Conta bancária ${currency} atualizada.`);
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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs opacity-80">
          Gestão oficial de preços, funcionalidades, contas bancárias multimoeda (EUR, USD, GBP, AOA/Kz, BRL) e verificação manual de transferências.
        </p>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-bold hover:bg-[#f4f49e] disabled:opacity-50 dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar painel</span>
        </button>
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

      {overview && (
        <>
          {!overview.schemaReady && (
            <div className="rounded-xl border border-[#6a381f]/30 bg-[#f4f49e] px-4 py-3 text-xs font-semibold">
              Execute a migration <code className="font-mono">0014_abizmar_subscriptions.sql</code> no Supabase para ativar persistência central de planos, faturas e transferências.
            </div>
          )}

          {/* Commercial KPIs */}
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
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
              <p className="text-[10px] font-bold uppercase opacity-70">
                Ativas / Trial
              </p>
              <p className="mt-1 font-mono-num text-xl font-extrabold">
                {overview.kpis.activeSubscriptions} /{' '}
                {overview.kpis.trialingSubscriptions}
              </p>
            </div>
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3.5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="text-[10px] font-bold uppercase opacity-70">
                Conversão Trial
              </p>
              <p className="mt-1 font-mono-num text-xl font-extrabold">
                {overview.kpis.conversionRatePercent}%
              </p>
            </div>
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3.5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="text-[10px] font-bold uppercase opacity-70">
                Pagamentos Pendentes
              </p>
              <p className="mt-1 font-mono-num text-xl font-extrabold">
                {overview.kpis.pendingPayments}
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/65 px-3.5 py-2.5 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
              Expiradas: <strong>{overview.kpis.expiredTrials}</strong>
            </div>
            <div className="rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/65 px-3.5 py-2.5 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
              Canceladas: <strong>{overview.kpis.cancelledSubscriptions}</strong>
            </div>
            <div className="rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/65 px-3.5 py-2.5 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
              Receita Licenças Extras:{' '}
              <strong>
                {formatBillingMoney(
                  overview.kpis.additionalSeatsRevenue,
                  overview.kpis.currencyCode,
                  true,
                )}
              </strong>
            </div>
            <div className="rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/65 px-3.5 py-2.5 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
              Convertidas de Trial:{' '}
              <strong>{overview.kpis.convertedFromTrial}</strong>
            </div>
          </div>

          {/* Pending Bank Transfers Verification */}
          <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h3 className="font-display mb-3 flex items-center gap-2 text-base font-bold">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Transferências Bancárias Pendentes de Verificação</span>
            </h3>
            {overview.pendingTransactions.length === 0 ? (
              <p className="text-xs opacity-70">
                Nenhuma transferência pendente neste momento.
              </p>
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

          {/* Plans Official Pricing Editor (exclusively PRO and ADVANCED) */}
          <div className="grid gap-4 lg:grid-cols-2">
            {(['PRO', 'ADVANCED'] as const).map((code) => {
              const draft = planDrafts[code];
              if (!draft) return null;
              return (
                <section
                  key={code}
                  className="rounded-xl border border-[#6a381f]/25 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
                >
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="font-display flex items-center gap-2 text-base font-extrabold">
                      <CreditCard className="h-4 w-4" aria-hidden="true" />
                      <span>Plano {code}</span>
                    </h3>
                    <span className="rounded bg-[#6a381f]/12 px-2 py-0.5 text-[10px] font-bold uppercase dark:bg-[#ffffb3]/15">
                      {draft.isPriceConfigured ? 'Preço oficial ativo' : 'Por configurar'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs">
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
                      <span className="font-semibold opacity-80">
                        Preço mensal oficial
                      </span>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={draft.monthlyPrice}
                        onChange={(e) =>
                          setPlanDrafts((p) => ({
                            ...p,
                            [code]: {
                              ...p[code],
                              monthlyPrice: Number(e.target.value),
                            },
                          }))
                        }
                        className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="font-semibold opacity-80">
                        Multiplicador anual (padrão 10)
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
                      <span className="font-semibold opacity-80">
                        Utilizadores incluídos
                      </span>
                      <input
                        type="number"
                        min={1}
                        value={draft.includedSeats}
                        onChange={(e) =>
                          setPlanDrafts((p) => ({
                            ...p,
                            [code]: {
                              ...p[code],
                              includedSeats: Number(e.target.value),
                            },
                          }))
                        }
                        className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="font-semibold opacity-80">
                        Utilizador extra (mensal)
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
                        min={1}
                        value={draft.trialDays}
                        onChange={(e) =>
                          setPlanDrafts((p) => ({
                            ...p,
                            [code]: {
                              ...p[code],
                              trialDays: Number(e.target.value),
                            },
                          }))
                        }
                        className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                      />
                    </label>
                  </div>

                  <div className="mt-3 max-h-[160px] space-y-1 overflow-y-auto rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/45 p-2.5 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
                    <p className="mb-1 text-[10px] font-bold uppercase opacity-70">
                      Funcionalidades habilitadas
                    </p>
                    {overview.featureCatalog.map((feat) => {
                      const checked = draft.enabledFeatures.includes(feat.featureKey);
                      return (
                        <label
                          key={feat.featureKey}
                          className="flex cursor-pointer items-center gap-2 text-[11px]"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleFeature(code, feat.featureKey)}
                            className="accent-[#6a381f]"
                          />
                          <span>{feat.label}</span>
                        </label>
                      );
                    })}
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

          {/* Bank Accounts per Currency */}
          <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h3 className="font-display mb-3 flex items-center gap-2 text-base font-bold">
              <Building2 className="h-4 w-4" aria-hidden="true" />
              <span>Contas Bancárias para Transferência (Multimoeda)</span>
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
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold">{c.flagLabel}</span>
                      <span className="text-[10px] opacity-70">{c.label}</span>
                    </div>
                    <input
                      type="text"
                      value={draft.bankName}
                      onChange={(e) =>
                        setBankDrafts((p) => ({
                          ...p,
                          [c.code]: { ...p[c.code], bankName: e.target.value },
                        }))
                      }
                      placeholder="Nome do banco"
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
                      placeholder="Titular da conta"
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
                      placeholder="IBAN / Número de conta"
                      className="min-h-[34px] w-full rounded border border-[#6a381f]/20 bg-[#ffffb3] px-2.5 font-mono-num text-[11px] dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                    />
                    <input
                      type="text"
                      value={draft.swiftOrBic || ''}
                      onChange={(e) =>
                        setBankDrafts((p) => ({
                          ...p,
                          [c.code]: { ...p[c.code], swiftOrBic: e.target.value },
                        }))
                      }
                      placeholder="SWIFT / BIC (opcional)"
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

          {/* Client Subscriptions Table */}
          <section className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h3 className="font-display mb-3 text-base font-bold">
              Subscrições de Clientes
            </h3>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#6a381f]/20 text-[10px] uppercase dark:border-[#ffffb3]/20">
                <tr>
                  <th className="py-2 pr-4">Organização</th>
                  <th className="py-2 pr-4">Plano</th>
                  <th className="py-2 pr-4">Modalidade</th>
                  <th className="py-2 pr-4">Estado</th>
                  <th className="py-2 pr-4">Utilizadores</th>
                  <th className="py-2">Valor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
                {overview.subscriptions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-4 text-center opacity-70">
                      Nenhuma subscrição registada na base central ainda.
                    </td>
                  </tr>
                ) : (
                  overview.subscriptions.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 pr-4 font-semibold">
                        {s.organizationName}
                      </td>
                      <td className="py-2.5 pr-4 font-bold">{s.planCode}</td>
                      <td className="py-2.5 pr-4 capitalize">{s.billingCycle}</td>
                      <td className="py-2.5 pr-4 uppercase">{s.status}</td>
                      <td className="py-2.5 pr-4 font-mono-num">
                        {s.usedSeats} / {s.totalSeats}
                      </td>
                      <td className="py-2.5 font-mono-num">
                        {formatBillingMoney(s.totalAmount, s.currencyCode, true)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  );
}
