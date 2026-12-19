-- ============================================================================
-- MIGRATION 0004 — Eventos de Leads, Atividades/Tarefas e Reuniões/Compromissos
-- Ordem de execução: 4 de 9
-- Finalidade:
--   1. Evoluir public.lead_events para multi-tenancy estrito com backfill via leads.
--   2. Criar/validar public.activities e public.appointments com product_scope.
--   3. Garantir NOT NULL em organization_id após backfill sem registos órfãos.
-- Dependências: 0003_crm_clients_leads_pipeline_settings.sql.
-- ============================================================================

begin;

do $$
begin
  if to_regclass('public.lead_events') is null then
    create table public.lead_events (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      lead_id text not null references public.leads(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      t bigint not null,
      type text not null,
      res text not null,
      note text not null default '',
      appt bigint
    );
  else
    alter table public.lead_events
      add column if not exists organization_id uuid references public.organizations(id) on delete cascade;
  end if;
end $$;

-- Backfill seguro de organization_id em lead_events e client_contacts
update public.lead_events e
set organization_id = l.organization_id
from public.leads l
where e.lead_id = l.id
  and e.organization_id is null
  and l.organization_id is not null;

update public.client_contacts c
set organization_id = l.organization_id
from public.leads l
where c.lead_id = l.id
  and c.organization_id is null
  and l.organization_id is not null;

do $$
declare
  v_orphan_ev bigint;
  v_orphan_cc bigint;
begin
  select count(*) into v_orphan_ev from public.lead_events where organization_id is null;
  select count(*) into v_orphan_cc from public.client_contacts where organization_id is null;

  if v_orphan_ev > 0 or v_orphan_cc > 0 then
    raise exception 'Registos órfãos sem organization_id (lead_events=%, client_contacts=%).',
      v_orphan_ev, v_orphan_cc;
  end if;

  alter table public.lead_events alter column organization_id set not null;
  alter table public.client_contacts alter column organization_id set not null;
end $$;

create index if not exists idx_lead_events_org_lead_t on public.lead_events(organization_id, lead_id, t);

-- Tabela de Atividades e Tarefas comerciais
do $$
begin
  if to_regclass('public.activities') is null then
    create table public.activities (
      id text primary key default ('act-' || replace(extensions.gen_random_uuid()::text, '-', '')),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
      client_id text references public.clients(id) on delete set null,
      lead_id text references public.leads(id) on delete cascade,
      assigned_user_id uuid references auth.users(id) on delete set null,
      created_by uuid references auth.users(id) on delete set null,
      activity_type text not null check (activity_type in ('task', 'call', 'whatsapp', 'email', 'visit', 'follow_up', 'note')),
      title text not null check (char_length(trim(title)) >= 1),
      description text not null default '',
      priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
      status text not null default 'pending' check (status in ('pending', 'in_progress', 'completed', 'cancelled')),
      due_at timestamptz,
      completed_at timestamptz,
      source_event_id text references public.lead_events(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  else
    alter table public.activities
      add column if not exists product_scope text not null default 'olhar-crm';
  end if;
end $$;

create index if not exists idx_activities_org_status_due
  on public.activities(organization_id, status, due_at asc);
create index if not exists idx_activities_org_lead
  on public.activities(organization_id, lead_id);
create index if not exists idx_activities_assignee
  on public.activities(organization_id, assigned_user_id, status);

drop trigger if exists trg_activities_updated_at on public.activities;
create trigger trg_activities_updated_at
  before update on public.activities
  for each row execute function public.set_updated_at();

-- Tabela de Reuniões e Compromissos (Agenda)
do $$
begin
  if to_regclass('public.appointments') is null then
    create table public.appointments (
      id text primary key default ('appt-' || replace(extensions.gen_random_uuid()::text, '-', '')),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
      client_id text references public.clients(id) on delete set null,
      lead_id text references public.leads(id) on delete cascade,
      organizer_user_id uuid references auth.users(id) on delete set null,
      title text not null check (char_length(trim(title)) >= 1),
      topic text,
      location text,
      meeting_url text,
      starts_at timestamptz not null,
      ends_at timestamptz,
      status text not null default 'scheduled' check (status in ('scheduled', 'confirmed', 'completed', 'cancelled', 'no_show')),
      external_calendar_provider text check (external_calendar_provider in ('google_calendar', 'outlook_calendar')),
      external_event_id text,
      notes text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      check (ends_at is null or ends_at >= starts_at)
    );
  else
    alter table public.appointments
      add column if not exists product_scope text not null default 'olhar-crm';
  end if;
end $$;

create index if not exists idx_appointments_org_starts
  on public.appointments(organization_id, starts_at asc);
create index if not exists idx_appointments_org_lead
  on public.appointments(organization_id, lead_id);

drop trigger if exists trg_appointments_updated_at on public.appointments;
create trigger trg_appointments_updated_at
  before update on public.appointments
  for each row execute function public.set_updated_at();

commit;
