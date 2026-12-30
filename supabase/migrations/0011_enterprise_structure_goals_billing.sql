-- ============================================================================
-- MIGRATION 0011 — Estrutura Empresarial (Empresas/Filiais/Departamentos/Equipas),
--                  Metas, Faturamento Comercial, Comissões, Alertas e PORTAL
-- Ordem de execução: 11 (após 0001..0010; idempotente e não destrutiva)
-- ATENÇÃO:
--   * Não altera nem elimina dados existentes.
--   * Reutiliza organizations, organization_members, profiles, clients, leads,
--     lead_events, activities, appointments, notifications, security_audit_logs.
--   * Aplica isolamento multi-tenant (organization_id), separação por unidade
--     (company_id / branch_id), RLS estrita e integridade referencial cross-tenant.
--   * Não executar automaticamente em projetos remotos sem autorização.
-- ============================================================================

begin;

-- ============================================================================
-- 1. Administração Global (PORTAL) — Superadministradores & Módulos
-- ============================================================================
create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  is_active boolean not null default true,
  granted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.platform_modules_config (
  module_key text primary key,
  label text not null,
  description text not null default '',
  is_enabled boolean not null default true,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.platform_modules_config (module_key, label, description, is_enabled) values
  ('dashboard', 'Dashboard', 'Visão geral do CRM', true),
  ('funil', 'Funil', 'Gestão de oportunidades', true),
  ('hoje', 'Hoje', 'Atividades diárias', true),
  ('agenda', 'Agenda', 'Compromissos', true),
  ('lista', 'Contactos', 'Leads e clientes', true),
  ('empresas', 'Empresas / Filiais', 'Gestão da estrutura empresarial', true),
  ('comunicacao', 'Comunicação', 'WhatsApp, chamadas e Gmail', true),
  ('ai', 'Agentes IA', 'Inteligência artificial', true),
  ('metas', 'Metas e Faturamento', 'Crescimento comercial', true),
  ('relatorios', 'Relatórios', 'Análise de desempenho', true)
on conflict (module_key) do nothing;

create or replace function public.is_platform_superadmin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.platform_admins pa
    where pa.user_id = auth.uid()
      and pa.is_active = true
  );
$$;

revoke all on function public.is_platform_superadmin() from public, anon;
grant execute on function public.is_platform_superadmin() to authenticated;

