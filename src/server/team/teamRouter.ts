import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { isBootstrapOwner } from '../../features/admin/bootstrapOwner.js';
import {
  canAssignRole,
  canGrantPermissions,
  computeLicenseAllowance,
  DEFAULT_ROLE_MATRIX,
  DEFAULT_ROLE_SCOPES,
  hasPermission,
  normalizeOrgRole,
  resolveEffectivePermissions,
  ROLE_HIERARCHY_RANK,
  ROLE_LABELS,
} from '../../features/rbac/rbacEngine.js';
import { DEFAULT_SUBSCRIPTION_PLANS } from '../../features/subscriptions/billingCalculator.js';
import type {
  CustomRoleDefinition,
  DataScope,
  EffectivePermissions,
  InvitableRoleCode,
  InvitationStatus,
  PermissionMatrix,
  PermissionTemplate,
  PublicInvitationValidation,
  RbacRoleCode,
  TeamAuditLogRecord,
  TeamInvitationRecord,
  TeamMemberRecord,
  TeamStatePayload,
} from '../../types/rbac.js';
import type {
  OrganizationSubscription,
  PlanCode,
  SubscriptionPlanConfig,
  SupportedBillingCurrency,
} from '../../types/subscriptions.js';
import type { ApiResponseShape, RouterRuntimeOptions } from '../ai/httpRouter.js';
import {
  extractBearerToken,
  getSupabaseServerConfig,
  verifyServerRequestAuth,
  type RuntimeEnvironmentMode,
} from '../auth/authMiddleware.js';
import { getSupabaseAdminClient } from '../auth/supabaseAdmin.js';
import {
  getInviteEmailProviderStatus,
  sendInvitationEmail,
} from './emailService.js';
import {
  mapCustomRoleRow,
  resolveUserEffectivePermissionsFromDb,
} from './teamAuth.js';

export interface TeamRouterOptions extends RouterRuntimeOptions {
  overrideAuthMode?: RuntimeEnvironmentMode;
  baseUrl?: string;
  dbOverride?: SupabaseClient | null;
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function generateSecureInviteToken(): string {
  return `inv_${crypto.randomBytes(32).toString('base64url')}`;
}

function slugifyRoleName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  return base || `role_${Date.now().toString(36)}`;
}

function isMissingRelation(
  err: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === '42703' ||
    err.code === 'PGRST205' ||
    /does not exist|schema cache|column .* of relation/i.test(err.message || '')
  );
}

function getDb(opts?: TeamRouterOptions): SupabaseClient | null {
  if (opts?.dbOverride !== undefined) return opts.dbOverride;
  return getSupabaseAdminClient();
}

