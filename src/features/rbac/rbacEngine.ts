import type {
  CustomRoleDefinition,
  DataScope,
  EffectivePermissions,
  InvitableRoleCode,
  PermissionMatrix,
  RbacAction,
  RbacModule,
  RbacRoleCode,
  TeamLicenseSummary,
} from '../../types/rbac.js';
import type { ViewMode } from '../../types/crm.js';
import type {
  OrganizationSubscription,
  SubscriptionPlanConfig,
} from '../../types/subscriptions.js';

export const RBAC_MODULES: {
  id: RbacModule;
  label: string;
  description: string;
  actions: RbacAction[];
}[] = [
  {
    id: 'crm',
    label: 'CRM',
    description: 'Contactos, clientes, leads, funil e agenda comercial.',
    actions: ['view', 'create', 'edit', 'delete', 'assign', 'export', 'view_all', 'view_team', 'view_own'],
  },
  {
    id: 'communication',
    label: 'Comunicação',
    description: 'Conversas multicanal, WhatsApp, email e agentes de atendimento.',
    actions: ['view', 'create', 'edit', 'assign', 'approve', 'manage'],
  },
  {
    id: 'brain',
    label: 'BRAIN',
    description: 'Assistente inteligente, histórico, agentes IA e execuções.',
    actions: ['view', 'create', 'edit', 'assign', 'approve', 'manage'],
  },
  {
    id: 'board',
    label: 'BOARD',
    description: 'Quadros visuais colaborativos, mapas mentais e projetos.',
    actions: ['view', 'create', 'edit', 'delete', 'assign', 'export', 'manage'],
  },
  {
    id: 'reports',
    label: 'Relatórios',
    description: 'Relatórios pessoais, da equipa e globais com exportação.',
    actions: ['view', 'view_own', 'view_team', 'view_all', 'export'],
  },
  {
    id: 'goals',
    label: 'Metas e Faturamento',
    description: 'Objetivos comerciais, receitas e acompanhamento financeiro.',
    actions: ['view', 'create', 'edit', 'delete', 'approve', 'export', 'manage'],
  },
  {
    id: 'campaigns',
    label: 'Campanhas',
    description: 'Campanhas Meta, Google, TikTok, WhatsApp e email.',
    actions: ['view', 'create', 'edit', 'delete', 'approve', 'manage'],
  },
  {
    id: 'enterprise',
    label: 'Empresas e Filiais',
    description: 'Estrutura multiempresa, filiais, departamentos e equipas.',
    actions: ['view', 'create', 'edit', 'delete', 'assign', 'manage'],
  },
  {
    id: 'team',
    label: 'Equipa e Convites',
    description: 'Convites, funções, permissões, suspensão e remoção de utilizadores.',
    actions: ['view', 'create', 'edit', 'delete', 'assign', 'manage'],
  },
  {
    id: 'billing',
    label: 'Subscrição e Faturação',
    description: 'Plano da organização, licenças adicionais e pagamentos.',
    actions: ['view', 'manage'],
  },
  {
    id: 'settings',
    label: 'Definições',
    description: 'Configurações da organização, moeda e integrações.',
    actions: ['view', 'edit', 'manage'],
  },
  {
    id: 'audit',
    label: 'Auditoria',
    description: 'Histórico de segurança, alterações de permissões e acessos.',
    actions: ['view', 'export'],
  },
];

export const RBAC_ACTION_LABELS: Record<RbacAction, string> = {
  view: 'Visualizar',
  create: 'Criar',
  edit: 'Editar',
  delete: 'Eliminar',
  assign: 'Atribuir / Partilhar',
  approve: 'Aprovar',
  export: 'Exportar',
  manage: 'Administrar',
  view_all: 'Ver todos os registos',
  view_team: 'Ver dados da equipa',
  view_own: 'Ver apenas os próprios',
};

export const RBAC_MODULE_ACTION_LABELS: Partial<
  Record<RbacModule, Partial<Record<RbacAction, string>>>
