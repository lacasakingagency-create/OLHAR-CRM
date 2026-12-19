-- ============================================================================
-- MIGRATION 0003 — Clientes, Contactos, Leads (Pipeline) e Configurações CRM
-- Ordem de execução: 3 de 9
-- Finalidade:
--   1. Criar/validar public.clients (com product_scope e created_by).
--   2. Evoluir public.leads e public.client_contacts para multi-tenancy estrito
--      com FK para organizations e clients + validação de estrutura existente.
--   3. Evoluir public.crm_settings de PK user_id -> id + unique(organization_id).
--   4. Garantir backfill completo e validação de organization_id obrigatório.
-- Dependências: 0002_organizations_roles_members_invites.sql.
-- ============================================================================

begin;

-- 1. Tabela mestre de Clientes
do $$
begin
  if to_regclass('public.clients') is null then
    create table public.clients (
      id text primary key default ('cli-' || replace(extensions.gen_random_uuid()::text, '-', '')),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
      created_by uuid references auth.users(id) on delete set null,
      name text not null check (char_length(trim(name)) >= 1),
      tax_id text,
      industry text,
      website text,
      primary_contact_name text,
      primary_phone text not null default '',
      primary_email text,
      address text,
      notes text,
      status text not null default 'active' check (status in ('active', 'prospect', 'inactive', 'archived')),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  else
    alter table public.clients
      add column if not exists organization_id uuid references public.organizations(id) on delete cascade,
      add column if not exists product_scope text not null default 'olhar-crm',
      add column if not exists created_by uuid references auth.users(id) on delete set null,
      add column if not exists primary_contact_name text,
      add column if not exists primary_phone text not null default '',
      add column if not exists primary_email text,
      add column if not exists updated_at timestamptz not null default now();
  end if;
end $$;

create index if not exists idx_clients_org_name on public.clients(organization_id, name);
create index if not exists idx_clients_org_phone on public.clients(organization_id, primary_phone);
create index if not exists idx_clients_org_scope on public.clients(organization_id, product_scope);

drop trigger if exists trg_clients_updated_at on public.clients;
create trigger trg_clients_updated_at
  before update on public.clients
  for each row execute function public.set_updated_at();

-- 2. Leads e Pipeline Comercial
do $$
begin
  if to_regclass('public.leads') is null then
    create table public.leads (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
      client_id text references public.clients(id) on delete set null,
      user_id uuid not null references auth.users(id) on delete cascade,
      assigned_to uuid references auth.users(id) on delete set null,
      name text not null,
      contact text not null default '',
      phone text not null default '',
      email text,
      product text not null default '',
      stage text not null default 'Novo lead' check (stage in (
        'Novo lead', 'Contactado', 'Visita agendada', 'Proposta', 'Negociação', 'Ganho', 'Perdido'
      )),
      source text not null default 'Visita',
      estimated_value numeric(16, 2) check (estimated_value is null or estimated_value >= 0),
      currency_code text not null default 'AOA',
      general_notes text,
      next_t bigint,
      next_label text,
      next_topic text,
      created_at bigint not null,
      updated_at bigint not null
    );
  else
    alter table public.leads
      add column if not exists organization_id uuid references public.organizations(id) on delete cascade,
      add column if not exists product_scope text not null default 'olhar-crm',
      add column if not exists client_id text references public.clients(id) on delete set null,
      add column if not exists assigned_to uuid references auth.users(id) on delete set null,
      add column if not exists currency_code text not null default 'AOA';
  end if;
end $$;

create index if not exists idx_leads_org_updated on public.leads(organization_id, updated_at desc);
create index if not exists idx_leads_org_stage on public.leads(organization_id, stage);
create index if not exists idx_leads_org_scope on public.leads(organization_id, product_scope);
create index if not exists idx_leads_client on public.leads(client_id);

-- 3. Contactos Secundários por Cliente/Lead
do $$
begin
  if to_regclass('public.client_contacts') is null then
    create table public.client_contacts (
      id text primary key,
      organization_id uuid not null references public.organizations(id) on delete cascade,
      client_id text references public.clients(id) on delete cascade,
      lead_id text not null references public.leads(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      name text not null,
      phone text not null default '',
      email text,
      role text,
      preferred_channel text not null default 'Chamada',
      is_primary boolean not null default false,
      created_at bigint not null
    );
  else
    alter table public.client_contacts
      add column if not exists organization_id uuid references public.organizations(id) on delete cascade,
      add column if not exists client_id text references public.clients(id) on delete cascade,
      add column if not exists preferred_channel text not null default 'Chamada',
      add column if not exists is_primary boolean not null default false;
  end if;
end $$;

create index if not exists idx_client_contacts_org_lead on public.client_contacts(organization_id, lead_id);
create index if not exists idx_client_contacts_phone on public.client_contacts(organization_id, phone);

-- 4. Configurações CRM por Organização
do $$
declare
  v_pk_col text;
begin
  if to_regclass('public.crm_settings') is null then
    create table public.crm_settings (
      id uuid primary key default extensions.gen_random_uuid(),
      organization_id uuid unique not null references public.organizations(id) on delete cascade,
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
      user_id uuid references auth.users(id) on delete set null,
      seller_name text not null default '',
      whatsapp_template text not null default 'Olá! Fala {vendedor}. Posso apresentar-lhe a nossa solução {produto} para a {empresa}?',
      currency_symbol text not null default 'Kz',
      products jsonb not null default '["Serviço Principal","Consultoria","Plano Empresarial"]'::jsonb,
      sources jsonb not null default '["Visita","Google Maps","Indicação","Redes sociais","Chamada fria","Website"]'::jsonb,
      theme text not null default 'light' check (theme in ('light', 'dark')),
      updated_at timestamptz not null default now()
    );
  else
    alter table public.crm_settings
      add column if not exists id uuid default extensions.gen_random_uuid(),
      add column if not exists organization_id uuid references public.organizations(id) on delete cascade,
      add column if not exists product_scope text not null default 'olhar-crm',
      add column if not exists updated_at timestamptz not null default now();

    update public.crm_settings set id = extensions.gen_random_uuid() where id is null;

    select a.attname into v_pk_col
    from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
    where i.indrelid = 'public.crm_settings'::regclass and i.indisprimary
    limit 1;

    if v_pk_col = 'user_id' then
      alter table public.crm_settings drop constraint if exists crm_settings_pkey;
      alter table public.crm_settings add primary key (id);
      if not exists (
        select 1 from pg_constraint where conname = 'uq_crm_settings_user_id'
      ) then
        alter table public.crm_settings add constraint uq_crm_settings_user_id unique (user_id);
      end if;
    end if;
  end if;
end $$;

create unique index if not exists idx_crm_settings_org_unique
  on public.crm_settings(organization_id)
  where organization_id is not null;

drop trigger if exists trg_crm_settings_updated_at on public.crm_settings;
create trigger trg_crm_settings_updated_at
  before update on public.crm_settings
  for each row execute function public.set_updated_at();

-- 5. Backfill não destrutivo de dados legados (associa organization_id e product_scope reais)
do $$
declare
  r_user record;
  v_org_id uuid;
  v_scope text;
begin
  for r_user in
    select distinct user_id from (
      select user_id from public.leads where organization_id is null and user_id is not null
      union
      select user_id from public.crm_settings where organization_id is null and user_id is not null
    ) legacy_users
  loop
    select m.organization_id, o.product_scope into v_org_id, v_scope
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where m.user_id = r_user.user_id and m.status = 'active'
    order by o.is_personal desc, m.created_at asc
    limit 1;

    if v_org_id is null then
      v_scope := 'olhar-crm';
      insert into public.organizations (name, slug, product_scope, is_personal, created_by)
      values (
        'Espaço Pessoal CRM',
        'org-' || substr(replace(r_user.user_id::text, '-', ''), 1, 12),
        v_scope,
        true,
        r_user.user_id
      )
      returning id into v_org_id;

      insert into public.organization_members (organization_id, user_id, role, status, invited_by)
      values (v_org_id, r_user.user_id, 'owner', 'active', r_user.user_id)
      on conflict (organization_id, user_id) do nothing;
    end if;

    update public.leads
    set organization_id = v_org_id,
        product_scope = coalesce(product_scope, v_scope)
    where user_id = r_user.user_id and organization_id is null;

    update public.crm_settings
    set organization_id = v_org_id,
        product_scope = coalesce(product_scope, v_scope)
    where user_id = r_user.user_id and organization_id is null;

    update public.profiles
    set default_organization_id = coalesce(default_organization_id, v_org_id)
    where id = r_user.user_id;
  end loop;
end $$;

-- 6. Validação pós-backfill: garante zero registos órfãos sem organization_id e aplica NOT NULL se possível
do $$
declare
  v_orphan_leads bigint;
  v_orphan_settings bigint;
begin
  select count(*) into v_orphan_leads from public.leads where organization_id is null;
  select count(*) into v_orphan_settings from public.crm_settings where organization_id is null;

  if v_orphan_leads > 0 or v_orphan_settings > 0 then
    raise exception 'Existem registos legados sem user_id/organization_id (leads=%, crm_settings=%). Corrija antes de aplicar RLS multi-tenant.',
      v_orphan_leads, v_orphan_settings;
  end if;

  alter table public.leads alter column organization_id set not null;
  alter table public.crm_settings alter column organization_id set not null;
end $$;

commit;
