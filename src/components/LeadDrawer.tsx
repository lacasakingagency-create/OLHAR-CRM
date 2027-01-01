import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Edit3,
  FileText,
  Mail,
  MessageCircle,
  Phone,
  Save,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { CHANNELS, CONTACT_RESULTS, STAGES } from '../data/initialData';
import {
  Channel,
  ClientContact,
  ContactResult,
  CrmSettings,
  Lead,
  Stage,
} from '../types/crm';
import type { Branch, Company, Department, SalesTeam } from '../types/enterprise';
import {
  buildWhatsappUrl,
  formatCurrency,
  formatDateTime,
  formatFullDateTimePt,
  formatPhoneDigits,
  formatPhoneDisplay,
  formatRelativeDateTime,
  formatTimePt,
  getActionTiming,
  getConsecutiveFails,
  getResultTone,
  sortEventsDesc,
  toDatetimeLocalValue,
} from '../utils/crmHelpers';

interface LeadDrawerProps {
  lead: Lead | null;
  settings: CrmSettings;
  enterprise?: {
    companies: Company[];
    branches: Branch[];
    departments: Department[];
    teams: SalesTeam[];
  };
  onClose: () => void;
  onUpdateLead: (updated: Lead) => Promise<{ ok: boolean; error?: string }>;
  onDeleteLead: (leadId: string) => Promise<{ ok: boolean; error?: string }>;
  onLogContact: (
    leadId: string,
    channel: Channel,
    result: ContactResult,
    note: string,
    appointmentTs: number | null,
    clientContact?: Omit<ClientContact, 'id' | 'createdAt'>,
  ) => Promise<{ ok: boolean; error?: string }>;
  onSaveContactNote: (
    leadId: string,
    note: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onSaveClientContact?: (
    leadId: string,
    clientContact: Omit<ClientContact, 'id' | 'createdAt'>,
  ) => Promise<{ ok: boolean; error?: string }>;
  onStartCall?: (payload: {
    phone: string;
    contactLabel: string;
    leadId?: string;
    contactId?: string;
  }) => void;
  canEditLead?: boolean;
  canDeleteLead?: boolean;
}

export function LeadDrawer({
  lead,
  settings,
  enterprise,
  onClose,
  onUpdateLead,
  onDeleteLead,
  onLogContact,
  onSaveContactNote,
  onSaveClientContact,
  onStartCall,
  canEditLead = true,
  canDeleteLead = true,
}: LeadDrawerProps) {
  const [channel, setChannel] = useState<Channel>('Chamada');
  const [selectedResult, setSelectedResult] = useState<ContactResult>('Atendeu');
  const [contactPersonName, setContactPersonName] = useState('');
  const [contactPersonPhone, setContactPersonPhone] = useState('');
  const [contactPersonEmail, setContactPersonEmail] = useState('');
  const [contactPersonRole, setContactPersonRole] = useState('');
  const [showNewPersonForm, setShowNewPersonForm] = useState(false);

  const [apptInput, setApptInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [apptError, setApptError] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [isEditing, setIsEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isEditingNext, setIsEditingNext] = useState(false);
  const [saving, setSaving] = useState(false);

  // Edit form state
  const [editName, setEditName] = useState('');
  const [editContact, setEditContact] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editProduct, setEditProduct] = useState('');
  const [editSource, setEditSource] = useState('');
  const [editValue, setEditValue] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editCompanyId, setEditCompanyId] = useState('');
  const [editBranchId, setEditBranchId] = useState('');
  const [editTeamId, setEditTeamId] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  // Next action custom edit state
  const [nextLabel, setNextLabel] = useState('');
  const [nextWhen, setNextWhen] = useState('');
  const [nextTopic, setNextTopic] = useState('');
  const [nextError, setNextError] = useState<string | null>(null);

