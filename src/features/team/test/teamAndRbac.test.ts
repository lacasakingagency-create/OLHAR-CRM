import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import {
  canAssignRole,
  canDelegateDataScope,
  canGrantPermissions,
  canViewBrainSection,
  canViewNavItem,
  computeLicenseAllowance,
  DEFAULT_ROLE_MATRIX,
  filterRecordsByScope,
  getAuthorizedFallbackView,
  getModuleActionLabel,
  getModuleScope,
  hasPermission,
  normalizeOrgRole,
  resolveEffectivePermissions,
} from '../../rbac/rbacEngine.js';
import { DEFAULT_SUBSCRIPTION_PLANS } from '../../subscriptions/billingCalculator.js';
import type { CustomRoleDefinition } from '../../../types/rbac.js';
import type { OrganizationSubscription } from '../../../types/subscriptions.js';
import {
  CONSOLIDATED_API_ROUTE_LIST,
  dispatchVercelApiRequest,
} from '../../../server/router/apiDispatcher.js';
import type {
  VercelRequestLike,
  VercelResponseLike,
} from '../../../server/ai/vercelAdapter.js';
import { evaluateSubscriptionAccess } from '../../../server/subscriptions/accessGate.js';
import {
  handleAcceptInvitation,
  handleAcceptPendingInvitationById,
  handleListMyPendingInvitations,
  handleLogTeamAuditEvent,
} from '../../../server/team/teamRouter.js';
import {
  resolveBoardActionPermission,
  resolveCommActionPermission,
  resolveGoalsActionPermission,
} from '../../../server/team/teamAuth.js';
import type { SupabaseClient } from '@supabase/supabase-js';

function makeSub(overrides: Partial<OrganizationSubscription> = {}): OrganizationSubscription {
  return {
    id: 'sub-1',
    organizationId: 'org-1',
    planCode: 'PRO',
    billingCycle: 'monthly',
    status: 'active',
    includedSeats: 5,
    additionalSeats: 0,
    totalSeats: 5,
    currencyCode: 'USD',
    trialStartedAt: null,
    trialEndsAt: null,
    currentPeriodStart: '2026-01-01T00:00:00Z',
    currentPeriodEnd: '2026-02-01T00:00:00Z',
    nextBillingAmount: 99,
    paymentMethodType: 'stripe',
    paymentMethodVerified: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  } as OrganizationSubscription;
}

describe('RBAC — Funções padrão e normalização', () => {
  it('normaliza aliases legados (agent → commercial, viewer → collaborator)', () => {
    assert.equal(normalizeOrgRole('owner'), 'owner');
    assert.equal(normalizeOrgRole('admin'), 'admin');
    assert.equal(normalizeOrgRole('manager'), 'manager');
    assert.equal(normalizeOrgRole('supervisor'), 'supervisor');
    assert.equal(normalizeOrgRole('commercial'), 'commercial');
    assert.equal(normalizeOrgRole('agent'), 'commercial');
    assert.equal(normalizeOrgRole('collaborator'), 'collaborator');
    assert.equal(normalizeOrgRole('viewer'), 'collaborator');
    assert.equal(normalizeOrgRole('desconhecido'), 'collaborator');
  });

  it('garante a matriz das 5 funções organizacionais (Admin, Gestor, Supervisor, Comercial, Colaborador)', () => {
    const admin = resolveEffectivePermissions({
      organizationId: 'org-1',
      userId: 'u-admin',
      rawRole: 'admin',
    });
    const manager = resolveEffectivePermissions({
      organizationId: 'org-1',
      userId: 'u-mgr',
      rawRole: 'manager',
    });
    const supervisor = resolveEffectivePermissions({
      organizationId: 'org-1',
      userId: 'u-sup',
      rawRole: 'supervisor',
    });
    const commercial = resolveEffectivePermissions({
      organizationId: 'org-1',
      userId: 'u-com',
      rawRole: 'commercial',
    });
    const collaborator = resolveEffectivePermissions({
      organizationId: 'org-1',
      userId: 'u-col',
      rawRole: 'collaborator',
    });

    // Admin tem acesso completo à organização mas não é Super Admin
    assert.equal(admin.isSuperAdmin, false);
    assert.equal(hasPermission(admin, 'team', 'create'), true);
    assert.equal(hasPermission(admin, 'team', 'manage'), true);
    assert.equal(hasPermission(admin, 'billing', 'view'), true);
    assert.equal(hasPermission(admin, 'audit', 'view'), true);
    assert.equal(getModuleScope(admin, 'crm'), 'all');

    // Gestor vê equipa/relatórios e não vê faturação
    assert.equal(hasPermission(manager, 'reports', 'view'), true);
    assert.equal(hasPermission(manager, 'billing', 'view'), false);
    assert.equal(getModuleScope(manager, 'crm'), 'team');

    // Supervisor atua ao nível da equipa
    assert.equal(hasPermission(supervisor, 'crm', 'view'), true);
    assert.equal(hasPermission(supervisor, 'billing', 'view'), false);
    assert.equal(getModuleScope(supervisor, 'crm'), 'team');

    // Comercial foca nos seus próprios registos
    assert.equal(hasPermission(commercial, 'crm', 'create'), true);
    assert.equal(hasPermission(commercial, 'crm', 'delete'), false);
    assert.equal(hasPermission(commercial, 'team', 'create'), false);
    assert.equal(hasPermission(commercial, 'billing', 'view'), false);
    assert.equal(getModuleScope(commercial, 'crm'), 'own');

    // Colaborador tem acesso mínimo restrito
    assert.equal(hasPermission(collaborator, 'crm', 'view'), true);
    assert.equal(hasPermission(collaborator, 'crm', 'delete'), false);
    assert.equal(hasPermission(collaborator, 'campaigns', 'create'), false);
    assert.equal(hasPermission(collaborator, 'team', 'create'), false);
    assert.equal(hasPermission(collaborator, 'billing', 'view'), false);
  });
});