> = {
  crm: {
    view: 'Visualizar CRM',
    create: 'Criar leads e contactos',
    edit: 'Editar leads e funil',
    delete: 'Eliminar registos',
    assign: 'Atribuir responsáveis',
    export: 'Exportar CRM (CSV)',
    view_all: 'Ver todos os registos',
    view_team: 'Ver dados da equipa',
    view_own: 'Ver apenas os próprios',
  },
  communication: {
    view: 'Visualizar conversas',
    create: 'Responder mensagens',
    edit: 'Editar conversas e notas',
    assign: 'Atribuir conversas',
    approve: 'Utilizar agentes IA',
    manage: 'Administrar canais',
  },
  brain: {
    view: 'Utilizar BRAIN',
    create: 'Criar conversas',
    edit: 'Executar tarefas',
    assign: 'Utilizar agentes',
    approve: 'Aprovar ações IA',
    manage: 'Gerir agentes',
  },
  board: {
    view: 'Consultar quadros',
    create: 'Criar quadros',
    edit: 'Editar quadros',
    delete: 'Eliminar quadros',
    assign: 'Partilhar quadros',
    export: 'Exportar quadros',
    manage: 'Gerir colaboradores',
  },
  reports: {
    view: 'Visualizar relatórios',
    view_own: 'Consultar relatórios pessoais',
    view_team: 'Consultar relatórios da equipa',
    view_all: 'Consultar relatórios globais da organização',
    export: 'Exportar relatórios',
  },
  goals: {
    view: 'Consultar metas',
    create: 'Criar metas e receitas',
    edit: 'Editar metas e receitas',
    delete: 'Eliminar registos financeiros',
    approve: 'Aprovar comissões',
    export: 'Exportar metas',
    manage: 'Administrar metas e comissões',
  },
  audit: {
    view: 'Consultar auditoria',
    export: 'Exportar logs de auditoria',
  },
};

export function getModuleActionLabel(module: RbacModule, action: RbacAction): string {
  return RBAC_MODULE_ACTION_LABELS[module]?.[action] || RBAC_ACTION_LABELS[action];
}

export const DATA_SCOPE_RANK: Record<DataScope, number> = {
  own: 1,
  team: 2,
  all: 3,
};

export function ROLE_LABELS_OR_DEFAULT(role: string): string {
  return ROLE_LABELS[normalizeOrgRole(role)] || role;
}

export const ROLE_LABELS: Record<RbacRoleCode, string> = {
  owner: 'Proprietário / Admin',
  admin: 'Administrador',
  manager: 'Gestor',
  supervisor: 'Supervisor',
  commercial: 'Comercial',
  collaborator: 'Colaborador',
};

export const ROLE_DESCRIPTIONS: Record<InvitableRoleCode, string> = {
  admin: 'Gere utilizadores, filiais, CRM, Comunicação, BRAIN, BOARD, subscrição e auditoria da organização.',
  manager: 'Gere atividades, leads, metas e relatórios da equipa atribuída.',
  supervisor: 'Monitoriza desempenho, tarefas, leads e comunicação da equipa atribuída.',
  commercial: 'Gere os próprios contactos, leads, oportunidades, agenda e metas comerciais.',
  collaborator: 'Consulta e atualiza tarefas, projetos e quadros BOARD autorizados.',
};

export const INVITABLE_ROLES: InvitableRoleCode[] = [
  'admin',
  'manager',
  'supervisor',
  'commercial',
  'collaborator',
];

export const ROLE_HIERARCHY_RANK: Record<RbacRoleCode, number> = {
  owner: 100,
  admin: 90,
  manager: 70,
  supervisor: 55,
  commercial: 40,
  collaborator: 20,
};

export function normalizeOrgRole(rawRole?: string | null): RbacRoleCode {
  const r = (rawRole || '').trim().toLowerCase();
  if (r === 'owner') return 'owner';
  if (r === 'admin' || r === 'administrador') return 'admin';
  if (r === 'manager' || r === 'gestor') return 'manager';
  if (r === 'supervisor') return 'supervisor';
  if (r === 'commercial' || r === 'comercial' || r === 'agent' || r === 'seller') {
    return 'commercial';
  }
  return 'collaborator';
}