-- ============================================================================
-- 2. Estrutura Empresarial: Empresas, Filiais, Departamentos, Equipas
-- ============================================================================
create table if not exists public.companies (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  legal_name text,
  tax_id text,
  industry text,
  website text,
  email text,
  phone text,
  address text,
  city text,
  country text not null default 'Angola',
  is_primary boolean not null default false,
  manager_user_id uuid references auth.users(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'inactive', 'archived')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_companies_org_status on public.companies(organization_id, status);
create unique index if not exists idx_companies_primary_unique
  on public.companies(organization_id)
  where is_primary = true and status = 'active';

drop trigger if exists trg_companies_updated_at on public.companies;
create trigger trg_companies_updated_at
  before update on public.companies
  for each row execute function public.set_updated_at();

create table if not exists public.branches (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  code text,
  name text not null check (char_length(trim(name)) >= 2),
  is_headquarters boolean not null default false,
  address text,
  city text,
  region text,
  country text not null default 'Angola',
  phone text,
  email text,
  manager_user_id uuid references auth.users(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'inactive', 'archived')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_branches_org_company on public.branches(organization_id, company_id, status);
create unique index if not exists idx_branches_hq_unique
  on public.branches(company_id)
  where is_headquarters = true and status = 'active';

drop trigger if exists trg_branches_updated_at on public.branches;
create trigger trg_branches_updated_at
  before update on public.branches
  for each row execute function public.set_updated_at();

create table if not exists public.departments (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  company_id uuid references public.companies(id) on delete set null,
  branch_id uuid references public.branches(id) on delete set null,
  name text not null check (char_length(trim(name)) >= 2),
  description text not null default '',
  manager_user_id uuid references auth.users(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_departments_org_branch on public.departments(organization_id, company_id, branch_id);

drop trigger if exists trg_departments_updated_at on public.departments;
create trigger trg_departments_updated_at
  before update on public.departments
  for each row execute function public.set_updated_at();

create table if not exists public.sales_teams (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  company_id uuid references public.companies(id) on delete set null,
  branch_id uuid references public.branches(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  name text not null check (char_length(trim(name)) >= 2),
  description text not null default '',
  leader_user_id uuid references auth.users(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sales_teams_org_branch on public.sales_teams(organization_id, branch_id, department_id);

drop trigger if exists trg_sales_teams_updated_at on public.sales_teams;
create trigger trg_sales_teams_updated_at
  before update on public.sales_teams
  for each row execute function public.set_updated_at();

create table if not exists public.unit_member_assignments (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  company_id uuid references public.companies(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  department_id uuid references public.departments(id) on delete set null,
  team_id uuid references public.sales_teams(id) on delete set null,
  unit_role text not null default 'collaborator' check (
    unit_role in ('org_admin', 'company_manager', 'branch_manager', 'collaborator')
  ),
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id, company_id, branch_id)
);

create index if not exists idx_unit_assignments_user_org
  on public.unit_member_assignments(organization_id, user_id);
create index if not exists idx_unit_assignments_branch
  on public.unit_member_assignments(organization_id, branch_id);

drop trigger if exists trg_unit_assignments_updated_at on public.unit_member_assignments;
create trigger trg_unit_assignments_updated_at
  before update on public.unit_member_assignments
  for each row execute function public.set_updated_at();

create table if not exists public.enterprise_audit_logs (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  entity_type text not null check (entity_type in ('company', 'branch', 'department', 'team', 'assignment')),
  entity_id uuid not null,
  action text not null check (action in ('created', 'updated', 'deactivated', 'deleted', 'assigned')),
  summary text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_enterprise_audit_org_created
  on public.enterprise_audit_logs(organization_id, created_at desc);

-- ============================================================================
-- 3. Ligação opcional (nullable) das tabelas existentes de CRM às Unidades
-- ============================================================================
alter table public.clients
  add column if not exists company_id uuid references public.companies(id) on delete set null,
  add column if not exists branch_id uuid references public.branches(id) on delete set null;

alter table public.leads
  add column if not exists company_id uuid references public.companies(id) on delete set null,
  add column if not exists branch_id uuid references public.branches(id) on delete set null,
  add column if not exists department_id uuid references public.departments(id) on delete set null,
  add column if not exists team_id uuid references public.sales_teams(id) on delete set null;

alter table public.activities
  add column if not exists company_id uuid references public.companies(id) on delete set null,
  add column if not exists branch_id uuid references public.branches(id) on delete set null;

alter table public.appointments
  add column if not exists company_id uuid references public.companies(id) on delete set null,
  add column if not exists branch_id uuid references public.branches(id) on delete set null;

create index if not exists idx_clients_org_unit on public.clients(organization_id, company_id, branch_id);
create index if not exists idx_leads_org_unit on public.leads(organization_id, company_id, branch_id, team_id);

-- ============================================================================
-- 4. Metas, Faturamento Comercial, Comissões e Preferências de Alertas
-- ============================================================================
create table if not exists public.sales_goals (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  description text not null default '',
  goal_kind text not null default 'financial' check (goal_kind in ('financial', 'commercial')),
  scope_type text not null check (scope_type in ('organization', 'company', 'branch', 'department', 'team', 'individual')),
  company_id uuid references public.companies(id) on delete set null,
  branch_id uuid references public.branches(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  team_id uuid references public.sales_teams(id) on delete set null,
  owner_user_id uuid references auth.users(id) on delete set null,
  target_amount numeric(16, 2) not null default 0 check (target_amount >= 0),
  target_deals_count integer check (target_deals_count is null or target_deals_count >= 0),
  currency_code text not null default 'AOA',
  periodicity text not null default 'monthly' check (periodicity in ('daily', 'weekly', 'monthly', 'quarterly', 'annual', 'custom')),
  start_date date not null,
  end_date date not null,
  tracking_indicators jsonb not null default '[]'::jsonb,
  status text not null default 'active' check (status in ('planned', 'active', 'completed', 'suspended', 'cancelled')),
  archived_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_sales_goals_dates check (end_date >= start_date)
);

create index if not exists idx_sales_goals_org_dates
  on public.sales_goals(organization_id, status, start_date, end_date);
create index if not exists idx_sales_goals_org_scope
  on public.sales_goals(organization_id, scope_type, company_id, branch_id, team_id, owner_user_id);

drop trigger if exists trg_sales_goals_updated_at on public.sales_goals;
create trigger trg_sales_goals_updated_at
  before update on public.sales_goals
  for each row execute function public.set_updated_at();

create table if not exists public.goal_history (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  goal_id uuid not null references public.sales_goals(id) on delete cascade,
  changed_by uuid references auth.users(id) on delete set null,
  action text not null check (action in ('created', 'updated', 'archived', 'status_changed')),
  previous_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_goal_history_goal on public.goal_history(organization_id, goal_id, created_at desc);

create or replace function public.log_sales_goal_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.goal_history (organization_id, goal_id, changed_by, action, previous_value, new_value)
    values (new.organization_id, new.id, auth.uid(), 'created', null, to_jsonb(new));
    return new;
  elsif tg_op = 'UPDATE' then
    insert into public.goal_history (
      organization_id,
      goal_id,
      changed_by,
      action,
      previous_value,
      new_value
    )
    values (
      new.organization_id,
      new.id,
      auth.uid(),
      case
        when new.archived_at is not null and old.archived_at is null then 'archived'
        when new.status is distinct from old.status then 'status_changed'
        else 'updated'
      end,
      to_jsonb(old),
      to_jsonb(new)
    );
    return new;
  end if;
  return coalesce(new, old);
end;
$$;

revoke all on function public.log_sales_goal_history() from public, anon, authenticated;

drop trigger if exists trg_sales_goals_history on public.sales_goals;
create trigger trg_sales_goals_history
  after insert or update on public.sales_goals
  for each row execute function public.log_sales_goal_history();

-- Registo financeiro comercial (distinção estrita de estados, sem declarar fatura fiscal inexistente)
create table if not exists public.commercial_revenues (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  company_id uuid references public.companies(id) on delete set null,
  branch_id uuid references public.branches(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  team_id uuid references public.sales_teams(id) on delete set null,
  lead_id text references public.leads(id) on delete set null,
  client_id text references public.clients(id) on delete set null,
  seller_user_id uuid references auth.users(id) on delete set null,
  title text not null check (char_length(trim(title)) >= 2),
  reference_code text,
  idempotency_key text not null,
  product_name text,
  opportunity_amount numeric(16, 2) not null default 0 check (opportunity_amount >= 0),
  closed_amount numeric(16, 2) not null default 0 check (closed_amount >= 0),
  invoiced_amount numeric(16, 2) not null default 0 check (invoiced_amount >= 0),
  received_amount numeric(16, 2) not null default 0 check (received_amount >= 0),
  pending_amount numeric(16, 2) not null default 0 check (pending_amount >= 0),
  currency_code text not null default 'AOA',
  sale_date date not null default current_date,
  due_date date,
  paid_date date,
  payment_status text not null default 'closed' check (
    payment_status in ('opportunity', 'closed', 'invoiced', 'partial', 'paid', 'pending', 'overdue', 'cancelled', 'refunded')
  ),
  payment_method text,
  is_fiscal_invoice boolean not null default false,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, idempotency_key)
);

create index if not exists idx_comm_revenues_org_date
  on public.commercial_revenues(organization_id, sale_date desc);
create index if not exists idx_comm_revenues_org_unit
  on public.commercial_revenues(organization_id, company_id, branch_id, seller_user_id, payment_status);

drop trigger if exists trg_commercial_revenues_updated_at on public.commercial_revenues;
create trigger trg_commercial_revenues_updated_at
  before update on public.commercial_revenues
  for each row execute function public.set_updated_at();

create table if not exists public.commission_rules (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  scope_type text not null default 'organization' check (
    scope_type in ('organization', 'company', 'branch', 'team', 'individual', 'product')
  ),
  rule_type text not null check (rule_type in ('percentage', 'fixed_per_sale', 'goal_bonus')),
  trigger_basis text not null default 'received' check (trigger_basis in ('closed', 'received')),
  rate_percent numeric(6, 2) not null default 0 check (rate_percent >= 0 and rate_percent <= 100),
  fixed_amount numeric(16, 2) not null default 0 check (fixed_amount >= 0),
  min_goal_percent numeric(6, 2) not null default 100 check (min_goal_percent >= 0),
  currency_code text not null default 'AOA',
  company_id uuid references public.companies(id) on delete set null,
  branch_id uuid references public.branches(id) on delete set null,
  team_id uuid references public.sales_teams(id) on delete set null,
  seller_user_id uuid references auth.users(id) on delete set null,
  product_name text,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_commission_rules_org on public.commission_rules(organization_id, is_active);

drop trigger if exists trg_commission_rules_updated_at on public.commission_rules;
create trigger trg_commission_rules_updated_at
  before update on public.commission_rules
  for each row execute function public.set_updated_at();

create table if not exists public.commission_entries (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  rule_id uuid references public.commission_rules(id) on delete set null,
  revenue_id uuid references public.commercial_revenues(id) on delete set null,
  goal_id uuid references public.sales_goals(id) on delete set null,
  seller_user_id uuid not null references auth.users(id) on delete cascade,
  company_id uuid references public.companies(id) on delete set null,
  branch_id uuid references public.branches(id) on delete set null,
  base_amount numeric(16, 2) not null default 0 check (base_amount >= 0),
  commission_amount numeric(16, 2) not null default 0 check (commission_amount >= 0),
  currency_code text not null default 'AOA',
  basis_type text not null default 'received' check (basis_type in ('closed', 'received', 'goal_bonus')),
  status text not null default 'projected' check (status in ('projected', 'approved', 'paid', 'pending', 'cancelled')),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  paid_by uuid references auth.users(id) on delete set null,
  paid_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, rule_id, revenue_id, seller_user_id)
);

create index if not exists idx_commission_entries_org_seller
  on public.commission_entries(organization_id, seller_user_id, status);

drop trigger if exists trg_commission_entries_updated_at on public.commission_entries;
create trigger trg_commission_entries_updated_at
  before update on public.commission_entries
  for each row execute function public.set_updated_at();

create table if not exists public.goal_alert_preferences (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  near_goal_threshold_pct numeric(5, 2) not null default 85 check (near_goal_threshold_pct between 1 and 100),
  at_risk_threshold_pct numeric(5, 2) not null default 60 check (at_risk_threshold_pct between 0 and 100),
  days_before_end_alert integer not null default 7 check (days_before_end_alert between 1 and 90),
  notify_near_goal boolean not null default true,
  notify_exceeded boolean not null default true,
  notify_at_risk boolean not null default true,
  notify_seller_stalled boolean not null default true,
  notify_branch_below boolean not null default true,
  notify_payment_overdue boolean not null default true,
  notify_commission_approved boolean not null default true,
  notify_period_ending boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

-- ============================================================================
-- 5. Funções de Segurança e Integridade Cross-Tenant
-- ============================================================================
create or replace function public.can_view_enterprise_unit(
  p_org_id uuid,
  p_company_id uuid,
  p_branch_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_org_id is not null and auth.uid() is not null and (
    public.is_org_admin_or_owner(p_org_id)
    or public.is_platform_superadmin()
    or (
      public.is_active_org_member(p_org_id)
      and (
        (p_company_id is null and p_branch_id is null)
        or not exists (
          select 1 from public.unit_member_assignments a
          where a.organization_id = p_org_id and a.user_id = auth.uid()
        )
        or exists (
          select 1 from public.unit_member_assignments a
          where a.organization_id = p_org_id
            and a.user_id = auth.uid()
            and (
              a.unit_role = 'org_admin'
              or (p_branch_id is not null and a.branch_id = p_branch_id)
              or (p_company_id is not null and a.company_id = p_company_id and a.unit_role = 'company_manager')
            )
        )
      )
    )
  );
$$;

create or replace function public.can_manage_enterprise_unit(
  p_org_id uuid,
  p_company_id uuid,
  p_branch_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_org_id is not null and auth.uid() is not null and (
    public.is_org_admin_or_owner(p_org_id)
    or public.is_platform_superadmin()
    or exists (
      select 1 from public.unit_member_assignments a
      where a.organization_id = p_org_id
        and a.user_id = auth.uid()
        and (
          a.unit_role = 'org_admin'
          or (a.unit_role = 'company_manager' and p_company_id is not null and a.company_id = p_company_id)
          or (a.unit_role = 'branch_manager' and p_branch_id is not null and a.branch_id = p_branch_id)
        )
    )
  );
$$;

revoke all on function public.can_view_enterprise_unit(uuid, uuid, uuid) from public, anon;
revoke all on function public.can_manage_enterprise_unit(uuid, uuid, uuid) from public, anon;
grant execute on function public.can_view_enterprise_unit(uuid, uuid, uuid) to authenticated;
grant execute on function public.can_manage_enterprise_unit(uuid, uuid, uuid) to authenticated;

-- Garantir que branch pertence à company e à organization corretas
create or replace function public.enforce_unit_same_org()
returns trigger
language plpgsql
as $$
declare
  v_comp_org uuid;
  v_branch_org uuid;
  v_branch_comp uuid;
begin
  if new.company_id is not null then
    select organization_id into v_comp_org from public.companies where id = new.company_id;
    if v_comp_org is not null and v_comp_org <> new.organization_id then
      raise exception 'Violação multi-tenant em %: company_id (%) pertence a outra organização.',
        tg_table_name, new.company_id using errcode = '42501';
    end if;
  end if;

  if new.branch_id is not null then
    select organization_id, company_id into v_branch_org, v_branch_comp
    from public.branches where id = new.branch_id;
    if v_branch_org is not null and v_branch_org <> new.organization_id then
      raise exception 'Violação multi-tenant em %: branch_id (%) pertence a outra organização.',
        tg_table_name, new.branch_id using errcode = '42501';
    end if;
    if new.company_id is not null and v_branch_comp is not null and v_branch_comp <> new.company_id then
      raise exception 'Inconsistência em %: branch_id (%) não pertence à empresa informada.',
        tg_table_name, new.branch_id using errcode = '22023';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_branches_same_org on public.branches;
create trigger trg_branches_same_org
  before insert or update on public.branches
  for each row execute function public.enforce_unit_same_org();

drop trigger if exists trg_departments_same_org on public.departments;
create trigger trg_departments_same_org
  before insert or update on public.departments
  for each row execute function public.enforce_unit_same_org();

drop trigger if exists trg_sales_teams_same_org on public.sales_teams;
create trigger trg_sales_teams_same_org
  before insert or update on public.sales_teams
  for each row execute function public.enforce_unit_same_org();

drop trigger if exists trg_sales_goals_same_org on public.sales_goals;
create trigger trg_sales_goals_same_org
  before insert or update on public.sales_goals
  for each row execute function public.enforce_unit_same_org();

drop trigger if exists trg_commercial_revenues_same_org on public.commercial_revenues;
create trigger trg_commercial_revenues_same_org
  before insert or update on public.commercial_revenues
  for each row execute function public.enforce_unit_same_org();

-- ============================================================================
-- 6. Row Level Security (RLS) nas Novas Tabelas
-- ============================================================================
do $$
declare
  v_new_tables text[] := array[
    'platform_admins', 'platform_modules_config',
    'companies', 'branches', 'departments', 'sales_teams',
    'unit_member_assignments', 'enterprise_audit_logs',
    'sales_goals', 'goal_history', 'commercial_revenues',
    'commission_rules', 'commission_entries', 'goal_alert_preferences'
  ];
  v_tbl text;
begin
  foreach v_tbl in array v_new_tables loop
    execute format('alter table public.%I enable row level security', v_tbl);
  end loop;
end $$;

-- PORTAL (superadmin)
drop policy if exists "platform_admins_select_self_or_super" on public.platform_admins;
create policy "platform_admins_select_self_or_super"
  on public.platform_admins for select
  using (user_id = auth.uid() or public.is_platform_superadmin());

drop policy if exists "platform_modules_select_authenticated" on public.platform_modules_config;
create policy "platform_modules_select_authenticated"
  on public.platform_modules_config for select
  using (auth.uid() is not null);

drop policy if exists "platform_modules_manage_superadmin" on public.platform_modules_config;
create policy "platform_modules_manage_superadmin"
  on public.platform_modules_config for all
  using (public.is_platform_superadmin())
  with check (public.is_platform_superadmin());

-- Empresas / Filiais / Departamentos / Equipas
drop policy if exists "companies_select_members" on public.companies;
create policy "companies_select_members"
  on public.companies for select
  using (public.can_view_enterprise_unit(organization_id, id, null));

drop policy if exists "companies_manage_admins" on public.companies;
create policy "companies_manage_admins"
  on public.companies for all
  using (public.can_manage_enterprise_unit(organization_id, id, null))
  with check (public.can_manage_enterprise_unit(organization_id, id, null));

drop policy if exists "branches_select_members" on public.branches;
create policy "branches_select_members"
  on public.branches for select
  using (public.can_view_enterprise_unit(organization_id, company_id, id));

drop policy if exists "branches_manage_admins" on public.branches;
create policy "branches_manage_admins"
  on public.branches for all
  using (public.can_manage_enterprise_unit(organization_id, company_id, id))
  with check (public.can_manage_enterprise_unit(organization_id, company_id, id));

drop policy if exists "departments_select_members" on public.departments;
create policy "departments_select_members"
  on public.departments for select
  using (public.can_view_enterprise_unit(organization_id, company_id, branch_id));

drop policy if exists "departments_manage_admins" on public.departments;
create policy "departments_manage_admins"
  on public.departments for all
  using (public.can_manage_enterprise_unit(organization_id, company_id, branch_id))
  with check (public.can_manage_enterprise_unit(organization_id, company_id, branch_id));

drop policy if exists "sales_teams_select_members" on public.sales_teams;
create policy "sales_teams_select_members"
  on public.sales_teams for select
  using (public.can_view_enterprise_unit(organization_id, company_id, branch_id));

drop policy if exists "sales_teams_manage_admins" on public.sales_teams;
create policy "sales_teams_manage_admins"
  on public.sales_teams for all
  using (public.can_manage_enterprise_unit(organization_id, company_id, branch_id))
  with check (public.can_manage_enterprise_unit(organization_id, company_id, branch_id));

drop policy if exists "unit_assignments_select_members" on public.unit_member_assignments;
create policy "unit_assignments_select_members"
  on public.unit_member_assignments for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "unit_assignments_manage_admins" on public.unit_member_assignments;
create policy "unit_assignments_manage_admins"
  on public.unit_member_assignments for all
  using (public.is_org_admin_or_owner(organization_id) or public.has_org_permission(organization_id, 'members.manage'))
  with check (public.is_org_admin_or_owner(organization_id) or public.has_org_permission(organization_id, 'members.manage'));

drop policy if exists "enterprise_audit_select_members" on public.enterprise_audit_logs;
create policy "enterprise_audit_select_members"
  on public.enterprise_audit_logs for select
  using (public.is_org_admin_or_owner(organization_id) or public.has_org_permission(organization_id, 'audit.read'));

drop policy if exists "enterprise_audit_insert_members" on public.enterprise_audit_logs;
create policy "enterprise_audit_insert_members"
  on public.enterprise_audit_logs for insert
  with check (public.is_active_org_member(organization_id));

-- Metas, Histórico, Faturamento, Comissões e Alertas
drop policy if exists "sales_goals_select_scope" on public.sales_goals;
create policy "sales_goals_select_scope"
  on public.sales_goals for select
  using (
    public.can_view_enterprise_unit(organization_id, company_id, branch_id)
    or owner_user_id = auth.uid()
  );

drop policy if exists "sales_goals_manage_authorized" on public.sales_goals;
create policy "sales_goals_manage_authorized"
  on public.sales_goals for all
  using (
    public.can_manage_enterprise_unit(organization_id, company_id, branch_id)
    or public.has_org_permission(organization_id, 'org.manage')
  )
  with check (
    public.can_manage_enterprise_unit(organization_id, company_id, branch_id)
    or public.has_org_permission(organization_id, 'org.manage')
  );

drop policy if exists "goal_history_select_members" on public.goal_history;
create policy "goal_history_select_members"
  on public.goal_history for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "comm_revenues_select_scope" on public.commercial_revenues;
create policy "comm_revenues_select_scope"
  on public.commercial_revenues for select
  using (
    public.can_view_enterprise_unit(organization_id, company_id, branch_id)
    or seller_user_id = auth.uid()
  );

drop policy if exists "comm_revenues_write_authorized" on public.commercial_revenues;
create policy "comm_revenues_write_authorized"
  on public.commercial_revenues for all
  using (
    public.can_manage_enterprise_unit(organization_id, company_id, branch_id)
    or public.has_org_permission(organization_id, 'crm.write')
  )
  with check (
    public.can_manage_enterprise_unit(organization_id, company_id, branch_id)
    or public.has_org_permission(organization_id, 'crm.write')
  );

drop policy if exists "commission_rules_select_members" on public.commission_rules;
create policy "commission_rules_select_members"
  on public.commission_rules for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "commission_rules_manage_admins" on public.commission_rules;
create policy "commission_rules_manage_admins"
  on public.commission_rules for all
  using (public.is_org_admin_or_owner(organization_id) or public.can_manage_enterprise_unit(organization_id, company_id, branch_id))
  with check (public.is_org_admin_or_owner(organization_id) or public.can_manage_enterprise_unit(organization_id, company_id, branch_id));

drop policy if exists "commission_entries_select_own_or_admin" on public.commission_entries;
create policy "commission_entries_select_own_or_admin"
  on public.commission_entries for select
  using (
    public.is_active_org_member(organization_id)
    and (
      seller_user_id = auth.uid()
      or public.can_manage_enterprise_unit(organization_id, company_id, branch_id)
    )
  );

drop policy if exists "commission_entries_manage_admins" on public.commission_entries;
create policy "commission_entries_manage_admins"
  on public.commission_entries for all
  using (public.is_org_admin_or_owner(organization_id) or public.can_manage_enterprise_unit(organization_id, company_id, branch_id))
  with check (public.is_org_admin_or_owner(organization_id) or public.can_manage_enterprise_unit(organization_id, company_id, branch_id));

drop policy if exists "goal_alert_prefs_select_own_or_admin" on public.goal_alert_preferences;
create policy "goal_alert_prefs_select_own_or_admin"
  on public.goal_alert_preferences for select
  using (
    public.is_active_org_member(organization_id)
    and (user_id is null or user_id = auth.uid() or public.is_org_admin_or_owner(organization_id))
  );

drop policy if exists "goal_alert_prefs_manage_own_or_admin" on public.goal_alert_preferences;
create policy "goal_alert_prefs_manage_own_or_admin"
  on public.goal_alert_preferences for all
  using (
    public.is_active_org_member(organization_id)
    and (user_id = auth.uid() or public.is_org_admin_or_owner(organization_id))
  )
  with check (
    public.is_active_org_member(organization_id)
    and (user_id = auth.uid() or public.is_org_admin_or_owner(organization_id))
  );

-- Garantir publicação idempotente supabase_realtime
do $$
declare
  v_rt_tables text[] := array[
    'companies', 'branches', 'departments', 'sales_teams',
    'sales_goals', 'commercial_revenues', 'commission_entries'
  ];
  v_tbl text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_tbl in array v_rt_tables loop
      if to_regclass('public.' || v_tbl) is not null then
        execute format('alter table public.%I replica identity full', v_tbl);
        if not exists (
          select 1 from pg_publication_tables
          where pubname = 'supabase_realtime'
            and schemaname = 'public'
            and tablename = v_tbl
        ) then
          execute format('alter publication supabase_realtime add table public.%I', v_tbl);
        end if;
      end if;
    end loop;
  end if;
end $$;

commit;
