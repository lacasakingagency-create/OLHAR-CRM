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
} from '../types/crm';

const viteEnv =
  typeof import.meta !== 'undefined' &&
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    : undefined;

const supabaseUrl = viteEnv?.VITE_SUPABASE_URL;
const supabaseAnonKey = viteEnv?.VITE_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('your-project-id') &&
    !supabaseAnonKey.includes('your-supabase-anon-key'),
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!)
  : null;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isRealOrganizationUuid(organizationId?: string | null): organizationId is string {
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

interface DbLeadRow {
  id: string;
  user_id: string;
  organization_id?: string | null;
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
  organization_id?: string | null;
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
  organization_id?: string | null;
  client_id?: string | null;
  name: string;
  phone: string;
  email: string | null;
  role: string | null;
  preferred_channel?: string | null;
  created_at: number;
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
    phone: data.phone ? String(data.phone) : undefined,
    defaultOrganizationId: data.default_organization_id
      ? String(data.default_organization_id)
      : undefined,
    preferredLanguage: data.preferred_language
      ? String(data.preferred_language)
      : 'pt-PT',
    createdAt: data.created_at ? new Date(String(data.created_at)).getTime() : Date.now(),
    updatedAt: data.updated_at ? new Date(String(data.updated_at)).getTime() : Date.now(),
  };
}

export async function updateUserProfile(
  userId: string,
  patch: Partial<Pick<UserProfile, 'fullName' | 'phone' | 'preferredLanguage' | 'defaultOrganizationId'>>,
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client) return { ok: false, error: 'Supabase não configurado.' };

  const payload: Record<string, unknown> = {};
  if (patch.fullName !== undefined) payload.full_name = patch.fullName;
  if (patch.phone !== undefined) payload.phone = patch.phone || null;
  if (patch.preferredLanguage !== undefined) payload.preferred_language = patch.preferredLanguage;
  if (patch.defaultOrganizationId !== undefined) {
    payload.default_organization_id = patch.defaultOrganizationId || null;
  }

  const { error } = await client
    .from('profiles')
    .update(payload)
    .eq('id', userId);

  return { ok: !error, error: error?.message };
}

export async function fetchUserOrganizations(
  userId: string,
  clientOverride?: SupabaseClient | null,
): Promise<OrganizationSummary[] | null> {
  const client = getClient(clientOverride);
  if (!client) return null;

  const { data: memberships, error: memberErr } = await client
    .from('organization_members')
    .select('organization_id, role, status')
    .eq('user_id', userId)
    .eq('status', 'active');

  if (isSchemaMissingError(memberErr)) {
    return null;
  }
  if (memberErr || !memberships || memberships.length === 0) {
    return [];
  }

  const orgIds = memberships.map((m) => String(m.organization_id));
  const { data: orgRows, error: orgErr } = await client
    .from('organizations')
    .select('id, name, slug, product_scope, is_personal')
    .in('id', orgIds);

  if (isSchemaMissingError(orgErr) || orgErr || !orgRows) {
    return null;
  }

  const roleByOrg = new Map<string, OrgRole>();
  for (const m of memberships) {
    roleByOrg.set(String(m.organization_id), (m.role as OrgRole) || 'agent');
  }

  return orgRows.map((org) => ({
    id: String(org.id),
    name: String(org.name || 'Organização'),
    slug: org.slug ? String(org.slug) : undefined,
    productScope: org.product_scope ? String(org.product_scope) : 'olhar-crm',
    role: roleByOrg.get(String(org.id)) || 'agent',
    isPersonal: Boolean(org.is_personal),
  }));
}

