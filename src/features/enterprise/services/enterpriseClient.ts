import {
  isRealOrganizationUuid,
  isSchemaMissingError,
  supabase,
} from '../../../lib/supabase';
import type { OrganizationMemberRecord } from '../../../types/crm';
import type {
  Branch,
  Company,
  Department,
  EnterpriseAuditLog,
  EnterpriseStatus,
  EnterpriseStructureSnapshot,
  SalesTeam,
  UnitMemberAssignment,
  UnitRole,
} from '../../../types/enterprise';

function toEpochMs(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim()) {
    const parsed = new Date(v).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

export async function logEnterpriseAudit(params: {
  organizationId: string;
  actorUserId?: string;
  entityType: EnterpriseAuditLog['entityType'];
  entityId: string;
  action: EnterpriseAuditLog['action'];
  summary: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  if (!supabase || !isRealOrganizationUuid(params.organizationId)) return;
  try {
    await supabase.from('enterprise_audit_logs').insert({
      organization_id: params.organizationId,
      actor_user_id: params.actorUserId || null,
      entity_type: params.entityType,
      entity_id: params.entityId,
      action: params.action,
      summary: params.summary,
      metadata: params.metadata || {},
    });
  } catch {
    // Auditoria não deve bloquear o fluxo se houver restrição transitória
  }
}

export async function fetchEnterpriseStructure(
  organizationId: string,
): Promise<EnterpriseStructureSnapshot> {
  if (!supabase || !isRealOrganizationUuid(organizationId)) {
    return {
      companies: [],
      branches: [],
      departments: [],
      teams: [],
      assignments: [],
      auditLogs: [],
      schemaReady: false,
      error: 'Supabase não configurado ou organização inválida.',
    };
  }

  const [compRes, brRes, depRes, teamRes, assignRes, auditRes] = await Promise.all([
    supabase
      .from('companies')
      .select('*')
      .eq('organization_id', organizationId)
      .order('is_primary', { ascending: false })
      .order('name', { ascending: true }),
    supabase
      .from('branches')
      .select('*')
      .eq('organization_id', organizationId)
      .order('is_headquarters', { ascending: false })
      .order('name', { ascending: true }),
    supabase
      .from('departments')
      .select('*')
      .eq('organization_id', organizationId)
      .order('name', { ascending: true }),
    supabase
      .from('sales_teams')
      .select('*')
      .eq('organization_id', organizationId)
      .order('name', { ascending: true }),
    supabase
      .from('unit_member_assignments')
      .select('*')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false }),
    supabase
      .from('enterprise_audit_logs')
      .select('*')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
      .limit(60),
  ]);

  const missing = [
    compRes.error,
    brRes.error,
    depRes.error,
    teamRes.error,
    assignRes.error,
  ].find((e) => isSchemaMissingError(e));

  if (missing) {
    return {
      companies: [],
      branches: [],
      departments: [],
      teams: [],
      assignments: [],
      auditLogs: [],
      schemaReady: false,
      error:
        'As tabelas da migration 0011 (Empresas / Filiais) ainda não existem no Supabase remoto.',
    };
  }

  const firstErr =
    compRes.error ||
    brRes.error ||
    depRes.error ||
    teamRes.error ||
    assignRes.error;

  const companies: Company[] = (compRes.data || []).map((r: Record<string, unknown>) => ({
    id: String(r.id),
    organizationId: String(r.organization_id),
    name: String(r.name),
    legalName: (r.legal_name as string) || undefined,
    taxId: (r.tax_id as string) || undefined,
    industry: (r.industry as string) || undefined,
    website: (r.website as string) || undefined,
    email: (r.email as string) || undefined,
    phone: (r.phone as string) || undefined,
    address: (r.address as string) || undefined,
    city: (r.city as string) || undefined,
    country: String(r.country || 'Angola'),
    isPrimary: Boolean(r.is_primary),
    managerUserId: (r.manager_user_id as string) || null,
    status: (r.status as EnterpriseStatus) || 'active',
    createdBy: (r.created_by as string) || null,
    createdAt: toEpochMs(r.created_at),
    updatedAt: toEpochMs(r.updated_at),
  }));

  const branches: Branch[] = (brRes.data || []).map((r: Record<string, unknown>) => ({
    id: String(r.id),
    organizationId: String(r.organization_id),
    companyId: String(r.company_id),
    code: (r.code as string) || undefined,
    name: String(r.name),
    isHeadquarters: Boolean(r.is_headquarters),
    address: (r.address as string) || undefined,
    city: (r.city as string) || undefined,
    region: (r.region as string) || undefined,
    country: String(r.country || 'Angola'),
    phone: (r.phone as string) || undefined,
    email: (r.email as string) || undefined,
    managerUserId: (r.manager_user_id as string) || null,
    status: (r.status as EnterpriseStatus) || 'active',
    createdBy: (r.created_by as string) || null,
    createdAt: toEpochMs(r.created_at),
    updatedAt: toEpochMs(r.updated_at),
  }));

  const departments: Department[] = (depRes.data || []).map((r: Record<string, unknown>) => ({
    id: String(r.id),
    organizationId: String(r.organization_id),
    companyId: (r.company_id as string) || null,
    branchId: (r.branch_id as string) || null,
    name: String(r.name),
    description: String(r.description || ''),
    managerUserId: (r.manager_user_id as string) || null,
    status: (r.status as 'active' | 'inactive') || 'active',
    createdAt: toEpochMs(r.created_at),
    updatedAt: toEpochMs(r.updated_at),
  }));

  const teams: SalesTeam[] = (teamRes.data || []).map((r: Record<string, unknown>) => ({
    id: String(r.id),
    organizationId: String(r.organization_id),
    companyId: (r.company_id as string) || null,
    branchId: (r.branch_id as string) || null,
    departmentId: (r.department_id as string) || null,
    name: String(r.name),
    description: String(r.description || ''),
    leaderUserId: (r.leader_user_id as string) || null,
    status: (r.status as 'active' | 'inactive') || 'active',
    createdAt: toEpochMs(r.created_at),
    updatedAt: toEpochMs(r.updated_at),
  }));

  const assignments: UnitMemberAssignment[] = (assignRes.data || []).map(
    (r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      userId: String(r.user_id),
      companyId: (r.company_id as string) || null,
      branchId: (r.branch_id as string) || null,
      departmentId: (r.department_id as string) || null,
      teamId: (r.team_id as string) || null,
      unitRole: (r.unit_role as UnitRole) || 'collaborator',
      isPrimary: Boolean(r.is_primary),
      createdAt: toEpochMs(r.created_at),
      updatedAt: toEpochMs(r.updated_at),
    }),
  );

  const auditLogs: EnterpriseAuditLog[] = (auditRes.data || []).map(
    (r: Record<string, unknown>) => ({
      id: String(r.id),
      organizationId: String(r.organization_id),
      actorUserId: (r.actor_user_id as string) || null,
      entityType: r.entity_type as EnterpriseAuditLog['entityType'],
      entityId: String(r.entity_id),
      action: r.action as EnterpriseAuditLog['action'],
      summary: String(r.summary || ''),
      metadata: (r.metadata as Record<string, unknown>) || {},
      createdAt: toEpochMs(r.created_at),
    }),
  );

  return {
    companies,
    branches,
    departments,
    teams,
    assignments,
    auditLogs,
    schemaReady: true,
    error: firstErr ? firstErr.message : null,
  };
}