export function createEmptyPermissionMatrix(): PermissionMatrix {
  return {
    crm: {},
    communication: {},
    brain: {},
    board: {},
    reports: {},
    goals: {},
    campaigns: {},
    enterprise: {},
    team: {},
    billing: {},
    settings: {},
    audit: {},
  };
}

export const DEFAULT_ROLE_SCOPES: Record<RbacRoleCode, DataScope> = {
  owner: 'all',
  admin: 'all',
  manager: 'team',
  supervisor: 'team',
  commercial: 'own',
  collaborator: 'own',
};

const FULL_ADMIN_MATRIX: PermissionMatrix = {
  crm: {
    view: true,
    create: true,
    edit: true,
    delete: true,
    assign: true,
    approve: true,
    export: true,
    manage: true,
    view_all: true,
    view_team: true,
    view_own: true,
  },
  communication: {
    view: true,
    create: true,
    edit: true,
    delete: true,
    assign: true,
    approve: true,
    export: true,
    manage: true,
  },
  brain: {
    view: true,
    create: true,
    edit: true,
    delete: true,
    assign: true,
    approve: true,
    export: true,
    manage: true,
  },
  board: {
    view: true,
    create: true,
    edit: true,
    delete: true,
    assign: true,
    approve: true,
    export: true,
    manage: true,
  },
  reports: {
    view: true,
    view_own: true,
    view_team: true,
    view_all: true,
    export: true,
  },
  goals: {
    view: true,
    create: true,
    edit: true,
    delete: true,
    assign: true,
    approve: true,
    export: true,
    manage: true,
  },
  campaigns: {
    view: true,
    create: true,
    edit: true,
    delete: true,
    approve: true,
    export: true,
    manage: true,
  },
  enterprise: {
    view: true,
    create: true,
    edit: true,
    delete: true,
    assign: true,
    manage: true,
  },
  team: {
    view: true,
    create: true,
    edit: true,
    delete: true,
    assign: true,
    manage: true,
  },
  billing: {
    view: true,
    manage: true,
  },
  settings: {
    view: true,
    edit: true,
    manage: true,
  },
  audit: {
    view: true,
    export: true,
  },
};