function createScopedClient(userJwt?: string): SupabaseClient | null {
  const cfg = getSupabaseServerConfig();
  if (!cfg || !userJwt) return null;
  return createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${userJwt}` } },
  });
}

async function checkIsSuperAdmin(
  userId: string,
  userJwt?: string,
): Promise<boolean> {
  if (isBootstrapOwner(userId)) return true;
  const scoped = createScopedClient(userJwt);
  if (!scoped) return false;
  try {
    const { data } = await scoped.rpc('is_platform_superadmin');
    return data === true;
  } catch {
    return false;
  }
}

async function writeTeamAudit(
  db: SupabaseClient,
  entry: {
    organizationId: string;
    actorUserId?: string | null;
    targetUserId?: string | null;
    targetEmail?: string | null;
    action: string;
    summary: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    await db.from('team_audit_logs').insert({
      organization_id: entry.organizationId,
      actor_user_id: entry.actorUserId || null,
      target_user_id: entry.targetUserId || null,
      target_email: entry.targetEmail ? entry.targetEmail.toLowerCase() : null,
      action: entry.action,
      summary: entry.summary,
      metadata: entry.metadata || {},
    });
  } catch {
    // Non-blocking audit write if migration 0017 is not yet applied
  }
}

function mapTemplateRow(row: Record<string, unknown>): PermissionTemplate {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    name: String(row.name),
    description: String(row.description || ''),
    dataScope: (row.data_scope as DataScope) || 'own',
    permissions: (row.permissions_json as PermissionMatrix) || ({} as PermissionMatrix),
    createdBy: row.created_by ? String(row.created_by) : null,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

function mapAuditRow(row: Record<string, unknown>): TeamAuditLogRecord {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
    targetUserId: row.target_user_id ? String(row.target_user_id) : null,
    targetEmail: row.target_email ? String(row.target_email) : null,
    action: String(row.action || ''),
    summary: String(row.summary || ''),
    metadata: (row.metadata as Record<string, unknown>) || {},
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

function mapSubscriptionLite(
  row: Record<string, unknown> | null,
): OrganizationSubscription | null {
  if (!row) return null;
  const included = Number(row.included_seats ?? 5);
  const additional = Number(row.additional_seats ?? 0);
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    planCode: (row.plan_code === 'ADVANCED' ? 'ADVANCED' : 'PRO') as PlanCode,
    status: String(row.status || 'expired') as OrganizationSubscription['status'],
    billingCycle: row.billing_cycle === 'monthly' ? 'monthly' : 'annual',
    currencyCode: (row.currency_code as SupportedBillingCurrency) || 'USD',
    includedSeats: included,
    additionalSeats: additional,
    pendingRemovalSeats: Number(row.pending_removal_seats ?? 0),
    totalSeats: Number(row.total_seats ?? included + additional),
    paymentMethodType:
      (row.payment_method_type as OrganizationSubscription['paymentMethodType']) ||
      'none_trial',
    trialStartsAt: row.trial_starts_at ? String(row.trial_starts_at) : null,
    trialEndsAt: row.trial_ends_at ? String(row.trial_ends_at) : null,
    currentPeriodStart: row.current_period_start ? String(row.current_period_start) : null,
    currentPeriodEnd: row.current_period_end ? String(row.current_period_end) : null,
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    baseAmount: Number(row.base_amount ?? 0),
    extraSeatsAmount: Number(row.extra_seats_amount ?? 0),
    totalAmount: Number(row.total_amount ?? 0),
    suspendedAt: row.suspended_at ? String(row.suspended_at) : null,
    suspensionReason: row.suspension_reason ? String(row.suspension_reason) : null,
    gracePeriodEndsAt: row.grace_period_ends_at ? String(row.grace_period_ends_at) : null,
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapPlanConfigLite(
  row: Record<string, unknown> | null,
  planCode: PlanCode,
): SubscriptionPlanConfig {
  const def =
    DEFAULT_SUBSCRIPTION_PLANS.find((p) => p.code === planCode) ||
    DEFAULT_SUBSCRIPTION_PLANS[0];
  if (!row) return def;
  const mult = Number(row.annual_months_multiplier ?? def.annualMonthsMultiplier);
  return {
    ...def,
    isPriceConfigured: Boolean(row.is_price_configured),
    currencyCode: (row.currency_code as SupportedBillingCurrency) || def.currencyCode,
    monthlyPrice: Number(row.monthly_price ?? 0),
    includedSeats: Number(row.included_seats ?? def.includedSeats),
    additionalSeatMonthlyPrice: Number(row.additional_seat_monthly_price ?? 0),
    additionalSeatAnnualPrice: Number(row.additional_seat_annual_price ?? 0),
    annualMonthsMultiplier: Number.isFinite(mult) && mult > 0 ? mult : 10,
  };
}

async function loadLicenseSummary(
  db: SupabaseClient,
  organizationId: string,
  isSuperAdmin: boolean,
) {
  const nowIso = new Date().toISOString();
  const [subRes, membersRes, invitesRes] = await Promise.all([
    db.from('subscriptions').select('*').eq('organization_id', organizationId).maybeSingle(),
    db
      .from('organization_members')
      .select('id, status')
      .eq('organization_id', organizationId)
      .eq('status', 'active'),
    db
      .from('organization_invitations')
      .select('id, status, expires_at')
      .eq('organization_id', organizationId)
      .eq('status', 'pending')
      .gt('expires_at', nowIso),
  ]);

  const sub = mapSubscriptionLite(
    (subRes.data as Record<string, unknown> | null) || null,
  );
  const planCode: PlanCode = sub?.planCode === 'ADVANCED' ? 'ADVANCED' : 'PRO';
  const planRes = await db
    .from('subscription_plans')
    .select('*')
    .eq('code', planCode)
    .maybeSingle();

  const planConfig = mapPlanConfigLite(
    (planRes.data as Record<string, unknown> | null) || null,
    planCode,
  );

  return computeLicenseAllowance({
    subscription: sub,
    planConfig,
    activeMembersCount: (membersRes.data || []).length,
    pendingInvitesCount: (invitesRes.data || []).length,
    isSuperAdmin,
  });
}

function mapInvitationRow(
  row: Record<string, unknown>,
  roleNameMap: Map<string, string>,
  nowMs = Date.now(),
): TeamInvitationRecord {
  const rawStatus = String(row.status || 'pending') as InvitationStatus;
  const expiresAt = String(row.expires_at || '');
  const isActuallyExpired =
    rawStatus === 'pending' &&
    expiresAt &&
    new Date(expiresAt).getTime() <= nowMs;
  const effectiveStatus: InvitationStatus = isActuallyExpired
    ? 'expired'
    : rawStatus === 'revoked'
      ? 'cancelled'
      : rawStatus;

  const customRoleId = row.custom_role_id ? String(row.custom_role_id) : null;
  const normalized = normalizeOrgRole(String(row.role || 'collaborator'));
  const invRole: InvitableRoleCode =
    normalized === 'owner' ? 'admin' : normalized;

  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    fullName: String(row.full_name || row.email || ''),
    email: String(row.email || '').toLowerCase(),
    role: invRole,
    customRoleId,
    customRoleName: customRoleId ? roleNameMap.get(customRoleId) || null : null,
    branchId: row.branch_id ? String(row.branch_id) : null,
    departmentId: row.department_id ? String(row.department_id) : null,
    teamId: row.team_id ? String(row.team_id) : null,
    dataScope: (row.data_scope as DataScope) || DEFAULT_ROLE_SCOPES[invRole],
    permissions: (row.permissions_json as PermissionMatrix | null) || null,
    message: row.message ? String(row.message) : null,
    status: effectiveStatus,
    invitedBy: String(row.invited_by || ''),
    invitedByName: String(row.invited_by_name || 'Administrador'),
    acceptedBy: row.accepted_by ? String(row.accepted_by) : null,
    acceptedAt: row.accepted_at ? String(row.accepted_at) : null,
    expiresAt,
    createdAt: String(row.created_at || new Date().toISOString()),
    lastSentAt: String(row.last_sent_at || row.created_at || new Date().toISOString()),
    resentCount: Number(row.resent_count ?? 0),
    emailDeliveryStatus: String(row.email_delivery_status || 'pending'),
    extraSeatConfirmed: Boolean(row.extra_seat_confirmed),
    extraSeatCostSnapshot: Number(row.extra_seat_cost_snapshot ?? 0),
  };
}

const createInviteSchema = z.object({
  organizationId: z.string().min(1),
  fullName: z.string().trim().min(2, 'Informe o nome completo.').max(120),
  email: z.string().trim().email('Email inválido.').max(180),
  role: z.string().trim().min(2).max(40),
  customRoleId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  teamId: z.string().uuid().nullable().optional(),
  dataScope: z.enum(['all', 'team', 'own']).optional(),
  permissions: z.record(z.string(), z.record(z.string(), z.boolean())).optional(),
  message: z.string().max(600).optional(),
  expiresInDays: z.number().int().min(1).max(30).optional(),
  confirmAdditionalSeat: z.boolean().optional(),
});

const updateMemberSchema = z.object({
  organizationId: z.string().min(1),
  role: z.string().trim().min(2).max(40).optional(),
  customRoleId: z.string().uuid().nullable().optional(),
  dataScope: z.enum(['all', 'team', 'own']).optional(),
  permissions: z.record(z.string(), z.record(z.string(), z.boolean())).optional(),
  companyId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  teamId: z.string().uuid().nullable().optional(),
});

const memberStatusSchema = z.object({
  organizationId: z.string().min(1),
  status: z.enum(['active', 'suspended']),
  reason: z.string().max(300).optional(),
});

const customRoleSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string().trim().min(2, 'Nome da função obrigatório.').max(60),
  slug: z.string().trim().max(48).optional(),
  description: z.string().max(300).optional(),
  baseRole: z.enum(['admin', 'manager', 'supervisor', 'commercial', 'collaborator']),
  dataScope: z.enum(['all', 'team', 'own']),
  permissions: z.record(z.string(), z.record(z.string(), z.boolean())),
});

const templateSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string().trim().min(2, 'Nome do modelo obrigatório.').max(80),
  description: z.string().max(300).optional(),
  dataScope: z.enum(['all', 'team', 'own']),
  permissions: z.record(z.string(), z.record(z.string(), z.boolean())),
});

export async function handleGetMyPermissions(
  query: { organizationId?: string },
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const auth = await verifyServerRequestAuth({
    headers: opts?.headers,
    requestedOrganizationId: query.organizationId,
    overrideMode: opts?.overrideAuthMode,
  });
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const isSuper =
    auth.context.authMode === 'supabase-auth'
      ? await checkIsSuperAdmin(auth.context.authenticatedUserId, auth.context.userJwt)
      : false;

  if (auth.context.authMode !== 'supabase-auth') {
    const perms = resolveEffectivePermissions({
      organizationId: auth.context.organizationId,
      userId: auth.context.authenticatedUserId,
      rawRole: auth.context.orgContext.role,
      isSuperAdmin: isSuper,
    });
    return { status: 200, body: { ok: true, permissions: perms } };
  }

  const db = getDb(opts);
  if (!db) {
    const perms = resolveEffectivePermissions({
      organizationId: auth.context.organizationId,
      userId: auth.context.authenticatedUserId,
      rawRole: auth.context.orgContext.role,
      isSuperAdmin: isSuper,
    });
    return { status: 200, body: { ok: true, permissions: perms } };
  }

  const perms = await resolveUserEffectivePermissionsFromDb({
    db,
    organizationId: auth.context.organizationId,
    userId: auth.context.authenticatedUserId,
    isSuperAdmin: isSuper,
  });

  if (!perms) {
    return {
      status: 403,
      body: { error: 'Sem associação ativa nesta organização.', code: 'ORG_MEMBER_INACTIVE' },
    };
  }
  return { status: 200, body: { ok: true, permissions: perms } };
}

export async function handleGetTeamState(
  query: { organizationId?: string },
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const auth = await verifyServerRequestAuth({
    headers: opts?.headers,
    requestedOrganizationId: query.organizationId,
    overrideMode: opts?.overrideAuthMode,
  });
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const db = getDb(opts);
  if (!db) {
    return {
      status: 503,
      body: {
        error: 'Supabase service role não configurado no servidor.',
        code: 'SUPABASE_ADMIN_REQUIRED',
      },
    };
  }

  const isSuper =
    auth.context.authMode === 'supabase-auth'
      ? await checkIsSuperAdmin(auth.context.authenticatedUserId, auth.context.userJwt)
      : false;

  const myPermissions = await resolveUserEffectivePermissionsFromDb({
    db,
    organizationId: auth.context.organizationId,
    userId: auth.context.authenticatedUserId,
    isSuperAdmin: isSuper,
  });

  if (!myPermissions) {
    return {
      status: 403,
      body: { error: 'Associação inativa ou inexistente.', code: 'ORG_MEMBER_INACTIVE' },
    };
  }

  if (
    !hasPermission(myPermissions, 'team', 'view') &&
    !hasPermission(myPermissions, 'enterprise', 'view') &&
    !hasPermission(myPermissions, 'team', 'manage')
  ) {
    return {
      status: 403,
      body: {
        error: 'Sem permissão para consultar a equipa desta organização.',
        code: 'RBAC_FORBIDDEN',
      },
    };
  }

  const orgId = auth.context.organizationId;
  const [
    membersRes,
    invRes,
    rolesRes,
    templatesRes,
    overridesRes,
    assignRes,
    auditRes,
    licenses,
  ] = await Promise.all([
    db
      .from('organization_members')
      .select('*')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: true }),
    db
      .from('organization_invitations')
      .select('*')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false }),
    db
      .from('organization_roles')
      .select('*')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: true }),
    db
      .from('permission_templates')
      .select('*')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: true }),
    db
      .from('member_permission_overrides')
      .select('*')
      .eq('organization_id', orgId),
    db
      .from('unit_member_assignments')
      .select('*')
      .eq('organization_id', orgId),
    db
      .from('team_audit_logs')
      .select('*')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false })
      .limit(120),
    loadLicenseSummary(db, orgId, isSuper),
  ]);

  const schemaReady =
    !isMissingRelation(rolesRes.error) &&
    !isMissingRelation(templatesRes.error) &&
    !isMissingRelation(overridesRes.error);

  const customRoles: CustomRoleDefinition[] = rolesRes.data
    ? (rolesRes.data as Record<string, unknown>[]).map(mapCustomRoleRow)
    : [];
  const roleMap = new Map(customRoles.map((r) => [r.id, r]));
  const roleNameMap = new Map(customRoles.map((r) => [r.id, r.name]));

  const overrideByUser = new Map<string, Record<string, unknown>>();
  for (const row of (overridesRes.data as Record<string, unknown>[] | null) || []) {
    overrideByUser.set(String(row.user_id), row);
  }

  const assignByUser = new Map<string, Record<string, unknown>>();
  for (const row of (assignRes.data as Record<string, unknown>[] | null) || []) {
    if (!assignByUser.has(String(row.user_id)) || Boolean(row.is_primary)) {
      assignByUser.set(String(row.user_id), row);
    }
  }

  // Enrich member emails safely from profiles if available
  const memberUserIds = ((membersRes.data as Record<string, unknown>[] | null) || []).map(
    (r) => String(r.user_id),
  );
  const emailByUser = new Map<string, string>();
  if (memberUserIds.length > 0) {
    const profRes = await db
      .from('profiles')
      .select('id, email, full_name')
      .in('id', memberUserIds);
    for (const p of (profRes.data as Record<string, unknown>[] | null) || []) {
      if (p.email) emailByUser.set(String(p.id), String(p.email));
    }
  }

  const members: TeamMemberRecord[] = ((membersRes.data as Record<string, unknown>[] | null) || [])
    .filter((r) => String(r.status || '') !== 'removed')
    .map((r) => {
      const uid = String(r.user_id);
      const ov = overrideByUser.get(uid) || null;
      const asg = assignByUser.get(uid) || null;
      const customRoleId =
        (ov?.custom_role_id as string | null) ||
        (r.custom_role_id as string | null) ||
        null;
      const customRole = customRoleId ? roleMap.get(customRoleId) || null : null;
      const eff = resolveEffectivePermissions({
        organizationId: orgId,
        userId: uid,
        rawRole: String(r.role || 'collaborator'),
        customRole,
        overrides: (ov?.permissions_json as Partial<PermissionMatrix> | null) || null,
        dataScopeOverride: (ov?.data_scope as DataScope | null) || null,
      });
      return {
        id: String(r.id),
        organizationId: orgId,
        userId: uid,
        displayName: String(r.display_name || 'Membro'),
        email: emailByUser.get(uid) || (r.email ? String(r.email) : undefined),
        role: eff.role,
        rawRole: eff.rawRole,
        customRoleId: eff.customRoleId,
        customRoleName: eff.customRoleName,
        status: (r.status as TeamMemberRecord['status']) || 'active',
        dataScope: eff.dataScope,
        permissions: eff.permissions,
        hasCustomOverrides: eff.hasCustomOverrides,
        companyId: asg?.company_id ? String(asg.company_id) : null,
        branchId: asg?.branch_id ? String(asg.branch_id) : null,
        departmentId: asg?.department_id ? String(asg.department_id) : null,
        teamId: asg?.team_id ? String(asg.team_id) : null,
        joinedAt: String(r.created_at || new Date().toISOString()),
        suspendedAt: r.suspended_at ? String(r.suspended_at) : null,
        suspensionReason: r.suspension_reason ? String(r.suspension_reason) : null,
      };
    });

  const invitations = ((invRes.data as Record<string, unknown>[] | null) || []).map(
    (r) => mapInvitationRow(r, roleNameMap),
  );

  const canSeeAudit = hasPermission(myPermissions, 'audit', 'view');
  const payload: TeamStatePayload = {
    organizationId: orgId,
    members,
    invitations,
    customRoles,
    templates: templatesRes.data
      ? (templatesRes.data as Record<string, unknown>[]).map(mapTemplateRow)
      : [],
    auditLogs:
      canSeeAudit && auditRes.data
        ? (auditRes.data as Record<string, unknown>[]).map(mapAuditRow)
        : [],
    licenses,
    emailProviderStatus: getInviteEmailProviderStatus(),
    myPermissions,
    schemaReady,
    warning: schemaReady
      ? undefined
      : 'Execute a migration supabase/migrations/0017_rbac_custom_roles_and_invites.sql para ativar funções personalizadas, modelos e auditoria completa.',
  };

  return { status: 200, body: payload };
}

export async function handleCreateInvitation(
  body: unknown,
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const parsed = createInviteSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: parsed.error.issues[0]?.message || 'Dados de convite inválidos.',
        code: 'INVALID_PAYLOAD',
      },
    };
  }

  const input = parsed.data;
  const auth = await verifyServerRequestAuth({
    headers: opts?.headers,
    requestedOrganizationId: input.organizationId,
    overrideMode: opts?.overrideAuthMode,
  });
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const db = getDb(opts);
  if (!db) {
    return {
      status: 503,
      body: { error: 'Serviço de convites indisponível (service role ausente).' },
    };
  }

  const orgId = auth.context.organizationId;
  const actorId = auth.context.authenticatedUserId;
  const isSuper =
    auth.context.authMode === 'supabase-auth'
      ? await checkIsSuperAdmin(actorId, auth.context.userJwt)
      : false;

  const actorPerms = await resolveUserEffectivePermissionsFromDb({
    db,
    organizationId: orgId,
    userId: actorId,
    isSuperAdmin: isSuper,
  });

  if (!actorPerms) {
    return { status: 403, body: { error: 'Utilizador sem acesso ativo nesta organização.' } };
  }

  if (
    !hasPermission(actorPerms, 'team', 'create') &&
    !hasPermission(actorPerms, 'team', 'manage')
  ) {
    return {
      status: 403,
      body: {
        error: 'Não tem permissão para convidar utilizadores nesta organização.',
        code: 'RBAC_FORBIDDEN',
      },
    };
  }

  // Block Super Admin / Owner escalation
  const roleCheck = canAssignRole(actorPerms, input.role);
  if (!roleCheck.allowed) {
    return { status: 403, body: { error: roleCheck.reason, code: 'ROLE_ESCALATION_BLOCKED' } };
  }

  const normalizedRole = normalizeOrgRole(input.role);
  const invitableRole: InvitableRoleCode =
    normalizedRole === 'owner' ? 'admin' : normalizedRole;

  let customRole: CustomRoleDefinition | null = null;
  if (input.customRoleId) {
    const crRes = await db
      .from('organization_roles')
      .select('*')
      .eq('organization_id', orgId)
      .eq('id', input.customRoleId)
      .maybeSingle();
    if (!crRes.data) {
      return { status: 400, body: { error: 'Função personalizada não encontrada nesta organização.' } };
    }
    customRole = mapCustomRoleRow(crRes.data as Record<string, unknown>);
  }

  const baseMatrix = customRole?.permissions || DEFAULT_ROLE_MATRIX[invitableRole];
  const effectiveRequestedPermissions: PermissionMatrix = input.permissions
    ? (input.permissions as PermissionMatrix)
    : baseMatrix;

  const grantCheck = canGrantPermissions(actorPerms, effectiveRequestedPermissions);
  if (!grantCheck.allowed) {
    return {
      status: 403,
      body: {
        error: `Não pode conceder permissões superiores às suas: ${grantCheck.violations.slice(0, 4).join(', ')}.`,
        code: 'PERMISSION_ESCALATION_BLOCKED',
      },
    };
  }

  const cleanEmail = input.email.trim().toLowerCase();

  // Check if email already belongs to an active member of this org
  const existingProfile = await db
    .from('profiles')
    .select('id, email')
    .ilike('email', cleanEmail)
    .maybeSingle();
  if (existingProfile.data) {
    const existingMember = await db
      .from('organization_members')
      .select('id, status')
      .eq('organization_id', orgId)
      .eq('user_id', String((existingProfile.data as Record<string, unknown>).id))
      .eq('status', 'active')
      .maybeSingle();
    if (existingMember.data) {
      return {
        status: 409,
        body: {
          error: 'Este email já pertence a um membro ativo desta organização.',
          code: 'MEMBER_ALREADY_EXISTS',
        },
      };
    }
  }

  // Check duplicate active pending invite
  const nowIso = new Date().toISOString();
  const dupRes = await db
    .from('organization_invitations')
    .select('id, expires_at')
    .eq('organization_id', orgId)
    .ilike('email', cleanEmail)
    .eq('status', 'pending')
    .gt('expires_at', nowIso)
    .maybeSingle();
  if (dupRes.data) {
    return {
      status: 409,
      body: {
        error: 'Já existe um convite pendente e válido para este email. Utilize "Reenviar" na aba Convites.',
        code: 'DUPLICATE_PENDING_INVITE',
      },
    };
  }

  // License check (PRO=5, ADVANCED=20 + purchased extra seats)
  const licenses = await loadLicenseSummary(db, orgId, isSuper);
  if (!licenses.canAddMembers) {
    return {
      status: 402,
      body: {
        error: licenses.blockReason || 'Subscrição sem autorização para adicionar utilizadores.',
        code: 'SUBSCRIPTION_BLOCKED_FOR_INVITES',
        licenses,
      },
    };
  }
  if (licenses.requiresAdditionalSeat && !input.confirmAdditionalSeat) {
    return {
      status: 409,
      body: {
        error: `O limite de ${licenses.totalLicensedSeats} utilizadores do plano ${licenses.planCode} foi atingido. Confirme a cobrança adicional para continuar.`,
        code: 'LICENSE_LIMIT_REACHED',
        licenses,
      },
    };
  }

  const rawToken = generateSecureInviteToken();
  const tokenHash = sha256Hex(rawToken);
  const expiresInDays = input.expiresInDays || 7;
  const expiresAtIso = new Date(
    Date.now() + expiresInDays * 24 * 60 * 60 * 1000,
  ).toISOString();

  const [orgRes, inviterProf] = await Promise.all([
    db.from('organizations').select('name').eq('id', orgId).maybeSingle(),
    db.from('profiles').select('full_name, email').eq('id', actorId).maybeSingle(),
  ]);
  const orgName = String(
    (orgRes.data as Record<string, unknown> | null)?.name || 'ABIZMAR',
  );
  const inviterName = String(
    (inviterProf.data as Record<string, unknown> | null)?.full_name ||
      (inviterProf.data as Record<string, unknown> | null)?.email ||
      'Administrador',
  );

  // Expire any stale pending rows for this email before inserting
  await db
    .from('organization_invitations')
    .update({ status: 'expired' })
    .eq('organization_id', orgId)
    .ilike('email', cleanEmail)
    .eq('status', 'pending')
    .lte('expires_at', nowIso);

  const insertPayload: Record<string, unknown> = {
    organization_id: orgId,
    email: cleanEmail,
    full_name: input.fullName,
    role: invitableRole,
    custom_role_id: input.customRoleId || null,
    branch_id: input.branchId || null,
    department_id: input.departmentId || null,
    team_id: input.teamId || null,
    data_scope: input.dataScope || customRole?.dataScope || DEFAULT_ROLE_SCOPES[invitableRole],
    permissions_json: effectiveRequestedPermissions,
    message: input.message?.trim() || null,
    token_hash: tokenHash,
    status: 'pending',
    invited_by: actorId,
    invited_by_name: inviterName,
    expires_at: expiresAtIso,
    last_sent_at: nowIso,
    resent_count: 0,
    extra_seat_confirmed: Boolean(licenses.requiresAdditionalSeat && input.confirmAdditionalSeat),
    extra_seat_cost_snapshot: licenses.requiresAdditionalSeat ? licenses.estimatedExtraCost : 0,
  };

  const insRes = await db
    .from('organization_invitations')
    .insert(insertPayload)
    .select('*')
    .single();

  if (insRes.error || !insRes.data) {
    return {
      status: 500,
      body: { error: insRes.error?.message || 'Erro ao gravar convite na base de dados.' },
    };
  }

  const invId = String((insRes.data as Record<string, unknown>).id);
  const baseUrl =
    (opts?.baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const acceptUrl = `${baseUrl}/?invite=${encodeURIComponent(rawToken)}`;
  const roleLabel = customRole?.name || ROLE_LABELS[invitableRole];

  const emailResult = await sendInvitationEmail({
    toEmail: cleanEmail,
    recipientName: input.fullName,
    organizationName: orgName,
    invitedByName: inviterName,
    roleLabel,
    acceptUrl,
    expiresAtIso,
    customMessage: input.message,
  });

  await db
    .from('organization_invitations')
    .update({ email_delivery_status: emailResult.deliveryStatus })
    .eq('id', invId);

  await writeTeamAudit(db, {
    organizationId: orgId,
    actorUserId: actorId,
    targetEmail: cleanEmail,
    action: 'invitation_created',
    summary: `Convite enviado para ${input.fullName} (${cleanEmail}) com função ${roleLabel}.`,
    metadata: {
      invitation_id: invId,
      role: invitableRole,
      custom_role_id: input.customRoleId || null,
      branch_id: input.branchId || null,
      department_id: input.departmentId || null,
      team_id: input.teamId || null,
      extra_seat_confirmed: Boolean(licenses.requiresAdditionalSeat && input.confirmAdditionalSeat),
      email_delivery_status: emailResult.deliveryStatus,
    },
  });

  return {
    status: 201,
    body: {
      ok: true,
      invitation: mapInvitationRow(
        { ...(insRes.data as Record<string, unknown>), email_delivery_status: emailResult.deliveryStatus },
        customRole ? new Map([[customRole.id, customRole.name]]) : new Map(),
      ),
      emailSent: emailResult.sent,
      emailProvider: emailResult.provider,
      emailDeliveryStatus: emailResult.deliveryStatus,
      emailError: emailResult.error,
      // Returned once over authenticated TLS response so admin can share manually if SMTP/Resend isn't configured
      acceptUrl: emailResult.sent ? undefined : acceptUrl,
    },
  };
}

export async function handleResendInvitation(
  invitationId: string,
  body: unknown,
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const orgIdInput =
    body && typeof body === 'object' && 'organizationId' in body
      ? String((body as Record<string, unknown>).organizationId || '')
      : undefined;

  const auth = await verifyServerRequestAuth({
    headers: opts?.headers,
    requestedOrganizationId: orgIdInput,
    overrideMode: opts?.overrideAuthMode,
  });
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const db = getDb(opts);
  if (!db) {
    return { status: 503, body: { error: 'Serviço de convites indisponível.' } };
  }

  const orgId = auth.context.organizationId;
  const actorId = auth.context.authenticatedUserId;
  const isSuper =
    auth.context.authMode === 'supabase-auth'
      ? await checkIsSuperAdmin(actorId, auth.context.userJwt)
      : false;
  const actorPerms = await resolveUserEffectivePermissionsFromDb({
    db,
    organizationId: orgId,
    userId: actorId,
    isSuperAdmin: isSuper,
  });
  if (
    !actorPerms ||
    (!hasPermission(actorPerms, 'team', 'create') &&
      !hasPermission(actorPerms, 'team', 'manage'))
  ) {
    return { status: 403, body: { error: 'Sem permissão para reenviar convites.' } };
  }

  const existingRes = await db
    .from('organization_invitations')
    .select('*')
    .eq('organization_id', orgId)
    .eq('id', invitationId)
    .maybeSingle();

  if (!existingRes.data) {
    return { status: 404, body: { error: 'Convite não encontrado nesta organização.' } };
  }
  const existing = existingRes.data as Record<string, unknown>;
  if (existing.status === 'accepted') {
    return { status: 409, body: { error: 'Este convite já foi aceite.' } };
  }

  const rawToken = generateSecureInviteToken();
  const tokenHash = sha256Hex(rawToken);
  const expiresAtIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const nowIso = new Date().toISOString();
  const nextResent = Number(existing.resent_count ?? 0) + 1;

  const updRes = await db
    .from('organization_invitations')
    .update({
      token_hash: tokenHash,
      status: 'pending',
      expires_at: expiresAtIso,
      last_sent_at: nowIso,
      resent_count: nextResent,
    })
    .eq('id', invitationId)
    .eq('organization_id', orgId)
    .select('*')
    .single();

  if (updRes.error || !updRes.data) {
    return { status: 500, body: { error: updRes.error?.message || 'Erro ao reenviar convite.' } };
  }

  const orgRes = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
  const orgName = String((orgRes.data as Record<string, unknown> | null)?.name || 'ABIZMAR');
  const baseUrl =
    (opts?.baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const acceptUrl = `${baseUrl}/?invite=${encodeURIComponent(rawToken)}`;
  const roleLabel = ROLE_LABELS[normalizeOrgRole(String(existing.role || 'collaborator'))];

  const emailResult = await sendInvitationEmail({
    toEmail: String(existing.email),
    recipientName: String(existing.full_name || existing.email),
    organizationName: orgName,
    invitedByName: String(existing.invited_by_name || 'Administrador'),
    roleLabel,
    acceptUrl,
    expiresAtIso,
    customMessage: existing.message ? String(existing.message) : null,
  });

  await db
    .from('organization_invitations')
    .update({ email_delivery_status: emailResult.deliveryStatus })
    .eq('id', invitationId);

  await writeTeamAudit(db, {
    organizationId: orgId,
    actorUserId: actorId,
    targetEmail: String(existing.email),
    action: 'invitation_resent',
    summary: `Convite reenviado para ${existing.email} (reenvio #${nextResent}).`,
    metadata: { invitation_id: invitationId, resent_count: nextResent },
  });

  return {
    status: 200,
    body: {
      ok: true,
      emailSent: emailResult.sent,
      emailDeliveryStatus: emailResult.deliveryStatus,
      acceptUrl: emailResult.sent ? undefined : acceptUrl,
    },
  };
}

