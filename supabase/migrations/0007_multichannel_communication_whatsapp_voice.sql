-- ============================================================================
-- MIGRATION 0007 — Comunicação Multicanal (WhatsApp, Voz e Missões Autónomas)
-- Ordem de execução: 7 de 9
-- Finalidade:
--   1. Criar/validar as tabelas da Central de Comunicação com isolamento duplo:
--      (organization_id, product_scope) entre OLHAR CRM e RedeAula CRM.
--   2. Adicionar colunas completas de métricas em autonomous_missions.
--   3. Garantir triggers de integridade cross-tenant e cross-product entre
--      conversas, mensagens, chamadas, atribuições, handoffs e leads.
-- Dependências: 0006_integrations_notifications_automations.sql.
-- ============================================================================

begin;

do $$
begin
  if to_regclass('public.communication_channels') is null then
    create table public.communication_channels (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null check (product_scope in ('olhar-crm', 'redeaula-crm')),
      channel_type text not null check (channel_type in ('whatsapp', 'voice')),
      provider text not null default 'twilio' check (provider in ('twilio', 'openai_realtime')),
      display_name text not null,
      phone_number_e164 text not null,
      vault_secret_ref text,
      webhook_url text,
      is_active boolean not null default false,
      metadata jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (organization_id, product_scope, channel_type, phone_number_e164)
    );
  end if;
end $$;

create index if not exists idx_comm_channels_org_prod
  on public.communication_channels(organization_id, product_scope, channel_type, is_active);

drop trigger if exists trg_comm_channels_updated_at on public.communication_channels;
create trigger trg_comm_channels_updated_at
  before update on public.communication_channels
  for each row execute function public.set_updated_at();

do $$
begin
  if to_regclass('public.communication_consents') is null then
    create table public.communication_consents (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null check (product_scope in ('olhar-crm', 'redeaula-crm')),
      lead_id text references public.leads(id) on delete set null,
      phone_e164 text not null,
      allow_whatsapp boolean not null default false,
      allow_calls boolean not null default false,
      allow_autonomous_outreach boolean not null default false,
      opted_out boolean not null default false,
      opt_out_reason text,
      consent_source text not null default 'manual',
      last_inbound_whatsapp_at timestamptz,
      whatsapp_window_expires_at timestamptz,
      updated_by uuid references auth.users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (organization_id, product_scope, phone_e164)
    );
  end if;
end $$;

create index if not exists idx_comm_consents_lookup
  on public.communication_consents(organization_id, product_scope, phone_e164);

drop trigger if exists trg_comm_consents_updated_at on public.communication_consents;
create trigger trg_comm_consents_updated_at
  before update on public.communication_consents
  for each row execute function public.set_updated_at();

do $$
begin
  if to_regclass('public.communication_templates') is null then
    create table public.communication_templates (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null check (product_scope in ('olhar-crm', 'redeaula-crm')),
      name text not null,
      category text not null check (category in ('utility', 'authentication', 'marketing')),
      language text not null default 'pt_PT',
      twilio_content_sid text,
      body_template text not null,
      variables jsonb not null default '[]'::jsonb,
      approval_status text not null default 'pending' check (approval_status in ('pending', 'approved', 'rejected')),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (organization_id, product_scope, name, language)
    );
  end if;
end $$;

drop trigger if exists trg_comm_templates_updated_at on public.communication_templates;
create trigger trg_comm_templates_updated_at
  before update on public.communication_templates
  for each row execute function public.set_updated_at();

