export type UnitRole =
  | 'org_admin'
  | 'company_manager'
  | 'branch_manager'
  | 'collaborator';

export type EnterpriseStatus = 'active' | 'inactive' | 'archived';

export interface Company {
  id: string;
  organizationId: string;
  name: string;
  legalName?: string;
  taxId?: string;
  industry?: string;
  website?: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  country: string;
  isPrimary: boolean;
  managerUserId?: string | null;
  status: EnterpriseStatus;
  createdBy?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Branch {
  id: string;
  organizationId: string;
  companyId: string;
  code?: string;
  name: string;
  isHeadquarters: boolean;
  address?: string;
  city?: string;
  region?: string;
  country: string;
  phone?: string;
  email?: string;
  managerUserId?: string | null;
  status: EnterpriseStatus;
  createdBy?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Department {
  id: string;
  organizationId: string;
  companyId?: string | null;
  branchId?: string | null;
  name: string;
  description: string;
  managerUserId?: string | null;
  status: 'active' | 'inactive';
  createdAt: number;
  updatedAt: number;
}

export interface SalesTeam {
  id: string;
  organizationId: string;
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  name: string;
  description: string;
  leaderUserId?: string | null;
  status: 'active' | 'inactive';
  createdAt: number;
  updatedAt: number;
}

export interface UnitMemberAssignment {
  id: string;
  organizationId: string;
  userId: string;
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  unitRole: UnitRole;
  isPrimary: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface EnterpriseAuditLog {
  id: string;
  organizationId: string;
  actorUserId?: string | null;
  entityType: 'company' | 'branch' | 'department' | 'team' | 'assignment';
  entityId: string;
  action: 'created' | 'updated' | 'deactivated' | 'deleted' | 'assigned';
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: number;
}

export interface EnterpriseStructureSnapshot {
  companies: Company[];
  branches: Branch[];
  departments: Department[];
  teams: SalesTeam[];
  assignments: UnitMemberAssignment[];
  auditLogs: EnterpriseAuditLog[];
  schemaReady: boolean;
  error?: string | null;
}