export async function handleCancelInvitation(
  invitationId: string,
  body: unknown,
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const orgIdInput =
    body && typeof body === 'object' && 'organizationId' in body
      ? String((body as Record<string, unknown>).organizationId || '')
      : undefined;

  const auth = await verifyServerRequestAuth({
    headers: opts?.headers,
    requestedOrganizationId: orgIdInput,
    overrideMode: opts?.overrideAuthMode,
  });
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const db = getDb(opts);
  if (!db) {
    return { status: 503, body: { error: 'Serviço de convites indisponível.' } };
  }

  const orgId = auth.context.organizationId;
  const actorId = auth.context.authenticatedUserId;
  const isSuper =
    auth.context.authMode === 'supabase-auth'
      ? await checkIsSuperAdmin(actorId, auth.context.userJwt)
      : false;
  const actorPerms = await resolveUserEffectivePermissionsFromDb({
    db,
    organizationId: orgId,
    userId: actorId,
    isSuperAdmin: isSuper,
  });
  if (
    !actorPerms ||
    (!hasPermission(actorPerms, 'team', 'delete') &&
      !hasPermission(actorPerms, 'team', 'manage'))
  ) {
    return { status: 403, body: { error: 'Sem permissão para cancelar convites.' } };
  }

  const existingRes = await db
    .from('organization_invitations')
    .select('id, email, status')
    .eq('organization_id', orgId)
    .eq('id', invitationId)
    .maybeSingle();

  if (!existingRes.data) {
    return { status: 404, body: { error: 'Convite não encontrado nesta organização.' } };
  }
  const existing = existingRes.data as Record<string, unknown>;
  if (existing.status === 'accepted') {
    return { status: 409, body: { error: 'Convites já aceites não podem ser cancelados.' } };
  }

  await db
    .from('organization_invitations')
    .update({
      status: 'cancelled',
      cancelled_by: actorId,
      cancelled_at: new Date().toISOString(),
    })
    .eq('id', invitationId)
    .eq('organization_id', orgId);

  await writeTeamAudit(db, {
    organizationId: orgId,
    actorUserId: actorId,
    targetEmail: String(existing.email),
    action: 'invitation_cancelled',
    summary: `Convite cancelado para ${existing.email}.`,
    metadata: { invitation_id: invitationId },
  });

  return { status: 200, body: { ok: true } };
}

