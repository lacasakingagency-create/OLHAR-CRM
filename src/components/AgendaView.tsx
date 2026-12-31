import { useMemo, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  Check,
  Clock,
  Edit3,
  FileText,
  MessageCircle,
  Phone,
  X,
} from 'lucide-react';
import { CrmSettings, Lead } from '../types/crm';
import {
  buildWhatsappUrl,
  formatFullDatePt,
  formatFullDateTimePt,
  formatPhoneDigits,
  formatTimePt,
  formatWeekdayPt,
  getActionTiming,
  isTerminalStage,
  sortEventsDesc,
  toDatetimeLocalValue,
} from '../utils/crmHelpers';

interface AgendaViewProps {
  leads: Lead[];
  settings: CrmSettings;
  onSelectLead: (leadId: string) => void;
  onUpdateLead: (updated: Lead) => Promise<{ ok: boolean; error?: string }>;
  onStartCall?: (payload: {
    phone: string;
    contactLabel: string;
    leadId?: string;
  }) => void;
}

type AgendaFilter = 'all' | 'upcoming' | 'overdue' | 'past';

interface AgendaEntry {
  key: string;
  lead: Lead;
  timestamp: number;
  title: string;
  whatWillBeTreated: string;
  notesSpoken: { id: string; t: number; type: string; note: string }[];
  status: 'overdue' | 'today' | 'upcoming' | 'past';
  isCurrentNext: boolean;
}

