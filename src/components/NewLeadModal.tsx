import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { STAGES } from '../data/initialData';
import { CrmSettings, Lead, Stage } from '../types/crm';
import type { Branch, Company, Department, SalesTeam } from '../types/enterprise';

interface NewLeadModalProps {
  isOpen: boolean;
  defaultStage: Stage;
  settings: CrmSettings;
  enterprise?: {
    companies: Company[];
    branches: Branch[];
    departments: Department[];
    teams: SalesTeam[];
  };
  onClose: () => void;
  onCreateLead: (lead: Lead) => Promise<{ ok: boolean; error?: string }>;
}

export function NewLeadModal({
  isOpen,
  defaultStage,
  settings,
  enterprise,
  onClose,
  onCreateLead,
}: NewLeadModalProps) {
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [product, setProduct] = useState(settings.products[0] || '');
  const [source, setSource] = useState(settings.sources[0] || 'Visita');
  const [stage, setStage] = useState<Stage>(defaultStage);
  const [estimatedValue, setEstimatedValue] = useState('');
  const [generalNotes, setGeneralNotes] = useState('');
  const [nextLabel, setNextLabel] = useState('');
  const [nextWhen, setNextWhen] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setContact('');
    setPhone('');
    setEmail('');
    setProduct(settings.products[0] || '');
    setSource(settings.sources[0] || 'Visita');
    setStage(defaultStage);
    setEstimatedValue('');
    setGeneralNotes('');
    setNextLabel('');
    setNextWhen('');
    setCompanyId('');
    setBranchId('');
    setDepartmentId('');
    setTeamId('');
    setError(null);
    setSaving(false);
  }, [isOpen, defaultStage, settings.products, settings.sources]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!name.trim()) {
      setError('Indique o nome da empresa ou cliente.');
      return;
    }

    let nextAction: Lead['next'] = null;
    if (nextWhen) {
      const ts = new Date(nextWhen).getTime();
      if (Number.isNaN(ts)) {
        setError('A data da próxima ação é inválida.');
        return;
      }
      nextAction = {
        t: ts,
        label: nextLabel.trim() || 'Primeiro contacto',
      };
    }

    const parsedValue = estimatedValue.trim()
      ? Number(estimatedValue)
      : undefined;
    const now = Date.now();

    const newLead: Lead = {
      id: `lead-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim(),
      contact: contact.trim(),
      phone: phone.trim(),
      email: email.trim() || undefined,
      product,
      stage,
      source,
      estimatedValue:
        parsedValue && !Number.isNaN(parsedValue) && parsedValue > 0
          ? parsedValue
          : undefined,
      generalNotes: generalNotes.trim() || undefined,
      createdAt: now,
      updatedAt: now,
      events: [],
      next: nextAction,
      ...(companyId ? { companyId } : {}),
      ...(branchId ? { branchId } : {}),
      ...(departmentId ? { departmentId } : {}),
      ...(teamId ? { teamId } : {}),
    };

    setSaving(true);
    setError(null);
    try {
      const res = await onCreateLead(newLead);
      if (res.ok) {
        onClose();
      } else {
        setError(res.error || 'Erro ao gravar lead no Supabase.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Adicionar novo lead"
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#1a0e08]/65 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-[560px] flex-col overflow-hidden rounded-t-2xl border border-[#6a381f]/25 bg-[#ffffb3] shadow-2xl md:rounded-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
        <div className="flex items-center justify-between border-b border-[#6a381f]/20 px-5 py-4 dark:border-[#ffffb3]/20">
          <h2 className="font-display text-lg font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
            Novo lead
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-[#6a381f]/75 hover:bg-[#f4f49e] hover:text-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:bg-[#2f1b0f] dark:hover:text-[#ffffb3]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))]"
        >
          {error && (
            <p
              role="alert"
              className="rounded-lg bg-[#FDEADF] px-3 py-2 text-xs font-semibold text-[#C2410C] dark:bg-[#3A2316] dark:text-[#FB923C]"
            >
              {error}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label
                htmlFor="new-lead-name"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Empresa / Instituição *
              </label>
              <input
                id="new-lead-name"
                type="text"
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Empresa Horizonte Lda"
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>

            <div>
              <label
                htmlFor="new-lead-contact"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Pessoa de contacto
              </label>
              <input
                id="new-lead-contact"
                type="text"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                placeholder="Ex: Direção, Sr. João"
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>

            <div>
              <label
                htmlFor="new-lead-phone"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Telefone / WhatsApp (com indicativo)
              </label>
              <input
                id="new-lead-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Ex: 244923000000"
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 font-mono-num text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>

            <div>
              <label
                htmlFor="new-lead-product"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Produto / Solução
              </label>
              <select
                id="new-lead-product"
                value={product}
                onChange={(e) => setProduct(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                {settings.products.length === 0 ? (
                  <option value="">Sem produto definido</option>
                ) : (
                  settings.products.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label
                htmlFor="new-lead-source"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Origem
              </label>
              <select
                id="new-lead-source"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                {settings.sources.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="new-lead-stage"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Etapa inicial
              </label>
              <select
                id="new-lead-stage"
                value={stage}
                onChange={(e) => setStage(e.target.value as Stage)}
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                {STAGES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="new-lead-value"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Valor estimado ({settings.currencySymbol})
              </label>
              <input
                id="new-lead-value"
                type="number"
                min="0"
                value={estimatedValue}
                onChange={(e) => setEstimatedValue(e.target.value)}
                placeholder="Opcional"
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 font-mono-num text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>

            <div>
              <label
                htmlFor="new-lead-email"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Email
              </label>
              <input
                id="new-lead-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Opcional"
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>

            <div>
              <label
                htmlFor="new-lead-next-when"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Agendar próximo contacto (opcional)
              </label>
              <input
                id="new-lead-next-when"
                type="datetime-local"
                value={nextWhen}
                onChange={(e) => setNextWhen(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 font-mono-num text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>

            {nextWhen && (
              <div className="sm:col-span-2">
                <label
                  htmlFor="new-lead-next-label"
                  className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
                >
                  Descrição da ação agendada
                </label>
                <input
                  id="new-lead-next-label"
                  type="text"
                  value={nextLabel}
                  onChange={(e) => setNextLabel(e.target.value)}
                  placeholder="Ex: Ligar para apresentar proposta comercial"
                  className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                />
              </div>
            )}

            {enterprise && (enterprise.companies.length > 0 || enterprise.branches.length > 0 || enterprise.teams.length > 0) && (
              <>
                {enterprise.companies.length > 0 && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                      Empresa (opcional)
                    </label>
                    <select
                      value={companyId}
                      onChange={(e) => setCompanyId(e.target.value)}
                      className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                    >
                      <option value="">Sem empresa</option>
                      {enterprise.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                )}
                {enterprise.branches.length > 0 && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                      Filial (opcional)
                    </label>
                    <select
                      value={branchId}
                      onChange={(e) => setBranchId(e.target.value)}
                      className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                    >
                      <option value="">Sem filial</option>
                      {enterprise.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </div>
                )}
                {enterprise.teams.length > 0 && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                      Equipa (opcional)
                    </label>
                    <select
                      value={teamId}
                      onChange={(e) => setTeamId(e.target.value)}
                      className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                    >
                      <option value="">Sem equipa</option>
                      {enterprise.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </div>
                )}
              </>
            )}

            <div className="sm:col-span-2">
              <label
                htmlFor="new-lead-notes"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Notas iniciais (opcional)
              </label>
              <textarea
                id="new-lead-notes"
                rows={2}
                value={generalNotes}
                onChange={(e) => setGeneralNotes(e.target.value)}
                placeholder="Contexto, dimensão da empresa, decisor..."
                className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="min-h-[44px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-sm font-medium text-[#6a381f] hover:bg-[#f4f49e] disabled:opacity-50 dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] cursor-pointer rounded-lg bg-[#6a381f] px-5 text-sm font-semibold text-[#ffffb3] hover:bg-[#532a16] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
            >
              {saving ? 'A guardar...' : 'Guardar lead'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
