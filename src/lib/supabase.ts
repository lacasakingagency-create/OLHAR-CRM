import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  Channel,
  ClientContact,
  ContactResult,
  CrmSettings,
  Lead,
  LeadEvent,
  Stage,
  ThemePreference,
} from '../types/crm';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('your-project-id') &&
    !supabaseAnonKey.includes('your-supabase-anon-key'),
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!)
  : null;

interface DbLeadRow {
  id: string;
  user_id: string;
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
  name: string;
  phone: string;
  email: string | null;
  role: string | null;
  preferred_channel?: string | null;
  created_at: number;
}

export async function fetchSupabaseLeads(userId: string): Promise<Lead[] | null> {
  if (!supabase) return null;
  const [
    { data: leadRows, error: leadsError },
    { data: eventRows, error: eventsError },
    { data: contactRows },
  ] = await Promise.all([
    supabase
      .from('leads')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false }),
    supabase
      .from('lead_events')
      .select('*')
      .eq('user_id', userId)
      .order('t', { ascending: true }),
    supabase
      .from('client_contacts')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: true }),
  ]);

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
): Promise<void> {
  if (!supabase) return;
  await supabase.from('leads').upsert({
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
  });

  if (lead.contacts && lead.contacts.length > 0) {
    await Promise.all(
      lead.contacts.map((c) => upsertSupabaseClientContact(userId, lead.id, c)),
    );
  }
}

export async function upsertSupabaseClientContact(
  userId: string,
  leadId: string,
  contact: ClientContact,
): Promise<void> {
  if (!supabase) return;
  await supabase.from('client_contacts').upsert({
    id: contact.id,
    lead_id: String(leadId),
    user_id: userId,
    name: contact.name,
    phone: contact.phone,
    email: contact.email || null,
    role: contact.role || null,
    preferred_channel: contact.preferredChannel,
    created_at: contact.createdAt,
  });
}

export async function insertSupabaseEvent(
  userId: string,
  leadId: string,
  ev: LeadEvent,
): Promise<void> {
  if (!supabase) return;
  await supabase.from('lead_events').upsert({
    id: ev.id,
    lead_id: String(leadId),
    user_id: userId,
    t: ev.t,
    type: ev.type,
    res: ev.res,
    note: ev.note,
    appt: ev.appt,
  });
}

export async function deleteSupabaseLead(
  userId: string,
  leadId: string,
): Promise<void> {
  if (!supabase) return;
  await supabase
    .from('leads')
    .delete()
    .eq('id', String(leadId))
    .eq('user_id', userId);
}

export async function fetchSupabaseSettings(
  userId: string,
): Promise<Partial<CrmSettings> | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('crm_settings')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return null;
  return {
    sellerName: data.seller_name,
    whatsappTemplate: data.whatsapp_template,
    currencySymbol: data.currency_symbol,
    products: Array.isArray(data.products) ? data.products : undefined,
    sources: Array.isArray(data.sources) ? data.sources : undefined,
    theme: (data.theme as ThemePreference) || 'light',
  };
}

export async function upsertSupabaseSettings(
  userId: string,
  settings: CrmSettings,
): Promise<void> {
  if (!supabase) return;
  await supabase.from('crm_settings').upsert({
    user_id: userId,
    seller_name: settings.sellerName,
    whatsapp_template: settings.whatsappTemplate,
    currency_symbol: settings.currencySymbol,
    products: settings.products,
    sources: settings.sources,
    theme: settings.theme,
  });
}

export function subscribeToSupabaseCrm(
  userId: string,
  onRemoteChange: () => void,
): () => void {
  if (!supabase || !isSupabaseConfigured) {
    return () => undefined;
  }

  const client = supabase;
  const channel = client
    .channel(`olhar-crm-live-${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'leads', filter: `user_id=eq.${userId}` },
      () => onRemoteChange(),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'lead_events', filter: `user_id=eq.${userId}` },
      () => onRemoteChange(),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'client_contacts', filter: `user_id=eq.${userId}` },
      () => onRemoteChange(),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'crm_settings', filter: `user_id=eq.${userId}` },
      () => onRemoteChange(),
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}