do $$
begin
  if to_regclass('public.communication_conversations') is null then
    create table public.communication_conversations (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null check (product_scope in ('olhar-crm', 'redeaula-crm')),
      channel_id text references public.communication_channels(id) on delete set null,
      channel_type text not null check (channel_type in ('whatsapp', 'voice')),
      lead_id text references public.leads(id) on delete set null,
      contact_name text not null default '',
      contact_phone_e164 text not null,
      status text not null default 'open' check (status in ('open', 'pending', 'completed', 'human_handoff')),
      assigned_type text not null default 'ai_agent' check (assigned_type in ('ai_agent', 'human_staff', 'unassigned')),
      assigned_agent_id text,
      assigned_user_id uuid references auth.users(id) on delete set null,
      operation_mode text not null default 'manual' check (operation_mode in ('manual', 'autonomous')),
      unread_count integer not null default 0,
      last_message_preview text,
      last_inbound_at timestamptz,
      last_message_at timestamptz not null default now(),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  end if;
end $$;

create index if not exists idx_comm_convs_inbox
  on public.communication_conversations(organization_id, product_scope, status, last_message_at desc);
create index if not exists idx_comm_convs_phone
  on public.communication_conversations(organization_id, product_scope, contact_phone_e164);

drop trigger if exists trg_comm_convs_updated_at on public.communication_conversations;
create trigger trg_comm_convs_updated_at
  before update on public.communication_conversations
  for each row execute function public.set_updated_at();

do $$
begin
  if to_regclass('public.communication_messages') is null then
    create table public.communication_messages (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null check (product_scope in ('olhar-crm', 'redeaula-crm')),
      conversation_id text not null references public.communication_conversations(id) on delete cascade,
      channel_type text not null check (channel_type in ('whatsapp', 'voice')),
      direction text not null check (direction in ('inbound', 'outbound')),
      sender_type text not null check (sender_type in ('client', 'ai_agent', 'human_staff', 'system')),
      sender_id text,
      body text not null default '',
      media_type text,
      media_url text,
      template_id text references public.communication_templates(id) on delete set null,
      external_message_id text,
      delivery_status text not null default 'queued' check (delivery_status in ('queued', 'sent', 'delivered', 'read', 'received', 'failed', 'blocked')),
      approval_status text not null default 'not_required' check (approval_status in ('not_required', 'pending_approval', 'approved', 'rejected')),
      estimated_cost_usd numeric(10, 6) not null default 0,
      metadata jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
  end if;
end $$;

create unique index if not exists idx_comm_messages_external_idemp
  on public.communication_messages(organization_id, product_scope, external_message_id)
  where external_message_id is not null;
create index if not exists idx_comm_messages_conv_created
  on public.communication_messages(organization_id, conversation_id, created_at asc);

do $$
begin
  if to_regclass('public.communication_calls') is null then
    create table public.communication_calls (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null check (product_scope in ('olhar-crm', 'redeaula-crm')),
      conversation_id text references public.communication_conversations(id) on delete set null,
      lead_id text references public.leads(id) on delete set null,
      agent_id text,
      direction text not null check (direction in ('inbound', 'outbound')),
      from_number_e164 text not null,
      to_number_e164 text not null,
      external_call_sid text,
      status text not null default 'queued' check (status in ('queued', 'ringing', 'in_progress', 'completed', 'transferred', 'no_answer', 'busy', 'failed', 'blocked')),
      language text not null default 'pt-PT',
      voice_provider text not null default 'openai_realtime' check (voice_provider in ('openai_realtime', 'twilio_twiml')),
      duration_seconds integer not null default 0,
      transcript text not null default '',
      summary text,
      outcome text,
      transferred_to_user_id uuid references auth.users(id) on delete set null,
      estimated_cost_usd numeric(10, 6) not null default 0,
      started_at timestamptz not null default now(),
      ended_at timestamptz
    );
  end if;
end $$;

create unique index if not exists idx_comm_calls_sid_idemp
  on public.communication_calls(organization_id, product_scope, external_call_sid)
  where external_call_sid is not null;
create index if not exists idx_comm_calls_org_started
  on public.communication_calls(organization_id, product_scope, started_at desc);

do $$
begin
  if to_regclass('public.communication_assignments') is null then
    create table public.communication_assignments (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null check (product_scope in ('olhar-crm', 'redeaula-crm')),
      conversation_id text not null references public.communication_conversations(id) on delete cascade,
      assignee_type text not null check (assignee_type in ('ai_agent', 'human_staff')),
      agent_id text,
      user_id uuid references auth.users(id) on delete set null,
      reason text,
      is_active boolean not null default true,
      assigned_at timestamptz not null default now(),
      released_at timestamptz
    );
  end if;
end $$;

create index if not exists idx_comm_assignments_active
  on public.communication_assignments(organization_id, product_scope, conversation_id, is_active);

do $$
begin
  if to_regclass('public.communication_handoffs') is null then
    create table public.communication_handoffs (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null check (product_scope in ('olhar-crm', 'redeaula-crm')),
      conversation_id text not null references public.communication_conversations(id) on delete cascade,
      call_id text references public.communication_calls(id) on delete set null,
      from_agent_id text not null,
      to_user_id uuid references auth.users(id) on delete set null,
      trigger_reason text not null,
      summary text not null,
      context_snapshot jsonb not null default '{}'::jsonb,
      status text not null default 'pending' check (status in ('pending', 'accepted', 'resolved')),
      created_at timestamptz not null default now(),
      resolved_at timestamptz
    );
  end if;
end $$;

create index if not exists idx_comm_handoffs_status
  on public.communication_handoffs(organization_id, product_scope, status, created_at desc);

do $$
begin
  if to_regclass('public.communication_usage') is null then
    create table public.communication_usage (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null check (product_scope in ('olhar-crm', 'redeaula-crm')),
      usage_date date not null default current_date,
      agent_id text,
      channel_type text not null check (channel_type in ('whatsapp', 'voice', 'ai_realtime', 'ai_text')),
      units_count integer not null default 0,
      duration_seconds integer not null default 0,
      tokens_in integer not null default 0,
      tokens_out integer not null default 0,
      estimated_cost_usd numeric(10, 6) not null default 0,
      reference_id text,
      created_at timestamptz not null default now()
    );
  end if;
end $$;

create index if not exists idx_comm_usage_org_date
  on public.communication_usage(organization_id, product_scope, usage_date desc);

do $$
begin
  if to_regclass('public.communication_audit_logs') is null then
    create table public.communication_audit_logs (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null check (product_scope in ('olhar-crm', 'redeaula-crm')),
      actor_type text not null check (actor_type in ('user', 'ai_agent', 'webhook', 'system')),
      actor_id text not null,
      agent_id text,
      action text not null,
      channel_type text check (channel_type in ('whatsapp', 'voice', 'crm')),
      decision text not null check (decision in ('allowed', 'denied', 'approval_required', 'error')),
      reason text,
      resource_type text not null,
      resource_id text,
      metadata jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
  end if;
end $$;

create index if not exists idx_comm_audit_org_created
  on public.communication_audit_logs(organization_id, product_scope, created_at desc);

do $$
begin
  if to_regclass('public.autonomous_missions') is null then
    create table public.autonomous_missions (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null check (product_scope in ('olhar-crm', 'redeaula-crm')),
      agent_id text not null,
      created_by_user_id uuid references auth.users(id) on delete set null,
      channel text not null default 'whatsapp' check (channel in ('whatsapp', 'voice')),
      title text not null,
      objective text not null,
      status text not null default 'queued' check (status in ('queued', 'running', 'paused', 'stopped', 'completed', 'failed')),
      total_targets integer not null default 0,
      processed_targets integer not null default 0,
      sent_count integer not null default 0,
      approval_required_count integer not null default 0,
      blocked_count integer not null default 0,
      report_summary text not null default '',
      steps jsonb not null default '[]'::jsonb,
      metadata jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      completed_at timestamptz
    );
  else
    alter table public.autonomous_missions
      add column if not exists channel text not null default 'whatsapp',
      add column if not exists total_targets integer not null default 0,
      add column if not exists processed_targets integer not null default 0,
      add column if not exists sent_count integer not null default 0,
      add column if not exists approval_required_count integer not null default 0,
      add column if not exists blocked_count integer not null default 0,
      add column if not exists report_summary text not null default '',
      add column if not exists metadata jsonb not null default '{}'::jsonb,
      add column if not exists completed_at timestamptz;
  end if;
end $$;

create index if not exists idx_autonomous_missions_org_status
  on public.autonomous_missions(organization_id, product_scope, status, updated_at desc);

drop trigger if exists trg_autonomous_missions_updated_at on public.autonomous_missions;
create trigger trg_autonomous_missions_updated_at
  before update on public.autonomous_missions
  for each row execute function public.set_updated_at();

-- Trigger de integridade cross-tenant e cross-product para tabelas de comunicação
create or replace function public.enforce_comm_scope_integrity()
returns trigger
language plpgsql
as $$
declare
  v_conv_org uuid;
  v_conv_scope text;
  v_call_org uuid;
  v_call_scope text;
  v_lead_org uuid;
begin
  if tg_table_name in ('communication_messages', 'communication_calls', 'communication_assignments', 'communication_handoffs') then
    if new.conversation_id is not null then
      select organization_id, product_scope into v_conv_org, v_conv_scope
      from public.communication_conversations where id = new.conversation_id;

      if not found then
        raise exception 'Conversa de comunicação (%) não encontrada.', new.conversation_id using errcode = '23503';
      end if;

      if v_conv_org <> new.organization_id or v_conv_scope <> new.product_scope then
        raise exception 'Violação multi-tenant/produto em %: conversation_id (%) pertence a outro tenant/produto.',
          tg_table_name, new.conversation_id using errcode = '42501';
      end if;
    end if;
  end if;

  if tg_table_name = 'communication_handoffs' and new.call_id is not null then
    select organization_id, product_scope into v_call_org, v_call_scope
    from public.communication_calls where id = new.call_id;

    if found and (v_call_org <> new.organization_id or v_call_scope <> new.product_scope) then
      raise exception 'Violação multi-tenant/produto em handoff: call_id (%) pertence a outro tenant/produto.',
        new.call_id using errcode = '42501';
    end if;
  end if;

  if tg_table_name in ('communication_consents', 'communication_conversations', 'communication_calls') and new.lead_id is not null then
    select organization_id into v_lead_org from public.leads where id = new.lead_id;
    if v_lead_org is not null and v_lead_org <> new.organization_id then
      raise exception 'Violação multi-tenant em %: lead_id (%) pertence a outra organização.',
        tg_table_name, new.lead_id using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_comm_messages_scope on public.communication_messages;
create trigger trg_comm_messages_scope
  before insert or update on public.communication_messages
  for each row execute function public.enforce_comm_scope_integrity();

drop trigger if exists trg_comm_calls_scope on public.communication_calls;
create trigger trg_comm_calls_scope
  before insert or update on public.communication_calls
  for each row execute function public.enforce_comm_scope_integrity();

drop trigger if exists trg_comm_assignments_scope on public.communication_assignments;
create trigger trg_comm_assignments_scope
  before insert or update on public.communication_assignments
  for each row execute function public.enforce_comm_scope_integrity();

drop trigger if exists trg_comm_handoffs_scope on public.communication_handoffs;
create trigger trg_comm_handoffs_scope
  before insert or update on public.communication_handoffs
  for each row execute function public.enforce_comm_scope_integrity();

drop trigger if exists trg_comm_consents_scope on public.communication_consents;
create trigger trg_comm_consents_scope
  before insert or update on public.communication_consents
  for each row execute function public.enforce_comm_scope_integrity();

drop trigger if exists trg_comm_convs_scope on public.communication_conversations;
create trigger trg_comm_convs_scope
  before insert or update on public.communication_conversations
  for each row execute function public.enforce_comm_scope_integrity();

commit;