export async function handleValidateInvitationToken(
  token: string,
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const cleanToken = (token || '').trim();
  if (!cleanToken || cleanToken.length < 10) {
    const out: PublicInvitationValidation = {
      ok: false,
      status: 'invalid',
      error: 'Link de convite inválido ou incompleto.',
    };
    return { status: 400, body: out };
  }

  const db = getDb(opts);
  if (!db) {
    return {
      status: 503,
      body: { ok: false, status: 'invalid', error: 'Serviço de convites indisponível.' },
    };
  }

  const hash = sha256Hex(cleanToken);
  const res = await db
    .from('organization_invitations')
    .select('id, organization_id, email, full_name, role, status, expires_at, invited_by_name, message')
    .eq('token_hash', hash)
    .maybeSingle();

  if (!res.data) {
    return {
      status: 404,
      body: {
        ok: false,
        status: 'invalid',
        error: 'Este link de convite não existe ou foi substituído.',
      } satisfies PublicInvitationValidation,
    };
  }

  const inv = res.data as Record<string, unknown>;
  const rawStatus = String(inv.status || 'pending');
  const expiresAt = String(inv.expires_at || '');

  if (rawStatus === 'pending' && expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
    await db
      .from('organization_invitations')
      .update({ status: 'expired' })
      .eq('id', String(inv.id));
    return {
      status: 410,
      body: {
        ok: false,
        status: 'expired',
        error: 'Este convite expirou. Peça ao administrador para o reenviar.',
      } satisfies PublicInvitationValidation,
    };
  }

  if (rawStatus !== 'pending') {
    const st: PublicInvitationValidation['status'] =
      rawStatus === 'accepted'
        ? 'accepted'
        : rawStatus === 'expired'
          ? 'expired'
          : rawStatus === 'cancelled' || rawStatus === 'revoked'
            ? 'cancelled'
            : 'invalid';
    return {
      status: 410,
      body: {
        ok: false,
        status: st,
        error:
          st === 'accepted'
            ? 'Este convite já foi aceite anteriormente.'
            : st === 'cancelled'
              ? 'Este convite foi cancelado pelo administrador.'
              : 'Este convite não está mais válido.',
      } satisfies PublicInvitationValidation,
    };
  }

  const orgRes = await db
    .from('organizations')
    .select('name')
    .eq('id', String(inv.organization_id))
    .maybeSingle();
  const orgName = String((orgRes.data as Record<string, unknown> | null)?.name || 'ABIZMAR');
  const normalized = normalizeOrgRole(String(inv.role || 'collaborator'));
  const invRole: InvitableRoleCode = normalized === 'owner' ? 'admin' : normalized;

  return {
    status: 200,
    body: {
      ok: true,
      status: 'pending',
      organizationId: String(inv.organization_id),
      organizationName: orgName,
      email: String(inv.email),
      fullName: String(inv.full_name || inv.email),
      role: invRole,
      roleLabel: ROLE_LABELS[invRole],
      invitedByName: String(inv.invited_by_name || 'Administrador'),
      message: inv.message ? String(inv.message) : null,
      expiresAt,
    } satisfies PublicInvitationValidation,
  };
}