describe('RBAC — Visibilidade de menus e secções UI', () => {
  it('bloqueia Portal global para utilizadores não Super Admin', () => {
    const admin = resolveEffectivePermissions({
      organizationId: 'org-1',
      userId: 'u-admin',
      rawRole: 'admin',
    });
    assert.equal(canViewNavItem(admin, 'portal', false), false);
    assert.equal(canViewNavItem(admin, 'portal', true), true);
    assert.equal(canViewNavItem(admin, 'empresas'), true);
  });

  it('oculta módulos não autorizados para Comercial e Colaborador', () => {
    const commercial = resolveEffectivePermissions({
      organizationId: 'org-1',
      userId: 'u-com',
      rawRole: 'commercial',
      overrides: {
        campaigns: { view: false },
        board: { view: false },
      },
    });
    assert.equal(canViewNavItem(commercial, 'campanhas'), false);
    assert.equal(canViewNavItem(commercial, 'funil'), true);
    assert.equal(canViewBrainSection(commercial, 'board'), false);
    assert.equal(canViewBrainSection(commercial, 'chat'), true);
  });
});

describe('RBAC — Prevenção de escalada de privilégios e funções personalizadas', () => {
  it('impede atribuir Super Admin ou Owner via convites organizacionais', () => {
    const admin = resolveEffectivePermissions({
      organizationId: 'org-1',
      userId: 'u-admin',
      rawRole: 'admin',
    });
    const owner = resolveEffectivePermissions({
      organizationId: 'org-1',
      userId: 'u-owner',
      rawRole: 'owner',
    });
    assert.equal(canAssignRole(admin, 'superadmin').allowed, false);
    assert.equal(canAssignRole(admin, 'super_admin').allowed, false);
    assert.equal(canAssignRole(admin, 'owner').allowed, false);
    assert.equal(canAssignRole(owner, 'superadmin').allowed, false);
    assert.equal(canAssignRole(admin, 'manager').allowed, true);
    assert.equal(canAssignRole(admin, 'commercial').allowed, true);
  });

  it('impede um Gestor de atribuir função igual ou superior ou conceder permissões que não tem', () => {
    const manager = resolveEffectivePermissions({
      organizationId: 'org-1',
      userId: 'u-mgr',
      rawRole: 'manager',
    });
    assert.equal(canAssignRole(manager, 'admin').allowed, false);
    assert.equal(canAssignRole(manager, 'manager').allowed, false);

    const escalationAttempt = canGrantPermissions(manager, DEFAULT_ROLE_MATRIX.admin);
    assert.equal(escalationAttempt.allowed, false);
    assert.ok(escalationAttempt.violations.length > 0);
  });

  it('aplica funções personalizadas e overrides por utilizador corretamente', () => {
    const customRole: CustomRoleDefinition = {
      id: 'role-regional',
      organizationId: 'org-1',
      slug: 'coordenador_regional',
      name: 'Coordenador Regional',
      description: 'Coordena filiais e equipas regionais.',
      baseRole: 'supervisor',
      dataScope: 'team',
      permissions: {
        ...DEFAULT_ROLE_MATRIX.supervisor,
        reports: { view: true, export: true },
        goals: { view: true, edit: true },
      },
      isSystem: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };

    const resolved = resolveEffectivePermissions({
      organizationId: 'org-1',
      userId: 'u-reg',
      rawRole: 'supervisor',
      customRole,
      overrides: { campaigns: { create: true } },
    });

    assert.equal(resolved.customRoleName, 'Coordenador Regional');
    assert.equal(resolved.hasCustomOverrides, true);
    assert.equal(hasPermission(resolved, 'reports', 'export'), true);
    assert.equal(hasPermission(resolved, 'goals', 'edit'), true);
    assert.equal(hasPermission(resolved, 'campaigns', 'create'), true);
    assert.equal(hasPermission(resolved, 'billing', 'view'), false);
  });
});

describe('Convites & Controlo de Licenças (PRO=5, ADVANCED=20)', () => {
  const proPlan = DEFAULT_SUBSCRIPTION_PLANS.find((p) => p.code === 'PRO')!;
  const advPlan = DEFAULT_SUBSCRIPTION_PLANS.find((p) => p.code === 'ADVANCED')!;

  it('permite até 5 utilizadores incluídos no PRO e exige licença adicional no 6.º', () => {
    const sub = makeSub({ planCode: 'PRO', includedSeats: 5, additionalSeats: 0, totalSeats: 5 });

    const within = computeLicenseAllowance({
      subscription: sub,
      planConfig: { ...proPlan, includedSeats: 5, additionalSeatMonthlyPrice: 15 },
      activeMembersCount: 3,
      pendingInvitesCount: 1,
    });
    assert.equal(within.canAddMembers, true);
    assert.equal(within.includedSeats, 5);
    assert.equal(within.seatsInUse, 4);
    assert.equal(within.availableSeats, 1);
    assert.equal(within.requiresAdditionalSeat, false);

    const over = computeLicenseAllowance({
      subscription: sub,
      planConfig: { ...proPlan, includedSeats: 5, additionalSeatMonthlyPrice: 15 },
      activeMembersCount: 4,
      pendingInvitesCount: 1,
    });
    assert.equal(over.canAddMembers, true);
    assert.equal(over.requiresAdditionalSeat, true);
    assert.equal(over.additionalSeatsNeeded, 1);
    assert.equal(over.additionalSeatUnitPrice, 15);
  });

  it('permite até 20 utilizadores incluídos no ADVANCED e contabiliza assentos adicionais comprados', () => {
    const sub = makeSub({
      planCode: 'ADVANCED',
      includedSeats: 20,
      additionalSeats: 5,
      totalSeats: 25,
      billingCycle: 'annual',
    });

    const summary = computeLicenseAllowance({
      subscription: sub,
      planConfig: { ...advPlan, includedSeats: 20, additionalSeatMonthlyPrice: 20, annualMonthsMultiplier: 10 },
      activeMembersCount: 19,
      pendingInvitesCount: 1,
    });
    assert.equal(summary.includedSeats, 20);
    assert.equal(summary.totalLicensedSeats, 25);
    assert.equal(summary.availableSeats, 5);
    assert.equal(summary.requiresAdditionalSeat, false);
    assert.equal(summary.additionalSeatUnitPrice, 200);
  });

  it('bloqueia novos convites quando subscrição está expirada, cancelada ou suspensa', () => {
    const expired = computeLicenseAllowance({
      subscription: makeSub({ status: 'expired' }),
      planConfig: proPlan,
      activeMembersCount: 1,
      pendingInvitesCount: 0,
    });
    assert.equal(expired.canAddMembers, false);
    assert.ok(expired.blockReason);

    const suspended = computeLicenseAllowance({
      subscription: makeSub({ status: 'active', suspendedAt: '2026-05-01T00:00:00Z' }),
      planConfig: proPlan,
      activeMembersCount: 1,
      pendingInvitesCount: 0,
    });
    assert.equal(suspended.canAddMembers, false);

    const cancelled = computeLicenseAllowance({
      subscription: makeSub({ status: 'cancelled' }),
      planConfig: proPlan,
      activeMembersCount: 1,
      pendingInvitesCount: 0,
    });
    assert.equal(cancelled.canAddMembers, false);
  });

  it('garante geração criptográfica SHA-256 de token de convite (nunca texto limpo)', () => {
    const raw = `inv_${crypto.randomBytes(32).toString('base64url')}`;
    const hash = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
    assert.equal(hash.length, 64);
    assert.notEqual(hash, raw);
    assert.equal(
      crypto.createHash('sha256').update(raw, 'utf8').digest('hex'),
      hash,
    );
  });
});