export async function fetchOrganizationMembersForEnterprise(
  organizationId: string,
): Promise<OrganizationMemberRecord[]> {
  if (!supabase || !isRealOrganizationUuid(organizationId)) return [];
  const { data, error } = await supabase
    .from('organization_members')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: true });

  if (error || !data) return [];
  return data.map((r: Record<string, unknown>) => ({
    id: String(r.id),
    organizationId: String(r.organization_id),
    userId: String(r.user_id),
    role: r.role as OrganizationMemberRecord['role'],
    status: r.status as OrganizationMemberRecord['status'],
    displayName: String(r.display_name || 'Membro'),
    email: (r.email as string) || undefined,
    joinedAt: toEpochMs(r.created_at),
  }));
}

export async function upsertCompany(params: {
  organizationId: string;
  actorUserId?: string;
  company: {
    id?: string;
    name: string;
    legalName?: string;
    taxId?: string;
    industry?: string;
    website?: string;
    email?: string;
    phone?: string;
    address?: string;
    city?: string;
    country?: string;
    isPrimary?: boolean;
    managerUserId?: string | null;
    status?: EnterpriseStatus;
  };
}): Promise<{ ok: boolean; error?: string; id?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  const c = params.company;
  const payload = {
    ...(c.id ? { id: c.id } : {}),
    organization_id: params.organizationId,
    name: c.name.trim(),
    legal_name: c.legalName?.trim() || null,
    tax_id: c.taxId?.trim() || null,
    industry: c.industry?.trim() || null,
    website: c.website?.trim() || null,
    email: c.email?.trim() || null,
    phone: c.phone?.trim() || null,
    address: c.address?.trim() || null,
    city: c.city?.trim() || null,
    country: c.country?.trim() || 'Angola',
    is_primary: Boolean(c.isPrimary),
    manager_user_id: c.managerUserId || null,
    status: c.status || 'active',
    created_by: params.actorUserId || null,
  };
  const { data, error } = await supabase
    .from('companies')
    .upsert(payload)
    .select('id')
    .single();
  if (error) return { ok: false, error: error.message };
  const entityId = String(data?.id || c.id || '');
  await logEnterpriseAudit({
    organizationId: params.organizationId,
    actorUserId: params.actorUserId,
    entityType: 'company',
    entityId,
    action: c.id ? 'updated' : 'created',
    summary: `Empresa ${c.id ? 'atualizada' : 'criada'}: ${c.name.trim()}`,
  });
  return { ok: true, id: entityId };
}