export async function handleAcceptInvitation(
  body: unknown,
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const schema = z.object({
    token: z.string().min(10),
    expectedOrganizationId: z.string().uuid().optional(),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, body: { ok: false, error: 'Token de convite inválido.' } };
  }

  const bearer = extractBearerToken(opts?.headers);
  const cfg = getSupabaseServerConfig();
  let userId = '';
  let userEmail = '';

  if (opts?.overrideAuthMode === 'isolated-test' && opts.dbOverride) {
    // Allow isolated unit tests to pass verified test user headers
    const hUid = opts.headers?.['x-test-user-id'];
    const hEmail = opts.headers?.['x-test-user-email'];
    userId = Array.isArray(hUid) ? hUid[0] || '' : hUid || '';
    userEmail = (Array.isArray(hEmail) ? hEmail[0] || '' : hEmail || '').toLowerCase();
    if (!userId || !userEmail) {
      return { status: 401, body: { ok: false, error: 'Autenticação necessária.' } };
    }
  } else {
    if (!bearer || !cfg) {
      return {
        status: 401,
        body: { ok: false, error: 'Inicie sessão ou crie conta antes de aceitar o convite.' },
      };
    }
    const authClient = createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await authClient.auth.getUser(bearer);
    if (error || !data?.user || !data.user.email) {
      return { status: 401, body: { ok: false, error: 'Sessão inválida ou expirada.' } };
    }
    userId = data.user.id;
    userEmail = data.user.email.toLowerCase();
  }

  const db = getDb(opts);
  if (!db) {
    return { status: 503, body: { ok: false, error: 'Serviço de convites indisponível.' } };
  }

  const hash = sha256Hex(parsed.data.token.trim());
  const invRes = await db
    .from('organization_invitations')
    .select('*')
    .eq('token_hash', hash)
    .maybeSingle();

  if (!invRes.data) {
    return { status: 404, body: { ok: false, status: 'invalid', error: 'Convite inválido ou inexistente.' } };
  }

  const inv = invRes.data as Record<string, unknown>;
  const invOrgId = String(inv.organization_id);

  if (parsed.data.expectedOrganizationId && parsed.data.expectedOrganizationId !== invOrgId) {
    return {
      status: 403,
      body: {
        ok: false,
        status: 'organization_mismatch',
        error: 'Este convite pertence a outra organização.',
      },
    };
  }

  const rawStatus = String(inv.status || 'pending');
  if (rawStatus === 'accepted') {
    return {
      status: 409,
      body: { ok: false, status: 'accepted', error: 'Este convite já foi aceite anteriormente.' },
    };
  }
  if (rawStatus === 'cancelled' || rawStatus === 'revoked') {
    return {
      status: 410,
      body: { ok: false, status: 'cancelled', error: 'Este convite foi cancelado pelo administrador.' },
    };
  }
  if (
    rawStatus === 'expired' ||
    (inv.expires_at && new Date(String(inv.expires_at)).getTime() <= Date.now())
  ) {
    await db
      .from('organization_invitations')
      .update({ status: 'expired' })
      .eq('id', String(inv.id));
    return {
      status: 410,
      body: { ok: false, status: 'expired', error: 'Este convite expirou. Solicite um reenvio.' },
    };
  }

  if (userEmail !== String(inv.email || '').toLowerCase()) {
    return {
      status: 403,
      body: {
        ok: false,
        status: 'email_mismatch',
        error: `Este convite foi enviado para ${inv.email}, mas iniciou sessão com ${userEmail}.`,
      },
    };
  }

  // Upsert organization membership
  const invRole = String(inv.role || 'collaborator');
  const memberPayload = {
    organization_id: invOrgId,
    user_id: userId,
    display_name: String(inv.full_name || userEmail.split('@')[0]),
    role: invRole,
    custom_role_id: inv.custom_role_id || null,
    status: 'active',
    invited_by: inv.invited_by || null,
    suspended_at: null,
    suspension_reason: null,
    removed_at: null,
  };

  const memRes = await db
    .from('organization_members')
    .upsert(memberPayload, { onConflict: 'organization_id,user_id' });
  if (memRes.error) {
    return { status: 500, body: { ok: false, error: memRes.error.message } };
  }

  // Apply granular permission overrides snapshot
  if (inv.permissions_json || inv.custom_role_id) {
    await db.from('member_permission_overrides').upsert(
      {
        organization_id: invOrgId,
        user_id: userId,
        custom_role_id: inv.custom_role_id || null,
        data_scope: inv.data_scope || 'own',
        permissions_json: inv.permissions_json || {},
        updated_by: inv.invited_by || null,
      },
      { onConflict: 'organization_id,user_id' },
    );
  }

  // Apply branch/department/team assignment if provided
  if (inv.branch_id || inv.department_id || inv.team_id) {
    await db.from('unit_member_assignments').insert({
      organization_id: invOrgId,
      user_id: userId,
      branch_id: inv.branch_id || null,
      department_id: inv.department_id || null,
      team_id: inv.team_id || null,
      unit_role:
        invRole === 'admin'
          ? 'org_admin'
          : invRole === 'manager' || invRole === 'supervisor'
            ? 'branch_manager'
            : 'collaborator',
      is_primary: true,
    });
  }

  // Update default org on profile if empty
  await db
    .from('profiles')
    .update({ default_organization_id: invOrgId })
    .eq('id', userId)
    .is('default_organization_id', null);

  // Mark invitation accepted atomically
  await db
    .from('organization_invitations')
    .update({
      status: 'accepted',
      accepted_by: userId,
      accepted_at: new Date().toISOString(),
    })
    .eq('id', String(inv.id))
    .eq('status', 'pending');

  await writeTeamAudit(db, {
    organizationId: invOrgId,
    actorUserId: userId,
    targetUserId: userId,
    targetEmail: userEmail,
    action: 'invitation_accepted',
    summary: `Convite aceite por ${userEmail} com função ${ROLE_LABELS[normalizeOrgRole(invRole)]}.`,
    metadata: { invitation_id: inv.id, role: invRole },
  });

  return {
    status: 200,
    body: {
      ok: true,
      status: 'accepted',
      organizationId: invOrgId,
      role: invRole,
    },
  };
}

