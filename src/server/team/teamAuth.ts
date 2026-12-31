import type { SupabaseClient } from '@supabase/supabase-js';
import { isBootstrapOwner } from '../../features/admin/bootstrapOwner.js';
import {
  hasPermission,
  normalizeOrgRole,
  resolveEffectivePermissions,
} from '../../features/rbac/rbacEngine.js';
import type {
  CustomRoleDefinition,
  DataScope,
  EffectivePermissions,
  InvitableRoleCode,
  PermissionMatrix,
  RbacAction,
  RbacModule,
} from '../../types/rbac.js';
import type { ApiResponseShape } from '../ai/httpRouter.js';
import {
  verifyServerRequestAuth,
  type RuntimeEnvironmentMode,
} from '../auth/authMiddleware.js';
import { getSupabaseAdminClient } from '../auth/supabaseAdmin.js';

export function mapCustomRoleRow(row: Record<string, unknown>): CustomRoleDefinition {
  const baseRaw = String(row.base_role || 'collaborator');
  const baseRole: InvitableRoleCode =
    baseRaw === 'admin' ||
    baseRaw === 'manager' ||
    baseRaw === 'supervisor' ||
    baseRaw === 'commercial' ||
    baseRaw === 'collaborator'
      ? baseRaw
      : 'collaborator';
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    slug: String(row.slug),
    name: String(row.name),
    description: String(row.description || ''),
    baseRole,
    dataScope: (row.data_scope as DataScope) || 'own',
    permissions: (row.permissions_json as PermissionMatrix) || ({} as PermissionMatrix),
    isSystem: Boolean(row.is_system),
    createdBy: row.created_by ? String(row.created_by) : null,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

export async function resolveUserEffectivePermissionsFromDb(params: {
  db: SupabaseClient;
  organizationId: string;
  userId: string;
  isSuperAdmin?: boolean;
}): Promise<EffectivePermissions | null> {
  const { db, organizationId, userId } = params;
  const isSuper = Boolean(params.isSuperAdmin || isBootstrapOwner(userId));

  if (isSuper) {
    return resolveEffectivePermissions({
      organizationId,
      userId,
      rawRole: 'superadmin',
      isSuperAdmin: true,
    });
  }

  const [memberRes, overrideRes] = await Promise.all([
    db
      .from('organization_members')
      .select('role, status, custom_role_id')
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .maybeSingle(),
    db
      .from('member_permission_overrides')
      .select('custom_role_id, data_scope, permissions_json')
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  if (!memberRes.data) return null;
  const m = memberRes.data as Record<string, unknown>;
  if (String(m.status || '') !== 'active') return null;

  const ov = (overrideRes.data as Record<string, unknown> | null) || null;
  const customRoleId =
    (ov?.custom_role_id as string | null) ||
    (m.custom_role_id as string | null) ||
    null;

  let customRole: CustomRoleDefinition | null = null;
  if (customRoleId) {
    const roleRes = await db
      .from('organization_roles')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('id', customRoleId)
      .maybeSingle();
    if (roleRes.data) {
      customRole = mapCustomRoleRow(roleRes.data as Record<string, unknown>);
    }
  }

  return resolveEffectivePermissions({
    organizationId,
    userId,
    rawRole: String(m.role || 'collaborator'),
    customRole,
    overrides: (ov?.permissions_json as Partial<PermissionMatrix> | null) || null,
    dataScopeOverride: (ov?.data_scope as DataScope | null) || null,
    isSuperAdmin: false,
  });
}

/**
 * Middleware server-side reutilizável para proteger endpoints por módulo + ação RBAC.
 * Super Admin passa sempre; utilizadores suspensos ou sem permissão recebem HTTP 403.
 */
export async function requireOrgPermission(params: {
  headers?: Record<string, string | string[] | undefined>;
  requestedOrganizationId?: string;
  module: RbacModule;
  action: RbacAction;
  overrideAuthMode?: RuntimeEnvironmentMode;
}): Promise<
  | { ok: true; permissions: EffectivePermissions; userId: string; organizationId: string }
  | { ok: false; response: ApiResponseShape }
> {
  const auth = await verifyServerRequestAuth({
    headers: params.headers,
    requestedOrganizationId: params.requestedOrganizationId,
    overrideMode: params.overrideAuthMode,
  });

  if (!auth.ok) {
    return {
      ok: false,
      response: { status: auth.status, body: { error: auth.error, code: auth.code } },
    };
  }

  if (auth.context.authMode !== 'supabase-auth') {
    const role = normalizeOrgRole(auth.context.orgContext.role);
    const perms = resolveEffectivePermissions({
      organizationId: auth.context.organizationId,
      userId: auth.context.authenticatedUserId,
      rawRole: role,
    });
    if (!hasPermission(perms, params.module, params.action)) {
      return {
        ok: false,
        response: {
          status: 403,
          body: {
            error: `Sem permissão para executar "${params.module}.${params.action}".`,
            code: 'RBAC_FORBIDDEN',
          },
        },
      };
    }
    return {
      ok: true,
      permissions: perms,
      userId: auth.context.authenticatedUserId,
      organizationId: auth.context.organizationId,
    };
  }

  const adminDb = getSupabaseAdminClient();
  if (!adminDb) {
    return {
      ok: false,
      response: {
        status: 503,
        body: {
          error: 'Serviço de autorização temporariamente indisponível.',
          code: 'RBAC_UNAVAILABLE',
        },
      },
    };
  }

  const perms = await resolveUserEffectivePermissionsFromDb({
    db: adminDb,
    organizationId: auth.context.organizationId,
    userId: auth.context.authenticatedUserId,
  });

  if (!perms) {
    return {
      ok: false,
      response: {
        status: 403,
        body: {
          error: 'Utilizador não possui associação ativa nesta organização.',
          code: 'ORG_MEMBER_INACTIVE',
        },
      },
    };
  }

  if (!hasPermission(perms, params.module, params.action)) {
    return {
      ok: false,
      response: {
        status: 403,
        body: {
          error: `Acesso negado: a sua função não tem permissão "${params.module}.${params.action}".`,
          code: 'RBAC_FORBIDDEN',
        },
      },
    };
  }

  return {
    ok: true,
    permissions: perms,
    userId: auth.context.authenticatedUserId,
    organizationId: auth.context.organizationId,
  };
}