  const apptRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!lead) return;
    setChannel('Chamada');
    setSelectedResult('Atendeu');
    setContactPersonName('');
    setContactPersonPhone('');
    setContactPersonEmail('');
    setContactPersonRole('');
    setShowNewPersonForm(false);
    setApptInput('');
    setNoteInput('');
    setApptError(null);
    setNoteError(null);
    setActionFeedback(null);
    setIsEditing(false);
    setConfirmDelete(false);
    setIsEditingNext(false);
    setEditError(null);
    setNextError(null);
    setSaving(false);
  }, [lead?.id]);

  if (!lead) return null;

  const now = Date.now();
  const fails = getConsecutiveFails(lead);
  const events = sortEventsDesc(lead.events);
  const phoneDigits = formatPhoneDigits(lead.phone);
  const timing = getActionTiming(lead.next, now);

  const startEdit = () => {
    setEditName(lead.name);
    setEditContact(lead.contact);
    setEditPhone(lead.phone);
    setEditEmail(lead.email || '');
    setEditProduct(lead.product);
    setEditSource(lead.source);
    setEditValue(lead.estimatedValue ? String(lead.estimatedValue) : '');
    setEditNotes(lead.generalNotes || '');
    setEditCompanyId(lead.companyId || '');
    setEditBranchId(lead.branchId || '');
    setEditTeamId(lead.teamId || '');
    setEditError(null);
    setIsEditing(true);
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!editName.trim()) {
      setEditError('O nome da empresa ou cliente é obrigatório.');
      return;
    }
    const parsedValue = editValue.trim() ? Number(editValue) : undefined;
    setSaving(true);
    setEditError(null);
    try {
      const res = await onUpdateLead({
        ...lead,
        name: editName.trim(),
        contact: editContact.trim(),
        phone: editPhone.trim(),
        email: editEmail.trim() || undefined,
        product: editProduct.trim() || settings.products[0] || 'Geral',
        source: editSource.trim() || 'Outro',
        estimatedValue:
          parsedValue && !Number.isNaN(parsedValue) && parsedValue > 0
            ? parsedValue
            : undefined,
        generalNotes: editNotes.trim() || undefined,
        ...(enterprise && (enterprise.companies.length > 0 || enterprise.branches.length > 0 || enterprise.teams.length > 0)
          ? {
              companyId: editCompanyId || null,
              branchId: editBranchId || null,
              teamId: editTeamId || null,
            }
          : {}),
        updatedAt: Date.now(),
      });
      if (res.ok) {
        setIsEditing(false);
        setActionFeedback({
          type: 'success',
          message: 'Alterações guardadas no Supabase.',
        });
      } else {
        setEditError(res.error || 'Erro ao guardar alterações no Supabase.');
      }
    } finally {
      setSaving(false);
    }
  };

  const startEditNext = () => {
    setNextLabel(lead.next?.label || 'Follow-up');
    setNextWhen(
      toDatetimeLocalValue(lead.next?.t || Date.now() + 24 * 3600 * 1000),
    );
    setNextTopic(lead.next?.topic || '');
    setNextError(null);
    setIsEditingNext(true);
  };

  const saveNextAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!nextLabel.trim() || !nextWhen) {
      setNextError('Indique a descrição e a data/hora da próxima ação.');
      return;
    }
    const ts = new Date(nextWhen).getTime();
    if (Number.isNaN(ts)) {
      setNextError('Data inválida.');
      return;
    }
    setSaving(true);
    setNextError(null);
    try {
      const res = await onUpdateLead({
        ...lead,
        next: {
          t: ts,
          label: nextLabel.trim(),
          topic: nextTopic.trim() || undefined,
        },
        updatedAt: Date.now(),
      });
      if (res.ok) {
        setIsEditingNext(false);
        setActionFeedback({
          type: 'success',
          message: 'Próxima ação guardada no Supabase.',
        });
      } else {
        setNextError(res.error || 'Erro ao guardar próxima ação no Supabase.');
      }
    } finally {
      setSaving(false);
    }
  };

  const suggestTomorrowMorning = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(10, 0, 0, 0);
    setApptInput(toDatetimeLocalValue(d.getTime()));
    setApptError(null);
    setActionFeedback(null);
  };

  const handleLogResult = async (res: ContactResult) => {
    if (saving) return;
    setSelectedResult(res);
    setApptError(null);
    setNoteError(null);
    setActionFeedback(null);
    let apptTs: number | null = null;
    if (res === 'Marcou') {
      if (!apptInput) {
        const msg =
          'Escolha a data e hora da marcação acima (ou clique em "Amanhã 10:00") antes de clicar em "Marcou".';
        setApptError(msg);
        setActionFeedback({ type: 'error', message: msg });
        apptRef.current?.focus();
        return;
      }
      apptTs = new Date(apptInput).getTime();
      if (Number.isNaN(apptTs)) {
        const msg = 'Data ou hora inválida.';
        setApptError(msg);
        setActionFeedback({ type: 'error', message: msg });
        apptRef.current?.focus();
        return;
      }
    }

    const hasPersonFields =
      contactPersonName.trim() ||
      contactPersonPhone.trim() ||
      contactPersonEmail.trim();

    const newClientContact = hasPersonFields
      ? {
          name: contactPersonName.trim() || lead.contact || 'Contacto principal',
          phone: contactPersonPhone.trim() || lead.phone || '',
          email: contactPersonEmail.trim() || undefined,
          role: contactPersonRole.trim() || undefined,
          preferredChannel: channel,
        }
      : undefined;

    setSaving(true);
    try {
      const result = await onLogContact(
        lead.id,
        channel,
        res,
        noteInput.trim(),
        apptTs,
        newClientContact,
      );
      if (!result.ok) {
        setActionFeedback({
          type: 'error',
          message: result.error || 'Erro ao gravar contacto no Supabase.',
        });
        return;
      }
      setActionFeedback({
        type: 'success',
        message: newClientContact
          ? `Contacto "${newClientContact.name}" cadastrado e ${channel} (${res}) gravado às ${formatTimePt(Date.now())}.`
          : `Contacto gravado no Supabase às ${formatTimePt(Date.now())}: ${channel} · ${res}`,
      });
      setNoteInput('');
      setApptInput('');
      if (hasPersonFields) {
        setContactPersonName('');
        setContactPersonPhone('');
        setContactPersonEmail('');
        setContactPersonRole('');
        setShowNewPersonForm(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSavePersonOnly = async () => {
    if (saving) return;
    setNoteError(null);
    setActionFeedback(null);
    if (
      !contactPersonName.trim() &&
      !contactPersonPhone.trim() &&
      !contactPersonEmail.trim()
    ) {
      setActionFeedback({
        type: 'error',
        message: 'Preencha pelo menos o nome, telefone ou email para cadastrar o contacto.',
      });
      return;
    }

    const payload: Omit<ClientContact, 'id' | 'createdAt'> = {
      name: contactPersonName.trim() || 'Contacto',
      phone: contactPersonPhone.trim(),
      email: contactPersonEmail.trim() || undefined,
      role: contactPersonRole.trim() || undefined,
      preferredChannel: channel,
    };

    setSaving(true);
    try {
      const res = onSaveClientContact
        ? await onSaveClientContact(lead.id, payload)
        : await onUpdateLead({
            ...lead,
            contact: lead.contact || payload.name,
            phone: lead.phone || payload.phone,
            email: lead.email || payload.email,
            contacts: [
              ...(lead.contacts || []),
              {
                ...payload,
                id: `cc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                createdAt: Date.now(),
              },
            ],
            updatedAt: Date.now(),
          });

      if (!res.ok) {
        setActionFeedback({
          type: 'error',
          message: res.error || 'Erro ao gravar contacto no Supabase.',
        });
        return;
      }

      setActionFeedback({
        type: 'success',
        message: `Contacto "${payload.name}" gravado no Supabase em ${lead.name}.`,
      });
      setContactPersonName('');
      setContactPersonPhone('');
      setContactPersonEmail('');
      setContactPersonRole('');
      setShowNewPersonForm(false);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNoteOnly = async () => {
    if (saving) return;
    const trimmed = noteInput.trim();
    if (!trimmed) {
      setNoteError('Escreva uma nota antes de salvar.');
      setActionFeedback({
        type: 'error',
        message: 'Escreva uma nota no campo acima antes de salvar.',
      });
      noteRef.current?.focus();
      return;
    }
    setNoteError(null);
    setSaving(true);
    try {
      const res = await onSaveContactNote(lead.id, trimmed);
      if (!res.ok) {
        setActionFeedback({
          type: 'error',
          message: res.error || 'Erro ao gravar nota no Supabase.',
        });
        return;
      }
      setActionFeedback({
        type: 'success',
        message: `Nota do contacto gravada no Supabase às ${formatTimePt(Date.now())}.`,
      });
      setNoteInput('');
    } finally {
      setSaving(false);
    }
  };

  const productOptions = Array.from(
    new Set([...settings.products, lead.product].filter(Boolean)),
  );
  const sourceOptions = Array.from(
    new Set([...settings.sources, lead.source].filter(Boolean)),
  );

  const savedNotes = events.filter((ev) => ev.note && ev.note.trim().length > 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Ficha de ${lead.name}`}
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#1a0e08]/65 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-[600px] flex-col overflow-hidden rounded-t-2xl border border-[#6a381f]/25 bg-[#f4f49e] shadow-2xl md:max-h-[88dvh] md:rounded-2xl dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2.5 pb-1 md:hidden">
          <div className="h-1 w-10 rounded-full bg-[#6a381f]/30 dark:bg-[#ffffb3]/30" />
        </div>

        {/* Sticky sheet header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#6a381f]/20 bg-[#ffffb3] px-5 py-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <div className="min-w-0">
            <h2 className="font-display truncate text-xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
              {lead.name}
            </h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              <span>{lead.contact || 'Sem contacto definido'}</span>
              <span aria-hidden="true">·</span>
              <span>{lead.product}</span>
              <span aria-hidden="true">·</span>
              <span>Origem: {lead.source}</span>
              {lead.estimatedValue ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-num font-medium text-[#6a381f] dark:text-[#ffffb3]">
                    {formatCurrency(
                      lead.estimatedValue,
                      settings.currencySymbol,
                    )}
                  </span>
                </>
              ) : null}
            </p>
            {(lead.phone || lead.email) && (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                {lead.phone && (
                  <span className="font-mono-num">
                    {formatPhoneDisplay(lead.phone)}
                  </span>
                )}
                {lead.email && (
                  <span className="inline-flex items-center gap-1">
                    <Mail className="h-3 w-3" aria-hidden="true" />
                    {lead.email}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {canEditLead && (
              <button
                type="button"
                onClick={isEditing ? () => setIsEditing(false) : startEdit}
                aria-label={isEditing ? 'Cancelar edição' : 'Editar dados do lead'}
                title={isEditing ? 'Cancelar edição' : 'Editar dados do lead'}
                className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-[#6a381f]/75 transition-colors hover:bg-[#f4f49e] hover:text-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:bg-[#2f1b0f] dark:hover:text-[#ffffb3]"
              >
                <Edit3 className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            {canDeleteLead && (
              <button
                type="button"
                onClick={() => setConfirmDelete(!confirmDelete)}
                aria-label="Eliminar lead"
                title="Eliminar lead"
                className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-[#6a381f]/75 transition-colors hover:bg-[#FDEADF] hover:text-[#C2410C] dark:text-[#ffffb3]/75 dark:hover:bg-[#3A2316] dark:hover:text-[#FB923C]"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar ficha"
              className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-[#6a381f]/75 transition-colors hover:bg-[#f4f49e] hover:text-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:bg-[#2f1b0f] dark:hover:text-[#ffffb3]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))]">
          {/* Inline delete confirmation */}
          {confirmDelete && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C2410C]/40 bg-[#FDEADF] p-3.5 text-sm dark:border-[#F08A55]/40 dark:bg-[#3A2316]">
              <p className="font-medium text-[#9A3412] dark:text-[#FED7AA]">
                Tem a certeza que pretende eliminar este lead e todo o histórico?
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[36px] cursor-pointer rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-semibold text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    if (saving) return;
                    setSaving(true);
                    try {
                      const res = await onDeleteLead(lead.id);
                      if (!res.ok) {
                        setActionFeedback({
                          type: 'error',
                          message: res.error || 'Erro ao eliminar lead no Supabase.',
                        });
                      }
                    } finally {
                      setSaving(false);
                    }
                  }}
                  className="min-h-[36px] cursor-pointer rounded-lg bg-[#C2410C] px-3 text-xs font-semibold text-[#ffffb3] hover:bg-[#9A3412] disabled:opacity-60"
                >
                  {saving ? 'A eliminar...' : 'Confirmar eliminação'}
                </button>
              </div>
            </div>
          )}

          {/* Inline Edit Form */}
          {isEditing && (
            <form
              onSubmit={saveEdit}
              className="space-y-3 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
                  Editar informações do lead
                </h3>
              </div>

              {editError && (
                <p className="text-xs font-medium text-[#C2410C] dark:text-[#FB923C]">
                  {editError}
                </p>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                    Empresa / Instituição *
                  </label>
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                    Pessoa de contacto
                  </label>
                  <input
                    type="text"
                    value={editContact}
                    onChange={(e) => setEditContact(e.target.value)}
                    placeholder="Ex: Direção Comercial, Ana Silva"
                    className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                    Telefone / WhatsApp
                  </label>
                  <input
                    type="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 font-mono-num text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                    Email
                  </label>
                  <input
                    type="email"
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                    Produto / Solução
                  </label>
                  <select
                    value={editProduct}
                    onChange={(e) => setEditProduct(e.target.value)}
                    className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  >
                    {productOptions.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                    Origem
                  </label>
                  <select
                    value={editSource}
                    onChange={(e) => setEditSource(e.target.value)}
                    className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  >
                    {sourceOptions.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                    Valor estimado ({settings.currencySymbol})
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    placeholder="Opcional"
                    className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 font-mono-num text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                    Notas gerais da conta
                  </label>
                  <textarea
                    rows={2}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  />
                </div>
                {enterprise && (enterprise.companies.length > 0 || enterprise.branches.length > 0 || enterprise.teams.length > 0) && (
                  <>
                    {enterprise.companies.length > 0 && (
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">Empresa</label>
                        <select value={editCompanyId} onChange={(e) => setEditCompanyId(e.target.value)} className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]">
                          <option value="">Sem empresa</option>
                          {enterprise.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      </div>
                    )}
                    {enterprise.branches.length > 0 && (
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">Filial</label>
                        <select value={editBranchId} onChange={(e) => setEditBranchId(e.target.value)} className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]">
                          <option value="">Sem filial</option>
                          {enterprise.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </select>
                      </div>
                    )}
                    {enterprise.teams.length > 0 && (
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">Equipa</label>
                        <select value={editTeamId} onChange={(e) => setEditTeamId(e.target.value)} className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]">
                          <option value="">Sem equipa</option>
                          {enterprise.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </select>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="min-h-[40px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-3.5 text-sm font-medium text-[#6a381f] dark:border-[#ffffb3]/25 dark:text-[#ffffb3]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[40px] cursor-pointer rounded-lg bg-[#6a381f] px-4 text-sm font-semibold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-60 dark:bg-[#ffffb3] dark:text-[#6a381f]"
                >
                  {saving ? 'A guardar...' : 'Guardar alterações'}
                </button>
              </div>
            </form>
          )}

          {/* General notes if present */}
          {!isEditing && lead.generalNotes && (
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] px-4 py-3 text-xs leading-relaxed text-[#6a381f]/80 dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:text-[#ffffb3]/80">
              <span className="font-semibold text-[#6a381f] dark:text-[#ffffb3]">
                Contexto:{' '}
              </span>
              {lead.generalNotes}
            </div>
          )}

          {/* Direct Action Bar: WhatsApp, Call, Stage */}
          <div className="flex flex-wrap items-center gap-2">
            {phoneDigits ? (
              <>
                <a
                  href={buildWhatsappUrl(lead, settings)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#6a381f] px-4 py-2 text-sm font-semibold text-[#ffffb3] transition-colors hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  <span>WhatsApp</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    const phone = lead.phone?.trim() || `+${phoneDigits}`;
                    const label = lead.contact
                      ? `${lead.contact} — ${lead.name}`
                      : lead.name;
                    if (onStartCall) {
                      onStartCall({ phone, contactLabel: label, leadId: lead.id });
                    } else {
                      window.location.href = `tel:+${phoneDigits}`;
                    }
                  }}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-4 py-2 text-sm font-semibold text-[#6a381f] transition-colors hover:bg-[#f6f6a4] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  <span>Ligar</span>
                </button>
              </>
            ) : (
              <span className="text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                Adicione um telefone para ligar ou enviar WhatsApp.
              </span>
            )}

            <div className="min-w-[160px] flex-1">
              <select
                aria-label="Etapa do funil"
                value={lead.stage}
                disabled={saving}
                onChange={async (e) => {
                  const nextStage = e.target.value as Stage;
                  setSaving(true);
                  try {
                    const res = await onUpdateLead({
                      ...lead,
                      stage: nextStage,
                      updatedAt: Date.now(),
                    });
                    if (!res.ok) {
                      setActionFeedback({
                        type: 'error',
                        message: res.error || 'Erro ao atualizar etapa no Supabase.',
                      });
                    }
                  } finally {
                    setSaving(false);
                  }
                }}
                className="min-h-[44px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm font-medium text-[#6a381f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
              >
                {STAGES.map((s) => (
                  <option key={s} value={s}>
                    Etapa: {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Next Action Box */}
          <div className="rounded-xl border border-[#6a381f]/25 bg-[#eeee88] p-3.5 dark:border-[#ffffb3]/25 dark:bg-[#2f1b0f]">
            {!isEditingNext ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-start gap-2 text-sm">
                  <Calendar
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      timing === 'overdue'
                        ? 'text-[#C2410C] dark:text-[#FB923C]'
                        : 'text-[#6a381f] dark:text-[#ffffb3]'
                    }`}
                    aria-hidden="true"
                  />
                  {lead.next ? (
                    <div className="text-[#6a381f] dark:text-[#ffffb3]">
                      <strong>Próxima ação:</strong> {lead.next.label} ·{' '}
                      <span
                        className={`tabular-nums font-medium ${
                          timing === 'overdue'
                            ? 'text-[#C2410C] dark:text-[#FB923C]'
                            : ''
                        }`}
                      >
                        {timing === 'overdue' ? 'Atrasado (' : ''}
                        {formatRelativeDateTime(lead.next.t, now)}
                        {timing === 'overdue' ? ')' : ''}
                      </span>
                      {lead.next.topic && (
                        <p className="mt-1 text-xs text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                          <strong>O que será tratado:</strong> {lead.next.topic}
                        </p>
                      )}
                    </div>
                  ) : (
                    <span className="text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                      Sem próxima ação agendada.
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={startEditNext}
                    className="min-h-[34px] cursor-pointer rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 text-xs font-semibold text-[#6a381f] hover:bg-[#f6f6a4] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
                  >
                    {lead.next ? 'Reagendar' : 'Agendar ação'}
                  </button>
                  {lead.next && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateLead({
                          ...lead,
                          next: null,
                          updatedAt: Date.now(),
                        })
                      }
                      title="Marcar ação como concluída"
                      className="inline-flex min-h-[34px] cursor-pointer items-center gap-1 rounded-lg border border-[#15803D]/35 bg-[#ffffb3] px-2.5 text-xs font-semibold text-[#15803D] hover:bg-[#E2F4EC] dark:border-[#4CC38A]/35 dark:bg-[#24140b] dark:text-[#4CC38A]"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Concluir</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <form onSubmit={saveNextAction} className="space-y-2.5">
                <div className="text-xs font-semibold text-[#6a381f] dark:text-[#ffffb3]">
                  Definir próxima ação
                </div>
                {nextError && (
                  <p className="text-xs font-medium text-[#C2410C] dark:text-[#FB923C]">
                    {nextError}
                  </p>
                )}
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={nextLabel}
                    onChange={(e) => setNextLabel(e.target.value)}
                    placeholder="Ex: Follow-up da proposta"
                    className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  />
                  <input
                    type="datetime-local"
                    value={nextWhen}
                    onChange={(e) => setNextWhen(e.target.value)}
                    className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 font-mono-num text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                    O que será tratado nesta marcação (opcional)
                  </label>
                  <textarea
                    rows={2}
                    value={nextTopic}
                    onChange={(e) => setNextTopic(e.target.value)}
                    placeholder="Pontos a abordar na reunião ou chamada..."
                    className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsEditingNext(false)}
                    className="min-h-[36px] cursor-pointer rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs font-medium text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="min-h-[36px] cursor-pointer rounded-lg bg-[#6a381f] px-3 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
                  >
                    Guardar
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Cadence Warning */}
          {fails >= 3 ? (
            <div className="flex items-center gap-2 rounded-xl border border-[#C2410C]/35 bg-[#FDEADF] px-3.5 py-2.5 text-sm font-semibold text-[#C2410C] dark:border-[#F08A55]/35 dark:bg-[#3A2316] dark:text-[#FB923C]">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {fails} tentativas sem resposta: mude de canal ou arquive este
                lead.
              </span>
            </div>
          ) : fails > 0 ? (
            <p className="text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              {fails} tentativa(s) sem resposta seguida(s).
            </p>
          ) : null}

          {/* Log Contact & Client Contacts Card */}
          <section
            aria-label="Registar contacto"
            className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
                Registar contacto
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewPersonForm(!showNewPersonForm)}
                  className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-md border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs font-semibold text-[#6a381f] hover:bg-[#e9e989] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {showNewPersonForm ? 'Fechar cadastro' : 'Cadastrar pessoa'}
                  </span>
                </button>
                <span className="font-mono-num text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                  Canal: {channel}
                </span>
              </div>
            </div>

            {/* Client contact registration form */}
            {showNewPersonForm && (
              <div className="mt-3 space-y-2.5 rounded-lg border border-[#6a381f]/20 bg-[#f4f49e] p-3 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                <p className="text-xs font-semibold text-[#6a381f] dark:text-[#ffffb3]">
                  Cadastrar contacto para {lead.name}
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={contactPersonName}
                    onChange={(e) => setContactPersonName(e.target.value)}
                    placeholder="Nome da pessoa (ex: Dra. Ana)"
                    aria-label="Nome da pessoa de contacto"
                    className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
                  />
                  <input
                    type="tel"
                    value={contactPersonPhone}
                    onChange={(e) => setContactPersonPhone(e.target.value)}
                    placeholder="Telefone / WhatsApp"
                    aria-label="Telefone do contacto"
                    className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 font-mono-num text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
                  />
                  <input
                    type="email"
                    value={contactPersonEmail}
                    onChange={(e) => setContactPersonEmail(e.target.value)}
                    placeholder="Email (opcional)"
                    aria-label="Email do contacto"
                    className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
                  />
                  <input
                    type="text"
                    value={contactPersonRole}
                    onChange={(e) => setContactPersonRole(e.target.value)}
                    placeholder="Cargo / Departamento (opcional)"
                    aria-label="Cargo do contacto"
                    className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleSavePersonOnly}
                    className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3.5 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Salvar contacto do cliente</span>
                  </button>
                </div>
              </div>
            )}

            {/* Channel segmented control */}
            <div
              role="group"
              aria-label="Canal de contacto"
              className="mt-3 grid grid-cols-4 gap-1.5 rounded-lg bg-[#f4f49e] p-1 dark:bg-[#1a0e08]"
            >
              {CHANNELS.map((c) => {
                const active = channel === c;
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setChannel(c);
                      if (c === 'WhatsApp' && (selectedResult === 'Atendeu' || selectedResult === 'Não atendeu')) {
                        setSelectedResult('Respondeu');
                      } else if (c === 'Chamada' && (selectedResult === 'Respondeu' || selectedResult === 'Visto sem resposta')) {
                        setSelectedResult('Atendeu');
                      }
                    }}
                    className={`min-h-[40px] cursor-pointer rounded-md px-2 text-xs font-semibold transition-colors active:scale-[0.98] sm:text-sm ${
                      active
                        ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                        : 'text-[#6a381f]/75 hover:text-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:text-[#ffffb3]'
                    }`}
                  >
                    {c}
                  </button>
                );
              })}
            </div>

            {/* Appointment datetime for "Marcou" */}
            <div className="mt-3">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="lead-appt-when"
                  className="block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
                >
                  Data e hora da marcação (para &quot;Marcou&quot;)
                </label>
                <button
                  type="button"
                  onClick={suggestTomorrowMorning}
                  className="cursor-pointer text-[11px] font-semibold text-[#6a381f] underline hover:opacity-80 dark:text-[#ffffb3]"
                >
                  Amanhã 10:00
                </button>
              </div>
              <input
                ref={apptRef}
                id="lead-appt-when"
                type="datetime-local"
                value={apptInput}
                onChange={(e) => {
                  setApptInput(e.target.value);
                  if (apptError) setApptError(null);
                  if (actionFeedback?.type === 'error') setActionFeedback(null);
                }}
                className={`min-h-[42px] w-full rounded-lg border bg-[#ffffb3] px-3 py-2 font-mono-num text-sm text-[#6a381f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:bg-[#1a0e08] dark:text-[#ffffb3] ${
                  apptError
                    ? 'border-[#C2410C] dark:border-[#FB923C]'
                    : 'border-[#6a381f]/25 dark:border-[#ffffb3]/25'
                }`}
              />
              {apptError && (
                <p
                  role="alert"
                  className="mt-1 text-xs font-semibold text-[#C2410C] dark:text-[#FB923C]"
                >
                  {apptError}
                </p>
              )}
            </div>

            {/* Contact Note + Primary Save Contact & Save Note buttons */}
            <div className="mt-3">
              <label
                htmlFor="lead-contact-note"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Nota do contacto
              </label>
              <textarea
                ref={noteRef}
                id="lead-contact-note"
                rows={2}
                value={noteInput}
                onChange={(e) => {
                  setNoteInput(e.target.value);
                  if (noteError) setNoteError(null);
                  if (actionFeedback?.type === 'error') setActionFeedback(null);
                }}
                placeholder="Resumo do que foi falado, observações ou objeções..."
                className={`w-full rounded-lg border bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] placeholder:text-[#6a381f]/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:placeholder:text-[#ffffb3]/45 ${
                  noteError
                    ? 'border-[#C2410C] dark:border-[#FB923C]'
                    : 'border-[#6a381f]/25 dark:border-[#ffffb3]/25'
                }`}
              />
              {noteError && (
                <p
                  role="alert"
                  className="mt-1 text-xs font-semibold text-[#C2410C] dark:text-[#FB923C]"
                >
                  {noteError}
                </p>
              )}
              <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleSaveNoteOnly}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/30 bg-[#f4f49e] px-3.5 py-2 text-xs font-semibold text-[#6a381f] transition-colors hover:bg-[#e9e989] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/30 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Salvar nota do contacto</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleLogResult(selectedResult)}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 py-2 text-xs font-semibold text-[#ffffb3] transition-colors hover:bg-[#532a16] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Registar e salvar ({channel}: {selectedResult})</span>
                </button>
              </div>
            </div>

            {/* Inline action feedback right where user clicks */}
            {actionFeedback && (
              <div
                role="status"
                aria-live="polite"
                className={`mt-3 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${
                  actionFeedback.type === 'success'
                    ? 'border-[#15803D]/35 bg-[#E2F4EC] text-[#166534] dark:border-[#4CC38A]/35 dark:bg-[#14352A] dark:text-[#4CC38A]'
                    : 'border-[#C2410C]/35 bg-[#FDEADF] text-[#9A3412] dark:border-[#F08A55]/35 dark:bg-[#3A2316] dark:text-[#FED7AA]'
                }`}
              >
                {actionFeedback.type === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{actionFeedback.message}</span>
              </div>
            )}

            {/* Result buttons */}
            <div className="mt-3">
              <span className="mb-1.5 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                Ou registe diretamente pelo resultado do contacto:
              </span>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {CONTACT_RESULTS.map((res) => {
                  const tone = getResultTone(res);
                  return (
                    <button
                      key={res}
                      type="button"
                      onClick={() => handleLogResult(res)}
                      className={`min-h-[42px] cursor-pointer rounded-lg border px-3 py-2 text-xs font-semibold transition-all active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] sm:text-sm ${
                        tone === 'positive'
                          ? 'border-[#15803D]/35 bg-[#E2F4EC]/85 text-[#166534] hover:bg-[#E2F4EC] dark:border-[#4CC38A]/35 dark:bg-[#14352A]/80 dark:text-[#4CC38A] dark:hover:bg-[#14352A]'
                          : 'border-[#C2410C]/35 bg-[#FDEADF]/85 text-[#9A3412] hover:bg-[#FDEADF] dark:border-[#F08A55]/35 dark:bg-[#3A2316]/80 dark:text-[#FB923C] dark:hover:bg-[#3A2316]'
                      }`}
                    >
                      {res}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Registered Client Contacts Section */}
          {(lead.contacts && lead.contacts.length > 0) && (
            <section
              aria-label="Contactos cadastrados do cliente"
              className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Users
                    className="h-4 w-4 text-[#6a381f]/80 dark:text-[#ffffb3]/80"
                    aria-hidden="true"
                  />
                  <h3 className="font-display text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
                    Contactos cadastrados
                  </h3>
                </div>
                <span className="font-mono-num text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                  {lead.contacts.length} contacto(s)
                </span>
              </div>
              <ul className="mt-3 divide-y divide-[#6a381f]/15 dark:divide-[#ffffb3]/15">
                {lead.contacts.map((cc) => {
                  const ccDigits = formatPhoneDigits(cc.phone);
                  return (
                    <li
                      key={cc.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0 text-xs">
                        <p className="font-semibold text-[#6a381f] dark:text-[#ffffb3]">
                          {cc.name}
                          {cc.role ? (
                            <span className="font-normal text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                              {' '}· {cc.role}
                            </span>
                          ) : null}
                        </p>
                        <p className="mt-0.5 font-mono-num text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                          {cc.phone ? formatPhoneDisplay(cc.phone) : 'Sem telefone'}
                          {cc.email ? ` · ${cc.email}` : ''}
                        </p>
                      </div>
                      {ccDigits && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const phone = cc.phone?.trim() || `+${ccDigits}`;
                              const label = `${cc.name} — ${lead.name}`;
                              if (onStartCall) {
                                onStartCall({
                                  phone,
                                  contactLabel: label,
                                  leadId: lead.id,
                                  contactId: cc.id,
                                });
                              } else {
                                window.location.href = `tel:+${ccDigits}`;
                              }
                            }}
                            className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-md border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-[11px] font-semibold text-[#6a381f] hover:bg-[#e9e989] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                          >
                            <Phone className="h-3 w-3" aria-hidden="true" />
                            <span>Ligar</span>
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* Saved Contact Notes Section */}
          <section
            aria-label="Notas dos contactos salvos"
            className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <FileText
                  className="h-4 w-4 text-[#6a381f]/80 dark:text-[#ffffb3]/80"
                  aria-hidden="true"
                />
                <h3 className="font-display text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
                  Notas dos contactos salvos
                </h3>
              </div>
              <span className="font-mono-num text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                {savedNotes.length} nota(s)
              </span>
            </div>

            {savedNotes.length === 0 ? (
              <p className="mt-2 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                Ainda sem notas salvas. Escreva no campo &quot;Nota do contacto&quot; acima e clique em &quot;Salvar nota do contacto&quot;.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-[#6a381f]/15 dark:divide-[#ffffb3]/15">
                {savedNotes.map((ev) => (
                  <li key={`note-${ev.id}`} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                      <span className="font-mono-num">
                        {formatFullDateTimePt(ev.t)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{ev.type}</span>
                      {ev.res !== 'Nota guardada' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{ev.res}</span>
                        </>
                      )}
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-[#6a381f] dark:text-[#ffffb3]">
                      {ev.note}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Contact History Timeline */}
          <section
            aria-label="Histórico de contactos"
            className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
                Histórico completo
              </h3>
              <span className="font-mono-num text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                {events.length} registo(s)
              </span>
            </div>

            {events.length === 0 ? (
              <p className="mt-2 text-sm text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                Ainda sem contactos registados. Registe o primeiro acima.
              </p>
            ) : (
              <ul className="relative mt-3 space-y-4 pl-5 before:absolute before:top-2 before:bottom-2 before:left-[5px] before:w-px before:bg-[#6a381f]/25 dark:before:bg-[#ffffb3]/25">
                {events.map((ev) => {
                  const tone = getResultTone(ev.res);
                  return (
                    <li key={ev.id} className="relative text-sm">
                      <span
                        aria-hidden="true"
                        className={`absolute top-1.5 -left-5 h-2.5 w-2.5 rounded-full ${
                          tone === 'positive'
                            ? 'bg-[#15803D] dark:bg-[#4CC38A]'
                            : tone === 'negative'
                              ? 'bg-[#C2410C] dark:bg-[#FB923C]'
                              : 'bg-[#6a381f] dark:bg-[#ffffb3]'
                        }`}
                      />
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-mono-num text-xs font-semibold text-[#6a381f] dark:text-[#ffffb3]">
                          {formatDateTime(ev.t)}
                        </span>
                        <span className="text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                          · {ev.type}:{' '}
                          <span
                            className={`font-semibold ${
                              tone === 'positive'
                                ? 'text-[#15803D] dark:text-[#4CC38A]'
                                : tone === 'negative'
                                  ? 'text-[#C2410C] dark:text-[#FB923C]'
                                  : 'text-[#6a381f] dark:text-[#ffffb3]'
                            }`}
                          >
                            {ev.res}
                          </span>
                        </span>
                      </div>
                      {ev.note && (
                        <p className="mt-1 text-xs leading-relaxed text-[#6a381f] dark:text-[#ffffb3]">
                          {ev.note}
                        </p>
                      )}
                      {ev.appt && (
                        <p className="mt-1 font-mono-num text-xs font-medium text-[#6a381f] dark:text-[#ffffb3]">
                          Marcado para {formatDateTime(ev.appt)}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