export const DEFAULT_ROLE_MATRIX: Record<RbacRoleCode, PermissionMatrix> = {
  owner: FULL_ADMIN_MATRIX,
  admin: FULL_ADMIN_MATRIX,
  manager: {
    crm: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      assign: true,
      export: true,
      view_all: false,
      view_team: true,
      view_own: true,
    },
    communication: {
      view: true,
      create: true,
      edit: true,
      assign: true,
      approve: true,
      manage: false,
    },
    brain: {
      view: true,
      create: true,
      edit: true,
      assign: true,
      approve: false,
      manage: false,
    },
    board: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      assign: true,
      export: true,
      manage: false,
    },
    reports: {
      view: true,
      view_own: true,
      view_team: true,
      view_all: false,
      export: true,
    },
    goals: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      approve: false,
      export: true,
      manage: false,
    },
    campaigns: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      approve: false,
      manage: false,
    },
    enterprise: {
      view: true,
      create: false,
      edit: false,
      delete: false,
      assign: false,
      manage: false,
    },
    team: {
      view: true,
      create: false,
      edit: false,
      delete: false,
      assign: false,
      manage: false,
    },
    billing: { view: false, manage: false },
    settings: { view: false, edit: false, manage: false },
    audit: { view: false, export: false },
  },
  supervisor: {
    crm: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      assign: true,
      export: false,
      view_all: false,
      view_team: true,
      view_own: true,
    },
    communication: {
      view: true,
      create: true,
      edit: false,
      assign: true,
      approve: false,
      manage: false,
    },
    brain: {
      view: true,
      create: true,
      edit: false,
      assign: false,
      approve: false,
      manage: false,
    },
    board: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      assign: false,
      export: false,
      manage: false,
    },
    reports: {
      view: true,
      view_own: true,
      view_team: true,
      view_all: false,
      export: true,
    },
    goals: {
      view: true,
      create: false,
      edit: false,
      delete: false,
      approve: false,
      export: false,
      manage: false,
    },
    campaigns: { view: false, create: false, edit: false, delete: false, approve: false, manage: false },
    enterprise: { view: true, create: false, edit: false, delete: false, assign: false, manage: false },
    team: { view: true, create: false, edit: false, delete: false, assign: false, manage: false },
    billing: { view: false, manage: false },
    settings: { view: false, edit: false, manage: false },
    audit: { view: false, export: false },
  },
  commercial: {
    crm: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      assign: false,
      export: false,
      view_all: false,
      view_team: false,
      view_own: true,
    },
    communication: {
      view: true,
      create: true,
      edit: false,
      assign: false,
      approve: false,
      manage: false,
    },
    brain: {
      view: true,
      create: true,
      edit: false,
      assign: false,
      approve: false,
      manage: false,
    },
    board: {
      view: true,
      create: true,
      edit: true,
      delete: false,
      assign: false,
      export: false,
      manage: false,
    },
    reports: {
      view: true,
      view_own: true,
      view_team: false,
      view_all: false,
      export: false,
    },
    goals: {
      view: true,
      create: false,
      edit: false,
      delete: false,
      approve: false,
      export: false,
      manage: false,
    },
    campaigns: { view: false, create: false, edit: false, delete: false, approve: false, manage: false },
    enterprise: { view: false, create: false, edit: false, delete: false, assign: false, manage: false },
    team: { view: false, create: false, edit: false, delete: false, assign: false, manage: false },
    billing: { view: false, manage: false },
    settings: { view: false, edit: false, manage: false },
    audit: { view: false, export: false },
  },
  collaborator: {
    crm: {
      view: true,
      create: false,
      edit: false,
      delete: false,
      assign: false,
      export: false,
      view_all: false,
      view_team: false,
      view_own: true,
    },
    communication: {
      view: true,
      create: false,
      edit: false,
      assign: false,
      approve: false,
      manage: false,
    },
    brain: {
      view: true,
      create: false,
      edit: false,
      assign: false,
      approve: false,
      manage: false,
    },
    board: {
      view: true,
      create: false,
      edit: true,
      delete: false,
      assign: false,
      export: false,
      manage: false,
    },
    reports: {
      view: false,
      view_own: true,
      view_team: false,
      view_all: false,
      export: false,
    },
    goals: { view: false, create: false, edit: false, delete: false, approve: false, export: false, manage: false },
    campaigns: { view: false, create: false, edit: false, delete: false, approve: false, manage: false },
    enterprise: { view: false, create: false, edit: false, delete: false, assign: false, manage: false },
    team: { view: false, create: false, edit: false, delete: false, assign: false, manage: false },
    billing: { view: false, manage: false },
    settings: { view: false, edit: false, manage: false },
    audit: { view: false, export: false },
  },
};

export function clonePermissionMatrix(matrix?: Partial<PermissionMatrix> | null): PermissionMatrix {
  const out = createEmptyPermissionMatrix();
  for (const mod of RBAC_MODULES) {
    out[mod.id] = { ...(matrix?.[mod.id] || {}) };
  }
  return out;
}

export function mergePermissions(
  base: PermissionMatrix,
  overrides?: Partial<PermissionMatrix> | null,
): PermissionMatrix {
  const out = clonePermissionMatrix(base);
  if (!overrides) return out;
  for (const mod of RBAC_MODULES) {
    const patch = overrides[mod.id];
    if (patch && typeof patch === 'object') {
      for (const [k, v] of Object.entries(patch)) {
        if (typeof v === 'boolean') {
          out[mod.id][k as RbacAction] = v;
        }
      }
    }
  }
  return out;
}

