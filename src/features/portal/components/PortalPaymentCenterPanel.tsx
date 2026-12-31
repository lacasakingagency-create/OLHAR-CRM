import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  Globe,
  History,
  Landmark,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  Webhook,
  XCircle,
} from 'lucide-react';
import {
  fetchPaymentCenterOverview,
  postPaymentCenterAction,
} from '../../payments/paymentCenterClient';
import { formatBillingMoney } from '../../subscriptions/billingCalculator';
import type {
  BankAccountAllowedUsage,
  BankAccountOwnershipType,
  PaymentCenterOverviewPayload,
  PaymentEnvironment,
  PaymentLifecycleState,
  PaymentMethodConfigRecord,
} from '../../../types/paymentCenter';
import type { SupportedBillingCurrency } from '../../../types/subscriptions';

interface PortalPaymentCenterPanelProps {
  organizationId?: string;
}

type PaymentTab =
  | 'overview'
  | 'methods'
  | 'accounts'
  | 'entities'
  | 'transactions'
  | 'webhooks';

const CURRENCIES: SupportedBillingCurrency[] = ['AOA', 'USD', 'EUR', 'GBP', 'BRL'];
const LIFECYCLE_OPTIONS: PaymentLifecycleState[] = [
  'NOT_CONFIGURED',
  'CONFIGURED',
  'PENDING_VERIFICATION',
  'PENDING_COMMERCIAL_APPROVAL',
  'TEST_MODE',
  'ACTIVE',
  'SUSPENDED',
  'ERROR',
  'RESTRICTED',
  'DISCONNECTED',
];

const STATUS_BADGE: Record<string, string> = {
  ACTIVE: 'bg-[#E2F4EC] text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]',
  VERIFIED: 'bg-[#E2F4EC] text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]',
  PAID: 'bg-[#E2F4EC] text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]',
  PROCESSED: 'bg-[#E2F4EC] text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]',
  TEST_MODE: 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#3A2F16] dark:text-[#FCD34D]',
  PENDING_VERIFICATION: 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#3A2F16] dark:text-[#FCD34D]',
  PENDING_COMMERCIAL_APPROVAL: 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#3A2F16] dark:text-[#FCD34D]',
  PENDING: 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#3A2F16] dark:text-[#FCD34D]',
  UNDER_REVIEW: 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#3A2F16] dark:text-[#FCD34D]',
  ERROR: 'bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]',
  FAILED: 'bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]',
  REJECTED: 'bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]',
  SUSPENDED: 'bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]',
  RESTRICTED: 'bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]',
};

function badgeClass(state: string): string {
  return (
    STATUS_BADGE[state] ||
    'bg-[#6a381f]/10 text-[#6a381f] dark:bg-[#ffffb3]/10 dark:text-[#ffffb3]'
  );
}

