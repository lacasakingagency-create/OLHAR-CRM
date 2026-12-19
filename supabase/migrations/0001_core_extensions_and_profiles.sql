-- ============================================================================
-- MIGRATION 0001 — Extensões Core, Funções Utilitárias e Perfis de Utilizadores
-- Ordem de execução: 1 de 9
-- Finalidade:
--   1. Ativar extensões pgcrypto e citext para UUIDs seguros e emails case-insensitive.
--   2. Criar função trigger reutilizável public.set_updated_at().
--   3. Criar/validar public.profiles sincronizada com auth.users (Supabase Auth).
--   4. Criar trigger handle_new_auth_user() + backfill idempotente + hardening de GRANTS.
-- Dependências: schema auth (Supabase Auth).
-- ============================================================================

begin;

create extension if not exists pgcrypto schema extensions;
create extension if not exists citext schema extensions;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
begin
  if to_regclass('public.profiles') is null then
    create table public.profiles (
      id uuid primary key references auth.users(id) on delete cascade,
      email extensions.citext unique,
      full_name text not null default '',
      avatar_url text,
      phone_e164 text,
      locale text not null default 'pt-PT' check (locale in ('pt-PT', 'pt-AO', 'pt-BR', 'en-US', 'en-GB')),
      default_organization_id uuid,
      is_active boolean not null default true,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  else
    alter table public.profiles
      add column if not exists email extensions.citext,
      add column if not exists full_name text not null default '',
      add column if not exists avatar_url text,
      add column if not exists phone_e164 text,
      add column if not exists locale text not null default 'pt-PT',
      add column if not exists default_organization_id uuid,
      add column if not exists is_active boolean not null default true,
      add column if not exists created_at timestamptz not null default now(),
      add column if not exists updated_at timestamptz not null default now();

    if not exists (
      select 1 from pg_constraint
      where conrelid = 'public.profiles'::regclass
        and conname = 'chk_profiles_locale'
    ) then
      alter table public.profiles
        add constraint chk_profiles_locale
        check (locale in ('pt-PT', 'pt-AO', 'pt-BR', 'en-US', 'en-GB')) not valid;
    end if;
  end if;
end $$;

create index if not exists idx_profiles_email on public.profiles(email);
create index if not exists idx_profiles_default_org on public.profiles(default_organization_id);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_name text;
begin
  v_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Utilizador'
  );

  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, v_name)
  on conflict (id) do update
    set email = coalesce(excluded.email, public.profiles.email),
        full_name = case
          when nullif(trim(public.profiles.full_name), '') is null then excluded.full_name
          else public.profiles.full_name
        end,
        updated_at = now();

  return new;
exception
  when others then
    raise exception 'Falha ao criar perfil para auth.users (%): %', new.id, sqlerrm;
end;
$$;

revoke all on function public.set_updated_at() from public, anon;
revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- Backfill seguro para utilizadores já registados no Supabase Auth antes desta migration
insert into public.profiles (id, email, full_name)
select
  u.id,
  u.email,
  coalesce(
    nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'Utilizador'
  )
from auth.users u
on conflict (id) do nothing;

comment on table public.profiles is 'Perfis de utilizadores autenticados via Supabase Auth.';

commit;