export function resolveEffectivePermissions(params: {
  organizationId: string;
  userId: string;
  rawRole?: string | null;
  customRole?: CustomRoleDefinition | null;
  overrides?: Partial<PermissionMatrix> | null;
  dataScopeOverride?: DataScope | null;
  isSuperAdmin?: boolean;
}): EffectivePermissions {
  const isSuperAdmin = Boolean(params.isSuperAdmin);
  const role = isSuperAdmin ? 'owner' : normalizeOrgRole(params.rawRole);

  if (isSuperAdmin) {
    return {
      organizationId: params.organizationId,
      userId: params.userId,
      role: 'owner',
      rawRole: 'superadmin',
      dataScope: 'all',
      permissions: clonePermissionMatrix(FULL_ADMIN_MATRIX),
      isSuperAdmin: true,
      hasCustomOverrides: false,
    };
  }

  const baseMatrix = params.customRole?.permissions
    ? clonePermissionMatrix(params.customRole.permissions)
    : clonePermissionMatrix(DEFAULT_ROLE_MATRIX[role]);

  const hasCustomOverrides = Boolean(
    params.overrides &&
      Object.values(params.overrides).some((m) => m && Object.keys(m).length > 0),
  );

  const permissions = hasCustomOverrides
    ? mergePermissions(baseMatrix, params.overrides)
    : baseMatrix;

  const dataScope: DataScope =
    params.dataScopeOverride ||
    params.customRole?.dataScope ||
    DEFAULT_ROLE_SCOPES[role];

  return {
    organizationId: params.organizationId,
    userId: params.userId,
    role,
    rawRole: params.rawRole || role,
    customRoleId: params.customRole?.id ?? null,
    customRoleName: params.customRole?.name ?? null,
    dataScope,
    permissions,
    isSuperAdmin: false,
    hasCustomOverrides,
  };
}

export function hasPermission(
  perms: EffectivePermissions | null | undefined,
  module: RbacModule,
  action: RbacAction = 'view',
): boolean {
  if (!perms) return false;
  if (perms.isSuperAdmin || perms.role === 'owner') return true;
  const modPerms = perms.permissions[module];
  if (!modPerms) return false;
  if (modPerms.manage === true && action !== 'view_own') return true;
  return modPerms[action] === true;
}

export function getModuleScope(
  perms: EffectivePermissions | null | undefined,
  module: RbacModule,
): DataScope {
  if (!perms) return 'own';
  if (perms.isSuperAdmin || perms.role === 'owner' || perms.role === 'admin') {
    return 'all';
  }
  const modPerms = perms.permissions[module];
  if (modPerms?.view_all) return 'all';
  if (modPerms?.view_team) return 'team';
  if (modPerms?.view_own) return 'own';
  return perms.dataScope || 'own';
}

export function canAssignRole(
  actor: EffectivePermissions,
  targetRoleRaw: string,
): { allowed: boolean; reason?: string } {
  const lower = targetRoleRaw.trim().toLowerCase();
  if (lower === 'superadmin' || lower === 'super_admin' || lower === 'platform_admin') {
    return {
      allowed: false,
      reason: 'A função Super Admin não pode ser atribuída dentro da organização.',
    };
  }
  if (lower === 'owner') {
    return {
      allowed: false,
      reason: 'Não é permitido atribuir a função de Proprietário por este fluxo.',
    };
  }
  if (actor.isSuperAdmin || actor.role === 'owner') {
    return { allowed: true };
  }
  if (!hasPermission(actor, 'team', 'create') && !hasPermission(actor, 'team', 'manage')) {
    return {
      allowed: false,
      reason: 'Sem permissão para gerir funções ou convidar utilizadores.',
    };
  }
  const targetRole = normalizeOrgRole(lower);
  const actorRank = ROLE_HIERARCHY_RANK[actor.role];
  const targetRank = ROLE_HIERARCHY_RANK[targetRole];
  if (actor.role === 'admin' && targetRank <= ROLE_HIERARCHY_RANK.admin) {
    return { allowed: true };
  }
  if (targetRank >= actorRank) {
    return {
      allowed: false,
      reason: `A função "${ROLE_LABELS[actor.role]}" não pode atribuir "${ROLE_LABELS[targetRole]}".`,
    };
  }
  return { allowed: true };
}

/**
 * Impede escalada de privilégios: nenhum utilizador pode delegar permissões
 * superiores às suas próprias permissões efetivas.
 */
