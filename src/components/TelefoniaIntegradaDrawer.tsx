import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Delete,
  History,
  Info,
  Loader2,
  Phone,
  PhoneCall,
  PhoneOff,
  RotateCcw,
  X,
} from 'lucide-react';
import type { ContactResult, Lead } from '../types/crm';

type CallOutcome = 'atendida' | 'nao_atendida' | 'retorno';

interface ManualCallLog {
  id: string;
  phone: string;
  contactLabel: string;
  leadId?: string;
  outcome: CallOutcome;
  note: string;
  createdAt: number;
}

interface UnifiedCallRecord {
  id: string;
  phone: string;
  contactLabel: string;
  leadId?: string;
  outcome: CallOutcome;
  note: string;
  createdAt: number;
  source: 'crm' | 'manual';
}

interface TelefoniaIntegradaDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  leads: Lead[];
  storageScope: string;
  onLogCallToCrm: (
    leadId: string,
    result: ContactResult,
    note: string,
  ) => Promise<{ ok: boolean; error?: string }>;
}

const KEYPAD_KEYS: { digit: string; sub?: string }[] = [
  { digit: '1' },
  { digit: '2', sub: 'ABC' },
  { digit: '3', sub: 'DEF' },
  { digit: '4', sub: 'GHI' },
  { digit: '5', sub: 'JKL' },
  { digit: '6', sub: 'MNO' },
  { digit: '7', sub: 'PQRS' },
  { digit: '8', sub: 'TUV' },
  { digit: '9', sub: 'WXYZ' },
  { digit: '*' },
  { digit: '0', sub: '+' },
  { digit: '#' },
];

const OUTCOME_OPTIONS: {
  id: CallOutcome;
  label: string;
  crmResult: ContactResult;
}[] = [
  { id: 'atendida', label: 'Atendida', crmResult: 'Atendeu' },
  { id: 'nao_atendida', label: 'Não atend.', crmResult: 'Não atendeu' },
  { id: 'retorno', label: 'Retorno', crmResult: 'Marcou' },
];

