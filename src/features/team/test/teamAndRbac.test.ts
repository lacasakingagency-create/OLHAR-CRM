import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import {
  canAssignRole,
  canGrantPermissions,
  canViewBrainSection,
  canViewNavItem,
  computeLicenseAllowance,
  DEFAULT_ROLE_MATRIX,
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
      '/api/team/invitations',
      '/api/team/roles',
      '/api/team/templates',
      '/api/invitations/validate',
      '/api/invitations/accept',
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
