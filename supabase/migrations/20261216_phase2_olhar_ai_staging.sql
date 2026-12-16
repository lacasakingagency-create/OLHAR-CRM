-- ============================================================================
-- OLHAR CRM + OLHAR AI — FASE 2: MIGRATION PREPARADA PARA AMBIENTE DE STAGING
-- ============================================================================
-- IMPORTANTE:
--   1. NÃO executar automaticamente em produção sem aprovação prévia.
--   2. Executar primeiro no projeto Supabase de STAGING.
--   3. Todas as tabelas do OLHAR AI são estritamente isoladas por organization_id
--      com Row Level Security (RLS) baseado em public.organization_members.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. MULTI-TENANT BASE: organizations & organization_members
-- ----------------------------------------------------------------------------
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text unique not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text,
  role text not null check (role in ('owner', 'admin', 'manager', 'agent', 'viewer')),
  status text not null default 'active' check (status in ('active', 'invited', 'suspended')),
  created_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create index if not exists idx_org_members_user_org
  on public.organization_members(user_id, organization_id, status);

-- ----------------------------------------------------------------------------
-- 2. EVOLUÇÃO CRM PARA MULTI-ORGANIZAÇÃO + CLIENT CONTACTS
-- ----------------------------------------------------------------------------
alter table if exists public.leads
  add column if not exists organization_id uuid references public.organizations(id) on delete cascade;

alter table if exists public.lead_events
  add column if not exists organization_id uuid references public.organizations(id) on delete cascade;

alter table if exists public.crm_settings
  add column if not exists organization_id uuid references public.organizations(id) on delete cascade;

create table if not exists public.client_contacts (
  id text primary key,
  organization_id uuid references public.organizations(id) on delete cascade,
  lead_id text not null references public.leads(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  phone text not null default '',
  email text,
  role text,
  created_at bigint not null
);

create index if not exists idx_leads_org_updated
  on public.leads(organization_id, updated_at desc);

create index if not exists idx_lead_events_org_lead
  on public.lead_events(organization_id, lead_id, t);

create index if not exists idx_client_contacts_lead
  on public.client_contacts(lead_id, organization_id);

-- ----------------------------------------------------------------------------
-- 3. TABELAS DO NÚCLEO OLHAR AI (7 TABELAS MULTI-TENANT)
-- ----------------------------------------------------------------------------
create table if not exists public.ai_agents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  slug text not null check (slug in (
    'olhar-orchestrator',
    'olhar-sales',
    'olhar-marketing',
    'olhar-support',
    'olhar-finance',
    'olhar-intelligence',
    'olhar-management',
    'olhar-prospecting',
    'olhar-automation'
  )),
  name text not null,
  description text not null,
  kind text not null check (kind in ('orchestrator', 'specialist')),
  system_prompt text not null,
  model text not null default 'gpt-4o-mini',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, slug)
);

create table if not exists public.ai_agent_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  can_use boolean not null default true,
  allowed_mode text not null default 'manual' check (allowed_mode in ('manual', 'assisted', 'autonomous')),
  created_at timestamptz not null default now(),
  unique (organization_id, agent_id, user_id)
);

