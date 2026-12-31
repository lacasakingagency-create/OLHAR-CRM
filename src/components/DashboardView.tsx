import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CalendarClock,
  CheckCircle2,
  FileBarChart2,
  Globe,
  RefreshCw,
  Target,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { STAGES } from '../data/initialData';
import type { CrmSettings, Lead, ViewMode } from '../types/crm';
import type { GoalsDashboardMetrics } from '../types/goals';
import type {
  OrganizationSubscription,
  TrialStatusSummary,
} from '../types/subscriptions';
import { formatCurrency, isTerminalStage } from '../utils/crmHelpers';
import {
  CURRENCY_OPTIONS,
  convertCurrencyValue,
  currencySymbolToIso,
  type DetectedLocaleCurrency,
  type ExchangeRatesSnapshot,
} from '../utils/currencyConverter';
import { TrialStatusBanner } from './TrialStatusBanner';

interface DashboardViewProps {
  leads: Lead[];
  settings: CrmSettings;
  urgentCount: number;
  agendaCount: number;
  companiesCount: number;
  branchesCount: number;
  goalsMetrics?: GoalsDashboardMetrics | null;
  goalsLoading?: boolean;
  goalsSchemaReady?: boolean;
  goalsWarning?: string;
  goalsCount?: number;
  paidRevenuesCount?: number;
  upcomingRevenuesCount?: number;
  onRefreshGoals?: () => void;
  onNavigate: (view: ViewMode) => void;
  subscription?: OrganizationSubscription | null;
  trialStatus?: TrialStatusSummary | null;
  onOpenBilling?: () => void;
  isSuperAdmin?: boolean;
  exchangeRates?: ExchangeRatesSnapshot;
  detectedLocale?: DetectedLocaleCurrency | null;
}

