import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  History,
  Mail,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Send,
  Shield,
  ShieldPlus,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  DEFAULT_ROLE_MATRIX,
  hasPermission,
  INVITABLE_ROLES,
  RBAC_MODULES,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
} from '../../rbac/rbacEngine';
import type { Branch, Department, SalesTeam } from '../../../types/enterprise';
import type {
  CustomRoleDefinition,
  EffectivePermissions,
  InvitationStatus,
  TeamInvitationRecord,
  TeamMemberRecord,
  TeamStatePayload,
} from '../../../types/rbac';
import {
  cancelTeamInvitation,
  deleteCustomRole,
  deletePermissionTemplate,
  fetchTeamState,
  removeTeamMember,
  resendTeamInvitation,
  updateTeamMember,
  updateTeamMemberStatus,
  type InvitationMutationResult,
} from '../services/teamClient';
import { CustomRoleModal } from './CustomRoleModal';
import { InviteUserModal } from './InviteUserModal';
import { PermissionsEditorModal } from './PermissionsEditorModal';

type TeamSubTab = 'users' | 'invites' | 'roles' | 'audit';
type InviteFilter = 'all' | 'pending' | 'accepted' | 'expired' | 'cancelled';

interface TeamManagementPanelProps {
  organizationId: string;
  actorPermissions?: EffectivePermissions | null;
  branches: Branch[];
  departments: Department[];
  teams: SalesTeam[];
  openInviteSignal?: number;
  onTeamChanged?: () => void;
}

const INVITE_STATUS_LABELS: Record<InvitationStatus, string> = {
  pending: 'Pendente',
  accepted: 'Aceite',
  expired: 'Expirado',
  cancelled: 'Cancelado',
  revoked: 'Revogado',
};

const INVITE_STATUS_STYLES: Record<InvitationStatus, string> = {
  pending: 'bg-amber-100 text-amber-800 border-amber-200',
  accepted: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  expired: 'bg-stone-100 text-stone-600 border-stone-200',
  cancelled: 'bg-red-50 text-red-700 border-red-200',
  revoked: 'bg-red-50 text-red-700 border-red-200',
};

const MEMBER_STATUS_LABELS: Record<string, string> = {
  active: 'Ativo',
  invited: 'Convidado',
  suspended: 'Suspenso',
  removed: 'Removido',
};

