import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Delete,
  ExternalLink,
  Grid3X3,
  History,
  Info,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Pause,
  Phone,
  PhoneCall,
  PhoneOff,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ContactResult, Lead } from '../types/crm';

type CallOutcome = 'atendida' | 'nao_atendida' | 'retorno';
type ActiveCallPhase = 'connecting' | 'ringing' | 'active';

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

interface ActiveCallSession {
  phone: string;
  cleanTel: string;
  contactLabel: string;
  leadId?: string;
  phase: ActiveCallPhase;
  minimized: boolean;
  elapsedSeconds: number;
  isMuted: boolean;
  isSpeakerOn: boolean;
  isOnHold: boolean;
  showInCallKeypad: boolean;
  progressPct: number;
  micStatus: 'idle' | 'active' | 'denied';
  startedAt: number;
}

export interface CallLaunchRequest {
  requestId: number;
  phone: string;
  contactLabel: string;
  leadId?: string;
  contactId?: string;
}

interface TelefoniaIntegradaDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onRequestOpen: () => void;
  leads: Lead[];
  storageScope: string;
  callRequest?: CallLaunchRequest | null;
  onCallRequestHandled?: () => void;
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

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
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
  onRequestOpen,
  leads,
  storageScope,
  callRequest,
  onCallRequestHandled,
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
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [dtmfDigits, setDtmfDigits] = useState('');

  const zeroPressTimer = useRef<number | null>(null);
  const zeroLongPressed = useRef(false);
  const micStreamRef = useRef<MediaStream | null>(null);
  const lastHandledCallRequestId = useRef<number | null>(null);

  useEffect(() => {
    setManualCalls(loadManualCalls(storageScope));
  }, [storageScope]);

  // Stop microphone tracks on unmount
  useEffect(() => {
    return () => {
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
      }
    };
  }, []);

  // Escape closes drawer (or minimizes active call overlay)
  useEffect(() => {
    if (!isOpen && (!activeCall || activeCall.minimized)) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeCall && !activeCall.minimized) {
          setActiveCall((prev) => (prev ? { ...prev, minimized: true } : prev));
        } else if (isOpen) {
          onClose();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, activeCall, onClose]);

  // Progress bar animation during connecting / ringing
  useEffect(() => {
    if (!activeCall || activeCall.phase === 'active') return;
    const interval = window.setInterval(() => {
      setActiveCall((prev) => {
        if (!prev || prev.phase === 'active') return prev;
        const nextPct = Math.min(100, prev.progressPct + 4);
        const nextPhase: ActiveCallPhase =
          nextPct >= 30 ? 'ringing' : 'connecting';
        return {
          ...prev,
          phase: nextPhase,
          progressPct: nextPct >= 100 ? 35 : nextPct,
        };
      });
    }, 220);
    return () => window.clearInterval(interval);
  }, [activeCall?.phase, activeCall?.startedAt]);

  // Live call duration timer (counts MM:SS while active and not on hold)
  useEffect(() => {
    if (!activeCall || activeCall.phase !== 'active' || activeCall.isOnHold) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveCall((prev) => {
        if (!prev || prev.phase !== 'active' || prev.isOnHold) return prev;
        return { ...prev, elapsedSeconds: prev.elapsedSeconds + 1 };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeCall?.phase, activeCall?.isOnHold, activeCall?.startedAt]);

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

  const stopMicStream = () => {
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
    }
  };

  const requestMicrophone = async (): Promise<'active' | 'denied'> => {
    if (!navigator?.mediaDevices?.getUserMedia) return 'denied';
    try {
      stopMicStream();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      return 'active';
    } catch {
      return 'denied';
    }
  };

  const handleStartCall = () => {
    const clean = sanitizeTelUri(phoneInput);
    if (clean.length < 3) {
      setFeedback({
        type: 'err',
        text: 'Introduza um número válido para iniciar a chamada.',
      });
      return;
    }
    setFeedback(null);
    setDtmfDigits('');
    onClose();
    setActiveCall({
      phone: phoneInput.trim(),
      cleanTel: clean,
      contactLabel: selectedContact ? selectedContact.label : 'Discagem manual',
      leadId: selectedContact?.leadId,
      phase: 'connecting',
      minimized: false,
      elapsedSeconds: 0,
      isMuted: false,
      isSpeakerOn: false,
      isOnHold: false,
      showInCallKeypad: false,
      progressPct: 12,
      micStatus: 'idle',
      startedAt: Date.now(),
    });
  };

  // Start an integrated call when triggered from any contact's "Ligar" button
  useEffect(() => {
    if (!callRequest) return;
    if (lastHandledCallRequestId.current === callRequest.requestId) return;
    lastHandledCallRequestId.current = callRequest.requestId;

    const rawPhone = callRequest.phone.trim();
    const clean = sanitizeTelUri(rawPhone);
    if (clean.length < 3) {
      setFeedback({
        type: 'err',
        text: 'Número de telefone inválido para iniciar chamada.',
      });
      onCallRequestHandled?.();
      return;
    }

    const normalizedTel = clean.startsWith('+') ? clean : `+${clean}`;
    const displayPhone = rawPhone.startsWith('+') ? rawPhone : `+${rawPhone}`;

    stopMicStream();
    setPhoneInput(displayPhone);
    setFeedback(null);
    setDtmfDigits('');
    setActiveTab('dialpad');

    if (callRequest.leadId && callRequest.contactId) {
      setSelectedContactValue(`contact:${callRequest.leadId}:${callRequest.contactId}`);
    } else if (callRequest.leadId) {
      setSelectedContactValue(`lead:${callRequest.leadId}`);
    } else {
      setSelectedContactValue('');
    }

    onClose();
    setActiveCall({
      phone: displayPhone,
      cleanTel: normalizedTel,
      contactLabel: callRequest.contactLabel || 'Contacto do CRM',
      leadId: callRequest.leadId,
      phase: 'connecting',
      minimized: false,
      elapsedSeconds: 0,
      isMuted: false,
      isSpeakerOn: false,
      isOnHold: false,
      showInCallKeypad: false,
      progressPct: 12,
      micStatus: 'idle',
      startedAt: Date.now(),
    });
    onCallRequestHandled?.();
  }, [callRequest, onCallRequestHandled, onClose]);

  const handleMarkAnswered = async () => {
    if (!activeCall) return;
    setActiveCall((prev) =>
      prev
        ? {
            ...prev,
            phase: 'active',
            progressPct: 100,
            isOnHold: false,
          }
        : prev,
    );
    const micState = await requestMicrophone();
    setActiveCall((prev) => (prev ? { ...prev, micStatus: micState } : prev));
  };

  const handleToggleMute = async () => {
    if (!activeCall) return;
    const nextMuted = !activeCall.isMuted;
    if (micStreamRef.current) {
      micStreamRef.current.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
    } else if (!nextMuted && activeCall.phase === 'active') {
      const micState = await requestMicrophone();
      setActiveCall((prev) =>
        prev ? { ...prev, isMuted: nextMuted, micStatus: micState } : prev,
      );
      return;
    }
    setActiveCall((prev) => (prev ? { ...prev, isMuted: nextMuted } : prev));
  };

  const handleToggleSpeaker = () => {
    setActiveCall((prev) =>
      prev ? { ...prev, isSpeakerOn: !prev.isSpeakerOn } : prev,
    );
  };

  const handleToggleHold = () => {
    setActiveCall((prev) =>
      prev ? { ...prev, isOnHold: !prev.isOnHold } : prev,
    );
  };

  const handleEndCall = () => {
    if (!activeCall) return;
    const wasAnswered = activeCall.phase === 'active';
    const durationStr = formatDuration(activeCall.elapsedSeconds);
    stopMicStream();
    setActiveCall(null);
    setDtmfDigits('');

    if (wasAnswered) {
      setOutcome('atendida');
      setNote((prev) => {
        const tag = `[Duração: ${durationStr}]`;
        return prev.includes('[Duração:')
          ? prev.replace(/\[Duração:\s*\d{2}:\d{2}\]/, tag)
          : [tag, prev.trim()].filter(Boolean).join(' ');
      });
    } else {
      setOutcome('nao_atendida');
    }
    onRequestOpen();
  };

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
    <>
      {/* Right Slide-Over Drawer: Telefonia Integrada */}
      {isOpen && (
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
              <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
                {/* Info Notice */}
                <div className="flex items-start gap-2 rounded-xl border border-[#6a381f]/20 bg-[#f4f49e]/75 px-3 py-2 text-[11px] leading-snug text-[#6a381f]/85 dark:border-[#ffffb3]/20 dark:bg-[#2a170c] dark:text-[#ffffb3]/85">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <p>
                    Telefonia SIP / VoIP não configurada. O botão{' '}
                    <strong>Ligar</strong> abre o ecrã de chamada e disponibiliza o
                    marcador nativo (<code className="font-mono font-semibold">tel:</code>).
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
                        title={
                          isZero
                            ? 'Toque para 0 ou pressione e segure para +'
                            : undefined
                        }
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
                  <button
                    type="button"
                    disabled={!canDial}
                    onClick={handleStartCall}
                    className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-4 text-sm font-bold text-white shadow-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D] ${
                      canDial
                        ? 'cursor-pointer bg-[#15803D] hover:bg-[#166534]'
                        : 'cursor-not-allowed bg-[#15803D]/45'
                    }`}
                  >
                    <PhoneCall className="h-4 w-4" aria-hidden="true" />
                    <span>Ligar</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleClear}
                    className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-full border border-[#6a381f]/25 bg-[#f4f49e]/60 px-4 text-xs font-semibold text-[#6a381f] transition-colors hover:bg-[#eae88e] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                  >
                    <PhoneOff className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Limpar</span>
                  </button>
                </div>

                <div className="space-y-2.5 border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15">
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
      )}

      {/* Centered Smartphone-Style Active Call Overlay */}
      {activeCall && !activeCall.minimized && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Chamada em curso"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-[#120904]/75 p-4 backdrop-blur-sm"
        >
          <div className="relative flex w-full max-w-[360px] flex-col overflow-hidden rounded-[2rem] border border-[#ffffb3]/20 bg-gradient-to-b from-[#2b180d] via-[#1c0f08] to-[#120904] p-6 text-[#ffffb3] shadow-[0_32px_90px_rgba(0,0,0,0.65)]">
            {/* Top Bar: Minimize / Hide Call Screen */}
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ffffb3]/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#ffffb3]/90">
                <span
                  className={`h-2 w-2 rounded-full ${
                    activeCall.phase === 'active'
                      ? activeCall.isOnHold
                        ? 'bg-amber-400'
                        : 'animate-pulse bg-emerald-400'
                      : 'animate-pulse bg-amber-300'
                  }`}
                />
                {activeCall.phase === 'connecting'
                  ? 'A ligar...'
                  : activeCall.phase === 'ringing'
                    ? 'A chamar...'
                    : activeCall.isOnHold
                      ? 'Em espera'
                      : 'Em chamada'}
              </span>

              <button
                type="button"
                onClick={() =>
                  setActiveCall((prev) =>
                    prev ? { ...prev, minimized: true } : prev,
                  )
                }
                aria-label="Ocultar ecrã de chamada"
                title="Ocultar / Minimizar"
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-[#ffffb3]/10 px-3 text-[11px] font-semibold text-[#ffffb3]/90 transition-colors hover:bg-[#ffffb3]/20"
              >
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ocultar</span>
              </button>
            </div>

            {/* Center Avatar / Phone Icon + Name + Number */}
            <div className="mt-7 flex flex-col items-center text-center">
              <div className="relative flex h-24 w-24 items-center justify-center">
                {!activeCall.isOnHold && (
                  <span
                    className={`absolute inset-0 animate-ping rounded-full opacity-25 ${
                      activeCall.phase === 'active'
                        ? 'bg-emerald-400'
                        : 'bg-[#ffffb3]'
                    }`}
                  />
                )}
                <div
                  className={`relative flex h-20 w-20 items-center justify-center rounded-full border-2 shadow-lg ${
                    activeCall.phase === 'active'
                      ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                      : 'border-[#ffffb3]/45 bg-[#ffffb3]/12 text-[#ffffb3]'
                  }`}
                >
                  <PhoneCall className="h-9 w-9" aria-hidden="true" />
                </div>
              </div>

              <h3 className="font-display mt-4 max-w-full truncate text-xl font-extrabold tracking-tight">
                {activeCall.contactLabel}
              </h3>
              <p className="mt-1 font-mono-num text-sm font-medium text-[#ffffb3]/80">
                {activeCall.phone}
              </p>

              {/* Progress Bar (Ringing / Connecting) OR Live Timer (Active) */}
              {activeCall.phase !== 'active' ? (
                <div className="mt-5 w-full space-y-2">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#ffffb3]/15">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-amber-300 via-emerald-300 to-emerald-400 transition-all duration-200"
                      style={{ width: `${activeCall.progressPct}%` }}
                    />
                  </div>
                  <p className="text-[11px] font-medium text-[#ffffb3]/70">
                    {activeCall.phase === 'connecting'
                      ? 'A estabelecer ligação...'
                      : 'A aguardar atendimento...'}
                  </p>

                  <div className="mt-3 flex flex-col gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        void handleMarkAnswered();
                      }}
                      className="inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-emerald-600 px-4 text-xs font-bold text-white shadow-md transition-colors hover:bg-emerald-500"
                    >
                      <Phone className="h-4 w-4" aria-hidden="true" />
                      <span>Atender / Iniciar contagem</span>
                    </button>

                    <a
                      href={`tel:${activeCall.cleanTel}`}
                      className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-full border border-[#ffffb3]/25 bg-[#ffffb3]/8 px-4 text-[11px] font-semibold text-[#ffffb3]/90 transition-colors hover:bg-[#ffffb3]/15"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Abrir no marcador nativo (tel:)</span>
                    </a>
                  </div>
                </div>
              ) : (
                <div className="mt-4 flex flex-col items-center">
                  <p className="font-mono-num text-3xl font-extrabold tracking-widest text-emerald-300">
                    {formatDuration(activeCall.elapsedSeconds)}
                  </p>
                  <p className="mt-1 text-[11px] text-[#ffffb3]/70">
                    {activeCall.isOnHold
                      ? 'Chamada em pausa'
                      : activeCall.isMuted
                        ? 'Microfone desativado'
                        : activeCall.micStatus === 'active'
                          ? 'Microfone ativo'
                          : 'Áudio gerido pelo dispositivo'}
                  </p>

                  {dtmfDigits && (
                    <p className="mt-2 rounded-lg bg-[#ffffb3]/10 px-2.5 py-0.5 font-mono-num text-xs">
                      DTMF: {dtmfDigits}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Optional In-Call Mini Keypad */}
            {activeCall.showInCallKeypad && (
              <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-2xl bg-[#ffffb3]/8 p-2.5">
                {KEYPAD_KEYS.map((key) => (
                  <button
                    key={key.digit}
                    type="button"
                    onClick={() => setDtmfDigits((prev) => `${prev}${key.digit}`)}
                    className="flex h-10 cursor-pointer items-center justify-center rounded-xl bg-[#ffffb3]/10 font-mono-num text-sm font-bold hover:bg-[#ffffb3]/20"
                  >
                    {key.digit}
                  </button>
                ))}
              </div>
            )}

            {/* Bottom Smartphone Controls */}
            <div className="mt-7 grid grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => {
                  void handleToggleMute();
                }}
                aria-label={activeCall.isMuted ? 'Ativar microfone' : 'Silenciar microfone'}
                className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-2xl py-2.5 text-[10px] font-semibold transition-colors ${
                  activeCall.isMuted
                    ? 'bg-[#ffffb3] text-[#24140b]'
                    : 'bg-[#ffffb3]/10 text-[#ffffb3] hover:bg-[#ffffb3]/20'
                }`}
              >
                {activeCall.isMuted ? (
                  <MicOff className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Mic className="h-5 w-5" aria-hidden="true" />
                )}
                <span>{activeCall.isMuted ? 'Mudo' : 'Mic'}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleSpeaker}
                aria-label={
                  activeCall.isSpeakerOn ? 'Desativar altifalante' : 'Ativar altifalante'
                }
                className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-2xl py-2.5 text-[10px] font-semibold transition-colors ${
                  activeCall.isSpeakerOn
                    ? 'bg-[#ffffb3] text-[#24140b]'
                    : 'bg-[#ffffb3]/10 text-[#ffffb3] hover:bg-[#ffffb3]/20'
                }`}
              >
                {activeCall.isSpeakerOn ? (
                  <Volume2 className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <VolumeX className="h-5 w-5" aria-hidden="true" />
                )}
                <span>Áudio</span>
              </button>

              <button
                type="button"
                onClick={handleToggleHold}
                disabled={activeCall.phase !== 'active'}
                aria-label={activeCall.isOnHold ? 'Retomar chamada' : 'Colocar em espera'}
                className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-2xl py-2.5 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  activeCall.isOnHold
                    ? 'bg-amber-400 text-[#24140b]'
                    : 'bg-[#ffffb3]/10 text-[#ffffb3] hover:bg-[#ffffb3]/20'
                }`}
              >
                {activeCall.isOnHold ? (
                  <Play className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Pause className="h-5 w-5" aria-hidden="true" />
                )}
                <span>{activeCall.isOnHold ? 'Retomar' : 'Pausa'}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setActiveCall((prev) =>
                    prev
                      ? { ...prev, showInCallKeypad: !prev.showInCallKeypad }
                      : prev,
                  )
                }
                aria-label="Mostrar teclado"
                className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-2xl py-2.5 text-[10px] font-semibold transition-colors ${
                  activeCall.showInCallKeypad
                    ? 'bg-[#ffffb3] text-[#24140b]'
                    : 'bg-[#ffffb3]/10 text-[#ffffb3] hover:bg-[#ffffb3]/20'
                }`}
              >
                <Grid3X3 className="h-5 w-5" aria-hidden="true" />
                <span>Teclado</span>
              </button>
            </div>

            {/* Hang Up Button */}
            <div className="mt-6 flex justify-center">
              <button
                type="button"
                onClick={handleEndCall}
                aria-label="Finalizar chamada"
                className="inline-flex h-15 w-15 cursor-pointer items-center justify-center rounded-full bg-[#DC2626] text-white shadow-lg shadow-red-950/50 transition-transform hover:scale-105 hover:bg-[#B91C1C] active:scale-95"
              >
                <PhoneOff className="h-6 w-6" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-2 text-center text-[11px] font-medium text-[#ffffb3]/65">
              Finalizar chamada
            </p>
          </div>
        </div>
      )}

      {/* Minimized Floating Call Pill (when hidden) */}
      {activeCall && activeCall.minimized && (
        <div
          role="region"
          aria-label="Chamada minimizada"
          className="fixed right-4 bottom-20 z-[60] flex items-center gap-3 rounded-full border border-[#ffffb3]/25 bg-[#24140b] py-2 pr-2 pl-3.5 text-[#ffffb3] shadow-2xl md:bottom-6"
        >
          <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-emerald-400" />
          <div className="min-w-0 max-w-[160px]">
            <p className="truncate text-xs font-bold leading-tight">
              {activeCall.contactLabel}
            </p>
            <p className="font-mono-num text-[11px] text-emerald-300">
              {activeCall.phase === 'active'
                ? formatDuration(activeCall.elapsedSeconds)
                : 'A chamar...'}
            </p>
          </div>

          <button
            type="button"
            onClick={() =>
              setActiveCall((prev) =>
                prev ? { ...prev, minimized: false } : prev,
              )
            }
            aria-label="Restaurar ecrã de chamada"
            title="Restaurar chamada"
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-[#ffffb3]/15 hover:bg-[#ffffb3]/25"
          >
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={handleEndCall}
            aria-label="Finalizar chamada"
            title="Finalizar chamada"
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-[#DC2626] text-white hover:bg-[#B91C1C]"
          >
            <PhoneOff className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
