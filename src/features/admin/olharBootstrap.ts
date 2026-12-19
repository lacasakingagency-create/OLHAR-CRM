import type { SupabaseClient } from '@supabase/supabase-js';
import {
  fetchUserOrganizationsResult,
  isRealOrganizationUuid,
  supabase as sharedSupabase,
} from '../../lib/supabase';
import type { OrganizationSummary } from '../../types/crm';

export const OLHAR_BOOTSTRAP_OWNER_EMAIL = 'kaluvih@gmail.com';
export const OLHAR_BOOTSTRAP_OWNER_ID = '14577edd-81f4-4851-9ee4-867a5ff67a3f';

export const OLHAR_BOOTSTRAP_ORG_CONFIG = {
  name: 'OLHAR CRM',
  slug: 'olhar-crm',
  productScope: 'olhar-crm' as const,
  isPersonal: false,
};

export interface BootstrapVerificationCheck {
  id: number;
  label: string;
  ok: boolean;
  detail: string;
}

export interface BootstrapExecutionResult {
  ok: boolean;
  alreadyExists?: boolean;
  organizationId?: string;
  organization?: OrganizationSummary | null;
  organizations?: OrganizationSummary[];
  checks: BootstrapVerificationCheck[];
  error?: string;
  executedAt: number;
}

let inFlightBootstrap: Promise<BootstrapExecutionResult> | null = null;

export function isBootstrapOwner(userId?: string | null): boolean {
  return Boolean(userId && userId === OLHAR_BOOTSTRAP_OWNER_ID);
}

export function findExistingOlharOrganization(
  organizations: OrganizationSummary[],
): OrganizationSummary | null {
  return (
    organizations.find((org) => {
      const scopeMatch = (org.productScope || 'olhar-crm') === OLHAR_BOOTSTRAP_ORG_CONFIG.productScope;
      const nonPersonal = !org.isPersonal;
      const normalizedName = (org.name || '').trim().toLowerCase();
      const normalizedSlug = (org.slug || '').trim().toLowerCase();
      return (
        scopeMatch &&
        nonPersonal &&
        (normalizedName === OLHAR_BOOTSTRAP_ORG_CONFIG.name.toLowerCase() ||
          normalizedSlug === OLHAR_BOOTSTRAP_ORG_CONFIG.slug ||
          normalizedSlug.startsWith(`${OLHAR_BOOTSTRAP_ORG_CONFIG.slug}-`))
      );
    }) || null
  );
}

