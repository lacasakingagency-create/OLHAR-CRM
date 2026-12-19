import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  Channel,
  ClientContact,
  ClientRecord,
  ContactResult,
  CrmActivity,
  CrmAppointment,
  CrmSettings,
  Lead,
  LeadEvent,
  OrganizationMemberRecord,
  OrganizationSummary,
  OrgRole,
  Stage,
  ThemePreference,
  UserProfile,
} from '../../types/crm';

export type ProductScope = 'olhar-crm' | 'redeaula-crm';

const viteEnv =
  typeof import.meta !== 'undefined' &&
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    : undefined;

const supabaseUrl = viteEnv?.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = viteEnv?.VITE_SUPABASE_ANON_KEY?.trim();

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('your-project-id') &&
    !supabaseAnonKey.includes('your-supabase-anon-key'),
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    })
  : null;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isRealOrganizationUuid(
  organizationId?: string | null,
): organizationId is string {
  return Boolean(organizationId && UUID_REGEX.test(organizationId));
}

export function isSchemaMissingError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === '42703' ||
    error.code === '42883' ||
    error.code === 'PGRST205' ||
    error.code === 'PGRST204' ||
    error.code === 'PGRST202' ||
    /does not exist|schema cache|column .* of relation|could not find the function/i.test(
      error.message || '',
    )
  );
}

function toEpochMs(value: unknown, fallback = Date.now()): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const asNum = Number(value);
    if (Number.isFinite(asNum)) return asNum;
    const parsed = new Date(value).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toNullableEpochMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const asNum = Number(value);
    if (Number.isFinite(asNum)) return asNum;
    const parsed = new Date(value).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

async function sha256Hex(raw: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = new TextEncoder().encode(raw);
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const nodeCrypto = await import('node:crypto');
  return nodeCrypto.createHash('sha256').update(raw).digest('hex');
}

function getClient(override?: SupabaseClient | null): SupabaseClient | null {
  return override || supabase;
}

export async function fetchUserProfile(
  userId: string,
  clientOverride?: SupabaseClient | null,
): Promise<UserProfile | null> {
  const client = getClient(clientOverride);
  if (!client) return null;

  const { data, error } = await client
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (error || !data) return null;
  return {
    id: String(data.id),
    email: data.email ? String(data.email) : undefined,
    fullName: String(data.full_name || 'Utilizador'),
    avatarUrl: data.avatar_url ? String(data.avatar_url) : undefined,
    phone:
      data.phone_e164
        ? String(data.phone_e164)
        : data.phone
          ? String(data.phone)
          : undefined,
    defaultOrganizationId: data.default_organization_id
      ? String(data.default_organization_id)
      : undefined,
    preferredLanguage:
      data.locale
        ? String(data.locale)
        : data.preferred_language
          ? String(data.preferred_language)
          : 'pt-PT',
    createdAt: toEpochMs(data.created_at),
    updatedAt: toEpochMs(data.updated_at),
  };
}

export async function updateUserProfile(
  userId: string,
  patch: Partial<
    Pick<UserProfile, 'fullName' | 'phone' | 'preferredLanguage' | 'defaultOrganizationId'>
  >,
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client) return { ok: false, error: 'Supabase não configurado.' };

  const payload: Record<string, unknown> = {};
  if (patch.fullName !== undefined) payload.full_name = patch.fullName;
  if (patch.phone !== undefined) payload.phone_e164 = patch.phone || null;
  if (patch.preferredLanguage !== undefined) payload.locale = patch.preferredLanguage;
  if (patch.defaultOrganizationId !== undefined) {
    payload.default_organization_id = patch.defaultOrganizationId || null;
  }

  const { error } = await client
    .from('profiles')
    .update(payload)
    .eq('id', userId);

  return { ok: !error, error: error?.message };
}