export function canGrantPermissions(
  actor: EffectivePermissions,
  requested: PermissionMatrix,
): { allowed: boolean; violations: string[] } {
  if (actor.isSuperAdmin || actor.role === 'owner') {
    return { allowed: true, violations: [] };
  }
  const violations: string[] = [];
  for (const mod of RBAC_MODULES) {
    const reqMod = requested[mod.id] || {};
    for (const action of mod.actions) {
      if (reqMod[action] === true && !hasPermission(actor, mod.id, action)) {
        violations.push(`${mod.label}: ${RBAC_ACTION_LABELS[action]}`);
      }
    }
  }
  return { allowed: violations.length === 0, violations };
}

export function canViewNavItem(
  perms: EffectivePermissions | null | undefined,
  viewId: ViewMode,
  isSuperAdmin = false,
): boolean {
  if (viewId === 'portal') return isSuperAdmin || Boolean(perms?.isSuperAdmin);
  if (!perms) return true;
  if (perms.isSuperAdmin || perms.role === 'owner') return true;

  switch (viewId) {
    case 'dashboard':
      return hasPermission(perms, 'crm', 'view') || hasPermission(perms, 'reports', 'view');
    case 'funil':
    case 'hoje':
    case 'agenda':
    case 'lista':
      return hasPermission(perms, 'crm', 'view');
    case 'campanhas':
      return hasPermission(perms, 'campaigns', 'view');
    case 'empresas':
      return hasPermission(perms, 'enterprise', 'view') || hasPermission(perms, 'team', 'view');
    case 'comunicacao':
      return hasPermission(perms, 'communication', 'view');
    case 'brain':
    case 'ai':
      return hasPermission(perms, 'brain', 'view');
    case 'metas':
      return hasPermission(perms, 'goals', 'view');
    case 'relatorios':
      return hasPermission(perms, 'reports', 'view');
    default:
      return true;
  }
}

export function canViewBrainSection(
  perms: EffectivePermissions | null | undefined,
  section: string,
  isSuperAdmin = false,
): boolean {
  if (!perms || isSuperAdmin || perms.isSuperAdmin || perms.role === 'owner') {
    return true;
  }
  switch (section) {
    case 'chat':
    case 'history':
    case 'agents':
    case 'knowledge':
      return hasPermission(perms, 'brain', 'view');
    case 'communication':
      return hasPermission(perms, 'communication', 'view');
    case 'board':
      return hasPermission(perms, 'board', 'view');
    case 'tasks':
      return hasPermission(perms, 'crm', 'view') || hasPermission(perms, 'brain', 'view');
    case 'analytics':
      return hasPermission(perms, 'reports', 'view');
    case 'settings':
      return hasPermission(perms, 'settings', 'view') || hasPermission(perms, 'brain', 'manage');
    default:
      return true;
  }
}

export function getAuthorizedFallbackView(
  perms: EffectivePermissions | null | undefined,
  isSuperAdmin = false,
): ViewMode {
  const candidates: ViewMode[] = [
    'funil',
    'hoje',
    'dashboard',
    'comunicacao',
    'brain',
    'metas',
    'relatorios',
    'campanhas',
    'empresas',
  ];
  for (const candidate of candidates) {
    if (canViewNavItem(perms, candidate, isSuperAdmin)) {
      return candidate;
    }
  }
  return 'brain';
}

export function canDelegateDataScope(
  actor: EffectivePermissions,
  requestedScope: DataScope,
): boolean {
  if (actor.isSuperAdmin || actor.role === 'owner' || actor.role === 'admin') {
    return true;
  }
  return DATA_SCOPE_RANK[requestedScope] <= DATA_SCOPE_RANK[actor.dataScope];
}

export function filterRecordsByScope<
  T extends { ownerUserId?: string | null; createdBy?: string | null },