export async function upsertBranch(params: {
  organizationId: string;
  actorUserId?: string;
  branch: {
    id?: string;
    companyId: string;
    code?: string;
    name: string;
    isHeadquarters?: boolean;
    address?: string;
    city?: string;
    region?: string;
    country?: string;
    phone?: string;
    email?: string;
    managerUserId?: string | null;
    status?: EnterpriseStatus;
  };
}): Promise<{ ok: boolean; error?: string; id?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  const b = params.branch;
  const payload = {
    ...(b.id ? { id: b.id } : {}),
    organization_id: params.organizationId,
    company_id: b.companyId,
    code: b.code?.trim() || null,
    name: b.name.trim(),
    is_headquarters: Boolean(b.isHeadquarters),
    address: b.address?.trim() || null,
    city: b.city?.trim() || null,
    region: b.region?.trim() || null,
    country: b.country?.trim() || 'Angola',
    phone: b.phone?.trim() || null,
    email: b.email?.trim() || null,
    manager_user_id: b.managerUserId || null,
    status: b.status || 'active',
    created_by: params.actorUserId || null,
  };
  const { data, error } = await supabase
    .from('branches')
    .upsert(payload)
    .select('id')
    .single();
  if (error) return { ok: false, error: error.message };
  const entityId = String(data?.id || b.id || '');
  await logEnterpriseAudit({
    organizationId: params.organizationId,
    actorUserId: params.actorUserId,
    entityType: 'branch',
    entityId,
    action: b.id ? 'updated' : 'created',
    summary: `Filial ${b.id ? 'atualizada' : 'criada'}: ${b.name.trim()}`,
  });
  return { ok: true, id: entityId };
}

export async function toggleBranchStatus(params: {
  organizationId: string;
  actorUserId?: string;
  branchId: string;
  branchName: string;
  nextStatus: EnterpriseStatus;
}): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  const { error } = await supabase
    .from('branches')
    .update({ status: params.nextStatus })
    .eq('organization_id', params.organizationId)
    .eq('id', params.branchId);
  if (error) return { ok: false, error: error.message };
  await logEnterpriseAudit({
    organizationId: params.organizationId,
    actorUserId: params.actorUserId,
    entityType: 'branch',
    entityId: params.branchId,
    action: params.nextStatus === 'active' ? 'updated' : 'deactivated',
    summary: `Filial "${params.branchName}" alterada para ${params.nextStatus}.`,
  });
  return { ok: true };
}