export function TeamManagementPanel({
  organizationId,
  actorPermissions,
  branches,
  departments,
  teams,
  openInviteSignal = 0,
  onTeamChanged,
}: TeamManagementPanelProps) {
  const [subTab, setSubTab] = useState<TeamSubTab>('users');
  const [inviteFilter, setInviteFilter] = useState<InviteFilter>('all');
  const [loading, setLoading] = useState(false);
  const [state, setState] = useState<TeamStatePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string; copyUrl?: string } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Modals
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [editingMemberPerms, setEditingMemberPerms] = useState<TeamMemberRecord | null>(null);
  const [editingMemberUnit, setEditingMemberUnit] = useState<TeamMemberRecord | null>(null);
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<CustomRoleDefinition | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'cancel_invite'; invite: TeamInvitationRecord }
    | { type: 'suspend_member'; member: TeamMemberRecord }
    | { type: 'reactivate_member'; member: TeamMemberRecord }
    | { type: 'remove_member'; member: TeamMemberRecord }
    | { type: 'delete_role'; role: CustomRoleDefinition }
    | null
  >(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadState = useCallback(async () => {
    if (!organizationId) return;
    setLoading(true);
    setError(null);
    const res = await fetchTeamState(organizationId);
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.error || 'Não foi possível carregar os dados da equipa.');
      return;
    }
    setState(res.data);
  }, [organizationId]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    if (openInviteSignal > 0 && state) {
      setShowInviteModal(true);
    }
  }, [openInviteSignal, state]);

  const effectivePerms = state?.myPermissions || actorPermissions || null;
  const canInvite = effectivePerms
    ? hasPermission(effectivePerms, 'team', 'create') ||
      hasPermission(effectivePerms, 'team', 'manage')
    : false;
  const canEditTeam = effectivePerms
    ? hasPermission(effectivePerms, 'team', 'edit') ||
      hasPermission(effectivePerms, 'team', 'manage')
    : false;
  const canDeleteTeam = effectivePerms
    ? hasPermission(effectivePerms, 'team', 'delete') ||
      hasPermission(effectivePerms, 'team', 'manage')
    : false;
  const canViewAudit = effectivePerms
    ? hasPermission(effectivePerms, 'audit', 'view')
    : false;

  const branchMap = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);
  const deptMap = useMemo(() => new Map(departments.map((d) => [d.id, d.name])), [departments]);
  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);

  const filteredInvitations = useMemo(() => {
    const all = state?.invitations || [];
    if (inviteFilter === 'all') return all;
    if (inviteFilter === 'cancelled') {
      return all.filter((i) => i.status === 'cancelled' || i.status === 'revoked');
    }
    return all.filter((i) => i.status === inviteFilter);
  }, [state?.invitations, inviteFilter]);

  const inviteCounts = useMemo(() => {
    const all = state?.invitations || [];
    return {
      all: all.length,
      pending: all.filter((i) => i.status === 'pending').length,
      accepted: all.filter((i) => i.status === 'accepted').length,
      expired: all.filter((i) => i.status === 'expired').length,
      cancelled: all.filter((i) => i.status === 'cancelled' || i.status === 'revoked').length,
    };
  }, [state?.invitations]);

  const handleInvited = async (result: InvitationMutationResult) => {
    setFeedback({
      type: 'ok',
      msg: result.emailSent
        ? `Convite enviado por email para ${result.invitation.email}.`
        : `Convite criado para ${result.invitation.email}. Copie o link para partilhar manualmente.`,
      copyUrl: result.acceptUrl,
    });
    await loadState();
    onTeamChanged?.();
  };

  const handleResend = async (inv: TeamInvitationRecord) => {
    setBusyId(inv.id);
    setFeedback(null);
    const res = await resendTeamInvitation(inv.id, organizationId);
    setBusyId(null);
    if (!res.ok || !res.data) {
      setFeedback({ type: 'err', msg: res.error || 'Falha ao reenviar convite.' });
      return;
    }
    setFeedback({
      type: 'ok',
      msg: res.data.emailSent
        ? `Convite reenviado para ${inv.email}.`
        : `Novo link gerado para ${inv.email}. Copie e partilhe manualmente.`,
      copyUrl: res.data.acceptUrl,
    });
    await loadState();
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    setFeedback(null);
    if (confirmAction.type === 'cancel_invite') {
      setBusyId(confirmAction.invite.id);
      const res = await cancelTeamInvitation(confirmAction.invite.id, organizationId);
      setBusyId(null);
      setConfirmAction(null);
      if (!res.ok) {
        setFeedback({ type: 'err', msg: res.error || 'Erro ao cancelar convite.' });
        return;
      }
      setFeedback({ type: 'ok', msg: `Convite para ${confirmAction.invite.email} cancelado.` });
      await loadState();
      return;
    }
    if (confirmAction.type === 'suspend_member' || confirmAction.type === 'reactivate_member') {
      const nextStatus = confirmAction.type === 'suspend_member' ? 'suspended' : 'active';
      setBusyId(confirmAction.member.userId);
      const res = await updateTeamMemberStatus(confirmAction.member.userId, {
        organizationId,
        status: nextStatus,
      });
      setBusyId(null);
      setConfirmAction(null);
      if (!res.ok) {
        setFeedback({ type: 'err', msg: res.error || 'Erro ao alterar estado do utilizador.' });
        return;
      }
      setFeedback({
        type: 'ok',
        msg:
          nextStatus === 'suspended'
            ? `${confirmAction.member.displayName} foi suspenso.`
            : `${confirmAction.member.displayName} foi reativado.`,
      });
      await loadState();
      onTeamChanged?.();
      return;
    }
    if (confirmAction.type === 'remove_member') {
      setBusyId(confirmAction.member.userId);
      const res = await removeTeamMember(confirmAction.member.userId, organizationId);
      setBusyId(null);
      setConfirmAction(null);
      if (!res.ok) {
        setFeedback({ type: 'err', msg: res.error || 'Erro ao remover utilizador.' });
        return;
      }
      setFeedback({
        type: 'ok',
        msg: `${confirmAction.member.displayName} removido da organização (histórico preservado).`,
      });
      await loadState();
      onTeamChanged?.();
      return;
    }
    if (confirmAction.type === 'delete_role') {
      setBusyId(confirmAction.role.id);
      const res = await deleteCustomRole(confirmAction.role.id, organizationId);
      setBusyId(null);
      setConfirmAction(null);
      if (!res.ok) {
        setFeedback({ type: 'err', msg: res.error || 'Erro ao remover função.' });
        return;
      }
      setFeedback({ type: 'ok', msg: `Função "${confirmAction.role.name}" removida.` });
      await loadState();
    }
  };

  const handleSaveUnitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMemberUnit) return;
    setBusyId(editingMemberUnit.userId);
    const res = await updateTeamMember(editingMemberUnit.userId, {
      organizationId,
      role: editingMemberUnit.role === 'owner' ? undefined : editingMemberUnit.role,
      customRoleId: editingMemberUnit.customRoleId || null,
      branchId: editingMemberUnit.branchId || null,
      departmentId: editingMemberUnit.departmentId || null,
      teamId: editingMemberUnit.teamId || null,
    });
    setBusyId(null);
    if (!res.ok) {
      setFeedback({ type: 'err', msg: res.error || 'Erro ao atualizar utilizador.' });
      return;
    }
    setEditingMemberUnit(null);
    setFeedback({ type: 'ok', msg: 'Função e unidade do utilizador atualizadas.' });
    await loadState();
    onTeamChanged?.();
  };

  const copyFeedbackUrl = async () => {
    if (!feedback?.copyUrl) return;
    try {
      await navigator.clipboard.writeText(feedback.copyUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore
    }
  };

  if (loading && !state) {
    return (
      <div className="flex items-center justify-center rounded-2xl border border-stone-200 bg-white py-12 text-sm text-stone-500">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[#6A381F]" />
        A carregar equipa, licenças e permissões…
      </div>
    );
  }

  if (error && !state) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800">
        <p className="font-semibold">Não foi possível carregar Equipa e Utilizadores</p>
        <p className="mt-1 text-xs">{error}</p>
        <button
          type="button"
          onClick={() => void loadState()}
          className="mt-3 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white"
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  const licenses = state?.licenses;

  return (
    <div className="space-y-4">
      {/* Summary / Licenses Banner */}
      {licenses && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#6A381F]/20 bg-[#FFFFB3]/40 p-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-[#6A381F]">
                Equipa & Licenças • Plano {licenses.planCode}
              </span>
              <span className="rounded-md border border-[#6A381F]/20 bg-white px-2 py-0.5 text-[11px] font-semibold text-[#6A381F]">
                {licenses.seatsInUse} / {licenses.totalLicensedSeats} licenças em uso
              </span>
              {!state?.emailProviderStatus.configured && (
                <span className="rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                  Link manual (email automático por configurar)
                </span>
              )}
            </div>
            <p className="text-xs text-[#6A381F]/80">
              {licenses.activeMembersCount} ativos • {licenses.pendingInvitesCount} convites
              pendentes • {licenses.includedSeats} incluídos no plano
              {licenses.purchasedAdditionalSeats > 0
                ? ` + ${licenses.purchasedAdditionalSeats} adicionais`
                : ''}
              . Disponíveis: <strong>{licenses.availableSeats}</strong>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadState()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#6A381F]/25 bg-white px-3 py-2 text-xs font-semibold text-[#6A381F] hover:bg-[#FFFFB3]/50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Atualizar
            </button>
            {canInvite && (
              <button
                type="button"
                onClick={() => setShowInviteModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#6A381F] px-4 py-2 text-xs font-bold text-[#FFFFB3] shadow-sm hover:opacity-90"
              >
                <UserPlus className="h-4 w-4" />
                + Convidar utilizador
              </button>
            )}
          </div>
        </div>
      )}

      {/* Migration warning if schema isn't applied yet */}
      {state && !state.schemaReady && state.warning && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <strong>Aviso de base de dados:</strong> {state.warning}
          </div>
        </div>
      )}

      {/* Feedback banner */}
      {feedback && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <AlertTriangle className="h-4 w-4" />
            )}
            {feedback.msg}
          </span>
          {feedback.copyUrl && (
            <button
              type="button"
              onClick={() => void copyFeedbackUrl()}
              className="inline-flex items-center gap-1 rounded-lg bg-[#6A381F] px-2.5 py-1 text-[11px] font-semibold text-[#FFFFB3]"
            >
              {copiedUrl ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {copiedUrl ? 'Copiado' : 'Copiar link'}
            </button>
          )}
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'users' as TeamSubTab, label: `Utilizadores (${state?.members.length || 0})`, icon: Users },
            { id: 'invites' as TeamSubTab, label: `Convites (${inviteCounts.all})`, icon: Mail },
            { id: 'roles' as TeamSubTab, label: `Funções e Modelos`, icon: Shield },
            ...(canViewAudit
              ? [{ id: 'audit' as TeamSubTab, label: `Auditoria`, icon: History }]
              : []),
          ].map((item) => {
            const Icon = item.icon;
            const active = subTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#6A381F] text-[#FFFFB3]'
                    : 'bg-white text-stone-700 hover:bg-[#FFFFB3]/50 border border-stone-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {subTab === 'roles' && canEditTeam && (
          <button
            type="button"
            onClick={() => {
              setEditingRole(null);
              setRoleModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#6A381F] bg-[#FFFFB3] px-3.5 py-2 text-xs font-bold text-[#6A381F] hover:bg-[#F4F49E]"
          >
            <Plus className="h-3.5 w-3.5" />
            + Adicionar função
          </button>
        )}
      </div>

      {/* USERS TAB */}
      {subTab === 'users' && state && (
        <div className="overflow-x-auto rounded-2xl border border-stone-200 bg-white">
          <table className="min-w-full divide-y divide-stone-200 text-xs">
            <thead className="bg-stone-50 text-left font-bold uppercase tracking-wide text-stone-500">
              <tr>
                <th className="px-4 py-3">Utilizador</th>
                <th className="px-4 py-3">Função</th>
                <th className="px-4 py-3">Unidade / Equipa</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {state.members.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-stone-500">
                    Nenhum utilizador encontrado nesta organização.
                  </td>
                </tr>
              ) : (
                state.members.map((m) => (
                  <tr key={m.userId} className="hover:bg-[#FFFFB3]/15">
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#6A381F]">{m.displayName}</div>
                      {m.email && <div className="text-[11px] text-stone-500">{m.email}</div>}
                      {m.hasCustomOverrides && (
                        <span className="mt-1 inline-block rounded bg-[#FFFFB3] px-1.5 py-0.5 text-[10px] font-semibold text-[#6A381F]">
                          Permissões personalizadas
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-stone-800">
                        {m.customRoleName || ROLE_LABELS[m.role]}
                      </div>
                      <div className="text-[11px] text-stone-500">
                        Âmbito: {m.dataScope === 'all' ? 'Organização' : m.dataScope === 'team' ? 'Equipa' : 'Próprio'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-stone-600">
                      <div>{m.branchId ? branchMap.get(m.branchId) || 'Filial' : '—'}</div>
                      <div className="text-[11px] text-stone-400">
                        {[
                          m.departmentId ? deptMap.get(m.departmentId) : null,
                          m.teamId ? teamMap.get(m.teamId) : null,
                        ]
                          .filter(Boolean)
                          .join(' • ') || ''}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          m.status === 'active'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : m.status === 'suspended'
                              ? 'border-amber-200 bg-amber-50 text-amber-800'
                              : 'border-stone-200 bg-stone-100 text-stone-600'
                        }`}
                      >
                        {MEMBER_STATUS_LABELS[m.status] || m.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1">
                        {canEditTeam && m.role !== 'owner' && (
                          <>
                            <button
                              type="button"
                              onClick={() => setEditingMemberUnit(m)}
                              title="Editar função / transferir filial"
                              className="rounded-lg border border-stone-200 p-1.5 text-stone-600 hover:bg-stone-100"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMemberPerms(m)}
                              title="Gerir permissões granulares"
                              className="inline-flex items-center gap-1 rounded-lg border border-[#6A381F]/25 bg-[#FFFFB3]/50 px-2 py-1.5 text-[11px] font-semibold text-[#6A381F] hover:bg-[#F4F49E]"
                            >
                              <Shield className="h-3.5 w-3.5" />
                              Permissões
                            </button>
                            {m.status === 'active' ? (
                              <button
                                type="button"
                                onClick={() => setConfirmAction({ type: 'suspend_member', member: m })}
                                title="Suspender utilizador"
                                className="rounded-lg border border-amber-200 p-1.5 text-amber-700 hover:bg-amber-50"
                              >
                                <PauseCircle className="h-3.5 w-3.5" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmAction({ type: 'reactivate_member', member: m })}
                                title="Reativar utilizador"
                                className="rounded-lg border border-emerald-200 p-1.5 text-emerald-700 hover:bg-emerald-50"
                              >
                                <PlayCircle className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </>
                        )}
                        {canDeleteTeam && m.role !== 'owner' && (
                          <button
                            type="button"
                            onClick={() => setConfirmAction({ type: 'remove_member', member: m })}
                            title="Remover da organização"
                            className="rounded-lg border border-red-200 p-1.5 text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* INVITES TAB */}
      {subTab === 'invites' && state && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'all' as InviteFilter, label: `Todos (${inviteCounts.all})` },
              { id: 'pending' as InviteFilter, label: `Pendentes (${inviteCounts.pending})` },
              { id: 'accepted' as InviteFilter, label: `Aceites (${inviteCounts.accepted})` },
              { id: 'expired' as InviteFilter, label: `Expirados (${inviteCounts.expired})` },
              { id: 'cancelled' as InviteFilter, label: `Cancelados (${inviteCounts.cancelled})` },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setInviteFilter(f.id)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  inviteFilter === f.id
                    ? 'border-[#6A381F] bg-[#6A381F] text-[#FFFFB3]'
                    : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-stone-200 bg-white">
            <table className="min-w-full divide-y divide-stone-200 text-xs">
              <thead className="bg-stone-50 text-left font-bold uppercase tracking-wide text-stone-500">
                <tr>
                  <th className="px-4 py-3">Convidado</th>
                  <th className="px-4 py-3">Função</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3">Datas & Envios</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filteredInvitations.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-stone-500">
                      Nenhum convite neste filtro.
                    </td>
                  </tr>
                ) : (
                  filteredInvitations.map((inv) => (
                    <tr key={inv.id} className="hover:bg-[#FFFFB3]/15">
                      <td className="px-4 py-3">
                        <div className="font-bold text-[#6A381F]">{inv.fullName}</div>
                        <div className="text-[11px] text-stone-500">{inv.email}</div>
                        <div className="text-[10px] text-stone-400">
                          Por: {inv.invitedByName}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-semibold text-stone-800">
                          {inv.customRoleName || ROLE_LABELS[inv.role]}
                        </span>
                        {inv.branchId && (
                          <div className="text-[11px] text-stone-500">
                            {branchMap.get(inv.branchId) || 'Filial'}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${INVITE_STATUS_STYLES[inv.status]}`}
                        >
                          {INVITE_STATUS_LABELS[inv.status]}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[11px] text-stone-600">
                        <div>Enviado: {new Date(inv.lastSentAt).toLocaleDateString('pt-PT')}</div>
                        <div>Expira: {new Date(inv.expiresAt).toLocaleDateString('pt-PT')}</div>
                        {inv.acceptedAt && (
                          <div className="text-emerald-700 font-medium">
                            Aceite: {new Date(inv.acceptedAt).toLocaleDateString('pt-PT')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {canInvite &&
                            (inv.status === 'pending' || inv.status === 'expired') && (
                              <button
                                type="button"
                                disabled={busyId === inv.id}
                                onClick={() => void handleResend(inv)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#6A381F]/25 bg-[#FFFFB3]/50 px-2.5 py-1 text-[11px] font-semibold text-[#6A381F] hover:bg-[#F4F49E] disabled:opacity-50"
                              >
                                <Send className="h-3 w-3" />
                                Reenviar
                              </button>
                            )}
                          {canEditTeam && inv.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => setConfirmAction({ type: 'cancel_invite', invite: inv })}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                            >
                              <Ban className="h-3 w-3" />
                              Cancelar
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ROLES & TEMPLATES TAB */}
      {subTab === 'roles' && state && (
        <div className="space-y-5">
          {/* Standard Roles Matrix */}
          <div className="rounded-2xl border border-stone-200 bg-white p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-[#6A381F]">Funções padrão do ABIZMAR</h4>
                <p className="text-xs text-stone-500">
                  Super Admin é um nível global separado e nunca é atribuído por convites de
                  organização.
                </p>
              </div>
              {canEditTeam && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingRole(null);
                    setRoleModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#6A381F] px-3.5 py-2 text-xs font-bold text-[#FFFFB3] hover:opacity-90"
                >
                  <ShieldPlus className="h-3.5 w-3.5" />
                  + Adicionar função
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-stone-200 text-xs">
                <thead className="bg-stone-50 text-left font-bold text-stone-600">
                  <tr>
                    <th className="px-3 py-2">Módulo</th>
                    {INVITABLE_ROLES.map((r) => (
                      <th key={r} className="px-3 py-2 text-center">
                        <div>{ROLE_LABELS[r]}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {RBAC_MODULES.map((mod) => (
                    <tr key={mod.id}>
                      <td className="px-3 py-2 font-semibold text-[#6A381F]">{mod.label}</td>
                      {INVITABLE_ROLES.map((r) => {
                        const modPerms = DEFAULT_ROLE_MATRIX[r][mod.id] || {};
                        const granted = Object.values(modPerms).filter(Boolean).length;
                        return (
                          <td key={r} className="px-3 py-2 text-center">
                            {granted === 0 ? (
                              <span className="text-stone-300">—</span>
                            ) : (
                              <span className="inline-flex rounded bg-[#FFFFB3]/60 px-2 py-0.5 text-[10px] font-bold text-[#6A381F]">
                                {granted}/{mod.actions.length}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {INVITABLE_ROLES.map((r) => (
                <div key={r} className="rounded-xl border border-stone-200 bg-stone-50 p-2.5">
                  <div className="text-xs font-bold text-[#6A381F]">{ROLE_LABELS[r]}</div>
                  <div className="mt-0.5 text-[11px] text-stone-500">{ROLE_DESCRIPTIONS[r]}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Custom Roles */}
          <div className="rounded-2xl border border-stone-200 bg-white p-4">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="text-sm font-bold text-[#6A381F]">
                Funções personalizadas ({state.customRoles.length})
              </h4>
            </div>
            {state.customRoles.length === 0 ? (
              <p className="text-xs text-stone-500">
                Ainda não criou funções personalizadas. Use o botão{' '}
                <strong>+ Adicionar função</strong> para definir um perfil próprio.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {state.customRoles.map((cr) => (
                  <div
                    key={cr.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-stone-200 p-3"
                  >
                    <div>
                      <div className="font-bold text-[#6A381F]">{cr.name}</div>
                      <div className="text-[11px] text-stone-500">
                        Base: {ROLE_LABELS[cr.baseRole]} • Âmbito: {cr.dataScope}
                      </div>
                      {cr.description && (
                        <p className="mt-1 text-[11px] text-stone-600">{cr.description}</p>
                      )}
                    </div>
                    {canEditTeam && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingRole(cr);
                            setRoleModalOpen(true);
                          }}
                          className="rounded-lg border border-stone-200 p-1.5 text-stone-600 hover:bg-stone-100"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmAction({ type: 'delete_role', role: cr })}
                          className="rounded-lg border border-red-200 p-1.5 text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Reusable Templates */}
          <div className="rounded-2xl border border-stone-200 bg-white p-4">
            <h4 className="mb-2 text-sm font-bold text-[#6A381F]">
              Modelos de permissões reutilizáveis ({state.templates.length})
            </h4>
            {state.templates.length === 0 ? (
              <p className="text-xs text-stone-500">
                Abra as permissões de um utilizador e clique em <strong>Guardar como modelo</strong>{' '}
                para reutilizar configurações.
              </p>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {state.templates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 p-3"
                  >
                    <div>
                      <div className="text-xs font-bold text-[#6A381F]">{tpl.name}</div>
                      {tpl.description && (
                        <div className="mt-0.5 text-[11px] text-stone-500">{tpl.description}</div>
                      )}
                    </div>
                    {canDeleteTeam && (
                      <button
                        type="button"
                        onClick={async () => {
                          await deletePermissionTemplate(tpl.id, organizationId);
                          await loadState();
                        }}
                        className="rounded-lg p-1 text-red-500 hover:bg-red-50"
                        title="Remover modelo"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* AUDIT TAB */}
      {subTab === 'audit' && state && (
        <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden">
          <div className="divide-y divide-stone-100">
            {state.auditLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-stone-500">
                Sem registos de auditoria de equipa ainda.
              </div>
            ) : (
              state.auditLogs.map((log) => (
                <div key={log.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-xs">
                  <div>
                    <div className="font-semibold text-[#6A381F]">{log.summary}</div>
                    <div className="text-[11px] text-stone-500">
                      Ação: <code>{log.action}</code>
                      {log.targetEmail ? ` • ${log.targetEmail}` : ''}
                    </div>
                  </div>
                  <span className="text-[11px] text-stone-400">
                    {new Date(log.createdAt).toLocaleString('pt-PT')}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      {showInviteModal && state && effectivePerms && (
        <InviteUserModal
          organizationId={organizationId}
          actorPermissions={effectivePerms}
          licenses={state.licenses}
          branches={branches}
          departments={departments}
          teams={teams}
          customRoles={state.customRoles}
          onClose={() => setShowInviteModal(false)}
          onInvited={(r) => void handleInvited(r)}
        />
      )}

      {editingMemberPerms && state && effectivePerms && (
        <PermissionsEditorModal
          organizationId={organizationId}
          member={editingMemberPerms}
          actorPermissions={effectivePerms}
          templates={state.templates}
          onClose={() => setEditingMemberPerms(null)}
          onSaved={async (msg) => {
            setEditingMemberPerms(null);
            setFeedback({ type: 'ok', msg });
            await loadState();
            onTeamChanged?.();
          }}
        />
      )}

      {roleModalOpen && effectivePerms && (
        <CustomRoleModal
          organizationId={organizationId}
          actorPermissions={effectivePerms}
          editingRole={editingRole}
          onClose={() => {
            setRoleModalOpen(false);
            setEditingRole(null);
          }}
          onSaved={async (msg) => {
            setRoleModalOpen(false);
            setEditingRole(null);
            setFeedback({ type: 'ok', msg });
            await loadState();
          }}
        />
      )}

      {/* Edit role / transfer unit modal */}
      {editingMemberUnit && state && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={(e) => void handleSaveUnitTransfer(e)}
            className="w-full max-w-md space-y-4 rounded-2xl border border-[#6A381F]/20 bg-white p-5 shadow-2xl"
          >
            <div>
              <h3 className="text-base font-bold text-[#6A381F]">
                Editar função e unidade
              </h3>
              <p className="text-xs text-stone-500">{editingMemberUnit.displayName}</p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">Função</label>
              <select
                value={
                  editingMemberUnit.customRoleId
                    ? `custom:${editingMemberUnit.customRoleId}`
                    : editingMemberUnit.role
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val.startsWith('custom:')) {
                    const cr = state.customRoles.find((c) => c.id === val.slice(7));
                    if (cr) {
                      setEditingMemberUnit({
                        ...editingMemberUnit,
                        role: cr.baseRole,
                        customRoleId: cr.id,
                      });
                    }
                  } else {
                    setEditingMemberUnit({
                      ...editingMemberUnit,
                      role: val as TeamMemberRecord['role'],
                      customRoleId: null,
                    });
                  }
                }}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs"
              >
                {INVITABLE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
                {state.customRoles.map((cr) => (
                  <option key={cr.id} value={`custom:${cr.id}`}>
                    {cr.name} ({ROLE_LABELS[cr.baseRole]})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">Filial</label>
              <select
                value={editingMemberUnit.branchId || ''}
                onChange={(e) =>
                  setEditingMemberUnit({ ...editingMemberUnit, branchId: e.target.value || null })
                }
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs"
              >
                <option value="">Sem filial</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">
                Departamento
              </label>
              <select
                value={editingMemberUnit.departmentId || ''}
                onChange={(e) =>
                  setEditingMemberUnit({
                    ...editingMemberUnit,
                    departmentId: e.target.value || null,
                  })
                }
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs"
              >
                <option value="">Sem departamento</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">Equipa</label>
              <select
                value={editingMemberUnit.teamId || ''}
                onChange={(e) =>
                  setEditingMemberUnit({ ...editingMemberUnit, teamId: e.target.value || null })
                }
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs"
              >
                <option value="">Sem equipa</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingMemberUnit(null)}
                className="rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busyId === editingMemberUnit.userId}
                className="rounded-xl bg-[#6A381F] px-4 py-2 text-xs font-bold text-[#FFFFB3]"
              >
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmation dialog (never window.confirm) */}
      {confirmAction && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-[#6A381F]/20 bg-white p-5 shadow-2xl">
            <h3 className="text-base font-bold text-[#6A381F]">Confirmar ação</h3>
            <p className="text-xs text-stone-600">
              {confirmAction.type === 'cancel_invite' &&
                `Tem a certeza de que pretende cancelar o convite enviado para ${confirmAction.invite.email}? O link deixará de funcionar imediatamente.`}
              {confirmAction.type === 'suspend_member' &&
                `Suspender ${confirmAction.member.displayName} bloqueará o acesso à organização sem apagar o seu histórico.`}
              {confirmAction.type === 'reactivate_member' &&
                `Reativar o acesso de ${confirmAction.member.displayName} à organização?`}
              {confirmAction.type === 'remove_member' &&
                `Remover ${confirmAction.member.displayName} desta organização? A conta global e o histórico comercial serão preservados.`}
              {confirmAction.type === 'delete_role' &&
                `Remover a função personalizada "${confirmAction.role.name}"?`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700"
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={() => void executeConfirmedAction()}
                className="rounded-xl bg-[#6A381F] px-4 py-2 text-xs font-bold text-[#FFFFB3] hover:opacity-90"
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