export async function fetchUserOrganizationsResult(
  userId: string,
  clientOverride?: SupabaseClient | null,
): Promise<{
  organizations: OrganizationSummary[] | null;
  schemaReady: boolean;
  error?: string;
}> {
  const client = getClient(clientOverride);
  if (!client) {
    return {
      organizations: null,
      schemaReady: false,
      error: 'Cliente Supabase não configurado.',
    };
  }

  const { data: memberships, error: memberErr } = await client
    .from('organization_members')
    .select('organization_id, role, status')
    .eq('user_id', userId)
    .eq('status', 'active');

  if (memberErr) {
    if (isSchemaMissingError(memberErr)) {
      return {
        organizations: null,
        schemaReady: false,
        error: 'Tabelas multi-tenant ainda não aplicadas no Supabase.',
      };
    }
    return {
      organizations: null,
      schemaReady: true,
      error: `Erro ao consultar organizações do utilizador: ${memberErr.message}`,
    };
  }

  if (!memberships || memberships.length === 0) {
    return { organizations: [], schemaReady: true };
  }

  const orgIds = memberships.map((m) => String(m.organization_id));
  const { data: orgRows, error: orgErr } = await client
    .from('organizations')
    .select('id, name, slug, product_scope, is_personal, status')
    .in('id', orgIds);

  if (orgErr) {
    if (isSchemaMissingError(orgErr)) {
      return {
        organizations: null,
        schemaReady: false,
        error: 'Tabelas multi-tenant ainda não aplicadas no Supabase.',
      };
    }
    return {
      organizations: null,
      schemaReady: true,
      error: `Erro ao carregar organizações: ${orgErr.message}`,
    };
  }

  if (!orgRows) {
    return { organizations: [], schemaReady: true };
  }

  const roleByOrg = new Map<string, OrgRole>();
  for (const m of memberships) {
    roleByOrg.set(String(m.organization_id), (m.role as OrgRole) || 'agent');
  }

  return {
    schemaReady: true,
    organizations: orgRows
      .filter((org) => !org.status || org.status === 'active')
      .map((org) => ({
        id: String(org.id),
        name: String(org.name || 'Organização'),
        slug: org.slug ? String(org.slug) : undefined,
        productScope: org.product_scope ? String(org.product_scope) : 'olhar-crm',
        role: roleByOrg.get(String(org.id)) || 'agent',
        isPersonal: Boolean(org.is_personal),
      })),
  };
}

export async function fetchUserOrganizations(
  userId: string,
  clientOverride?: SupabaseClient | null,
): Promise<OrganizationSummary[] | null> {
  const res = await fetchUserOrganizationsResult(userId, clientOverride);
  return res.organizations;
}

export async function createWorkspaceOrganization(
  params: {
    name: string;
    productScope?: ProductScope;
    isPersonal?: boolean;
  },
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; organizationId?: string; error?: string }> {
  const client = getClient(clientOverride);
  if (!client) return { ok: false, error: 'Supabase não configurado.' };

  const { data, error } = await client.rpc('create_organization_with_owner', {
    p_name: params.name,
    p_product_scope: params.productScope || 'olhar-crm',
    p_is_personal: Boolean(params.isPersonal),
  });

  if (error || !data) {
    return {
      ok: false,
      error: error?.message || 'Não foi possível criar a organização.',
    };
  }
  return { ok: true, organizationId: String(data) };
}

export async function ensureUserWorkspaceOrganization(
  userId: string,
  displayName?: string,
  email?: string,
  clientOverride?: SupabaseClient | null,
  options?: { autoCreatePersonal?: boolean },
): Promise<{
  activeOrganization: OrganizationSummary | null;
  organizations: OrganizationSummary[];
  schemaReady: boolean;
  error?: string;
}> {
  const client = getClient(clientOverride);
  if (!client) {
    return {
      activeOrganization: null,
      organizations: [],
      schemaReady: false,
      error: 'Cliente Supabase não configurado.',
    };
  }

  const orgRes = await fetchUserOrganizationsResult(userId, client);
  if (orgRes.organizations === null) {
    return {
      activeOrganization: null,
      organizations: [],
      schemaReady: orgRes.schemaReady,
      error:
        orgRes.error || 'Tabelas multi-tenant ainda não aplicadas no Supabase.',
    };
  }
  const orgs = orgRes.organizations;

  if (orgs.length === 0) {
    if (options?.autoCreatePersonal === false) {
      return {
        activeOrganization: null,
        organizations: [],
        schemaReady: true,
      };
    }
    const label = displayName?.trim() || (email ? email.split('@')[0] : 'Workspace');
    const created = await createWorkspaceOrganization(
      {
        name: `Organização de ${label}`,
        productScope: 'olhar-crm',
        isPersonal: true,
      },
      client,
    );

    if (created.ok) {
      const refreshed = await fetchUserOrganizations(userId, client);
      if (refreshed && refreshed.length > 0) {
        const picked =
          refreshed.find((o) => o.id === created.organizationId) || refreshed[0];
        return {
          activeOrganization: picked,
          organizations: refreshed,
          schemaReady: true,
        };
      }
    }
    return {
      activeOrganization: null,
      organizations: [],
      schemaReady: true,
      error: created.error,
    };
  }

  const profile = await fetchUserProfile(userId, client);
  const preferred = profile?.defaultOrganizationId
    ? orgs.find((o) => o.id === profile.defaultOrganizationId)
    : undefined;

  return {
    activeOrganization: preferred || orgs[0],
    organizations: orgs,
    schemaReady: true,
  };
}

