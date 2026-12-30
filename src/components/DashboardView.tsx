import { useMemo } from 'react';
import {
  ArrowRight,
  Building2,
  CalendarClock,
  CheckCircle2,
  FileBarChart2,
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
import { formatCurrency, isTerminalStage } from '../utils/crmHelpers';

interface DashboardViewProps {
  leads: Lead[];
  settings: CrmSettings;
  urgentCount: number;
  agendaCount: number;
  companiesCount: number;
  branchesCount: number;
  goalsMetrics?: GoalsDashboardMetrics | null;
  onNavigate: (view: ViewMode) => void;
}

export function DashboardView({
  leads,
  settings,
  urgentCount,
  agendaCount,
  companiesCount,
  branchesCount,
  goalsMetrics,
  onNavigate,
}: DashboardViewProps) {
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

  return (
    <main className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 pb-24 sm:px-6 md:pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
            Dashboard Executivo
          </h1>
          <p className="mt-0.5 text-sm text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Visão integrada de vendas, pipeline, estrutura empresarial e metas comerciais em tempo real.
          </p>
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
            {formatCurrency(stats.pipelineValue, settings.currencySymbol)}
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
            {formatCurrency(stats.wonValue, settings.currencySymbol)}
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
              <p className="mt-1">Recebido: <strong className="font-mono-num">{formatCurrency(goalsMetrics.receivedRevenue, settings.currencySymbol)}</strong></p>
              <p>Pendente: <strong className="font-mono-num">{formatCurrency(goalsMetrics.pendingRevenue, settings.currencySymbol)}</strong></p>
              <p>Vencido: <strong className="font-mono-num">{formatCurrency(goalsMetrics.overdueRevenue, settings.currencySymbol)}</strong></p>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