export async function handleUpdateMember(
  targetUserId: string,
  body: unknown,
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const parsed = updateMemberSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, body: { error: parsed.error.issues[0]?.message || 'Dados inválidos.' } };
  }
  const input = parsed.data;
  const auth = await verifyServerRequestAuth({
    headers: opts?.headers,
    requestedOrganizationId: input.organizationId,
    overrideMode: opts?.overrideAuthMode,
  });
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const db = getDb(opts);
  if (!db) return { status: 503, body: { error: 'Serviço indisponível.' } };

  const orgId = auth.context.organizationId;
  const actorId = auth.context.authenticatedUserId;
  const isSuper =
    auth.context.authMode === 'supabase-auth'
      ? await checkIsSuperAdmin(actorId, auth.context.userJwt)
      : false;

  const actorPerms = await resolveUserEffectivePermissionsFromDb({
    db,
    organizationId: orgId,
    userId: actorId,
    isSuperAdmin: isSuper,
  });
  if (
    !actorPerms ||
    (!hasPermission(actorPerms, 'team', 'edit') &&
      !hasPermission(actorPerms, 'team', 'manage'))
  ) {
    return { status: 403, body: { error: 'Sem permissão para editar utilizadores.' } };
  }

  const targetRes = await db
    .from('organization_members')
    .select('*')
    .eq('organization_id', orgId)
    .eq('user_id', targetUserId)
    .maybeSingle();
  if (!targetRes.data) {
    return { status: 404, body: { error: 'Membro não encontrado nesta organização.' } };
  }
  const target = targetRes.data as Record<string, unknown>;
  const targetCurrentRole = normalizeOrgRole(String(target.role || 'collaborator'));

  if (targetCurrentRole === 'owner' && !isSuper && actorPerms.role !== 'owner') {
    return { status: 403, body: { error: 'Não pode alterar o proprietário da organização.' } };
  }

  if (input.role) {
    // Prevent self-promotion
    if (
      targetUserId === actorId &&
      ROLE_HIERARCHY_RANK[normalizeOrgRole(input.role)] > ROLE_HIERARCHY_RANK[actorPerms.role]
    ) {
      return {
        status: 403,
        body: { error: 'Não pode promover a sua própria conta para uma função superior.' },
      };
    }
    const check = canAssignRole(actorPerms, input.role);
    if (!check.allowed) {
      return { status: 403, body: { error: check.reason, code: 'ROLE_ESCALATION_BLOCKED' } };
    }
    await db
      .from('organization_members')
      .update({
        role: normalizeOrgRole(input.role),
        custom_role_id: input.customRoleId === undefined ? target.custom_role_id : input.customRoleId,
      })
      .eq('organization_id', orgId)
      .eq('user_id', targetUserId);
  }

  if (input.permissions) {
    const grant = canGrantPermissions(actorPerms, input.permissions as PermissionMatrix);
    if (!grant.allowed) {
      return {
        status: 403,
        body: {
          error: `Permissões acima do seu nível: ${grant.violations.slice(0, 4).join(', ')}.`,
          code: 'PERMISSION_ESCALATION_BLOCKED',
        },
      };
    }
  }

  if (input.permissions !== undefined || input.dataScope !== undefined || input.customRoleId !== undefined) {
    await db.from('member_permission_overrides').upsert(
      {
        organization_id: orgId,
        user_id: targetUserId,
        custom_role_id: input.customRoleId ?? target.custom_role_id ?? null,
        data_scope: input.dataScope || DEFAULT_ROLE_SCOPES[targetCurrentRole],
        permissions_json: input.permissions || {},
        updated_by: actorId,
      },
      { onConflict: 'organization_id,user_id' },
    );
  }

  if (
    input.branchId !== undefined ||
    input.departmentId !== undefined ||
    input.teamId !== undefined ||
    input.companyId !== undefined
  ) {
    await db
      .from('unit_member_assignments')
      .delete()
      .eq('organization_id', orgId)
      .eq('user_id', targetUserId)
      .eq('is_primary', true);

    if (input.branchId || input.departmentId || input.teamId || input.companyId) {
      await db.from('unit_member_assignments').insert({
        organization_id: orgId,
        user_id: targetUserId,
        company_id: input.companyId || null,
        branch_id: input.branchId || null,
        department_id: input.departmentId || null,
        team_id: input.teamId || null,
        unit_role:
          (input.role ? normalizeOrgRole(input.role) : targetCurrentRole) === 'admin'
            ? 'org_admin'
            : 'collaborator',
        is_primary: true,
      });
    }
  }

  await writeTeamAudit(db, {
    organizationId: orgId,
    actorUserId: actorId,
    targetUserId,
    action: input.permissions ? 'permissions_updated' : 'member_updated',
    summary: `Utilizador ${target.display_name || targetUserId} atualizado (função/permissões/unidade).`,
    metadata: {
      role: input.role,
      data_scope: input.dataScope,
      branch_id: input.branchId,
      department_id: input.departmentId,
      team_id: input.teamId,
    },
  });

  return { status: 200, body: { ok: true } };
}

