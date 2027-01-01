import { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  MessageCircle,
  Phone,
} from 'lucide-react';
import { CrmSettings, Lead } from '../types/crm';
import {
  buildWhatsappUrl,
  formatCurrency,
  formatPhoneDigits,
  formatPhoneDisplay,
  formatRelativeDateTime,
  getActionTiming,
  getConsecutiveFails,
  getResultTone,
  sortEventsDesc,
} from '../utils/crmHelpers';

interface LeadsTableViewProps {
  leads: Lead[];
  settings: CrmSettings;
  onSelectLead: (leadId: string) => void;
  onOpenNewLead: () => void;
  onStartCall?: (payload: {
    phone: string;
    contactLabel: string;
    leadId?: string;
  }) => void;
  canCreateLead?: boolean;
}

type SortKey = 'name' | 'stage' | 'next' | 'value' | 'updated';

export function LeadsTableView({
  leads,
  settings,
  onSelectLead,
  onOpenNewLead,
  onStartCall,
  canCreateLead = true,
}: LeadsTableViewProps) {
  const [sortKey, setSortKey] = useState<SortKey>('updated');
  const [sortAsc, setSortAsc] = useState(false);
  const now = Date.now();

  const sortedLeads = useMemo(() => {
    const list = [...leads];
    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'name') {
        cmp = a.name.localeCompare(b.name, 'pt');
      } else if (sortKey === 'stage') {
        cmp = a.stage.localeCompare(b.stage, 'pt');
      } else if (sortKey === 'next') {
        const at = a.next?.t ?? Number.MAX_SAFE_INTEGER;
        const bt = b.next?.t ?? Number.MAX_SAFE_INTEGER;
        cmp = at - bt;
      } else if (sortKey === 'value') {
        cmp = (a.estimatedValue || 0) - (b.estimatedValue || 0);
      } else {
        cmp = b.updatedAt - a.updatedAt;
        return sortAsc ? -cmp : cmp;
      }
      return sortAsc ? cmp : -cmp;
    });
    return list;
  }, [leads, sortKey, sortAsc]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc(!sortAsc);
    } else {
      setSortKey(key);
      setSortAsc(key === 'name' || key === 'next');
    }
  };

  if (leads.length === 0) {
    return (
      <main className="mx-auto max-w-[1440px] px-4 pt-3 pb-24 sm:px-6">
        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-8 text-center dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <h2 className="font-display text-lg font-bold text-[#6a381f] dark:text-[#ffffb3]">
            Nenhum lead encontrado
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Ajuste os filtros ativos ou adicione um novo lead para iniciar o acompanhamento comercial.
          </p>
          {canCreateLead && (
            <button
              type="button"
              onClick={onOpenNewLead}
              className="mt-4 inline-flex min-h-[44px] cursor-pointer items-center rounded-lg bg-[#6a381f] px-4 py-2 text-sm font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              Criar primeiro lead
            </button>
          )}
        </div>
      </main>
    );
  }

  return (
    <main
      aria-label="Lista completa de leads"
      className="mx-auto max-w-[1440px] px-4 pt-3 pb-24 sm:px-6 md:pb-10"
    >
      <div className="overflow-hidden rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#6a381f]/20 bg-[#f4f49e] text-xs font-semibold text-[#6a381f]/80 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08] dark:text-[#ffffb3]/80">
                <th className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex cursor-pointer items-center gap-1 hover:text-[#6a381f] dark:hover:text-[#ffffb3]"
                  >
                    <span>Empresa</span>
                    <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th className="px-4 py-3">Contacto</th>
                <th className="px-4 py-3">Produto</th>
                <th className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('stage')}
                    className="inline-flex cursor-pointer items-center gap-1 hover:text-[#6a381f] dark:hover:text-[#ffffb3]"
                  >
                    <span>Etapa</span>
                    <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th className="px-4 py-3">Último contacto</th>
                <th className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('next')}
                    className="inline-flex cursor-pointer items-center gap-1 hover:text-[#6a381f] dark:hover:text-[#ffffb3]"
                  >
                    <span>Próxima ação</span>
                    <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('value')}
                    className="inline-flex cursor-pointer items-center justify-end gap-1 hover:text-[#6a381f] dark:hover:text-[#ffffb3]"
                  >
                    <span>Valor</span>
                    <ArrowDownUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#6a381f]/15 dark:divide-[#ffffb3]/15">
              {sortedLeads.map((lead) => {
                const sortedEvs = sortEventsDesc(lead.events);
                const last = sortedEvs[0];
                const latestNoteEvent = sortedEvs.find(
                  (ev) => ev.note && ev.note.trim().length > 0,
                );
                const lastTone = last ? getResultTone(last.res) : 'neutral';
                const fails = getConsecutiveFails(lead);
                const timing = getActionTiming(lead.next, now);
                const phoneDigits = formatPhoneDigits(lead.phone);

                return (
                  <tr
                    key={lead.id}
                    onClick={() => onSelectLead(lead.id)}
                    className="cursor-pointer transition-colors hover:bg-[#f6f6a4] dark:hover:bg-[#2f1b0f]"
                  >
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#6a381f] dark:text-[#ffffb3]">
                        {lead.name}
                      </div>
                      <div className="text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                        {lead.source}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-[#6a381f] dark:text-[#ffffb3]">
                        {lead.contact || 'Sem contacto'}
                      </div>
                      <div className="font-mono-num text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                        {lead.phone ? formatPhoneDisplay(lead.phone) : '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[#6a381f] dark:text-[#ffffb3]">
                      {lead.product}
                    </td>
                    <td className="px-4 py-3 font-medium text-[#6a381f] dark:text-[#ffffb3]">
                      {lead.stage}
                    </td>
                    <td className="px-4 py-3">
                      {last ? (
                        <div>
                          <span
                            className={`text-xs font-medium ${
                              lastTone === 'positive'
                                ? 'text-[#15803D] dark:text-[#4CC38A]'
                                : lastTone === 'negative'
                                  ? 'text-[#C2410C] dark:text-[#FB923C]'
                                  : 'text-[#6a381f] dark:text-[#ffffb3]'
                            }`}
                          >
                            {last.type}: {last.res}
                          </span>
                          {latestNoteEvent && (
                            <p className="mt-0.5 line-clamp-1 max-w-[220px] text-[11px] text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                              {latestNoteEvent.note}
                            </p>
                          )}
                          {fails >= 2 && (
                            <div className="text-xs text-[#C2410C] dark:text-[#FB923C]">
                              {fails} sem resposta
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                          Sem contacto
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {lead.next ? (
                        <span
                          className={`tabular-nums text-xs font-medium ${
                            timing === 'overdue'
                              ? 'text-[#C2410C] dark:text-[#FB923C]'
                              : 'text-[#6a381f] dark:text-[#ffffb3]'
                          }`}
                        >
                          {lead.next.label} ·{' '}
                          {formatRelativeDateTime(lead.next.t, now)}
                        </span>
                      ) : (
                        <span className="text-xs text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                          —
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-xs font-medium text-[#6a381f] dark:text-[#ffffb3]">
                      {formatCurrency(
                        lead.estimatedValue,
                        settings.currencySymbol,
                      )}
                    </td>
                    <td
                      className="px-4 py-3 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {phoneDigits && (
                          <>
                            <a
                              href={buildWhatsappUrl(lead, settings)}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`WhatsApp ${lead.name}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#6a381f]/25 text-[#15803D] hover:bg-[#E2F4EC] dark:border-[#ffffb3]/25 dark:text-[#4CC38A] dark:hover:bg-[#14352A]"
                            >
                              <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            </a>
                            <button
                              type="button"
                              onClick={() => {
                                const phone = lead.phone?.trim() || `+${phoneDigits}`;
                                const label = lead.contact
                                  ? `${lead.contact} — ${lead.name}`
                                  : lead.name;
                                if (onStartCall) {
                                  onStartCall({
                                    phone,
                                    contactLabel: label,
                                    leadId: lead.id,
                                  });
                                } else {
                                  window.location.href = `tel:+${phoneDigits}`;
                                }
                              }}
                              aria-label={`Ligar ${lead.name}`}
                              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[#6a381f]/25 text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                            >
                              <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
