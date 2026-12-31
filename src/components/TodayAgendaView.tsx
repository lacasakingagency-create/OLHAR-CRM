import {
  AlertTriangle,
  CalendarClock,
  ChevronRight,
  Clock,
  MessageCircle,
  Phone,
  Sparkles,
} from 'lucide-react';
import { CrmSettings, Lead } from '../types/crm';
import {
  buildWhatsappUrl,
  formatPhoneDigits,
  formatRelativeDateTime,
  getActionTiming,
  getConsecutiveFails,
  getIdleDays,
  isTerminalStage,
  sortEventsDesc,
} from '../utils/crmHelpers';

interface TodayAgendaViewProps {
  leads: Lead[];
  settings: CrmSettings;
  onSelectLead: (leadId: string) => void;
  onOpenNewLead: () => void;
  onStartCall?: (payload: {
    phone: string;
    contactLabel: string;
    leadId?: string;
  }) => void;
}

export function TodayAgendaView({
  leads,
  settings,
  onSelectLead,
  onOpenNewLead,
  onStartCall,
}: TodayAgendaViewProps) {
  const now = Date.now();
  const activeLeads = leads.filter((l) => !isTerminalStage(l.stage));

  const overdue = activeLeads
    .filter((l) => getActionTiming(l.next, now) === 'overdue')
    .sort((a, b) => (a.next?.t || 0) - (b.next?.t || 0));

  const dueToday = activeLeads
    .filter((l) => getActionTiming(l.next, now) === 'today')
    .sort((a, b) => (a.next?.t || 0) - (b.next?.t || 0));

  const stalled = activeLeads.filter((l) => {
    const idle = getIdleDays(l, now);
    const fails = getConsecutiveFails(l);
    const timing = getActionTiming(l.next, now);
    if (timing === 'overdue' || timing === 'today') return false;
    return (idle !== null && idle >= 5) || fails >= 3;
  });

  const firstTouch = activeLeads.filter(
    (l) => l.events.length === 0 && !l.next,
  );

  const upcoming = activeLeads
    .filter((l) => getActionTiming(l.next, now) === 'upcoming')
    .sort((a, b) => (a.next?.t || 0) - (b.next?.t || 0));

  const sections = [
    {
      id: 'overdue',
      title: 'Ações em atraso',
      subtitle: 'Follow-ups ou visitas cuja hora já passou',
      items: overdue,
      tone: 'alert' as const,
      icon: AlertTriangle,
    },
    {
      id: 'today',
      title: 'Agenda de hoje',
      subtitle: 'Visitas e chamadas programadas para hoje',
      items: dueToday,
      tone: 'warm' as const,
      icon: CalendarClock,
    },
    {
      id: 'first-touch',
      title: 'Novos leads por contactar',
      subtitle: 'Leads adicionados recentemente sem primeiro contacto',
      items: firstTouch,
      tone: 'neutral' as const,
      icon: Sparkles,
    },
    {
      id: 'stalled',
      title: 'Atenção: parados ou sem resposta',
      subtitle: 'Sem contacto há 5+ dias ou com 3+ tentativas seguidas sem resposta',
      items: stalled,
      tone: 'alert' as const,
      icon: Clock,
    },
    {
      id: 'upcoming',
      title: 'Próximos dias',
      subtitle: 'Agenda futura confirmada',
      items: upcoming,
      tone: 'neutral' as const,
      icon: CalendarClock,
    },
  ];

  const nonEmptySections = sections.filter((s) => s.items.length > 0);

  return (
    <main
      aria-label="Agenda de prospecção de hoje"
      className="mx-auto max-w-[1440px] px-4 pt-3 pb-24 sm:px-6 md:pb-10"
    >
      {nonEmptySections.length === 0 ? (
        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-8 text-center dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <h2 className="font-display text-lg font-bold text-[#6a381f] dark:text-[#ffffb3]">
            Agenda de prospecção limpa
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Não tem follow-ups em atraso nem novos leads pendentes. Adicione um novo lead ou consulte o funil completo.
          </p>
          <button
            type="button"
            onClick={onOpenNewLead}
            className="mt-4 inline-flex min-h-[44px] cursor-pointer items-center rounded-lg bg-[#6a381f] px-4 py-2 text-sm font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
          >
            Adicionar novo lead
          </button>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {nonEmptySections.map((sec) => {
            const Icon = sec.icon;
            return (
              <section
                key={sec.id}
                className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
              >
                <div className="flex items-start justify-between gap-3 border-b border-[#6a381f]/15 px-4 py-3.5 dark:border-[#ffffb3]/15">
                  <div>
                    <div className="flex items-center gap-2">
                      <Icon
                        className={`h-4 w-4 ${
                          sec.tone === 'alert'
                            ? 'text-[#C2410C] dark:text-[#FB923C]'
                            : 'text-[#6a381f] dark:text-[#ffffb3]'
                        }`}
                        aria-hidden="true"
                      />
                      <h2 className="font-display text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
                        {sec.title}
                      </h2>
                    </div>
                    <p className="mt-0.5 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                      {sec.subtitle}
                    </p>
                  </div>
                  <span className="font-mono-num text-sm font-semibold text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                    {sec.items.length}
                  </span>
                </div>

                <ul className="divide-y divide-[#6a381f]/15 dark:divide-[#ffffb3]/15">
                  {sec.items.map((lead) => {
                    const last = sortEventsDesc(lead.events)[0];
                    const fails = getConsecutiveFails(lead);
                    const idle = getIdleDays(lead, now);
                    const phoneDigits = formatPhoneDigits(lead.phone);

                    return (
                      <li
                        key={lead.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#f6f6a4] dark:hover:bg-[#2f1b0f]"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectLead(lead.id)}
                          className="min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f]"
                        >
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-[#6a381f] dark:text-[#ffffb3]">
                              {lead.name}
                            </span>
                            <span className="text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                              · {lead.stage}
                            </span>
                          </div>

                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                            <span>{lead.product}</span>
                            {lead.contact && <span>· {lead.contact}</span>}
                            {lead.next && (
                              <span
                                className={`font-medium tabular-nums ${
                                  sec.tone === 'alert'
                                    ? 'text-[#C2410C] dark:text-[#FB923C]'
                                    : 'text-[#6a381f] dark:text-[#ffffb3]'
                                }`}
                              >
                                · {lead.next.label} ({formatRelativeDateTime(lead.next.t, now)})
                              </span>
                            )}
                            {!lead.next && last && (
                              <span>
                                · Último: {last.type} ({last.res})
                              </span>
                            )}
                            {fails >= 3 && (
                              <span className="font-medium text-[#C2410C] dark:text-[#FB923C]">
                                · {fails} sem resposta
                              </span>
                            )}
                            {idle !== null && idle >= 5 && (
                              <span className="font-medium tabular-nums text-[#C2410C] dark:text-[#FB923C]">
                                · parado há {idle}d
                              </span>
                            )}
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {phoneDigits && (
                            <>
                              <a
                                href={buildWhatsappUrl(lead, settings)}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Enviar WhatsApp para ${lead.name}`}
                                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 text-xs font-medium text-[#15803D] transition-colors hover:bg-[#E2F4EC] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#4CC38A] dark:hover:bg-[#14352A]"
                              >
                                <MessageCircle className="h-4 w-4" aria-hidden="true" />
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
                                aria-label={`Ligar para ${lead.name}`}
                                className="inline-flex min-h-[40px] min-w-[40px] cursor-pointer items-center justify-center rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 text-xs font-medium text-[#6a381f] transition-colors hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                              >
                                <Phone className="h-4 w-4" aria-hidden="true" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => onSelectLead(lead.id)}
                            aria-label={`Abrir ficha de ${lead.name}`}
                            className="inline-flex min-h-[40px] cursor-pointer items-center gap-1 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-semibold text-[#6a381f] transition-colors hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                          >
                            <span>Abrir</span>
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
