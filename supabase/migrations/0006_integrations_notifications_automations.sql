-- ============================================================================
-- MIGRATION 0006 — Integrações Seguras (Vault-Only), Notificações e Automações
-- Ordem de execução: 6 de 9
-- Finalidade:
--   1. Criar/validar public.integrations suportando múltiplas contas por provider,
--      product_scope e bloqueio estrito contra segredos em texto plano em config.
--   2. Criar public.notifications por utilizador e organização.
--   3. Criar public.automation_workflows e public.automation_runs com
--      idempotency_key, controlo de tentativas e integridade cross-tenant.
-- Dependências: 0005_olhar_ai_agents_conversations_policies_audit.sql.
-- ============================================================================

begin;

do $$
begin
  if to_regclass('public.integrations') is null then
    create table public.integrations (
      id uuid primary key default extensions.gen_random_uuid(),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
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
      updated_at timestamptz not null default now()
    );
  else
    alter table public.integrations
      add column if not exists product_scope text not null default 'olhar-crm';
    alter table public.integrations drop constraint if exists integrations_organization_id_provider_key;
  end if;
end $$;

-- Permite múltiplas contas do mesmo provider (ex: 2 números Twilio ou múltiplos emails), sem colisão
create unique index if not exists idx_integrations_multi_account_unique
  on public.integrations(organization_id, product_scope, provider, coalesce(external_account_ref, id::text));

create index if not exists idx_integrations_org_status
  on public.integrations(organization_id, product_scope, status);

-- Impede gravação de segredos em texto plano dentro de integrations.config (somente vault_secret_ref)
create or replace function public.prevent_plaintext_secrets_in_integrations()
returns trigger
language plpgsql
as $$
declare
  v_forbidden_key text;
begin
  select key into v_forbidden_key
  from jsonb_each_text(coalesce(new.config, '{}'::jsonb))
  where lower(key) ~ '(api_?key|auth_?token|access_?token|refresh_?token|client_?secret|private_?key|secret|password|bearer|authorization)'
  limit 1;

  if v_forbidden_key is not null then
    raise exception 'Chave sensível (%) proibida em integrations.config. Utilize vault_secret_ref com segredo cifrado no servidor/Vault.',
      v_forbidden_key using errcode = '22023';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_integrations_block_plaintext_secrets on public.integrations;
create trigger trg_integrations_block_plaintext_secrets
  before insert or update on public.integrations
  for each row execute function public.prevent_plaintext_secrets_in_integrations();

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
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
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
  else
    alter table public.notifications
      add column if not exists product_scope text not null default 'olhar-crm';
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
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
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
  else
    alter table public.automation_workflows
      add column if not exists product_scope text not null default 'olhar-crm';
  end if;
end $$;

create index if not exists idx_automation_workflows_org_enabled
  on public.automation_workflows(organization_id, product_scope, is_enabled);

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
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
      workflow_id uuid not null references public.automation_workflows(id) on delete cascade,
      triggered_by_user_id uuid references auth.users(id) on delete set null,
      lead_id text references public.leads(id) on delete set null,
      idempotency_key text,
      attempt_count integer not null default 1 check (attempt_count >= 0),
      max_attempts integer not null default 3 check (max_attempts >= 1),
      next_retry_at timestamptz,
      status text not null check (status in ('queued', 'running', 'paused', 'completed', 'stopped', 'failed')),
      summary text,
      error_message text,
      started_at timestamptz not null default now(),
      finished_at timestamptz
    );
  else
    alter table public.automation_runs
      add column if not exists product_scope text not null default 'olhar-crm',
      add column if not exists idempotency_key text,
      add column if not exists attempt_count integer not null default 1,
      add column if not exists max_attempts integer not null default 3,
      add column if not exists next_retry_at timestamptz;
  end if;
end $$;

create unique index if not exists idx_automation_runs_idempotency
  on public.automation_runs(organization_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists idx_automation_runs_org_started
  on public.automation_runs(organization_id, product_scope, started_at desc);

create or replace function public.enforce_automation_run_scope()
returns trigger
language plpgsql
as $$
declare
  v_wf_org uuid;
  v_wf_scope text;
  v_lead_org uuid;
begin
  select organization_id, product_scope into v_wf_org, v_wf_scope
  from public.automation_workflows where id = new.workflow_id;

  if not found then
    raise exception 'Workflow de automação (%) não encontrado.', new.workflow_id using errcode = '23503';
  end if;

  if v_wf_org <> new.organization_id or v_wf_scope <> new.product_scope then
    raise exception 'Violação multi-tenant/produto em automation_runs (workflow_id=%).', new.workflow_id using errcode = '42501';
  end if;

  if new.lead_id is not null then
    select organization_id into v_lead_org from public.leads where id = new.lead_id;
    if v_lead_org is not null and v_lead_org <> new.organization_id then
      raise exception 'Violação multi-tenant em automation_runs (lead_id=%).', new.lead_id using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_automation_run_scope on public.automation_runs;
create trigger trg_automation_run_scope
  before insert or update on public.automation_runs
  for each row execute function public.enforce_automation_run_scope();

commit;