export async function validateOlharOrganizationSetup(params: {
  client: SupabaseClient;
  organizationId: string;
  authenticatedUserId: string;
  defaultOrgIdBefore: string | null;
}): Promise<BootstrapVerificationCheck[]> {
  const { client, organizationId, authenticatedUserId, defaultOrgIdBefore } = params;

  const [orgRes, memberRes, profileRes, agentsRes, policyRes] = await Promise.all([
    client
      .from('organizations')
      .select('id, name, slug, product_scope, is_personal, status, created_by')
      .eq('id', organizationId)
      .maybeSingle(),
    client
      .from('organization_members')
      .select('id, organization_id, user_id, role, status')
      .eq('organization_id', organizationId)
      .eq('user_id', authenticatedUserId)
      .maybeSingle(),
    client
      .from('profiles')
      .select('id, default_organization_id')
      .eq('id', authenticatedUserId)
      .maybeSingle(),
    client
      .from('ai_agents')
      .select('id, organization_id, product_scope, slug')
      .eq('organization_id', organizationId),
    client
      .from('ai_execution_policies')
      .select('id, organization_id, product_scope, is_default, allow_autonomous, allow_external_actions')
      .eq('organization_id', organizationId)
      .eq('is_default', true),
  ]);

  const orgRow = orgRes.data as Record<string, unknown> | null;
  const memberRow = memberRes.data as Record<string, unknown> | null;
  const profileRow = profileRes.data as Record<string, unknown> | null;
  const agents = (Array.isArray(agentsRes.data) ? agentsRes.data : []) as Record<string, unknown>[];
  const policies = (Array.isArray(policyRes.data) ? policyRes.data : []) as Record<string, unknown>[];
  const defaultPolicy = policies[0] || null;

  const defaultOrgAfter = profileRow?.default_organization_id
    ? String(profileRow.default_organization_id)
    : null;
  const defaultOrgOk = profileRes.error
    ? false
    : defaultOrgIdBefore === null
      ? defaultOrgAfter === organizationId
      : Boolean(defaultOrgAfter);
  const defaultOrgDetail = profileRes.error
    ? `Erro ao consultar profiles: ${profileRes.error.message}`
    : defaultOrgIdBefore === null
      ? defaultOrgAfter === organizationId
        ? `Atualizado para ${defaultOrgAfter}`
        : `Esperado ${organizationId}, obtido ${defaultOrgAfter || 'vazio'}`
      : `Perfil já tinha default_organization_id=${defaultOrgIdBefore} (mantido: ${defaultOrgAfter || 'vazio'})`;

  const agentsSameOrg =
    agents.length === 9 && agents.every((a) => String(a.organization_id || '') === organizationId);
  const agentsSameScope =
    agents.length > 0 && agents.every((a) => String(a.product_scope || '') === 'olhar-crm');
  const agentsWithWrongScope = agents.filter((a) => String(a.product_scope || '') !== 'olhar-crm');

  return [
    {
      id: 1,
      label: 'Organização criada em public.organizations',
      ok: !orgRes.error && Boolean(orgRow?.id),
      detail: orgRes.error
        ? `Erro: ${orgRes.error.message}`
        : orgRow?.id
          ? `UUID=${String(orgRow.id)} · nome="${String(orgRow.name || '')}" · slug="${String(orgRow.slug || '')}"`
          : 'Registo não encontrado em public.organizations.',
    },
    {
      id: 2,
      label: 'product_scope = olhar-crm',
      ok: !orgRes.error && String(orgRow?.product_scope || '') === 'olhar-crm',
      detail: orgRes.error
        ? `Erro: ${orgRes.error.message}`
        : `Valor encontrado: ${String(orgRow?.product_scope ?? 'vazio')}`,
    },
    {
      id: 3,
      label: 'created_by corresponde ao utilizador autenticado',
      ok: !orgRes.error && String(orgRow?.created_by || '') === authenticatedUserId,
      detail: orgRes.error
        ? `Erro: ${orgRes.error.message}`
        : `created_by=${String(orgRow?.created_by ?? 'vazio')}`,
    },
    {
      id: 4,
      label: 'Existe membership em organization_members',
      ok: !memberRes.error && Boolean(memberRow?.id),
      detail: memberRes.error
        ? `Erro: ${memberRes.error.message}`
        : memberRow?.id
          ? `Membership ID=${String(memberRow.id)}`
          : 'Membership não encontrada para este utilizador.',
    },
    {
      id: 5,
      label: 'role = owner',
      ok: !memberRes.error && String(memberRow?.role || '') === 'owner',
      detail: memberRes.error
        ? `Erro: ${memberRes.error.message}`
        : `role=${String(memberRow?.role ?? 'vazio')}`,
    },
    {
      id: 6,
      label: 'status = active',
      ok: !memberRes.error && String(memberRow?.status || '') === 'active',
      detail: memberRes.error
        ? `Erro: ${memberRes.error.message}`
        : `status=${String(memberRow?.status ?? 'vazio')}`,
    },
    {
      id: 7,
      label: 'default_organization_id atualizado no perfil (caso estivesse vazio)',
      ok: defaultOrgOk,
      detail: defaultOrgDetail,
    },
    {
      id: 8,
      label: 'Existem nove agentes em ai_agents',
      ok: !agentsRes.error && agents.length === 9,
      detail: agentsRes.error
        ? `Erro: ${agentsRes.error.message}`
        : `Total encontrado: ${agents.length} agente(s)`,
    },
    {
      id: 9,
      label: 'Os nove agentes pertencem à organização criada',
      ok: !agentsRes.error && agentsSameOrg,
      detail: agentsRes.error
        ? `Erro: ${agentsRes.error.message}`
        : agentsSameOrg
          ? `9/9 vinculados a ${organizationId}`
          : `${agents.filter((a) => String(a.organization_id || '') === organizationId).length}/${agents.length} vinculados à organização`,
    },
    {
      id: 10,
      label: 'Todos os agentes têm product_scope = olhar-crm',
      ok: !agentsRes.error && agents.length > 0 && agentsSameScope,
      detail: agentsRes.error
        ? `Erro: ${agentsRes.error.message}`
        : agents.length === 0
          ? 'Sem agentes para verificar.'
          : agentsSameScope
            ? `${agents.length}/${agents.length} com product_scope=olhar-crm`
            : `${agentsWithWrongScope.length} agente(s) com product_scope diferente`,
    },
    {
      id: 11,
      label: 'Existe uma política padrão em ai_execution_policies',
      ok: !policyRes.error && policies.length === 1,
      detail: policyRes.error
        ? `Erro: ${policyRes.error.message}`
        : defaultPolicy
          ? `${policies.length} política(s) padrão · ID=${String(defaultPolicy.id)} · scope=${String(defaultPolicy.product_scope || '')}`
          : 'Nenhuma política com is_default=true encontrada.',
    },
    {
      id: 12,
      label: 'allow_autonomous = false',
      ok: !policyRes.error && Boolean(defaultPolicy) && defaultPolicy?.allow_autonomous === false,
      detail: policyRes.error
        ? `Erro: ${policyRes.error.message}`
        : defaultPolicy
          ? `allow_autonomous=${String(defaultPolicy.allow_autonomous)}`
          : 'Política padrão ausente.',
    },
    {
      id: 13,
      label: 'allow_external_actions = false',
      ok: !policyRes.error && Boolean(defaultPolicy) && defaultPolicy?.allow_external_actions === false,
      detail: policyRes.error
        ? `Erro: ${policyRes.error.message}`
        : defaultPolicy
          ? `allow_external_actions=${String(defaultPolicy.allow_external_actions)}`
          : 'Política padrão ausente.',
    },
  ];
}

