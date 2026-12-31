import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  GitBranch,
  History,
  Layers,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AuthUser, CrmSettings, Lead, OrganizationMemberRecord } from '../../../types/crm';
import type { EffectivePermissions } from '../../../types/rbac';
import { hasPermission } from '../../rbac/rbacEngine';
import { TeamManagementPanel } from '../../team/components/TeamManagementPanel';
import type {
  Branch,
  Company,
  Department,
  EnterpriseStructureSnapshot,
  SalesTeam,
  UnitRole,
} from '../../../types/enterprise';
import { formatCurrency } from '../../../utils/crmHelpers';
import {
  deleteUnitMemberAssignment,
  fetchEnterpriseStructure,
  fetchOrganizationMembersForEnterprise,
  toggleBranchStatus,
  upsertBranch,
  upsertCompany,
  upsertDepartment,
  upsertSalesTeam,
  upsertUnitMemberAssignment,
} from '../services/enterpriseClient';

type EnterpriseTab =
  | 'companies'
  | 'branches'
  | 'departments'
  | 'teams'
  | 'team_users'
  | 'assignments'
  | 'performance'
  | 'audit';

interface EnterpriseCenterProps {
  authUser: AuthUser;
  organizationId?: string;
  leads: Lead[];
  settings: CrmSettings;
  effectivePermissions?: EffectivePermissions | null;
  onStructureChanged?: (snapshot: EnterpriseStructureSnapshot) => void;
}

const UNIT_ROLE_LABELS: Record<UnitRole, string> = {
  org_admin: 'Admin Organização',
  company_manager: 'Gestor Empresa',
  branch_manager: 'Gestor Filial',
  collaborator: 'Colaborador',
};

