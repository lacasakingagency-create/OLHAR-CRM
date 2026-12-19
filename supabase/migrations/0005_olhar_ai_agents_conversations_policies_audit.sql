-- ============================================================================
-- MIGRATION 0005 — Núcleo OLHAR AI: 9 Agentes, Vínculos UUID/Slug, Políticas, Conversas, Execuções e Auditoria
-- Ordem de execução: 5 de 9
-- Finalidade:
--   1. Criar/validar as 7 tabelas relacionais do núcleo OLHAR AI com product_scope
--      (separação OLHAR CRM vs RedeAula CRM).
--   2. Garantir integridade UUID <-> slug entre ai_agents(id) e tabelas filhas
--      (agent_uuid FK + trigger de resolução e bloqueio cross-tenant/cross-product).
--   3. Executar backfill idempotente dos 9 agentes e política padrão para TODAS as
--      organizações existentes e futuras (allow_autonomous = false por omissão).
-- Dependências: 0004_crm_activities_tasks_appointments.sql.
-- ============================================================================

begin;

do $$
begin
  if to_regclass('public.ai_agents') is null then
    create table public.ai_agents (
      id uuid primary key default extensions.gen_random_uuid(),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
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
      can_receive_messages boolean not null default true,
      can_send_messages boolean not null default false,
      can_receive_calls boolean not null default true,
      can_make_calls boolean not null default false,
      can_initiate_conversations boolean not null default false,
      can_work_autonomously boolean not null default false,
      requires_human_approval boolean not null default true,
      service_hours jsonb not null default '{"timezone":"Africa/Luanda","start":"08:00","end":"18:00","weekdays":[1,2,3,4,5]}'::jsonb,
      daily_limit integer not null default 50 check (daily_limit >= 1 and daily_limit <= 5000),
      language text not null default 'pt-PT' check (language in ('pt-AO', 'pt-PT', 'pt-BR', 'en-US', 'en-GB')),
      personality text not null default 'Consultivo, objetivo e respeitoso',
      department text not null default 'Comercial',
      assigned_phone_number text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (organization_id, product_scope, slug)
    );
  else
    alter table public.ai_agents
      add column if not exists product_scope text not null default 'olhar-crm';
    alter table public.ai_agents drop constraint if exists ai_agents_organization_id_slug_key;
    if not exists (
      select 1 from pg_constraint
      where conrelid = 'public.ai_agents'::regclass
        and conname = 'uq_ai_agents_org_scope_slug'
    ) then
      alter table public.ai_agents
        add constraint uq_ai_agents_org_scope_slug unique (organization_id, product_scope, slug);
    end if;
  end if;
end $$;

create index if not exists idx_ai_agents_org_scope on public.ai_agents(organization_id, product_scope, slug);

drop trigger if exists trg_ai_agents_updated_at on public.ai_agents;
create trigger trg_ai_agents_updated_at
  before update on public.ai_agents
  for each row execute function public.set_updated_at();

