import { CrmSettings, Lead } from '../types/crm';
import {
  formatCurrency,
  getActionTiming,
  getEndOfToday,
  isTerminalStage,
  isVisitAction,
} from '../utils/crmHelpers';

interface TodaySummaryProps {
  leads: Lead[];
  settings: CrmSettings;
  onSelectTodayView: () => void;
}

export function TodaySummary({
  leads,
  settings,
  onSelectTodayView,
}: TodaySummaryProps) {
  const now = Date.now();
  const endDay = getEndOfToday(now);

  const activeLeads = leads.filter((l) => !isTerminalStage(l.stage));
  const dueUntilToday = activeLeads.filter((l) => l.next && l.next.t <= endDay);
  const visitsToday = dueUntilToday.filter(
    (l) => l.next && isVisitAction(l.next.label),
  ).length;
  const followUpsToday = dueUntilToday.length - visitsToday;
  const overdueCount = activeLeads.filter(
    (l) => getActionTiming(l.next, now) === 'overdue',
  ).length;

  const wonLeads = leads.filter((l) => l.stage === 'Ganho');
  const closedLeads = leads.filter((l) => isTerminalStage(l.stage));
  const conversionRate =
    closedLeads.length > 0
      ? Math.round((wonLeads.length / closedLeads.length) * 100)
      : null;

  const pipelineValue = activeLeads.reduce(
    (sum, l) => sum + (l.estimatedValue || 0),
    0,
  );

  return (
    <section
      aria-label="Resumo operacional de prospecção"
      className="mx-auto max-w-[1440px] px-4 pt-4 sm:px-6"
    >
      <div className="grid grid-cols-2 divide-y divide-[#6a381f]/15 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] sm:grid-cols-4 sm:divide-x sm:divide-y-0 lg:grid-cols-5 dark:divide-[#ffffb3]/15 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
        <button
          type="button"
          onClick={onSelectTodayView}
          className="flex cursor-pointer flex-col justify-between p-3.5 text-left transition-colors hover:bg-[#f6f6a4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] sm:p-4 dark:hover:bg-[#2f1b0f]"
        >
          <span className="text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Follow-ups hoje
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-display tabular-nums text-2xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
              {followUpsToday}
            </span>
            <span className="text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              pendentes
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={onSelectTodayView}
          className="flex cursor-pointer flex-col justify-between border-l border-[#6a381f]/15 p-3.5 text-left transition-colors hover:bg-[#f6f6a4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] sm:border-l-0 sm:p-4 dark:border-[#ffffb3]/15 dark:hover:bg-[#2f1b0f]"
        >
          <span className="text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Visitas e demos
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-display tabular-nums text-2xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
              {visitsToday}
            </span>
            <span className="text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              para hoje
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={onSelectTodayView}
          className="flex cursor-pointer flex-col justify-between p-3.5 text-left transition-colors hover:bg-[#f6f6a4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] sm:p-4 dark:hover:bg-[#2f1b0f]"
        >
          <span className="text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Ações em atraso
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`font-display tabular-nums text-2xl font-extrabold ${
                overdueCount > 0
                  ? 'text-[#C2410C] dark:text-[#FB923C]'
                  : 'text-[#6a381f] dark:text-[#ffffb3]'
              }`}
            >
              {overdueCount}
            </span>
            <span className="text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              {overdueCount > 0 ? 'prioridade' : 'em dia'}
            </span>
          </div>
        </button>

        <div className="flex flex-col justify-between border-l border-[#6a381f]/15 p-3.5 sm:border-l-0 sm:p-4 dark:border-[#ffffb3]/15">
          <span className="text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Ativos no funil
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-display tabular-nums text-2xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
              {activeLeads.length}
            </span>
            <span className="truncate font-mono-num text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              {pipelineValue > 0
                ? formatCurrency(pipelineValue, settings.currencySymbol)
                : 'leads'}
            </span>
          </div>
        </div>

        <div className="col-span-2 flex flex-col justify-between p-3.5 sm:col-span-4 sm:p-4 lg:col-span-1">
          <span className="text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Negócios ganhos
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-display tabular-nums text-2xl font-extrabold text-[#15803D] dark:text-[#4CC38A]">
              {wonLeads.length}
            </span>
            <span className="tabular-nums text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              {conversionRate !== null
                ? `${conversionRate}% conversão`
                : `${leads.length} total`}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