export function EnterpriseCenter({
  authUser,
  organizationId,
  leads,
  settings,
  effectivePermissions,
  onStructureChanged,
}: EnterpriseCenterProps) {
  const [tab, setTab] = useState<EnterpriseTab>('companies');
  const [openInviteSignal, setOpenInviteSignal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [members, setMembers] = useState<OrganizationMemberRecord[]>([]);
  const [structure, setStructure] = useState<EnterpriseStructureSnapshot>({
    companies: [],
    branches: [],
    departments: [],
    teams: [],
    assignments: [],
    auditLogs: [],
    schemaReady: true,
    error: null,
  });

  // Modal states
  const [companyModal, setCompanyModal] = useState<Partial<Company> | null>(null);
  const [branchModal, setBranchModal] = useState<Partial<Branch> | null>(null);
  const [deptModal, setDeptModal] = useState<Partial<Department> | null>(null);
  const [teamModal, setTeamModal] = useState<Partial<SalesTeam> | null>(null);
  const [assignForm, setAssignForm] = useState<{
    userId: string;
    companyId: string;
    branchId: string;
    departmentId: string;
    teamId: string;
    unitRole: UnitRole;
  }>({
    userId: '',
    companyId: '',
    branchId: '',
    departmentId: '',
    teamId: '',
    unitRole: 'collaborator',
  });
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    if (!organizationId) return;
    setLoading(true);
    try {
      const [snap, mems] = await Promise.all([
        fetchEnterpriseStructure(organizationId),
        fetchOrganizationMembersForEnterprise(organizationId),
      ]);
      setStructure(snap);
      setMembers(mems);
      onStructureChanged?.(snap);
    } finally {
      setLoading(false);
    }
  }, [organizationId, onStructureChanged]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const companyMap = useMemo(
    () => new Map(structure.companies.map((c) => [c.id, c])),
    [structure.companies],
  );
  const branchMap = useMemo(
    () => new Map(structure.branches.map((b) => [b.id, b])),
    [structure.branches],
  );
  const deptMap = useMemo(
    () => new Map(structure.departments.map((d) => [d.id, d])),
    [structure.departments],
  );
  const teamMap = useMemo(
    () => new Map(structure.teams.map((t) => [t.id, t])),
    [structure.teams],
  );
  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.userId, m])),
    [members],
  );

  // Unit commercial performance from real leads
  const branchPerf = useMemo(() => {
    return structure.branches.map((br) => {
      const unitLeads = leads.filter((l) => l.branchId === br.id);
      const wonLeads = unitLeads.filter((l) => l.stage === 'Ganho');
      const pipelineValue = unitLeads
        .filter((l) => l.stage !== 'Perdido')
        .reduce((acc, l) => acc + (l.estimatedValue || 0), 0);
      const wonValue = wonLeads.reduce((acc, l) => acc + (l.estimatedValue || 0), 0);
      const conv = unitLeads.length > 0 ? (wonLeads.length / unitLeads.length) * 100 : 0;
      return {
        branch: br,
        companyName: companyMap.get(br.companyId)?.name || '—',
        leadsCount: unitLeads.length,
        wonCount: wonLeads.length,
        pipelineValue,
        wonValue,
        conversionRate: conv,
      };
    });
  }, [structure.branches, leads, companyMap]);

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organizationId || !companyModal?.name?.trim()) return;
    setSaving(true);
    setFeedback(null);
    const res = await upsertCompany({
      organizationId,
      actorUserId: authUser.id,
      company: {
        id: companyModal.id,
        name: companyModal.name,
        legalName: companyModal.legalName,
        taxId: companyModal.taxId,
        industry: companyModal.industry,
        email: companyModal.email,
        phone: companyModal.phone,
        address: companyModal.address,
        city: companyModal.city,
        country: companyModal.country || 'Angola',
        isPrimary: Boolean(companyModal.isPrimary),
        status: companyModal.status || 'active',
      },
    });
    setSaving(false);
    if (res.ok) {
      setCompanyModal(null);
      setFeedback({ type: 'ok', msg: 'Empresa guardada no Supabase.' });
      await loadData();
    } else {
      setFeedback({ type: 'err', msg: res.error || 'Erro ao guardar empresa.' });
    }
  };

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organizationId || !branchModal?.name?.trim() || !branchModal?.companyId) {
      setFeedback({ type: 'err', msg: 'Selecione a empresa e informe o nome da filial.' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    const res = await upsertBranch({
      organizationId,
      actorUserId: authUser.id,
      branch: {
        id: branchModal.id,
        companyId: branchModal.companyId,
        code: branchModal.code,
        name: branchModal.name,
        isHeadquarters: Boolean(branchModal.isHeadquarters),
        address: branchModal.address,
        city: branchModal.city,
        region: branchModal.region,
        country: branchModal.country || 'Angola',
        phone: branchModal.phone,
        email: branchModal.email,
        managerUserId: branchModal.managerUserId || null,
        status: branchModal.status || 'active',
      },
    });
    setSaving(false);
    if (res.ok) {
      setBranchModal(null);
      setFeedback({ type: 'ok', msg: 'Filial guardada no Supabase.' });
      await loadData();
    } else {
      setFeedback({ type: 'err', msg: res.error || 'Erro ao guardar filial.' });
    }
  };

  const handleSaveDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organizationId || !deptModal?.name?.trim()) return;
    setSaving(true);
    setFeedback(null);
    const res = await upsertDepartment({
      organizationId,
      actorUserId: authUser.id,
      department: {
        id: deptModal.id,
        companyId: deptModal.companyId || null,
        branchId: deptModal.branchId || null,
        name: deptModal.name,
        description: deptModal.description || '',
        managerUserId: deptModal.managerUserId || null,
        status: deptModal.status || 'active',
      },
    });
    setSaving(false);
    if (res.ok) {
      setDeptModal(null);
      setFeedback({ type: 'ok', msg: 'Departamento guardado.' });
      await loadData();
    } else {
      setFeedback({ type: 'err', msg: res.error || 'Erro ao guardar departamento.' });
    }
  };

  const handleSaveTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organizationId || !teamModal?.name?.trim()) return;
    setSaving(true);
    setFeedback(null);
    const res = await upsertSalesTeam({
      organizationId,
      actorUserId: authUser.id,
      team: {
        id: teamModal.id,
        companyId: teamModal.companyId || null,
        branchId: teamModal.branchId || null,
        departmentId: teamModal.departmentId || null,
        name: teamModal.name,
        description: teamModal.description || '',
        leaderUserId: teamModal.leaderUserId || null,
        status: teamModal.status || 'active',
      },
    });
    setSaving(false);
    if (res.ok) {
      setTeamModal(null);
      setFeedback({ type: 'ok', msg: 'Equipa comercial guardada.' });
      await loadData();
    } else {
      setFeedback({ type: 'err', msg: res.error || 'Erro ao guardar equipa.' });
    }
  };

  const handleAddAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organizationId || !assignForm.userId) return;
    setSaving(true);
    setFeedback(null);
    const res = await upsertUnitMemberAssignment({
      organizationId,
      actorUserId: authUser.id,
      assignment: {
        userId: assignForm.userId,
        companyId: assignForm.companyId || null,
        branchId: assignForm.branchId || null,
        departmentId: assignForm.departmentId || null,
        teamId: assignForm.teamId || null,
        unitRole: assignForm.unitRole,
      },
    });
    setSaving(false);
    if (res.ok) {
      setFeedback({ type: 'ok', msg: 'Atribuição e permissão de unidade guardadas.' });
      setAssignForm((prev) => ({ ...prev, userId: '' }));
      await loadData();
    } else {
      setFeedback({ type: 'err', msg: res.error || 'Erro ao atribuir membro.' });
    }
  };

  const canInviteUsers = effectivePermissions
    ? hasPermission(effectivePermissions, 'team', 'create') ||
      hasPermission(effectivePermissions, 'team', 'manage')
    : true;

  const canViewTeamTab = effectivePermissions
    ? hasPermission(effectivePermissions, 'team', 'view') || canInviteUsers
    : true;

  const tabs: { id: EnterpriseTab; label: string; icon: typeof Building2; count?: number }[] = [
    { id: 'companies', label: 'Empresas', icon: Building2, count: structure.companies.length },
    { id: 'branches', label: 'Filiais', icon: GitBranch, count: structure.branches.length },
    { id: 'departments', label: 'Departamentos', icon: Layers, count: structure.departments.length },
    { id: 'teams', label: 'Equipas', icon: Users, count: structure.teams.length },
    ...(canViewTeamTab
      ? [{ id: 'team_users' as EnterpriseTab, label: 'Equipa e Utilizadores', icon: UserPlus, count: members.length }]
      : []),
    { id: 'assignments', label: 'Atribuições', icon: ShieldCheck, count: structure.assignments.length },
    { id: 'performance', label: 'Desempenho', icon: Activity },
    { id: 'audit', label: 'Auditoria', icon: History, count: structure.auditLogs.length },
  ];

  return (
    <main className="mx-auto max-w-[1440px] space-y-5 px-4 py-6 pb-24 sm:px-6 md:pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display flex items-center gap-2 text-2xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
            <Building2 className="h-6 w-6" aria-hidden="true" />
            <span>Empresas / Filiais</span>
          </h1>
          <p className="mt-0.5 text-sm text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Estrutura multiempresa, unidades comerciais, departamentos, equipas, permissões e auditoria.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canInviteUsers && organizationId && (
            <button
              type="button"
              onClick={() => {
                setTab('team_users');
                setOpenInviteSignal((n) => n + 1);
              }}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-bold text-[#ffffb3] shadow-sm hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <span>+ Convidar utilizador</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3.5 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] disabled:opacity-60 dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {/* Schema warning */}
      {!structure.schemaReady && (
        <div
          role="alert"
          className="rounded-xl border border-[#C2410C]/40 bg-[#FDEADF] px-4 py-3 text-xs font-semibold text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]"
        >
          {structure.error ||
            'Execute a migration supabase/migrations/0011_enterprise_structure_goals_billing.sql no Supabase remoto para ativar Empresas / Filiais.'}
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs font-semibold ${
            feedback.type === 'ok'
              ? 'border-[#15803D]/35 bg-[#E2F4EC] text-[#15803D] dark:border-[#4CC38A]/35 dark:bg-[#132C21] dark:text-[#4CC38A]'
              : 'border-[#C2410C]/35 bg-[#FDEADF] text-[#9A3412] dark:border-[#F08A55]/35 dark:bg-[#3A2316] dark:text-[#FED7AA]'
          }`}
        >
          <span>{feedback.msg}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="cursor-pointer opacity-70 hover:opacity-100"
            aria-label="Fechar aviso"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#6a381f]/20 pb-2 dark:border-[#ffffb3]/20">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                  : 'border border-[#6a381f]/20 bg-[#ffffb3] text-[#6a381f]/80 hover:text-[#6a381f] dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:text-[#ffffb3]/80'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.label}</span>
              {typeof t.count === 'number' && (
                <span className="tabular-nums opacity-75">({t.count})</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab: Team & Users (Invites + RBAC) */}
      {tab === 'team_users' && organizationId && (
        <section>
          <TeamManagementPanel
            organizationId={organizationId}
            actorPermissions={effectivePermissions}
            branches={structure.branches}
            departments={structure.departments}
            teams={structure.teams}
            openInviteSignal={openInviteSignal}
            onTeamChanged={() => void loadData()}
          />
        </section>
      )}

      {/* Tab: Companies */}
      {tab === 'companies' && (
        <section className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() =>
                setCompanyModal({ name: '', country: 'Angola', status: 'active', isPrimary: false })
              }
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Nova Empresa</span>
            </button>
          </div>
          {structure.companies.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#6a381f]/30 bg-[#ffffb3]/70 p-8 text-center text-sm text-[#6a381f]/75 dark:border-[#ffffb3]/25 dark:bg-[#24140b]/60 dark:text-[#ffffb3]/75">
              Nenhuma empresa registada nesta organização.
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {structure.companies.map((c) => (
                <div
                  key={c.id}
                  className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 shadow-sm dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-display text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
                        {c.name}
                      </h3>
                      <p className="text-xs text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                        {c.industry || c.legalName || c.country}
                      </p>
                    </div>
                    <span className="rounded border border-[#6a381f]/20 bg-[#f4f49e] px-2 py-0.5 text-[10px] font-bold uppercase dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                      {c.isPrimary ? 'Principal' : c.status}
                    </span>
                  </div>
                  <div className="mt-3 space-y-1 text-xs text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                    {c.taxId && <p>NIF: <span className="font-mono-num">{c.taxId}</span></p>}
                    {c.city && <p>Cidade: {c.city} · {c.country}</p>}
                    {c.phone && <p>Telefone: <span className="font-mono-num">{c.phone}</span></p>}
                    {c.email && <p>Email: {c.email}</p>}
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-[#6a381f]/15 pt-2.5 dark:border-[#ffffb3]/15">
                    <span className="text-[11px] text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                      {structure.branches.filter((b) => b.companyId === c.id).length} filial(is)
                    </span>
                    <button
                      type="button"
                      onClick={() => setCompanyModal(c)}
                      className="cursor-pointer text-xs font-semibold text-[#6a381f] underline hover:opacity-80 dark:text-[#ffffb3]"
                    >
                      Editar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab: Branches */}
      {tab === 'branches' && (
        <section className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              disabled={structure.companies.length === 0}
              onClick={() =>
                setBranchModal({
                  companyId: structure.companies[0]?.id || '',
                  name: '',
                  country: 'Angola',
                  status: 'active',
                  isHeadquarters: false,
                })
              }
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Nova Filial</span>
            </button>
          </div>
          {structure.branches.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#6a381f]/30 bg-[#ffffb3]/70 p-8 text-center text-sm text-[#6a381f]/75 dark:border-[#ffffb3]/25 dark:bg-[#24140b]/60 dark:text-[#ffffb3]/75">
              {structure.companies.length === 0
                ? 'Crie primeiro uma empresa para adicionar filiais.'
                : 'Nenhuma filial registada.'}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#6a381f]/20 bg-[#f4f49e]/70 text-[11px] uppercase tracking-wide dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                  <tr>
                    <th className="px-4 py-3">Filial</th>
                    <th className="px-4 py-3">Empresa</th>
                    <th className="px-4 py-3">Localização</th>
                    <th className="px-4 py-3">Contacto</th>
                    <th className="px-4 py-3">Estado</th>
                    <th className="px-4 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
                  {structure.branches.map((br) => (
                    <tr key={br.id}>
                      <td className="px-4 py-3 font-semibold">
                        {br.name}
                        {br.isHeadquarters && (
                          <span className="ml-2 rounded bg-[#6a381f] px-1.5 py-0.5 text-[10px] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">
                            Matriz
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">{companyMap.get(br.companyId)?.name || '—'}</td>
                      <td className="px-4 py-3">{[br.city, br.region, br.country].filter(Boolean).join(', ')}</td>
                      <td className="px-4 py-3 font-mono-num">{br.phone || br.email || '—'}</td>
                      <td className="px-4 py-3 uppercase">{br.status}</td>
                      <td className="px-4 py-3 text-right space-x-3">
                        <button
                          type="button"
                          onClick={() => setBranchModal(br)}
                          className="cursor-pointer font-semibold underline"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!organizationId) return;
                            const next = br.status === 'active' ? 'inactive' : 'active';
                            const res = await toggleBranchStatus({
                              organizationId,
                              actorUserId: authUser.id,
                              branchId: br.id,
                              branchName: br.name,
                              nextStatus: next,
                            });
                            if (res.ok) {
                              await loadData();
                            } else {
                              setFeedback({ type: 'err', msg: res.error || 'Erro ao alterar estado.' });
                            }
                          }}
                          className="cursor-pointer font-semibold text-[#9A3412] underline dark:text-[#FB923C]"
                        >
                          {br.status === 'active' ? 'Desativar' : 'Ativar'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab: Departments */}
      {tab === 'departments' && (
        <section className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setDeptModal({ name: '', description: '', status: 'active' })}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Novo Departamento</span>
            </button>
          </div>
          {structure.departments.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#6a381f]/30 bg-[#ffffb3]/70 p-8 text-center text-sm text-[#6a381f]/75 dark:border-[#ffffb3]/25 dark:bg-[#24140b]/60 dark:text-[#ffffb3]/75">
              Nenhum departamento registado.
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {structure.departments.map((d) => (
                <div
                  key={d.id}
                  className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                >
                  <div className="flex items-start justify-between">
                    <h3 className="font-display text-sm font-bold">{d.name}</h3>
                    <button
                      type="button"
                      onClick={() => setDeptModal(d)}
                      className="cursor-pointer text-xs font-semibold underline"
                    >
                      Editar
                    </button>
                  </div>
                  <p className="mt-1 text-xs opacity-75">{d.description || 'Sem descrição'}</p>
                  <p className="mt-2 text-[11px] opacity-70">
                    Empresa: {d.companyId ? companyMap.get(d.companyId)?.name || '—' : 'Global'} · Filial:{' '}
                    {d.branchId ? branchMap.get(d.branchId)?.name || '—' : 'Todas'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab: Teams */}
      {tab === 'teams' && (
        <section className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setTeamModal({ name: '', description: '', status: 'active' })}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Nova Equipa</span>
            </button>
          </div>
          {structure.teams.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#6a381f]/30 bg-[#ffffb3]/70 p-8 text-center text-sm text-[#6a381f]/75 dark:border-[#ffffb3]/25 dark:bg-[#24140b]/60 dark:text-[#ffffb3]/75">
              Nenhuma equipa comercial registada.
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {structure.teams.map((t) => (
                <div
                  key={t.id}
                  className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                >
                  <div className="flex items-start justify-between">
                    <h3 className="font-display text-sm font-bold">{t.name}</h3>
                    <button
                      type="button"
                      onClick={() => setTeamModal(t)}
                      className="cursor-pointer text-xs font-semibold underline"
                    >
                      Editar
                    </button>
                  </div>
                  <p className="mt-1 text-xs opacity-75">{t.description || 'Sem descrição'}</p>
                  <p className="mt-2 text-[11px] opacity-70">
                    Depto: {t.departmentId ? deptMap.get(t.departmentId)?.name || '—' : 'Geral'} · Filial:{' '}
                    {t.branchId ? branchMap.get(t.branchId)?.name || '—' : 'Todas'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab: Assignments */}
      {tab === 'assignments' && (
        <section className="space-y-4">
          <form
            onSubmit={handleAddAssignment}
            className="grid gap-3 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 sm:grid-cols-2 lg:grid-cols-6 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
          >
            <select
              required
              value={assignForm.userId}
              onChange={(e) => setAssignForm((p) => ({ ...p, userId: e.target.value }))}
              className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-2.5 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
            >
              <option value="">Selecionar membro...</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.displayName} ({m.role})
                </option>
              ))}
            </select>
            <select
              value={assignForm.companyId}
              onChange={(e) => setAssignForm((p) => ({ ...p, companyId: e.target.value }))}
              className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-2.5 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
            >
              <option value="">Todas empresas</option>
              {structure.companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <select
              value={assignForm.branchId}
              onChange={(e) => setAssignForm((p) => ({ ...p, branchId: e.target.value }))}
              className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-2.5 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
            >
              <option value="">Todas filiais</option>
              {structure.branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <select
              value={assignForm.teamId}
              onChange={(e) => setAssignForm((p) => ({ ...p, teamId: e.target.value }))}
              className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-2.5 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
            >
              <option value="">Sem equipa</option>
              {structure.teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
            <select
              value={assignForm.unitRole}
              onChange={(e) => setAssignForm((p) => ({ ...p, unitRole: e.target.value as UnitRole }))}
              className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-2.5 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
            >
              {Object.entries(UNIT_ROLE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[38px] cursor-pointer rounded-lg bg-[#6a381f] px-3 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-60 dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              Atribuir
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#6a381f]/20 bg-[#f4f49e]/70 text-[11px] uppercase dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                <tr>
                  <th className="px-4 py-3">Utilizador</th>
                  <th className="px-4 py-3">Permissão Unidade</th>
                  <th className="px-4 py-3">Empresa</th>
                  <th className="px-4 py-3">Filial</th>
                  <th className="px-4 py-3">Equipa</th>
                  <th className="px-4 py-3 text-right">Remover</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
                {structure.assignments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center opacity-70">
                      Nenhuma atribuição configurada.
                    </td>
                  </tr>
                ) : (
                  structure.assignments.map((a) => (
                    <tr key={a.id}>
                      <td className="px-4 py-3 font-semibold">
                        {memberMap.get(a.userId)?.displayName || a.userId.slice(0, 8)}
                      </td>
                      <td className="px-4 py-3">{UNIT_ROLE_LABELS[a.unitRole]}</td>
                      <td className="px-4 py-3">{a.companyId ? companyMap.get(a.companyId)?.name || '—' : 'Todas'}</td>
                      <td className="px-4 py-3">{a.branchId ? branchMap.get(a.branchId)?.name || '—' : 'Todas'}</td>
                      <td className="px-4 py-3">{a.teamId ? teamMap.get(a.teamId)?.name || '—' : '—'}</td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            if (!organizationId) return;
                            const res = await deleteUnitMemberAssignment({
                              organizationId,
                              actorUserId: authUser.id,
                              assignmentId: a.id,
                            });
                            if (res.ok) await loadData();
                          }}
                          className="cursor-pointer text-[#C2410C] hover:opacity-80 dark:text-[#FB923C]"
                          aria-label="Remover atribuição"
                        >
                          <Trash2 className="inline h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Tab: Performance */}
      {tab === 'performance' && (
        <section className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#6a381f]/20 bg-[#f4f49e]/70 text-[11px] uppercase dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
              <tr>
                <th className="px-4 py-3">Filial</th>
                <th className="px-4 py-3">Empresa</th>
                <th className="px-4 py-3 text-right">Leads</th>
                <th className="px-4 py-3 text-right">Ganhos</th>
                <th className="px-4 py-3 text-right">Pipeline</th>
                <th className="px-4 py-3 text-right">Valor Ganho</th>
                <th className="px-4 py-3 text-right">Conversão</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
              {branchPerf.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center opacity-70">
                    Crie filiais e associe leads para visualizar o desempenho comercial por unidade.
                  </td>
                </tr>
              ) : (
                branchPerf.map((row) => (
                  <tr key={row.branch.id}>
                    <td className="px-4 py-3 font-semibold">{row.branch.name}</td>
                    <td className="px-4 py-3">{row.companyName}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{row.leadsCount}</td>
                    <td className="px-4 py-3 text-right font-mono-num">{row.wonCount}</td>
                    <td className="px-4 py-3 text-right font-mono-num">
                      {formatCurrency(row.pipelineValue, settings.currencySymbol)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold">
                      {formatCurrency(row.wonValue, settings.currencySymbol)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num">
                      {row.conversionRate.toFixed(1)}%
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* Tab: Audit */}
      {tab === 'audit' && (
        <section className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#6a381f]/20 bg-[#f4f49e]/70 text-[11px] uppercase dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
              <tr>
                <th className="px-4 py-3">Data</th>
                <th className="px-4 py-3">Entidade</th>
                <th className="px-4 py-3">Ação</th>
                <th className="px-4 py-3">Resumo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
              {structure.auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center opacity-70">
                    Sem registos de auditoria estrutural ainda.
                  </td>
                </tr>
              ) : (
                structure.auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-3 font-mono-num whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString('pt-PT')}
                    </td>
                    <td className="px-4 py-3 uppercase">{log.entityType}</td>
                    <td className="px-4 py-3 uppercase">{log.action}</td>
                    <td className="px-4 py-3">{log.summary}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* Modal: Company */}
      {companyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a0e08]/65 p-4">
          <form
            onSubmit={handleSaveCompany}
            className="w-full max-w-lg space-y-3 rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] p-5 shadow-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-extrabold">
                {companyModal.id ? 'Editar Empresa' : 'Nova Empresa'}
              </h2>
              <button type="button" onClick={() => setCompanyModal(null)} className="cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <input required placeholder="Nome da empresa *" value={companyModal.name || ''} onChange={(e) => setCompanyModal((p) => ({ ...p, name: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs sm:col-span-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input placeholder="NIF / Tax ID" value={companyModal.taxId || ''} onChange={(e) => setCompanyModal((p) => ({ ...p, taxId: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input placeholder="Setor / Indústria" value={companyModal.industry || ''} onChange={(e) => setCompanyModal((p) => ({ ...p, industry: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input placeholder="Email" value={companyModal.email || ''} onChange={(e) => setCompanyModal((p) => ({ ...p, email: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input placeholder="Telefone" value={companyModal.phone || ''} onChange={(e) => setCompanyModal((p) => ({ ...p, phone: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input placeholder="Cidade" value={companyModal.city || ''} onChange={(e) => setCompanyModal((p) => ({ ...p, city: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input placeholder="País" value={companyModal.country || 'Angola'} onChange={(e) => setCompanyModal((p) => ({ ...p, country: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <label className="flex items-center gap-2 text-xs sm:col-span-2">
                <input type="checkbox" checked={Boolean(companyModal.isPrimary)} onChange={(e) => setCompanyModal((p) => ({ ...p, isPrimary: e.target.checked }))} />
                <span>Definir como empresa principal</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCompanyModal(null)} className="min-h-[38px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-xs font-semibold">Cancelar</button>
              <button type="submit" disabled={saving} className="min-h-[38px] cursor-pointer rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">
                {saving ? 'A guardar...' : 'Guardar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Branch */}
      {branchModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a0e08]/65 p-4">
          <form
            onSubmit={handleSaveBranch}
            className="w-full max-w-lg space-y-3 rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] p-5 shadow-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-extrabold">
                {branchModal.id ? 'Editar Filial' : 'Nova Filial'}
              </h2>
              <button type="button" onClick={() => setBranchModal(null)} className="cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <select required value={branchModal.companyId || ''} onChange={(e) => setBranchModal((p) => ({ ...p, companyId: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs sm:col-span-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
                <option value="">Selecionar empresa *</option>
                {structure.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <input required placeholder="Nome da filial *" value={branchModal.name || ''} onChange={(e) => setBranchModal((p) => ({ ...p, name: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input placeholder="Código (ex: FIL-01)" value={branchModal.code || ''} onChange={(e) => setBranchModal((p) => ({ ...p, code: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input placeholder="Cidade" value={branchModal.city || ''} onChange={(e) => setBranchModal((p) => ({ ...p, city: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input placeholder="Região / Província" value={branchModal.region || ''} onChange={(e) => setBranchModal((p) => ({ ...p, region: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input placeholder="Telefone" value={branchModal.phone || ''} onChange={(e) => setBranchModal((p) => ({ ...p, phone: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input placeholder="Email" value={branchModal.email || ''} onChange={(e) => setBranchModal((p) => ({ ...p, email: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <input placeholder="Morada" value={branchModal.address || ''} onChange={(e) => setBranchModal((p) => ({ ...p, address: e.target.value }))} className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs sm:col-span-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
              <label className="flex items-center gap-2 text-xs sm:col-span-2">
                <input type="checkbox" checked={Boolean(branchModal.isHeadquarters)} onChange={(e) => setBranchModal((p) => ({ ...p, isHeadquarters: e.target.checked }))} />
                <span>Filial Matriz / Sede</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setBranchModal(null)} className="min-h-[38px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-xs font-semibold">Cancelar</button>
              <button type="submit" disabled={saving} className="min-h-[38px] cursor-pointer rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">
                {saving ? 'A guardar...' : 'Guardar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Department */}
      {deptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a0e08]/65 p-4">
          <form onSubmit={handleSaveDept} className="w-full max-w-md space-y-3 rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] p-5 shadow-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
            <h2 className="font-display text-lg font-extrabold">{deptModal.id ? 'Editar Departamento' : 'Novo Departamento'}</h2>
            <input required placeholder="Nome do departamento *" value={deptModal.name || ''} onChange={(e) => setDeptModal((p) => ({ ...p, name: e.target.value }))} className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
            <select value={deptModal.companyId || ''} onChange={(e) => setDeptModal((p) => ({ ...p, companyId: e.target.value }))} className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
              <option value="">Empresa: Todas</option>
              {structure.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select value={deptModal.branchId || ''} onChange={(e) => setDeptModal((p) => ({ ...p, branchId: e.target.value }))} className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
              <option value="">Filial: Todas</option>
              {structure.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <textarea rows={2} placeholder="Descrição" value={deptModal.description || ''} onChange={(e) => setDeptModal((p) => ({ ...p, description: e.target.value }))} className="w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 py-2 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeptModal(null)} className="min-h-[38px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-xs font-semibold">Cancelar</button>
              <button type="submit" disabled={saving} className="min-h-[38px] cursor-pointer rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">Guardar</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Team */}
      {teamModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a0e08]/65 p-4">
          <form onSubmit={handleSaveTeam} className="w-full max-w-md space-y-3 rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] p-5 shadow-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
            <h2 className="font-display text-lg font-extrabold">{teamModal.id ? 'Editar Equipa' : 'Nova Equipa Comercial'}</h2>
            <input required placeholder="Nome da equipa *" value={teamModal.name || ''} onChange={(e) => setTeamModal((p) => ({ ...p, name: e.target.value }))} className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
            <select value={teamModal.departmentId || ''} onChange={(e) => setTeamModal((p) => ({ ...p, departmentId: e.target.value }))} className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
              <option value="">Departamento: Nenhum</option>
              {structure.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select value={teamModal.branchId || ''} onChange={(e) => setTeamModal((p) => ({ ...p, branchId: e.target.value }))} className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]">
              <option value="">Filial: Todas</option>
              {structure.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <textarea rows={2} placeholder="Descrição" value={teamModal.description || ''} onChange={(e) => setTeamModal((p) => ({ ...p, description: e.target.value }))} className="w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 py-2 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setTeamModal(null)} className="min-h-[38px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-xs font-semibold">Cancelar</button>
              <button type="submit" disabled={saving} className="min-h-[38px] cursor-pointer rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">Guardar</button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
