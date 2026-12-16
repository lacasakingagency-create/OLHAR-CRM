-- Schema SQL para OLHAR CRM no Supabase (PostgreSQL)
-- Execute este script no SQL Editor do seu projeto Supabase.

create table if not exists public.leads (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  contact text not null default '',
  phone text not null default '',
  email text,
  product text not null default 'RedeAula',
  stage text not null default 'Novo lead',
  source text not null default 'Visita',
  estimated_value numeric,
  general_notes text,
  next_t bigint,
  next_label text,
  next_topic text,
  created_at bigint not null,
  updated_at bigint not null
);

create table if not exists public.lead_events (
  id text primary key,
  lead_id text not null references public.leads(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  t bigint not null,
  type text not null,
  res text not null,
  note text not null default '',
  appt bigint
);

create table if not exists public.crm_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  seller_name text not null default 'Abismar',
  whatsapp_template text not null default 'Olá! Fala o {vendedor}. Posso apresentar-lhe a nossa solução {produto} para a {empresa}?',
  currency_symbol text not null default 'Kz',
  products jsonb not null default '["RedeAula","Resolve Express","Gestão Pro","Consultoria Comercial"]'::jsonb,
  sources jsonb not null default '["Visita","Google Maps","Indicação","Redes sociais","Chamada fria","Website"]'::jsonb,
  theme text not null default 'light'
);

create index if not exists idx_leads_user_id on public.leads(user_id);
create index if not exists idx_lead_events_lead_id on public.lead_events(lead_id);
create index if not exists idx_lead_events_user_id on public.lead_events(user_id);

-- Ativar Row Level Security (RLS)
alter table public.leads enable row level security;
alter table public.lead_events enable row level security;
alter table public.crm_settings enable row level security;

-- Políticas de acesso isoladas por utilizador autenticado
create policy "Users manage own leads"
  on public.leads for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users manage own lead events"
  on public.lead_events for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users manage own settings"
  on public.crm_settings for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
