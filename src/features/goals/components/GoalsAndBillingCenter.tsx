import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Bell,
  Bot,
  Building2,
  CheckCircle2,
  Coins,
  Download,
  FileSpreadsheet,
  History,
  Plus,
  Receipt,
  RefreshCw,
  Target,
  TrendingUp,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AuthUser, CrmSettings } from '../../../types/crm';
import type {
  CommercialRevenue,
  CommissionRule,
  GoalAlertPreference,
  GoalHistoryEntry,
  GoalPeriodicity,
  GoalScopeType,
  RevenuePaymentStatus,
  SalesGoal,
} from '../../../types/goals';
import { formatCurrency } from '../../../utils/crmHelpers';
import {
  CURRENCY_OPTIONS,
  convertCurrencyValue,
  currencySymbolToIso,
  fetchLiveExchangeRates,
  getConversionRate,
  loadCachedExchangeRates,
  type ExchangeRatesSnapshot,
} from '../../../utils/currencyConverter';
import {
  fetchGoalHistory,
  fetchGoalsState,
  postGoalsAction,
  requestAiGoalsForecastAnalysis,
  saveGoalAlertPreferences,
  type GoalsStateResponse,
} from '../services/goalsClient';
import {
  buildReportDataset,
  exportReportToExcel,
  exportReportToPdf,
} from '../utils/reportExporter';

type GoalsSection =
  | 'overview'
  | 'financial_goals'
  | 'commercial_goals'
  | 'units'
  | 'teams'
  | 'individual'
  | 'billing'
  | 'commissions'
  | 'forecast'
  | 'history';

interface GoalsAndBillingCenterProps {
  authUser: AuthUser;
  organizationId?: string;
  settings: CrmSettings;
  exchangeRates?: ExchangeRatesSnapshot;
  refreshingRates?: boolean;
  onRefreshRates?: () => void;
}

const PAYMENT_STATUS_LABELS: Record<RevenuePaymentStatus, string> = {
  opportunity: 'Oportunidade',
  closed: 'Venda Fechada',
  invoiced: 'Emitido Comercial',
  partial: 'Recebido Parcial',
  paid: 'Recebido',
  pending: 'Pendente',
  overdue: 'Vencido',
  cancelled: 'Cancelado',
  refunded: 'Estornado',
};

const PERIODICITY_LABELS: Record<GoalPeriodicity, string> = {
  daily: 'Diária',
  weekly: 'Semanal',
  monthly: 'Mensal',
  quarterly: 'Trimestral',
  annual: 'Anual',
  custom: 'Personalizado',
};