export async function fetchOrganizationMembers(
  organizationId: string,
  clientOverride?: SupabaseClient | null,
): Promise<OrganizationMemberRecord[]> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(organizationId)) return [];

  const { data, error } = await client
    .from('organization_members')
    .select('id, organization_id, user_id, role, status, display_name, created_at')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: true });

  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id),
    userId: String(row.user_id),
    role: (row.role as OrgRole) || 'agent',
    status: (row.status as OrganizationMemberRecord['status']) || 'active',
    displayName: String(row.display_name || 'Membro'),
    joinedAt: toEpochMs(row.created_at),
  }));
}

export async function inviteOrganizationMember(
  params: {
    organizationId: string;
    email: string;
    role: OrgRole;
    invitedByUserId: string;
  },
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; token?: string; invitationId?: string; error?: string }> {
  const client = getClient(clientOverride);
  if (!client) return { ok: false, error: 'Supabase não configurado.' };

  const rpcRes = await client.rpc('create_organization_invitation', {
    p_organization_id: params.organizationId,
    p_email: params.email.trim().toLowerCase(),
    p_role: params.role,
    p_expires_in_days: 7,
  });

  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
    const payload = rpcRes.data as {
      ok?: boolean;
      invitation_id?: string;
      token?: string;
      error?: string;
    };
    if (payload.ok && payload.token) {
      return {
        ok: true,
        invitationId: payload.invitation_id,
        token: payload.token,
      };
    }
    return {
      ok: false,
      error: payload.error || 'Erro ao gerar convite na organização.',
    };
  }

  // Fallback para clientes simulados que ainda não definam create_organization_invitation RPC
  if (rpcRes.error && !isSchemaMissingError(rpcRes.error)) {
    return { ok: false, error: rpcRes.error.message };
  }

  const rawToken =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `inv-${crypto.randomUUID()}`
      : `inv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();

  const { data, error } = await client
    .from('organization_invitations')
    .insert({
      organization_id: params.organizationId,
      email: params.email.trim().toLowerCase(),
      role: params.role,
      invited_by: params.invitedByUserId,
      token_hash: tokenHash,
      status: 'pending',
      expires_at: expiresAt,
    })
    .select('id')
    .single();

  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    invitationId: data?.id ? String(data.id) : undefined,
    token: rawToken,
  };
}

export async function acceptOrganizationInvitation(
  token: string,
  clientOverride?: SupabaseClient | null,
): Promise<{
  ok: boolean;
  organizationId?: string;
  status?: string;
  error?: string;
}> {
  const client = getClient(clientOverride);
  if (!client) return { ok: false, error: 'Supabase não configurado.' };

  const { data, error } = await client.rpc('accept_organization_invitation', {
    p_token: token,
  });

  if (error || !data) {
    return {
      ok: false,
      error: error?.message || 'Convite inválido ou expirado.',
    };
  }

  if (typeof data === 'object') {
    const res = data as {
      ok?: boolean;
      organization_id?: string;
      status?: string;
      error?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        organizationId: res.organization_id,
        error: res.error || 'Não foi possível aceitar o convite.',
      };
    }
    return {
      ok: true,
      status: res.status || 'accepted',
      organizationId: res.organization_id,
    };
  }

  return { ok: true, status: 'accepted', organizationId: String(data) };
}

interface DbLeadRow {
  id: string;
  user_id: string;
  organization_id: string;
  client_id?: string | null;
  name: string;
  contact: string;
  phone: string;
  email: string | null;
  product: string;
  stage: string;
  source: string;
  estimated_value: number | null;
  general_notes: string | null;
  next_t: number | null;
  next_label: string | null;
  next_topic: string | null;
  created_at: number;
  updated_at: number;
}

interface DbEventRow {
  id: string;
  lead_id: string;
  user_id: string;
  organization_id: string;
  t: number;
  type: string;
  res: string;
  note: string;
  appt: number | null;
}

interface DbClientContactRow {
  id: string;
  lead_id: string;
  user_id: string;
  organization_id: string;
  client_id?: string | null;
  name: string;
  phone: string;
  email: string | null;
  role: string | null;
  preferred_channel?: string | null;
  created_at: number;
}

export async function fetchSupabaseLeadsResult(
  userId: string,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<{ leads: Lead[] | null; error?: string }> {
  const client = getClient(clientOverride);
  if (!client) {
    return { leads: null, error: 'Cliente Supabase não configurado.' };
  }
  if (!isRealOrganizationUuid(organizationId)) {
    return { leads: null, error: 'Organização ativa inválida ou ainda não resolvida.' };
  }

  const [
    { data: leadRows, error: leadsError },
    { data: eventRows, error: eventsError },
    { data: contactRows, error: contactsError },
  ] = await Promise.all([
    client
      .from('leads')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('product_scope', productScope)
      .order('updated_at', { ascending: false }),
    client
      .from('lead_events')
      .select('*')
      .eq('organization_id', organizationId)
      .order('t', { ascending: true }),
    client
      .from('client_contacts')
      .select('*')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: true }),
  ]);

  if (leadsError) {
    return { leads: null, error: `Erro ao carregar leads: ${leadsError.message}` };
  }
  if (eventsError) {
    return { leads: null, error: `Erro ao carregar eventos de leads: ${eventsError.message}` };
  }
  if (contactsError) {
    return { leads: null, error: `Erro ao carregar contactos de clientes: ${contactsError.message}` };
  }
  if (!leadRows) {
    return { leads: [] };
  }

  const eventsByLead = new Map<string, LeadEvent[]>();
  for (const row of (eventRows || []) as DbEventRow[]) {
    const list = eventsByLead.get(row.lead_id) || [];
    list.push({
      id: row.id,
      t: Number(row.t),
      type: row.type as Channel,
      res: row.res as ContactResult,
      note: row.note || '',
      appt: row.appt !== null ? Number(row.appt) : null,
    });
    eventsByLead.set(row.lead_id, list);
  }

  const contactsByLead = new Map<string, ClientContact[]>();
  for (const row of (contactRows || []) as DbClientContactRow[]) {
    const list = contactsByLead.get(row.lead_id) || [];
    list.push({
      id: row.id,
      name: row.name,
      phone: row.phone || '',
      email: row.email || undefined,
      role: row.role || undefined,
      preferredChannel: (row.preferred_channel as Channel) || 'Chamada',
      createdAt: Number(row.created_at),
    });
    contactsByLead.set(row.lead_id, list);
  }

  void userId;

  return {
    leads: (leadRows as DbLeadRow[]).map((r) => ({
      id: r.id,
      organizationId: r.organization_id || organizationId,
      clientId: r.client_id || undefined,
      name: r.name,
      contact: r.contact || '',
      phone: r.phone || '',
      email: r.email || undefined,
      contacts: contactsByLead.get(r.id) || [],
      product: r.product,
      stage: r.stage as Stage,
      source: r.source,
      estimatedValue:
        r.estimated_value !== null ? Number(r.estimated_value) : undefined,
      generalNotes: r.general_notes || undefined,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
      next:
        r.next_t !== null && r.next_label
          ? {
              t: Number(r.next_t),
              label: r.next_label,
              topic: r.next_topic || undefined,
            }
          : null,
      events: eventsByLead.get(r.id) || [],
    })),
  };
}

export async function fetchSupabaseLeads(
  userId: string,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<Lead[] | null> {
  const res = await fetchSupabaseLeadsResult(
    userId,
    organizationId,
    clientOverride,
    productScope,
  );
  return res.leads;
}

export async function upsertSupabaseLead(
  userId: string,
  lead: Lead,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client) return { ok: false, error: 'Supabase não configurado.' };

  const effectiveOrgId = isRealOrganizationUuid(organizationId)
    ? organizationId
    : isRealOrganizationUuid(lead.organizationId)
      ? lead.organizationId
      : undefined;

  if (!effectiveOrgId) {
    return { ok: false, error: 'Organização ativa obrigatória para gravar lead.' };
  }

  const payload: Record<string, unknown> = {
    id: String(lead.id),
    organization_id: effectiveOrgId,
    product_scope: productScope,
    user_id: userId,
    client_id: lead.clientId || null,
    name: lead.name,
    contact: lead.contact,
    phone: lead.phone,
    email: lead.email || null,
    product: lead.product,
    stage: lead.stage,
    source: lead.source,
    estimated_value: lead.estimatedValue ?? null,
    general_notes: lead.generalNotes || null,
    next_t: lead.next ? lead.next.t : null,
    next_label: lead.next ? lead.next.label : null,
    next_topic: lead.next?.topic || null,
    created_at: lead.createdAt,
    updated_at: lead.updatedAt,
  };

  const { error } = await client.from('leads').upsert(payload, { onConflict: 'id' });
  if (error) {
    return { ok: false, error: error.message };
  }

  if (lead.contacts && lead.contacts.length > 0) {
    const contactResults = await Promise.all(
      lead.contacts.map((c) =>
        upsertSupabaseClientContact(
          userId,
          lead.id,
          c,
          effectiveOrgId,
          client,
          lead.clientId,
        ),
      ),
    );
    const failedContact = contactResults.find((r) => !r.ok);
    if (failedContact) return failedContact;
  }

  return { ok: true };
}

export async function upsertSupabaseClientContact(
  userId: string,
  leadId: string,
  contact: ClientContact,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
  clientId?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(organizationId)) {
    return { ok: false, error: 'Organização inválida ou Supabase não configurado.' };
  }

  const payload: Record<string, unknown> = {
    id: contact.id,
    organization_id: organizationId,
    client_id: clientId || null,
    lead_id: String(leadId),
    user_id: userId,
    name: contact.name,
    phone: contact.phone,
    email: contact.email || null,
    role: contact.role || null,
    preferred_channel: contact.preferredChannel,
    created_at: contact.createdAt,
  };

  const { error } = await client
    .from('client_contacts')
    .upsert(payload, { onConflict: 'id' });

  return { ok: !error, error: error?.message };
}

export async function insertSupabaseEvent(
  userId: string,
  leadId: string,
  ev: LeadEvent,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(organizationId)) {
    return { ok: false, error: 'Organização inválida ou Supabase não configurado.' };
  }

  const payload: Record<string, unknown> = {
    id: ev.id,
    organization_id: organizationId,
    lead_id: String(leadId),
    user_id: userId,
    t: ev.t,
    type: ev.type,
    res: ev.res,
    note: ev.note,
    appt: ev.appt,
  };

  const { error } = await client
    .from('lead_events')
    .upsert(payload, { onConflict: 'id' });

  return { ok: !error, error: error?.message };
}

export async function deleteSupabaseLead(
  userId: string,
  leadId: string,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(organizationId)) {
    return { ok: false, error: 'Organização inválida ou Supabase não configurado.' };
  }

  void userId;
  const { data, error } = await client
    .from('leads')
    .delete()
    .eq('id', String(leadId))
    .eq('organization_id', organizationId)
    .eq('product_scope', productScope)
    .select('id');

  if (error) {
    return { ok: false, error: error.message };
  }
  if (!Array.isArray(data) || data.length === 0) {
    return {
      ok: false,
      error: 'Lead não encontrado ou sem permissão RLS para eliminar.',
    };
  }

  return { ok: true };
}

export async function fetchSupabaseClients(
  organizationId: string,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<ClientRecord[]> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(organizationId)) return [];

  const { data, error } = await client
    .from('clients')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('product_scope', productScope)
    .order('updated_at', { ascending: false });

  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id),
    createdByUserId: row.created_by
      ? String(row.created_by)
      : row.created_by_user_id
        ? String(row.created_by_user_id)
        : undefined,
    name: String(row.name),
    industry: row.industry ? String(row.industry) : undefined,
    taxId: row.tax_id ? String(row.tax_id) : undefined,
    primaryContactName: row.primary_contact_name
      ? String(row.primary_contact_name)
      : undefined,
    phone: String(row.primary_phone || row.phone || ''),
    email: row.primary_email
      ? String(row.primary_email)
      : row.email
        ? String(row.email)
        : undefined,
    status: (row.status as ClientRecord['status']) || 'prospect',
    notes: row.notes ? String(row.notes) : undefined,
    createdAt: toEpochMs(row.created_at),
    updatedAt: toEpochMs(row.updated_at),
  }));
}

export async function upsertSupabaseClient(
  clientRecord: ClientRecord,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(clientRecord.organizationId)) {
    return { ok: false, error: 'Organização inválida ou Supabase não configurado.' };
  }

  const { error } = await client.from('clients').upsert(
    {
      id: clientRecord.id,
      organization_id: clientRecord.organizationId,
      product_scope: productScope,
      created_by: clientRecord.createdByUserId || null,
      name: clientRecord.name,
      industry: clientRecord.industry || null,
      tax_id: clientRecord.taxId || null,
      primary_contact_name: clientRecord.primaryContactName || null,
      primary_phone: clientRecord.phone || '',
      primary_email: clientRecord.email || null,
      status: clientRecord.status,
      notes: clientRecord.notes || null,
    },
    { onConflict: 'id' },
  );

  return { ok: !error, error: error?.message };
}

export async function fetchSupabaseActivities(
  organizationId: string,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<CrmActivity[]> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(organizationId)) return [];

  const { data, error } = await client
    .from('activities')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('product_scope', productScope)
    .order('created_at', { ascending: false });

  if (error || !data) return [];
  return data.map((row) => {
    const rawPriority = String(row.priority || 'normal');
    const priority: CrmActivity['priority'] =
      rawPriority === 'normal'
        ? 'medium'
        : (rawPriority as CrmActivity['priority']);

    return {
      id: String(row.id),
      organizationId: String(row.organization_id),
      leadId: row.lead_id ? String(row.lead_id) : undefined,
      clientId: row.client_id ? String(row.client_id) : undefined,
      assignedUserId: row.assigned_user_id ? String(row.assigned_user_id) : undefined,
      type: (row.activity_type || row.type) as CrmActivity['type'],
      title: String(row.title),
      description: row.description ? String(row.description) : undefined,
      status: row.status as CrmActivity['status'],
      priority,
      dueAt: toNullableEpochMs(row.due_at),
      completedAt: toNullableEpochMs(row.completed_at),
      createdAt: toEpochMs(row.created_at),
      updatedAt: toEpochMs(row.updated_at),
    };
  });
}

export async function upsertSupabaseActivity(
  activity: CrmActivity,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(activity.organizationId)) {
    return { ok: false, error: 'Organização inválida ou Supabase não configurado.' };
  }

  const dbPriority = activity.priority === 'medium' ? 'normal' : activity.priority;

  const { error } = await client.from('activities').upsert(
    {
      id: activity.id,
      organization_id: activity.organizationId,
      product_scope: productScope,
      lead_id: activity.leadId || null,
      client_id: activity.clientId || null,
      assigned_user_id: activity.assignedUserId || null,
      created_by: activity.assignedUserId || null,
      activity_type: activity.type,
      title: activity.title,
      description: activity.description || '',
      status: activity.status,
      priority: dbPriority,
      due_at:
        activity.dueAt !== null && activity.dueAt !== undefined
          ? new Date(activity.dueAt).toISOString()
          : null,
      completed_at:
        activity.completedAt !== null && activity.completedAt !== undefined
          ? new Date(activity.completedAt).toISOString()
          : null,
    },
    { onConflict: 'id' },
  );

  return { ok: !error, error: error?.message };
}

export async function fetchSupabaseAppointments(
  organizationId: string,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<CrmAppointment[]> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(organizationId)) return [];

  const { data, error } = await client
    .from('appointments')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('product_scope', productScope)
    .order('starts_at', { ascending: true });

  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id),
    leadId: row.lead_id ? String(row.lead_id) : undefined,
    clientId: row.client_id ? String(row.client_id) : undefined,
    organizerUserId: row.organizer_user_id
      ? String(row.organizer_user_id)
      : undefined,
    title: String(row.title),
    description: row.topic
      ? String(row.topic)
      : row.description
        ? String(row.description)
        : undefined,
    channel: (row.channel as Channel) || 'Visita',
    locationOrLink: row.meeting_url
      ? String(row.meeting_url)
      : row.location
        ? String(row.location)
        : undefined,
    startsAt: toEpochMs(row.starts_at),
    endsAt: toNullableEpochMs(row.ends_at),
    status: row.status as CrmAppointment['status'],
    reminderSent: false,
    createdAt: toEpochMs(row.created_at),
    updatedAt: toEpochMs(row.updated_at),
  }));
}

export async function upsertSupabaseAppointment(
  appt: CrmAppointment,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(appt.organizationId)) {
    return { ok: false, error: 'Organização inválida ou Supabase não configurado.' };
  }

  const isUrl = Boolean(appt.locationOrLink && /^https?:\/\//i.test(appt.locationOrLink));

  const { error } = await client.from('appointments').upsert(
    {
      id: appt.id,
      organization_id: appt.organizationId,
      product_scope: productScope,
      lead_id: appt.leadId || null,
      client_id: appt.clientId || null,
      organizer_user_id: appt.organizerUserId || null,
      title: appt.title,
      topic: appt.description || null,
      location: !isUrl ? appt.locationOrLink || null : null,
      meeting_url: isUrl ? appt.locationOrLink || null : null,
      starts_at: new Date(appt.startsAt).toISOString(),
      ends_at:
        appt.endsAt !== null && appt.endsAt !== undefined
          ? new Date(appt.endsAt).toISOString()
          : null,
      status: appt.status,
      notes: appt.description || null,
    },
    { onConflict: 'id' },
  );

  return { ok: !error, error: error?.message };
}

export async function fetchSupabaseSettingsResult(
  userId: string,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<{ settings: Partial<CrmSettings> | null; error?: string }> {
  const client = getClient(clientOverride);
  if (!client) {
    return { settings: null, error: 'Cliente Supabase não configurado.' };
  }
  if (!isRealOrganizationUuid(organizationId)) {
    return { settings: null, error: 'Organização ativa inválida ou ainda não resolvida.' };
  }

  void userId;
  const { data, error } = await client
    .from('crm_settings')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('product_scope', productScope)
    .maybeSingle();

  if (error) {
    return { settings: null, error: `Erro ao carregar definições: ${error.message}` };
  }
  if (!data) {
    return { settings: null };
  }
  return {
    settings: {
      sellerName: data.seller_name,
      whatsappTemplate: data.whatsapp_template,
      currencySymbol: data.currency_symbol,
      products: Array.isArray(data.products) ? data.products.map(String) : undefined,
      sources: Array.isArray(data.sources) ? data.sources.map(String) : undefined,
      theme: (data.theme as ThemePreference) || 'light',
    },
  };
}

export async function fetchSupabaseSettings(
  userId: string,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<Partial<CrmSettings> | null> {
  const res = await fetchSupabaseSettingsResult(
    userId,
    organizationId,
    clientOverride,
    productScope,
  );
  return res.settings;
}

export async function upsertSupabaseSettings(
  userId: string,
  settings: CrmSettings,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
  productScope: ProductScope = 'olhar-crm',
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(organizationId)) {
    return { ok: false, error: 'Organização inválida ou Supabase não configurado.' };
  }

  const payload: Record<string, unknown> = {
    organization_id: organizationId,
    product_scope: productScope,
    user_id: userId,
    seller_name: settings.sellerName,
    whatsapp_template: settings.whatsappTemplate,
    currency_symbol: settings.currencySymbol,
    products: settings.products,
    sources: settings.sources,
    theme: settings.theme,
  };

  const { error } = await client
    .from('crm_settings')
    .upsert(payload, { onConflict: 'organization_id' });

  return { ok: !error, error: error?.message };
}

export interface SupabaseNotificationRecord {
  id: string;
  organizationId: string;
  productScope: ProductScope;
  userId: string;
  category: string;
  title: string;
  body: string;
  resourceType?: string;
  resourceId?: string;
  isRead: boolean;
  readAt?: number | null;
  createdAt: number;
}

export async function fetchSupabaseNotifications(
  organizationId: string,
  userId: string,
  clientOverride?: SupabaseClient | null,
): Promise<SupabaseNotificationRecord[]> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(organizationId)) return [];

  const { data, error } = await client
    .from('notifications')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id),
    productScope: (row.product_scope as ProductScope) || 'olhar-crm',
    userId: String(row.user_id),
    category: String(row.category || 'system'),
    title: String(row.title || ''),
    body: String(row.body || ''),
    resourceType: row.resource_type ? String(row.resource_type) : undefined,
    resourceId: row.resource_id ? String(row.resource_id) : undefined,
    isRead: Boolean(row.is_read),
    readAt: toNullableEpochMs(row.read_at),
    createdAt: toEpochMs(row.created_at),
  }));
}

export async function markSupabaseNotificationRead(
  notificationId: string,
  userId: string,
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client) return { ok: false, error: 'Supabase não configurado.' };

  const { error } = await client
    .from('notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('id', notificationId)
    .eq('user_id', userId);

  return { ok: !error, error: error?.message };
}
