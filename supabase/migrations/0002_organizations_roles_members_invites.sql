-- ============================================================================
-- MIGRATION 0002 — Organizações, Funções/Permissões, Membros e Convites
-- Ordem de execução: 2 de 9
-- Finalidade:
--   1. Criar/validar public.organizations (núcleo multi-tenant + product_scope).
--   2. Criar matriz public.role_permissions para controlo RBAC granular.
--   3. Criar public.organization_members e public.organization_invitations.
--   4. Criar funções SECURITY DEFINER seguras baseadas em auth.uid() com
--      search_path fixo e REVOKE/GRANT explícito.
--   5. Corrigir accept_organization_invitation() para persistir status='expired'
--      sem rollback e adicionar create_organization_invitation() com SHA-256.
-- Dependências: 0001_core_extensions_and_profiles.sql.
-- ============================================================================

begin;

do $$
begin
  if to_regclass('public.organizations') is null then
    create table public.organizations (
      id uuid primary key default extensions.gen_random_uuid(),
      name text not null check (char_length(trim(name)) >= 2),
      slug text unique not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
      product_scope text not null default 'olhar-crm' check (product_scope in ('olhar-crm', 'redeaula-crm')),
      is_personal boolean not null default false,
      status text not null default 'active' check (status in ('active', 'suspended', 'archived')),
      created_by uuid references auth.users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  else
    alter table public.organizations
      add column if not exists product_scope text not null default 'olhar-crm',
      add column if not exists is_personal boolean not null default false,
      add column if not exists status text not null default 'active',
      add column if not exists created_by uuid references auth.users(id) on delete set null,
      add column if not exists created_at timestamptz not null default now(),
      add column if not exists updated_at timestamptz not null default now();
  end if;
end $$;

create index if not exists idx_organizations_created_by on public.organizations(created_by);
create index if not exists idx_organizations_scope_status on public.organizations(product_scope, status);

drop trigger if exists trg_organizations_updated_at on public.organizations;
create trigger trg_organizations_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'fk_profiles_default_organization'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint fk_profiles_default_organization
      foreign key (default_organization_id)
      references public.organizations(id)
      on delete set null;
  end if;
end $$;

do $$
begin
  if to_regclass('public.role_permissions') is null then
    create table public.role_permissions (
      role text not null check (role in ('owner', 'admin', 'manager', 'agent', 'viewer')),
      permission text not null,
      description text not null default '',
      primary key (role, permission)
    );
  end if;
end $$;

insert into public.role_permissions (role, permission, description) values
  ('owner', 'org.manage', 'Gerir organização, faturação e eliminação'),
  ('owner', 'members.manage', 'Convidar, promover e remover membros'),
  ('owner', 'crm.read', 'Consultar clientes, leads e atividades'),
  ('owner', 'crm.write', 'Criar, editar e eliminar clientes, leads e atividades'),
  ('owner', 'ai.use', 'Utilizar agentes OLHAR AI'),
  ('owner', 'ai.manage', 'Configurar políticas, canais e aprovações AI'),
  ('owner', 'integrations.manage', 'Configurar integrações e webhooks'),
  ('owner', 'audit.read', 'Consultar logs completos de auditoria'),
  ('admin', 'members.manage', 'Convidar e gerir membros não-owner'),
  ('admin', 'crm.read', 'Consultar dados do CRM'),
  ('admin', 'crm.write', 'Gerir dados do CRM'),
  ('admin', 'ai.use', 'Utilizar agentes OLHAR AI'),
  ('admin', 'ai.manage', 'Configurar políticas e canais AI'),
  ('admin', 'integrations.manage', 'Gerir integrações da organização'),
  ('admin', 'audit.read', 'Consultar auditoria da organização'),
  ('manager', 'crm.read', 'Consultar dados do CRM'),
  ('manager', 'crm.write', 'Gerir leads, clientes e atividades'),
  ('manager', 'ai.use', 'Utilizar agentes OLHAR AI'),
  ('manager', 'ai.manage', 'Aprovar mensagens e handoffs'),
  ('agent', 'crm.read', 'Consultar leads e clientes da organização'),
  ('agent', 'crm.write', 'Atualizar leads, contactos e atividades'),
  ('agent', 'ai.use', 'Utilizar agentes OLHAR AI em modo manual/assistido'),
  ('viewer', 'crm.read', 'Leitura apenas do CRM'),
  ('viewer', 'ai.use', 'Consulta apenas no OLHAR AI sem mutações')
on conflict (role, permission) do nothing;

do $$
begin
  if to_regclass('public.organization_members') is null then
    create table public.organization_members (
      id uuid primary key default extensions.gen_random_uuid(),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      display_name text,
      role text not null check (role in ('owner', 'admin', 'manager', 'agent', 'viewer')),
      status text not null default 'active' check (status in ('active', 'invited', 'suspended')),
      invited_by uuid references auth.users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (organization_id, user_id)
    );
  else
    alter table public.organization_members
      add column if not exists display_name text,
      add column if not exists invited_by uuid references auth.users(id) on delete set null,
      add column if not exists updated_at timestamptz not null default now();
  end if;
end $$;

create index if not exists idx_org_members_user_org_status
  on public.organization_members(user_id, organization_id, status);

drop trigger if exists trg_org_members_updated_at on public.organization_members;
create trigger trg_org_members_updated_at
  before update on public.organization_members
  for each row execute function public.set_updated_at();

do $$
begin
  if to_regclass('public.organization_invitations') is null then
    create table public.organization_invitations (
      id uuid primary key default extensions.gen_random_uuid(),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      email extensions.citext not null,
      role text not null check (role in ('admin', 'manager', 'agent', 'viewer')),
      token_hash text not null unique,
      status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
      invited_by uuid not null references auth.users(id) on delete cascade,
      accepted_by uuid references auth.users(id) on delete set null,
      expires_at timestamptz not null default (now() + interval '7 days'),
      created_at timestamptz not null default now(),
      accepted_at timestamptz
    );
  else
    alter table public.organization_invitations
      add column if not exists accepted_by uuid references auth.users(id) on delete set null,
      add column if not exists accepted_at timestamptz;
  end if;
end $$;

create unique index if not exists idx_org_invites_pending_unique
  on public.organization_invitations(organization_id, email)
  where status = 'pending';
create index if not exists idx_org_invites_email
  on public.organization_invitations(email, status);

-- Funções seguras de autorização baseadas exclusivamente em auth.uid()
create or replace function public.is_active_org_member(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_org_id is not null and auth.uid() is not null and exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    left join public.profiles p on p.id = m.user_id
    where m.organization_id = p_org_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and o.status = 'active'
      and coalesce(p.is_active, true) = true
  );
$$;

create or replace function public.is_org_admin_or_owner(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_org_id is not null and auth.uid() is not null and exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    left join public.profiles p on p.id = m.user_id
    where m.organization_id = p_org_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.role in ('owner', 'admin')
      and o.status = 'active'
      and coalesce(p.is_active, true) = true
  );
$$;

create or replace function public.has_org_permission(p_org_id uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_org_id is not null and auth.uid() is not null and exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    join public.role_permissions rp on rp.role = m.role
    left join public.profiles p on p.id = m.user_id
    where m.organization_id = p_org_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and o.status = 'active'
      and coalesce(p.is_active, true) = true
      and rp.permission = p_permission
  );
$$;

create or replace function public.create_organization_with_owner(
  p_name text,
  p_slug text default null,
  p_product_scope text default 'olhar-crm',
  p_is_personal boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_org_id uuid;
  v_clean_name text;
  v_clean_slug text;
  v_user_name text;
  v_scope text;
begin
  if v_uid is null then
    raise exception 'Utilizador não autenticado.' using errcode = '28000';
  end if;

  v_scope := case when p_product_scope = 'redeaula-crm' then 'redeaula-crm' else 'olhar-crm' end;
  v_clean_name := coalesce(nullif(trim(p_name), ''), 'Minha Organização');
  v_clean_slug := coalesce(
    nullif(regexp_replace(lower(trim(coalesce(p_slug, v_clean_name))), '[^a-z0-9]+', '-', 'g'), ''),
    'org'
  );
  v_clean_slug := trim(both '-' from left(v_clean_slug, 44)) || '-' || substr(replace(extensions.gen_random_uuid()::text, '-', ''), 1, 8);

  select full_name into v_user_name from public.profiles where id = v_uid;

  insert into public.organizations (name, slug, product_scope, is_personal, created_by)
  values (v_clean_name, v_clean_slug, v_scope, p_is_personal, v_uid)
  returning id into v_org_id;

  insert into public.organization_members (organization_id, user_id, display_name, role, status, invited_by)
  values (v_org_id, v_uid, coalesce(nullif(v_user_name, ''), 'Proprietário'), 'owner', 'active', v_uid);

  update public.profiles
  set default_organization_id = coalesce(default_organization_id, v_org_id)
  where id = v_uid;

  return v_org_id;
end;
$$;

-- Cria convite com hash SHA-256 (nunca armazena token em texto plano na tabela)
create or replace function public.create_organization_invitation(
  p_organization_id uuid,
  p_email text,
  p_role text default 'agent',
  p_expires_in_days integer default 7
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_raw_token text;
  v_hash text;
  v_inv_id uuid;
  v_expires_at timestamptz;
  v_clean_email text;
begin
  if v_uid is null then
    raise exception 'Utilizador não autenticado.' using errcode = '28000';
  end if;

  if not public.has_org_permission(p_organization_id, 'members.manage') then
    raise exception 'Sem permissão para convidar membros nesta organização.' using errcode = '42501';
  end if;

  if p_role not in ('admin', 'manager', 'agent', 'viewer') then
    raise exception 'Função inválida para convite (%).', p_role using errcode = '22023';
  end if;

  v_clean_email := lower(trim(coalesce(p_email, '')));
  if v_clean_email = '' or position('@' in v_clean_email) = 0 then
    raise exception 'Email de convite inválido.' using errcode = '22023';
  end if;

  v_raw_token := 'inv-' || replace(extensions.gen_random_uuid()::text, '-', '') || substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 16);
  v_hash := encode(extensions.digest(v_raw_token, 'sha256'), 'hex');
  v_expires_at := now() + make_interval(days => greatest(1, least(coalesce(p_expires_in_days, 7), 30)));

  update public.organization_invitations
  set status = 'revoked'
  where organization_id = p_organization_id
    and email = v_clean_email
    and status = 'pending';

  insert into public.organization_invitations (
    organization_id, email, role, token_hash, status, invited_by, expires_at
  )
  values (
    p_organization_id, v_clean_email, p_role, v_hash, 'pending', v_uid, v_expires_at
  )
  returning id into v_inv_id;

  return jsonb_build_object(
    'ok', true,
    'invitation_id', v_inv_id,
    'token', v_raw_token,
    'expires_at', v_expires_at
  );
end;
$$;

-- Aceita convite retornando jsonb (permite persistir status='expired' sem rollback por RAISE EXCEPTION)
drop function if exists public.accept_organization_invitation(text);
create or replace function public.accept_organization_invitation(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_hash text;
  v_inv public.organization_invitations%rowtype;
  v_name text;
begin
  if v_uid is null then
    return jsonb_build_object(
      'ok', false,
      'status', 'unauthenticated',
      'error', 'Utilizador não autenticado.'
    );
  end if;

  select email into v_email from auth.users where id = v_uid;
  v_hash := encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');

  select * into v_inv
  from public.organization_invitations
  where token_hash = v_hash
  for update;

  if not found then
    return jsonb_build_object(
      'ok', false,
      'status', 'invalid',
      'error', 'Convite inválido ou inexistente.'
    );
  end if;

  if v_inv.status <> 'pending' then
    return jsonb_build_object(
      'ok', false,
      'status', v_inv.status,
      'error', 'Convite já foi utilizado, revogado ou expirado.'
    );
  end if;

  if v_inv.expires_at < now() then
    update public.organization_invitations
    set status = 'expired'
    where id = v_inv.id;

    return jsonb_build_object(
      'ok', false,
      'status', 'expired',
      'organization_id', v_inv.organization_id,
      'error', 'Convite expirado.'
    );
  end if;

  if lower(coalesce(v_email, '')) <> lower(v_inv.email::text) then
    return jsonb_build_object(
      'ok', false,
      'status', 'email_mismatch',
      'error', 'Este convite pertence a outro endereço de email.'
    );
  end if;

  select full_name into v_name from public.profiles where id = v_uid;

  insert into public.organization_members (organization_id, user_id, display_name, role, status, invited_by)
  values (v_inv.organization_id, v_uid, coalesce(nullif(v_name, ''), v_email), v_inv.role, 'active', v_inv.invited_by)
  on conflict (organization_id, user_id) do update
    set role = excluded.role,
        status = 'active',
        updated_at = now();

  update public.organization_invitations
  set status = 'accepted',
      accepted_by = v_uid,
      accepted_at = now()
  where id = v_inv.id;

  return jsonb_build_object(
    'ok', true,
    'status', 'accepted',
    'organization_id', v_inv.organization_id,
    'role', v_inv.role
  );
end;
$$;

revoke all on function public.is_active_org_member(uuid) from public, anon;
revoke all on function public.is_org_admin_or_owner(uuid) from public, anon;
revoke all on function public.has_org_permission(uuid, text) from public, anon;
revoke all on function public.create_organization_with_owner(text, text, text, boolean) from public, anon;
revoke all on function public.create_organization_invitation(uuid, text, text, integer) from public, anon;
revoke all on function public.accept_organization_invitation(text) from public, anon;

grant execute on function public.is_active_org_member(uuid) to authenticated;
grant execute on function public.is_org_admin_or_owner(uuid) to authenticated;
grant execute on function public.has_org_permission(uuid, text) to authenticated;
grant execute on function public.create_organization_with_owner(text, text, text, boolean) to authenticated;
grant execute on function public.create_organization_invitation(uuid, text, text, integer) to authenticated;
grant execute on function public.accept_organization_invitation(text) to authenticated;

commit;
