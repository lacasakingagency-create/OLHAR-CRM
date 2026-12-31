-- ============================================================================
-- MIGRATION 0015 — ABIZMAR Subscriptions Gate & Super Admin Billing Control
-- Estende 0014 sem duplicação:
--   • Regras globais de trial/inadimplência/conversão (subscription_global_settings)
--   • Auditoria imutável de ações administrativas (subscription_admin_audit_logs)
--   • Campos comerciais e de ciclo de vida em subscription_plans, plan_features e subscriptions
--   • Endurecimento RLS: bloqueia auto-ativação/alteração de estado pelo cliente
-- ============================================================================

begin;

-- 1. Estender subscription_plans (sem duplicar tabela existente)
alter table public.subscription_plans
  add column if not exists status text not null default 'active'
    check (status in ('active', 'inactive', 'archived')),
  add column if not exists is_featured boolean not null default false,
  add column if not exists sort_order integer not null default 0,
  add column if not exists annual_price_override numeric(14,2),
  add column if not exists max_additional_seats integer,
  add column if not exists trial_enabled boolean not null default true,
  add column if not exists requires_payment_method_for_trial boolean not null default false,
  add column if not exists special_conditions text not null default '',
  add column if not exists usage_limits jsonb not null default '{}'::jsonb;

update public.subscription_plans set sort_order = 1, is_featured = false where code = 'PRO' and sort_order = 0;
update public.subscription_plans set sort_order = 2, is_featured = true where code = 'ADVANCED' and sort_order = 0;

-- 2. Estender plan_features (escopo + limites)
alter table public.plan_features
  add column if not exists access_scope text not null default 'plan'
    check (access_scope in ('plan', 'all', 'disabled', 'experimental')),
  add column if not exists usage_limit integer;

-- 3. Estender subscriptions (suspensão, tolerância, extensões de trial e transição)
alter table public.subscriptions
  add column if not exists suspended_at timestamptz,
  add column if not exists suspension_reason text,
  add column if not exists grace_period_ends_at timestamptz,
  add column if not exists trial_extensions_count integer not null default 0 check (trial_extensions_count >= 0),
  add column if not exists trial_extended_by uuid references auth.users(id) on delete set null,
  add column if not exists is_legacy_transition boolean not null default false,
  add column if not exists last_payment_status text,
  add column if not exists last_payment_at timestamptz;

-- 4. Regras globais de subscrição e trial (editáveis apenas pelo Super Admin)
create table if not exists public.subscription_global_settings (
  id text primary key default 'default' check (id = 'default'),
  new_trials_enabled boolean not null default true,
  default_trial_days integer not null default 30 check (default_trial_days >= 0 and default_trial_days <= 365),
  trial_requires_payment_method boolean not null default false,
  max_trial_extensions integer not null default 2 check (max_trial_extensions >= 0 and max_trial_extensions <= 20),
  prevent_repeat_trials boolean not null default true,
  grace_period_days integer not null default 7 check (grace_period_days >= 0 and grace_period_days <= 90),
  allow_past_due_access boolean not null default true,
  allow_pending_payment_access boolean not null default false,
  allow_expired_read_only boolean not null default false,
  default_currency text not null default 'USD' check (default_currency in ('EUR', 'USD', 'GBP', 'AOA', 'BRL')),
  reminder_days jsonb not null default '[7, 3, 1, 0]'::jsonb,
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_subscription_global_settings_updated_at on public.subscription_global_settings;
create trigger trg_subscription_global_settings_updated_at
  before update on public.subscription_global_settings
  for each row execute function public.set_updated_at();

insert into public.subscription_global_settings (id) values ('default')
on conflict (id) do nothing;

-- 5. Auditoria imutável de ações administrativas do Super Admin
create table if not exists public.subscription_admin_audit_logs (
  id uuid primary key default extensions.gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  organization_id uuid references public.organizations(id) on delete set null,
  previous_value jsonb,
  new_value jsonb,
  reason text not null default '',
  origin text not null default 'portal_superadmin',
  created_at timestamptz not null default now()
);

create index if not exists idx_sub_audit_created on public.subscription_admin_audit_logs(created_at desc);
create index if not exists idx_sub_audit_org on public.subscription_admin_audit_logs(organization_id, created_at desc);

-- ============================================================================
-- RLS — Endurecimento de segurança (zero auto-ativação pelo browser)
-- ============================================================================
alter table public.subscription_global_settings enable row level security;
alter table public.subscription_admin_audit_logs enable row level security;

drop policy if exists "sub_global_settings_read_auth" on public.subscription_global_settings;
create policy "sub_global_settings_read_auth" on public.subscription_global_settings
  for select using (auth.role() = 'authenticated' or public.is_platform_superadmin());

drop policy if exists "sub_global_settings_superadmin_write" on public.subscription_global_settings;
create policy "sub_global_settings_superadmin_write" on public.subscription_global_settings
  for all using (public.is_platform_superadmin()) with check (public.is_platform_superadmin());

drop policy if exists "sub_admin_audit_superadmin_read" on public.subscription_admin_audit_logs;
create policy "sub_admin_audit_superadmin_read" on public.subscription_admin_audit_logs
  for select using (public.is_platform_superadmin());

drop policy if exists "sub_admin_audit_superadmin_insert" on public.subscription_admin_audit_logs;
create policy "sub_admin_audit_superadmin_insert" on public.subscription_admin_audit_logs
  for insert with check (public.is_platform_superadmin());

-- Restringir escrita direta em public.subscriptions pelo browser:
-- Membros/admins leem; apenas Super Admin ou backend com SERVICE_ROLE_KEY cria/atualiza estados.
drop policy if exists "subscriptions_owner_write" on public.subscriptions;
drop policy if exists "subscriptions_owner_update" on public.subscriptions;

drop policy if exists "subscriptions_superadmin_all" on public.subscriptions;
create policy "subscriptions_superadmin_all" on public.subscriptions
  for all using (public.is_platform_superadmin()) with check (public.is_platform_superadmin());

commit;