export function DashboardView({
  leads,
  settings,
  urgentCount,
  agendaCount,
  companiesCount,
  branchesCount,
  goalsMetrics,
  goalsLoading = false,
  goalsSchemaReady = true,
  goalsWarning,
  goalsCount = 0,
  paidRevenuesCount = 0,
  upcomingRevenuesCount = 0,
  onRefreshGoals,
  onNavigate,
  subscription = null,
  trialStatus = null,
  onOpenBilling,
  isSuperAdmin = false,
  exchangeRates,
  detectedLocale = null,
}: DashboardViewProps) {
  const [displayCurrencyChoice, setDisplayCurrencyChoice] = useState<'auto' | string>('auto');

  const activeCurrencySymbol =
    displayCurrencyChoice === 'auto'
      ? detectedLocale?.currencySymbol || settings.currencySymbol
      : displayCurrencyChoice;

  const isCurrencyConverted =
    Boolean(exchangeRates) &&
    currencySymbolToIso(activeCurrencySymbol) !==
      currencySymbolToIso(settings.currencySymbol);

  const fmt = (amount: number): string => {
    if (!exchangeRates || !isCurrencyConverted) {
      return formatCurrency(amount, activeCurrencySymbol);
    }
    const converted = convertCurrencyValue(
      amount,
      settings.currencySymbol,
      activeCurrencySymbol,
      exchangeRates,
    );
    return formatCurrency(converted ?? amount, activeCurrencySymbol);
  };
  const stats = useMemo(() => {
    const active = leads.filter((l) => !isTerminalStage(l.stage));
    const won = leads.filter((l) => l.stage === 'Ganho');
    const lost = leads.filter((l) => l.stage === 'Perdido');
    const pipelineValue = active.reduce((acc, l) => acc + (l.estimatedValue || 0), 0);
    const wonValue = won.reduce((acc, l) => acc + (l.estimatedValue || 0), 0);
    const conversion = leads.length > 0 ? (won.length / leads.length) * 100 : 0;

    const byStage = STAGES.map((stage) => {
      const stageLeads = leads.filter((l) => l.stage === stage);
      return {
        stage,
        quantidade: stageLeads.length,
        valor: stageLeads.reduce((acc, l) => acc + (l.estimatedValue || 0), 0),
      };
    });

    return {
      total: leads.length,
      activeCount: active.length,
      wonCount: won.length,
      lostCount: lost.length,
      pipelineValue,
      wonValue,
      conversion,
      byStage,
    };
  }, [leads]);

  const goalProgress = useMemo(() => {
    const target = goalsMetrics?.totalGoalAmount ?? 0;
    const received = goalsMetrics?.receivedRevenue ?? 0;
    const realized = goalsMetrics?.realizedRevenue ?? 0;
    const pending = goalsMetrics?.pendingRevenue ?? 0;
    const overdue = goalsMetrics?.overdueRevenue ?? 0;
    const remaining = Math.max(0, target - received);
    const awaitingFromClosed = Math.max(0, realized - received);
    const receivedPct = target > 0 ? (received / target) * 100 : 0;
    const closedTotalPct = target > 0 ? (realized / target) * 100 : 0;
    const barReceivedWidth = target > 0 ? Math.min(100, (received / target) * 100) : 0;
    const barPendingWidth =
      target > 0
        ? Math.min(100 - barReceivedWidth, (awaitingFromClosed / target) * 100)
        : 0;
    return {
      target,
      received,
      realized,
      pending,
      overdue,
      remaining,
      awaitingFromClosed,
      receivedPct,
      closedTotalPct,
      barReceivedWidth,
      barPendingWidth,
    };
  }, [goalsMetrics]);

  return (
    <main className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 pb-24 sm:px-6 md:pb-8">
      {!isSuperAdmin && subscription && trialStatus && onOpenBilling && (
        <TrialStatusBanner
          subscription={subscription}
          trialStatus={trialStatus}
          onManageSubscription={onOpenBilling}
          isSuperAdmin={isSuperAdmin}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
            Dashboard Executivo
          </h1>
          <p className="mt-0.5 text-sm text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Visão integrada de vendas, pipeline, estrutura empresarial e metas comerciais em tempo real.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 text-xs font-semibold text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
            title={
              detectedLocale
                ? `País detetado automaticamente: ${detectedLocale.countryName} (${detectedLocale.currencyCode})`
                : 'Moeda exibida no Dashboard'
            }
          >
            <Globe className="h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden="true" />
            <select
              aria-label="Moeda de exibição do Dashboard"
              value={displayCurrencyChoice}
              onChange={(e) => setDisplayCurrencyChoice(e.target.value)}
              className="cursor-pointer bg-transparent text-xs font-bold outline-none dark:bg-[#24140b]"
            >
              <option value="auto">
                Auto ({detectedLocale ? `${detectedLocale.countryCode} · ${detectedLocale.currencySymbol}` : settings.currencySymbol})
              </option>
              {CURRENCY_OPTIONS.map((opt) => (
                <option key={opt.symbol} value={opt.symbol}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('metas')}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
          >
            <Target className="h-4 w-4" aria-hidden="true" />
            <span>Abrir Metas e Faturamento</span>
          </button>
        </div>
      </div>

      {isCurrencyConverted && (
        <p className="-mt-3 text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
          Valores convertidos em tempo real de <strong>{settings.currencySymbol}</strong> para{' '}
          <strong>{activeCurrencySymbol}</strong>
          {displayCurrencyChoice === 'auto' && detectedLocale
            ? ` (país detetado: ${detectedLocale.countryName})`
            : ''}
          .
        </p>
      )}

      {/* Barra de Progresso de Meta de Faturamento (dados reais da base de dados) */}
      <section
        aria-label="Progresso da Meta de Faturamento"
        className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display flex items-center gap-2 text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
              <Target className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Progresso da Meta de Faturamento</span>
            </h2>
            <p className="mt-0.5 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              {goalsLoading && !goalsMetrics
                ? 'A consultar metas e receitas reais na base de dados…'
                : `${goalsCount} meta(s) financeira(s) · ${paidRevenuesCount} registo(s) pago(s) · ${upcomingRevenuesCount} a receber`}
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="font-mono-num text-xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
              {goalProgress.target > 0
                ? `${goalProgress.receivedPct.toFixed(1)}%`
                : '—'}
            </span>
            {onRefreshGoals && (
              <button
                type="button"
                onClick={onRefreshGoals}
                disabled={goalsLoading}
                aria-label="Atualizar meta de faturamento"
                className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs font-semibold text-[#6a381f] hover:bg-[#e9e989] disabled:opacity-50 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${goalsLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">Atualizar</span>
              </button>
            )}
          </div>
        </div>

        {/* Barra de progresso dupla: Pago/Recebido + Fechado/A Receber */}
        <div className="mt-4">
          <div
            role="progressbar"
            aria-label="Percentual pago da meta de faturamento"
            aria-valuenow={Math.round(Math.min(100, goalProgress.receivedPct))}
            aria-valuemin={0}
            aria-valuemax={100}
            className="flex h-4 w-full overflow-hidden rounded-full bg-[#6a381f]/12 dark:bg-[#ffffb3]/15"
          >
            {goalsLoading && !goalsMetrics ? (
              <div className="h-full w-1/3 animate-pulse rounded-full bg-[#6a381f]/25 dark:bg-[#ffffb3]/25" />
            ) : (
              <>
                {goalProgress.barReceivedWidth > 0 && (
                  <div
                    className="h-full bg-[#15803D] transition-all duration-300 dark:bg-[#4CC38A]"
                    style={{ width: `${goalProgress.barReceivedWidth}%` }}
                    title={`Já pago / recebido: ${fmt(goalProgress.received)}`}
                  />
                )}
                {goalProgress.barPendingWidth > 0 && (
                  <div
                    className="h-full bg-[#B45309] transition-all duration-300 dark:bg-[#F59E0B]"
                    style={{ width: `${goalProgress.barPendingWidth}%` }}
                    title={`Fechado / a receber: ${fmt(goalProgress.awaitingFromClosed)}`}
                  />
                )}
              </>
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#15803D] dark:bg-[#4CC38A]" aria-hidden="true" />
                <span>Já pago / recebido</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#B45309] dark:bg-[#F59E0B]" aria-hidden="true" />
                <span>Fechado / a receber</span>
              </span>
            </div>
            {goalProgress.target > 0 && (
              <span className="font-mono-num">
                Fechado acumulado: {goalProgress.closedTotalPct.toFixed(1)}% da meta
              </span>
            )}
          </div>
        </div>

        {/* Quebra numérica real da base de dados */}
        <div className="mt-4 grid gap-3 border-t border-[#6a381f]/15 pt-4 sm:grid-cols-2 lg:grid-cols-4 dark:border-[#ffffb3]/15">
          <div>
            <p className="text-[11px] font-semibold uppercase opacity-70">Meta Total</p>
            <p className="mt-1 font-mono-num text-lg font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
              {fmt(goalProgress.target)}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase opacity-70">Já Pago / Recebido</p>
            <p className="mt-1 font-mono-num text-lg font-extrabold text-[#15803D] dark:text-[#4CC38A]">
              {fmt(goalProgress.received)}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase opacity-70">A Receber / Pendente</p>
            <p className="mt-1 font-mono-num text-lg font-extrabold text-[#B45309] dark:text-[#FBBF24]">
              {fmt(goalProgress.pending)}
            </p>
            {goalProgress.overdue > 0 && (
              <p className="mt-0.5 text-[11px] font-semibold text-[#9A3412] dark:text-[#FB923C]">
                Vencido: {fmt(goalProgress.overdue)}
              </p>
            )}
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase opacity-70">Falta para a Meta</p>
            <p className="mt-1 font-mono-num text-lg font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
              {goalProgress.target > 0 && goalProgress.remaining === 0
                ? 'Meta atingida'
                : fmt(goalProgress.remaining)}
            </p>
          </div>
        </div>

        {/* Estados honestos de configuração ou ausência de meta cadastrada */}
        {!goalsSchemaReady && goalsWarning && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#C2410C]/25 pt-3 text-xs font-semibold text-[#9A3412] dark:text-[#FED7AA]">
            <span>{goalsWarning}</span>
            <button
              type="button"
              onClick={() => onNavigate('metas')}
              className="cursor-pointer underline hover:opacity-80"
            >
              Abrir Metas e Faturamento
            </button>
          </div>
        )}
        {goalsSchemaReady && !goalsLoading && goalProgress.target === 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#6a381f]/15 pt-3 text-xs text-[#6a381f]/80 dark:border-[#ffffb3]/15 dark:text-[#ffffb3]/80">
            <span>
              Ainda não existe nenhuma meta financeira cadastrada na base de dados para esta organização.
            </span>
            <button
              type="button"
              onClick={() => onNavigate('metas')}
              className="cursor-pointer font-semibold text-[#6a381f] underline hover:opacity-80 dark:text-[#ffffb3]"
            >
              Cadastrar meta agora
            </button>
          </div>
        )}
      </section>

      {/* Primary KPIs */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase opacity-70">
            <span>Leads / Oportunidades Ativas</span>
            <Users className="h-4 w-4" />
          </div>
          <p className="mt-2 font-mono-num text-2xl font-extrabold">{stats.activeCount}</p>
          <p className="mt-1 text-[11px] opacity-75">
            {stats.total} no total · {stats.conversion.toFixed(1)}% conversão
          </p>
        </div>

        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase opacity-70">
            <span>Pipeline Estimado</span>
            <TrendingUp className="h-4 w-4" />
          </div>
          <p className="mt-2 font-mono-num text-2xl font-extrabold">
            {fmt(stats.pipelineValue)}
          </p>
          <p className="mt-1 text-[11px] opacity-75">
            Oportunidades em aberto (não é receita recebida)
          </p>
        </div>

        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase opacity-70">
            <span>Vendas Ganhas (CRM)</span>
            <CheckCircle2 className="h-4 w-4" />
          </div>
          <p className="mt-2 font-mono-num text-2xl font-extrabold">
            {fmt(stats.wonValue)}
          </p>
          <p className="mt-1 text-[11px] opacity-75">
            {stats.wonCount} negócio(s) fechado(s)
          </p>
        </div>

        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase opacity-70">
            <span>Foco do Dia</span>
            <CalendarClock className="h-4 w-4" />
          </div>
          <p className="mt-2 font-mono-num text-2xl font-extrabold">{urgentCount}</p>
          <p className="mt-1 text-[11px] opacity-75">
            urgentes hoje · {agendaCount} agendado(s)
          </p>
        </div>
      </div>

      {/* Chart + Quick Access */}
      <div className="grid gap-5 lg:grid-cols-3">
        <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 lg:col-span-2 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <h2 className="font-display mb-4 text-base font-bold">
            Distribuição do Funil por Etapa
          </h2>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.byStage}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis dataKey="stage" tick={{ fontSize: 11, fill: '#6a381f' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6a381f' }} />
                <Tooltip />
                <Bar dataKey="quantidade" name="Leads" fill="#6a381f" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="space-y-3 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <h2 className="font-display text-base font-bold">Acesso Rápido</h2>
          <button
            type="button"
            onClick={() => onNavigate('empresas')}
            className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/60 px-3.5 py-3 text-left text-xs font-semibold hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]"
          >
            <span className="flex items-center gap-2">
              <Building2 className="h-4 w-4" />
              <span>Empresas / Filiais ({companiesCount} / {branchesCount})</span>
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('metas')}
            className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/60 px-3.5 py-3 text-left text-xs font-semibold hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]"
          >
            <span className="flex items-center gap-2">
              <Target className="h-4 w-4" />
              <span>
                Metas ({goalsMetrics ? `${goalsMetrics.completionPercent.toFixed(1)}%` : 'ver'})
              </span>
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('relatorios')}
            className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/60 px-3.5 py-3 text-left text-xs font-semibold hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]"
          >
            <span className="flex items-center gap-2">
              <FileBarChart2 className="h-4 w-4" />
              <span>Relatórios PDF & Excel</span>
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('hoje')}
            className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/60 px-3.5 py-3 text-left text-xs font-semibold hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]"
          >
            <span className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4" />
              <span>Ver Prioridades de Hoje</span>
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>

          {goalsMetrics && (
            <div className="rounded-lg border border-[#6a381f]/15 bg-[#eeee88]/60 p-3 text-xs dark:border-[#ffffb3]/15 dark:bg-[#2f1b0f]">
              <p className="font-bold">Resumo Financeiro Comercial</p>
              <p className="mt-1">Recebido: <strong className="font-mono-num">{fmt(goalsMetrics.receivedRevenue)}</strong></p>
              <p>Pendente: <strong className="font-mono-num">{fmt(goalsMetrics.pendingRevenue)}</strong></p>
              <p>Vencido: <strong className="font-mono-num">{fmt(goalsMetrics.overdueRevenue)}</strong></p>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
