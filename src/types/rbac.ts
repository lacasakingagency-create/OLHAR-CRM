export type RbacRoleCode =
  | 'owner'
  | 'admin'
  | 'manager'
  | 'supervisor'
  | 'commercial'
  | 'collaborator';

export type LegacyRoleCode = RbacRoleCode | 'agent' | 'viewer';

export type InvitableRoleCode =
  | 'admin'
  | 'manager'
  | 'supervisor'
  | 'commercial'
  | 'collaborator';

export type RbacModule =
  | 'crm'
  | 'communication'
  | 'brain'
  | 'board'
  | 'reports'
  | 'goals'
  | 'campaigns'
  | 'enterprise'
  | 'team'
  | 'billing'
  | 'settings'
  | 'audit';

export type RbacAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'delete'
  | 'assign'
  | 'approve'
  | 'export'
  | 'manage'
  | 'view_all'
  | 'view_team'
  | 'view_own';

export type DataScope = 'all' | 'team' | 'own';

export type PermissionMatrix = Record<RbacModule, Partial<Record<RbacAction, boolean>>>;

export interface CustomRoleDefinition {
  id: string;
  organizationId: string;
  slug: string;
  name: string;
  description: string;
  baseRole: InvitableRoleCode;
  dataScope: DataScope;
  permissions: PermissionMatrix;
  isSystem: boolean;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PermissionTemplate {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  dataScope: DataScope;
  permissions: PermissionMatrix;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EffectivePermissions {
  organizationId: string;
  userId: string;
  role: RbacRoleCode;
  rawRole: string;
  customRoleId?: string | null;
  customRoleName?: string | null;
  dataScope: DataScope;
  permissions: PermissionMatrix;
  isSuperAdmin: boolean;
  hasCustomOverrides: boolean;
}

export interface TeamMemberRecord {
  id: string;
  organizationId: string;
  userId: string;
  displayName: string;
  email?: string;
  role: RbacRoleCode;
  rawRole: string;
  customRoleId?: string | null;
  customRoleName?: string | null;
  status: 'active' | 'invited' | 'suspended' | 'removed';
  dataScope: DataScope;
  permissions: PermissionMatrix;
  hasCustomOverrides: boolean;
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  joinedAt: string;
  suspendedAt?: string | null;
  suspensionReason?: string | null;
}

export type InvitationStatus =
  | 'pending'
  | 'accepted'
  | 'expired'
  | 'cancelled'
  | 'revoked';

export interface TeamInvitationRecord {
  id: string;
  organizationId: string;
  fullName: string;
  email: string;
  role: InvitableRoleCode;
  customRoleId?: string | null;
  customRoleName?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  dataScope: DataScope;
  permissions?: PermissionMatrix | null;
  message?: string | null;
  status: InvitationStatus;
  invitedBy: string;
  invitedByName: string;
  acceptedBy?: string | null;
  acceptedAt?: string | null;
  expiresAt: string;
  createdAt: string;
  lastSentAt: string;
  resentCount: number;
  emailDeliveryStatus: string;
  extraSeatConfirmed: boolean;
  extraSeatCostSnapshot: number;
}

export interface TeamLicenseSummary {
  planCode: 'PRO' | 'ADVANCED';
  subscriptionStatus: string;
  canAddMembers: boolean;
  blockReason?: string | null;
  includedSeats: number;
  purchasedAdditionalSeats: number;
  totalLicensedSeats: number;
  activeMembersCount: number;
  pendingInvitesCount: number;
  seatsInUse: number;
  availableSeats: number;
  requiresAdditionalSeat: boolean;
  additionalSeatsNeeded: number;
  additionalSeatUnitPrice: number;
  additionalSeatCurrency: string;
  billingCycle: 'monthly' | 'annual';
  estimatedExtraCost: number;
  isPriceConfigured: boolean;
}

export interface TeamAuditLogRecord {
  id: string;
  organizationId: string;
  actorUserId?: string | null;
  targetUserId?: string | null;
  targetEmail?: string | null;
  action: string;
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface TeamStatePayload {
  organizationId: string;
  members: TeamMemberRecord[];
  invitations: TeamInvitationRecord[];
  customRoles: CustomRoleDefinition[];
  templates: PermissionTemplate[];
  auditLogs: TeamAuditLogRecord[];
  licenses: TeamLicenseSummary;
  emailProviderStatus: {
    configured: boolean;
    provider: 'resend' | 'webhook' | 'none';
  };
  myPermissions: EffectivePermissions;
  schemaReady: boolean;
  warning?: string;
}

export interface PublicInvitationValidation {
  ok: boolean;
  status:
    | 'pending'
    | 'accepted'
    | 'expired'
    | 'cancelled'
    | 'revoked'
    | 'invalid';
  organizationId?: string;
  organizationName?: string;
  email?: string;
  fullName?: string;
  role?: InvitableRoleCode;
  roleLabel?: string;
  invitedByName?: string;
  message?: string | null;
  expiresAt?: string;
  error?: string;
}