export function AgendaView({
  leads,
  settings,
  onSelectLead,
  onUpdateLead,
  onStartCall,
}: AgendaViewProps) {
  const [filter, setFilter] = useState<AgendaFilter>('all');
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editTopic, setEditTopic] = useState('');
  const [editLabel, setEditLabel] = useState('');
  const [editWhen, setEditWhen] = useState('');

  const [showNewBooking, setShowNewBooking] = useState(false);
  const [bookingLeadId, setBookingLeadId] = useState(leads[0]?.id || '');
  const [bookingLabel, setBookingLabel] = useState('Reunião / Visita');
  const [bookingWhen, setBookingWhen] = useState(
    toDatetimeLocalValue(Date.now() + 24 * 3600 * 1000),
  );
  const [bookingTopic, setBookingTopic] = useState('');
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const now = Date.now();

  const entries = useMemo(() => {
    const list: AgendaEntry[] = [];

    for (const lead of leads) {
      const spokenNotes = sortEventsDesc(lead.events)
        .filter((ev) => ev.note && ev.note.trim().length > 0)
        .map((ev) => ({
          id: ev.id,
          t: ev.t,
          type: ev.type,
          note: ev.note,
        }));

      if (lead.next) {
        const timing = getActionTiming(lead.next, now) || 'upcoming';
        const status =
          isTerminalStage(lead.stage) && lead.next.t < now ? 'past' : timing;

        list.push({
          key: `next-${lead.id}`,
          lead,
          timestamp: lead.next.t,
          title: lead.next.label,
          whatWillBeTreated:
            lead.next.topic?.trim() ||
            lead.generalNotes?.trim() ||
            lead.next.label,
          notesSpoken: spokenNotes,
          status,
          isCurrentNext: true,
        });
      }

      for (const ev of lead.events) {
        if (ev.appt && (!lead.next || Math.abs(ev.appt - lead.next.t) > 60000)) {
          const isPast = ev.appt < now;
          list.push({
            key: `ev-appt-${lead.id}-${ev.id}`,
            lead,
            timestamp: ev.appt,
            title: `${ev.type} · Marcação`,
            whatWillBeTreated:
              ev.note?.trim() || lead.generalNotes?.trim() || 'Atendimento agendado',
            notesSpoken: spokenNotes,
            status: isPast
              ? 'past'
              : getActionTiming({ t: ev.appt, label: '' }, now) || 'upcoming',
            isCurrentNext: false,
          });
        }
      }
    }

    list.sort((a, b) => a.timestamp - b.timestamp);
    return list;
  }, [leads, now]);

  const filteredEntries = useMemo(() => {
    if (filter === 'all') return entries;
    if (filter === 'upcoming') {
      return entries.filter((e) => e.status === 'today' || e.status === 'upcoming');
    }
    if (filter === 'overdue') {
      return entries.filter((e) => e.status === 'overdue');
    }
    return entries.filter((e) => e.status === 'past');
  }, [entries, filter]);

  const startEditEntry = (entry: AgendaEntry) => {
    setEditingKey(entry.key);
    setEditLabel(entry.title);
    setEditTopic(entry.lead.next?.topic || entry.whatWillBeTreated);
    setEditWhen(toDatetimeLocalValue(entry.timestamp));
  };

  const saveEditEntry = async (entry: AgendaEntry) => {
    if (saving) return;
    const ts = new Date(editWhen).getTime();
    if (!editLabel.trim() || Number.isNaN(ts)) {
      setBookingError('Indique o título e uma data/hora válida.');
      return;
    }
    setSaving(true);
    setBookingError(null);
    try {
      const res = await onUpdateLead({
        ...entry.lead,
        next: {
          t: ts,
          label: editLabel.trim(),
          topic: editTopic.trim() || undefined,
        },
        updatedAt: Date.now(),
      });
      if (res.ok) {
        setEditingKey(null);
      } else {
        setBookingError(res.error || 'Erro ao atualizar marcação no Supabase.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setBookingError(null);
    const target = leads.find((l) => String(l.id) === String(bookingLeadId));
    if (!target) {
      setBookingError('Selecione um lead.');
      return;
    }
    const ts = new Date(bookingWhen).getTime();
    if (!bookingWhen || Number.isNaN(ts)) {
      setBookingError('Escolha a data e hora da marcação.');
      return;
    }

    setSaving(true);
    try {
      const res = await onUpdateLead({
        ...target,
        stage: target.stage === 'Novo lead' ? 'Visita agendada' : target.stage,
        next: {
          t: ts,
          label: bookingLabel.trim() || 'Marcação agendada',
          topic: bookingTopic.trim() || undefined,
        },
        updatedAt: Date.now(),
      });
      if (res.ok) {
        setShowNewBooking(false);
        setBookingTopic('');
      } else {
        setBookingError(res.error || 'Erro ao guardar marcação no Supabase.');
      }
    } finally {
      setSaving(false);
    }
  };

  const counts = {
    all: entries.length,
    upcoming: entries.filter((e) => e.status === 'today' || e.status === 'upcoming').length,
    overdue: entries.filter((e) => e.status === 'overdue').length,
    past: entries.filter((e) => e.status === 'past').length,
  };

  return (
    <main
      aria-label="Agenda de marcações"
      className="mx-auto max-w-[1440px] px-4 pt-3 pb-24 sm:px-6 md:pb-10"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
        <div>
          <h2 className="font-display text-lg font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
            Agenda de marcações
          </h2>
          <p className="text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Todas as marcações com hora, dia, mês, ano, resumo do que se falou e pauta do que será tratado.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Filtrar marcações"
            className="flex flex-wrap items-center gap-1 rounded-lg bg-[#f4f49e] p-1 dark:bg-[#1a0e08]"
          >
            {(
              [
                { id: 'all', label: `Todas (${counts.all})` },
                { id: 'upcoming', label: `Próximas (${counts.upcoming})` },
                { id: 'overdue', label: `Atrasadas (${counts.overdue})` },
                { id: 'past', label: `Passadas (${counts.past})` },
              ] as { id: AgendaFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={filter === tab.id}
                onClick={() => setFilter(tab.id)}
                className={`min-h-[36px] shrink-0 cursor-pointer whitespace-nowrap rounded-md px-3 text-xs font-semibold tabular-nums transition-colors ${
                  filter === tab.id
                    ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                    : 'text-[#6a381f]/75 hover:text-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:text-[#ffffb3]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {leads.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setBookingLeadId(leads[0].id);
                setShowNewBooking(!showNewBooking);
              }}
              className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#6a381f] px-3.5 py-2 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
            >
              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
              <span>Nova marcação</span>
            </button>
          )}
        </div>
      </div>

      {showNewBooking && (
        <form
          onSubmit={handleCreateBooking}
          className="mb-4 space-y-3 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
              Agendar nova marcação
            </h3>
            <button
              type="button"
              onClick={() => setShowNewBooking(false)}
              aria-label="Fechar formulário"
              className="cursor-pointer text-[#6a381f]/75 hover:text-[#6a381f] dark:text-[#ffffb3]/75"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {bookingError && (
            <p className="text-xs font-semibold text-[#C2410C] dark:text-[#FB923C]">
              {bookingError}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                Cliente / Lead
              </label>
              <select
                value={bookingLeadId}
                onChange={(e) => setBookingLeadId(e.target.value)}
                className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                Tipo de marcação
              </label>
              <input
                type="text"
                value={bookingLabel}
                onChange={(e) => setBookingLabel(e.target.value)}
                placeholder="Ex: Reunião comercial com cliente"
                className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                Data e hora (dia, mês, ano e hora)
              </label>
              <input
                type="datetime-local"
                value={bookingWhen}
                onChange={(e) => setBookingWhen(e.target.value)}
                className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 font-mono-num text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              O que será tratado nesta marcação
            </label>
            <textarea
              rows={2}
              value={bookingTopic}
              onChange={(e) => setBookingTopic(e.target.value)}
              placeholder="Descreva os pontos, proposta ou demonstração que será tratada..."
              className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewBooking(false)}
              className="min-h-[38px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-3.5 text-xs font-medium text-[#6a381f] dark:border-[#ffffb3]/25 dark:text-[#ffffb3]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="min-h-[38px] cursor-pointer rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              Guardar marcação
            </button>
          </div>
        </form>
      )}

      {filteredEntries.length === 0 ? (
        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-8 text-center dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <Calendar className="mx-auto h-8 w-8 text-[#6a381f]/75 dark:text-[#ffffb3]/75" aria-hidden="true" />
          <h3 className="font-display mt-3 text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
            Sem marcações nesta vista
          </h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Quando agendar uma visita, reunião ou follow-up num lead, a hora, o dia, o mês, o ano, o histórico do que se falou e o que será tratado aparecerão aqui.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredEntries.map((entry) => {
            const phoneDigits = formatPhoneDigits(entry.lead.phone);
            const isEditingThis = editingKey === entry.key;

            return (
              <article
                key={entry.key}
                className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 sm:p-5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#6a381f]/15 pb-3.5 dark:border-[#ffffb3]/15">
                  <div className="flex flex-wrap items-start gap-4">
                    <div className="min-w-[190px] rounded-lg border border-[#6a381f]/20 bg-[#f4f49e] px-3.5 py-2.5 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                      <div className="flex items-center gap-1.5">
                        <Clock
                          className={`h-4 w-4 shrink-0 ${
                            entry.status === 'overdue'
                              ? 'text-[#C2410C] dark:text-[#FB923C]'
                              : 'text-[#6a381f] dark:text-[#ffffb3]'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="font-display font-mono-num text-xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
                          {formatTimePt(entry.timestamp)}
                        </span>
                        <span
                          className={`ml-auto text-xs font-semibold ${
                            entry.status === 'overdue'
                              ? 'text-[#C2410C] dark:text-[#FB923C]'
                              : entry.status === 'today'
                                ? 'text-[#6a381f] dark:text-[#ffffb3]'
                                : entry.status === 'past'
                                  ? 'text-[#6a381f]/70 dark:text-[#ffffb3]/70'
                                  : 'text-[#15803D] dark:text-[#4CC38A]'
                          }`}
                        >
                          {entry.status === 'overdue'
                            ? 'Em atraso'
                            : entry.status === 'today'
                              ? 'Hoje'
                              : entry.status === 'past'
                                ? 'Passada'
                                : 'Agendada'}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-semibold text-[#6a381f] dark:text-[#ffffb3]">
                        {formatFullDatePt(entry.timestamp)}
                      </div>
                      <div className="text-[11px] text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                        {formatWeekdayPt(entry.timestamp)}
                      </div>
                    </div>

                    <div>
                      <button
                        type="button"
                        onClick={() => onSelectLead(entry.lead.id)}
                        className="font-display cursor-pointer text-left text-lg font-extrabold text-[#6a381f] hover:underline dark:text-[#ffffb3]"
                      >
                        {entry.lead.name}
                      </button>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                        <span className="font-semibold text-[#6a381f] dark:text-[#ffffb3]">
                          {entry.title}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{entry.lead.contact || 'Sem contacto'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{entry.lead.product}</span>
                        <span aria-hidden="true">·</span>
                        <span>Etapa: {entry.lead.stage}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {phoneDigits && (
                      <>
                        <a
                          href={buildWhatsappUrl(entry.lead, settings)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-semibold text-[#15803D] hover:bg-[#E2F4EC] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#4CC38A]"
                        >
                          <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>WhatsApp</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            const phone =
                              entry.lead.phone?.trim() || `+${phoneDigits}`;
                            const label = entry.lead.contact
                              ? `${entry.lead.contact} — ${entry.lead.name}`
                              : entry.lead.name;
                            if (onStartCall) {
                              onStartCall({
                                phone,
                                contactLabel: label,
                                leadId: entry.lead.id,
                              });
                            } else {
                              window.location.href = `tel:+${phoneDigits}`;
                            }
                          }}
                          className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                        >
                          <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Ligar</span>
                        </button>
                      </>
                    )}
                    {entry.isCurrentNext && (
                      <button
                        type="button"
                        onClick={() =>
                          isEditingThis
                            ? setEditingKey(null)
                            : startEditEntry(entry)
                        }
                        className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isEditingThis ? 'Cancelar' : 'Editar pauta'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectLead(entry.lead.id)}
                      className="inline-flex min-h-[38px] cursor-pointer items-center rounded-lg bg-[#6a381f] px-3.5 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
                    >
                      Abrir ficha
                    </button>
                  </div>
                </div>

                {isEditingThis && (
                  <div className="mt-3 space-y-2.5 rounded-lg border border-[#6a381f]/20 bg-[#f4f49e] p-3.5 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                          Título da marcação
                        </label>
                        <input
                          type="text"
                          value={editLabel}
                          onChange={(e) => setEditLabel(e.target.value)}
                          className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                          Dia, mês, ano e hora
                        </label>
                        <input
                          type="datetime-local"
                          value={editWhen}
                          onChange={(e) => setEditWhen(e.target.value)}
                          className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 font-mono-num text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                        O que será tratado
                      </label>
                      <textarea
                        rows={2}
                        value={editTopic}
                        onChange={(e) => setEditTopic(e.target.value)}
                        className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => saveEditEntry(entry)}
                        className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-lg bg-[#6a381f] px-3.5 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Guardar alterações</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="mt-3.5 grid gap-4 md:grid-cols-2">
                  <div className="rounded-lg border border-[#6a381f]/15 bg-[#f6f6a4] p-3.5 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#6a381f] dark:text-[#ffffb3]">
                      <FileText className="h-3.5 w-3.5 text-[#6a381f]/75 dark:text-[#ffffb3]/75" aria-hidden="true" />
                      <span>O que se falou (notas dos contactos)</span>
                    </div>
                    {entry.notesSpoken.length === 0 ? (
                      <p className="mt-2 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                        Nenhuma nota registada nos contactos anteriores. Abra a ficha para salvar uma nota.
                      </p>
                    ) : (
                      <ul className="mt-2 space-y-2">
                        {entry.notesSpoken.map((item) => (
                          <li
                            key={item.id}
                            className="border-b border-[#6a381f]/15 pb-2 last:border-b-0 last:pb-0 dark:border-[#ffffb3]/15"
                          >
                            <div className="font-mono-num text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                              {formatFullDateTimePt(item.t)} · {item.type}
                            </div>
                            <p className="mt-0.5 text-xs leading-relaxed text-[#6a381f] dark:text-[#ffffb3]">
                              {item.note}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="rounded-lg border border-[#6a381f]/25 bg-[#eeee88] p-3.5 dark:border-[#ffffb3]/25 dark:bg-[#2f1b0f]">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#6a381f] dark:text-[#ffffb3]">
                      <Calendar className="h-3.5 w-3.5 text-[#6a381f] dark:text-[#ffffb3]" aria-hidden="true" />
                      <span>O que será tratado</span>
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-[#6a381f] dark:text-[#ffffb3]">
                      {entry.whatWillBeTreated}
                    </p>
                    {entry.lead.generalNotes &&
                      entry.lead.generalNotes !== entry.whatWillBeTreated && (
                        <p className="mt-2 border-t border-[#6a381f]/20 pt-2 text-xs text-[#6a381f]/80 dark:border-[#ffffb3]/20 dark:text-[#ffffb3]/80">
                          <strong className="text-[#6a381f] dark:text-[#ffffb3]">
                            Contexto da conta:{' '}
                          </strong>
                          {entry.lead.generalNotes}
                        </p>
                      )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