export function PortalPaymentCenterPanel({
  organizationId,
}: PortalPaymentCenterPanelProps) {
  const [tab, setTab] = useState<PaymentTab>('overview');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusCode, setStatusCode] = useState(200);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [overview, setOverview] = useState<PaymentCenterOverviewPayload | null>(null);

  // Filters
  const [range, setRange] = useState('30d');
  const [filterCountry, setFilterCountry] = useState('');
  const [filterCurrency, setFilterCurrency] = useState('');
  const [filterGateway, setFilterGateway] = useState('');
  const [filterPlan, setFilterPlan] = useState('');

  // Method editing
  const [methodDrafts, setMethodDrafts] = useState<Record<string, PaymentMethodConfigRecord>>({});
  const [methodReasons, setMethodReasons] = useState<Record<string, string>>({});

  // New bank account form
  const [showNewAccount, setShowNewAccount] = useState(false);
  const [accName, setAccName] = useState('');
  const [accInstitution, setAccInstitution] = useState('');
  const [accHolder, setAccHolder] = useState('');
  const [accOwnership, setAccOwnership] = useState<BankAccountOwnershipType>('BUSINESS');
  const [accCountry, setAccCountry] = useState('AO');
  const [accCurrency, setAccCurrency] = useState<SupportedBillingCurrency>('AOA');
  const [accIban, setAccIban] = useState('');
  const [accSwift, setAccSwift] = useState('');
  const [accUsage, setAccUsage] = useState<BankAccountAllowedUsage>('checkout_bank_transfer');
  const [accEligible, setAccEligible] = useState(false);
  const [accConfirmSettlement, setAccConfirmSettlement] = useState(false);
  const [accReason, setAccReason] = useState('');

  // Reveal sensitive account data
  const [revealReasons, setRevealReasons] = useState<Record<string, string>>({});
  const [revealedByAccount, setRevealedByAccount] = useState<Record<string, Record<string, string>>>({});

  // FX rate form
  const [fxBase, setFxBase] = useState<SupportedBillingCurrency>('USD');
  const [fxQuote, setFxQuote] = useState<SupportedBillingCurrency>('AOA');
  const [fxRate, setFxRate] = useState('');
  const [fxReason, setFxReason] = useState('');

  // Transaction manual actions
  const [txReasons, setTxReasons] = useState<Record<string, string>>({});
  const [refundAmounts, setRefundAmounts] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchPaymentCenterOverview({
      range,
      country: filterCountry || undefined,
      currency: filterCurrency || undefined,
      gateway: filterGateway || undefined,
      plan: filterPlan || undefined,
      organizationId,
    });
    setStatusCode(res.status);
    if (res.ok && res.data) {
      setOverview(res.data);
      const drafts: Record<string, PaymentMethodConfigRecord> = {};
      for (const m of res.data.methods) drafts[m.id] = { ...m };
      setMethodDrafts(drafts);
    } else {
      setError(res.error || 'Acesso restrito ao Centro de Pagamentos.');
    }
    setLoading(false);
  }, [range, filterCountry, filterCurrency, filterGateway, filterPlan, organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTestConnectivity = async (providerCode: string, methodId?: string) => {
    setBusyId(`test-${methodId || providerCode}`);
    setError(null);
    setNotice(null);
    const res = await postPaymentCenterAction<{ result?: { ok: boolean; message: string; environment: string } }>({
      action: 'test_provider_connectivity',
      providerCode,
      methodId,
    });
    setBusyId(null);
    if (res.ok && res.data?.result) {
      const r = res.data.result;
      if (r.ok) setNotice(`[${providerCode}] ${r.message} (${r.environment})`);
      else setError(`[${providerCode}] ${r.message}`);
      await load();
    } else {
      setError(res.error || 'Falha ao testar conectividade.');
    }
  };

  const handleSaveMethod = async (m: PaymentMethodConfigRecord) => {
    const reason = (methodReasons[m.id] || '').trim();
    if (reason.length < 3) {
      setError('Indique um motivo (mín. 3 caracteres) para atualizar um método de pagamento.');
      return;
    }
    setBusyId(`method-${m.id}`);
    setError(null);
    setNotice(null);
    const res = await postPaymentCenterAction({
      action: 'upsert_payment_method',
      id: m.id,
      internalKey: m.internalKey,
      name: m.name,
      category: m.category,
      providerCode: m.providerCode,
      commercialEntityId: m.commercialEntityId,
      supportedCountries: m.supportedCountries,
      supportedCurrencies: m.supportedCurrencies,
      isAutomatic: m.isAutomatic,
      supportsOneTime: m.supportsOneTime,
      supportsRecurring: m.supportsRecurring,
      environment: m.environment,
      credentialsRef: m.credentialsRef,
      integrationStatus: m.integrationStatus,
      commercialEligibilityStatus: m.commercialEligibilityStatus,
      operationalStatus: m.operationalStatus,
      testsPassed: m.testsPassed,
      superadminAuthorized: m.superadminAuthorized,
      feePercent: Number(m.feePercent) || 0,
      feeFixed: Number(m.feeFixed) || 0,
      confirmationEta: m.confirmationEta,
      instructions: m.instructions,
      reason,
    });
    setBusyId(null);
    if (res.ok) {
      setNotice(`Método "${m.name}" atualizado e registado em auditoria.`);
      setMethodReasons((prev) => ({ ...prev, [m.id]: '' }));
      await load();
    } else {
      setError(res.error || 'Erro ao atualizar método de pagamento.');
    }
  };

  const handleCreateBankAccount = async () => {
    if (accReason.trim().length < 3) {
      setError('Indique um motivo obrigatório (mín. 3 caracteres).');
      return;
    }
    setBusyId('new-bank-account');
    setError(null);
    setNotice(null);
    const res = await postPaymentCenterAction({
      action: 'upsert_bank_account',
      providerCode: 'bank_transfer',
      accountName: accName.trim(),
      institutionName: accInstitution.trim(),
      accountHolder: accHolder.trim(),
      ownershipType: accOwnership,
      countryCode: accCountry.trim().toUpperCase(),
      currencyCode: accCurrency,
      iban: accIban.trim() || undefined,
      swiftOrBic: accSwift.trim(),
      allowedUsage: accOwnership === 'PERSONAL' ? 'internal_only' : accUsage,
      validationStatus: 'PENDING_VERIFICATION',
      operationalStatus: 'PENDING_VERIFICATION',
      isCheckoutEligible: accOwnership === 'BUSINESS' ? accEligible : false,
      confirmSettlementChange: accConfirmSettlement,
      reason: accReason.trim(),
    });
    setBusyId(null);
    if (res.ok) {
      setNotice('Conta registada com encriptação AES-256-GCM e auditoria.');
      setShowNewAccount(false);
      setAccName('');
      setAccInstitution('');
      setAccHolder('');
      setAccIban('');
      setAccSwift('');
      setAccEligible(false);
      setAccConfirmSettlement(false);
      setAccReason('');
      await load();
    } else {
      setError(res.error || 'Não foi possível registar a conta bancária.');
    }
  };

  const handleRevealAccount = async (bankAccountId: string) => {
    const reason = (revealReasons[bankAccountId] || '').trim();
    if (reason.length < 5) {
      setError('Justificação obrigatória (mín. 5 caracteres) para visualizar dados completos.');
      return;
    }
    setBusyId(`reveal-${bankAccountId}`);
    setError(null);
    const res = await postPaymentCenterAction<{ data?: Record<string, string> }>({
      action: 'reveal_bank_account',
      bankAccountId,
      reason,
    });
    setBusyId(null);
    if (res.ok && res.data?.data) {
      setRevealedByAccount((prev) => ({ ...prev, [bankAccountId]: res.data!.data! }));
      setRevealReasons((prev) => ({ ...prev, [bankAccountId]: '' }));
      setNotice('Acesso aos dados completos registado em auditoria.');
    } else {
      setError(res.error || 'Não foi possível desencriptar os dados desta conta.');
    }
  };

  const handleSaveFxRate = async () => {
    const parsedRate = Number(fxRate);
    if (!Number.isFinite(parsedRate) || parsedRate <= 0 || fxBase === fxQuote) {
      setError('Informe duas moedas diferentes e uma taxa positiva.');
      return;
    }
    if (fxReason.trim().length < 3) {
      setError('Informe o motivo da atualização cambial.');
      return;
    }
    setBusyId('save-fx');
    setError(null);
    const res = await postPaymentCenterAction({
      action: 'upsert_fx_rate',
      baseCurrency: fxBase,
      quoteCurrency: fxQuote,
      rate: parsedRate,
      reason: fxReason.trim(),
    });
    setBusyId(null);
    if (res.ok) {
      setNotice(`Taxa explícita ${fxBase}/${fxQuote} registada com auditoria.`);
      setFxRate('');
      setFxReason('');
      await load();
    } else {
      setError(res.error || 'Erro ao guardar taxa cambial.');
    }
  };

  const handleVerifyTransfer = async (txId: string, decision: 'approve' | 'reject') => {
    const reason = (txReasons[txId] || '').trim();
    if (reason.length < 3) {
      setError('Informe o motivo obrigatório antes de validar ou rejeitar a transferência.');
      return;
    }
    setBusyId(`tx-${txId}-${decision}`);
    setError(null);
    const res = await postPaymentCenterAction({
      action: 'verify_bank_transfer',
      transactionId: txId,
      decision,
      reason,
    });
    setBusyId(null);
    if (res.ok) {
      setNotice(
        decision === 'approve'
          ? 'Transferência validada manualmente e subscrição atualizada.'
          : 'Transferência rejeitada e registada em auditoria.',
      );
      setTxReasons((prev) => ({ ...prev, [txId]: '' }));
      await load();
    } else {
      setError(res.error || 'Erro ao processar transferência.');
    }
  };

  const handleRefund = async (txId: string) => {
    const amount = Number(refundAmounts[txId]);
    const reason = (txReasons[txId] || '').trim();
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Indique um valor de reembolso válido.');
      return;
    }
    if (reason.length < 5) {
      setError('Indique um motivo obrigatório (mín. 5 caracteres) para iniciar reembolso.');
      return;
    }
    setBusyId(`refund-${txId}`);
    setError(null);
    const res = await postPaymentCenterAction({
      action: 'initiate_refund',
      transactionId: txId,
      amount,
      reason,
    });
    setBusyId(null);
    if (res.ok) {
      setNotice('Reembolso registado e enviado ao adaptador (se suportado).');
      setTxReasons((prev) => ({ ...prev, [txId]: '' }));
      setRefundAmounts((prev) => ({ ...prev, [txId]: '' }));
      await load();
    } else {
      setError(res.error || 'Erro ao processar reembolso.');
    }
  };

  if (statusCode === 403 && !loading) {
    return (
      <div
        role="alert"
        className="flex items-start gap-3 rounded-2xl border border-[#C2410C]/40 bg-[#FDEADF] p-6 text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]"
      >
        <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
        <div>
          <h2 className="font-display text-base font-bold">
            Acesso restrito ao Centro de Pagamentos (HTTP 403)
          </h2>
          <p className="mt-1 text-xs">
            {error || 'Exclusivo para Super Admins verificados no servidor.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 text-[#6a381f] dark:text-[#ffffb3]">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
        <div>
          <h2 className="font-display flex items-center gap-2 text-lg font-extrabold">
            <CreditCard className="h-5 w-5" aria-hidden="true" />
            <span>ABIZMAR PAYMENT CENTER</span>
          </h2>
          <p className="text-xs opacity-75">
            Gestão central de gateways, contas de recebimento, entidades comerciais, moedas, reembolsos e webhooks assinados.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {overview && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[10px] font-bold uppercase ${
                overview.encryptionConfigured
                  ? 'bg-[#E2F4EC] text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]'
                  : 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#3A2F16] dark:text-[#FCD34D]'
              }`}
            >
              <Lock className="h-3 w-3" aria-hidden="true" />
              {overview.encryptionConfigured
                ? 'AES-256-GCM ativo'
                : 'Chave encriptação pendente'}
            </span>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-3 text-xs font-bold hover:bg-[#eae88e] disabled:opacity-60 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
        </div>
      </header>

      {/* Sub-navigation */}
      <nav
        aria-label="Secções do Centro de Pagamentos"
        className="flex flex-wrap gap-2"
      >
        {[
          { id: 'overview' as PaymentTab, label: 'Visão Geral & Receita', icon: Activity },
          { id: 'methods' as PaymentTab, label: 'Gateways & Métodos', icon: ShieldCheck },
          { id: 'accounts' as PaymentTab, label: 'Contas de Recebimento', icon: Landmark },
          { id: 'entities' as PaymentTab, label: 'Entidades & Moedas', icon: Globe },
          { id: 'transactions' as PaymentTab, label: 'Transações & Reembolsos', icon: Wallet },
          { id: 'webhooks' as PaymentTab, label: 'Webhooks & Auditoria', icon: Webhook },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition-colors ${
                active
                  ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                  : 'border border-[#6a381f]/20 bg-[#ffffb3] hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#24140b]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {overview?.warning && (
        <div className="rounded-xl border border-[#6a381f]/25 bg-[#f4f49e]/80 px-4 py-2.5 text-xs font-medium dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
          {overview.warning}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#C2410C]/40 bg-[#FDEADF] px-4 py-2.5 text-xs font-semibold text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]"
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

      {loading && !overview ? (
        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-8 text-center text-xs font-semibold dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          A carregar Centro de Pagamentos...
        </div>
      ) : !overview ? null : (
        <>
          {/* TAB 1: OVERVIEW & REVENUE */}
          {tab === 'overview' && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2 rounded-xl border border-[#6a381f]/15 bg-[#ffffb3] p-3 text-xs dark:border-[#ffffb3]/15 dark:bg-[#24140b]">
                <select
                  value={range}
                  onChange={(e) => setRange(e.target.value)}
                  className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/50 px-2.5 py-1.5 font-semibold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                >
                  <option value="7d">Últimos 7 dias</option>
                  <option value="30d">Últimos 30 dias</option>
                  <option value="90d">Últimos 90 dias</option>
                  <option value="365d">Últimos 12 meses</option>
                  <option value="all">Todo o histórico</option>
                </select>
                <select
                  value={filterCurrency}
                  onChange={(e) => setFilterCurrency(e.target.value)}
                  className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/50 px-2.5 py-1.5 font-semibold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                >
                  <option value="">Todas as moedas</option>
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="País (ex: AO, PT)"
                  value={filterCountry}
                  onChange={(e) => setFilterCountry(e.target.value.toUpperCase().slice(0, 2))}
                  className="w-32 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/50 px-2.5 py-1.5 font-semibold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                />
                <select
                  value={filterGateway}
                  onChange={(e) => setFilterGateway(e.target.value)}
                  className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/50 px-2.5 py-1.5 font-semibold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                >
                  <option value="">Todos os gateways</option>
                  {overview.providers.map((p) => (
                    <option key={p.code} value={p.code}>{p.displayName}</option>
                  ))}
                </select>
                <select
                  value={filterPlan}
                  onChange={(e) => setFilterPlan(e.target.value)}
                  className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/50 px-2.5 py-1.5 font-semibold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                >
                  <option value="">Todos os planos</option>
                  <option value="PRO">PRO</option>
                  <option value="ADVANCED">ADVANCED</option>
                </select>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  { label: 'Subscrições Ativas', value: overview.totals.activeSubscriptions },
                  { label: 'Em Período Experimental', value: overview.totals.trialingSubscriptions },
                  { label: 'Pagamentos Pendentes', value: overview.totals.pendingPayments },
                  { label: 'Conversão Trial → Paga', value: `${overview.totals.conversionRatePercent}%` },
                  { label: 'Pagamentos Falhados', value: overview.totals.failedPayments },
                  { label: 'Reembolsados', value: overview.totals.refundedPayments },
                  { label: 'Expiradas', value: overview.totals.expiredSubscriptions },
                  { label: 'Canceladas', value: overview.totals.cancelledSubscriptions },
                ].map((k) => (
                  <div
                    key={k.label}
                    className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                  >
                    <p className="text-[11px] font-semibold uppercase opacity-70">{k.label}</p>
                    <p className="font-mono-num mt-1 text-2xl font-extrabold">{k.value}</p>
                  </div>
                ))}
              </div>

              <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                <h3 className="font-display mb-1 text-sm font-extrabold">
                  Receita e MRR/ARR separados por moeda
                </h3>
                <p className="mb-3 text-[11px] opacity-70">
                  Moedas diferentes nunca são somadas silenciosamente sem taxa de câmbio registada.
                </p>
                {overview.byCurrency.length === 0 ? (
                  <p className="text-xs opacity-70">Sem movimentos financeiros no filtro selecionado.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[680px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#6a381f]/15 text-[10px] font-bold uppercase opacity-70 dark:border-[#ffffb3]/15">
                          <th className="py-2 pr-3">Moeda</th>
                          <th className="py-2 pr-3">Bruto Recebido</th>
                          <th className="py-2 pr-3">Taxas</th>
                          <th className="py-2 pr-3">Líquido</th>
                          <th className="py-2 pr-3">Reembolsos</th>
                          <th className="py-2 pr-3">MRR</th>
                          <th className="py-2 pr-3">ARR</th>
                          <th className="py-2">Pagos / Pend. / Falh.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#6a381f]/10 font-mono-num dark:divide-[#ffffb3]/10">
                        {overview.byCurrency.map((b) => (
                          <tr key={b.currencyCode}>
                            <td className="py-2 pr-3 font-extrabold">{b.currencyCode}</td>
                            <td className="py-2 pr-3">{formatBillingMoney(b.grossReceived, b.currencyCode, true)}</td>
                            <td className="py-2 pr-3">{formatBillingMoney(b.feesTotal, b.currencyCode, true)}</td>
                            <td className="py-2 pr-3 font-bold">{formatBillingMoney(b.netReceived, b.currencyCode, true)}</td>
                            <td className="py-2 pr-3">{formatBillingMoney(b.refundsTotal, b.currencyCode, true)}</td>
                            <td className="py-2 pr-3">{formatBillingMoney(b.mrr, b.currencyCode, true)}</td>
                            <td className="py-2 pr-3">{formatBillingMoney(b.arr, b.currencyCode, true)}</td>
                            <td className="py-2">{b.paidCount} / {b.pendingCount} / {b.failedCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 2: GATEWAYS & METHODS */}
          {tab === 'methods' && (
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {overview.providers.map((p) => (
                  <article
                    key={p.code}
                    className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-extrabold">{p.displayName}</p>
                        <p className="text-[10px] font-bold uppercase opacity-65">{p.category}</p>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeClass(
                          p.runtimeConfigured ? 'ACTIVE' : 'PENDING_VERIFICATION',
                        )}`}
                      >
                        {p.runtimeConfigured ? p.detectedEnvironment : 'Pendente env'}
                      </span>
                    </div>
                    <p className="mt-2 text-[11px] opacity-80">{p.documentationNote}</p>
                    <p className="mt-1 font-mono-num text-[10px] opacity-65">{p.envKeysHint}</p>
                    <button
                      type="button"
                      disabled={busyId === `test-${p.code}`}
                      onClick={() => void handleTestConnectivity(p.code)}
                      className="mt-3 inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-3 text-[11px] font-bold hover:bg-[#eae88e] disabled:opacity-50 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    >
                      <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Testar conectividade</span>
                    </button>
                  </article>
                ))}
              </div>

              <div className="space-y-3">
                {overview.methods.map((orig) => {
                  const m = methodDrafts[orig.id] || orig;
                  const updateField = <K extends keyof PaymentMethodConfigRecord>(
                    key: K,
                    val: PaymentMethodConfigRecord[K],
                  ) => {
                    setMethodDrafts((prev) => ({
                      ...prev,
                      [orig.id]: { ...(prev[orig.id] || orig), [key]: val },
                    }));
                  };

                  return (
                    <article
                      key={orig.id}
                      className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#6a381f]/15 pb-3 dark:border-[#ffffb3]/15">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-display text-sm font-extrabold">{m.name}</h4>
                            <span className="text-[10px] font-bold uppercase opacity-65">
                              {m.providerCode} · {m.supportedCurrencies.join(', ')}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                orig.checkoutEligible
                                  ? 'bg-[#E2F4EC] text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]'
                                  : 'bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]'
                              }`}
                            >
                              {orig.checkoutEligible ? 'Elegível no checkout' : 'Bloqueado no checkout'}
                            </span>
                          </div>
                          {orig.lastError && (
                            <p className="mt-1 text-[11px] font-semibold text-[#9A3412] dark:text-[#FED7AA]">
                              Último erro: {orig.lastError}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={busyId === `test-${orig.id}`}
                          onClick={() => void handleTestConnectivity(m.providerCode, orig.id)}
                          className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-lg border border-[#6a381f]/25 px-2.5 text-[11px] font-bold hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:hover:bg-[#1a0e08]"
                        >
                          <RefreshCw className="h-3 w-3" aria-hidden="true" />
                          <span>Testar</span>
                        </button>
                      </div>

                      <div className="mt-3 grid gap-2.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
                        <label className="space-y-1">
                          <span className="text-[10px] font-bold uppercase opacity-70">Estado de Integração</span>
                          <select
                            value={m.integrationStatus}
                            onChange={(e) => updateField('integrationStatus', e.target.value as PaymentLifecycleState)}
                            className="w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/45 px-2 py-1.5 font-semibold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                          >
                            {LIFECYCLE_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] font-bold uppercase opacity-70">Elegibilidade Comercial</span>
                          <select
                            value={m.commercialEligibilityStatus}
                            onChange={(e) => updateField('commercialEligibilityStatus', e.target.value as PaymentLifecycleState)}
                            className="w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/45 px-2 py-1.5 font-semibold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                          >
                            {LIFECYCLE_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] font-bold uppercase opacity-70">Estado Operacional</span>
                          <select
                            value={m.operationalStatus}
                            onChange={(e) => updateField('operationalStatus', e.target.value as PaymentLifecycleState)}
                            className="w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/45 px-2 py-1.5 font-semibold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                          >
                            {LIFECYCLE_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] font-bold uppercase opacity-70">Ambiente</span>
                          <select
                            value={m.environment}
                            onChange={(e) => updateField('environment', e.target.value as PaymentEnvironment)}
                            className="w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/45 px-2 py-1.5 font-semibold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                          >
                            <option value="TEST">TEST</option>
                            <option value="LIVE">LIVE</option>
                          </select>
                        </label>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="flex flex-wrap items-center gap-4">
                          <label className="inline-flex items-center gap-1.5 font-semibold">
                            <input
                              type="checkbox"
                              checked={m.testsPassed}
                              onChange={(e) => updateField('testsPassed', e.target.checked)}
                            />
                            <span>Testes aprovados</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 font-semibold">
                            <input
                              type="checkbox"
                              checked={m.superadminAuthorized}
                              onChange={(e) => updateField('superadminAuthorized', e.target.checked)}
                            />
                            <span>Autorizado pelo Super Admin</span>
                          </label>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            placeholder="Motivo obrigatório (auditoria)..."
                            value={methodReasons[orig.id] || ''}
                            onChange={(e) =>
                              setMethodReasons((prev) => ({ ...prev, [orig.id]: e.target.value }))
                            }
                            className="min-h-[34px] w-60 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/45 px-2.5 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                          />
                          <button
                            type="button"
                            disabled={busyId === `method-${orig.id}`}
                            onClick={() => void handleSaveMethod(m)}
                            className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3.5 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f]"
                          >
                            <Save className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Guardar</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: BANK ACCOUNTS & EXPENSE INSTRUMENTS */}
          {tab === 'accounts' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#6a381f]/20 bg-[#f4f49e]/70 p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Contas <strong>PERSONAL</strong> nunca podem ser liquidação empresarial nem expostas no checkout. Dados sensíveis são encriptados com AES-256-GCM no servidor.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewAccount((v) => !v)}
                  className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3.5 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Registar conta</span>
                </button>
              </div>

              {showNewAccount && (
                <section className="space-y-3 rounded-xl border border-[#6a381f]/25 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
                  <h3 className="font-display text-sm font-extrabold">Nova Conta de Recebimento / Registo Interno</h3>
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    <input placeholder="Nome interno da conta" value={accName} onChange={(e) => setAccName(e.target.value)} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 py-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
                    <input placeholder="Banco / Instituição" value={accInstitution} onChange={(e) => setAccInstitution(e.target.value)} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 py-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
                    <input placeholder="Titular" value={accHolder} onChange={(e) => setAccHolder(e.target.value)} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 py-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
                    <select value={accOwnership} onChange={(e) => {
                      const next = e.target.value as BankAccountOwnershipType;
                      setAccOwnership(next);
                      if (next === 'PERSONAL') {
                        setAccUsage('internal_only');
                        setAccEligible(false);
                      }
                    }} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 py-2 font-bold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
                      <option value="BUSINESS">BUSINESS (Empresarial)</option>
                      <option value="PERSONAL">PERSONAL (Uso interno apenas)</option>
                    </select>
                    <select value={accCurrency} onChange={(e) => setAccCurrency(e.target.value as SupportedBillingCurrency)} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 py-2 font-bold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
                      {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <input placeholder="País (ex: AO, PT)" value={accCountry} onChange={(e) => setAccCountry(e.target.value.toUpperCase().slice(0, 2))} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 py-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
                    <input placeholder="IBAN / Nº Conta (encriptado)" value={accIban} onChange={(e) => setAccIban(e.target.value)} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 py-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
                    <input placeholder="SWIFT / BIC" value={accSwift} onChange={(e) => setAccSwift(e.target.value)} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 py-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
                    <input placeholder="Motivo obrigatório (auditoria)" value={accReason} onChange={(e) => setAccReason(e.target.value)} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 py-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
                  </div>
                  {accOwnership === 'BUSINESS' && (
                    <div className="flex flex-wrap gap-4 pt-1 font-semibold">
                      <label className="inline-flex items-center gap-1.5">
                        <input type="checkbox" checked={accEligible} onChange={(e) => setAccEligible(e.target.checked)} />
                        <span>Marcar como elegível para checkout (exige verificação)</span>
                      </label>
                      {accEligible && (
                        <label className="inline-flex items-center gap-1.5 text-[#9A3412] dark:text-[#FED7AA]">
                          <input type="checkbox" checked={accConfirmSettlement} onChange={(e) => setAccConfirmSettlement(e.target.checked)} />
                          <span>Confirmo alteração de conta de liquidação</span>
                        </label>
                      )}
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setShowNewAccount(false)} className="rounded-lg border border-[#6a381f]/25 px-3 py-2 font-bold">Cancelar</button>
                    <button type="button" disabled={busyId === 'new-bank-account'} onClick={() => void handleCreateBankAccount()} className="rounded-lg bg-[#6a381f] px-4 py-2 font-bold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">Guardar conta</button>
                  </div>
                </section>
              )}

              <div className="grid gap-3 md:grid-cols-2">
                {overview.bankAccounts.length === 0 ? (
                  <p className="rounded-xl border border-[#6a381f]/15 bg-[#ffffb3] p-4 text-xs opacity-70 dark:border-[#ffffb3]/15 dark:bg-[#24140b]">
                    Nenhuma conta registada no Centro de Pagamentos ainda.
                  </p>
                ) : (
                  overview.bankAccounts.map((acc) => {
                    const revealed = revealedByAccount[acc.id];
                    return (
                      <article key={acc.id} className="space-y-2 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="font-display text-sm font-extrabold">{acc.accountName}</p>
                            <p className="opacity-75">{acc.institutionName} · {acc.currencyCode} ({acc.countryCode})</p>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${acc.ownershipType === 'PERSONAL' ? 'bg-[#FDEADF] text-[#9A3412]' : 'bg-[#E2F4EC] text-[#166534]'}`}>
                              {acc.ownershipType}
                            </span>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeClass(acc.validationStatus)}`}>
                              {acc.validationStatus}
                            </span>
                          </div>
                        </div>
                        <p><strong>Titular:</strong> {acc.accountHolder}</p>
                        <p className="font-mono-num">
                          <strong>Identificador:</strong> {acc.maskedIdentifier || 'Sem dados sensíveis'}
                        </p>
                        {revealed && (
                          <div className="rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/65 p-2.5 font-mono-num text-[11px] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                            {Object.entries(revealed).map(([k, v]) => (
                              <p key={k}><strong>{k}:</strong> {v}</p>
                            ))}
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedByAccount((prev) => {
                                  const next = { ...prev };
                                  delete next[acc.id];
                                  return next;
                                })
                              }
                              className="mt-1 inline-flex cursor-pointer items-center gap-1 font-bold underline"
                            >
                              <EyeOff className="h-3 w-3" /> Ocultar
                            </button>
                          </div>
                        )}
                        {acc.hasEncryptedPayload && !revealed && (
                          <div className="flex gap-2 pt-1">
                            <input
                              placeholder="Justificação para revelar (mín. 5 car.)"
                              value={revealReasons[acc.id] || ''}
                              onChange={(e) => setRevealReasons((prev) => ({ ...prev, [acc.id]: e.target.value }))}
                              className="flex-1 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-2.5 py-1.5 text-[11px] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                            />
                            <button
                              type="button"
                              disabled={busyId === `reveal-${acc.id}`}
                              onClick={() => void handleRevealAccount(acc.id)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#6a381f]/30 px-2.5 py-1.5 text-[11px] font-bold hover:bg-[#f4f49e] dark:border-[#ffffb3]/30 dark:hover:bg-[#1a0e08]"
                            >
                              <Eye className="h-3 w-3" /> Revelar
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* TAB 4: ENTITIES & CURRENCIES */}
          {tab === 'entities' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <section className="space-y-3 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                <h3 className="font-display flex items-center gap-2 text-sm font-extrabold">
                  <Building2 className="h-4 w-4" aria-hidden="true" />
                  <span>Entidades Comerciais</span>
                </h3>
                {overview.entities.map((ent) => (
                  <div key={ent.id} className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/50 p-3 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold">{ent.legalName}</p>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeClass(ent.verificationStatus)}`}>
                        {ent.verificationStatus}
                      </span>
                    </div>
                    <p className="mt-1 opacity-75">
                      Código: {ent.code} · País: {ent.countryCode} · Moedas: {ent.allowedCurrencies.join(', ')}
                    </p>
                  </div>
                ))}
              </section>

              <section className="space-y-3 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                <h3 className="font-display flex items-center gap-2 text-sm font-extrabold">
                  <Globe className="h-4 w-4" aria-hidden="true" />
                  <span>Moedas &amp; Taxas de Câmbio Explícitas</span>
                </h3>
                <div className="flex flex-wrap gap-2">
                  {overview.currencies.map((c) => (
                    <span key={c.code} className="rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/55 px-2.5 py-1 font-bold dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                      {c.code} ({c.symbol})
                    </span>
                  ))}
                </div>
                <div className="grid gap-2 pt-2 sm:grid-cols-2">
                  <select value={fxBase} onChange={(e) => setFxBase(e.target.value as SupportedBillingCurrency)} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/45 px-2.5 py-1.5 font-bold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
                    {CURRENCIES.map((c) => <option key={c} value={c}>Base: {c}</option>)}
                  </select>
                  <select value={fxQuote} onChange={(e) => setFxQuote(e.target.value as SupportedBillingCurrency)} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/45 px-2.5 py-1.5 font-bold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
                    {CURRENCIES.map((c) => <option key={c} value={c}>Cotação: {c}</option>)}
                  </select>
                  <input type="number" step="0.0001" placeholder="Taxa (ex: 912.50)" value={fxRate} onChange={(e) => setFxRate(e.target.value)} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/45 px-2.5 py-1.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
                  <input placeholder="Motivo (auditoria)" value={fxReason} onChange={(e) => setFxReason(e.target.value)} className="rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/45 px-2.5 py-1.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
                </div>
                <button
                  type="button"
                  disabled={busyId === 'save-fx'}
                  onClick={() => void handleSaveFxRate()}
                  className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3.5 font-bold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Registar taxa</span>
                </button>
              </section>
            </div>
          )}

          {/* TAB 5: TRANSACTIONS & REFUNDS */}
          {tab === 'transactions' && (
            <section className="space-y-3 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <h3 className="font-display text-sm font-extrabold">Transações, Validação Manual &amp; Reembolsos</h3>
              {overview.transactions.length === 0 ? (
                <p className="opacity-70">Sem transações registadas até ao momento.</p>
              ) : (
                <div className="space-y-2.5">
                  {overview.transactions.map((tx) => (
                    <article key={tx.id} className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/45 p-3 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-bold">
                            {tx.organizationName} · <span className="uppercase">{tx.provider}</span> ·{' '}
                            <span className="font-mono-num">{tx.referenceCode}</span>
                          </p>
                          <p className="text-[11px] opacity-75">
                            {new Date(tx.createdAt).toLocaleString('pt-PT')}
                            {tx.countryCode ? ` · ${tx.countryCode}` : ''}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-mono-num font-extrabold">
                            {formatBillingMoney(tx.grossAmount, tx.currencyCode, true)}
                          </p>
                          <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeClass(tx.lifecycleStatus)}`}>
                            {tx.lifecycleStatus}
                          </span>
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <input
                          placeholder="Motivo obrigatório (mín. 3–5 car.)"
                          value={txReasons[tx.id] || ''}
                          onChange={(e) => setTxReasons((prev) => ({ ...prev, [tx.id]: e.target.value }))}
                          className="min-h-[32px] min-w-[200px] flex-1 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 text-[11px] dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
                        />
                        {tx.provider === 'bank_transfer' &&
                          (tx.lifecycleStatus === 'PENDING' || tx.lifecycleStatus === 'UNDER_REVIEW') && (
                            <>
                              <button
                                type="button"
                                disabled={Boolean(busyId)}
                                onClick={() => void handleVerifyTransfer(tx.id, 'approve')}
                                className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg bg-[#166534] px-3 text-[11px] font-bold text-white"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" /> Aprovar
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(busyId)}
                                onClick={() => void handleVerifyTransfer(tx.id, 'reject')}
                                className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg bg-[#9A3412] px-3 text-[11px] font-bold text-white"
                              >
                                <XCircle className="h-3.5 w-3.5" /> Rejeitar
                              </button>
                            </>
                          )}
                        {tx.lifecycleStatus === 'PAID' && (
                          <>
                            <input
                              type="number"
                              step="0.01"
                              placeholder="Valor reembolso"
                              value={refundAmounts[tx.id] || ''}
                              onChange={(e) => setRefundAmounts((prev) => ({ ...prev, [tx.id]: e.target.value }))}
                              className="min-h-[32px] w-28 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2 text-[11px] dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
                            />
                            <button
                              type="button"
                              disabled={Boolean(busyId)}
                              onClick={() => void handleRefund(tx.id)}
                              className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-[#9A3412]/40 px-3 text-[11px] font-bold text-[#9A3412] hover:bg-[#FDEADF] dark:text-[#FED7AA]"
                            >
                              <RotateCcw className="h-3.5 w-3.5" /> Reembolsar
                            </button>
                          </>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* TAB 6: WEBHOOKS & AUDIT LOGS */}
          {tab === 'webhooks' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <section className="space-y-2.5 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                <h3 className="font-display flex items-center gap-2 text-sm font-extrabold">
                  <Webhook className="h-4 w-4" aria-hidden="true" />
                  <span>Eventos de Webhook</span>
                </h3>
                {overview.webhookEvents.length === 0 ? (
                  <p className="opacity-70">Sem eventos de webhook recebidos ainda.</p>
                ) : (
                  <div className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
                    {overview.webhookEvents.map((ev) => (
                      <div key={ev.id} className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/45 p-2.5 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold uppercase">{ev.providerCode} · {ev.eventType}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeClass(ev.processingStatus)}`}>
                            {ev.processingStatus}
                          </span>
                        </div>
                        <p className="font-mono-num text-[10px] opacity-70">
                          {ev.externalEventId} · Assinatura: {ev.signatureValid ? 'Válida' : 'Inválida'}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="space-y-2.5 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                <h3 className="font-display flex items-center gap-2 text-sm font-extrabold">
                  <History className="h-4 w-4" aria-hidden="true" />
                  <span>Auditoria Imutável</span>
                </h3>
                {overview.auditLogs.length === 0 ? (
                  <p className="opacity-70">Sem ações auditadas registadas ainda.</p>
                ) : (
                  <div className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
                    {overview.auditLogs.map((log) => (
                      <div key={log.id} className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/45 p-2.5 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
                        <p className="font-bold">{log.action} · {log.targetType}</p>
                        <p className="opacity-85">Motivo: {log.reason}</p>
                        <p className="font-mono-num text-[10px] opacity-65">
                          {new Date(log.createdAt).toLocaleString('pt-PT')}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