export async function upsertDepartment(params: {
  organizationId: string;
  actorUserId?: string;
  department: {
    id?: string;
    companyId?: string | null;
    branchId?: string | null;
    name: string;
    description?: string;
    managerUserId?: string | null;
    status?: 'active' | 'inactive';
  };
}): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  const d = params.department;
  const payload = {
    ...(d.id ? { id: d.id } : {}),
    organization_id: params.organizationId,
    company_id: d.companyId || null,
    branch_id: d.branchId || null,
    name: d.name.trim(),
    description: d.description?.trim() || '',
    manager_user_id: d.managerUserId || null,
    status: d.status || 'active',
  };
  const { data, error } = await supabase
    .from('departments')
    .upsert(payload)
    .select('id')
    .single();
  if (error) return { ok: false, error: error.message };
  await logEnterpriseAudit({
    organizationId: params.organizationId,
    actorUserId: params.actorUserId,
    entityType: 'department',
    entityId: String(data?.id || d.id || ''),
    action: d.id ? 'updated' : 'created',
    summary: `Departamento ${d.id ? 'atualizado' : 'criado'}: ${d.name.trim()}`,
  });
  return { ok: true };
}

export async function upsertSalesTeam(params: {
  organizationId: string;
  actorUserId?: string;
  team: {
    id?: string;
    companyId?: string | null;
    branchId?: string | null;
    departmentId?: string | null;
    name: string;
    description?: string;
    leaderUserId?: string | null;
    status?: 'active' | 'inactive';
  };
}): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  const t = params.team;
  const payload = {
    ...(t.id ? { id: t.id } : {}),
    organization_id: params.organizationId,
    company_id: t.companyId || null,
    branch_id: t.branchId || null,
    department_id: t.departmentId || null,
    name: t.name.trim(),
    description: t.description?.trim() || '',
    leader_user_id: t.leaderUserId || null,
    status: t.status || 'active',
  };
  const { data, error } = await supabase
    .from('sales_teams')
    .upsert(payload)
    .select('id')
    .single();
  if (error) return { ok: false, error: error.message };
  await logEnterpriseAudit({
    organizationId: params.organizationId,
    actorUserId: params.actorUserId,
    entityType: 'team',
    entityId: String(data?.id || t.id || ''),
    action: t.id ? 'updated' : 'created',
    summary: `Equipa comercial ${t.id ? 'atualizada' : 'criada'}: ${t.name.trim()}`,
  });
  return { ok: true };
}

export async function upsertUnitMemberAssignment(params: {
  organizationId: string;
  actorUserId?: string;
  assignment: {
    id?: string;
    userId: string;
    companyId?: string | null;
    branchId?: string | null;
    departmentId?: string | null;
    teamId?: string | null;
    unitRole: UnitRole;
    isPrimary?: boolean;
  };
}): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  const a = params.assignment;
  const payload = {
    ...(a.id ? { id: a.id } : {}),
    organization_id: params.organizationId,
    user_id: a.userId,
    company_id: a.companyId || null,
    branch_id: a.branchId || null,
    department_id: a.departmentId || null,
    team_id: a.teamId || null,
    unit_role: a.unitRole,
    is_primary: Boolean(a.isPrimary),
  };
  const { data, error } = await supabase
    .from('unit_member_assignments')
    .upsert(payload)
    .select('id')
    .single();
  if (error) return { ok: false, error: error.message };
  await logEnterpriseAudit({
    organizationId: params.organizationId,
    actorUserId: params.actorUserId,
    entityType: 'assignment',
    entityId: String(data?.id || a.id || ''),
    action: 'assigned',
    summary: `Atribuição de unidade (${a.unitRole}) atualizada para utilizador ${a.userId.slice(0, 8)}.`,
  });
  return { ok: true };
}

export async function deleteUnitMemberAssignment(params: {
  organizationId: string;
  actorUserId?: string;
  assignmentId: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase não configurado.' };
  const { error } = await supabase
    .from('unit_member_assignments')
    .delete()
    .eq('organization_id', params.organizationId)
    .eq('id', params.assignmentId);
  if (error) return { ok: false, error: error.message };
  await logEnterpriseAudit({
    organizationId: params.organizationId,
    actorUserId: params.actorUserId,
    entityType: 'assignment',
    entityId: params.assignmentId,
    action: 'deleted',
    summary: 'Atribuição de unidade removida.',
  });
  return { ok: true };
}