function sanitizeTelUri(raw: string): string {
  return raw.replace(/[^0-9+*#]/g, '');
}

function getManualCallsStorageKey(scope: string): string {
  return `abizmar_manual_calls_${scope}`;
}

function loadManualCalls(scope: string): ManualCallLog[] {
  try {
    const raw = localStorage.getItem(getManualCallsStorageKey(scope));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ManualCallLog[]) : [];
  } catch {
    return [];
  }
}

function saveManualCalls(scope: string, list: ManualCallLog[]): void {
  try {
    localStorage.setItem(getManualCallsStorageKey(scope), JSON.stringify(list.slice(0, 200)));
  } catch {
    // Ignore storage quota errors
  }
}

function mapCrmResultToOutcome(res: ContactResult, note: string): CallOutcome {
  if (/retorno/i.test(note) || res === 'Marcou') return 'retorno';
  if (res === 'Atendeu' || res === 'Respondeu') return 'atendida';
  return 'nao_atendida';
}

function formatCallTime(ts: number): string {
  return new Date(ts).toLocaleString('pt-PT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function TelefoniaIntegradaDrawer({
  isOpen,
  onClose,
  leads,
  storageScope,
  onLogCallToCrm,
}: TelefoniaIntegradaDrawerProps) {
  const [activeTab, setActiveTab] = useState<'dialpad' | 'history'>('dialpad');
  const [selectedContactValue, setSelectedContactValue] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [outcome, setOutcome] = useState<CallOutcome>('atendida');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [manualCalls, setManualCalls] = useState<ManualCallLog[]>(() =>
    loadManualCalls(storageScope),
  );
  const zeroPressTimer = useRef<number | null>(null);
  const zeroLongPressed = useRef(false);

  useEffect(() => {
    setManualCalls(loadManualCalls(storageScope));
  }, [storageScope]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const contactOptions = useMemo(() => {
    const items: {
      value: string;
      leadId: string;
      label: string;
      phone: string;
    }[] = [];
    for (const lead of leads) {
      if (lead.phone) {
        items.push({
          value: `lead:${lead.id}`,
          leadId: lead.id,
          label: lead.contact ? `${lead.contact} — ${lead.name}` : lead.name,
          phone: lead.phone,
        });
      }
      if (lead.contacts && lead.contacts.length > 0) {
        for (const c of lead.contacts) {
          if (c.phone && c.phone !== lead.phone) {
            items.push({
              value: `contact:${lead.id}:${c.id}`,
              leadId: lead.id,
              label: `${c.name} — ${lead.name}`,
              phone: c.phone,
            });
          }
        }
      }
    }
    return items.sort((a, b) => a.label.localeCompare(b.label, 'pt'));
  }, [leads]);

  const selectedContact = useMemo(
    () => contactOptions.find((c) => c.value === selectedContactValue) || null,
    [contactOptions, selectedContactValue],
  );

  const unifiedHistory = useMemo<UnifiedCallRecord[]>(() => {
    const records: UnifiedCallRecord[] = [];
    for (const lead of leads) {
      for (const ev of lead.events || []) {
        if (ev.type === 'Chamada') {
          records.push({
            id: `crm-${lead.id}-${ev.id}`,
            phone: lead.phone || 'Sem número',
            contactLabel: lead.contact ? `${lead.contact} (${lead.name})` : lead.name,
            leadId: lead.id,
            outcome: mapCrmResultToOutcome(ev.res, ev.note),
            note: ev.note || '',
            createdAt: ev.t,
            source: 'crm',
          });
        }
      }
    }
    for (const mc of manualCalls) {
      records.push({
        id: mc.id,
        phone: mc.phone,
        contactLabel: mc.contactLabel,
        leadId: mc.leadId,
        outcome: mc.outcome,
        note: mc.note,
        createdAt: mc.createdAt,
        source: 'manual',
      });
    }
    return records.sort((a, b) => b.createdAt - a.createdAt);
  }, [leads, manualCalls]);

  if (!isOpen) return null;

  const cleanTel = sanitizeTelUri(phoneInput);
  const canDial = cleanTel.length >= 3;

  const handleSelectContact = (value: string) => {
    setSelectedContactValue(value);
    setFeedback(null);
    const match = contactOptions.find((c) => c.value === value);
    if (match) {
      setPhoneInput(match.phone);
    }
  };

  const appendDigit = (digit: string) => {
    setFeedback(null);
    setPhoneInput((prev) => `${prev}${digit}`);
  };

  const handleZeroPointerDown = () => {
    zeroLongPressed.current = false;
    zeroPressTimer.current = window.setTimeout(() => {
      zeroLongPressed.current = true;
      appendDigit('+');
    }, 450);
  };

  const handleZeroPointerUp = () => {
    if (zeroPressTimer.current !== null) {
      window.clearTimeout(zeroPressTimer.current);
      zeroPressTimer.current = null;
    }
    if (!zeroLongPressed.current) {
      appendDigit('0');
    }
  };

  const handleZeroPointerLeave = () => {
    if (zeroPressTimer.current !== null) {
      window.clearTimeout(zeroPressTimer.current);
      zeroPressTimer.current = null;
    }
  };

  const handleBackspace = () => {
    setPhoneInput((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setPhoneInput('');
    setFeedback(null);
  };

  const handleRegisterCall = async () => {
    const trimmedPhone = phoneInput.trim();
    if (!trimmedPhone && !selectedContact) {
      setFeedback({
        type: 'err',
        text: 'Introduza um número de telefone ou selecione um contacto do CRM.',
      });
      return;
    }

    const selectedOutcome = OUTCOME_OPTIONS.find((o) => o.id === outcome)!;
    const rawNote = note.trim();
    const formattedNote = [
      trimmedPhone ? `[Tel: ${trimmedPhone}]` : '',
      outcome === 'retorno' ? 'Retorno solicitado.' : '',
      rawNote,
    ]
      .filter(Boolean)
      .join(' ');

    setSaving(true);
    setFeedback(null);
    try {
      if (selectedContact) {
        const res = await onLogCallToCrm(
          selectedContact.leadId,
          selectedOutcome.crmResult,
          formattedNote || `Chamada (${selectedOutcome.label})`,
        );
        if (!res.ok) {
          setFeedback({
            type: 'err',
            text: res.error || 'Não foi possível registar a chamada no CRM.',
          });
          return;
        }
        setFeedback({
          type: 'ok',
          text: `Chamada registada no histórico de ${selectedContact.label}.`,
        });
      } else {
        const newLog: ManualCallLog = {
          id: `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          phone: trimmedPhone,
          contactLabel: 'Discagem manual',
          outcome,
          note: rawNote,
          createdAt: Date.now(),
        };
        const next = [newLog, ...manualCalls];
        setManualCalls(next);
        saveManualCalls(storageScope, next);
        setFeedback({
          type: 'ok',
          text: `Chamada para ${trimmedPhone} registada no histórico.`,
        });
      }
      setNote('');
    } finally {
      setSaving(false);
    }
  };

  const handleRedial = (record: UnifiedCallRecord) => {
    setPhoneInput(record.phone === 'Sem número' ? '' : record.phone);
    if (record.leadId) {
      const leadOpt = contactOptions.find((c) => c.leadId === record.leadId);
      setSelectedContactValue(leadOpt ? leadOpt.value : '');
    } else {
      setSelectedContactValue('');
    }
    setActiveTab('dialpad');
    setFeedback(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#1a0e08]/50 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="telefonia-integrada-title"
        className="flex h-dvh w-full max-w-[400px] flex-col border-l border-[#6a381f]/25 bg-[#ffffb3] text-[#6a381f] shadow-2xl dark:border-[#ffffb3]/25 dark:bg-[#1e110a] dark:text-[#ffffb3]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between bg-[#6a381f] px-4 py-3.5 text-[#ffffb3] dark:bg-[#2a170c]">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#ffffb3]/15">
              <Phone className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="telefonia-integrada-title"
                className="font-display text-sm font-extrabold leading-tight sm:text-base"
              >
                Telefonia Integrada
              </h2>
              <p className="text-[11px] text-[#ffffb3]/80">
                Discagem manual (VoIP não configurada)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar telefonia integrada"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#ffffb3]/85 transition-colors hover:bg-[#ffffb3]/15 hover:text-[#ffffb3]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Secções da telefonia"
          className="grid shrink-0 grid-cols-2 border-b border-[#6a381f]/20 bg-[#f9f8a4] dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'dialpad'}
            onClick={() => setActiveTab('dialpad')}
            className={`min-h-[42px] cursor-pointer border-b-2 px-3 text-xs font-bold transition-colors ${
              activeTab === 'dialpad'
                ? 'border-[#6a381f] text-[#6a381f] dark:border-[#ffffb3] dark:text-[#ffffb3]'
                : 'border-transparent text-[#6a381f]/65 hover:text-[#6a381f] dark:text-[#ffffb3]/65 dark:hover:text-[#ffffb3]'
            }`}
          >
            Teclado &amp; Registo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            onClick={() => setActiveTab('history')}
            className={`min-h-[42px] cursor-pointer border-b-2 px-3 text-xs font-bold tabular-nums transition-colors ${
              activeTab === 'history'
                ? 'border-[#6a381f] text-[#6a381f] dark:border-[#ffffb3] dark:text-[#ffffb3]'
                : 'border-transparent text-[#6a381f]/65 hover:text-[#6a381f] dark:text-[#ffffb3]/65 dark:hover:text-[#ffffb3]'
            }`}
          >
            Histórico ({unifiedHistory.length})
          </button>
        </div>

        {/* Body */}
        {activeTab === 'dialpad' ? (
          <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3">
            {/* Info Notice */}
            <div className="flex items-start gap-2 rounded-xl border border-[#6a381f]/20 bg-[#f4f49e]/75 px-3 py-2 text-[11px] leading-snug text-[#6a381f]/85 dark:border-[#ffffb3]/20 dark:bg-[#2a170c] dark:text-[#ffffb3]/85">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <p>
                Telefonia SIP / VoIP não configurada. O botão{' '}
                <strong>Ligar</strong> utiliza o marcador nativo do dispositivo
                (<code className="font-mono font-semibold">tel:</code>) e todas
                as chamadas podem ser registadas manualmente no CRM.
              </p>
            </div>

            {/* CRM Contact Association */}
            <label className="block space-y-1">
              <span className="text-[11px] font-bold">
                Associar a contacto do CRM
              </span>
              <select
                value={selectedContactValue}
                onChange={(e) => handleSelectContact(e.target.value)}
                className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/45 px-2.5 text-xs font-medium text-[#6a381f] focus-visible:outline-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3] dark:focus-visible:outline-[#ffffb3]"
              >
                <option value="">Selecionar interessado / encarregado...</option>
                {contactOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label} ({opt.phone})
                  </option>
                ))}
              </select>
            </label>

            {/* Editable Phone Display Input */}
            <div className="relative">
              <input
                type="tel"
                inputMode="tel"
                aria-label="Número de telefone"
                placeholder="+244 9XX XXX XXX"
                value={phoneInput}
                onChange={(e) => {
                  setPhoneInput(e.target.value);
                  setFeedback(null);
                }}
                className="h-14 w-full rounded-2xl border border-[#6a381f]/25 bg-[#f4f49e]/50 px-4 pr-11 text-center font-mono-num text-xl font-bold tracking-wide text-[#6a381f] placeholder:text-[#6a381f]/40 focus-visible:outline-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3] dark:placeholder:text-[#ffffb3]/35 dark:focus-visible:outline-[#ffffb3]"
              />
              {phoneInput && (
                <button
                  type="button"
                  onClick={handleBackspace}
                  aria-label="Apagar último dígito"
                  className="absolute top-1/2 right-2 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-[#6a381f]/70 hover:bg-[#6a381f]/10 hover:text-[#6a381f] dark:text-[#ffffb3]/70 dark:hover:bg-[#ffffb3]/10 dark:hover:text-[#ffffb3]"
                >
                  <Delete className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* 3x4 Keypad */}
            <div
              role="group"
              aria-label="Teclado numérico"
              className="grid grid-cols-3 gap-2"
            >
              {KEYPAD_KEYS.map((key) => {
                const isZero = key.digit === '0';
                return (
                  <button
                    key={key.digit}
                    type="button"
                    onClick={isZero ? undefined : () => appendDigit(key.digit)}
                    onPointerDown={isZero ? handleZeroPointerDown : undefined}
                    onPointerUp={isZero ? handleZeroPointerUp : undefined}
                    onPointerLeave={isZero ? handleZeroPointerLeave : undefined}
                    title={isZero ? 'Toque para 0 ou pressione e segure para +' : undefined}
                    className="flex h-13 cursor-pointer flex-col items-center justify-center rounded-xl border border-[#6a381f]/20 bg-[#f9f8a4]/70 transition-all hover:bg-[#efef94] active:scale-[0.97] dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:hover:bg-[#2f1b0f]"
                  >
                    <span className="font-mono-num text-lg font-extrabold leading-none">
                      {key.digit}
                    </span>
                    {key.sub && (
                      <span className="mt-0.5 text-[9px] font-semibold tracking-widest opacity-60">
                        {key.sub}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Dial & Clear Row */}
            <div className="grid grid-cols-[1fr_auto] gap-2.5 pt-0.5">
              {canDial ? (
                <a
                  href={`tel:${cleanTel}`}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-[#15803D] px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#166534] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D]"
                >
                  <PhoneCall className="h-4 w-4" aria-hidden="true" />
                  <span>Ligar (tel:)</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex min-h-[44px] cursor-not-allowed items-center justify-center gap-2 rounded-full bg-[#15803D]/45 px-4 text-sm font-bold text-white/90"
                >
                  <PhoneCall className="h-4 w-4" aria-hidden="true" />
                  <span>Ligar (tel:)</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleClear}
                className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-full border border-[#6a381f]/25 bg-[#f4f49e]/60 px-4 text-xs font-semibold text-[#6a381f] transition-colors hover:bg-[#eae88e] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
              >
                <PhoneOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Limpar</span>
              </button>
            </div>

            <div className="border-t border-[#6a381f]/15 pt-3 space-y-2.5 dark:border-[#ffffb3]/15">
              {/* Call Outcome Selector */}
              <div
                role="radiogroup"
                aria-label="Resultado da chamada"
                className="grid grid-cols-3 gap-2"
              >
                {OUTCOME_OPTIONS.map((opt) => {
                  const active = outcome === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setOutcome(opt.id)}
                      className={`min-h-[36px] cursor-pointer rounded-full border px-2 text-xs font-bold transition-colors ${
                        active
                          ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                          : 'border-[#6a381f]/25 bg-transparent text-[#6a381f]/80 hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:text-[#ffffb3]/80 dark:hover:bg-[#2f1b0f]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {/* Call Notes */}
              <textarea
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Resumo da chamada ou próximo passo..."
                aria-label="Resumo da chamada ou próximo passo"
                className="w-full resize-none rounded-xl border border-[#6a381f]/25 bg-[#f4f49e]/45 p-3 text-xs text-[#6a381f] placeholder:text-[#6a381f]/50 focus-visible:outline-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3] dark:placeholder:text-[#ffffb3]/45 dark:focus-visible:outline-[#ffffb3]"
              />

              {feedback && (
                <div
                  role={feedback.type === 'ok' ? 'status' : 'alert'}
                  className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${
                    feedback.type === 'ok'
                      ? 'border-[#15803D]/30 bg-[#E2F4EC] text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]'
                      : 'border-[#C2410C]/30 bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]'
                  }`}
                >
                  {feedback.type === 'ok' && (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{feedback.text}</span>
                </div>
              )}

              {/* Submit Button */}
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  void handleRegisterCall();
                }}
                className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-[#6a381f] px-4 text-sm font-bold text-[#ffffb3] shadow-sm transition-colors hover:bg-[#532a16] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Registar chamada no CRM</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-4 py-3.5">
            {unifiedHistory.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center opacity-70">
                <History className="h-8 w-8" aria-hidden="true" />
                <p className="text-sm font-bold">Nenhuma chamada registada</p>
                <p className="max-w-[260px] text-xs">
                  Use o separador Teclado &amp; Registo para ligar ou registar a
                  primeira chamada no CRM.
                </p>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {unifiedHistory.map((item) => {
                  const badgeStyle =
                    item.outcome === 'atendida'
                      ? 'bg-[#E2F4EC] text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]'
                      : item.outcome === 'retorno'
                        ? 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#3A280A] dark:text-[#FCD34D]'
                        : 'bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]';
                  const outcomeLabel =
                    item.outcome === 'atendida'
                      ? 'Atendida'
                      : item.outcome === 'retorno'
                        ? 'Retorno'
                        : 'Não atend.';
                  return (
                    <li
                      key={item.id}
                      className="rounded-xl border border-[#6a381f]/20 bg-[#f9f8a4]/60 p-3 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold">
                            {item.contactLabel}
                          </p>
                          <p className="font-mono-num text-[11px] opacity-75">
                            {item.phone}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeStyle}`}
                        >
                          {outcomeLabel}
                        </span>
                      </div>
                      {item.note && (
                        <p className="mt-1.5 text-xs leading-snug opacity-85">
                          {item.note}
                        </p>
                      )}
                      <div className="mt-2 flex items-center justify-between text-[10px] opacity-70">
                        <span className="font-mono-num">
                          {formatCallTime(item.createdAt)} ·{' '}
                          {item.source === 'crm' ? 'CRM' : 'Manual'}
                        </span>
                        {item.phone && item.phone !== 'Sem número' && (
                          <button
                            type="button"
                            onClick={() => handleRedial(item)}
                            className="inline-flex cursor-pointer items-center gap-1 font-bold underline hover:opacity-100"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Rediscar
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
