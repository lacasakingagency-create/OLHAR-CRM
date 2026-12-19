import { AlertTriangle, Building2, CheckCircle2, Loader2, ShieldCheck, X, XCircle } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  BootstrapExecutionResult,
  createAndValidateOlharOrganization,
  OLHAR_BOOTSTRAP_ORG_CONFIG,
  OLHAR_BOOTSTRAP_OWNER_EMAIL,
  OLHAR_BOOTSTRAP_OWNER_ID,
} from '../features/admin/olharBootstrap';

interface OlharOrgBootstrapBannerProps {
  authenticatedEmail: string;
  authenticatedUserId: string;
  result: BootstrapExecutionResult | null;
  hasExistingOrg: boolean;
  onResult: (result: BootstrapExecutionResult) => void;
  onDismiss: () => void;
}

export function OlharOrgBootstrapBanner({
  authenticatedEmail,
  authenticatedUserId,
  result,
  hasExistingOrg,
  onResult,
  onDismiss,
}: OlharOrgBootstrapBannerProps) {
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);

  const handleInitialize = async () => {
    if (runningRef.current || running || hasExistingOrg) return;
    runningRef.current = true;
    setRunning(true);
    try {
      const outcome = await createAndValidateOlharOrganization();
      onResult(outcome);
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  };

  const passedCount = result ? result.checks.filter((c) => c.ok).length : 0;
  const totalChecks = result ? result.checks.length : 0;

  return (
    <section
      aria-label="Inicialização administrativa OLHAR CRM"
      className="mx-auto max-w-[1440px] px-4 pt-3 sm:px-6"
    >
      <div className="rounded-2xl border border-[#6a381f]/30 bg-[#ffffb3] p-4 text-[#6a381f] shadow-sm dark:border-[#ffffb3]/25 dark:bg-[#2a170d] dark:text-[#ffffb3] sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <h2 className="text-sm font-extrabold tracking-tight">
                Inicialização Administrativa Temporária — OLHAR CRM
              </h2>
            </div>
            <p className="text-xs opacity-85">
              Visível apenas para o utilizador proprietário{' '}
              <span className="font-mono font-semibold">{authenticatedEmail || OLHAR_BOOTSTRAP_OWNER_EMAIL}</span>{' '}
              (<span className="font-mono">{authenticatedUserId || OLHAR_BOOTSTRAP_OWNER_ID}</span>).
            </p>
          </div>

          {result && (
            <button
              type="button"
              onClick={onDismiss}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#6a381f]/25 px-2.5 py-1 text-xs font-semibold hover:bg-[#6a381f]/10 dark:border-[#ffffb3]/25 dark:hover:bg-[#ffffb3]/10"
            >
              <X className="h-3.5 w-3.5" />
              Fechar painel
            </button>
          )}
        </div>

        <div className="mt-3 grid gap-2 rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/60 p-3 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]/50 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <span className="block text-[10px] font-bold uppercase opacity-65">Organização</span>
            <span className="font-semibold">{OLHAR_BOOTSTRAP_ORG_CONFIG.name}</span>
          </div>
          <div>
            <span className="block text-[10px] font-bold uppercase opacity-65">Slug solicitado</span>
            <span className="font-mono font-semibold">{OLHAR_BOOTSTRAP_ORG_CONFIG.slug}</span>
          </div>
          <div>
            <span className="block text-[10px] font-bold uppercase opacity-65">product_scope</span>
            <span className="font-mono font-semibold">{OLHAR_BOOTSTRAP_ORG_CONFIG.productScope}</span>
          </div>
          <div>
            <span className="block text-[10px] font-bold uppercase opacity-65">Tipo / Papel</span>
            <span className="font-semibold">is_personal: false · owner</span>
          </div>
        </div>

        {!hasExistingOrg && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                void handleInitialize();
              }}
              disabled={running}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#6a381f] px-4 py-2.5 text-xs font-bold text-[#ffffb3] transition hover:bg-[#532b17] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
            >
              {running ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  A criar e validar no Supabase...
                </>
              ) : (
                <>
                  <Building2 className="h-4 w-4" />
                  Criar organização OLHAR CRM
                </>
              )}
            </button>
            <span className="text-[11px] opacity-75">
              Executa <code className="font-mono">public.create_organization_with_owner</code> através da sessão autenticada atual.
            </span>
          </div>
        )}

        {result && (
          <div className="mt-4 space-y-3">
            <div
              role={result.ok ? 'status' : 'alert'}
              className={
                result.ok
                  ? 'flex flex-wrap items-start justify-between gap-2 rounded-xl border border-emerald-700/30 bg-emerald-50/90 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-400/30 dark:bg-emerald-950/50 dark:text-emerald-200'
                  : 'flex flex-wrap items-start justify-between gap-2 rounded-xl border border-[#C2410C]/40 bg-[#FDEADF] px-3.5 py-2.5 text-xs text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]'
              }
            >
              <div className="flex items-start gap-2">
                {result.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <div className="space-y-0.5">
                  <p className="font-bold">
                    {result.ok
                      ? result.alreadyExists
                        ? 'Organização OLHAR CRM já existe e foi confirmada no Supabase.'
                        : 'Organização OLHAR CRM criada e validada com sucesso no Supabase.'
                      : result.error || 'Falha ao inicializar a organização OLHAR CRM.'}
                  </p>
                  {result.organizationId && (
                    <p className="font-mono text-[11px]">
                      UUID da organização: <strong>{result.organizationId}</strong>
                    </p>
                  )}
                </div>
              </div>
              {totalChecks > 0 && (
                <span className="font-mono text-[11px] font-bold">
                  {passedCount}/{totalChecks} verificações OK
                </span>
              )}
            </div>

            {result.checks.length > 0 && (
              <div className="rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/40 p-3 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]/40">
                <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide opacity-80">
                  Validação real no Supabase pós-criação
                </h3>
                <ul className="grid gap-1.5 sm:grid-cols-2">
                  {result.checks.map((check) => (
                    <li
                      key={check.id}
                      className="flex items-start gap-2 rounded-lg border border-[#6a381f]/10 bg-[#ffffb3]/80 px-2.5 py-2 text-[11px] dark:border-[#ffffb3]/10 dark:bg-[#2a170d]/80"
                    >
                      {check.ok ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#C2410C] dark:text-[#F08A55]" />
                      )}
                      <div className="min-w-0">
                        <p className="font-semibold leading-snug">
                          {check.id}. {check.label}
                        </p>
                        <p className="break-all opacity-75">{check.detail}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
