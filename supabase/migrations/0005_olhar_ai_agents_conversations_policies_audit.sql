-- ============================================================================
-- MIGRATION 0005 — Núcleo OLHAR AI: 9 Agentes, Atribuições, Políticas, Conversas, Execuções e Auditoria
-- Ordem de execução: 5 de 8
-- Finalidade:
--   1. Criar/validar as 7 tabelas relacionais do núcleo OLHAR AI:
--      ai_agents, ai_agent_assignments, ai_execution_policies,
--      ai_conversations, ai_messages, ai_agent_runs, ai_audit_logs.
--   2. Criar função seed_default_ai_for_organization() e trigger para inicializar
--      automaticamente os 9 agentes e a política padrão em novas organizações.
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
      unique (organization_id, slug)
    );
  end if;
end $$;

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
      agent_id text not null,
      user_id uuid not null references auth.users(id) on delete cascade,
      can_use boolean not null default true,
      allowed_mode text not null default 'manual' check (allowed_mode in ('manual', 'assisted', 'autonomous')),
      created_at timestamptz not null default now(),
      unique (organization_id, agent_id, user_id)
    );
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
  end if;
end $$;

create unique index if not exists idx_ai_policies_org_default
  on public.ai_execution_policies(organization_id)
  where is_default = true;

do $$
begin
  if to_regclass('public.ai_conversations') is null then
    create table public.ai_conversations (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      agent_id text,
      lead_id text references public.leads(id) on delete set null,
      title text not null,
      mode text not null default 'manual' check (mode in ('manual', 'assisted', 'autonomous')),
      status text not null default 'active' check (status in ('active', 'archived')),
      last_message_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  end if;
end $$;

create index if not exists idx_ai_conversations_org_user_updated
  on public.ai_conversations(organization_id, user_id, updated_at desc);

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
  end if;
end $$;

create index if not exists idx_ai_audit_logs_org_created
  on public.ai_audit_logs(organization_id, created_at desc);

create or replace function public.seed_default_ai_for_organization()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.ai_execution_policies (id, organization_id, product_scope, name, is_default)
  values ('pol-default-' || new.id::text, new.id, new.product_scope, 'default', true)
  on conflict (organization_id) where is_default = true do nothing;

  insert into public.ai_agents (organization_id, product_scope, slug, name, description, kind, system_prompt, department)
  values
    (new.id, new.product_scope, 'olhar-orchestrator', 'OLHAR Orquestrador', 'Coordena os 8 especialistas e consolida planos.', 'orchestrator', 'Coordenar especialistas OLHAR AI com base em dados reais da organização.', 'Coordenação'),
    (new.id, new.product_scope, 'olhar-sales', 'Agente Comercial', 'Analisa funil, objeções, follow-ups e fecho.', 'specialist', 'Apoiar equipa comercial em prospecção e fecho B2B.', 'Comercial'),
    (new.id, new.product_scope, 'olhar-marketing', 'Agente de Marketing', 'Analisa campanhas, aquisição e copy.', 'specialist', 'Avaliar funil de aquisição e mensagens de campanha.', 'Marketing'),
    (new.id, new.product_scope, 'olhar-support', 'Agente de Atendimento', 'Atende dúvidas e suporta clientes em múltiplos canais.', 'specialist', 'Prestar atendimento cordial e preciso com histórico CRM.', 'Atendimento'),
    (new.id, new.product_scope, 'olhar-finance', 'Agente Financeiro', 'Analisa receita ganha, previsão e orçamento.', 'specialist', 'Analisar métricas financeiras registadas no CRM.', 'Financeiro'),
    (new.id, new.product_scope, 'olhar-intelligence', 'Agente de Inteligência', 'Identifica padrões e prioridades de pipeline.', 'specialist', 'Produzir diagnósticos operacionais baseados em evidências.', 'Inteligência'),
    (new.id, new.product_scope, 'olhar-management', 'Agente de Gestão', 'Acompanha SLAs, atrasos e agenda.', 'specialist', 'Monitorizar marcações e tarefas em atraso.', 'Gestão'),
    (new.id, new.product_scope, 'olhar-prospecting', 'Agente de Prospecção', 'Qualifica novos contactos e prepara cadências.', 'specialist', 'Qualificar oportunidades respeitando consentimento e limites.', 'Prospecção'),
    (new.id, new.product_scope, 'olhar-automation', 'Agente de Automação', 'Desenha fluxos e missões aprovadas.', 'specialist', 'Estruturar automações e integrações auditáveis.', 'Automação')
  on conflict (organization_id, slug) do nothing;

  return new;
end;
$$;

drop trigger if exists trg_org_seed_ai on public.organizations;
create trigger trg_org_seed_ai
  after insert on public.organizations
  for each row execute function public.seed_default_ai_for_organization();

commit;
