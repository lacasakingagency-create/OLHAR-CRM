-- ============================================================================
-- MIGRATION 0016 — ABIZMAR PAYMENT CENTER & GLOBAL CHECKOUT (ESTRITAMENTE ADITIVA)
-- Reutiliza sem duplicação: subscription_plans, plan_features, subscriptions,
-- subscription_items, payment_methods (tokens cliente), payment_transactions,
-- invoices, subscription_events, subscription_bank_accounts, organizations,
-- organization_members e platform_admins.
-- ============================================================================

begin;

-- 1. Entidades comerciais (separação fiscal/operacional Angola vs futuras entidades)
create table if not exists public.commercial_entities (
  id uuid primary key default extensions.gen_random_uuid(),
  code text not null unique,
  legal_name text not null,
  trade_name text not null,
  country_code text not null check (char_length(country_code) = 2),
  registration_number text not null default '',
  tax_id text not null default '',
  address text not null default '',
  allowed_currencies text[] not null default array['AOA', 'USD', 'EUR']::text[],
  responsible_name text not null default '',
  is_primary boolean not null default false,
  verification_status text not null default 'PENDING_VERIFICATION'
    check (verification_status in ('PENDING_VERIFICATION', 'VERIFIED', 'RESTRICTED', 'SUSPENDED')),
  tax_rules jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_commercial_entities_updated_at on public.commercial_entities;
create trigger trg_commercial_entities_updated_at
  before update on public.commercial_entities
  for each row execute function public.set_updated_at();

create table if not exists public.commercial_entity_documents (
  id uuid primary key default extensions.gen_random_uuid(),
  commercial_entity_id uuid not null references public.commercial_entities(id) on delete cascade,
  document_type text not null,
  title text not null,
  storage_ref text not null default '',
  verification_status text not null default 'PENDING_VERIFICATION'
    check (verification_status in ('PENDING_VERIFICATION', 'VERIFIED', 'REJECTED')),
  notes text not null default '',
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- 2. Provedores de pagamento (catálogo oficial de adaptadores suportados no backend)
create table if not exists public.payment_providers (
  code text primary key,
  display_name text not null,
  category text not null check (category in ('GATEWAY', 'WALLET', 'LOCAL_PAYMENT', 'BANK_TRANSFER')),
  has_backend_adapter boolean not null default false,
  is_automatic boolean not null default false,
  supports_one_time boolean not null default true,
  supports_recurring boolean not null default false,
  env_keys_hint text not null default '',
  documentation_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_payment_providers_updated_at on public.payment_providers;
create trigger trg_payment_providers_updated_at
  before update on public.payment_providers
  for each row execute function public.set_updated_at();

-- 3. Gestor universal de métodos de pagamento (sem colidir com payment_methods tokenizados de clientes)
create table if not exists public.payment_methods_config (
  id uuid primary key default extensions.gen_random_uuid(),
  internal_key text not null unique,
  name text not null,
  category text not null check (category in ('GATEWAY', 'WALLET', 'LOCAL_PAYMENT', 'BANK_TRANSFER')),
  provider_code text not null references public.payment_providers(code),
  commercial_entity_id uuid references public.commercial_entities(id) on delete set null,
  supported_countries text[] not null default array[]::text[],
  supported_currencies text[] not null default array[]::text[],
  is_automatic boolean not null default false,
  supports_one_time boolean not null default true,
  supports_recurring boolean not null default false,
  environment text not null default 'TEST' check (environment in ('TEST', 'LIVE')),
  credentials_ref text not null default '',
  integration_status text not null default 'NOT_CONFIGURED'
    check (integration_status in (
      'NOT_CONFIGURED', 'CONFIGURED', 'PENDING_VERIFICATION', 'PENDING_COMMERCIAL_APPROVAL',
      'TEST_MODE', 'ACTIVE', 'SUSPENDED', 'ERROR', 'RESTRICTED', 'DISCONNECTED'
    )),
  commercial_eligibility_status text not null default 'PENDING_COMMERCIAL_APPROVAL'
    check (commercial_eligibility_status in (
      'NOT_CONFIGURED', 'CONFIGURED', 'PENDING_VERIFICATION', 'PENDING_COMMERCIAL_APPROVAL',
      'TEST_MODE', 'ACTIVE', 'SUSPENDED', 'ERROR', 'RESTRICTED', 'DISCONNECTED'
    )),
  operational_status text not null default 'NOT_CONFIGURED'
    check (operational_status in (
      'NOT_CONFIGURED', 'CONFIGURED', 'PENDING_VERIFICATION', 'PENDING_COMMERCIAL_APPROVAL',
      'TEST_MODE', 'ACTIVE', 'SUSPENDED', 'ERROR', 'RESTRICTED', 'DISCONNECTED'
    )),
  tests_passed boolean not null default false,
  superadmin_authorized boolean not null default false,
  fee_percent numeric(6,3) not null default 0 check (fee_percent >= 0),
  fee_fixed numeric(14,2) not null default 0 check (fee_fixed >= 0),
  confirmation_eta text not null default '',
  instructions text not null default '',
  last_checked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_payment_methods_config_updated_at on public.payment_methods_config;
create trigger trg_payment_methods_config_updated_at
  before update on public.payment_methods_config
  for each row execute function public.set_updated_at();

-- 4. Contas de recebimento (bancárias e virtuais AirTM — com encriptação e marcação PERSONAL/BUSINESS)
create table if not exists public.bank_accounts (
  id uuid primary key default extensions.gen_random_uuid(),
  provider_code text not null default 'bank_transfer',
  account_name text not null,
  institution_name text not null,
  account_holder text not null,
  ownership_type text not null default 'PERSONAL' check (ownership_type in ('PERSONAL', 'BUSINESS')),
  country_code text not null check (char_length(country_code) = 2),
  currency_code text not null check (currency_code in ('AOA', 'USD', 'EUR', 'GBP', 'BRL')),
  account_type text not null default 'checking',
  -- Dados sensíveis armazenados apenas encriptados (AES-256-GCM no servidor)
  encrypted_sensitive_payload text,
  masked_identifier text not null default '',
  swift_or_bic text not null default '',
  local_bank_code text not null default '',
  account_reference text not null default '',
  commercial_entity_id uuid references public.commercial_entities(id) on delete set null,
  allowed_usage text not null default 'internal_only'
    check (allowed_usage in ('internal_only', 'business_settlement', 'checkout_bank_transfer')),
  restrictions text not null default '',
  proof_ref text not null default '',
  validation_status text not null default 'PENDING_VERIFICATION'
    check (validation_status in ('PENDING_VERIFICATION', 'PENDING_COMMERCIAL_APPROVAL', 'VERIFIED', 'RESTRICTED', 'REJECTED')),
  operational_status text not null default 'PENDING_VERIFICATION'
    check (operational_status in (
      'NOT_CONFIGURED', 'CONFIGURED', 'PENDING_VERIFICATION', 'PENDING_COMMERCIAL_APPROVAL',
      'TEST_MODE', 'ACTIVE', 'SUSPENDED', 'ERROR', 'RESTRICTED', 'DISCONNECTED'
    )),
  is_checkout_eligible boolean not null default false,
  -- Salvaguarda de integridade: contas pessoais nunca podem ficar elegíveis para checkout automático
  constraint chk_personal_not_checkout_eligible check (
    not (ownership_type = 'PERSONAL' and is_checkout_eligible = true)
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_bank_accounts_updated_at on public.bank_accounts;
create trigger trg_bank_accounts_updated_at
  before update on public.bank_accounts
  for each row execute function public.set_updated_at();

create table if not exists public.bank_account_verifications (
  id uuid primary key default extensions.gen_random_uuid(),
  bank_account_id uuid not null references public.bank_accounts(id) on delete cascade,
  decision text not null check (decision in ('VERIFIED', 'RESTRICTED', 'REJECTED', 'PENDING_VERIFICATION')),
  reason text not null,
  verified_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- 5. Instrumentos financeiros internos de despesa (ex.: cartão virtual AirTM — nunca gateway)
create table if not exists public.financial_instruments (
  id uuid primary key default extensions.gen_random_uuid(),
  provider_code text not null default 'airtm',
  label text not null,
  instrument_type text not null default 'virtual_card' check (instrument_type in ('virtual_card', 'physical_card', 'expense_wallet')),
  currency_code text not null check (currency_code in ('AOA', 'USD', 'EUR', 'GBP', 'BRL')),
  holder_name text not null,
  last4 text check (last4 is null or char_length(last4) = 4),
  commercial_entity_id uuid references public.commercial_entities(id) on delete set null,
  purpose_note text not null default 'Controlo interno de despesas — não utilizável para recebimentos de clientes.',
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'SUSPENDED', 'CLOSED')),
  created_at timestamptz not null default now()
);

-- 6. Moedas suportadas e histórico explícito de câmbio (sem conversões silenciosas)
create table if not exists public.supported_currencies (
  code text primary key check (code in ('AOA', 'USD', 'EUR', 'GBP', 'BRL')),
  name text not null,
  symbol text not null,
  decimal_places integer not null default 2 check (decimal_places between 0 and 4),
  rounding_mode text not null default 'half_up' check (rounding_mode in ('half_up', 'ceil', 'floor')),
  is_default boolean not null default false,
  is_active boolean not null default true,
  allowed_countries text[] not null default array[]::text[],
  allowed_providers text[] not null default array[]::text[],
  updated_at timestamptz not null default now()
);

create table if not exists public.currency_exchange_rates (
  id uuid primary key default extensions.gen_random_uuid(),
  base_currency text not null references public.supported_currencies(code),
  quote_currency text not null references public.supported_currencies(code),
  rate numeric(18,8) not null check (rate > 0),
  source text not null default 'superadmin_manual',
  effective_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (base_currency <> quote_currency)
);

create index if not exists idx_fx_rates_pair on public.currency_exchange_rates(base_currency, quote_currency, effective_at desc);

-- 7. Estender tabelas existentes (payment_transactions e invoices) sem apagar colunas/dados
alter table public.payment_transactions
  add column if not exists commercial_entity_id uuid references public.commercial_entities(id) on delete set null,
  add column if not exists payment_method_config_id uuid references public.payment_methods_config(id) on delete set null,
  add column if not exists bank_account_id uuid references public.bank_accounts(id) on delete set null,
  add column if not exists country_code text,
  add column if not exists gross_amount numeric(14,2),
  add column if not exists fee_amount numeric(14,2) not null default 0,
  add column if not exists net_amount numeric(14,2),
  add column if not exists charged_currency text,
  add column if not exists settled_currency text,
  add column if not exists settlement_amount numeric(14,2),
  add column if not exists exchange_rate_used numeric(18,8),
  add column if not exists exchange_rate_date timestamptz,
  add column if not exists lifecycle_status text not null default 'PENDING'
    check (lifecycle_status in (
      'CREATED', 'PENDING', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED',
      'EXPIRED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'UNDER_REVIEW'
    )),
  add column if not exists proof_file_ref text,
  add column if not exists expires_at timestamptz;

alter table public.invoices
  add column if not exists commercial_entity_id uuid references public.commercial_entities(id) on delete set null,
  add column if not exists gross_amount numeric(14,2),
  add column if not exists tax_amount numeric(14,2) not null default 0,
  add column if not exists net_amount numeric(14,2);

create table if not exists public.invoice_items (
  id uuid primary key default extensions.gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  description text not null,
  item_type text not null default 'base_plan' check (item_type in ('base_plan', 'additional_seat', 'discount', 'tax', 'adjustment')),
  quantity integer not null default 1 check (quantity >= 0),
  unit_amount numeric(14,2) not null default 0,
  total_amount numeric(14,2) not null default 0,
  currency_code text not null check (currency_code in ('AOA', 'USD', 'EUR', 'GBP', 'BRL')),
  created_at timestamptz not null default now()
);

-- 8. Histórico imutável de eventos de transação, webhooks (com idempotência), reconciliações, reembolsos e auditoria
create table if not exists public.payment_transaction_events (
  id uuid primary key default extensions.gen_random_uuid(),
  transaction_id uuid not null references public.payment_transactions(id) on delete cascade,
  previous_status text,
  new_status text not null,
  reason text not null default '',
  actor_user_id uuid references auth.users(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.payment_webhook_events (
  id uuid primary key default extensions.gen_random_uuid(),
  provider_code text not null,
  external_event_id text not null,
  event_type text not null,
  signature_valid boolean not null default false,
  processing_status text not null default 'RECEIVED' check (processing_status in ('RECEIVED', 'PROCESSED', 'DUPLICATE', 'FAILED', 'IGNORED')),
  payload_summary jsonb not null default '{}'::jsonb,
  error_message text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider_code, external_event_id)
);

create index if not exists idx_wh_events_received on public.payment_webhook_events(received_at desc);

create table if not exists public.payment_reconciliations (
  id uuid primary key default extensions.gen_random_uuid(),
  transaction_id uuid not null references public.payment_transactions(id) on delete restrict,
  bank_account_id uuid references public.bank_accounts(id) on delete set null,
  status text not null default 'RECONCILED' check (status in ('MATCHED', 'DISCREPANCY', 'RECONCILED')),
  settled_amount numeric(14,2) not null default 0,
  settled_currency text not null check (settled_currency in ('AOA', 'USD', 'EUR', 'GBP', 'BRL')),
  notes text not null default '',
  reconciled_by uuid references auth.users(id) on delete set null,
  reconciled_at timestamptz not null default now()
);

create table if not exists public.payment_refunds (
  id uuid primary key default extensions.gen_random_uuid(),
  transaction_id uuid not null references public.payment_transactions(id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  currency_code text not null check (currency_code in ('AOA', 'USD', 'EUR', 'GBP', 'BRL')),
  reason text not null,
  external_refund_id text,
  status text not null default 'PENDING' check (status in ('PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED')),
  requested_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.payment_audit_logs (
  id uuid primary key default extensions.gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  organization_id uuid references public.organizations(id) on delete set null,
  commercial_entity_id uuid references public.commercial_entities(id) on delete set null,
  previous_value jsonb,
  new_value jsonb,
  reason text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_payment_audit_created on public.payment_audit_logs(created_at desc);

-- ============================================================================
-- Seed idempotente (zero preços fictícios, zero métodos falsamente ativos)
-- ============================================================================
insert into public.commercial_entities (
  code, legal_name, trade_name, country_code, allowed_currencies, is_primary, verification_status
) values (
  'ABIZMAR-AO',
  'ABIZMAR Angola (a completar dados fiscais)',
  'ABIZMAR',
  'AO',
  array['AOA', 'USD', 'EUR', 'GBP']::text[],
  true,
  'PENDING_VERIFICATION'
) on conflict (code) do nothing;

insert into public.supported_currencies (code, name, symbol, decimal_places, is_default, is_active, allowed_countries, allowed_providers) values
  ('AOA', 'Kwanza Angolano', 'Kz', 2, true, true, array['AO']::text[], array['emis_mcx', 'bank_transfer']::text[]),
  ('USD', 'Dólar Americano', '$', 2, false, true, array['US', 'AO', 'GB', 'EU', 'BR']::text[], array['stripe', 'paypal', 'airtm', 'bank_transfer']::text[]),
  ('EUR', 'Euro', '€', 2, false, true, array['EU', 'PT', 'AO', 'GB']::text[], array['stripe', 'paypal', 'airtm', 'bank_transfer']::text[]),
  ('GBP', 'Libra Esterlina', '£', 2, false, true, array['GB', 'EU', 'AO']::text[], array['stripe', 'paypal', 'airtm', 'bank_transfer']::text[]),
  ('BRL', 'Real Brasileiro', 'R$', 2, false, true, array['BR']::text[], array['stripe', 'paypal', 'pix', 'bank_transfer']::text[])
on conflict (code) do nothing;

insert into public.payment_providers (code, display_name, category, has_backend_adapter, is_automatic, supports_one_time, supports_recurring, env_keys_hint, documentation_note) values
  ('stripe', 'Stripe', 'GATEWAY', true, true, true, true, 'STRIPE_SECRET_KEY + STRIPE_WEBHOOK_SECRET', 'Suporta Checkout, subscrições recorrentes, reembolsos e webhooks assinados. Verificar elegibilidade da entidade comercial antes de ativar em LIVE.'),
  ('paypal', 'PayPal', 'WALLET', true, true, true, false, 'PAYPAL_CLIENT_ID + PAYPAL_CLIENT_SECRET + PAYPAL_WEBHOOK_ID', 'Checkout via Orders v2. Confirmar capacidade comercial de recebimento/levantamento para a entidade associada.'),
  ('airtm', 'AirTM Payins', 'WALLET', true, true, true, false, 'AIRTM_API_KEY + AIRTM_WEBHOOK_SECRET', 'Integração Payins separada das contas virtuais e do cartão de despesas. Configurar apenas com documentação e credenciais oficiais.'),
  ('emis_mcx', 'EMIS / MULTICAIXA Express & GPO', 'LOCAL_PAYMENT', true, true, true, false, 'EMIS_MCX_MERCHANT_ID + EMIS_MCX_API_KEY + EMIS_MCX_WEBHOOK_SECRET', 'Aguardando contrato comercial com entidade adquirente e credenciais oficiais EMIS.'),
  ('pix', 'Pix (Brasil)', 'LOCAL_PAYMENT', true, true, true, false, 'PIX_PROVIDER_KEY + PIX_WEBHOOK_SECRET', 'Requer entidade brasileira elegível e provedor Pix configurado.'),
  ('bank_transfer', 'Transferência Bancária Manual', 'BANK_TRANSFER', true, false, true, false, 'Configurado no gestor de Contas de Recebimento', 'Exige validação humana pelo Super Admin após conferência bancária. Comprovativo não ativa subscrição automaticamente.')
on conflict (code) do nothing;

-- Métodos iniciais com estados honestos (nenhum ativado automaticamente sem aprovação)
insert into public.payment_methods_config (
  internal_key, name, category, provider_code, commercial_entity_id,
  supported_countries, supported_currencies, is_automatic, supports_one_time, supports_recurring,
  environment, integration_status, commercial_eligibility_status, operational_status,
  tests_passed, superadmin_authorized, confirmation_eta, instructions
)
select
  v.internal_key, v.name, v.category, v.provider_code, e.id,
  v.countries, v.currencies, v.is_auto, v.one_time, v.recurring,
  'TEST', v.int_status, v.comm_status, v.op_status,
  false, false, v.eta, v.instr
from (values
  ('stripe_global', 'Stripe — Cartões Internacionais', 'GATEWAY', 'stripe', array['BR', 'PT', 'EU', 'GB', 'US']::text[], array['EUR', 'USD', 'GBP', 'BRL']::text[], true, true, true, 'NOT_CONFIGURED', 'PENDING_COMMERCIAL_APPROVAL', 'NOT_CONFIGURED', 'Imediato', 'Associar a entidade comercial elegível antes de ativar em produção.'),
  ('paypal_global', 'PayPal Checkout', 'WALLET', 'paypal', array['BR', 'PT', 'EU', 'GB', 'US']::text[], array['EUR', 'USD', 'GBP', 'BRL']::text[], true, true, false, 'NOT_CONFIGURED', 'PENDING_COMMERCIAL_APPROVAL', 'PENDING_COMMERCIAL_APPROVAL', 'Imediato', 'Verificar elegibilidade de levantamento comercial antes de ativar.'),
  ('airtm_payins', 'AirTM Payins API', 'WALLET', 'airtm', array['AO', 'US', 'EU', 'GB', 'BR']::text[], array['USD', 'EUR', 'GBP']::text[], true, true, false, 'NOT_CONFIGURED', 'PENDING_COMMERCIAL_APPROVAL', 'NOT_CONFIGURED', 'Minutos a horas', 'Integração API Payins independente das contas virtuais pessoais.'),
  ('emis_gpo_mcx', 'MULTICAIXA Express / EMIS GPO', 'LOCAL_PAYMENT', 'emis_mcx', array['AO']::text[], array['AOA']::text[], true, true, false, 'NOT_CONFIGURED', 'PENDING_COMMERCIAL_APPROVAL', 'PENDING_COMMERCIAL_APPROVAL', 'Imediato', 'Requer contrato comercial e credenciais oficiais da EMIS.'),
  ('pix_br', 'Pix Instantâneo (Brasil)', 'LOCAL_PAYMENT', 'pix', array['BR']::text[], array['BRL']::text[], true, true, false, 'NOT_CONFIGURED', 'PENDING_COMMERCIAL_APPROVAL', 'NOT_CONFIGURED', 'Segundos', 'Requer entidade comercial brasileira registada.'),
  ('bank_transfer_aoa', 'Transferência Bancária (AOA)', 'BANK_TRANSFER', 'bank_transfer', array['AO']::text[], array['AOA']::text[], false, true, false, 'PENDING_VERIFICATION', 'PENDING_VERIFICATION', 'PENDING_VERIFICATION', 'Até 1–2 dias úteis após validação', 'Aguarda configuração de conta empresarial AOA verificada.'),
  ('bank_transfer_usd', 'Transferência Bancária (USD)', 'BANK_TRANSFER', 'bank_transfer', array['AO', 'US', 'EU', 'GB']::text[], array['USD']::text[], false, true, false, 'PENDING_VERIFICATION', 'PENDING_VERIFICATION', 'PENDING_VERIFICATION', 'Até 1–3 dias úteis após validação', 'Aguarda conta empresarial USD verificada.'),
  ('bank_transfer_eur', 'Transferência SEPA / EUR', 'BANK_TRANSFER', 'bank_transfer', array['PT', 'EU', 'AO']::text[], array['EUR']::text[], false, true, false, 'PENDING_VERIFICATION', 'PENDING_VERIFICATION', 'PENDING_VERIFICATION', 'Até 1–2 dias úteis após validação', 'Aguarda conta empresarial EUR verificada.'),
  ('bank_transfer_gbp', 'Transferência Bancária (GBP)', 'BANK_TRANSFER', 'bank_transfer', array['GB', 'EU', 'AO']::text[], array['GBP']::text[], false, true, false, 'PENDING_VERIFICATION', 'PENDING_VERIFICATION', 'PENDING_VERIFICATION', 'Até 1–3 dias úteis após validação', 'Aguarda conta empresarial GBP verificada.'),
  ('bank_transfer_brl', 'Transferência Bancária (BRL)', 'BANK_TRANSFER', 'bank_transfer', array['BR']::text[], array['BRL']::text[], false, true, false, 'PENDING_VERIFICATION', 'PENDING_VERIFICATION', 'PENDING_VERIFICATION', 'Até 1–2 dias úteis após validação', 'Aguarda entidade brasileira e conta empresarial BRL verificada.')
) as v(internal_key, name, category, provider_code, countries, currencies, is_auto, one_time, recurring, int_status, comm_status, op_status, eta, instr)
left join public.commercial_entities e on e.code = 'ABIZMAR-AO'
on conflict (internal_key) do nothing;

-- ============================================================================
-- RLS — Isolamento rigoroso (Super Admin only para administração financeira)
-- ============================================================================
alter table public.commercial_entities enable row level security;
alter table public.commercial_entity_documents enable row level security;
alter table public.payment_providers enable row level security;
alter table public.payment_methods_config enable row level security;
alter table public.bank_accounts enable row level security;
alter table public.bank_account_verifications enable row level security;
alter table public.financial_instruments enable row level security;
alter table public.supported_currencies enable row level security;
alter table public.currency_exchange_rates enable row level security;
alter table public.invoice_items enable row level security;
alter table public.payment_transaction_events enable row level security;
alter table public.payment_webhook_events enable row level security;
alter table public.payment_reconciliations enable row level security;
alter table public.payment_refunds enable row level security;
alter table public.payment_audit_logs enable row level security;

-- Tabelas exclusivamente de Super Admin (nenhum cliente vê contas internas, entidades ou webhooks)
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'commercial_entities',
    'commercial_entity_documents',
    'payment_providers',
    'payment_methods_config',
    'bank_accounts',
    'bank_account_verifications',
    'financial_instruments',
    'payment_webhook_events',
    'payment_reconciliations',
    'payment_audit_logs'
  ] loop
    execute format('drop policy if exists "%s_superadmin_all" on public.%I', tbl, tbl);
    execute format(
      'create policy "%s_superadmin_all" on public.%I for all using (public.is_platform_superadmin()) with check (public.is_platform_superadmin())',
      tbl, tbl
    );
  end loop;
end $$;

-- Moedas e câmbio: leitura autenticada, escrita apenas Super Admin
drop policy if exists "supported_currencies_read" on public.supported_currencies;
create policy "supported_currencies_read" on public.supported_currencies for select using (auth.role() = 'authenticated' or public.is_platform_superadmin());
drop policy if exists "supported_currencies_superadmin" on public.supported_currencies;
create policy "supported_currencies_superadmin" on public.supported_currencies for all using (public.is_platform_superadmin()) with check (public.is_platform_superadmin());

drop policy if exists "fx_rates_read" on public.currency_exchange_rates;
create policy "fx_rates_read" on public.currency_exchange_rates for select using (auth.role() = 'authenticated' or public.is_platform_superadmin());
drop policy if exists "fx_rates_superadmin" on public.currency_exchange_rates;
create policy "fx_rates_superadmin" on public.currency_exchange_rates for all using (public.is_platform_superadmin()) with check (public.is_platform_superadmin());

-- Reembolsos, itens de fatura e eventos de transação: leitura isolada por organização; escrita só Super Admin/servidor
drop policy if exists "invoice_items_read" on public.invoice_items;
create policy "invoice_items_read" on public.invoice_items for select
  using (exists (
    select 1 from public.invoices i
    where i.id = invoice_items.invoice_id
      and (public.is_active_org_member(i.organization_id) or public.is_platform_superadmin())
  ));

drop policy if exists "tx_events_read" on public.payment_transaction_events;
create policy "tx_events_read" on public.payment_transaction_events for select
  using (exists (
    select 1 from public.payment_transactions t
    where t.id = payment_transaction_events.transaction_id
      and (public.is_active_org_member(t.organization_id) or public.is_platform_superadmin())
  ));

drop policy if exists "refunds_read" on public.payment_refunds;
create policy "refunds_read" on public.payment_refunds for select
  using (public.is_active_org_member(organization_id) or public.is_platform_superadmin());
drop policy if exists "refunds_superadmin_write" on public.payment_refunds;
create policy "refunds_superadmin_write" on public.payment_refunds for all
  using (public.is_platform_superadmin()) with check (public.is_platform_superadmin());

commit;
