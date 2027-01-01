import { supabase } from '../../../lib/supabase/client';
import type {
  CustomRoleDefinition,
  DataScope,
  EffectivePermissions,
  InvitableRoleCode,
  PermissionMatrix,
  PermissionTemplate,
  PublicInvitationValidation,
  TeamInvitationRecord,
  TeamStatePayload,
} from '../../../types/rbac';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (supabase) {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // Sem sessão Supabase ativa
    }
  }
  return headers;
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  code?: string;
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
): Promise<ApiResult<T>> {
  try {
    const authHeaders = await getAuthHeaders();
    const res = await fetch(url, {
      ...options,
      headers: {
        ...authHeaders,
        ...(options.headers || {}),
      },
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    if (text) {
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = { error: text };
      }
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: typeof json.error === 'string' ? json.error : `Erro HTTP ${res.status}`,
        code: typeof json.code === 'string' ? json.code : undefined,
        data: json as unknown as T,
      };
    }
    return { ok: true, status: res.status, data: json as unknown as T };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Falha de comunicação com o servidor.',
    };
  }
}

export async function fetchMyPermissions(
  organizationId: string,
): Promise<ApiResult<{ ok: boolean; permissions: EffectivePermissions }>> {
  return requestJson(`/api/team/me-permissions?organizationId=${encodeURIComponent(organizationId)}`);
}

export async function fetchTeamState(
  organizationId: string,
): Promise<ApiResult<TeamStatePayload>> {
  return requestJson(`/api/team/state?organizationId=${encodeURIComponent(organizationId)}`);
}

export interface CreateInvitationInput {
  organizationId: string;
  fullName: string;
  email: string;
  role: InvitableRoleCode;
  customRoleId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  dataScope?: DataScope;
  permissions?: PermissionMatrix;
  message?: string;
  expiresInDays?: number;
  confirmAdditionalSeat?: boolean;
}

export interface InvitationMutationResult {
  ok: boolean;
  invitation: TeamInvitationRecord;
  emailSent: boolean;
  emailProvider: 'resend' | 'webhook' | 'none';
  emailDeliveryStatus: string;
  emailError?: string;
  acceptUrl?: string;
}

export async function createTeamInvitation(
  payload: CreateInvitationInput,
): Promise<ApiResult<InvitationMutationResult>> {
  return requestJson('/api/team/invitations', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function resendTeamInvitation(
  invitationId: string,
  organizationId: string,
): Promise<ApiResult<InvitationMutationResult>> {
  return requestJson(`/api/team/invitations/${encodeURIComponent(invitationId)}/resend`, {
    method: 'POST',
    body: JSON.stringify({ organizationId }),
  });
}

export async function cancelTeamInvitation(
  invitationId: string,
  organizationId: string,
): Promise<ApiResult<{ ok: boolean }>> {
  return requestJson(`/api/team/invitations/${encodeURIComponent(invitationId)}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ organizationId }),
  });
}

export async function validateInvitationToken(
  token: string,
): Promise<ApiResult<PublicInvitationValidation>> {
  return requestJson(`/api/invitations/validate?token=${encodeURIComponent(token)}`);
}

export interface PendingInvitationItem {
  id: string;
  organizationId: string;
  organizationName: string;
  fullName: string;
  email: string;
  role: string;
  roleLabel: string;
  message: string | null;
  expiresAt: string;
}

export interface AcceptInvitationResponse {
  ok: boolean;
  alreadyAccepted?: boolean;
  organizationId: string;
  organizationName?: string;
  role: string;
  isInvitedMember?: boolean;
  subscriptionAccess?: import('../../../types/subscriptions').SubscriptionAccessCheckResult;
  error?: string;
}

export async function acceptInvitationToken(payload: {
  token: string;
  expectedOrganizationId?: string;
}): Promise<ApiResult<AcceptInvitationResponse>> {
  return requestJson('/api/invitations/accept', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchMyPendingInvitations(): Promise<
  ApiResult<{ ok: boolean; invitations: PendingInvitationItem[] }>
> {
  return requestJson('/api/invitations/mine');
}

export async function acceptPendingInvitationById(payload: {
  invitationId: string;
  expectedOrganizationId?: string;
}): Promise<ApiResult<AcceptInvitationResponse>> {
  return requestJson('/api/invitations/accept-by-id', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateTeamMember(
  userId: string,
  payload: {
    organizationId: string;
    role?: string;
    customRoleId?: string | null;
    dataScope?: DataScope;
    permissions?: PermissionMatrix;
    companyId?: string | null;
    branchId?: string | null;
    departmentId?: string | null;
    teamId?: string | null;
  },
): Promise<ApiResult<{ ok: boolean }>> {
  return requestJson(`/api/team/members/${encodeURIComponent(userId)}/update`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateTeamMemberStatus(
  userId: string,
  payload: {
    organizationId: string;
    status: 'active' | 'suspended';
    reason?: string;
  },
): Promise<ApiResult<{ ok: boolean }>> {
  return requestJson(`/api/team/members/${encodeURIComponent(userId)}/status`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function removeTeamMember(
  userId: string,
  organizationId: string,
): Promise<ApiResult<{ ok: boolean }>> {
  return requestJson(
    `/api/team/members/${encodeURIComponent(userId)}?organizationId=${encodeURIComponent(organizationId)}`,
    { method: 'DELETE' },
  );
}

export async function upsertCustomRole(
  roleId: string | null,
  payload: {
    organizationId: string;
    name: string;
    slug?: string;
    description?: string;
    baseRole: InvitableRoleCode;
    dataScope: DataScope;
    permissions: PermissionMatrix;
  },
): Promise<ApiResult<{ ok: boolean; role: CustomRoleDefinition }>> {
  if (roleId) {
    return requestJson(`/api/team/roles/${encodeURIComponent(roleId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }
  return requestJson('/api/team/roles', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteCustomRole(
  roleId: string,
  organizationId: string,
): Promise<ApiResult<{ ok: boolean }>> {
  return requestJson(
    `/api/team/roles/${encodeURIComponent(roleId)}?organizationId=${encodeURIComponent(organizationId)}`,
    { method: 'DELETE' },
  );
}

export async function createPermissionTemplate(payload: {
  organizationId: string;
  name: string;
  description?: string;
  dataScope: DataScope;
  permissions: PermissionMatrix;
}): Promise<ApiResult<{ ok: boolean; template: PermissionTemplate }>> {
  return requestJson('/api/team/templates', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deletePermissionTemplate(
  templateId: string,
  organizationId: string,
): Promise<ApiResult<{ ok: boolean }>> {
  return requestJson(
    `/api/team/templates/${encodeURIComponent(templateId)}?organizationId=${encodeURIComponent(organizationId)}`,
    { method: 'DELETE' },
  );
}

export async function logTeamAuditEvent(payload: {
  organizationId: string;
  action:
    | 'data_exported'
    | 'report_exported'
    | 'sensitive_resource_accessed'
    | 'permission_denied'
    | 'admin_action';
  summary: string;
  metadata?: Record<string, unknown>;
}): Promise<ApiResult<{ ok: boolean }>> {
  return requestJson('/api/team/audit', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
