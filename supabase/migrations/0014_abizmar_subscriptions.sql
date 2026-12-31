-- ============================================================================
-- MIGRATION 0014 — ABIZMAR Subscrições, Planos (PRO & ADVANCED), Licenças e Pagamentos
-- Reutiliza public.organizations, public.organization_members,
-- public.organization_invitations e public.platform_admins sem duplicação.
-- ============================================================================

begin;

-- 1. Planos comerciais (exclusivamente PRO e ADVANCED)
create table if not exists public.subscription_plans (
  code text primary key check (code in ('PRO', 'ADVANCED')),
  name text not null,
  description text not null default '',
  is_price_configured boolean not null default false,
  currency_code text not null default 'USD' check (currency_code in ('EUR', 'USD', 'GBP', 'AOA', 'BRL')),
  monthly_price numeric(14,2) not null default 0 check (monthly_price >= 0),
  annual_months_multiplier numeric(5,2) not null default 10 check (annual_months_multiplier > 0 and annual_months_multiplier <= 12),
  included_seats integer not null check (included_seats >= 1),
  additional_seat_monthly_price numeric(14,2) not null default 0 check (additional_seat_monthly_price >= 0),
  additional_seat_annual_price numeric(14,2) not null default 0 check (additional_seat_annual_price >= 0),
  trial_days integer not null default 30 check (trial_days >= 0 and trial_days <= 365),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_subscription_plans_updated_at on public.subscription_plans;
create trigger trg_subscription_plans_updated_at
  before update on public.subscription_plans
  for each row execute function public.set_updated_at();

-- 2. Funcionalidades por plano (controlo efetivo no backend)
create table if not exists public.plan_features (
  plan_code text not null references public.subscription_plans(code) on delete cascade,
  feature_key text not null,
  is_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (plan_code, feature_key)
);

-- 3. Contas bancárias oficiais por moeda (EUR, USD, GBP, AOA, BRL)
create table if not exists public.subscription_bank_accounts (
  id text primary key,
  currency_code text not null unique check (currency_code in ('EUR', 'USD', 'GBP', 'AOA', 'BRL')),
  bank_name text not null default '',
  account_holder text not null default 'ABIZMAR',
  iban_or_account text not null default '',
  swift_or_bic text not null default '',
  pix_or_reference_note text not null default '',
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

-- 4. Subscrição principal da organização (1 por organização)
create table if not exists public.subscriptions (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null unique references public.organizations(id) on delete cascade,
  plan_code text not null references public.subscription_plans(code),
  status text not null default 'trialing'
    check (status in ('trialing', 'active', 'pending_payment', 'past_due', 'expired', 'cancelled')),
  billing_cycle text not null default 'annual' check (billing_cycle in ('monthly', 'annual')),
  currency_code text not null default 'USD' check (currency_code in ('EUR', 'USD', 'GBP', 'AOA', 'BRL')),
  included_seats integer not null default 5 check (included_seats >= 1),
  additional_seats integer not null default 0 check (additional_seats >= 0),
  pending_removal_seats integer not null default 0 check (pending_removal_seats >= 0),
  total_seats integer generated always as (included_seats + additional_seats) stored,
  payment_method_type text not null default 'none_trial'
    check (payment_method_type in ('none_trial', 'stripe', 'emis_mcx', 'pix', 'bank_transfer')),
  external_customer_id text,
  external_subscription_id text,
  trial_starts_at timestamptz,
  trial_ends_at timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  base_amount numeric(14,2) not null default 0 check (base_amount >= 0),
  extra_seats_amount numeric(14,2) not null default 0 check (extra_seats_amount >= 0),
  total_amount numeric(14,2) not null default 0 check (total_amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_subscriptions_status on public.subscriptions(status);
create index if not exists idx_subscriptions_trial_ends on public.subscriptions(trial_ends_at);

drop trigger if exists trg_subscriptions_updated_at on public.subscriptions;
create trigger trg_subscriptions_updated_at
  before update on public.subscriptions
  for each row execute function public.set_updated_at();

-- 5. Itens da subscrição (plano base + licenças adicionais)
create table if not exists public.subscription_items (
  id uuid primary key default extensions.gen_random_uuid(),
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  item_type text not null check (item_type in ('base_plan', 'additional_seat')),
  quantity integer not null default 1 check (quantity >= 0),
  unit_amount numeric(14,2) not null default 0 check (unit_amount >= 0),
  currency_code text not null default 'USD' check (currency_code in ('EUR', 'USD', 'GBP', 'AOA', 'BRL')),
  created_at timestamptz not null default now(),
  unique (subscription_id, item_type)
);

-- 6. Métodos de pagamento tokenizados (NUNCA número completo de cartão nem CVV)
create table if not exists public.payment_methods (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null check (provider in ('stripe', 'emis_mcx', 'pix', 'bank_transfer')),
  method_type text not null default 'token',
  external_token_ref text,
  brand text,
  last4 text check (last4 is null or char_length(last4) = 4),
  exp_month integer check (exp_month is null or (exp_month >= 1 and exp_month <= 12)),
  exp_year integer check (exp_year is null or exp_year >= 2024),
  currency_code text not null default 'USD' check (currency_code in ('EUR', 'USD', 'GBP', 'AOA', 'BRL')),
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

-- 7. Transações de pagamento (auditoria imutável)
create table if not exists public.payment_transactions (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  provider text not null check (provider in ('none_trial', 'stripe', 'emis_mcx', 'pix', 'bank_transfer')),
  currency_code text not null default 'USD' check (currency_code in ('EUR', 'USD', 'GBP', 'AOA', 'BRL')),
  amount numeric(14,2) not null default 0 check (amount >= 0),
  status text not null default 'pending'
    check (status in ('pending', 'pending_verification', 'succeeded', 'failed', 'refunded', 'cancelled')),
  reference_code text not null,
  external_transaction_id text,
  idempotency_key text unique,
  proof_note text,
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_payment_tx_org on public.payment_transactions(organization_id, created_at desc);
create index if not exists idx_payment_tx_status on public.payment_transactions(status);

-- 8. Faturas e recibos
create table if not exists public.invoices (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  invoice_number text not null unique,
  plan_code text not null check (plan_code in ('PRO', 'ADVANCED')),
  billing_cycle text not null check (billing_cycle in ('monthly', 'annual')),
  currency_code text not null default 'USD' check (currency_code in ('EUR', 'USD', 'GBP', 'AOA', 'BRL')),
  subtotal_amount numeric(14,2) not null default 0,
  extra_seats_amount numeric(14,2) not null default 0,
  total_amount numeric(14,2) not null default 0,
  status text not null default 'open' check (status in ('draft', 'open', 'paid', 'void', 'uncollectible')),
  due_date timestamptz not null default now(),
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

-- 9. Histórico de eventos de subscrição
create table if not exists public.subscription_events (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  actor_user_id uuid references auth.users(id) on delete set null,
  event_type text not null,
  summary text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Seed inicial (sem preços fictícios: is_price_configured = false até o Super Admin definir)
insert into public.subscription_plans (
  code, name, description, is_price_configured, currency_code, monthly_price,
  annual_months_multiplier, included_seats, additional_seat_monthly_price, additional_seat_annual_price, trial_days
) values
  (
    'PRO',
    'PRO',
    'Todas as ferramentas essenciais para gerir clientes, vendas, equipas e fazer crescer o seu negócio.',
    false, 'USD', 0, 10, 5, 0, 0, 30
  ),
  (
    'ADVANCED',
    'ADVANCED',
    'Inteligência artificial, automação e controlo empresarial avançado para organizações que querem operar em maior escala.',
    false, 'USD', 0, 10, 20, 0, 0, 30
  )
on conflict (code) do nothing;

insert into public.subscription_bank_accounts (id, currency_code, bank_name, account_holder, iban_or_account, swift_or_bic, pix_or_reference_note, is_active) values
  ('bank-eur', 'EUR', 'A definir pelo Super Admin', 'ABIZMAR', '', '', '', true),
  ('bank-usd', 'USD', 'A definir pelo Super Admin', 'ABIZMAR', '', '', '', true),
  ('bank-gbp', 'GBP', 'A definir pelo Super Admin', 'ABIZMAR', '', '', '', true),
  ('bank-aoa', 'AOA', 'A definir pelo Super Admin', 'ABIZMAR', '', '', '', true),
  ('bank-brl', 'BRL', 'A definir pelo Super Admin', 'ABIZMAR', '', '', '', true)
on conflict (currency_code) do nothing;

-- ============================================================================
-- RLS (Row Level Security) — Isolamento estrito por organização + Super Admin
-- ============================================================================
alter table public.subscription_plans enable row level security;
alter table public.plan_features enable row level security;
alter table public.subscription_bank_accounts enable row level security;
alter table public.subscriptions enable row level security;
alter table public.subscription_items enable row level security;
alter table public.payment_methods enable row level security;
alter table public.payment_transactions enable row level security;
alter table public.invoices enable row level security;
alter table public.subscription_events enable row level security;

-- Planos & contas bancárias: leitura pública autenticada; escrita apenas Super Admin
drop policy if exists "subscription_plans_read_all" on public.subscription_plans;
create policy "subscription_plans_read_all" on public.subscription_plans for select using (true);
drop policy if exists "subscription_plans_superadmin_write" on public.subscription_plans;
create policy "subscription_plans_superadmin_write" on public.subscription_plans for all
  using (public.is_platform_superadmin()) with check (public.is_platform_superadmin());

drop policy if exists "plan_features_read_all" on public.plan_features;
create policy "plan_features_read_all" on public.plan_features for select using (true);
drop policy if exists "plan_features_superadmin_write" on public.plan_features;
create policy "plan_features_superadmin_write" on public.plan_features for all
  using (public.is_platform_superadmin()) with check (public.is_platform_superadmin());

drop policy if exists "bank_accounts_read_auth" on public.subscription_bank_accounts;
create policy "bank_accounts_read_auth" on public.subscription_bank_accounts for select
  using (auth.role() = 'authenticated' or public.is_platform_superadmin());
drop policy if exists "bank_accounts_superadmin_write" on public.subscription_bank_accounts;
create policy "bank_accounts_superadmin_write" on public.subscription_bank_accounts for all
  using (public.is_platform_superadmin()) with check (public.is_platform_superadmin());

-- Subscrições: membros ativos veem; owner/superadmin gerem via servidor
drop policy if exists "subscriptions_read_member" on public.subscriptions;
create policy "subscriptions_read_member" on public.subscriptions for select
  using (public.is_active_org_member(organization_id) or public.is_platform_superadmin());
drop policy if exists "subscriptions_owner_write" on public.subscriptions;
create policy "subscriptions_owner_write" on public.subscriptions for insert
  with check (public.is_active_org_member(organization_id) or public.is_platform_superadmin());
drop policy if exists "subscriptions_owner_update" on public.subscriptions;
create policy "subscriptions_owner_update" on public.subscriptions for update
  using (public.is_platform_superadmin() or exists (
    select 1 from public.organization_members m
    where m.organization_id = subscriptions.organization_id
      and m.user_id = auth.uid() and m.status = 'active' and m.role in ('owner', 'admin')
  ));

drop policy if exists "subscription_items_read" on public.subscription_items;
create policy "subscription_items_read" on public.subscription_items for select
  using (exists (
    select 1 from public.subscriptions s
    where s.id = subscription_items.subscription_id
      and (public.is_active_org_member(s.organization_id) or public.is_platform_superadmin())
  ));

drop policy if exists "payment_methods_read" on public.payment_methods;
create policy "payment_methods_read" on public.payment_methods for select
  using (public.is_active_org_member(organization_id) or public.is_platform_superadmin());

drop policy if exists "payment_tx_read" on public.payment_transactions;
create policy "payment_tx_read" on public.payment_transactions for select
  using (public.is_active_org_member(organization_id) or public.is_platform_superadmin());

drop policy if exists "invoices_read" on public.invoices;
create policy "invoices_read" on public.invoices for select
  using (public.is_active_org_member(organization_id) or public.is_platform_superadmin());

drop policy if exists "subscription_events_read" on public.subscription_events;
create policy "subscription_events_read" on public.subscription_events for select
  using (public.is_active_org_member(organization_id) or public.is_platform_superadmin());

commit;