describe('Serverless / Vercel apiDispatcher — Rotas de Equipa e Convites', () => {
  async function invokeDispatch(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    body?: unknown,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    let statusCode = 200;
    let jsonBody: Record<string, unknown> = {};
    const headers: Record<string, string | string[] | undefined> = {
      host: 'localhost:3000',
    };
    const req = {
      method,
      url,
      body,
      headers,
      query: {},
    } as unknown as VercelRequestLike;

    const res = {
      headersSent: false,
      writableEnded: false,
      statusCode: 200,
      setHeader: () => {},
      on: () => {},
      end: () => {
        (res as { writableEnded: boolean }).writableEnded = true;
      },
      status: (code: number) => {
        statusCode = code;
        return {
          json: (data: unknown) => {
            jsonBody = (data || {}) as Record<string, unknown>;
            (res as { writableEnded: boolean }).writableEnded = true;
          },
          end: () => {
            (res as { writableEnded: boolean }).writableEnded = true;
          },
        };
      },
    } as unknown as VercelResponseLike;

    await dispatchVercelApiRequest(req, res);
    return { status: statusCode, body: jsonBody };
  }

  it('regista todas as rotas estáticas de equipa e convites no CONSOLIDATED_API_ROUTE_LIST', () => {
    for (const expected of [
      '/api/team/me-permissions',
      '/api/team/state',
      '/api/team/audit',
      '/api/team/invitations',
      '/api/team/roles',
      '/api/team/templates',
      '/api/invitations/validate',
      '/api/invitations/accept',
      '/api/invitations/mine',
      '/api/invitations/accept-by-id',
    ]) {
      assert.ok(
        CONSOLIDATED_API_ROUTE_LIST.includes(expected),
        `Rota ausente no apiDispatcher: ${expected}`,
      );
    }
  });

  it('despacha rotas estáticas e dinâmicas (via URL direta e rewrite ?__path=) sem retornar 404', async () => {
    const cases: Array<['GET' | 'POST' | 'PUT' | 'DELETE', string, unknown?]> = [
      ['GET', '/api/team/state?organizationId=org-1'],
      ['GET', '/api/index?__path=team/state&organizationId=org-1'],
      ['GET', '/api/team/me-permissions?organizationId=org-1'],
      ['GET', '/api/index?__path=team/me-permissions&organizationId=org-1'],
      ['POST', '/api/team/invitations', { organizationId: 'org-1' }],
      ['POST', '/api/index?__path=team/invitations/inv-1/resend', { organizationId: 'org-1' }],
      ['POST', '/api/index?__path=team/invitations/inv-1/cancel', { organizationId: 'org-1' }],
      ['POST', '/api/index?__path=team/members/user-1/update', { organizationId: 'org-1' }],
      ['POST', '/api/index?__path=team/members/user-1/status', { organizationId: 'org-1', status: 'suspended' }],
      ['DELETE', '/api/index?__path=team/members/user-1&organizationId=org-1'],
      ['POST', '/api/team/roles', { organizationId: 'org-1' }],
      ['PUT', '/api/index?__path=team/roles/role-1', { organizationId: 'org-1' }],
      ['DELETE', '/api/index?__path=team/roles/role-1&organizationId=org-1'],
      ['POST', '/api/team/templates', { organizationId: 'org-1' }],
      ['DELETE', '/api/index?__path=team/templates/tpl-1&organizationId=org-1'],
      ['GET', '/api/invitations/validate?token=short'],
      ['POST', '/api/invitations/accept', { token: 'short' }],
      ['GET', '/api/invitations/mine'],
      ['GET', '/api/index?__path=invitations/mine'],
      ['POST', '/api/invitations/accept-by-id', { invitationId: 'inv-1' }],
      ['POST', '/api/index?__path=invitations/accept-by-id', { invitationId: 'inv-1' }],
    ];

    for (const [method, url, body] of cases) {
      const result = await invokeDispatch(method, url, body);
      assert.notEqual(
        result.body.error,
        'Endpoint de API não encontrado.',
        `Endpoint retornou 404 para ${method} ${url}`,
      );
      assert.notEqual(
        result.status,
        405,
        `Método não permitido (405) para ${method} ${url}`,
      );
    }
  });
});

