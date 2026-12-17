-- ============================================================================
-- MIGRATION 0006 — Integrações, Notificações e Automações por Organização
-- Ordem de execução: 6 de 8
-- Finalidade:
--   1. Criar public.integrations (Gmail, Outlook, Google Calendar, Twilio, OpenAI,
--      Webhook) sem armazenar segredos em texto plano (apenas vault_secret_ref).
--   2. Criar public.notifications por utilizador e organização.
--   3. Criar public.automation_workflows e public.automation_runs.
-- Dependências: 0005_olhar_ai_agents_conversations_policies_audit.sql.
-- ============================================================================

begin;

do $$
begin
  if to_regclass('public.integrations') is null then
    create table public.integrations (
      id uuid primary key default extensions.gen_random_uuid(),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      provider text not null check (provider in (
        'gmail', 'outlook', 'google_calendar', 'twilio_whatsapp', 'twilio_voice', 'openai', 'webhook'
      )),
      display_name text not null,
      status text not null default 'disconnected' check (status in ('connected', 'disconnected', 'error', 'pending')),
      external_account_ref text,
      vault_secret_ref text,
      scopes text[] not null default '{}'::text[],
      config jsonb not null default '{}'::jsonb,
      last_synced_at timestamptz,
      last_error text,
      connected_by uuid references auth.users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (organization_id, provider)
    );
  end if;
end $$;

create index if not exists idx_integrations_org_status on public.integrations(organization_id, status);

drop trigger if exists trg_integrations_updated_at on public.integrations;
create trigger trg_integrations_updated_at
  before update on public.integrations
  for each row execute function public.set_updated_at();

do $$
begin
  if to_regclass('public.notifications') is null then
    create table public.notifications (
      id uuid primary key default extensions.gen_random_uuid(),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      category text not null check (category in ('lead', 'activity', 'appointment', 'handoff', 'whatsapp', 'voice', 'ai', 'system')),
      title text not null,
      body text not null default '',
      resource_type text,
      resource_id text,
      is_read boolean not null default false,
      read_at timestamptz,
      created_at timestamptz not null default now()
    );
  end if;
end $$;

create index if not exists idx_notifications_user_unread
  on public.notifications(organization_id, user_id, is_read, created_at desc);

do $$
begin
  if to_regclass('public.automation_workflows') is null then
    create table public.automation_workflows (
      id uuid primary key default extensions.gen_random_uuid(),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      name text not null,
      description text not null default '',
      trigger_type text not null check (trigger_type in ('lead_created', 'stage_changed', 'inbound_whatsapp', 'missed_call', 'scheduled', 'manual')),
      execution_mode text not null default 'manual' check (execution_mode in ('manual', 'assisted', 'autonomous')),
      is_enabled boolean not null default false,
      definition jsonb not null default '{}'::jsonb,
      created_by uuid references auth.users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  end if;
end $$;

create index if not exists idx_automation_workflows_org_enabled
  on public.automation_workflows(organization_id, is_enabled);

drop trigger if exists trg_automation_workflows_updated_at on public.automation_workflows;
create trigger trg_automation_workflows_updated_at
  before update on public.automation_workflows
  for each row execute function public.set_updated_at();

do $$
begin
  if to_regclass('public.automation_runs') is null then
    create table public.automation_runs (
      id uuid primary key default extensions.gen_random_uuid(),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      workflow_id uuid not null references public.automation_workflows(id) on delete cascade,
      triggered_by_user_id uuid references auth.users(id) on delete set null,
      lead_id text references public.leads(id) on delete set null,
      status text not null check (status in ('queued', 'running', 'paused', 'completed', 'stopped', 'failed')),
      summary text,
      error_message text,
      started_at timestamptz not null default now(),
      finished_at timestamptz
    );
  end if;
end $$;

create index if not exists idx_automation_runs_org_started
  on public.automation_runs(organization_id, started_at desc);

commit;