export async function handleUpdateMemberStatus(
  targetUserId: string,
  body: unknown,
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const parsed = memberStatusSchema.safeParse(body);
  if (!parsed.success) return { status: 400, body: { error: 'Estado inválido.' } };

  const input = parsed.data;
  const auth = await verifyServerRequestAuth({
    headers: opts?.headers,
    requestedOrganizationId: input.organizationId,
    overrideMode: opts?.overrideAuthMode,
  });
  if (!auth.ok) return { status: auth.status, body: { error: auth.error, code: auth.code } };

  const db = getDb(opts);
  if (!db) return { status: 503, body: { error: 'Serviço indisponível.' } };

  const orgId = auth.context.organizationId;
  const actorId = auth.context.authenticatedUserId;
  const isSuper =
    auth.context.authMode === 'supabase-auth'
      ? await checkIsSuperAdmin(actorId, auth.context.userJwt)
      : false;
  const actorPerms = await resolveUserEffectivePermissionsFromDb({
    db,
    organizationId: orgId,
    userId: actorId,
    isSuperAdmin: isSuper,
  });
  if (!actorPerms || !hasPermission(actorPerms, 'team', 'manage')) {
    return { status: 403, body: { error: 'Sem permissão para suspender ou reativar membros.' } };
  }

  if (targetUserId === actorId && input.status === 'suspended') {
    return { status: 400, body: { error: 'Não pode suspender a sua própria conta.' } };
  }

  const targetRes = await db
    .from('organization_members')
    .select('role, display_name')
    .eq('organization_id', orgId)
    .eq('user_id', targetUserId)
    .maybeSingle();
  if (!targetRes.data) return { status: 404, body: { error: 'Membro não encontrado.' } };
  if (String((targetRes.data as Record<string, unknown>).role) === 'owner') {
    return { status: 403, body: { error: 'Não é possível suspender o proprietário.' } };
  }

  await db
    .from('organization_members')
    .update({
      status: input.status,
      suspended_at: input.status === 'suspended' ? new Date().toISOString() : null,
      suspension_reason: input.status === 'suspended' ? input.reason || null : null,
    })
    .eq('organization_id', orgId)
    .eq('user_id', targetUserId);

  await writeTeamAudit(db, {
    organizationId: orgId,
    actorUserId: actorId,
    targetUserId,
    action: input.status === 'suspended' ? 'member_suspended' : 'member_reactivated',
    summary:
      input.status === 'suspended'
        ? `Acesso suspenso para ${(targetRes.data as Record<string, unknown>).display_name}.`
        : `Acesso reativado para ${(targetRes.data as Record<string, unknown>).display_name}.`,
    metadata: { reason: input.reason || null },
  });

  return { status: 200, body: { ok: true } };
}

export async function handleRemoveMember(
  targetUserId: string,
  organizationId: string | undefined,
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const auth = await verifyServerRequestAuth({
    headers: opts?.headers,
    requestedOrganizationId: organizationId,
    overrideMode: opts?.overrideAuthMode,
  });
  if (!auth.ok) return { status: auth.status, body: { error: auth.error, code: auth.code } };

  const db = getDb(opts);
  if (!db) return { status: 503, body: { error: 'Serviço indisponível.' } };

  const orgId = auth.context.organizationId;
  const actorId = auth.context.authenticatedUserId;
  const isSuper =
    auth.context.authMode === 'supabase-auth'
      ? await checkIsSuperAdmin(actorId, auth.context.userJwt)
      : false;
  const actorPerms = await resolveUserEffectivePermissionsFromDb({
    db,
    organizationId: orgId,
    userId: actorId,
    isSuperAdmin: isSuper,
  });
  if (
    !actorPerms ||
    (!hasPermission(actorPerms, 'team', 'delete') &&
      !hasPermission(actorPerms, 'team', 'manage'))
  ) {
    return { status: 403, body: { error: 'Sem permissão para remover membros.' } };
  }
  if (targetUserId === actorId) {
    return { status: 400, body: { error: 'Não pode remover a sua própria conta.' } };
  }

  const targetRes = await db
    .from('organization_members')
    .select('role, display_name')
    .eq('organization_id', orgId)
    .eq('user_id', targetUserId)
    .maybeSingle();
  if (!targetRes.data) return { status: 404, body: { error: 'Membro não encontrado.' } };
  if (String((targetRes.data as Record<string, unknown>).role) === 'owner') {
    return { status: 403, body: { error: 'Não é possível remover o proprietário da organização.' } };
  }

  // Preserves global auth.users account and historical CRM records!
  await db
    .from('organization_members')
    .delete()
    .eq('organization_id', orgId)
    .eq('user_id', targetUserId);
  await db
    .from('member_permission_overrides')
    .delete()
    .eq('organization_id', orgId)
    .eq('user_id', targetUserId);

  await writeTeamAudit(db, {
    organizationId: orgId,
    actorUserId: actorId,
    targetUserId,
    action: 'member_removed',
    summary: `Utilizador ${(targetRes.data as Record<string, unknown>).display_name} removido da organização (conta global e histórico preservados).`,
  });

  return { status: 200, body: { ok: true } };
}