export function GoalsAndBillingCenter({
  authUser,
  organizationId,
  settings,
  exchangeRates: externalExchangeRates,
  refreshingRates: externalRefreshingRates,
  onRefreshRates,
}: GoalsAndBillingCenterProps) {
  const now = new Date();
  const defaultStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const defaultEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().slice(0, 10);
  const defaultCurrencyIso = currencySymbolToIso(settings.currencySymbol);

  const [section, setSection] = useState<GoalsSection>('overview');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [state, setState] = useState<GoalsStateResponse | null>(null);
  const [history, setHistory] = useState<GoalHistoryEntry[]>([]);

  // Real-time FX rates (synced from App or fetched locally)
  const [localRates, setLocalRates] = useState<ExchangeRatesSnapshot>(() =>
    externalExchangeRates || loadCachedExchangeRates(),
  );
  const [localRefreshingFx, setLocalRefreshingFx] = useState(false);
  const [fxConversionNote, setFxConversionNote] = useState<string | null>(null);

  const activeRates = externalExchangeRates || localRates;
  const isRefreshingFx = Boolean(externalRefreshingRates || localRefreshingFx);

  const refreshFxRates = useCallback(async () => {
    if (onRefreshRates) {
      onRefreshRates();
    }
    setLocalRefreshingFx(true);
    try {
      const live = await fetchLiveExchangeRates();
      setLocalRates(live);
      return live;
    } finally {
      setLocalRefreshingFx(false);
    }
  }, [onRefreshRates]);

  useEffect(() => {
    if (externalExchangeRates) {
      setLocalRates(externalExchangeRates);
    }
  }, [externalExchangeRates]);

  useEffect(() => {
    if (Date.now() - activeRates.updatedAt > 5 * 60_000 || activeRates.source !== 'live') {
      void refreshFxRates();
    }
  }, []);

  // Filters
  const [periodStart, setPeriodStart] = useState(defaultStart);
  const [periodEnd, setPeriodEnd] = useState(defaultEnd);
  const [companyId, setCompanyId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [sellerUserId, setSellerUserId] = useState('');

  // Modals
  const [goalModal, setGoalModal] = useState<Partial<SalesGoal> | null>(null);
  const [revModal, setRevModal] = useState<Partial<CommercialRevenue> | null>(null);
  const [ruleModal, setRuleModal] = useState<Partial<CommissionRule> | null>(null);

  const handleRevCurrencyChange = async (nextIsoRaw: string) => {
    if (!revModal) return;
    const prevIso = currencySymbolToIso(revModal.currencyCode || defaultCurrencyIso);
    const nextIso = currencySymbolToIso(nextIsoRaw);
    if (prevIso === nextIso) return;

    let rates = activeRates;
    if (Date.now() - rates.updatedAt > 60_000 || rates.source !== 'live') {
      rates = await refreshFxRates();
    }

    const rate = getConversionRate(prevIso, nextIso, rates);
    setRevModal((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        currencyCode: nextIso,
        opportunityAmount:
          convertCurrencyValue(Number(prev.opportunityAmount || 0), prevIso, nextIso, rates) ?? 0,
        closedAmount:
          convertCurrencyValue(Number(prev.closedAmount || 0), prevIso, nextIso, rates) ?? 0,
        invoicedAmount:
          convertCurrencyValue(Number(prev.invoicedAmount || 0), prevIso, nextIso, rates) ?? 0,
        receivedAmount:
          convertCurrencyValue(Number(prev.receivedAmount || 0), prevIso, nextIso, rates) ?? 0,
        pendingAmount:
          convertCurrencyValue(Number(prev.pendingAmount || 0), prevIso, nextIso, rates) ?? 0,
      };
    });
    setFxConversionNote(
      `Convertido em tempo real: 1 ${prevIso} = ${rate.toFixed(4)} ${nextIso} (${rates.providerName}).`,
    );
  };

  const handleGoalCurrencyChange = async (nextIsoRaw: string) => {
    if (!goalModal) return;
    const prevIso = currencySymbolToIso(goalModal.currencyCode || defaultCurrencyIso);
    const nextIso = currencySymbolToIso(nextIsoRaw);
    if (prevIso === nextIso) return;

    let rates = activeRates;
    if (Date.now() - rates.updatedAt > 60_000 || rates.source !== 'live') {
      rates = await refreshFxRates();
    }

    const rate = getConversionRate(prevIso, nextIso, rates);
    setGoalModal((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        currencyCode: nextIso,
        targetAmount:
          convertCurrencyValue(Number(prev.targetAmount || 0), prevIso, nextIso, rates) ?? 0,
      };
    });
    setFxConversionNote(
      `Convertido em tempo real: 1 ${prevIso} = ${rate.toFixed(4)} ${nextIso} (${rates.providerName}).`,
    );
  };

  const handleRuleCurrencyChange = async (nextIsoRaw: string) => {
    if (!ruleModal) return;
    const prevIso = currencySymbolToIso(ruleModal.currencyCode || defaultCurrencyIso);
    const nextIso = currencySymbolToIso(nextIsoRaw);
    if (prevIso === nextIso) return;

    let rates = activeRates;
    if (Date.now() - rates.updatedAt > 60_000 || rates.source !== 'live') {
      rates = await refreshFxRates();
    }

    setRuleModal((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        currencyCode: nextIso,
        fixedAmount:
          convertCurrencyValue(Number(prev.fixedAmount || 0), prevIso, nextIso, rates) ?? 0,
      };
    });
  };

  // Alert preferences draft
  const [prefsDraft, setPrefsDraft] = useState<Partial<GoalAlertPreference>>({
    nearGoalThresholdPct: 80,
    atRiskThresholdPct: 50,
    daysBeforeEndAlert: 7,
  });

  // AI Forecast live note
  const [aiLoading, setAiLoading] = useState(false);
  const [aiReply, setAiReply] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!organizationId) return;
    setLoading(true);
    try {
      const [res, hist] = await Promise.all([
        fetchGoalsState({
          organizationId,
          userId: authUser.id,
          filter: { periodStart, periodEnd, companyId, branchId, departmentId, teamId, sellerUserId },
        }),
        fetchGoalHistory(organizationId),
      ]);
      if (res.ok && res.data) {
        setState(res.data);
        if (res.data.preferences) setPrefsDraft(res.data.preferences);
      } else {
        setFeedback({ type: 'err', msg: res.error || 'Erro ao carregar Metas e Faturamento.' });
      }
      setHistory(hist);
    } finally {
      setLoading(false);
    }
  }, [organizationId, authUser.id, periodStart, periodEnd, companyId, branchId, departmentId, teamId, sellerUserId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const memberNames = useMemo(
    () => new Map((state?.members || []).map((m) => [m.userId, m.displayName])),
    [state?.members],
  );
  const branchNames = useMemo(
    () => new Map((state?.branches || []).map((b) => [b.id, b.name])),
    [state?.branches],
  );

  const financialGoals = useMemo(
    () => (state?.goals || []).filter((g) => g.goalKind === 'financial' && !g.archivedAt),
    [state?.goals],
  );
  const commercialGoals = useMemo(
    () => (state?.goals || []).filter((g) => g.goalKind === 'commercial' && !g.archivedAt),
    [state?.goals],
  );

  const chartData = useMemo(() => {
    const m = state?.metrics;
    if (!m) return [];
    return [
      { nome: 'Meta Total', valor: m.totalGoalAmount },
      { nome: 'Oportunidades', valor: m.opportunityPipelineAmount },
      { nome: 'Fechado', valor: m.realizedRevenue },
      { nome: 'Emitido Com.', valor: m.invoicedCommercialAmount },
      { nome: 'Recebido', valor: m.receivedRevenue },
      { nome: 'Pendente', valor: m.pendingRevenue },
      { nome: 'Vencido', valor: m.overdueRevenue },
    ];
  }, [state?.metrics]);

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organizationId || !goalModal) return;
    setSaving(true);
    setFeedback(null);
    const res = await postGoalsAction({
      action: 'upsert_goal',
      organizationId,
      goal: {
        id: goalModal.id,
        name: goalModal.name || '',
        description: goalModal.description || '',
        goalKind: goalModal.goalKind || 'financial',
        scopeType: (goalModal.scopeType || 'organization') as GoalScopeType,
        companyId: goalModal.companyId || null,
        branchId: goalModal.branchId || null,
        departmentId: goalModal.departmentId || null,
        teamId: goalModal.teamId || null,
        ownerUserId: goalModal.ownerUserId || null,
        targetAmount: Number(goalModal.targetAmount || 0),
        targetDealsCount:
          goalModal.targetDealsCount !== undefined && goalModal.targetDealsCount !== null
            ? Number(goalModal.targetDealsCount)
            : null,
        currencyCode: goalModal.currencyCode || 'AOA',
        periodicity: goalModal.periodicity || 'monthly',
        startDate: goalModal.startDate || defaultStart,
        endDate: goalModal.endDate || defaultEnd,
        trackingIndicators: goalModal.trackingIndicators || [],
        status: goalModal.status || 'active',
      },
    });
    setSaving(false);
    if (res.ok) {
      setGoalModal(null);
      setFeedback({ type: 'ok', msg: 'Meta guardada na base de dados.' });
      await loadData();
    } else {
      setFeedback({ type: 'err', msg: res.error || 'Erro ao guardar meta.' });
    }
  };

  const handleArchiveGoal = async (goalId: string) => {
    if (!organizationId) return;
    const res = await postGoalsAction({ action: 'archive_goal', organizationId, goalId });
    if (res.ok) {
      setFeedback({ type: 'ok', msg: 'Meta arquivada com registo em histórico.' });
      await loadData();
    } else {
      setFeedback({ type: 'err', msg: res.error || 'Erro ao arquivar meta.' });
    }
  };

  const handleSaveRevenue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organizationId || !revModal) return;
    setSaving(true);
    setFeedback(null);
    const idemp = revModal.idempotencyKey || `rev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const res = await postGoalsAction({
      action: 'upsert_revenue',
      organizationId,
      revenue: {
        id: revModal.id,
        title: revModal.title || '',
        referenceCode: revModal.referenceCode || null,
        idempotencyKey: idemp,
        companyId: revModal.companyId || null,
        branchId: revModal.branchId || null,
        departmentId: revModal.departmentId || null,
        teamId: revModal.teamId || null,
        sellerUserId: revModal.sellerUserId || authUser.id,
        productName: revModal.productName || null,
        opportunityAmount: Number(revModal.opportunityAmount || 0),
        closedAmount: Number(revModal.closedAmount || 0),
        invoicedAmount: Number(revModal.invoicedAmount || 0),
        receivedAmount: Number(revModal.receivedAmount || 0),
        pendingAmount: Number(revModal.pendingAmount || 0),
        currencyCode: revModal.currencyCode || 'AOA',
        saleDate: revModal.saleDate || new Date().toISOString().slice(0, 10),
        dueDate: revModal.dueDate || null,
        paidDate: revModal.paidDate || null,
        paymentStatus: revModal.paymentStatus || 'closed',
        paymentMethod: revModal.paymentMethod || null,
        isFiscalInvoice: Boolean(revModal.isFiscalInvoice),
        notes: revModal.notes || null,
      },
    });
    setSaving(false);
    if (res.ok) {
      setRevModal(null);
      setFeedback({ type: 'ok', msg: 'Registo comercial guardado com proteção de idempotência.' });
      await loadData();
    } else {
      setFeedback({ type: 'err', msg: res.error || 'Erro ao guardar registo.' });
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organizationId || !ruleModal) return;
    setSaving(true);
    const res = await postGoalsAction({
      action: 'upsert_commission_rule',
      organizationId,
      rule: {
        id: ruleModal.id,
        name: ruleModal.name || '',
        scopeType: ruleModal.scopeType || 'organization',
        ruleType: ruleModal.ruleType || 'percentage',
        triggerBasis: ruleModal.triggerBasis || 'received',
        ratePercent: Number(ruleModal.ratePercent || 0),
        fixedAmount: Number(ruleModal.fixedAmount || 0),
        minGoalPercent: Number(ruleModal.minGoalPercent || 100),
        currencyCode: ruleModal.currencyCode || 'AOA',
        companyId: ruleModal.companyId || null,
        branchId: ruleModal.branchId || null,
        teamId: ruleModal.teamId || null,
        sellerUserId: ruleModal.sellerUserId || null,
        productName: ruleModal.productName || null,
        isActive: ruleModal.isActive ?? true,
      },
    });
    setSaving(false);
    if (res.ok) {
      setRuleModal(null);
      setFeedback({ type: 'ok', msg: 'Regra de comissão guardada.' });
      await loadData();
    } else {
      setFeedback({ type: 'err', msg: res.error || 'Erro ao guardar regra.' });
    }
  };

  const handleSyncCommissions = async () => {
    if (!organizationId) return;
    setSaving(true);
    const res = await postGoalsAction<{ synced?: number }>({
      action: 'sync_commissions',
      organizationId,
    });
    setSaving(false);
    if (res.ok) {
      setFeedback({ type: 'ok', msg: `Comissões sincronizadas (${res.data?.synced ?? 0} verificações). Nenhuma foi paga automaticamente.` });
      await loadData();
    } else {
      setFeedback({ type: 'err', msg: res.error || 'Erro ao sincronizar comissões.' });
    }
  };

  const handleUpdateCommissionStatus = async (entryId: string, status: 'approved' | 'paid' | 'cancelled') => {
    if (!organizationId) return;
    const res = await postGoalsAction({
      action: 'update_commission_status',
      organizationId,
      entryId,
      status,
    });
    if (res.ok) {
      setFeedback({ type: 'ok', msg: `Comissão marcada como "${status}".` });
      await loadData();
    } else {
      setFeedback({ type: 'err', msg: res.error || 'Permissão insuficiente ou erro ao atualizar comissão.' });
    }
  };

  const handleAskAiForecast = async () => {
    if (!organizationId || !state) return;
    setAiLoading(true);
    const m = state.metrics;
    const prompt = `Analisa com rigor os resultados comerciais reais do período ${periodStart} a ${periodEnd}: Meta=${m.totalGoalAmount}, Vendas Fechadas=${m.realizedRevenue}, Recebido=${m.receivedRevenue}, Pendente=${m.pendingRevenue}, Vencido=${m.overdueRevenue}, Pipeline em aberto=${m.opportunityPipelineAmount}, Cumprimento=${m.completionPercent.toFixed(1)}%. Separa resultados confirmados de estimativas e dá 3 recomendações práticas em português.`;
    const res = await requestAiGoalsForecastAnalysis({ organizationId, userId: authUser.id, prompt });
    setAiLoading(false);
    if (res.ok && res.reply) {
      setAiReply(res.reply);
    } else {
      setFeedback({ type: 'err', msg: res.error || 'Não foi possível executar análise IA neste momento.' });
    }
  };

  const exportQuickPdf = () => {
    const ds = buildReportDataset('monthly_billing', {
      revenues: state?.revenues || [],
      goals: state?.goals || [],
      branchRanking: state?.branchRanking || [],
      sellerRanking: state?.sellerRanking || [],
      commissions: state?.commissions || [],
      currencySymbol: settings.currencySymbol,
      memberNames,
    });
    exportReportToPdf(ds);
  };

  const exportQuickExcel = () => {
    const ds = buildReportDataset('monthly_billing', {
      revenues: state?.revenues || [],
      goals: state?.goals || [],
      branchRanking: state?.branchRanking || [],
      sellerRanking: state?.sellerRanking || [],
      commissions: state?.commissions || [],
      currencySymbol: settings.currencySymbol,
      memberNames,
    });
    exportReportToExcel(ds);
  };

  const sections: { id: GoalsSection; label: string; icon: typeof Target }[] = [
    { id: 'overview', label: 'Visão geral', icon: TrendingUp },
    { id: 'financial_goals', label: 'Metas financeiras', icon: Target },
    { id: 'commercial_goals', label: 'Metas comerciais', icon: CheckCircle2 },
    { id: 'units', label: 'Empresa e filial', icon: Building2 },
    { id: 'teams', label: 'Equipas', icon: Users },
    { id: 'individual', label: 'Individual', icon: Trophy },
    { id: 'billing', label: 'Faturamento', icon: Receipt },
    { id: 'commissions', label: 'Comissões', icon: Coins },
    { id: 'forecast', label: 'Previsões IA', icon: Bot },
    { id: 'history', label: 'Histórico e comparativos', icon: History },
  ];

  const m = state?.metrics;

  return (
    <main className="mx-auto max-w-[1440px] space-y-5 px-4 py-6 pb-24 sm:px-6 md:pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display flex items-center gap-2 text-2xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
            <Target className="h-6 w-6" aria-hidden="true" />
            <span>Metas e Faturamento</span>
          </h1>
          <p className="mt-0.5 text-sm text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Objetivos comerciais e financeiros, faturamento comercial, comissões auditáveis e previsões com IA.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={exportQuickPdf} className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-semibold dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
            <Download className="h-3.5 w-3.5" /> PDF
          </button>
          <button type="button" onClick={exportQuickExcel} className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-semibold dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
            <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
          </button>
          <button type="button" onClick={() => void loadData()} disabled={loading} className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3.5 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Atualizar
          </button>
        </div>
      </div>

      {/* Schema notice */}
      {state && !state.schemaReady && (
        <div role="alert" className="rounded-xl border border-[#C2410C]/40 bg-[#FDEADF] px-4 py-3 text-xs font-semibold text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]">
          {state.warning || 'A migration 0011 ainda não existe no Supabase remoto.'}
        </div>
      )}

      {feedback && (
        <div role="status" className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs font-semibold ${feedback.type === 'ok' ? 'border-[#15803D]/35 bg-[#E2F4EC] text-[#15803D] dark:bg-[#132C21] dark:text-[#4CC38A]' : 'border-[#C2410C]/35 bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]'}`}>
          <span>{feedback.msg}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer"><X className="h-4 w-4" /></button>
        </div>
      )}

      {/* Multi-Filter Bar */}
      <div className="grid gap-2 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3 sm:grid-cols-3 lg:grid-cols-7 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
        <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} aria-label="Início do período" className="min-h-[36px] rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/40 px-2 text-xs font-mono-num dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]" />
        <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} aria-label="Fim do período" className="min-h-[36px] rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/40 px-2 text-xs font-mono-num dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]" />
        <select value={companyId} onChange={(e) => setCompanyId(e.target.value)} aria-label="Filtrar empresa" className="min-h-[36px] rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/40 px-2 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
          <option value="">Todas empresas</option>
          {(state?.companies || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={branchId} onChange={(e) => setBranchId(e.target.value)} aria-label="Filtrar filial" className="min-h-[36px] rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/40 px-2 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
          <option value="">Todas filiais</option>
          {(state?.branches || []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} aria-label="Filtrar departamento" className="min-h-[36px] rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/40 px-2 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
          <option value="">Todos deptos.</option>
          {(state?.departments || []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select value={teamId} onChange={(e) => setTeamId(e.target.value)} aria-label="Filtrar equipa" className="min-h-[36px] rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/40 px-2 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
          <option value="">Todas equipas</option>
          {(state?.teams || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <select value={sellerUserId} onChange={(e) => setSellerUserId(e.target.value)} aria-label="Filtrar vendedor" className="min-h-[36px] rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/40 px-2 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
          <option value="">Todos vendedores</option>
          {(state?.members || []).map((mb) => <option key={mb.userId} value={mb.userId}>{mb.displayName}</option>)}
        </select>
      </div>

      {/* 10-Section Navigation */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#6a381f]/20 pb-2 dark:border-[#ffffb3]/20">
        {sections.map((s) => {
          const Icon = s.icon;
          const active = section === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setSection(s.id)}
              className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${active ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]' : 'border border-[#6a381f]/20 bg-[#ffffb3] text-[#6a381f]/80 hover:text-[#6a381f] dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:text-[#ffffb3]/80'}`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{s.label}</span>
            </button>
          );
        })}
      </div>

      {/* Active Alerts Banner */}
      {state && state.alerts.length > 0 && (
        <div className="space-y-1.5">
          {state.alerts.slice(0, 3).map((al) => (
            <div key={al.id} className="flex items-start gap-2 rounded-lg border border-[#6a381f]/20 bg-[#eeee88] px-3 py-2 text-xs dark:border-[#ffffb3]/20 dark:bg-[#2f1b0f]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9A3412] dark:text-[#FB923C]" />
              <div>
                <span className="font-bold">{al.title}:</span> {al.message}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 1. VISÃO GERAL */}
      {section === 'overview' && m && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Meta Total" value={formatCurrency(m.totalGoalAmount, settings.currencySymbol)} sub={`Restante: ${formatCurrency(m.remainingAmount, settings.currencySymbol)}`} />
            <KpiCard label="Realizado (Fechado)" value={formatCurrency(m.realizedRevenue, settings.currencySymbol)} sub={`${m.completionPercent.toFixed(1)}% de cumprimento`} />
            <KpiCard label="Recebido (Caixa)" value={formatCurrency(m.receivedRevenue, settings.currencySymbol)} sub={`Emitido comercial: ${formatCurrency(m.invoicedCommercialAmount, settings.currencySymbol)}`} />
            <KpiCard label="Pendente / Vencido" value={formatCurrency(m.pendingRevenue, settings.currencySymbol)} sub={`Vencido: ${formatCurrency(m.overdueRevenue, settings.currencySymbol)}`} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <KpiCard label="Meta Diária" value={formatCurrency(m.dailyTarget, settings.currencySymbol)} compact />
            <KpiCard label="Meta Semanal" value={formatCurrency(m.weeklyTarget, settings.currencySymbol)} compact />
            <KpiCard label="Meta Mensal" value={formatCurrency(m.monthlyTarget, settings.currencySymbol)} compact />
            <KpiCard label="Meta Trimestral" value={formatCurrency(m.quarterlyTarget, settings.currencySymbol)} compact />
            <KpiCard label="Meta Anual" value={formatCurrency(m.annualTarget, settings.currencySymbol)} compact />
          </div>

          <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h2 className="font-display mb-3 text-base font-bold">Comparativo de Meta vs Estágios Financeiros</h2>
            <p className="mb-3 text-[11px] opacity-75">
              Separação rigorosa: Oportunidade ≠ Venda Fechada ≠ Emitido Comercial ≠ Recebido ≠ Pendente ≠ Vencido.
            </p>
            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                  <XAxis dataKey="nome" tick={{ fontSize: 11, fill: '#6a381f' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#6a381f' }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="valor" name={`Valor (${settings.currencySymbol})`} fill="#6a381f" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
      )}

      {/* 2 & 3. METAS FINANCEIRAS / COMERCIAIS */}
      {(section === 'financial_goals' || section === 'commercial_goals') && (
        <section className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setFxConversionNote(null);
                setGoalModal({
                  name: '',
                  description: '',
                  goalKind: section === 'financial_goals' ? 'financial' : 'commercial',
                  scopeType: 'organization',
                  targetAmount: 0,
                  currencyCode: defaultCurrencyIso,
                  periodicity: 'monthly',
                  startDate: periodStart,
                  endDate: periodEnd,
                  status: 'active',
                  trackingIndicators: [],
                });
              }}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              <Plus className="h-4 w-4" />
              <span>{section === 'financial_goals' ? 'Nova Meta Financeira' : 'Nova Meta Comercial'}</span>
            </button>
          </div>
          <div className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#6a381f]/20 bg-[#f4f49e]/70 text-[11px] uppercase dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                <tr>
                  <th className="px-4 py-3">Meta</th>
                  <th className="px-4 py-3">Escopo</th>
                  <th className="px-4 py-3">Periodicidade</th>
                  <th className="px-4 py-3">Período</th>
                  <th className="px-4 py-3 text-right">Objetivo</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
                {(section === 'financial_goals' ? financialGoals : commercialGoals).length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-6 text-center opacity-70">Nenhuma meta registada nesta categoria.</td></tr>
                ) : (
                  (section === 'financial_goals' ? financialGoals : commercialGoals).map((g) => (
                    <tr key={g.id}>
                      <td className="px-4 py-3 font-semibold">{g.name}</td>
                      <td className="px-4 py-3 uppercase">{g.scopeType}</td>
                      <td className="px-4 py-3">{PERIODICITY_LABELS[g.periodicity]}</td>
                      <td className="px-4 py-3 font-mono-num">{g.startDate} → {g.endDate}</td>
                      <td className="px-4 py-3 text-right font-mono-num font-bold">{formatCurrency(g.targetAmount, g.currencyCode)}</td>
                      <td className="px-4 py-3 uppercase">{g.status}</td>
                      <td className="px-4 py-3 text-right space-x-3">
                        <button type="button" onClick={() => { setFxConversionNote(null); setGoalModal(g); }} className="cursor-pointer font-semibold underline">Editar</button>
                        <button type="button" onClick={() => void handleArchiveGoal(g.id)} className="inline-flex cursor-pointer items-center gap-1 font-semibold text-[#9A3412] underline dark:text-[#FB923C]">
                          <Archive className="h-3 w-3" /> Arquivar
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 4. EMPRESA E FILIAL */}
      {section === 'units' && (
        <section className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#6a381f]/20 bg-[#f4f49e]/70 text-[11px] uppercase dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
              <tr>
                <th className="px-4 py-3">Rank</th>
                <th className="px-4 py-3">Filial</th>
                <th className="px-4 py-3">Empresa</th>
                <th className="px-4 py-3 text-right">Meta</th>
                <th className="px-4 py-3 text-right">Realizado</th>
                <th className="px-4 py-3 text-right">Recebido</th>
                <th className="px-4 py-3 text-right">Cumprimento</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
              {(state?.branchRanking || []).length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-6 text-center opacity-70">Sem filiais configuradas. Registe em Empresas / Filiais.</td></tr>
              ) : (
                (state?.branchRanking || []).map((b) => (
                  <tr key={b.unitId}>
                    <td className="px-4 py-3 font-mono-num font-bold">#{b.rank}</td>
                    <td className="px-4 py-3 font-semibold">{b.unitName}</td>
                    <td className="px-4 py-3">{b.companyName || '—'}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(b.goalAmount, settings.currencySymbol)}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(b.realizedAmount, settings.currencySymbol)}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(b.receivedAmount, settings.currencySymbol)}</td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold">{b.completionPercent.toFixed(1)}%</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* 5. EQUIPAS */}
      {section === 'teams' && (
        <section className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#6a381f]/20 bg-[#f4f49e]/70 text-[11px] uppercase dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
              <tr>
                <th className="px-4 py-3">Rank</th>
                <th className="px-4 py-3">Equipa</th>
                <th className="px-4 py-3 text-right">Meta</th>
                <th className="px-4 py-3 text-right">Realizado</th>
                <th className="px-4 py-3 text-right">Recebido</th>
                <th className="px-4 py-3 text-right">Cumprimento</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
              {(state?.teamRanking || []).length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-6 text-center opacity-70">Sem equipas registadas.</td></tr>
              ) : (
                (state?.teamRanking || []).map((t) => (
                  <tr key={t.unitId}>
                    <td className="px-4 py-3 font-mono-num font-bold">#{t.rank}</td>
                    <td className="px-4 py-3 font-semibold">{t.unitName}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(t.goalAmount, settings.currencySymbol)}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(t.realizedAmount, settings.currencySymbol)}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(t.receivedAmount, settings.currencySymbol)}</td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold">{t.completionPercent.toFixed(1)}%</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* 6. INDIVIDUAL */}
      {section === 'individual' && (
        <section className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#6a381f]/20 bg-[#f4f49e]/70 text-[11px] uppercase dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
              <tr>
                <th className="px-4 py-3">Pos.</th>
                <th className="px-4 py-3">Vendedor</th>
                <th className="px-4 py-3 text-right">Meta</th>
                <th className="px-4 py-3 text-right">Vendas Fechadas</th>
                <th className="px-4 py-3 text-right">Faturado</th>
                <th className="px-4 py-3 text-right">Recebido</th>
                <th className="px-4 py-3 text-right">Conversão</th>
                <th className="px-4 py-3 text-right">Cumprimento</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
              {(state?.sellerRanking || []).length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-6 text-center opacity-70">Sem dados individuais disponíveis.</td></tr>
              ) : (
                (state?.sellerRanking || []).map((s) => (
                  <tr key={s.userId}>
                    <td className="px-4 py-3 font-mono-num font-bold">#{s.rank}</td>
                    <td className="px-4 py-3 font-semibold">{s.displayName}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(s.goalAmount, settings.currencySymbol)}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(s.salesDoneAmount, settings.currencySymbol)}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(s.billedAmount, settings.currencySymbol)}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(s.receivedAmount, settings.currencySymbol)}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{s.conversionRatePercent.toFixed(1)}%</td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold">{s.completionPercent.toFixed(1)}%</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* 7. FATURAMENTO */}
      {section === 'billing' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="rounded-lg border border-[#6a381f]/20 bg-[#eeee88]/70 px-3 py-2 text-[11px] font-semibold dark:border-[#ffffb3]/20 dark:bg-[#2f1b0f]">
              Nota legal: registos com &quot;Fatura Fiscal Certificada = Não&quot; representam faturamento comercial interno e não substituem documento fiscal certificado.
            </p>
            <button
              type="button"
              onClick={() => {
                setFxConversionNote(null);
                setRevModal({
                  title: '',
                  paymentStatus: 'closed',
                  currencyCode: defaultCurrencyIso,
                  saleDate: new Date().toISOString().slice(0, 10),
                  opportunityAmount: 0,
                  closedAmount: 0,
                  invoicedAmount: 0,
                  receivedAmount: 0,
                  pendingAmount: 0,
                  isFiscalInvoice: false,
                });
              }}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              <Plus className="h-4 w-4" />
              <span>Novo Registo Comercial</span>
            </button>
          </div>
          <div className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#6a381f]/20 bg-[#f4f49e]/70 text-[11px] uppercase dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                <tr>
                  <th className="px-4 py-3">Data</th>
                  <th className="px-4 py-3">Descrição</th>
                  <th className="px-4 py-3">Filial</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">Fechado</th>
                  <th className="px-4 py-3 text-right">Recebido</th>
                  <th className="px-4 py-3 text-right">Pendente</th>
                  <th className="px-4 py-3">Tipo</th>
                  <th className="px-4 py-3 text-right">Editar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
                {(state?.revenues || []).length === 0 ? (
                  <tr><td colSpan={9} className="px-4 py-6 text-center opacity-70">Sem registos de faturamento comercial.</td></tr>
                ) : (
                  (state?.revenues || []).map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3 font-mono-num">{r.saleDate}</td>
                      <td className="px-4 py-3 font-semibold">{r.title}</td>
                      <td className="px-4 py-3">{r.branchId ? branchNames.get(r.branchId) || '—' : 'Global'}</td>
                      <td className="px-4 py-3">{PAYMENT_STATUS_LABELS[r.paymentStatus]}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(r.closedAmount, r.currencyCode)}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(r.receivedAmount, r.currencyCode)}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(r.pendingAmount, r.currencyCode)}</td>
                      <td className="px-4 py-3">{r.isFiscalInvoice ? 'Fiscal' : 'Comercial (não fiscal)'}</td>
                      <td className="px-4 py-3 text-right">
                        <button type="button" onClick={() => { setFxConversionNote(null); setRevModal(r); }} className="cursor-pointer font-semibold underline">Editar</button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 8. COMISSÕES */}
      {section === 'commissions' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs opacity-80">
              Nenhuma comissão é paga automaticamente sem aprovação manual prévia de um administrador.
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => void handleSyncCommissions()} disabled={saving} className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-semibold dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
                <RefreshCw className="h-3.5 w-3.5" /> Calcular / Sincronizar
              </button>
              <button
                type="button"
                onClick={() =>
                  setRuleModal({
                    name: '',
                    scopeType: 'organization',
                    ruleType: 'percentage',
                    triggerBasis: 'received',
                    ratePercent: 5,
                    fixedAmount: 0,
                    minGoalPercent: 100,
                    currencyCode: defaultCurrencyIso,
                    isActive: true,
                  })
                }
                className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3.5 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
              >
                <Plus className="h-4 w-4" /> Nova Regra
              </button>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {(state?.commissionRules || []).map((ru) => (
              <div key={ru.id} className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3.5 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                <p className="font-display text-sm font-bold">{ru.name}</p>
                <p className="mt-1 opacity-75">
                  Tipo: {ru.ruleType} · Base: {ru.triggerBasis === 'received' ? 'Valor recebido' : 'Venda fechada'}
                </p>
                <p className="mt-1 font-mono-num font-bold">
                  {ru.ruleType === 'percentage' ? `${ru.ratePercent}%` : formatCurrency(ru.fixedAmount, ru.currencyCode)}
                </p>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#6a381f]/20 bg-[#f4f49e]/70 text-[11px] uppercase dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                <tr>
                  <th className="px-4 py-3">Vendedor</th>
                  <th className="px-4 py-3">Base</th>
                  <th className="px-4 py-3 text-right">Valor Base</th>
                  <th className="px-4 py-3 text-right">Comissão</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
                {(state?.commissions || []).length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-6 text-center opacity-70">Sem comissões calculadas.</td></tr>
                ) : (
                  (state?.commissions || []).map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-3 font-semibold">{memberNames.get(c.sellerUserId) || c.sellerUserId.slice(0, 8)}</td>
                      <td className="px-4 py-3 uppercase">{c.basisType}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{formatCurrency(c.baseAmount, c.currencyCode)}</td>
                      <td className="px-4 py-3 text-right font-mono-num font-bold">{formatCurrency(c.commissionAmount, c.currencyCode)}</td>
                      <td className="px-4 py-3 uppercase">{c.status}</td>
                      <td className="px-4 py-3 text-right space-x-2">
                        {c.status === 'projected' && (
                          <button type="button" onClick={() => void handleUpdateCommissionStatus(c.id, 'approved')} className="cursor-pointer font-semibold text-[#15803D] underline dark:text-[#4CC38A]">Aprovar</button>
                        )}
                        {c.status === 'approved' && (
                          <button type="button" onClick={() => void handleUpdateCommissionStatus(c.id, 'paid')} className="cursor-pointer font-semibold underline">Marcar paga</button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 9. PREVISÕES IA */}
      {section === 'forecast' && state?.forecast && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold">Projeção Baseada em Evidências</h2>
              <p className="text-xs opacity-75">Distingue estritamente valores confirmados de estimativas matemáticas.</p>
            </div>
            <button type="button" onClick={() => void handleAskAiForecast()} disabled={aiLoading} className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] disabled:opacity-60 dark:bg-[#ffffb3] dark:text-[#6a381f]">
              <Bot className="h-4 w-4" />
              <span>{aiLoading ? 'A analisar com IA...' : 'Solicitar Análise ao Assistente IA'}</span>
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Confirmado (Recebido)" value={formatCurrency(state.forecast.confirmedReceivedRevenue, settings.currencySymbol)} />
            <KpiCard label="Confirmado (Vendas Fechadas)" value={formatCurrency(state.forecast.confirmedClosedRevenue, settings.currencySymbol)} />
            <KpiCard label="Estimativa Pipeline Ponderado" value={formatCurrency(state.forecast.weightedPipelineEstimate, settings.currencySymbol)} />
            <KpiCard label="Projeção Total Estimada" value={formatCurrency(state.forecast.projectedRevenueEstimate, settings.currencySymbol)} sub={`Ritmo diário: ${formatCurrency(state.forecast.runRateDaily, settings.currencySymbol)}`} />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <h3 className="font-display text-sm font-bold">Premissas e Insights</h3>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-xs opacity-85">
                {state.forecast.assumptions.map((a, i) => <li key={i}>{a}</li>)}
                {state.forecast.insights.map((ins, i) => <li key={`i-${i}`}>{ins}</li>)}
              </ul>
            </div>
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <h3 className="font-display text-sm font-bold">Recomendações Práticas</h3>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-xs opacity-85">
                {state.forecast.recommendations.map((rec, i) => <li key={i}>{rec}</li>)}
              </ul>
            </div>
          </div>

          {aiReply && (
            <div className="rounded-xl border border-[#6a381f]/25 bg-[#eeee88]/70 p-4 text-xs leading-relaxed whitespace-pre-wrap dark:border-[#ffffb3]/25 dark:bg-[#2f1b0f]">
              <p className="mb-1 font-display text-sm font-bold">Parecer do Assistente Abizmar AI</p>
              {aiReply}
            </div>
          )}
        </section>
      )}

      {/* 10. HISTÓRICO E COMPARATIVOS */}
      {section === 'history' && (
        <section className="grid gap-5 lg:grid-cols-3">
          <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 lg:col-span-2 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h2 className="font-display mb-3 text-base font-bold">Histórico Auditável de Metas</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#6a381f]/20 text-[11px] uppercase dark:border-[#ffffb3]/20">
                  <tr>
                    <th className="py-2 pr-3">Data</th>
                    <th className="py-2 pr-3">Ação</th>
                    <th className="py-2">Meta ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
                  {history.length === 0 ? (
                    <tr><td colSpan={3} className="py-5 text-center opacity-70">Sem alterações registadas ainda.</td></tr>
                  ) : (
                    history.map((h) => (
                      <tr key={h.id}>
                        <td className="py-2 pr-3 font-mono-num">{new Date(h.createdAt).toLocaleString('pt-PT')}</td>
                        <td className="py-2 pr-3 uppercase font-semibold">{h.action}</td>
                        <td className="py-2 font-mono-num opacity-75">{h.goalId.slice(0, 8)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h2 className="font-display mb-3 flex items-center gap-2 text-base font-bold">
              <Bell className="h-4 w-4" /> Limites de Alerta
            </h2>
            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="font-semibold">Perto de atingir meta (%)</span>
                <input type="number" min={1} max={100} value={prefsDraft.nearGoalThresholdPct ?? 80} onChange={(e) => setPrefsDraft((p) => ({ ...p, nearGoalThresholdPct: Number(e.target.value) }))} className="mt-1 min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              </label>
              <label className="block">
                <span className="font-semibold">Meta em risco (%)</span>
                <input type="number" min={1} max={100} value={prefsDraft.atRiskThresholdPct ?? 50} onChange={(e) => setPrefsDraft((p) => ({ ...p, atRiskThresholdPct: Number(e.target.value) }))} className="mt-1 min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              </label>
              <label className="block">
                <span className="font-semibold">Aviso encerramento (dias antes)</span>
                <input type="number" min={1} max={60} value={prefsDraft.daysBeforeEndAlert ?? 7} onChange={(e) => setPrefsDraft((p) => ({ ...p, daysBeforeEndAlert: Number(e.target.value) }))} className="mt-1 min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              </label>
              <button
                type="button"
                onClick={async () => {
                  if (!organizationId) return;
                  const res = await saveGoalAlertPreferences({ organizationId, preferences: prefsDraft });
                  setFeedback(res.ok ? { type: 'ok', msg: 'Preferências de alerta guardadas.' } : { type: 'err', msg: res.error || 'Erro ao guardar preferências.' });
                }}
                className="min-h-[38px] w-full cursor-pointer rounded-lg bg-[#6a381f] font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
              >
                Guardar Preferências
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Modal: Goal */}
      {goalModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a0e08]/65 p-4">
          <form onSubmit={handleSaveGoal} className="w-full max-w-lg space-y-3 rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] p-5 shadow-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-extrabold">{goalModal.id ? 'Editar Meta' : 'Nova Meta'}</h2>
              <button type="button" onClick={() => setGoalModal(null)} className="cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <input required placeholder="Nome da meta *" value={goalModal.name || ''} onChange={(e) => setGoalModal((p) => ({ ...p, name: e.target.value }))} className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs sm:col-span-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <select value={goalModal.scopeType || 'organization'} onChange={(e) => setGoalModal((p) => ({ ...p, scopeType: e.target.value as GoalScopeType }))} className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
                <option value="organization">Organização</option>
                <option value="company">Empresa</option>
                <option value="branch">Filial</option>
                <option value="department">Departamento</option>
                <option value="team">Equipa</option>
                <option value="individual">Individual</option>
              </select>
              <select value={goalModal.periodicity || 'monthly'} onChange={(e) => setGoalModal((p) => ({ ...p, periodicity: e.target.value as GoalPeriodicity }))} className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
                {Object.entries(PERIODICITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold opacity-75">
                  Valor objetivo ({currencySymbolToIso(goalModal.currencyCode || defaultCurrencyIso)}) *
                </span>
                <input required type="number" min="0" step="0.01" placeholder="Valor objetivo *" value={goalModal.targetAmount ?? ''} onChange={(e) => setGoalModal((p) => ({ ...p, targetAmount: Number(e.target.value) }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold opacity-75">Moeda (conversão em tempo real)</span>
                <select
                  value={currencySymbolToIso(goalModal.currencyCode || defaultCurrencyIso)}
                  onChange={(e) => {
                    void handleGoalCurrencyChange(e.target.value);
                  }}
                  className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs font-semibold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                >
                  {CURRENCY_OPTIONS.map((opt) => (
                    <option key={opt.isoCode} value={opt.isoCode}>
                      {opt.isoCode} — {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              <input required type="date" value={goalModal.startDate || defaultStart} onChange={(e) => setGoalModal((p) => ({ ...p, startDate: e.target.value }))} className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input required type="date" value={goalModal.endDate || defaultEnd} onChange={(e) => setGoalModal((p) => ({ ...p, endDate: e.target.value }))} className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <select value={goalModal.branchId || ''} onChange={(e) => setGoalModal((p) => ({ ...p, branchId: e.target.value || null }))} className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
                <option value="">Filial: Nenhuma / Global</option>
                {(state?.branches || []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <select value={goalModal.ownerUserId || ''} onChange={(e) => setGoalModal((p) => ({ ...p, ownerUserId: e.target.value || null }))} className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
                <option value="">Responsável: Geral</option>
                {(state?.members || []).map((mb) => <option key={mb.userId} value={mb.userId}>{mb.displayName}</option>)}
              </select>
            </div>
            {fxConversionNote && (
              <p className="rounded-lg border border-[#6a381f]/20 bg-[#eeee88]/70 px-3 py-1.5 text-[11px] font-medium dark:border-[#ffffb3]/20 dark:bg-[#2f1b0f]">
                {fxConversionNote}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setGoalModal(null)} className="min-h-[38px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-xs font-semibold">Cancelar</button>
              <button type="submit" disabled={saving} className="min-h-[38px] cursor-pointer rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">Guardar</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Commercial Revenue */}
      {revModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a0e08]/65 p-4">
          <form onSubmit={handleSaveRevenue} className="w-full max-w-lg space-y-3 rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] p-5 shadow-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-extrabold">Registo de Faturamento Comercial</h2>
              <button type="button" onClick={() => setRevModal(null)} className="cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-[11px] font-semibold opacity-75">Título / Cliente *</span>
                <input required placeholder="Título / Cliente *" value={revModal.title || ''} onChange={(e) => setRevModal((p) => ({ ...p, title: e.target.value }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold opacity-75">Estado do pagamento</span>
                <select value={revModal.paymentStatus || 'closed'} onChange={(e) => setRevModal((p) => ({ ...p, paymentStatus: e.target.value as RevenuePaymentStatus }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
                  {Object.entries(PAYMENT_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold opacity-75">Data da venda *</span>
                <input required type="date" value={revModal.saleDate || new Date().toISOString().slice(0, 10)} onChange={(e) => setRevModal((p) => ({ ...p, saleDate: e.target.value }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              </label>
              <div className="rounded-xl border border-[#6a381f]/20 bg-[#f4f49e]/50 p-3 sm:col-span-2 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex flex-1 flex-col gap-1">
                    <span className="text-[11px] font-semibold opacity-80">
                      Moeda (converte os valores em tempo real)
                    </span>
                    <select
                      aria-label="Selecionar moeda do faturamento"
                      value={currencySymbolToIso(revModal.currencyCode || defaultCurrencyIso)}
                      onChange={(e) => {
                        void handleRevCurrencyChange(e.target.value);
                      }}
                      className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-semibold dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
                    >
                      {CURRENCY_OPTIONS.map((opt) => (
                        <option key={opt.isoCode} value={opt.isoCode}>
                          {opt.isoCode} — {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      void refreshFxRates();
                    }}
                    disabled={isRefreshingFx}
                    className="mt-4 inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-semibold hover:bg-[#eae88e] disabled:opacity-50 dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:hover:bg-[#2f1b0f]"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingFx ? 'animate-spin' : ''}`} />
                    <span>Atualizar câmbio</span>
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] opacity-75">
                  {fxConversionNote ||
                    `Câmbio ativo: ${activeRates.providerName} · Ao mudar de moeda, os valores abaixo convertem-se automaticamente.`}
                </p>
              </div>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold opacity-75">
                  Valor fechado ({currencySymbolToIso(revModal.currencyCode || defaultCurrencyIso)})
                </span>
                <input type="number" min="0" step="0.01" placeholder="Valor fechado" value={revModal.closedAmount ?? 0} onChange={(e) => setRevModal((p) => ({ ...p, closedAmount: Number(e.target.value) }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold opacity-75">
                  Valor recebido ({currencySymbolToIso(revModal.currencyCode || defaultCurrencyIso)})
                </span>
                <input type="number" min="0" step="0.01" placeholder="Valor recebido" value={revModal.receivedAmount ?? 0} onChange={(e) => setRevModal((p) => ({ ...p, receivedAmount: Number(e.target.value) }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold opacity-75">
                  Valor pendente ({currencySymbolToIso(revModal.currencyCode || defaultCurrencyIso)})
                </span>
                <input type="number" min="0" step="0.01" placeholder="Valor pendente" value={revModal.pendingAmount ?? 0} onChange={(e) => setRevModal((p) => ({ ...p, pendingAmount: Number(e.target.value) }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold opacity-75">Filial</span>
                <select value={revModal.branchId || ''} onChange={(e) => setRevModal((p) => ({ ...p, branchId: e.target.value || null }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
                  <option value="">Filial: Global</option>
                  {(state?.branches || []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-2 text-xs sm:col-span-2">
                <input type="checkbox" checked={Boolean(revModal.isFiscalInvoice)} onChange={(e) => setRevModal((p) => ({ ...p, isFiscalInvoice: e.target.checked }))} />
                <span>É fatura fiscal certificada (desmarque se for apenas registo comercial interno)</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setRevModal(null)} className="min-h-[38px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-xs font-semibold">Cancelar</button>
              <button type="submit" disabled={saving} className="min-h-[38px] cursor-pointer rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">Guardar</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Commission Rule */}
      {ruleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a0e08]/65 p-4">
          <form onSubmit={handleSaveRule} className="w-full max-w-md space-y-3 rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] p-5 shadow-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
            <h2 className="font-display text-lg font-extrabold">Nova Regra de Comissão</h2>
            <input required placeholder="Nome da regra *" value={ruleModal.name || ''} onChange={(e) => setRuleModal((p) => ({ ...p, name: e.target.value }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
            <select value={ruleModal.ruleType || 'percentage'} onChange={(e) => setRuleModal((p) => ({ ...p, ruleType: e.target.value as CommissionRule['ruleType'] }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
              <option value="percentage">Percentagem (%)</option>
              <option value="fixed_per_sale">Valor fixo por venda</option>
              <option value="goal_bonus">Bónus por atingimento de meta</option>
            </select>
            <select value={ruleModal.triggerBasis || 'received'} onChange={(e) => setRuleModal((p) => ({ ...p, triggerBasis: e.target.value as CommissionRule['triggerBasis'] }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
              <option value="received">Sobre valor recebido</option>
              <option value="closed">Sobre venda fechada</option>
            </select>
            {ruleModal.ruleType === 'percentage' ? (
              <input type="number" min="0" max="100" step="0.1" placeholder="Taxa (%)" value={ruleModal.ratePercent ?? 5} onChange={(e) => setRuleModal((p) => ({ ...p, ratePercent: Number(e.target.value) }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
            ) : (
              <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                <input type="number" min="0" step="0.01" placeholder="Valor fixo" value={ruleModal.fixedAmount ?? 0} onChange={(e) => setRuleModal((p) => ({ ...p, fixedAmount: Number(e.target.value) }))} className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
                <select
                  aria-label="Moeda da comissão"
                  value={currencySymbolToIso(ruleModal.currencyCode || defaultCurrencyIso)}
                  onChange={(e) => {
                    void handleRuleCurrencyChange(e.target.value);
                  }}
                  className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs font-semibold dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                >
                  {CURRENCY_OPTIONS.map((opt) => (
                    <option key={opt.isoCode} value={opt.isoCode}>{opt.isoCode}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setRuleModal(null)} className="min-h-[38px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-xs font-semibold">Cancelar</button>
              <button type="submit" disabled={saving} className="min-h-[38px] cursor-pointer rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">Guardar</button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}

function KpiCard({ label, value, sub, compact }: { label: string; value: string; sub?: string; compact?: boolean }) {
  return (
    <div className={`rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b] ${compact ? 'p-3' : 'p-4'}`}>
      <p className="text-[11px] font-semibold uppercase opacity-70">{label}</p>
      <p className={`mt-1 font-mono-num font-extrabold ${compact ? 'text-base' : 'text-xl'}`}>{value}</p>
      {sub && <p className="mt-1 text-[11px] opacity-75">{sub}</p>}
    </div>
  );
}