export async function createWorkspaceOrganization(
  params: {
    name: string;
    productScope?: 'olhar-crm' | 'redeaula-crm';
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

/**
 * Resolve ou provisiona automaticamente a organização principal do utilizador autenticado.
 * Devolve `null` se as migrations 0001–0008 ainda não foram executadas no Supabase remoto,
 * preservando compatibilidade sem quebrar o funcionamento atual.
 */
export async function ensureUserWorkspaceOrganization(
  userId: string,
  displayName?: string,
  email?: string,
  clientOverride?: SupabaseClient | null,
): Promise<{
  activeOrganization: OrganizationSummary | null;
  organizations: OrganizationSummary[];
  schemaReady: boolean;
}> {
  const client = getClient(clientOverride);
  if (!client) {
    return { activeOrganization: null, organizations: [], schemaReady: false };
  }

  const orgs = await fetchUserOrganizations(userId, client);
  if (orgs === null) {
    return { activeOrganization: null, organizations: [], schemaReady: false };
  }

  if (orgs.length === 0) {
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
    return { activeOrganization: null, organizations: [], schemaReady: true };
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
    status:
      (row.status as OrganizationMemberRecord['status']) || 'active',
    displayName: String(row.display_name || 'Membro'),
    joinedAt: row.created_at ? new Date(String(row.created_at)).getTime() : Date.now(),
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

  const token =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `inv-${crypto.randomUUID()}`
      : `inv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  const { data, error } = await client
    .from('organization_invitations')
    .insert({
      organization_id: params.organizationId,
      email: params.email.trim().toLowerCase(),
      role: params.role,
      invited_by_user_id: params.invitedByUserId,
      token,
      status: 'pending',
      expires_at: expiresAt,
    })
    .select('id, token')
    .single();

  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    invitationId: data?.id ? String(data.id) : undefined,
    token: data?.token ? String(data.token) : token,
  };
}

export async function acceptOrganizationInvitation(
  token: string,
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; organizationId?: string; error?: string }> {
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
  return { ok: true, organizationId: String(data) };
}

export async function fetchSupabaseLeads(
  userId: string,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
): Promise<Lead[] | null> {
  const client = getClient(clientOverride);
  if (!client) return null;

  const useOrgScope = isRealOrganizationUuid(organizationId);
  const filterCol = useOrgScope ? 'organization_id' : 'user_id';
  const filterVal = useOrgScope ? organizationId! : userId;

  let [
    { data: leadRows, error: leadsError },
    { data: eventRows, error: eventsError },
    { data: contactRows, error: contactsError },
  ] = await Promise.all([
    client
      .from('leads')
      .select('*')
      .eq(filterCol, filterVal)
      .order('updated_at', { ascending: false }),
    client
      .from('lead_events')
      .select('*')
      .eq(filterCol, filterVal)
      .order('t', { ascending: true }),
    client
      .from('client_contacts')
      .select('*')
      .eq(filterCol, filterVal)
      .order('created_at', { ascending: true }),
  ]);

  if (
    useOrgScope &&
    (isSchemaMissingError(leadsError) ||
      isSchemaMissingError(eventsError) ||
      isSchemaMissingError(contactsError))
  ) {
    [
      { data: leadRows, error: leadsError },
      { data: eventRows, error: eventsError },
      { data: contactRows, error: contactsError },
    ] = await Promise.all([
      client
        .from('leads')
        .select('*')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false }),
      client
        .from('lead_events')
        .select('*')
        .eq('user_id', userId)
        .order('t', { ascending: true }),
      client
        .from('client_contacts')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: true }),
    ]);
  }

  if (leadsError || eventsError || !leadRows) {
    return null;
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

  return (leadRows as DbLeadRow[]).map((r) => ({
    id: r.id,
    organizationId: r.organization_id || organizationId || undefined,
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
  }));
}

export async function upsertSupabaseLead(
  userId: string,
  lead: Lead,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client) return { ok: false };

  const effectiveOrgId = isRealOrganizationUuid(organizationId)
    ? organizationId
    : isRealOrganizationUuid(lead.organizationId)
      ? lead.organizationId
      : undefined;

  const basePayload: Record<string, unknown> = {
    id: String(lead.id),
    user_id: userId,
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

  if (effectiveOrgId) {
    basePayload.organization_id = effectiveOrgId;
  }
  if (lead.clientId) {
    basePayload.client_id = lead.clientId;
  }

  let { error } = await client.from('leads').upsert(basePayload, { onConflict: 'id' });

  if (effectiveOrgId && isSchemaMissingError(error)) {
    delete basePayload.organization_id;
    delete basePayload.client_id;
    const retry = await client.from('leads').upsert(basePayload, { onConflict: 'id' });
    error = retry.error;
  }

  if (!error && lead.contacts && lead.contacts.length > 0) {
    await Promise.all(
      lead.contacts.map((c) =>
        upsertSupabaseClientContact(userId, lead.id, c, effectiveOrgId, client),
      ),
    );
  }
  return { ok: !error, error: error?.message };
}

export async function upsertSupabaseClientContact(
  userId: string,
  leadId: string,
  contact: ClientContact,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client) return { ok: false };

  const effectiveOrgId = isRealOrganizationUuid(organizationId)
    ? organizationId
    : undefined;

  const payload: Record<string, unknown> = {
    id: contact.id,
    lead_id: String(leadId),
    user_id: userId,
    name: contact.name,
    phone: contact.phone,
    email: contact.email || null,
    role: contact.role || null,
    preferred_channel: contact.preferredChannel,
    created_at: contact.createdAt,
  };

  if (effectiveOrgId) {
    payload.organization_id = effectiveOrgId;
  }

  let { error } = await client
    .from('client_contacts')
    .upsert(payload, { onConflict: 'id' });

  if (effectiveOrgId && isSchemaMissingError(error)) {
    delete payload.organization_id;
    const retry = await client
      .from('client_contacts')
      .upsert(payload, { onConflict: 'id' });
    error = retry.error;
  }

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
  if (!client) return { ok: false };

  const effectiveOrgId = isRealOrganizationUuid(organizationId)
    ? organizationId
    : undefined;

  const payload: Record<string, unknown> = {
    id: ev.id,
    lead_id: String(leadId),
    user_id: userId,
    t: ev.t,
    type: ev.type,
    res: ev.res,
    note: ev.note,
    appt: ev.appt,
  };

  if (effectiveOrgId) {
    payload.organization_id = effectiveOrgId;
  }

  let { error } = await client
    .from('lead_events')
    .upsert(payload, { onConflict: 'id' });

  if (effectiveOrgId && isSchemaMissingError(error)) {
    delete payload.organization_id;
    const retry = await client
      .from('lead_events')
      .upsert(payload, { onConflict: 'id' });
    error = retry.error;
  }

  return { ok: !error, error: error?.message };
}

export async function deleteSupabaseLead(
  userId: string,
  leadId: string,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client) return { ok: false };

  const useOrgScope = isRealOrganizationUuid(organizationId);
  let query = client.from('leads').delete().eq('id', String(leadId));
  query = useOrgScope
    ? query.eq('organization_id', organizationId!)
    : query.eq('user_id', userId);

  let { error } = await query;
  if (useOrgScope && isSchemaMissingError(error)) {
    const retry = await client
      .from('leads')
      .delete()
      .eq('id', String(leadId))
      .eq('user_id', userId);
    error = retry.error;
  }

  return { ok: !error, error: error?.message };
}

export async function fetchSupabaseClients(
  organizationId: string,
  clientOverride?: SupabaseClient | null,
): Promise<ClientRecord[]> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(organizationId)) return [];

  const { data, error } = await client
    .from('clients')
    .select('*')
    .eq('organization_id', organizationId)
    .order('updated_at', { ascending: false });

  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id),
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : undefined,
    name: String(row.name),
    industry: row.industry ? String(row.industry) : undefined,
    taxId: row.tax_id ? String(row.tax_id) : undefined,
    primaryContactName: row.primary_contact_name
      ? String(row.primary_contact_name)
      : undefined,
    phone: String(row.phone || ''),
    email: row.email ? String(row.email) : undefined,
    status: (row.status as ClientRecord['status']) || 'prospect',
    notes: row.notes ? String(row.notes) : undefined,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }));
}

export async function upsertSupabaseClient(
  clientRecord: ClientRecord,
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(clientRecord.organizationId)) {
    return { ok: false, error: 'Organização inválida ou Supabase não configurado.' };
  }

  const { error } = await client.from('clients').upsert(
    {
      id: clientRecord.id,
      organization_id: clientRecord.organizationId,
      created_by_user_id: clientRecord.createdByUserId || null,
      name: clientRecord.name,
      industry: clientRecord.industry || null,
      tax_id: clientRecord.taxId || null,
      primary_contact_name: clientRecord.primaryContactName || null,
      phone: clientRecord.phone,
      email: clientRecord.email || null,
      status: clientRecord.status,
      notes: clientRecord.notes || null,
      created_at: clientRecord.createdAt,
      updated_at: clientRecord.updatedAt,
    },
    { onConflict: 'id' },
  );

  return { ok: !error, error: error?.message };
}

export async function fetchSupabaseActivities(
  organizationId: string,
  clientOverride?: SupabaseClient | null,
): Promise<CrmActivity[]> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(organizationId)) return [];

  const { data, error } = await client
    .from('activities')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false });

  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id),
    leadId: row.lead_id ? String(row.lead_id) : undefined,
    clientId: row.client_id ? String(row.client_id) : undefined,
    assignedUserId: row.assigned_user_id ? String(row.assigned_user_id) : undefined,
    type: row.type as CrmActivity['type'],
    title: String(row.title),
    description: row.description ? String(row.description) : undefined,
    status: row.status as CrmActivity['status'],
    priority: row.priority as CrmActivity['priority'],
    dueAt: row.due_at !== null && row.due_at !== undefined ? Number(row.due_at) : null,
    completedAt:
      row.completed_at !== null && row.completed_at !== undefined
        ? Number(row.completed_at)
        : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }));
}

export async function upsertSupabaseActivity(
  activity: CrmActivity,
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(activity.organizationId)) {
    return { ok: false, error: 'Organização inválida ou Supabase não configurado.' };
  }

  const { error } = await client.from('activities').upsert(
    {
      id: activity.id,
      organization_id: activity.organizationId,
      lead_id: activity.leadId || null,
      client_id: activity.clientId || null,
      assigned_user_id: activity.assignedUserId || null,
      type: activity.type,
      title: activity.title,
      description: activity.description || null,
      status: activity.status,
      priority: activity.priority,
      due_at: activity.dueAt ?? null,
      completed_at: activity.completedAt ?? null,
      created_at: activity.createdAt,
      updated_at: activity.updatedAt,
    },
    { onConflict: 'id' },
  );

  return { ok: !error, error: error?.message };
}

export async function fetchSupabaseAppointments(
  organizationId: string,
  clientOverride?: SupabaseClient | null,
): Promise<CrmAppointment[]> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(organizationId)) return [];

  const { data, error } = await client
    .from('appointments')
    .select('*')
    .eq('organization_id', organizationId)
    .order('starts_at', { ascending: true });

  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id),
    leadId: row.lead_id ? String(row.lead_id) : undefined,
    clientId: row.client_id ? String(row.client_id) : undefined,
    organizerUserId: row.organizer_user_id ? String(row.organizer_user_id) : undefined,
    title: String(row.title),
    description: row.description ? String(row.description) : undefined,
    channel: (row.channel as Channel) || 'Visita',
    locationOrLink: row.location_or_link ? String(row.location_or_link) : undefined,
    startsAt: Number(row.starts_at),
    endsAt:
      row.ends_at !== null && row.ends_at !== undefined
        ? Number(row.ends_at)
        : null,
    status: row.status as CrmAppointment['status'],
    reminderSent: Boolean(row.reminder_sent),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }));
}

export async function upsertSupabaseAppointment(
  appt: CrmAppointment,
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client || !isRealOrganizationUuid(appt.organizationId)) {
    return { ok: false, error: 'Organização inválida ou Supabase não configurado.' };
  }

  const { error } = await client.from('appointments').upsert(
    {
      id: appt.id,
      organization_id: appt.organizationId,
      lead_id: appt.leadId || null,
      client_id: appt.clientId || null,
      organizer_user_id: appt.organizerUserId || null,
      title: appt.title,
      description: appt.description || null,
      channel: appt.channel,
      location_or_link: appt.locationOrLink || null,
      starts_at: appt.startsAt,
      ends_at: appt.endsAt ?? null,
      status: appt.status,
      reminder_sent: Boolean(appt.reminderSent),
      created_at: appt.createdAt,
      updated_at: appt.updatedAt,
    },
    { onConflict: 'id' },
  );

  return { ok: !error, error: error?.message };
}

export async function fetchSupabaseSettings(
  userId: string,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
): Promise<Partial<CrmSettings> | null> {
  const client = getClient(clientOverride);
  if (!client) return null;

  const useOrgScope = isRealOrganizationUuid(organizationId);
  let { data, error } = await client
    .from('crm_settings')
    .select('*')
    .eq(useOrgScope ? 'organization_id' : 'user_id', useOrgScope ? organizationId! : userId)
    .maybeSingle();

  if (useOrgScope && isSchemaMissingError(error)) {
    const retry = await client
      .from('crm_settings')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();
    data = retry.data;
    error = retry.error;
  }

  if (error || !data) return null;
  return {
    sellerName: data.seller_name,
    whatsappTemplate: data.whatsapp_template,
    currencySymbol: data.currency_symbol,
    products: Array.isArray(data.products) ? data.products.map(String) : undefined,
    sources: Array.isArray(data.sources) ? data.sources.map(String) : undefined,
    theme: (data.theme as ThemePreference) || 'light',
  };
}

export async function upsertSupabaseSettings(
  userId: string,
  settings: CrmSettings,
  organizationId?: string | null,
  clientOverride?: SupabaseClient | null,
): Promise<{ ok: boolean; error?: string }> {
  const client = getClient(clientOverride);
  if (!client) return { ok: false };

  const useOrgScope = isRealOrganizationUuid(organizationId);
  const payload: Record<string, unknown> = {
    user_id: userId,
    seller_name: settings.sellerName,
    whatsapp_template: settings.whatsappTemplate,
    currency_symbol: settings.currencySymbol,
    products: settings.products,
    sources: settings.sources,
    theme: settings.theme,
  };

  if (useOrgScope) {
    payload.organization_id = organizationId!;
  }

  let { error } = await client
    .from('crm_settings')
    .upsert(payload, { onConflict: useOrgScope ? 'organization_id' : 'user_id' });

  if (useOrgScope && isSchemaMissingError(error)) {
    delete payload.organization_id;
    const retry = await client
      .from('crm_settings')
      .upsert(payload, { onConflict: 'user_id' });
    error = retry.error;
  }

  return { ok: !error, error: error?.message };
}

export function subscribeToSupabaseCrm(
  userId: string,
  onRemoteChange: () => void,
  organizationId?: string | null,
): () => void {
  if (!supabase || !isSupabaseConfigured) {
    return () => undefined;
  }

  const client = supabase;
  const useOrgScope = isRealOrganizationUuid(organizationId);
  const filterExpr = useOrgScope
    ? `organization_id=eq.${organizationId}`
    : `user_id=eq.${userId}`;

  const channel = client
    .channel(`olhar-crm-live-${useOrgScope ? organizationId : userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'leads', filter: filterExpr },
      () => onRemoteChange(),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'lead_events', filter: filterExpr },
      () => onRemoteChange(),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'client_contacts', filter: filterExpr },
      () => onRemoteChange(),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'crm_settings', filter: filterExpr },
      () => onRemoteChange(),
    );

  if (useOrgScope) {
    channel
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'clients', filter: filterExpr },
        () => onRemoteChange(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'activities', filter: filterExpr },
        () => onRemoteChange(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'appointments', filter: filterExpr },
        () => onRemoteChange(),
      );
  }

  channel.subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}
