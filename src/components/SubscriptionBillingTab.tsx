import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  History,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react';
import {
  calculateSubscriptionQuote,
  formatBillingMoney,
  SUPPORTED_BILLING_CURRENCIES,
} from '../features/subscriptions/billingCalculator';
import {
  fetchSubscriptionState,
  postSubscriptionAction,
} from '../features/subscriptions/subscriptionClient';
import type {
  BillingCycle,
  PlanCode,
  SubscriptionStatePayload,
  SupportedBillingCurrency,
} from '../types/subscriptions';
import {
  convertCurrencyValue,
  type DetectedLocaleCurrency,
  type ExchangeRatesSnapshot,
} from '../utils/currencyConverter';

interface SubscriptionBillingTabProps {
  organizationId?: string;
  userId?: string;
  onClose: () => void;
  exchangeRates?: ExchangeRatesSnapshot;
  detectedLocale?: DetectedLocaleCurrency | null;
}

const STATUS_LABELS: Record<string, string> = {
  trialing: 'Período experimental',
  active: 'Ativa',
  pending_payment: 'Pagamento em verificação',
  past_due: 'Pagamento em atraso',
  expired: 'Expirada',
  cancelled: 'Cancelada',
};

export function SubscriptionBillingTab({
  organizationId,
  userId,
  onClose,
  exchangeRates,
  detectedLocale = null,
}: SubscriptionBillingTabProps) {
  const [state, setState] = useState<SubscriptionStatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [seatDraft, setSeatDraft] = useState(0);
  const [transferCurrency, setTransferCurrency] =
    useState<SupportedBillingCurrency>('EUR');
  const [transferReference, setTransferReference] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [showTransferForm, setShowTransferForm] = useState(false);

  const scopeOrgId = organizationId || userId || 'default';

  const load = useCallback(async () => {
    setLoading(true);
    const data = await fetchSubscriptionState({
      organizationId: scopeOrgId,
      userId,
    });
    setState(data);
    setSeatDraft(data.subscription?.additionalSeats ?? 0);
    if (data.subscription?.currencyCode) {
      setTransferCurrency(data.subscription.currencyCode);
    }
    setLoading(false);
  }, [scopeOrgId, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const currentPlan = useMemo(() => {
    if (!state) return undefined;
    const code = state.subscription?.planCode || 'PRO';
    return state.plans.find((p) => p.code === code) || state.plans[0];
  }, [state]);

  const officialCurrency: SupportedBillingCurrency =
    currentPlan?.currencyCode || state?.subscription?.currencyCode || 'USD';

  const quote = useMemo(() => {
    if (!currentPlan || !state?.subscription) return null;
    return calculateSubscriptionQuote({
      plan: currentPlan,
      billingCycle: state.subscription.billingCycle,
      additionalSeats: seatDraft,
      currencyOverride: officialCurrency,
    });
  }, [currentPlan, state?.subscription, seatDraft, officialCurrency]);

  const localCurrencyCode = detectedLocale?.currencyCode;
  const showLocalConversion = Boolean(
    exchangeRates &&
      localCurrencyCode &&
      localCurrencyCode !== officialCurrency &&
      currentPlan?.isPriceConfigured,
  );
  const formatLocalEquivalent = (amount: number): string | null => {
    if (!showLocalConversion || !exchangeRates || !localCurrencyCode) return null;
    const converted = convertCurrencyValue(
      amount,
      officialCurrency,
      localCurrencyCode,
      exchangeRates,
    );
    if (converted === undefined) return null;
    return formatBillingMoney(converted, localCurrencyCode, true);
  };

  const selectedBankAccount = useMemo(
    () => state?.bankAccounts.find((a) => a.currencyCode === transferCurrency) || null,
    [state?.bankAccounts, transferCurrency],
  );

  const runAction = async (
    payload: Record<string, unknown>,
    successMsg: string,
  ) => {
    setBusy(true);
    setFeedback(null);
    const res = await postSubscriptionAction({
      organizationId: scopeOrgId,
      ...payload,
    });
    setBusy(false);
    if (res.ok) {
      setFeedback({ type: 'ok', text: successMsg });
      await load();
    } else {
      setFeedback({
        type: 'err',
        text: res.error || 'Não foi possível concluir a operação.',
      });
    }
  };

  if (loading && !state) {
    return (
      <div className="flex-1 px-5 py-10 text-center text-xs font-medium opacity-75">
        A carregar subscrição e faturação...
      </div>
    );
  }

  const sub = state?.subscription || null;
  const targetOtherPlan: PlanCode = sub?.planCode === 'ADVANCED' ? 'PRO' : 'ADVANCED';
  const targetOtherCycle: BillingCycle =
    sub?.billingCycle === 'annual' ? 'monthly' : 'annual';

  return (
    <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))]">
      {state?.warning && (
        <div className="flex items-start gap-2 rounded-xl border border-[#6a381f]/25 bg-[#f4f49e]/80 px-3.5 py-2.5 text-[11px] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{state.warning}</span>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
            feedback.type === 'ok'
              ? 'border-[#15803D]/35 bg-[#E2F4EC] text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]'
              : 'border-[#C2410C]/35 bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {!sub ? (
        <div className="rounded-xl border border-[#6a381f]/25 bg-[#f4f49e]/65 p-5 text-center dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
          <Sparkles className="mx-auto mb-2 h-7 w-7 text-[#6a381f] dark:text-[#ffffb3]" />
          <h3 className="font-display text-base font-extrabold">
            Sem subscrição registada para esta organização
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs opacity-80">
            O controlo de planos e ativações é gerido pelo acesso obrigatório de subscrição no login ou diretamente pelo Super Admin no Portal.
          </p>
        </div>
      ) : (
        <>
          {/* Current Plan Header */}
          <section className="rounded-xl border border-[#6a381f]/25 bg-[#f4f49e]/70 p-4 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-lg font-extrabold">
                    Plano {sub.planCode}
                  </h3>
                  <span className="rounded bg-[#6a381f] px-2 py-0.5 text-[10px] font-bold uppercase text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">
                    {STATUS_LABELS[sub.status] || sub.status}
                  </span>
                  <span className="rounded border border-[#6a381f]/25 px-2 py-0.5 text-[10px] font-bold uppercase dark:border-[#ffffb3]/25">
                    {sub.billingCycle === 'annual'
                      ? 'Anual (10/12 meses)'
                      : 'Mensal'}
                  </span>
                </div>
                <p className="mt-1 text-xs opacity-80">
                  {state?.trialStatus.isTrialing
                    ? state.trialStatus.message
                    : state?.trialStatus.isExpired
                      ? state.trialStatus.message
                      : sub.cancelAtPeriodEnd
                        ? 'Renovação automática cancelada — acesso mantido até ao fim do período atual.'
                        : 'Subscrição ativa com renovação automática protegida.'}
                </p>
              </div>

              <div className="text-right">
                <p className="text-[11px] font-semibold uppercase opacity-70">
                  Valor do ciclo ({officialCurrency})
                </p>
                <p className="font-mono-num text-base font-extrabold">
                  {formatBillingMoney(
                    quote?.totalCycleAmount ?? sub.totalAmount,
                    officialCurrency,
                    Boolean(currentPlan?.isPriceConfigured),
                  )}
                </p>
                {showLocalConversion && quote && (
                  <p className="mt-0.5 font-mono-num text-[11px] font-semibold opacity-80">
                    ≈ {formatLocalEquivalent(quote.totalCycleAmount)} ({detectedLocale?.countryName})
                  </p>
                )}
                {sub.currentPeriodEnd && (
                  <p className="mt-0.5 text-[10px] opacity-70">
                    Próxima data:{' '}
                    {new Date(sub.currentPeriodEnd).toLocaleDateString('pt-PT')}
                  </p>
                )}
              </div>
            </div>

            {currentPlan && (
              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#6a381f]/15 pt-3 text-[11px] sm:grid-cols-4 dark:border-[#ffffb3]/15">
                <div>
                  <span className="block opacity-70">Moeda oficial</span>
                  <strong className="font-mono-num font-bold">{officialCurrency}</strong>
                </div>
                <div>
                  <span className="block opacity-70">Mensalidade base</span>
                  <strong className="font-mono-num font-bold">
                    {formatBillingMoney(
                      currentPlan.monthlyPrice,
                      officialCurrency,
                      Boolean(currentPlan.isPriceConfigured),
                    )}
                  </strong>
                </div>
                <div>
                  <span className="block opacity-70">Anual ({currentPlan.annualMonthsMultiplier} meses)</span>
                  <strong className="font-mono-num font-bold">
                    {formatBillingMoney(
                      currentPlan.monthlyPrice * currentPlan.annualMonthsMultiplier,
                      officialCurrency,
                      Boolean(currentPlan.isPriceConfigured),
                    )}
                  </strong>
                </div>
                <div>
                  <span className="block opacity-70">Licença adicional</span>
                  <strong className="font-mono-num font-bold">
                    {formatBillingMoney(
                      sub.billingCycle === 'annual'
                        ? quote?.additionalSeatUnitPrice ??
                            currentPlan.additionalSeatAnnualPrice
                        : currentPlan.additionalSeatMonthlyPrice,
                      officialCurrency,
                      Boolean(currentPlan.isPriceConfigured),
                    )}
                  </strong>
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    { action: 'change_plan', planCode: targetOtherPlan },
                    `Plano alterado para ${targetOtherPlan}.`,
                  )
                }
                className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3 text-[11px] font-bold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f]"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {targetOtherPlan === 'ADVANCED'
                    ? 'Fazer upgrade para ADVANCED'
                    : 'Mudar para PRO'}
                </span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    {
                      action: 'change_billing_cycle',
                      billingCycle: targetOtherCycle,
                    },
                    `Modalidade alterada para ${targetOtherCycle === 'annual' ? 'anual (pague 10 meses, utilize 12)' : 'mensal'}.`,
                  )
                }
                className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/30 bg-[#ffffb3] px-3 text-[11px] font-bold hover:bg-[#eae88e] disabled:opacity-50 dark:border-[#ffffb3]/30 dark:bg-[#24140b]"
              >
                <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {targetOtherCycle === 'annual'
                    ? 'Mudar para Anual (10/12 meses)'
                    : 'Mudar para Mensal'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowTransferForm((v) => !v)}
                className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/30 bg-[#ffffb3] px-3 text-[11px] font-bold hover:bg-[#eae88e] dark:border-[#ffffb3]/30 dark:bg-[#24140b]"
              >
                <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Transferência Bancária</span>
              </button>

              {sub.cancelAtPeriodEnd ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      { action: 'resume_renewal' },
                      'Renovação automática reativada.',
                    )
                  }
                  className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#15803D]/40 bg-[#E2F4EC] px-3 text-[11px] font-bold text-[#166534] disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reativar renovação</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      { action: 'cancel_renewal' },
                      'Renovação automática cancelada. O histórico e os dados permanecem preservados.',
                    )
                  }
                  className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#C2410C]/40 bg-transparent px-3 text-[11px] font-bold text-[#9A3412] hover:bg-[#FDEADF] disabled:opacity-50 dark:text-[#FED7AA] dark:hover:bg-[#3A2316]"
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancelar renovação</span>
                </button>
              )}
            </div>
          </section>

          {/* Licenses Breakdown & Editor */}
          <section className="rounded-xl border border-[#6a381f]/20 bg-[#f9f8a4]/65 p-4 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-display flex items-center gap-2 text-sm font-bold">
                <Users className="h-4 w-4" aria-hidden="true" />
                <span>Utilizadores e Licenças</span>
              </h4>
              <span className="text-[11px] opacity-75">
                Sem upgrade forçado — adicione ou reduza quando precisar
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-lg border border-[#6a381f]/15 bg-[#ffffb3] p-2.5 dark:border-[#ffffb3]/15 dark:bg-[#24140b]">
                <p className="text-[10px] font-semibold uppercase opacity-70">
                  Incluídas
                </p>
                <p className="font-mono-num text-lg font-extrabold">
                  {state?.licenses.includedSeats ?? 0}
                </p>
              </div>
              <div className="rounded-lg border border-[#6a381f]/15 bg-[#ffffb3] p-2.5 dark:border-[#ffffb3]/15 dark:bg-[#24140b]">
                <p className="text-[10px] font-semibold uppercase opacity-70">
                  Adicionais
                </p>
                <p className="font-mono-num text-lg font-extrabold">
                  {state?.licenses.additionalSeats ?? 0}
                </p>
              </div>
              <div className="rounded-lg border border-[#6a381f]/15 bg-[#ffffb3] p-2.5 dark:border-[#ffffb3]/15 dark:bg-[#24140b]">
                <p className="text-[10px] font-semibold uppercase opacity-70">
                  Em uso
                </p>
                <p className="font-mono-num text-lg font-extrabold">
                  {state?.licenses.usedSeats ?? 0} / {state?.licenses.totalSeats ?? 0}
                </p>
              </div>
              <div className="rounded-lg border border-[#6a381f]/15 bg-[#ffffb3] p-2.5 dark:border-[#ffffb3]/15 dark:bg-[#24140b]">
                <p className="text-[10px] font-semibold uppercase opacity-70">
                  Disponíveis
                </p>
                <p className="font-mono-num text-lg font-extrabold">
                  {state?.licenses.availableSeats ?? 0}
                </p>
              </div>
            </div>

            {state && state.licenses.pendingRemovalSeats > 0 && (
              <p className="mt-2 text-[11px] font-semibold text-[#9A3412] dark:text-[#FED7AA]">
                {state.licenses.pendingRemovalSeats} licença(s) adicional(is) agendada(s) para remoção na próxima renovação (histórico preservado).
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold">Licenças adicionais:</span>
                <div className="inline-flex items-center rounded-lg border border-[#6a381f]/30 bg-[#ffffb3] dark:border-[#ffffb3]/30 dark:bg-[#24140b]">
                  <button
                    type="button"
                    aria-label="Remover licença adicional"
                    onClick={() => setSeatDraft((n) => Math.max(0, n - 1))}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center hover:bg-[#f4f49e] dark:hover:bg-[#2f1b0f]"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="min-w-[36px] text-center font-mono-num text-sm font-extrabold">
                    {seatDraft}
                  </span>
                  <button
                    type="button"
                    aria-label="Adicionar licença adicional"
                    onClick={() => setSeatDraft((n) => n + 1)}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center hover:bg-[#f4f49e] dark:hover:bg-[#2f1b0f]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <button
                type="button"
                disabled={busy || seatDraft === sub.additionalSeats}
                onClick={() =>
                  void runAction(
                    { action: 'update_seats', additionalSeats: seatDraft },
                    seatDraft < sub.additionalSeats
                      ? 'Redução de licenças agendada para a próxima renovação.'
                      : 'Licenças adicionais atualizadas com sucesso.',
                  )
                }
                className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3.5 text-[11px] font-bold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-45 dark:bg-[#ffffb3] dark:text-[#6a381f]"
              >
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Guardar licenças</span>
              </button>
            </div>
          </section>

          {/* Bank Transfer Submission Form */}
          {showTransferForm && (
            <section className="rounded-xl border border-[#6a381f]/25 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
              <h4 className="font-display mb-2 flex items-center gap-2 text-sm font-bold">
                <Building2 className="h-4 w-4" aria-hidden="true" />
                <span>Registar Transferência Bancária</span>
              </h4>
              <p className="mb-3 text-[11px] opacity-80">
                Selecione a moeda e indique a referência do comprovativo. A subscrição permanece em verificação até validação pelo Super Admin.
              </p>

              <div className="mb-3 flex flex-wrap gap-1.5">
                {SUPPORTED_BILLING_CURRENCIES.map((c) => (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => setTransferCurrency(c.code)}
                    className={`cursor-pointer rounded-md border px-2.5 py-1 text-[11px] font-bold ${
                      transferCurrency === c.code
                        ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                        : 'border-[#6a381f]/25 bg-transparent dark:border-[#ffffb3]/25'
                    }`}
                  >
                    {c.flagLabel}
                  </button>
                ))}
              </div>

              {selectedBankAccount && (
                <div className="mb-3 rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/60 p-3 text-[11px] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                  <p>
                    <strong>Banco:</strong> {selectedBankAccount.bankName}
                  </p>
                  <p>
                    <strong>Titular:</strong> {selectedBankAccount.accountHolder}
                  </p>
                  <p>
                    <strong>IBAN / Conta:</strong>{' '}
                    {selectedBankAccount.ibanOrAccount ||
                      'A configurar pelo Super Admin no Portal'}
                  </p>
                  {selectedBankAccount.swiftOrBic && (
                    <p>
                      <strong>SWIFT / BIC:</strong> {selectedBankAccount.swiftOrBic}
                    </p>
                  )}
                </div>
              )}

              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={transferReference}
                  onChange={(e) => setTransferReference(e.target.value)}
                  placeholder="Referência / nº do comprovativo"
                  className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                />
                <input
                  type="text"
                  value={transferNote}
                  onChange={(e) => setTransferNote(e.target.value)}
                  placeholder="Nota adicional (opcional)"
                  className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                />
              </div>

              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowTransferForm(false)}
                  className="min-h-[34px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-3 text-[11px] font-bold"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={busy || !transferReference.trim()}
                  onClick={() => {
                    void runAction(
                      {
                        action: 'submit_bank_transfer',
                        currencyCode: transferCurrency,
                        referenceCode: transferReference.trim(),
                        proofNote: transferNote.trim() || undefined,
                      },
                      'Transferência registada para verificação pelo Super Admin.',
                    ).then(() => {
                      setTransferReference('');
                      setTransferNote('');
                      setShowTransferForm(false);
                    });
                  }}
                  className="min-h-[34px] cursor-pointer rounded-lg bg-[#6a381f] px-4 text-[11px] font-bold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-45 dark:bg-[#ffffb3] dark:text-[#6a381f]"
                >
                  Submeter para verificação
                </button>
              </div>
            </section>
          )}

          {/* Transactions & Invoices */}
          <div className="grid gap-3 sm:grid-cols-2">
            <section className="rounded-xl border border-[#6a381f]/20 bg-[#f9f8a4]/55 p-3.5 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
              <h4 className="font-display mb-2 flex items-center gap-1.5 text-xs font-bold">
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pagamentos &amp; Faturas</span>
              </h4>
              {(state?.transactions.length || 0) === 0 &&
              (state?.invoices.length || 0) === 0 ? (
                <p className="text-[11px] opacity-70">
                  Sem pagamentos ou faturas emitidas até ao momento.
                </p>
              ) : (
                <div className="max-h-[160px] space-y-1.5 overflow-y-auto pr-1 text-[11px]">
                  {state?.transactions.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#6a381f]/12 bg-[#ffffb3] px-2.5 py-1.5 dark:border-[#ffffb3]/12 dark:bg-[#24140b]"
                    >
                      <div>
                        <p className="font-bold uppercase">{t.provider}</p>
                        <p className="opacity-70">{t.referenceCode}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-mono-num font-bold">
                          {formatBillingMoney(t.amount, t.currencyCode, true)}
                        </p>
                        <p className="text-[10px] uppercase opacity-75">{t.status}</p>
                      </div>
                    </div>
                  ))}
                  {state?.invoices.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#6a381f]/12 bg-[#ffffb3] px-2.5 py-1.5 dark:border-[#ffffb3]/12 dark:bg-[#24140b]"
                    >
                      <div>
                        <p className="font-bold">{inv.invoiceNumber}</p>
                        <p className="opacity-70">{inv.planCode}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-mono-num font-bold">
                          {formatBillingMoney(inv.totalAmount, inv.currencyCode, true)}
                        </p>
                        <p className="text-[10px] uppercase opacity-75">{inv.status}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-[#6a381f]/20 bg-[#f9f8a4]/55 p-3.5 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
              <h4 className="font-display mb-2 flex items-center gap-1.5 text-xs font-bold">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Histórico de Eventos</span>
              </h4>
              {(state?.events.length || 0) === 0 ? (
                <p className="text-[11px] opacity-70">
                  Subscrição protegida — sem eventos registados na base central ainda.
                </p>
              ) : (
                <div className="max-h-[160px] space-y-1.5 overflow-y-auto pr-1 text-[11px]">
                  {state?.events.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-[#6a381f]/12 bg-[#ffffb3] px-2.5 py-1.5 dark:border-[#ffffb3]/12 dark:bg-[#24140b]"
                    >
                      <p className="font-semibold">{ev.summary}</p>
                      <p className="font-mono-num text-[10px] opacity-65">
                        {new Date(ev.createdAt).toLocaleString('pt-PT')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Security Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/60 px-3.5 py-2.5 text-[11px] dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Os dados de cartão/CVV nunca são armazenados pelo ABIZMAR. Gateways Stripe, EMIS MCX e Pix são validados por webhook assinado no servidor.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex cursor-pointer items-center gap-1 font-bold underline-offset-2 hover:underline"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              <span>Atualizar</span>
            </button>
          </div>
        </>
      )}

      <div className="flex items-center justify-end border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15">
        <button
          type="button"
          onClick={onClose}
          className="min-h-[40px] cursor-pointer rounded-lg bg-[#6a381f] px-5 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
        >
          Fechar
        </button>
      </div>
    </div>
  );
}
