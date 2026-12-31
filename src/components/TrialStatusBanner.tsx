import { AlertTriangle, Clock, CreditCard, ShieldCheck, Sparkles } from 'lucide-react';
import type {
  OrganizationSubscription,
  TrialStatusSummary,
} from '../types/subscriptions';

interface TrialStatusBannerProps {
  subscription: OrganizationSubscription | null;
  trialStatus: TrialStatusSummary;
  onManageSubscription: () => void;
  isSuperAdmin?: boolean;
}

export function TrialStatusBanner({
  subscription,
  trialStatus,
  onManageSubscription,
  isSuperAdmin = false,
}: TrialStatusBannerProps) {
  if (isSuperAdmin || !subscription) return null;

  if (trialStatus.isExpired) {
    return (
      <section
        role="alert"
        aria-label="Estado do período experimental"
        className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#C2410C]/45 bg-[#FDEADF] px-4 py-3.5 text-[#9A3412] dark:border-[#F08A55]/45 dark:bg-[#3A2316] dark:text-[#FED7AA]"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="text-sm font-extrabold">
              O seu período experimental terminou.
            </p>
            <p className="mt-0.5 text-xs opacity-90">
              {trialStatus.message ||
                'Todos os seus dados permanecem preservados. Regularize a subscrição para continuar com acesso total.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onManageSubscription}
          className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg bg-[#6a381f] px-4 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
        >
          <CreditCard className="h-4 w-4" aria-hidden="true" />
          <span>Regularizar subscrição</span>
        </button>
      </section>
    );
  }

  if (trialStatus.isTrialing) {
    const isUrgent =
      trialStatus.reminderStage === '1d' || trialStatus.reminderStage === '3d';
    const isWarning = trialStatus.reminderStage === '7d';
    const progressPct = Math.max(
      4,
      Math.min(
        100,
        Math.round(
          ((trialStatus.totalTrialDays - trialStatus.daysRemaining) /
            Math.max(1, trialStatus.totalTrialDays)) *
            100,
        ),
      ),
    );

    const endDateLabel = trialStatus.trialEndsAt
      ? new Date(trialStatus.trialEndsAt).toLocaleDateString('pt-PT')
      : null;

    return (
      <section
        role="status"
        aria-label="Período experimental gratuito ativo"
        className={`rounded-xl border px-4 py-3.5 transition-colors ${
          isUrgent
            ? 'border-[#C2410C]/45 bg-[#FDEADF] text-[#9A3412] dark:border-[#F08A55]/45 dark:bg-[#3A2316] dark:text-[#FED7AA]'
            : isWarning
              ? 'border-[#6a381f]/35 bg-[#f4f49e] text-[#6a381f] dark:border-[#f4f49e]/35 dark:bg-[#2f1b0f] dark:text-[#ffffb3]'
              : 'border-[#6a381f]/25 bg-[#ffffb3] text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">
              {isUrgent ? (
                <Clock className="h-4.5 w-4.5" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4.5 w-4.5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-extrabold">
                  Está a utilizar o ABIZMAR gratuitamente.
                </p>
                <span className="rounded bg-[#6a381f]/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide dark:bg-[#ffffb3]/15">
                  Plano {subscription.planCode} ·{' '}
                  {subscription.billingCycle === 'annual' ? 'Anual' : 'Mensal'}
                </span>
              </div>
              <p className="mt-0.5 text-xs opacity-85">
                {trialStatus.message}
                {endDateLabel ? ` (Termina em ${endDateLabel}.)` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onManageSubscription}
            className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-2 rounded-lg bg-[#6a381f] px-4 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
          >
            <CreditCard className="h-4 w-4" aria-hidden="true" />
            <span>Gerir subscrição</span>
          </button>
        </div>

        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#6a381f]/15 dark:bg-[#ffffb3]/15">
          <div
            className={`h-full rounded-full transition-all ${
              isUrgent
                ? 'bg-[#C2410C] dark:bg-[#FB923C]'
                : 'bg-[#6a381f] dark:bg-[#ffffb3]'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </section>
    );
  }

  if (subscription.status === 'pending_payment') {
    return (
      <section
        role="status"
        aria-label="Pagamento em verificação"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#6a381f]/30 bg-[#f4f49e] px-4 py-3 text-[#6a381f] dark:border-[#f4f49e]/30 dark:bg-[#2f1b0f] dark:text-[#ffffb3]"
      >
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="text-xs font-extrabold">
              Pagamento pendente de verificação ({subscription.planCode}).
            </p>
            <p className="text-[11px] opacity-80">
              A sua transferência ou pagamento está a ser validado pelo Super Admin. Os seus dados estão seguros.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onManageSubscription}
          className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/30 bg-[#ffffb3] px-3 text-[11px] font-bold hover:bg-[#eae88e] dark:border-[#ffffb3]/30 dark:bg-[#24140b]"
        >
          <span>Ver detalhes</span>
        </button>
      </section>
    );
  }

  return null;
}
