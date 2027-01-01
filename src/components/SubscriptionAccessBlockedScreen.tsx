import { Lock, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import type { SubscriptionAccessCheckResult } from '../types/subscriptions';

interface SubscriptionAccessBlockedScreenProps {
  accessCheck: SubscriptionAccessCheckResult;
  organizationName?: string;
  userName?: string;
  retrying?: boolean;
  onRetry: () => void;
  onLogout: () => void;
}

export function SubscriptionAccessBlockedScreen({
  accessCheck,
  organizationName,
  userName,
  retrying = false,
  onRetry,
  onLogout,
}: SubscriptionAccessBlockedScreenProps) {
  const isSchemaPending = accessCheck.accessDecision === 'schema_pending';
  const isPendingPayment = accessCheck.subscriptionStatus === 'pending_payment';
  const isCancelled = accessCheck.subscriptionStatus === 'cancelled';
  const isExpired = accessCheck.subscriptionStatus === 'expired';

  const isInvitedBlocked =
    Boolean(accessCheck.isInvitedMember) ||
    accessCheck.accessDecision === 'org_blocked_collaborator';

  const heading = isSchemaPending
    ? 'Validação de subscrição temporariamente indisponível'
    : isInvitedBlocked
      ? 'Acesso à organização temporariamente indisponível'
      : isPendingPayment
        ? 'Pagamento pendente de confirmação'
        : isCancelled
          ? 'Subscrição da organização cancelada'
          : isExpired
            ? 'Período de subscrição expirado'
            : 'Acesso da organização bloqueado';

  const guidance = isSchemaPending
    ? 'As tabelas centrais de subscrições (migrations 0014 e 0015) ou o serviço de validação no servidor ainda não responderam. Assim que estiver disponível, tente novamente.'
    : isInvitedBlocked
      ? 'Entrou através de um convite de equipa — não precisa de escolher um plano, ativar período experimental nem efetuar pagamento individual. Contacte o administrador da organização para regularizar o acesso da empresa.'
      : 'Apenas o administrador da organização ou o Super Admin da plataforma podem regularizar o plano e restabelecer o acesso. Todos os dados empresariais permanecem preservados em segurança.';

  const statusLabel = isSchemaPending
    ? 'Pendente no servidor'
    : accessCheck.subscriptionStatus === 'pending_payment'
      ? 'Pagamento pendente'
      : accessCheck.subscriptionStatus === 'past_due'
        ? 'Pagamento em atraso'
        : accessCheck.subscriptionStatus === 'cancelled'
          ? 'Cancelada'
          : accessCheck.subscriptionStatus === 'expired'
            ? 'Expirada'
            : 'Sem subscrição válida';

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#f4f49e] px-4 py-8 text-[#6a381f] dark:bg-[#1a0e08] dark:text-[#ffffb3]">
      <div className="w-full max-w-lg rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] p-6 shadow-xl sm:p-8 dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
        <div className="flex justify-center">
          <div className="inline-flex items-center justify-center overflow-hidden rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] px-5 py-3 shadow-sm dark:border-[#ffffb3]/25 dark:bg-[#ffffb3]">
            <span className="block w-[200px] overflow-hidden sm:w-[230px]">
              <img
                src="/assets/aistudio/file_00000000537091f4b91038e1cf6a0226_b385203b.png"
                alt="Abizmar CRM"
                className="-mt-[13.5%] -mb-[16%] block h-auto w-full max-w-none"
              />
            </span>
          </div>
        </div>

        <div className="mt-6 flex flex-col items-center text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#6a381f]/12 text-[#6a381f] dark:bg-[#ffffb3]/12 dark:text-[#ffffb3]">
            {isSchemaPending ? (
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            ) : (
              <Lock className="h-6 w-6" aria-hidden="true" />
            )}
          </span>

          <p className="mt-4 inline-flex items-center rounded-full border border-[#6a381f]/25 bg-[#f4f49e]/75 px-3 py-1 text-[10px] font-extrabold tracking-wider uppercase dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
            {statusLabel}
          </p>

          <h1 className="font-display mt-3 text-xl font-extrabold tracking-tight sm:text-2xl">
            {heading}
          </h1>

          {(organizationName || userName) && (
            <p className="mt-1 text-xs font-semibold opacity-75">
              {userName ? `${userName}` : ''}
              {userName && organizationName ? ' · ' : ''}
              {organizationName ? `Organização: ${organizationName}` : ''}
            </p>
          )}

          <p className="mt-3 rounded-xl border border-[#6a381f]/18 bg-[#f4f49e]/60 px-4 py-3 text-xs font-medium leading-relaxed dark:border-[#ffffb3]/18 dark:bg-[#1a0e08]">
            {accessCheck.gateReason}
          </p>

          <p className="mt-3 text-xs leading-relaxed opacity-80">
            {guidance}
          </p>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 border-t border-[#6a381f]/15 pt-5 dark:border-[#ffffb3]/15">
          <button
            type="button"
            disabled={retrying}
            onClick={onRetry}
            className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#6a381f] px-5 text-xs font-extrabold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-60 dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
          >
            <RefreshCw
              className={`h-4 w-4 ${retrying ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{retrying ? 'A verificar...' : 'Verificar novamente'}</span>
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#6a381f]/30 bg-transparent px-5 text-xs font-bold hover:bg-[#f4f49e] dark:border-[#ffffb3]/30 dark:hover:bg-[#1a0e08]"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Terminar sessão</span>
          </button>
        </div>
      </div>
    </div>
  );
}