>(
  records: T[],
  perms: EffectivePermissions | null | undefined,
  module: RbacModule,
  currentUserId: string,
  teamUserIds?: Set<string> | null,
): T[] {
  if (!perms || perms.isSuperAdmin || perms.role === 'owner' || perms.role === 'admin') {
    return records;
  }
  const scope = getModuleScope(perms, module);
  if (scope === 'all') return records;
  return records.filter((rec) => {
    const ownerId = rec.ownerUserId || rec.createdBy || null;
    if (!ownerId) return true;
    if (ownerId === currentUserId) return true;
    if (scope === 'team' && teamUserIds && teamUserIds.has(ownerId)) return true;
    return false;
  });
}

export function computeLicenseAllowance(params: {
  subscription: OrganizationSubscription | null;
  planConfig: SubscriptionPlanConfig | null | undefined;
  activeMembersCount: number;
  pendingInvitesCount: number;
  isSuperAdmin?: boolean;
}): TeamLicenseSummary {
  const {
    subscription,
    planConfig,
    activeMembersCount,
    pendingInvitesCount,
    isSuperAdmin = false,
  } = params;

  const planCode: 'PRO' | 'ADVANCED' =
    subscription?.planCode === 'ADVANCED' ? 'ADVANCED' : 'PRO';
  const includedSeats =
    planConfig?.includedSeats ?? (planCode === 'ADVANCED' ? 20 : 5);
  const purchasedAdditionalSeats = Math.max(0, subscription?.additionalSeats ?? 0);
  const totalLicensedSeats = includedSeats + purchasedAdditionalSeats;
  const seatsInUse = Math.max(0, activeMembersCount) + Math.max(0, pendingInvitesCount);
  const availableSeats = Math.max(0, totalLicensedSeats - seatsInUse);

  const subStatus = subscription?.status || 'none';
  const isSuspended = Boolean(subscription?.suspendedAt);
  const isExpiredOrBlocked =
    !isSuperAdmin &&
    (isSuspended ||
      subStatus === 'expired' ||
      subStatus === 'cancelled' ||
      subStatus === 'none');

  let blockReason: string | null = null;
  if (isExpiredOrBlocked) {
    if (isSuspended) {
      blockReason = 'A subscrição da organização encontra-se suspensa.';
    } else if (subStatus === 'cancelled') {
      blockReason = 'A subscrição da organização está cancelada.';
    } else if (subStatus === 'expired') {
      blockReason = 'A subscrição ou período experimental expirou.';
    } else {
      blockReason = 'A organização não possui uma subscrição válida para convidar utilizadores.';
    }
  }

  const billingCycle = subscription?.billingCycle === 'monthly' ? 'monthly' : 'annual';
  const additionalSeatUnitPrice =
    billingCycle === 'annual'
      ? Number(
          planConfig?.additionalSeatAnnualPrice && planConfig.additionalSeatAnnualPrice > 0
            ? planConfig.additionalSeatAnnualPrice
            : (planConfig?.additionalSeatMonthlyPrice ?? 0) *
                (planConfig?.annualMonthsMultiplier ?? 10),
        )
      : Number(planConfig?.additionalSeatMonthlyPrice ?? 0);

  const requiresAdditionalSeat = seatsInUse >= totalLicensedSeats;
  const additionalSeatsNeeded = requiresAdditionalSeat
    ? seatsInUse + 1 - totalLicensedSeats
    : 0;

  return {
    planCode,
    subscriptionStatus: subStatus,
    canAddMembers: !isExpiredOrBlocked,
    blockReason,
    includedSeats,
    purchasedAdditionalSeats,
    totalLicensedSeats,
    activeMembersCount: Math.max(0, activeMembersCount),
    pendingInvitesCount: Math.max(0, pendingInvitesCount),
    seatsInUse,
    availableSeats,
    requiresAdditionalSeat,
    additionalSeatsNeeded,
    additionalSeatUnitPrice,
    additionalSeatCurrency: planConfig?.currencyCode || subscription?.currencyCode || 'USD',
    billingCycle,
    estimatedExtraCost: requiresAdditionalSeat ? additionalSeatUnitPrice : 0,
    isPriceConfigured: Boolean(planConfig?.isPriceConfigured && additionalSeatUnitPrice > 0),
  };
}
