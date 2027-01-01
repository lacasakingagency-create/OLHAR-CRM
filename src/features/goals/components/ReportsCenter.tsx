import { useEffect, useMemo, useState } from 'react';
import { Download, FileBarChart2, FileSpreadsheet, RefreshCw } from 'lucide-react';
import type { AuthUser, CrmSettings } from '../../../types/crm';
import {
  fetchGoalsState,
  type GoalsStateResponse,
} from '../services/goalsClient';
import {
  ALL_REPORTS_CATALOG,
  buildReportDataset,
  exportReportToExcel,
  exportReportToPdf,
  type ReportId,
} from '../utils/reportExporter';

import { hasPermission } from '../../rbac/rbacEngine';
import { logTeamAuditEvent } from '../../team/services/teamClient';
import type { EffectivePermissions } from '../../../types/rbac';

interface ReportsCenterProps {
  authUser: AuthUser;
  organizationId?: string;
  settings: CrmSettings;
  effectivePermissions?: EffectivePermissions | null;
}

export function ReportsCenter({
  authUser,
  organizationId,
  settings,
  effectivePermissions = null,
}: ReportsCenterProps) {
  const canExportReports =
    !effectivePermissions || hasPermission(effectivePermissions, 'reports', 'export');
  const [selectedReport, setSelectedReport] = useState<ReportId>('monthly_billing');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<GoalsStateResponse | null>(null);

  const load = async () => {
    if (!organizationId) return;
    setLoading(true);
    setError(null);
    const res = await fetchGoalsState({ organizationId, userId: authUser.id });
    if (res.ok && res.data) {
      setState(res.data);
    } else {
      setError(res.error || 'Erro ao carregar dados para relatórios.');
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, [organizationId]);

  const memberNames = useMemo(
    () => new Map((state?.members || []).map((m) => [m.userId, m.displayName])),
    [state?.members],
  );

  const dataset = useMemo(() => {
    return buildReportDataset(selectedReport, {
      revenues: state?.revenues || [],
      goals: state?.goals || [],
      branchRanking: state?.branchRanking || [],
      sellerRanking: state?.sellerRanking || [],
      commissions: state?.commissions || [],
      currencySymbol: settings.currencySymbol,
      memberNames,
    });
  }, [selectedReport, state, settings.currencySymbol, memberNames]);

  return (
    <main className="mx-auto max-w-[1440px] space-y-5 px-4 py-6 pb-24 sm:px-6 md:pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display flex items-center gap-2 text-2xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
            <FileBarChart2 className="h-6 w-6" aria-hidden="true" />
            <span>Relatórios</span>
          </h1>
          <p className="mt-0.5 text-sm text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Pré-visualização e exportação real em PDF e Excel a partir dos registos da base de dados.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-semibold dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
          {canExportReports && (
            <>
              <button
                type="button"
                onClick={() => {
                  exportReportToPdf(dataset);
                  if (organizationId) {
                    void logTeamAuditEvent({
                      organizationId,
                      action: 'report_exported',
                      summary: `Relatório "${dataset.title}" exportado em PDF.`,
                      metadata: { reportId: selectedReport, format: 'pdf' },
                    });
                  }
                }}
                className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3.5 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Exportar PDF</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  exportReportToExcel(dataset);
                  if (organizationId) {
                    void logTeamAuditEvent({
                      organizationId,
                      action: 'report_exported',
                      summary: `Relatório "${dataset.title}" exportado em Excel.`,
                      metadata: { reportId: selectedReport, format: 'excel' },
                    });
                  }
                }}
                className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/30 bg-[#f4f49e] px-3.5 text-xs font-semibold text-[#6a381f] hover:bg-[#e7e78a] dark:border-[#ffffb3]/30 dark:bg-[#2f1b0f] dark:text-[#ffffb3]"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Exportar Excel</span>
              </button>
            </>
          )}
        </div>
      </div>

      {state && !state.schemaReady && (
        <div role="alert" className="rounded-xl border border-[#C2410C]/40 bg-[#FDEADF] px-4 py-3 text-xs font-semibold text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]">
          {state.warning || 'A migration 0011 ainda não foi aplicada no Supabase remoto.'}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-[#C2410C]/40 bg-[#FDEADF] px-4 py-3 text-xs font-semibold text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]">
          {error}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {ALL_REPORTS_CATALOG.map((rep) => {
          const active = selectedReport === rep.id;
          return (
            <button
              key={rep.id}
              type="button"
              onClick={() => setSelectedReport(rep.id)}
              className={`cursor-pointer rounded-xl border p-3.5 text-left transition-colors ${
                active
                  ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                  : 'border-[#6a381f]/20 bg-[#ffffb3] text-[#6a381f] hover:bg-[#f4f49e]/70 dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:text-[#ffffb3]'
              }`}
            >
              <p className="font-display text-sm font-bold">{rep.label}</p>
              <p className="mt-1 text-[11px] opacity-80">{rep.description}</p>
            </button>
          );
        })}
      </div>

      {/* Preview Table */}
      <section className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
        <div className="mb-3">
          <h2 className="font-display text-base font-bold">{dataset.title}</h2>
          <p className="text-xs opacity-75">{dataset.subtitle}</p>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#6a381f]/20 bg-[#f4f49e]/70 text-[11px] uppercase dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
            <tr>
              {dataset.headers.map((h) => (
                <th key={h} className="px-3 py-2.5 whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
            {dataset.rows.length === 0 ? (
              <tr>
                <td colSpan={dataset.headers.length} className="px-3 py-8 text-center opacity-70">
                  Sem dados reais registados para este relatório.
                </td>
              </tr>
            ) : (
              dataset.rows.map((row, idx) => (
                <tr key={idx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-3 py-2.5 font-mono-num whitespace-nowrap">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </main>
  );
}