export async function createAndValidateOlharOrganization(
  clientOverride?: SupabaseClient | null,
): Promise<BootstrapExecutionResult> {
  if (inFlightBootstrap) {
    return inFlightBootstrap;
  }

  const run = async (): Promise<BootstrapExecutionResult> => {
    const client = clientOverride ?? sharedSupabase;
    if (!client) {
      return {
        ok: false,
        checks: [],
        error:
          'Cliente Supabase não configurado (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY ausentes).',
        executedAt: Date.now(),
      };
    }

    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    const sessionUser = sessionData?.session?.user;
    if (sessionError || !sessionUser) {
      return {
        ok: false,
        checks: [],
        error:
          sessionError?.message ||
          'Sessão autenticada inválida ou expirada. Inicie sessão novamente.',
        executedAt: Date.now(),
      };
    }

    if (!isBootstrapOwner(sessionUser.id)) {
      return {
        ok: false,
        checks: [],
        error:
          'Acesso negado: apenas o utilizador proprietário autorizado pode executar esta inicialização.',
        executedAt: Date.now(),
      };
    }

    const existingRes = await fetchUserOrganizationsResult(sessionUser.id, client);
    if (existingRes.organizations === null) {
      return {
        ok: false,
        checks: [],
        error:
          existingRes.error ||
          'Não foi possível verificar organizações existentes antes da criação.',
        executedAt: Date.now(),
      };
    }

    const existingOlhar = findExistingOlharOrganization(existingRes.organizations);
    if (existingOlhar) {
      const checks = await validateOlharOrganizationSetup({
        client,
        organizationId: existingOlhar.id,
        authenticatedUserId: sessionUser.id,
        defaultOrgIdBefore: existingOlhar.id,
      });
      return {
        ok: true,
        alreadyExists: true,
        organizationId: existingOlhar.id,
        organization: existingOlhar,
        organizations: existingRes.organizations,
        checks,
        executedAt: Date.now(),
      };
    }

    const { data: profileBefore } = await client
      .from('profiles')
      .select('default_organization_id')
      .eq('id', sessionUser.id)
      .maybeSingle();

    const defaultOrgIdBefore = profileBefore?.default_organization_id
      ? String(profileBefore.default_organization_id)
      : null;

    const { data, error } = await client.rpc('create_organization_with_owner', {
      p_name: OLHAR_BOOTSTRAP_ORG_CONFIG.name,
      p_slug: OLHAR_BOOTSTRAP_ORG_CONFIG.slug,
      p_product_scope: OLHAR_BOOTSTRAP_ORG_CONFIG.productScope,
      p_is_personal: OLHAR_BOOTSTRAP_ORG_CONFIG.isPersonal,
    });

    if (error || !data) {
      return {
        ok: false,
        checks: [],
        error:
          error?.message ||
          'A função RPC create_organization_with_owner não devolveu um UUID válido.',
        executedAt: Date.now(),
      };
    }

    const organizationId = String(data).trim();
    if (!isRealOrganizationUuid(organizationId)) {
      return {
        ok: false,
        checks: [],
        error: `UUID inválido devolvido pela função RPC: "${organizationId}".`,
        executedAt: Date.now(),
      };
    }

    const [checks, refreshedOrgsRes] = await Promise.all([
      validateOlharOrganizationSetup({
        client,
        organizationId,
        authenticatedUserId: sessionUser.id,
        defaultOrgIdBefore,
      }),
      fetchUserOrganizationsResult(sessionUser.id, client),
    ]);

    const refreshedOrgs = refreshedOrgsRes.organizations || [];
    const createdOrg =
      refreshedOrgs.find((o) => o.id === organizationId) || {
        id: organizationId,
        name: OLHAR_BOOTSTRAP_ORG_CONFIG.name,
        slug: OLHAR_BOOTSTRAP_ORG_CONFIG.slug,
        productScope: OLHAR_BOOTSTRAP_ORG_CONFIG.productScope,
        role: 'owner' as const,
        isPersonal: false,
      };

    const allPassed = checks.every((c) => c.ok);
    const failedCount = checks.filter((c) => !c.ok).length;

    return {
      ok: allPassed,
      organizationId,
      organization: createdOrg,
      organizations: refreshedOrgs.length > 0 ? refreshedOrgs : [createdOrg],
      checks,
      error: allPassed
        ? undefined
        : `Organização criada (${organizationId}), mas ${failedCount} verificação(ões) falharam.`,
      executedAt: Date.now(),
    };
  };

  inFlightBootstrap = run().finally(() => {
    inFlightBootstrap = null;
  });

  return inFlightBootstrap;
}
