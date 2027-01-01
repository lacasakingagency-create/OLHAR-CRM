import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Mail,
  Shield,
  SlidersHorizontal,
  UserPlus,
  X,
} from 'lucide-react';
import {
  canAssignRole,
  clonePermissionMatrix,
  DEFAULT_ROLE_MATRIX,
  DEFAULT_ROLE_SCOPES,
  getModuleActionLabel,
  hasPermission,
  INVITABLE_ROLES,
  RBAC_MODULES,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
} from '../../rbac/rbacEngine';
import type { Branch, Department, SalesTeam } from '../../../types/enterprise';
import type {
  CustomRoleDefinition,
  DataScope,
  EffectivePermissions,
  InvitableRoleCode,
  PermissionMatrix,
  RbacAction,
  RbacModule,
  TeamLicenseSummary,
} from '../../../types/rbac';
import {
  createTeamInvitation,
  type InvitationMutationResult,
} from '../services/teamClient';

interface InviteUserModalProps {
  organizationId: string;
  actorPermissions: EffectivePermissions;
  licenses: TeamLicenseSummary;
  branches: Branch[];
  departments: Department[];
  teams: SalesTeam[];
  customRoles: CustomRoleDefinition[];
  onClose: () => void;
  onInvited: (result: InvitationMutationResult) => void;
}