create table if not exists public.ai_conversations (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  agent_id text,
  lead_id text,
  title text not null,
  mode text not null default 'manual' check (mode in ('manual', 'assisted', 'autonomous')),
  status text not null default 'active' check (status in ('active', 'archived')),
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ai_conversations_org_user_updated
  on public.ai_conversations(organization_id, user_id, updated_at desc);

create table if not exists public.ai_messages (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id text not null references public.ai_conversations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  role text not null check (role in ('system', 'user', 'assistant')),
  content text not null,
  model text,
  tokens_prompt integer,
  tokens_completion integer,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_messages_org_conv_created
  on public.ai_messages(organization_id, conversation_id, created_at asc);

create table if not exists public.ai_agent_runs (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id text references public.ai_conversations(id) on delete set null,
  message_id text references public.ai_messages(id) on delete set null,
  agent_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  idempotency_key text not null,
  provider text not null,
  model text not null,
  status text not null check (status in ('completed', 'awaiting_approval', 'refused', 'error', 'aborted')),
  tokens_in integer not null default 0,
  tokens_out integer not null default 0,
  latency_ms integer,
  error_message text,
  created_at timestamptz not null default now(),
  unique (organization_id, idempotency_key)
);

create index if not exists idx_ai_agent_runs_org_user_created
  on public.ai_agent_runs(organization_id, user_id, created_at desc);

create table if not exists public.ai_execution_policies (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null default 'default',
  allow_chat boolean not null default true,
  allow_assisted boolean not null default true,
  allow_autonomous boolean not null default false,
  allow_external_actions boolean not null default false,
  max_requests_per_user_hour integer not null default 120,
  max_tokens_per_request integer not null default 1400,
  is_default boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_ai_policies_org_default
  on public.ai_execution_policies(organization_id)
  where is_default = true;

create table if not exists public.ai_audit_logs (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_role text,
  agent_id text,
  run_id text,
  action text not null,
  resource_type text not null,
  resource_id text,
  decision text not null check (decision in ('allowed', 'denied', 'error')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_audit_logs_org_created
  on public.ai_audit_logs(organization_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 4. HELPER DE MEMBRESIA MULTI-TENANT E ROW LEVEL SECURITY (RLS)
-- ----------------------------------------------------------------------------
create or replace function public.is_active_org_member(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.organization_members m
    where m.organization_id = p_org_id
      and m.user_id = auth.uid()
      and m.status = 'active'
  );
$$;

create or replace function public.is_org_admin_or_owner(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.organization_members m
    where m.organization_id = p_org_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.role in ('owner', 'admin')
  );
$$;

alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.client_contacts enable row level security;
alter table public.ai_agents enable row level security;
alter table public.ai_agent_assignments enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_agent_runs enable row level security;
alter table public.ai_execution_policies enable row level security;
alter table public.ai_audit_logs enable row level security;

-- Políticas de leitura e escrita isoladas por organization_id
create policy "Members read own organizations"
  on public.organizations for select
  using (public.is_active_org_member(id));

create policy "Members read org roster"
  on public.organization_members for select
  using (public.is_active_org_member(organization_id));

create policy "Owners and admins manage org roster"
  on public.organization_members for all
  using (public.is_org_admin_or_owner(organization_id))
  with check (public.is_org_admin_or_owner(organization_id));

create policy "Members manage org client contacts"
  on public.client_contacts for all
  using (organization_id is null and auth.uid() = user_id or public.is_active_org_member(organization_id))
  with check (organization_id is null and auth.uid() = user_id or public.is_active_org_member(organization_id));

create policy "Members read org ai_agents"
  on public.ai_agents for select
  using (public.is_active_org_member(organization_id));

create policy "Admins manage org ai_agents"
  on public.ai_agents for all
  using (public.is_org_admin_or_owner(organization_id))
  with check (public.is_org_admin_or_owner(organization_id));

create policy "Members read own ai_agent_assignments"
  on public.ai_agent_assignments for select
  using (public.is_active_org_member(organization_id));

create policy "Admins manage ai_agent_assignments"
  on public.ai_agent_assignments for all
  using (public.is_org_admin_or_owner(organization_id))
  with check (public.is_org_admin_or_owner(organization_id));

create policy "Members manage own org conversations"
  on public.ai_conversations for all
  using (
    public.is_active_org_member(organization_id)
    and (user_id = auth.uid() or public.is_org_admin_or_owner(organization_id))
  )
  with check (
    public.is_active_org_member(organization_id)
    and user_id = auth.uid()
  );

create policy "Members read and write org ai_messages"
  on public.ai_messages for all
  using (public.is_active_org_member(organization_id))
  with check (public.is_active_org_member(organization_id));

create policy "Members read and insert own ai_agent_runs"
  on public.ai_agent_runs for select
  using (public.is_active_org_member(organization_id));

create policy "Members insert own ai_agent_runs"
  on public.ai_agent_runs for insert
  with check (public.is_active_org_member(organization_id) and user_id = auth.uid());

create policy "Members read org ai_execution_policies"
  on public.ai_execution_policies for select
  using (public.is_active_org_member(organization_id));

create policy "Admins manage org ai_execution_policies"
  on public.ai_execution_policies for all
  using (public.is_org_admin_or_owner(organization_id))
  with check (public.is_org_admin_or_owner(organization_id));

create policy "Members insert and admins read ai_audit_logs"
  on public.ai_audit_logs for select
  using (
    public.is_active_org_member(organization_id)
    and (actor_user_id = auth.uid() or public.is_org_admin_or_owner(organization_id))
  );

create policy "Members append own ai_audit_logs"
  on public.ai_audit_logs for insert
  with check (public.is_active_org_member(organization_id) and actor_user_id = auth.uid());
