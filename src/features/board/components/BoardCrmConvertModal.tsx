import { useState } from 'react';
import { ArrowRightLeft, CheckCircle2, ShieldAlert, X } from 'lucide-react';
import { STAGES } from '../../../data/initialData';
import { postGoalsAction } from '../../../features/goals/services/goalsClient';
import { upsertSupabaseActivity } from '../../../lib/supabase';
import type { CrmSettings, Lead, Stage } from '../../../types/crm';
import type {
  BoardConversionKind,
  BoardElement,
  KanbanCardItem,
} from '../types/board';

interface BoardCrmConvertModalProps {
  open: boolean;
  element: BoardElement | null;
  kanbanCard?: KanbanCardItem;
  leads: Lead[];
  settings: CrmSettings;
  organizationId: string;
  userId: string;
  onClose: () => void;
  onCreateLead?: (lead: Lead) => Promise<{ ok: boolean; error?: string }>;
  onMarkConverted: (elementId: string, entityType: 'lead' | 'activity' | 'goal' | 'stage_sync', entityId: string) => void;
}

export function BoardCrmConvertModal({
  open,
  element,
  kanbanCard,
  leads,
  settings,
  organizationId,
  userId,
  onClose,
  onCreateLead,
  onMarkConverted,
}: BoardCrmConvertModalProps) {
  const defaultKind: BoardConversionKind =
    element?.type === 'goal'
      ? 'goal'
      : element?.type === 'kanban' && kanbanCard
        ? 'lead'
        : element?.type === 'orgnode'
          ? 'team_assignment'
          : element?.type === 'timeline'
            ? 'project_activity'
            : 'task';

  const [kind, setKind] = useState<BoardConversionKind>(defaultKind);
  const [title, setTitle] = useState(
    kanbanCard?.title || element?.title?.replace(/\n/g, ' ') || '',
  );
  const [details, setDetails] = useState(
    element?.content || '',
  );
  const [selectedLeadId, setSelectedLeadId] = useState(
    kanbanCard?.crmLeadId || leads[0]?.id || '',
  );
  const [stage, setStage] = useState<Stage>('Novo lead');
  const [targetAmount, setTargetAmount] = useState(
    element?.meta?.targetAmount || 0,
  );
  const [currencyCode, setCurrencyCode] = useState(
    element?.meta?.currencyCode || 'AOA',
  );
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  if (!open || !element) return null;

  const handleConfirm = async () => {
    if (!title.trim()) {
      setFeedback({ ok: false, msg: 'Defina um título válido antes de converter.' });
      return;
    }
    if (!confirmed) {
      setFeedback({ ok: false, msg: 'Confirme explicitamente a criação deste registo real no CRM.' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);

    try {
      const now = Date.now();
      if (kind === 'lead') {
        if (!onCreateLead) {
          setFeedback({ ok: false, msg: 'Criação de oportunidades indisponível nesta sessão.' });
          setSubmitting(false);
          return;
        }
        const leadId = `lead-${now}-${Math.random().toString(36).slice(2, 6)}`;
        const res = await onCreateLead({
          id: leadId,
          name: title.trim(),
          contact: kanbanCard?.assignee || element.meta?.person || '',
          phone: '',
          contacts: [],
          product: settings.products[0] || 'Serviço Principal',
          stage,
          source: settings.sources[0] || 'ABIZMAR BOARD',
          estimatedValue: kanbanCard?.value || targetAmount || undefined,
          generalNotes: `Criado a partir do ABIZMAR BOARD: ${details}`.trim(),
          createdAt: now,
          updatedAt: now,
          events: [],
          next: null,
        });
        if (!res.ok) {
          setFeedback({ ok: false, msg: res.error || 'Falha ao criar oportunidade no CRM.' });
        } else {
          onMarkConverted(element.id, 'lead', leadId);
          setFeedback({ ok: true, msg: 'Oportunidade comercial criada com sucesso no CRM.' });
        }
      } else if (kind === 'goal') {
        const start = new Date();
        const end = new Date();
        end.setDate(end.getDate() + 30);
        const toIso = (d: Date) => d.toISOString().slice(0, 10);
        const res = await postGoalsAction({
          action: 'upsert_goal',
          organizationId,
          goal: {
            name: title.trim(),
            description: details || 'Meta criada via ABIZMAR BOARD',
            goalKind: element.meta?.goalKind || 'financial',
            scopeType: 'organization',
            targetAmount: Math.max(0, Number(targetAmount) || 0),
            currencyCode,
            periodicity: element.meta?.periodicity || 'monthly',
            startDate: element.meta?.startDate || toIso(start),
            endDate: element.meta?.endDate || toIso(end),
            status: 'active',
          },
        });
        if (!res.ok) {
          setFeedback({ ok: false, msg: res.error || 'Falha ao criar meta comercial real.' });
        } else {
          onMarkConverted(element.id, 'goal', `goal-${now}`);
          setFeedback({ ok: true, msg: 'Meta comercial criada em Metas e Faturamento.' });
        }
      } else {
        // task | project_activity | team_assignment | kanban_stage_sync
        const targetLead = leads.find((l) => l.id === selectedLeadId);
        const actId = `act-board-${now}-${Math.random().toString(36).slice(2, 6)}`;
        const actTitle =
          kind === 'team_assignment'
            ? `Atribuição: ${title.trim()} (${element.meta?.person || 'Responsável'})`
            : kind === 'kanban_stage_sync'
              ? `Etapa Kanban: ${title.trim()}`
              : title.trim();

        const res = await upsertSupabaseActivity(
          {
            id: actId,
            organizationId,
            leadId: targetLead?.id,
            clientId: targetLead?.clientId,
            assignedUserId: userId,
            type: kind === 'project_activity' ? 'task' : 'task',
            title: actTitle,
            description: `[ABIZMAR BOARD] ${details || 'Registo criado a partir do whiteboard.'}`,
            status: 'pending',
            priority: 'medium',
            createdAt: now,
            updatedAt: now,
          },
          null,
        );
        if (!res.ok) {
          setFeedback({ ok: false, msg: res.error || 'Erro ao gravar atividade no Supabase.' });
        } else {
          onMarkConverted(
            element.id,
            kind === 'kanban_stage_sync' ? 'stage_sync' : 'activity',
            actId,
          );
          setFeedback({ ok: true, msg: 'Registo criado com sucesso nas atividades do CRM.' });
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#6A381F]/25 bg-[#FCFBF6] text-[#2D1A0E] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#6A381F]/15 bg-[#FFFFB3] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="h-5 w-5 text-[#6A381F]" />
            <h2 className="font-display text-base font-extrabold text-[#6A381F]">
              Converter para Operação Real do CRM
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg hover:bg-[#6A381F]/10"
          >
            <X className="h-4 w-4 text-[#6A381F]" />
          </button>
        </div>

        <div className="space-y-3.5 p-5 text-xs">
          <div>
            <label className="mb-1 block font-bold text-[#6A381F]">Tipo de conversão</label>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as BoardConversionKind)}
              className="min-h-[38px] w-full rounded-lg border border-[#6A381F]/25 bg-white px-3 outline-none"
            >
              <option value="task">Post-it → Tarefa comercial</option>
              <option value="lead">Cartão → Oportunidade / Lead</option>
              <option value="project_activity">Elemento de projeto → Atividade CRM</option>
              <option value="team_assignment">Responsável → Atribuição de equipa</option>
              <option value="goal">Meta visual → Meta comercial</option>
              <option value="kanban_stage_sync">Etapa de Kanban → Acompanhamento</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block font-bold text-[#6A381F]">Título</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="min-h-[38px] w-full rounded-lg border border-[#6A381F]/25 bg-white px-3 outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block font-bold text-[#6A381F]">Descrição / Contexto</label>
            <textarea
              rows={2}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              className="w-full rounded-lg border border-[#6A381F]/25 bg-white p-2.5 outline-none"
            />
          </div>

          {kind === 'lead' && (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block font-bold text-[#6A381F]">Etapa no Funil</label>
                <select
                  value={stage}
                  onChange={(e) => setStage(e.target.value as Stage)}
                  className="min-h-[38px] w-full rounded-lg border border-[#6A381F]/25 bg-white px-2.5 outline-none"
                >
                  {STAGES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-bold text-[#6A381F]">Valor estimado</label>
                <input
                  type="number"
                  min={0}
                  value={targetAmount}
                  onChange={(e) => setTargetAmount(Number(e.target.value) || 0)}
                  className="min-h-[38px] w-full rounded-lg border border-[#6A381F]/25 bg-white px-3 font-mono-num outline-none"
                />
              </div>
            </div>
          )}

          {kind === 'goal' && (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block font-bold text-[#6A381F]">Valor alvo</label>
                <input
                  type="number"
                  min={0}
                  value={targetAmount}
                  onChange={(e) => setTargetAmount(Number(e.target.value) || 0)}
                  className="min-h-[38px] w-full rounded-lg border border-[#6A381F]/25 bg-white px-3 font-mono-num outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-bold text-[#6A381F]">Moeda</label>
                <select
                  value={currencyCode}
                  onChange={(e) => setCurrencyCode(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-[#6A381F]/25 bg-white px-2.5 outline-none"
                >
                  <option value="AOA">AOA (Kz)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="USD">USD ($)</option>
                  <option value="BRL">BRL (R$)</option>
                  <option value="GBP">GBP (£)</option>
                </select>
              </div>
            </div>
          )}

          {kind !== 'lead' && kind !== 'goal' && leads.length > 0 && (
            <div>
              <label className="mb-1 block font-bold text-[#6A381F]">
                Associar a lead existente (opcional)
              </label>
              <select
                value={selectedLeadId}
                onChange={(e) => setSelectedLeadId(e.target.value)}
                className="min-h-[38px] w-full rounded-lg border border-[#6A381F]/25 bg-white px-2.5 outline-none"
              >
                <option value="">Sem lead específico</option>
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.stage})
                  </option>
                ))}
              </select>
            </div>
          )}

          <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-[#6A381F]/20 bg-[#F5EFE6]/70 p-3">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#6A381F]"
            />
            <span className="leading-snug">
              Confirmo a criação deste registo real no ABIZMAR CRM respeitando as permissões da minha organização.
            </span>
          </label>

          {feedback && (
            <div
              className={`flex items-start gap-2 rounded-lg p-2.5 text-[11px] font-semibold ${
                feedback.ok
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'bg-red-50 text-red-800'
              }`}
            >
              {feedback.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{feedback.msg}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-lg border border-[#6A381F]/20 px-3.5 py-2 font-semibold"
            >
              Fechar
            </button>
            <button
              type="button"
              disabled={submitting || !confirmed}
              onClick={() => {
                void handleConfirm();
              }}
              className="cursor-pointer rounded-lg bg-[#6A381F] px-4 py-2 font-bold text-[#FFFFB3] hover:bg-[#532A16] disabled:opacity-50"
            >
              {submitting ? 'A gravar...' : 'Confirmar e criar no CRM'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