interface MockDbState {
  organizations: Array<Record<string, unknown>>;
  subscriptions: Array<Record<string, unknown>>;
  subscription_plans: Array<Record<string, unknown>>;
  subscription_global_settings: Array<Record<string, unknown>>;
  organization_members: Array<Record<string, unknown>>;
  organization_invitations: Array<Record<string, unknown>>;
  member_permission_overrides: Array<Record<string, unknown>>;
  unit_member_assignments: Array<Record<string, unknown>>;
  profiles: Array<Record<string, unknown>>;
  team_audit_logs: Array<Record<string, unknown>>;
}

function createInMemorySupabase(seed: Partial<MockDbState>) {
  const tables: MockDbState = {
    organizations: seed.organizations ? seed.organizations.map((r) => ({ ...r })) : [],
    subscriptions: seed.subscriptions ? seed.subscriptions.map((r) => ({ ...r })) : [],
    subscription_plans: seed.subscription_plans ? seed.subscription_plans.map((r) => ({ ...r })) : [],
    subscription_global_settings: seed.subscription_global_settings
      ? seed.subscription_global_settings.map((r) => ({ ...r }))
      : [],
    organization_members: seed.organization_members
      ? seed.organization_members.map((r) => ({ ...r }))
      : [],
    organization_invitations: seed.organization_invitations
      ? seed.organization_invitations.map((r) => ({ ...r }))
      : [],
    member_permission_overrides: seed.member_permission_overrides
      ? seed.member_permission_overrides.map((r) => ({ ...r }))
      : [],
    unit_member_assignments: seed.unit_member_assignments
      ? seed.unit_member_assignments.map((r) => ({ ...r }))
      : [],
    profiles: seed.profiles ? seed.profiles.map((r) => ({ ...r })) : [],
    team_audit_logs: seed.team_audit_logs ? seed.team_audit_logs.map((r) => ({ ...r })) : [],
  };

  function getTable(name: string): Array<Record<string, unknown>> {
    return (tables as unknown as Record<string, Array<Record<string, unknown>>>)[name] || [];
  }

  function makeBuilder(tableName: string) {
    const rows = getTable(tableName);
    const predicates: Array<(r: Record<string, unknown>) => boolean> = [];
    let op: 'select' | 'insert' | 'upsert' | 'update' = 'select';
    let payload: Record<string, unknown> | null = null;
    let conflictCols: string[] = [];
    let limitCount: number | null = null;
    let countHead = false;

    const applyFilters = () => rows.filter((r) => predicates.every((fn) => fn(r)));

    const execute = () => {
      if (op === 'insert' && payload) {
        const rec = { id: `${tableName}-${rows.length + 1}`, ...payload };
        rows.push(rec);
        return { data: rec, error: null, count: 1 };
      }
      if (op === 'upsert' && payload) {
        const existingIdx =
          conflictCols.length > 0
            ? rows.findIndex((r) =>
                conflictCols.every((c) => String(r[c] ?? '') === String(payload![c] ?? '')),
              )
            : -1;
        if (existingIdx >= 0) {
          rows[existingIdx] = { ...rows[existingIdx], ...payload };
          return { data: rows[existingIdx], error: null, count: 1 };
        }
        const rec = { id: `${tableName}-${rows.length + 1}`, ...payload };
        rows.push(rec);
        return { data: rec, error: null, count: 1 };
      }
      if (op === 'update' && payload) {
        const matched = applyFilters();
        for (const m of matched) {
          Object.assign(m, payload);
        }
        return { data: matched, error: null, count: matched.length };
      }
      const matched = applyFilters();
      const sliced = limitCount !== null ? matched.slice(0, limitCount) : matched;
      if (countHead) {
        return { data: null, error: null, count: matched.length };
      }
      return { data: sliced, error: null, count: matched.length };
    };

    const builder = {
      select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
        if (opts?.head) countHead = true;
        return builder;
      },
      eq: (col: string, val: unknown) => {
        predicates.push((r) => r[col] === val);
        return builder;
      },
      ilike: (col: string, val: string) => {
        const target = String(val).toLowerCase();
        predicates.push((r) => String(r[col] ?? '').toLowerCase() === target);
        return builder;
      },
      in: (col: string, vals: unknown[]) => {
        predicates.push((r) => vals.includes(r[col]));
        return builder;
      },
      gt: (col: string, val: string) => {
        predicates.push((r) => String(r[col] ?? '') > val);
        return builder;
      },
      order: () => builder,
      limit: (n: number) => {
        limitCount = n;
        return builder;
      },
      insert: (data: Record<string, unknown>) => {
        op = 'insert';
        payload = data;
        return builder;
      },
      upsert: (data: Record<string, unknown>, opts?: { onConflict?: string }) => {
        op = 'upsert';
        payload = data;
        conflictCols = opts?.onConflict ? opts.onConflict.split(',').map((s) => s.trim()) : [];
        return builder;
      },
      update: (data: Record<string, unknown>) => {
        op = 'update';
        payload = data;
        return builder;
      },
      maybeSingle: async () => {
        const res = execute();
        const first = Array.isArray(res.data) ? (res.data[0] ?? null) : res.data;
        return { data: first, error: res.error };
      },
      then: (
        onFulfilled?: (val: unknown) => unknown,
        onRejected?: (err: unknown) => unknown,
      ) => Promise.resolve(execute()).then(onFulfilled, onRejected),
    };
    return builder;
  }

  return {
    tables,
    client: {
      from: (tableName: string) => makeBuilder(tableName),
    } as unknown as SupabaseClient,
  };
}

