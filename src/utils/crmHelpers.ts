import { ContactResult, CrmSettings, Lead, LeadEvent } from '../types/crm';

export const DAY_MS = 24 * 3600 * 1000;

export type ResultTone = 'positive' | 'negative' | 'neutral';

export function getResultTone(res: ContactResult): ResultTone {
  if (res === 'Atendeu' || res === 'Respondeu' || res === 'Marcou') {
    return 'positive';
  }
  if (res === 'Não atendeu' || res === 'Visto sem resposta' || res === 'Recusou') {
    return 'negative';
  }
  return 'neutral';
}

export function sortEventsDesc(events: LeadEvent[]): LeadEvent[] {
  return [...events].sort((a, b) => b.t - a.t);
}

export function getConsecutiveFails(lead: Lead): number {
  let count = 0;
  for (const ev of sortEventsDesc(lead.events)) {
    if (ev.res === 'Não atendeu' || ev.res === 'Visto sem resposta') {
      count += 1;
    } else if (ev.res === 'Nota guardada') {
      continue;
    } else {
      break;
    }
  }
  return count;
}

export function getIdleDays(lead: Lead, now = Date.now()): number | null {
  if (lead.events.length === 0) return null;
  const last = sortEventsDesc(lead.events)[0];
  const diff = Math.floor((now - last.t) / DAY_MS);
  return diff >= 0 ? diff : 0;
}

export function isTerminalStage(stage: Lead['stage']): boolean {
  return stage === 'Ganho' || stage === 'Perdido';
}

export function isVisitAction(label: string): boolean {
  return /visita|demo|reuni/i.test(label);
}

export function getEndOfToday(now = Date.now()): number {
  const d = new Date(now);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

export function getStartOfToday(now = Date.now()): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function getActionTiming(
  next: Lead['next'],
  now = Date.now(),
): 'overdue' | 'today' | 'upcoming' | null {
  if (!next) return null;
  if (next.t < now) return 'overdue';
  if (next.t <= getEndOfToday(now)) return 'today';
  return 'upcoming';
}

export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString('pt-PT', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatFullDatePt(ts: number): string {
  return new Date(ts).toLocaleDateString('pt-PT', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

export function formatWeekdayPt(ts: number): string {
  const raw = new Date(ts).toLocaleDateString('pt-PT', { weekday: 'long' });
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function formatTimePt(ts: number): string {
  return new Date(ts).toLocaleTimeString('pt-PT', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatFullDateTimePt(ts: number): string {
  return `${new Date(ts).toLocaleDateString('pt-PT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })} às ${formatTimePt(ts)}`;
}

export function formatRelativeDateTime(ts: number, now = Date.now()): string {
  const startToday = getStartOfToday(now);
  const startTomorrow = startToday + DAY_MS;
  const endTomorrow = startTomorrow + DAY_MS - 1;
  const timeStr = new Date(ts).toLocaleTimeString('pt-PT', {
    hour: '2-digit',
    minute: '2-digit',
  });

  if (ts >= startToday && ts < startTomorrow) {
    return `Hoje, ${timeStr}`;
  }
  if (ts >= startTomorrow && ts <= endTomorrow) {
    return `Amanhã, ${timeStr}`;
  }
  return formatDateTime(ts);
}

export function formatPhoneDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function formatPhoneDisplay(raw: string): string {
  const digits = formatPhoneDigits(raw);
  if (digits.length === 12 && digits.startsWith('244')) {
    return `+244 ${digits.slice(3, 6)} ${digits.slice(6, 9)} ${digits.slice(9)}`;
  }
  if (digits.length === 12 && digits.startsWith('351')) {
    return `+351 ${digits.slice(3, 6)} ${digits.slice(6, 9)} ${digits.slice(9)}`;
  }
  if (digits.length === 9) {
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  }
  return raw;
}

export function buildWhatsappUrl(lead: Lead, settings: CrmSettings): string {
  const digits = formatPhoneDigits(lead.phone);
  const msg = settings.whatsappTemplate
    .replace(/\{vendedor\}/gi, settings.sellerName || 'Equipa Comercial')
    .replace(/\{produto\}/gi, lead.product || 'a nossa solução')
    .replace(/\{empresa\}/gi, lead.name || 'sua empresa')
    .replace(/\{contacto\}/gi, lead.contact || '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(msg.trim())}`;
}

export function formatCurrency(value: number | undefined, symbol: string): string {
  if (!value || value <= 0) return '—';
  const formatted = new Intl.NumberFormat('pt-PT', {
    minimumFractionDigits: value % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(value);
  return `${formatted} ${symbol}`;
}

export function toDatetimeLocalValue(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function exportLeadsToCsv(leads: Lead[], settings: CrmSettings): void {
  const headers = [
    'ID',
    'Empresa',
    'Contacto',
    'Telefone',
    'Email',
    'Produto',
    'Etapa',
    'Origem',
    `Valor (${settings.currencySymbol})`,
    'Total Contactos',
    'Último Contacto',
    'Próxima Ação',
    'Data Próxima Ação',
    'Notas Gerais',
  ];

  const escapeCsv = (val: unknown) => {
    const s = String(val ?? '');
    if (/[",\n;]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const rows = leads.map((l) => {
    const last = sortEventsDesc(l.events)[0];
    return [
      l.id,
      l.name,
      l.contact,
      l.phone,
      l.email || '',
      l.product,
      l.stage,
      l.source,
      l.estimatedValue ?? '',
      l.events.length,
      last ? `${last.type}: ${last.res} (${formatDateTime(last.t)})` : 'Sem contacto',
      l.next ? l.next.label : '',
      l.next ? formatDateTime(l.next.t) : '',
      l.generalNotes || '',
    ]
      .map(escapeCsv)
      .join(';');
  });

  const csvContent = '\uFEFF' + [headers.map(escapeCsv).join(';'), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `prospeccao-crm-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
