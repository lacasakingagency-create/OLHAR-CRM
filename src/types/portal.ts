export interface PlatformModuleFlag {
  moduleKey: string;
  label: string;
  description: string;
  isEnabled: boolean;
  updatedAt: number;
}

export interface PlatformOrganizationSummary {
  id: string;
  name: string;
  slug: string;
  status: 'active' | 'suspended' | 'archived';
  isPersonal: boolean;
  memberCount: number;
  createdAt: number;
}

export interface PlatformServiceStatus {
  service: string;
  status: 'configured' | 'pending' | 'operational' | 'unavailable';
  detail: string;
}

export interface PlatformOverviewPayload {
  authorized: boolean;
  generatedAt: number;
  totals: {
    organizations: number;
    activeOrganizations: number;
    users: number;
    auditLogs: number;
    activeAiAgents: number;
  };
  organizations: PlatformOrganizationSummary[];
  modules: PlatformModuleFlag[];
  services: PlatformServiceStatus[];
  recentAuditLogs: {
    id: string;
    organizationId?: string | null;
    eventName: string;
    targetTable: string;
    targetId?: string | null;
    createdAt: number;
  }[];
  aiAgents: {
    id: string;
    name: string;
    specialty: string;
    active: boolean;
  }[];
}