export function InviteUserModal({
  organizationId,
  actorPermissions,
  licenses,
  branches,
  departments,
  teams,
  customRoles,
  onClose,
  onInvited,
}: InviteUserModalProps) {
  const allowedBaseRoles = useMemo(
    () => INVITABLE_ROLES.filter((r) => canAssignRole(actorPermissions, r).allowed),
    [actorPermissions],
  );

  const initialRole: InvitableRoleCode = allowedBaseRoles.includes('commercial')
    ? 'commercial'
    : allowedBaseRoles[0] || 'collaborator';

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<InvitableRoleCode>(initialRole);
  const [customRoleId, setCustomRoleId] = useState<string>('');
  const [branchId, setBranchId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [dataScope, setDataScope] = useState<DataScope>(DEFAULT_ROLE_SCOPES[initialRole]);
  const [message, setMessage] = useState('');
  const [customizePerms, setCustomizePerms] = useState(false);
  const [matrix, setMatrix] = useState<PermissionMatrix>(() =>
    clonePermissionMatrix(DEFAULT_ROLE_MATRIX[initialRole]),
  );
  const [confirmAdditionalSeat, setConfirmAdditionalSeat] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<InvitationMutationResult | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const filteredDepartments = useMemo(() => {
    if (!branchId) return departments;
    return departments.filter((d) => !d.branchId || d.branchId === branchId);
  }, [departments, branchId]);

  const filteredTeams = useMemo(() => {
    return teams.filter((t) => {
      if (branchId && t.branchId && t.branchId !== branchId) return false;
      if (departmentId && t.departmentId && t.departmentId !== departmentId) return false;
      return true;
    });
  }, [teams, branchId, departmentId]);

  const actorCanGrant = (mod: RbacModule, action: RbacAction) => {
    if (actorPermissions.isSuperAdmin || actorPermissions.role === 'owner') return true;
    return hasPermission(actorPermissions, mod, action);
  };

  const handleRoleChange = (nextValue: string) => {
    if (nextValue.startsWith('custom:')) {
      const id = nextValue.slice('custom:'.length);
      const found = customRoles.find((c) => c.id === id);
      if (found) {
        setCustomRoleId(found.id);
        setRole(found.baseRole);
        setDataScope(found.dataScope);
        setMatrix(clonePermissionMatrix(found.permissions));
      }
      return;
    }
    const r = nextValue as InvitableRoleCode;
    setCustomRoleId('');
    setRole(r);
    setDataScope(DEFAULT_ROLE_SCOPES[r]);
    setMatrix(clonePermissionMatrix(DEFAULT_ROLE_MATRIX[r]));
  };

  const togglePerm = (mod: RbacModule, action: RbacAction) => {
    if (!actorCanGrant(mod, action)) return;
    setMatrix((prev) => ({
      ...prev,
      [mod]: {
        ...(prev[mod] || {}),
        [action]: !prev[mod]?.[action],
      },
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!licenses.canAddMembers) {
      setError(
        licenses.blockReason ||
          'A subscrição da organização não permite adicionar novos utilizadores.',
      );
      return;
    }
    if (licenses.requiresAdditionalSeat && !confirmAdditionalSeat) {
      setError('Confirme a licença adicional antes de enviar o convite.');
      return;
    }

    setSubmitting(true);
    const res = await createTeamInvitation({
      organizationId,
      fullName: fullName.trim(),
      email: email.trim().toLowerCase(),
      role,
      customRoleId: customRoleId || null,
      branchId: branchId || null,
      departmentId: departmentId || null,
      teamId: teamId || null,
      dataScope,
      permissions: customizePerms ? matrix : undefined,
      message: message.trim() || undefined,
      expiresInDays: 7,
      confirmAdditionalSeat,
    });
    setSubmitting(false);

    if (!res.ok || !res.data) {
      setError(res.error || 'Não foi possível enviar o convite.');
      return;
    }

    setCreatedResult(res.data);
    onInvited(res.data);
  };

  const handleCopyUrl = async () => {
    if (!createdResult?.acceptUrl) return;
    try {
      await navigator.clipboard.writeText(createdResult.acceptUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  if (createdResult) {
    return (
      <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
        <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#6A381F]/20 bg-white shadow-2xl">
          <div className="bg-[#6A381F] px-5 py-4 text-[#FFFFB3]">
            <div className="flex items-center gap-2 text-sm font-bold">
              <CheckCircle2 className="h-5 w-5" />
              Convite registado com sucesso
            </div>
            <p className="mt-1 text-xs text-[#FFFFB3]/80">
              {createdResult.invitation.fullName} ({createdResult.invitation.email})
            </p>
          </div>
          <div className="space-y-4 p-5">
            {createdResult.emailSent ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800">
                <Mail className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <strong className="font-semibold">Email enviado automaticamente</strong> através
                  do fornecedor configurado ({createdResult.emailProvider}). O utilizador receberá o
                  botão <strong>Aceitar convite</strong> com validade de 7 dias.
                </div>
              </div>
            ) : (
              <div className="space-y-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div>
                    <strong className="font-semibold">
                      Convite criado, mas envio automático de email não está configurado.
                    </strong>
                    <p className="mt-0.5 text-amber-800/90">
                      Configure <code>RESEND_API_KEY</code> no servidor ou partilhe este link único
                      diretamente com o convidado (exibido apenas uma vez):
                    </p>
                  </div>
                </div>
                {createdResult.acceptUrl && (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={createdResult.acceptUrl}
                      className="flex-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-mono text-stone-700"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl()}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#6A381F] px-3 py-1.5 text-xs font-semibold text-[#FFFFB3] hover:opacity-90"
                    >
                      {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedLink ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs">
              <div>
                <span className="text-stone-500">Função</span>
                <p className="font-semibold text-[#6A381F]">
                  {createdResult.invitation.customRoleName ||
                    ROLE_LABELS[createdResult.invitation.role]}
                </p>
              </div>
              <div>
                <span className="text-stone-500">Validade</span>
                <p className="font-semibold text-stone-800">
                  {new Date(createdResult.invitation.expiresAt).toLocaleDateString('pt-PT')}
                </p>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-[#6A381F] px-5 py-2 text-xs font-bold text-[#FFFFB3] hover:opacity-90"
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const formattedExtraPrice =
    licenses.additionalSeatUnitPrice > 0
      ? new Intl.NumberFormat('pt-PT', {
          style: 'currency',
          currency: licenses.additionalSeatCurrency || 'USD',
        }).format(licenses.additionalSeatUnitPrice)
      : 'A definir pelo Super Admin';

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-[2px]">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#6A381F]/20 bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#6A381F]/15 bg-[#FFFFB3]/55 px-5 py-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#6A381F]/70">
              <UserPlus className="h-3.5 w-3.5" />
              NOVO MEMBRO DA ORGANIZAÇÃO
            </div>
            <h3 className="mt-1 text-lg font-bold text-[#6A381F]">Convidar utilizador</h3>
            <p className="text-xs text-[#6A381F]/75">
              O convidado recebe um link único e seguro válido por 7 dias.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#6A381F]/70 hover:bg-[#6A381F]/10"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* License status bar */}
          <div
            className={`rounded-xl border p-3.5 text-xs ${
              !licenses.canAddMembers
                ? 'border-red-300 bg-red-50 text-red-800'
                : licenses.requiresAdditionalSeat
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-[#6A381F]/20 bg-[#FFFFB3]/35 text-[#6A381F]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold">
                Plano {licenses.planCode} • {licenses.seatsInUse} de {licenses.totalLicensedSeats}{' '}
                utilizadores em uso
              </span>
              <span className="rounded-md bg-white/80 px-2 py-0.5 text-[11px] font-semibold">
                {licenses.includedSeats} incluídos
                {licenses.purchasedAdditionalSeats > 0
                  ? ` + ${licenses.purchasedAdditionalSeats} adicionais`
                  : ''}
              </span>
            </div>
            <p className="mt-1 text-[11px] opacity-90">
              Ativos: {licenses.activeMembersCount} • Convites pendentes válidos:{' '}
              {licenses.pendingInvitesCount} • Disponíveis: {licenses.availableSeats}
            </p>

            {!licenses.canAddMembers && (
              <p className="mt-2 flex items-center gap-1.5 font-semibold text-red-700">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {licenses.blockReason ||
                  'Subscrição sem autorização para adicionar novos utilizadores.'}
              </p>
            )}

            {licenses.canAddMembers && licenses.requiresAdditionalSeat && (
              <div className="mt-2.5 space-y-2 border-t border-amber-300/70 pt-2.5">
                <p className="font-semibold text-amber-900">
                  Este convite ultrapassa os utilizadores incluídos no plano {licenses.planCode}.
                  Será contabilizada 1 licença adicional ({formattedExtraPrice} /{' '}
                  {licenses.billingCycle === 'annual' ? 'ano' : 'mês'}).
                </p>
                <label className="flex cursor-pointer items-start gap-2 rounded-lg bg-white/80 p-2">
                  <input
                    type="checkbox"
                    checked={confirmAdditionalSeat}
                    onChange={(e) => setConfirmAdditionalSeat(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#6A381F]"
                  />
                  <span className="text-[11px] font-medium text-stone-800">
                    Confirmo que autorizo a cobrança da licença adicional ({formattedExtraPrice})
                    para este novo utilizador na subscrição da organização.
                  </span>
                </label>
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {/* Identity */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">
                Nome completo *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Ex: Maria Fernandes"
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#6A381F] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">Email *</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="maria@empresa.com"
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#6A381F] focus:outline-none"
              />
            </div>
          </div>

          {/* Role & scope */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">Função *</label>
              <select
                value={customRoleId ? `custom:${customRoleId}` : role}
                onChange={(e) => handleRoleChange(e.target.value)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-[#6A381F] focus:outline-none"
              >
                <optgroup label="Funções padrão">
                  {allowedBaseRoles.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </optgroup>
                {customRoles.length > 0 && (
                  <optgroup label="Funções personalizadas">
                    {customRoles
                      .filter((c) => canAssignRole(actorPermissions, c.baseRole).allowed)
                      .map((c) => (
                        <option key={c.id} value={`custom:${c.id}`}>
                          {c.name} ({ROLE_LABELS[c.baseRole]})
                        </option>
                      ))}
                  </optgroup>
                )}
              </select>
              <p className="mt-1 text-[11px] text-stone-500">
                {ROLE_DESCRIPTIONS[role]} (Super Admin nunca pode ser atribuído aqui)
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">
                Âmbito de visibilidade
              </label>
              <select
                value={dataScope}
                onChange={(e) => setDataScope(e.target.value as DataScope)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-[#6A381F] focus:outline-none"
              >
                <option value="all">Toda a organização</option>
                <option value="team">Equipa / filial</option>
                <option value="own">Apenas os seus próprios registos</option>
              </select>
            </div>
          </div>

          {/* Org structure */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">
                Filial / Unidade
              </label>
              <select
                value={branchId}
                onChange={(e) => {
                  setBranchId(e.target.value);
                  setDepartmentId('');
                  setTeamId('');
                }}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs focus:border-[#6A381F] focus:outline-none"
              >
                <option value="">Sem filial específica</option>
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
                value={departmentId}
                onChange={(e) => {
                  setDepartmentId(e.target.value);
                  setTeamId('');
                }}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs focus:border-[#6A381F] focus:outline-none"
              >
                <option value="">Sem departamento</option>
                {filteredDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">Equipa</label>
              <select
                value={teamId}
                onChange={(e) => setTeamId(e.target.value)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs focus:border-[#6A381F] focus:outline-none"
              >
                <option value="">Sem equipa</option>
                {filteredTeams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Optional message */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-stone-700">
              Mensagem opcional no convite
            </label>
            <textarea
              rows={2}
              maxLength={600}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Ex: Bem-vindo à equipa comercial ABIZMAR!"
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-xs focus:border-[#6A381F] focus:outline-none"
            />
          </div>

          {/* Custom permissions accordion */}
          <div className="rounded-xl border border-stone-200 bg-stone-50/70">
            <button
              type="button"
              onClick={() => setCustomizePerms((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-[#6A381F]"
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Personalizar permissões para este convite
              </span>
              <span className="text-[11px] font-medium text-stone-500">
                {customizePerms ? 'Ocultar' : 'Usar padrão da função'}
              </span>
            </button>
            {customizePerms && (
              <div className="space-y-2 border-t border-stone-200 p-3 max-h-64 overflow-y-auto bg-white rounded-b-xl">
                {RBAC_MODULES.map((mod) => (
                  <div key={mod.id} className="space-y-1">
                    <div className="text-[11px] font-bold text-[#6A381F]">{mod.label}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {mod.actions.map((action) => {
                        const checked = Boolean(matrix[mod.id]?.[action]);
                        const allowed = actorCanGrant(mod.id, action);
                        return (
                          <button
                            key={action}
                            type="button"
                            disabled={!allowed}
                            onClick={() => togglePerm(mod.id, action)}
                            className={`rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                              checked
                                ? 'border-[#6A381F] bg-[#6A381F] text-[#FFFFB3]'
                                : 'border-stone-200 bg-stone-50 text-stone-600'
                            } ${!allowed ? 'opacity-40 cursor-not-allowed' : ''}`}
                          >
                            {getModuleActionLabel(mod.id, action)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 bg-stone-50 px-5 py-3.5">
          <div className="inline-flex items-center gap-1.5 text-[11px] text-stone-500">
            <Shield className="h-3.5 w-3.5 text-[#6A381F]" />
            Validação de licenças e privilégios feita no servidor.
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-stone-300 bg-white px-4 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-100"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting || !licenses.canAddMembers}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#6A381F] px-5 py-2 text-xs font-bold text-[#FFFFB3] shadow-sm hover:opacity-90 disabled:opacity-50"
            >
              <Mail className="h-3.5 w-3.5" />
              {submitting ? 'A enviar convite…' : 'Enviar convite'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