export async function handleUpsertCustomRole(
  roleId: string | null,
  body: unknown,
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const parsed = customRoleSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, body: { error: parsed.error.issues[0]?.message || 'Dados inválidos.' } };
  }
  const input = parsed.data;
  const auth = await verifyServerRequestAuth({
    headers: opts?.headers,
    requestedOrganizationId: input.organizationId,
    overrideMode: opts?.overrideAuthMode,
  });
  if (!auth.ok) return { status: auth.status, body: { error: auth.error, code: auth.code } };

  const db = getDb(opts);
  if (!db) return { status: 503, body: { error: 'Serviço indisponível.' } };

  const orgId = auth.context.organizationId;
  const actorId = auth.context.authenticatedUserId;
  const isSuper =
    auth.context.authMode === 'supabase-auth'
      ? await checkIsSuperAdmin(actorId, auth.context.userJwt)
      : false;
  const actorPerms = await resolveUserEffectivePermissionsFromDb({
    db,
    organizationId: orgId,
    userId: actorId,
    isSuperAdmin: isSuper,
  });
  if (!actorPerms || !hasPermission(actorPerms, 'team', 'manage')) {
    return { status: 403, body: { error: 'Sem permissão para criar ou editar funções.' } };
  }

  const slug = slugifyRoleName(input.slug || input.name);
  if (slug === 'superadmin' || slug === 'super_admin' || slug === 'owner') {
    return { status: 403, body: { error: 'Nome de função reservado pelo sistema.' } };
  }

  const grant = canGrantPermissions(actorPerms, input.permissions as PermissionMatrix);
  if (!grant.allowed) {
    return {
      status: 403,
      body: {
        error: `Não pode criar função com permissões superiores às suas: ${grant.violations.slice(0, 4).join(', ')}.`,
      },
    };
  }

  const payload = {
    organization_id: orgId,
    slug,
    name: input.name,
    description: input.description || '',
    base_role: input.baseRole,
    data_scope: input.dataScope,
    permissions_json: input.permissions,
    created_by: actorId,
  };

  const res = roleId
    ? await db
        .from('organization_roles')
        .update(payload)
        .eq('id', roleId)
        .eq('organization_id', orgId)
        .select('*')
        .single()
    : await db.from('organization_roles').insert(payload).select('*').single();

  if (res.error || !res.data) {
    return { status: 400, body: { error: res.error?.message || 'Erro ao guardar função.' } };
  }

  const saved = mapCustomRoleRow(res.data as Record<string, unknown>);
  await writeTeamAudit(db, {
    organizationId: orgId,
    actorUserId: actorId,
    action: roleId ? 'custom_role_updated' : 'custom_role_created',
    summary: `Função personalizada "${saved.name}" ${roleId ? 'atualizada' : 'criada'}.`,
    metadata: { role_id: saved.id, base_role: saved.baseRole, data_scope: saved.dataScope },
  });

  return { status: roleId ? 200 : 201, body: { ok: true, role: saved } };
}

export async function handleDeleteCustomRole(
  roleId: string,
  organizationId: string | undefined,
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const auth = await verifyServerRequestAuth({
    headers: opts?.headers,
    requestedOrganizationId: organizationId,
    overrideMode: opts?.overrideAuthMode,
  });
  if (!auth.ok) return { status: auth.status, body: { error: auth.error, code: auth.code } };

  const db = getDb(opts);
  if (!db) return { status: 503, body: { error: 'Serviço indisponível.' } };

  const orgId = auth.context.organizationId;
  const actorId = auth.context.authenticatedUserId;
  const isSuper =
    auth.context.authMode === 'supabase-auth'
      ? await checkIsSuperAdmin(actorId, auth.context.userJwt)
      : false;
  const actorPerms = await resolveUserEffectivePermissionsFromDb({
    db,
    organizationId: orgId,
    userId: actorId,
    isSuperAdmin: isSuper,
  });
  if (!actorPerms || !hasPermission(actorPerms, 'team', 'manage')) {
    return { status: 403, body: { error: 'Sem permissão para eliminar funções.' } };
  }

  await db.from('organization_roles').delete().eq('id', roleId).eq('organization_id', orgId);
  await writeTeamAudit(db, {
    organizationId: orgId,
    actorUserId: actorId,
    action: 'custom_role_deleted',
    summary: `Função personalizada (${roleId}) eliminada.`,
  });

  return { status: 200, body: { ok: true } };
}

export async function handleCreatePermissionTemplate(
  body: unknown,
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const parsed = templateSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, body: { error: parsed.error.issues[0]?.message || 'Dados inválidos.' } };
  }
  const input = parsed.data;
  const auth = await verifyServerRequestAuth({
    headers: opts?.headers,
    requestedOrganizationId: input.organizationId,
    overrideMode: opts?.overrideAuthMode,
  });
  if (!auth.ok) return { status: auth.status, body: { error: auth.error, code: auth.code } };

  const db = getDb(opts);
  if (!db) return { status: 503, body: { error: 'Serviço indisponível.' } };

  const orgId = auth.context.organizationId;
  const actorId = auth.context.authenticatedUserId;
  const isSuper =
    auth.context.authMode === 'supabase-auth'
      ? await checkIsSuperAdmin(actorId, auth.context.userJwt)
      : false;
  const actorPerms = await resolveUserEffectivePermissionsFromDb({
    db,
    organizationId: orgId,
    userId: actorId,
    isSuperAdmin: isSuper,
  });
  if (!actorPerms || !hasPermission(actorPerms, 'team', 'manage')) {
    return { status: 403, body: { error: 'Sem permissão para criar modelos de permissões.' } };
  }

  const grant = canGrantPermissions(actorPerms, input.permissions as PermissionMatrix);
  if (!grant.allowed) {
    return { status: 403, body: { error: 'Não pode guardar permissões superiores às suas.' } };
  }

  const res = await db
    .from('permission_templates')
    .insert({
      organization_id: orgId,
      name: input.name,
      description: input.description || '',
      data_scope: input.dataScope,
      permissions_json: input.permissions,
      created_by: actorId,
    })
    .select('*')
    .single();
  if (res.error || !res.data) {
    return { status: 400, body: { error: res.error?.message || 'Erro ao guardar modelo.' } };
  }

  return {
    status: 201,
    body: { ok: true, template: mapTemplateRow(res.data as Record<string, unknown>) },
  };
}

export async function handleDeletePermissionTemplate(
  templateId: string,
  organizationId: string | undefined,
  opts?: TeamRouterOptions,
): Promise<ApiResponseShape> {
  const auth = await verifyServerRequestAuth({
    headers: opts?.headers,
    requestedOrganizationId: organizationId,
    overrideMode: opts?.overrideAuthMode,
  });
  if (!auth.ok) return { status: auth.status, body: { error: auth.error, code: auth.code } };

  const db = getDb(opts);
  if (!db) return { status: 503, body: { error: 'Serviço indisponível.' } };

  const orgId = auth.context.organizationId;
  const actorId = auth.context.authenticatedUserId;
  const isSuper =
    auth.context.authMode === 'supabase-auth'
      ? await checkIsSuperAdmin(actorId, auth.context.userJwt)
      : false;
  const actorPerms = await resolveUserEffectivePermissionsFromDb({
    db,
    organizationId: orgId,
    userId: actorId,
    isSuperAdmin: isSuper,
  });
  if (!actorPerms || !hasPermission(actorPerms, 'team', 'manage')) {
    return { status: 403, body: { error: 'Sem permissão para eliminar modelos.' } };
  }

  await db
    .from('permission_templates')
    .delete()
    .eq('id', templateId)
    .eq('organization_id', orgId);
  return { status: 200, body: { ok: true } };
}