do $$
begin
  if to_regclass('public.ai_agent_assignments') is null then
    create table public.ai_agent_assignments (
      id uuid primary key default extensions.gen_random_uuid(),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
      agent_id text not null,
      agent_uuid uuid references public.ai_agents(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      can_use boolean not null default true,
      allowed_mode text not null default 'manual' check (allowed_mode in ('manual', 'assisted', 'autonomous')),
      created_at timestamptz not null default now(),
      unique (organization_id, product_scope, agent_id, user_id)
    );
  else
    alter table public.ai_agent_assignments
      add column if not exists product_scope text not null default 'olhar-crm',
      add column if not exists agent_uuid uuid references public.ai_agents(id) on delete cascade;
  end if;
end $$;

do $$
begin
  if to_regclass('public.ai_execution_policies') is null then
    create table public.ai_execution_policies (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
      name text not null default 'default',
      allow_chat boolean not null default true,
      allow_assisted boolean not null default true,
      allow_autonomous boolean not null default false,
      allow_external_actions boolean not null default false,
      max_requests_per_user_hour integer not null default 120 check (max_requests_per_user_hour >= 1),
      max_tokens_per_request integer not null default 1400 check (max_tokens_per_request >= 100),
      daily_cost_limit_usd numeric(10, 4) not null default 15.0000,
      daily_message_limit integer not null default 250,
      daily_call_limit integer not null default 50,
      human_transfer_phone_e164 text,
      is_default boolean not null default true,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  else
    alter table public.ai_execution_policies
      add column if not exists product_scope text not null default 'olhar-crm';
  end if;
end $$;

drop index if exists public.idx_ai_policies_org_default;
create unique index if not exists idx_ai_policies_org_scope_default
  on public.ai_execution_policies(organization_id, product_scope)
  where is_default = true;

drop trigger if exists trg_ai_policies_updated_at on public.ai_execution_policies;
create trigger trg_ai_policies_updated_at
  before update on public.ai_execution_policies
  for each row execute function public.set_updated_at();

do $$
begin
  if to_regclass('public.ai_conversations') is null then
    create table public.ai_conversations (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
      user_id uuid not null references auth.users(id) on delete cascade,
      agent_id text,
      agent_uuid uuid references public.ai_agents(id) on delete set null,
      lead_id text references public.leads(id) on delete set null,
      title text not null,
      mode text not null default 'manual' check (mode in ('manual', 'assisted', 'autonomous')),
      status text not null default 'active' check (status in ('active', 'archived')),
      last_message_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  else
    alter table public.ai_conversations
      add column if not exists product_scope text not null default 'olhar-crm',
      add column if not exists agent_uuid uuid references public.ai_agents(id) on delete set null;
  end if;
end $$;

create index if not exists idx_ai_conversations_org_user_updated
  on public.ai_conversations(organization_id, product_scope, user_id, updated_at desc);

drop trigger if exists trg_ai_conversations_updated_at on public.ai_conversations;
create trigger trg_ai_conversations_updated_at
  before update on public.ai_conversations
  for each row execute function public.set_updated_at();

do $$
begin
  if to_regclass('public.ai_messages') is null then
    create table public.ai_messages (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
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
  else
    alter table public.ai_messages
      add column if not exists product_scope text not null default 'olhar-crm';
  end if;
end $$;

create index if not exists idx_ai_messages_org_conv_created
  on public.ai_messages(organization_id, conversation_id, created_at asc);

do $$
begin
  if to_regclass('public.ai_agent_runs') is null then
    create table public.ai_agent_runs (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
      conversation_id text references public.ai_conversations(id) on delete set null,
      message_id text references public.ai_messages(id) on delete set null,
      agent_id text not null,
      agent_uuid uuid references public.ai_agents(id) on delete set null,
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
  else
    alter table public.ai_agent_runs
      add column if not exists product_scope text not null default 'olhar-crm',
      add column if not exists agent_uuid uuid references public.ai_agents(id) on delete set null;
  end if;
end $$;

create index if not exists idx_ai_agent_runs_org_user_created
  on public.ai_agent_runs(organization_id, user_id, created_at desc);

do $$
begin
  if to_regclass('public.ai_audit_logs') is null then
    create table public.ai_audit_logs (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
      actor_user_id uuid references auth.users(id) on delete set null,
      actor_role text,
      agent_id text,
      agent_uuid uuid references public.ai_agents(id) on delete set null,
      run_id text,
      action text not null,
      resource_type text not null,
      resource_id text,
      decision text not null check (decision in ('allowed', 'denied', 'error')),
      metadata jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
  else
    alter table public.ai_audit_logs
      add column if not exists product_scope text not null default 'olhar-crm',
      add column if not exists agent_uuid uuid references public.ai_agents(id) on delete set null;
  end if;
end $$;

create index if not exists idx_ai_audit_logs_org_created
  on public.ai_audit_logs(organization_id, created_at desc);

-- Trigger que resolve e valida consistência UUID <-> slug do agente dentro da mesma organização e product_scope
create or replace function public.resolve_ai_agent_reference()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_found_id uuid;
  v_found_slug text;
  v_found_org uuid;
  v_found_scope text;
begin
  if new.agent_uuid is not null then
    select id, slug, organization_id, product_scope
      into v_found_id, v_found_slug, v_found_org, v_found_scope
    from public.ai_agents
    where id = new.agent_uuid;

    if not found then
      raise exception 'Agente AI (%) não encontrado.', new.agent_uuid using errcode = '23503';
    end if;

    if v_found_org <> new.organization_id or v_found_scope <> new.product_scope then
      raise exception 'Violação multi-tenant/produto: agent_uuid (%) pertence a outra organização/produto.', new.agent_uuid using errcode = '42501';
    end if;

    new.agent_id := coalesce(nullif(new.agent_id, ''), v_found_slug);
  elsif new.agent_id is not null and length(trim(new.agent_id)) > 0 then
    select id into v_found_id
    from public.ai_agents
    where organization_id = new.organization_id
      and product_scope = new.product_scope
      and slug = new.agent_id
    limit 1;

    new.agent_uuid := v_found_id;
  end if;

  return new;
end;
$$;

revoke all on function public.resolve_ai_agent_reference() from public, anon, authenticated;

drop trigger if exists trg_ai_assignments_agent_ref on public.ai_agent_assignments;
create trigger trg_ai_assignments_agent_ref
  before insert or update on public.ai_agent_assignments
  for each row execute function public.resolve_ai_agent_reference();

drop trigger if exists trg_ai_conversations_agent_ref on public.ai_conversations;
create trigger trg_ai_conversations_agent_ref
  before insert or update on public.ai_conversations
  for each row execute function public.resolve_ai_agent_reference();

drop trigger if exists trg_ai_runs_agent_ref on public.ai_agent_runs;
create trigger trg_ai_runs_agent_ref
  before insert or update on public.ai_agent_runs
  for each row execute function public.resolve_ai_agent_reference();

drop trigger if exists trg_ai_audit_agent_ref on public.ai_audit_logs;
create trigger trg_ai_audit_agent_ref
  before insert or update on public.ai_audit_logs
  for each row execute function public.resolve_ai_agent_reference();

-- Garantir que ai_messages pertence ao mesmo organization_id e product_scope da conversa pai
create or replace function public.enforce_ai_message_scope()
returns trigger
language plpgsql
as $$
declare
  v_org uuid;
  v_scope text;
begin
  select organization_id, product_scope into v_org, v_scope
  from public.ai_conversations
  where id = new.conversation_id;

  if not found then
    raise exception 'Conversa AI (%) não encontrada.', new.conversation_id using errcode = '23503';
  end if;

  if v_org <> new.organization_id or v_scope <> new.product_scope then
    raise exception 'Violação de isolamento: mensagem AI não corresponde ao tenant/produto da conversa.' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_ai_messages_scope on public.ai_messages;
create trigger trg_ai_messages_scope
  before insert or update on public.ai_messages
  for each row execute function public.enforce_ai_message_scope();

-- Função auxiliar idempotente de seed dos 9 agentes + política padrão (autonomous=false)
create or replace function public.seed_ai_defaults_for_org(p_org_id uuid, p_scope text default 'olhar-crm')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scope text := case when p_scope = 'redeaula-crm' then 'redeaula-crm' else 'olhar-crm' end;
begin
  insert into public.ai_execution_policies (
    id, organization_id, product_scope, name,
    allow_chat, allow_assisted, allow_autonomous, allow_external_actions, is_default
  )
  values (
    'pol-default-' || p_org_id::text || '-' || v_scope,
    p_org_id,
    v_scope,
    'default',
    true,
    true,
    false,
    false,
    true
  )
  on conflict (organization_id, product_scope) where is_default = true do nothing;

  insert into public.ai_agents (organization_id, product_scope, slug, name, description, kind, system_prompt, department)
  values
    (p_org_id, v_scope, 'olhar-orchestrator', 'OLHAR Orquestrador', 'Coordena os 8 especialistas e consolida planos.', 'orchestrator', 'Coordenar especialistas OLHAR AI com base em dados reais da organização.', 'Coordenação'),
    (p_org_id, v_scope, 'olhar-sales', 'Agente Comercial', 'Analisa funil, objeções, follow-ups e fecho.', 'specialist', 'Apoiar equipa comercial em prospecção e fecho B2B.', 'Comercial'),
    (p_org_id, v_scope, 'olhar-marketing', 'Agente de Marketing', 'Analisa campanhas, aquisição e copy.', 'specialist', 'Avaliar funil de aquisição e mensagens de campanha.', 'Marketing'),
    (p_org_id, v_scope, 'olhar-support', 'Agente de Atendimento', 'Atende dúvidas e suporta clientes em múltiplos canais.', 'specialist', 'Prestar atendimento cordial e preciso com histórico CRM.', 'Atendimento'),
    (p_org_id, v_scope, 'olhar-finance', 'Agente Financeiro', 'Analisa receita ganha, previsão e orçamento.', 'specialist', 'Analisar métricas financeiras registadas no CRM.', 'Financeiro'),
    (p_org_id, v_scope, 'olhar-intelligence', 'Agente de Inteligência', 'Identifica padrões e prioridades de pipeline.', 'specialist', 'Produzir diagnósticos operacionais baseados em evidências.', 'Inteligência'),
    (p_org_id, v_scope, 'olhar-management', 'Agente de Gestão', 'Acompanha SLAs, atrasos e agenda.', 'specialist', 'Monitorizar marcações e tarefas em atraso.', 'Gestão'),
    (p_org_id, v_scope, 'olhar-prospecting', 'Agente de Prospecção', 'Qualifica novos contactos e prepara cadências.', 'specialist', 'Qualificar oportunidades respeitando consentimento e limites.', 'Prospecção'),
    (p_org_id, v_scope, 'olhar-automation', 'Agente de Automação', 'Desenha fluxos e missões aprovadas.', 'specialist', 'Estruturar automações e integrações auditáveis.', 'Automação')
  on conflict (organization_id, product_scope, slug) do nothing;
end;
$$;

revoke all on function public.seed_ai_defaults_for_org(uuid, text) from public, anon, authenticated;

create or replace function public.seed_default_ai_for_organization()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.seed_ai_defaults_for_org(new.id, new.product_scope);
  return new;
end;
$$;

revoke all on function public.seed_default_ai_for_organization() from public, anon, authenticated;

drop trigger if exists trg_org_seed_ai on public.organizations;
create trigger trg_org_seed_ai
  after insert on public.organizations
  for each row execute function public.seed_default_ai_for_organization();

-- Backfill idempotente para todas as organizações já existentes antes desta migration
do $$
declare
  r_org record;
begin
  for r_org in select id, product_scope from public.organizations loop
    perform public.seed_ai_defaults_for_org(r_org.id, r_org.product_scope);
  end loop;
end $$;

-- Backfill de agent_uuid em registos AI existentes antes da trigger
update public.ai_conversations c
set agent_uuid = a.id
from public.ai_agents a
where c.agent_uuid is null
  and c.agent_id = a.slug
  and c.organization_id = a.organization_id
  and c.product_scope = a.product_scope;

update public.ai_agent_runs r
set agent_uuid = a.id
from public.ai_agents a
where r.agent_uuid is null
  and r.agent_id = a.slug
  and r.organization_id = a.organization_id
  and r.product_scope = a.product_scope;

update public.ai_agent_assignments g
set agent_uuid = a.id
from public.ai_agents a
where g.agent_uuid is null
  and g.agent_id = a.slug
  and g.organization_id = a.organization_id
  and g.product_scope = a.product_scope;

update public.ai_audit_logs l
set agent_uuid = a.id
from public.ai_agents a
where l.agent_uuid is null
  and l.agent_id = a.slug
  and l.organization_id = a.organization_id
  and l.product_scope = a.product_scope;

commit;