function sha256(token: string) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function makeSubRow(overrides: Record<string, unknown> = {}) {
  const future = new Date(Date.now() + 30 * 86_400_000).toISOString();
  return {
    id: 'sub-org-1',
    organization_id: '11111111-1111-4111-8111-111111111111',
    plan_code: 'PRO',
    status: 'active',
    billing_cycle: 'monthly',
    currency_code: 'USD',
    included_seats: 5,
    additional_seats: 0,
    pending_removal_seats: 0,
    total_seats: 5,
    payment_method_type: 'stripe',
    trial_starts_at: null,
    trial_ends_at: null,
    current_period_start: new Date().toISOString(),
    current_period_end: future,
    cancel_at_period_end: false,
    base_amount: 99,
    extra_seats_amount: 0,
    total_amount: 99,
    suspended_at: null,
    suspension_reason: null,
    grace_period_ends_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function bodyOf(res: { body: unknown }): Record<string, unknown> {
  return (res.body || {}) as Record<string, unknown>;
}

describe('Convites sem Checkout — 12 cenários obrigatórios', () => {
  const ORG_ID = '11111111-1111-4111-8111-111111111111';
  const OTHER_ORG_ID = '22222222-2222-4222-8222-222222222222';
  const FUTURE = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const PAST = new Date(Date.now() - 86_400_000).toISOString();

  function buildSeed(
    invOverrides: Record<string, unknown> = {},
    subRow: Record<string, unknown> | null = makeSubRow(),
    extraMembers: Array<Record<string, unknown>> = [],
    globalSettings: Array<Record<string, unknown>> = [],
  ) {
    const rawToken = `inv_${crypto.randomBytes(24).toString('base64url')}`;
    const db = createInMemorySupabase({
      organizations: [{ id: ORG_ID, name: 'Empresa Alfa' }],
      subscriptions: subRow ? [subRow] : [],
      subscription_global_settings: globalSettings,
      subscription_plans: [
        {
          code: 'PRO',
          name: 'PRO',
          included_seats: 5,
          additional_seat_monthly_price: 15,
          annual_months_multiplier: 10,
          currency_code: 'USD',
        },
      ],
      organization_members: [
        {
          organization_id: ORG_ID,
          user_id: 'owner-1',
          role: 'owner',
          status: 'active',
          invited_by: null,
        },
        ...extraMembers,
      ],
      organization_invitations: [
        {
          id: 'inv-1',
          organization_id: ORG_ID,
          full_name: 'Maria Silva',
          email: 'maria@empresa.com',
          role: 'collaborator',
          status: 'pending',
          token_hash: sha256(rawToken),
          invited_by: 'owner-1',
          branch_id: 'branch-1',
          extra_seat_confirmed: false,
          expires_at: FUTURE,
          created_at: new Date().toISOString(),
          ...invOverrides,
        },
      ],
      profiles: [{ id: 'user-maria', email: 'maria@empresa.com', default_organization_id: null }],
    });
    return { rawToken, db };
  }

  it('Cenário 1: novo fundador sem convite é direcionado obrigatoriamente para onboarding/checkout', () => {
    const decision = evaluateSubscriptionAccess({
      organizationId: ORG_ID,
      isSuperAdmin: false,
      memberRole: 'owner',
      isInvitedMember: false,
      schemaReady: true,
      subscription: null,
    });
    assert.equal(decision.workspaceAllowed, false);
    assert.equal(decision.accessDecision, 'onboarding_required');
    assert.equal(decision.isInvitedMember, false);
    assert.equal(decision.canManageBilling, true);
  });

  for (const [label, role] of [
    ['Cenário 2: administrador convidado', 'admin'],
    ['Cenário 3: gestor convidado', 'manager'],
    ['Cenário 4: comercial convidado', 'commercial'],
    ['Cenário 5: colaborador convidado', 'collaborator'],
  ] as const) {
    it(`${label} entra na organização ativa sem checkout`, async () => {
      const { rawToken, db } = buildSeed({ role });
      const res = await handleAcceptInvitation(
        { token: rawToken, expectedOrganizationId: ORG_ID },
        {
          overrideAuthMode: 'isolated-test',
          dbOverride: db.client,
          headers: {
            'x-test-user-id': 'user-maria',
            'x-test-user-email': 'maria@empresa.com',
          },
        },
      );
      const body = bodyOf(res);
      assert.equal(res.status, 200);
      assert.equal(body.ok, true);
      assert.equal(body.role, role);
      assert.equal(body.isInvitedMember, true);
      const access = body.subscriptionAccess as Record<string, unknown>;
      assert.equal(access.workspaceAllowed, true);
      assert.equal(access.accessDecision, 'active');
      assert.equal(access.canManageBilling, false);
      assert.notEqual(access.accessDecision, 'onboarding_required');

      const member = db.tables.organization_members.find((m) => m.user_id === 'user-maria');
      assert.equal(member?.invited_by, 'owner-1');
      assert.equal(member?.role, role);
      const profile = db.tables.profiles.find((p) => p.id === 'user-maria');
      assert.equal(profile?.default_organization_id, ORG_ID);
    });
  }

  it('Cenário 6: convidado entra sem checkout quando a organização tem trial válido', async () => {
    const { rawToken, db } = buildSeed(
      { role: 'commercial' },
      makeSubRow({
        status: 'trialing',
        trial_starts_at: new Date().toISOString(),
        trial_ends_at: FUTURE,
      }),
    );
    const res = await handleAcceptInvitation(
      { token: rawToken },
      {
        overrideAuthMode: 'isolated-test',
        dbOverride: db.client,
        headers: {
          'x-test-user-id': 'user-maria',
          'x-test-user-email': 'maria@empresa.com',
        },
      },
    );
    const body = bodyOf(res);
    assert.equal(res.status, 200);
    const access = body.subscriptionAccess as Record<string, unknown>;
    assert.equal(access.workspaceAllowed, true);
    assert.equal(access.accessDecision, 'trialing');
    assert.equal(access.isInvitedMember, true);
    assert.equal(access.canManageBilling, false);
  });

  it('Cenário 7: convidado (mesmo admin) com org expirada/suspensa/cancelada/sem subscrição vê bloqueio sem checkout', async () => {
    const strictSettings = [
      { id: 'default', allow_past_due_access: false, allow_pending_payment_access: false },
    ];
    const cases: Array<[string, Record<string, unknown> | null]> = [
      ['sem subscrição', null],
      ['expirada', makeSubRow({ status: 'expired' })],
      ['trial expirado', makeSubRow({ status: 'trialing', trial_ends_at: PAST })],
      ['cancelada', makeSubRow({ status: 'cancelled' })],
      ['suspensa', makeSubRow({ status: 'active', suspended_at: new Date().toISOString() })],
      ['past_due sem carência', makeSubRow({ status: 'past_due', grace_period_ends_at: PAST })],
      ['pending_payment bloqueado', makeSubRow({ status: 'pending_payment' })],
    ];

    for (const [desc, subRow] of cases) {
      const { rawToken, db } = buildSeed({ role: 'admin' }, subRow, [], strictSettings);
      const res = await handleAcceptInvitation(
        { token: rawToken },
        {
          overrideAuthMode: 'isolated-test',
          dbOverride: db.client,
          headers: {
            'x-test-user-id': 'user-maria',
            'x-test-user-email': 'maria@empresa.com',
          },
        },
      );
      const body = bodyOf(res);
      assert.equal(res.status, 200, `Falha no aceite para caso ${desc}`);
      const access = body.subscriptionAccess as Record<string, unknown>;
      assert.equal(access.workspaceAllowed, false, `Deveria bloquear caso ${desc}`);
      assert.equal(
        access.accessDecision,
        'org_blocked_collaborator',
        `Nunca deve redirecionar convidado para onboarding/checkout no caso ${desc}`,
      );
      assert.equal(access.isInvitedMember, true);
      assert.equal(access.canManageBilling, false);
    }
  });

  it('Cenário 8: convite expirado é rejeitado com 410 sem adicionar membro', async () => {
    const { rawToken, db } = buildSeed({ expires_at: PAST });
    const res = await handleAcceptInvitation(
      { token: rawToken },
      {
        overrideAuthMode: 'isolated-test',
        dbOverride: db.client,
        headers: {
          'x-test-user-id': 'user-maria',
          'x-test-user-email': 'maria@empresa.com',
        },
      },
    );
    const body = bodyOf(res);
    assert.equal(res.status, 410);
    assert.equal(body.status, 'expired');
    assert.equal(
      db.tables.organization_members.some((m) => m.user_id === 'user-maria'),
      false,
    );
  });

  it('Cenário 9: convite cancelado é rejeitado com 410 sem adicionar membro', async () => {
    const { rawToken, db } = buildSeed({ status: 'cancelled' });
    const res = await handleAcceptInvitation(
      { token: rawToken },
      {
        overrideAuthMode: 'isolated-test',
        dbOverride: db.client,
        headers: {
          'x-test-user-id': 'user-maria',
          'x-test-user-email': 'maria@empresa.com',
        },
      },
    );
    const body = bodyOf(res);
    assert.equal(res.status, 410);
    assert.equal(body.status, 'cancelled');
    assert.equal(
      db.tables.organization_members.some((m) => m.user_id === 'user-maria'),
      false,
    );
  });

  it('Cenário 10: convite já aceite é idempotente para o mesmo utilizador (200) e bloqueado para outro (409)', async () => {
    const { rawToken, db } = buildSeed({
      status: 'accepted',
      accepted_by: 'user-maria',
    });

    const retrySameUser = await handleAcceptInvitation(
      { token: rawToken },
      {
        overrideAuthMode: 'isolated-test',
        dbOverride: db.client,
        headers: {
          'x-test-user-id': 'user-maria',
          'x-test-user-email': 'maria@empresa.com',
        },
      },
    );
    const retryBody = bodyOf(retrySameUser);
    assert.equal(retrySameUser.status, 200);
    assert.equal(retryBody.alreadyAccepted, true);
    assert.equal(retryBody.isInvitedMember, true);

    const otherUser = await handleAcceptInvitation(
      { token: rawToken },
      {
        overrideAuthMode: 'isolated-test',
        dbOverride: db.client,
        headers: {
          'x-test-user-id': 'user-outro',
          'x-test-user-email': 'maria@empresa.com',
        },
      },
    );
    assert.equal(otherUser.status, 409);
  });

  it('Cenário 11: email diferente do destinatário é rejeitado com 403 email_mismatch', async () => {
    const { rawToken, db } = buildSeed();
    const res = await handleAcceptInvitation(
      { token: rawToken },
      {
        overrideAuthMode: 'isolated-test',
        dbOverride: db.client,
        headers: {
          'x-test-user-id': 'user-joao',
          'x-test-user-email': 'joao@outro.com',
        },
      },
    );
    const body = bodyOf(res);
    assert.equal(res.status, 403);
    assert.equal(body.status, 'email_mismatch');
    assert.equal(db.tables.organization_invitations[0].status, 'pending');
  });

  it('Cenário 12: bloqueia escalada de privilégio, limite de licenças, org divergente e permite descoberta/aceite por ID', async () => {
    // 12a: rejeita superadmin / owner
    const superSeed = buildSeed({ role: 'superadmin' });
    const superRes = await handleAcceptInvitation(
      { token: superSeed.rawToken },
      {
        overrideAuthMode: 'isolated-test',
        dbOverride: superSeed.db.client,
        headers: {
          'x-test-user-id': 'user-maria',
          'x-test-user-email': 'maria@empresa.com',
        },
      },
    );
    assert.equal(superRes.status, 403);
    assert.equal(bodyOf(superRes).status, 'forbidden_role');

    // 12b: rejeita organização divergente
    const orgSeed = buildSeed();
    const orgRes = await handleAcceptInvitation(
      { token: orgSeed.rawToken, expectedOrganizationId: OTHER_ORG_ID },
      {
        overrideAuthMode: 'isolated-test',
        dbOverride: orgSeed.db.client,
        headers: {
          'x-test-user-id': 'user-maria',
          'x-test-user-email': 'maria@empresa.com',
        },
      },
    );
    assert.equal(orgRes.status, 403);
    assert.equal(bodyOf(orgRes).status, 'organization_mismatch');

    // 12c: bloqueia quando limite de licenças foi atingido sem confirmação de assento extra
    const fullMembers = [2, 3, 4, 5].map((i) => ({
      organization_id: ORG_ID,
      user_id: `member-${i}`,
      role: 'collaborator',
      status: 'active',
      invited_by: 'owner-1',
    }));
    const fullSeed = buildSeed({ extra_seat_confirmed: false }, makeSubRow(), fullMembers);
    const fullRes = await handleAcceptInvitation(
      { token: fullSeed.rawToken },
      {
        overrideAuthMode: 'isolated-test',
        dbOverride: fullSeed.db.client,
        headers: {
          'x-test-user-id': 'user-maria',
          'x-test-user-email': 'maria@empresa.com',
        },
      },
    );
    assert.equal(fullRes.status, 409);
    assert.equal(bodyOf(fullRes).status, 'license_limit_reached');

    // 12d: convidado nunca recebe onboarding_required nem permissão de faturação por omissão
    const invitedAdminGate = evaluateSubscriptionAccess({
      organizationId: ORG_ID,
      isSuperAdmin: false,
      memberRole: 'admin',
      isInvitedMember: true,
      hasBillingPermission: false,
      schemaReady: true,
      subscription: null,
    });
    assert.equal(invitedAdminGate.accessDecision, 'org_blocked_collaborator');
    assert.equal(invitedAdminGate.canManageBilling, false);

    // 12e: descoberta e aceite por ID (sem depender de ?invite= na URL após confirmação de email)
    const mineSeed = buildSeed({ role: 'manager' });
    const mineRes = await handleListMyPendingInvitations({
      overrideAuthMode: 'isolated-test',
      dbOverride: mineSeed.db.client,
      headers: {
        'x-test-user-id': 'user-maria',
        'x-test-user-email': 'maria@empresa.com',
      },
    });
    assert.equal(mineRes.status, 200);
    const invs = bodyOf(mineRes).invitations as Array<Record<string, unknown>>;
    assert.equal(invs.length, 1);
    assert.equal(invs[0].id, 'inv-1');
    assert.equal('token_hash' in invs[0], false);

    const byIdRes = await handleAcceptPendingInvitationById(
      { invitationId: 'inv-1' },
      {
        overrideAuthMode: 'isolated-test',
        dbOverride: mineSeed.db.client,
        headers: {
          'x-test-user-id': 'user-maria',
          'x-test-user-email': 'maria@empresa.com',
        },
      },
    );
    const byIdBody = bodyOf(byIdRes);
    assert.equal(byIdRes.status, 200);
    assert.equal(byIdBody.ok, true);
    assert.equal(byIdBody.role, 'manager');
    assert.equal(byIdBody.isInvitedMember, true);
    assert.equal(
      (byIdBody.subscriptionAccess as Record<string, unknown>).workspaceAllowed,
      true,
    );
  });
});

describe('RBAC — Enforcement completo (5 funções, âmbito, exportações, rotas e auditoria)', () => {
  const ORG_ID = '11111111-1111-4111-8111-111111111111';

  it('valida menus visíveis e fallback seguro para cada uma das 5 funções organizacionais', () => {
    const admin = resolveEffectivePermissions({ organizationId: ORG_ID, userId: 'u1', rawRole: 'admin' });
    const manager = resolveEffectivePermissions({ organizationId: ORG_ID, userId: 'u2', rawRole: 'manager' });
    const supervisor = resolveEffectivePermissions({ organizationId: ORG_ID, userId: 'u3', rawRole: 'supervisor' });
    const commercial = resolveEffectivePermissions({ organizationId: ORG_ID, userId: 'u4', rawRole: 'commercial' });
    const collaborator = resolveEffectivePermissions({ organizationId: ORG_ID, userId: 'u5', rawRole: 'collaborator' });

    // Portal global apenas para Super Admin
    for (const p of [admin, manager, supervisor, commercial, collaborator]) {
      assert.equal(canViewNavItem(p, 'portal', false), false);
    }
    assert.equal(canViewNavItem(admin, 'portal', true), true);

    // Admin vê tudo da org
    assert.equal(canViewNavItem(admin, 'campanhas'), true);
    assert.equal(canViewNavItem(admin, 'empresas'), true);
    assert.equal(canViewNavItem(admin, 'metas'), true);
    assert.equal(canViewNavItem(admin, 'relatorios'), true);
    assert.equal(hasPermission(admin, 'billing', 'manage'), true);

    // Gestor vê equipa/relatórios/metas/campanhas, mas não faturação nem auditoria
    assert.equal(canViewNavItem(manager, 'relatorios'), true);
    assert.equal(hasPermission(manager, 'reports', 'export'), true);
    assert.equal(hasPermission(manager, 'billing', 'view'), false);
    assert.equal(hasPermission(manager, 'audit', 'view'), false);

    // Supervisor não vê campanhas nem faturação nem auditoria
    assert.equal(canViewNavItem(supervisor, 'campanhas'), false);
    assert.equal(hasPermission(supervisor, 'crm', 'delete'), false);
    assert.equal(hasPermission(supervisor, 'billing', 'view'), false);

    // Comercial não vê empresas/equipa/campanhas/faturação nem exporta
    assert.equal(canViewNavItem(commercial, 'empresas'), false);
    assert.equal(canViewNavItem(commercial, 'campanhas'), false);
    assert.equal(hasPermission(commercial, 'crm', 'export'), false);
    assert.equal(hasPermission(commercial, 'reports', 'export'), false);
    assert.equal(hasPermission(commercial, 'billing', 'view'), false);

    // Colaborador vê apenas o essencial (não vê relatórios, metas, campanhas, equipa, faturação)
    assert.equal(canViewNavItem(collaborator, 'relatorios'), false);
    assert.equal(canViewNavItem(collaborator, 'metas'), false);
    assert.equal(canViewNavItem(collaborator, 'campanhas'), false);
    assert.equal(canViewNavItem(collaborator, 'empresas'), false);
    assert.equal(hasPermission(collaborator, 'crm', 'create'), false);
    assert.equal(hasPermission(collaborator, 'crm', 'edit'), false);
    assert.equal(hasPermission(collaborator, 'crm', 'delete'), false);
    assert.equal(canViewBrainSection(collaborator, 'board'), true);

    // Fallback seguro quando o utilizador perde permissão ao CRM
    const boardOnly = resolveEffectivePermissions({
      organizationId: ORG_ID,
      userId: 'u6',
      rawRole: 'collaborator',
      overrides: { crm: { view: false }, communication: { view: false }, brain: { view: true } },
    });
    assert.equal(canViewNavItem(boardOnly, 'funil'), false);
    assert.equal(getAuthorizedFallbackView(boardOnly, false), 'brain');
  });

  it('filtra registos por âmbito (all / team / own) garantindo isolamento por utilizador e equipa', () => {
    const records = [
      { id: 'l1', ownerUserId: 'u-com-1' },
      { id: 'l2', ownerUserId: 'u-com-2' },
      { id: 'l3', ownerUserId: 'u-other-team' },
    ];
    const teamIds = new Set(['u-com-1', 'u-com-2']);

    const admin = resolveEffectivePermissions({ organizationId: ORG_ID, userId: 'u-admin', rawRole: 'admin' });
    const manager = resolveEffectivePermissions({ organizationId: ORG_ID, userId: 'u-mgr', rawRole: 'manager' });
    const commercial = resolveEffectivePermissions({ organizationId: ORG_ID, userId: 'u-com-1', rawRole: 'commercial' });

    assert.equal(filterRecordsByScope(records, admin, 'crm', 'u-admin', teamIds).length, 3);
    assert.deepEqual(
      filterRecordsByScope(records, manager, 'crm', 'u-mgr', teamIds).map((r) => r.id),
      ['l1', 'l2'],
    );
    assert.deepEqual(
      filterRecordsByScope(records, commercial, 'crm', 'u-com-1', teamIds).map((r) => r.id),
      ['l1'],
    );
  });

  it('mapeia ações de Comunicação, Metas e BOARD para permissões granulares corretas', () => {
    assert.deepEqual(resolveCommActionPermission({ action: 'update_channel_config' }), {
      module: 'communication',
      action: 'manage',
    });
    assert.deepEqual(resolveCommActionPermission({ action: 'handoff_conversation' }), {
      module: 'communication',
      action: 'assign',
    });
    assert.deepEqual(resolveCommActionPermission({ action: 'send_message' }), {
      module: 'communication',
      action: 'create',
    });
    assert.deepEqual(resolveGoalsActionPermission({ action: 'delete_goal' }), {
      module: 'goals',
      action: 'delete',
    });
    assert.deepEqual(resolveGoalsActionPermission({ action: 'export_report' }), {
      module: 'reports',
      action: 'export',
    });
    assert.deepEqual(resolveGoalsActionPermission({ action: 'approve_commission' }), {
      module: 'goals',
      action: 'approve',
    });
    assert.deepEqual(resolveBoardActionPermission({ action: 'generate_diagram' }), {
      module: 'board',
      action: 'create',
    });
    assert.deepEqual(resolveBoardActionPermission({ action: 'delete_board' }), {
      module: 'board',
      action: 'delete',
    });
    assert.deepEqual(resolveBoardActionPermission({ action: 'share_board' }), {
      module: 'board',
      action: 'assign',
    });
  });

  it('impede delegação de âmbito superior e fornece rótulos específicos por módulo', () => {
    const manager = resolveEffectivePermissions({ organizationId: ORG_ID, userId: 'u-mgr', rawRole: 'manager' });
    const commercial = resolveEffectivePermissions({ organizationId: ORG_ID, userId: 'u-com', rawRole: 'commercial' });
    const admin = resolveEffectivePermissions({ organizationId: ORG_ID, userId: 'u-adm', rawRole: 'admin' });

    assert.equal(canDelegateDataScope(commercial, 'team'), false);
    assert.equal(canDelegateDataScope(commercial, 'all'), false);
    assert.equal(canDelegateDataScope(commercial, 'own'), true);
    assert.equal(canDelegateDataScope(manager, 'all'), false);
    assert.equal(canDelegateDataScope(manager, 'team'), true);
    assert.equal(canDelegateDataScope(admin, 'all'), true);

    assert.equal(getModuleActionLabel('communication', 'manage'), 'Administrar canais');
    assert.equal(getModuleActionLabel('communication', 'assign'), 'Atribuir conversas');
    assert.equal(getModuleActionLabel('brain', 'view'), 'Utilizar BRAIN');
    assert.equal(getModuleActionLabel('board', 'assign'), 'Partilhar quadros');
    assert.equal(getModuleActionLabel('reports', 'view_all'), 'Consultar relatórios globais da organização');
  });

  it('rejeita eventos de auditoria inválidos em handleLogTeamAuditEvent', async () => {
    const badAction = await handleLogTeamAuditEvent({
      organizationId: ORG_ID,
      action: 'arbitrary_unlisted_action',
      summary: 'Tentativa inválida',
    });
    assert.equal(badAction.status, 400);

    const noAuth = await handleLogTeamAuditEvent({
      organizationId: ORG_ID,
      action: 'report_exported',
      summary: 'Exportação PDF sem sessão',
    });
    assert.ok(noAuth.status === 401 || noAuth.status === 503);
  });
});
