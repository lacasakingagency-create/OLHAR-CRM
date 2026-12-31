-- ============================================================================
-- MIGRATION 0017 — RBAC Granular, Funções Personalizadas, Modelos e Convites v2
-- Ordem de execução: 17
-- Finalidade:
--   1. Estender funções suportadas em organization_members e organization_invitations
--      (owner, admin, manager, supervisor, commercial, agent, collaborator, viewer).
--   2. Criar public.organization_roles (funções personalizadas por organização).
--   3. Criar public.permission_templates (modelos reutilizáveis de permissões).
--   4. Criar public.member_permission_overrides (permissões personalizadas por utilizador).
--   5. Criar public.team_audit_logs (auditoria de convites, RBAC e gestão de equipa).
--   6. Estender public.organization_invitations com metadados de convite completo.
--   7. Aplicar RLS estrito com isolamento multi-tenant e prevenção de escalada.
--   8. Adicionar/atualizar funções SECURITY DEFINER com SHA-256 e revogação de anon.
-- ============================================================================

begin;

-- 1. Estender constraints de funções em organization_members e organization_invitations
do $$
declare
  v_con record;
begin
  if to_regclass('public.organization_members') is not null then
    for v_con in
      select conname from pg_constraint
      where conrelid = 'public.organization_members'::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) ilike '%role%'
    loop
      execute format('alter table public.organization_members drop constraint %I', v_con.conname);
    end loop;

    alter table public.organization_members
      add constraint chk_org_members_role
      check (role in ('owner', 'admin', 'manager', 'supervisor', 'commercial', 'agent', 'collaborator', 'viewer'));
  end if;

  if to_regclass('public.organization_invitations') is not null then
    for v_con in
      select conname from pg_constraint
      where conrelid = 'public.organization_invitations'::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) ilike '%role%'
    loop
      execute format('alter table public.organization_invitations drop constraint %I', v_con.conname);
    end loop;

    alter table public.organization_invitations
      add constraint chk_org_invitations_role
      check (role in ('admin', 'manager', 'supervisor', 'commercial', 'agent', 'collaborator', 'viewer'));

    for v_con in
      select conname from pg_constraint
      where conrelid = 'public.organization_invitations'::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) ilike '%status%'
    loop
      execute format('alter table public.organization_invitations drop constraint %I', v_con.conname);
    end loop;

    alter table public.organization_invitations
      add constraint chk_org_invitations_status
      check (status in ('pending', 'accepted', 'revoked', 'cancelled', 'expired'));
  end if;
end $$;

-- 2. Atualizar role_permissions com supervisor, commercial e collaborator
do $$
declare
  v_con record;
begin
  if to_regclass('public.role_permissions') is not null then
    for v_con in
      select conname from pg_constraint
      where conrelid = 'public.role_permissions'::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) ilike '%role%'
    loop
      execute format('alter table public.role_permissions drop constraint %I', v_con.conname);
    end loop;

    alter table public.role_permissions
      add constraint chk_role_permissions_role
      check (role in ('owner', 'admin', 'manager', 'supervisor', 'commercial', 'agent', 'collaborator', 'viewer'));
  end if;
end $$;

insert into public.role_permissions (role, permission, description) values
  ('owner', 'billing.manage', 'Gerir subscrição e licenças da organização'),
  ('owner', 'roles.manage', 'Criar funções personalizadas e modelos de permissões'),
  ('owner', 'reports.export', 'Exportar relatórios da organização'),
  ('owner', 'board.manage', 'Gerir quadros ABIZMAR BOARD'),
  ('admin', 'org.manage', 'Gerir estrutura da organização'),
  ('admin', 'billing.manage', 'Gerir subscrição e licenças da organização'),
  ('admin', 'roles.manage', 'Criar funções personalizadas e modelos de permissões'),
  ('admin', 'reports.export', 'Exportar relatórios da organização'),
  ('admin', 'board.manage', 'Gerir quadros ABIZMAR BOARD'),
  ('manager', 'team.view', 'Consultar membros da equipa atribuída'),
  ('manager', 'reports.export', 'Exportar relatórios da equipa'),
  ('manager', 'board.manage', 'Gerir projetos e quadros autorizados'),
  ('supervisor', 'crm.read', 'Acompanhar leads e oportunidades da equipa'),
  ('supervisor', 'crm.write', 'Atualizar atividades autorizadas da equipa'),
  ('supervisor', 'ai.use', 'Utilizar ABIZMAR BRAIN conforme permissões'),
  ('supervisor', 'team.view', 'Monitorizar equipa atribuída'),
  ('supervisor', 'reports.export', 'Emitir relatórios autorizados'),
  ('commercial', 'crm.read', 'Consultar próprios contactos e leads'),
  ('commercial', 'crm.write', 'Criar e editar próprios leads e oportunidades'),
  ('commercial', 'ai.use', 'Utilizar BRAIN para tarefas comerciais autorizadas'),
  ('collaborator', 'crm.read', 'Consultar informações autorizadas'),
  ('collaborator', 'ai.use', 'Utilizar ferramentas internas autorizadas')
on conflict (role, permission) do nothing;

-- 3. Funções personalizadas da organização (+ Adicionar função)
create table if not exists public.organization_roles (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9_-]{1,48}$' and slug not in ('superadmin', 'owner')),
  name text not null check (char_length(trim(name)) >= 2),
  description text not null default '',
  base_role text not null default 'collaborator' check (base_role in ('admin', 'manager', 'supervisor', 'commercial', 'collaborator')),
  data_scope text not null default 'own' check (data_scope in ('all', 'team', 'own')),
  permissions_json jsonb not null default '{}'::jsonb,
  is_system boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, slug)
);

create index if not exists idx_org_roles_org on public.organization_roles(organization_id);

drop trigger if exists trg_org_roles_updated_at on public.organization_roles;
create trigger trg_org_roles_updated_at
  before update on public.organization_roles
  for each row execute function public.set_updated_at();

-- 4. Modelos reutilizáveis de permissões
create table if not exists public.permission_templates (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 2),
  description text not null default '',
  data_scope text not null default 'own' check (data_scope in ('all', 'team', 'own')),
  permissions_json jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name)
);

create index if not exists idx_perm_templates_org on public.permission_templates(organization_id);

drop trigger if exists trg_perm_templates_updated_at on public.permission_templates;
create trigger trg_perm_templates_updated_at
  before update on public.permission_templates
  for each row execute function public.set_updated_at();

-- 5. Permissões personalizadas por utilizador na organização
create table if not exists public.member_permission_overrides (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  custom_role_id uuid references public.organization_roles(id) on delete set null,
  data_scope text not null default 'own' check (data_scope in ('all', 'team', 'own')),
  permissions_json jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create index if not exists idx_member_perm_overrides_org_user
  on public.member_permission_overrides(organization_id, user_id);

drop trigger if exists trg_member_perm_overrides_updated_at on public.member_permission_overrides;
create trigger trg_member_perm_overrides_updated_at
  before update on public.member_permission_overrides
  for each row execute function public.set_updated_at();

-- 6. Auditoria de equipa, convites e RBAC
create table if not exists public.team_audit_logs (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  target_user_id uuid references auth.users(id) on delete set null,
  target_email text,
  action text not null,
  summary text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_team_audit_logs_org_created
  on public.team_audit_logs(organization_id, created_at desc);

-- 7. Estender organization_invitations com campos completos de convite
alter table public.organization_invitations
  add column if not exists full_name text,
  add column if not exists custom_role_id uuid references public.organization_roles(id) on delete set null,
  add column if not exists branch_id uuid,
  add column if not exists department_id uuid,
  add column if not exists team_id uuid,
  add column if not exists data_scope text not null default 'own',
  add column if not exists permissions_json jsonb,
  add column if not exists message text,
  add column if not exists resent_count integer not null default 0,
  add column if not exists last_sent_at timestamptz not null default now(),
  add column if not exists cancelled_by uuid references auth.users(id) on delete set null,
  add column if not exists cancelled_at timestamptz,
  add column if not exists email_delivery_status text not null default 'pending',
  add column if not exists extra_seat_confirmed boolean not null default false,
  add column if not exists extra_seat_cost_snapshot numeric(14,2) not null default 0,
  add column if not exists invited_by_name text;

-- 8. Adicionar coluna opcional custom_role_id e suspended_at em organization_members
alter table public.organization_members
  add column if not exists custom_role_id uuid references public.organization_roles(id) on delete set null,
  add column if not exists suspended_at timestamptz,
  add column if not exists suspension_reason text,
  add column if not exists removed_at timestamptz;

-- 9. RLS rigoroso (isolamento multi-tenant + zero escalada)
alter table public.organization_roles enable row level security;
alter table public.permission_templates enable row level security;
alter table public.member_permission_overrides enable row level security;
alter table public.team_audit_logs enable row level security;

drop policy if exists org_roles_select on public.organization_roles;
create policy org_roles_select on public.organization_roles
  for select using (public.is_active_org_member(organization_id));

drop policy if exists org_roles_write on public.organization_roles;
create policy org_roles_write on public.organization_roles
  for all using (public.is_org_admin_or_owner(organization_id))
  with check (public.is_org_admin_or_owner(organization_id));

drop policy if exists perm_templates_select on public.permission_templates;
create policy perm_templates_select on public.permission_templates
  for select using (public.is_active_org_member(organization_id));

drop policy if exists perm_templates_write on public.permission_templates;
create policy perm_templates_write on public.permission_templates
  for all using (public.is_org_admin_or_owner(organization_id))
  with check (public.is_org_admin_or_owner(organization_id));

drop policy if exists member_perm_overrides_select on public.member_permission_overrides;
create policy member_perm_overrides_select on public.member_permission_overrides
  for select using (
    user_id = auth.uid()
    or public.is_org_admin_or_owner(organization_id)
  );

drop policy if exists member_perm_overrides_write on public.member_permission_overrides;
create policy member_perm_overrides_write on public.member_permission_overrides
  for all using (public.is_org_admin_or_owner(organization_id))
  with check (public.is_org_admin_or_owner(organization_id));

drop policy if exists team_audit_logs_select on public.team_audit_logs;
create policy team_audit_logs_select on public.team_audit_logs
  for select using (public.is_org_admin_or_owner(organization_id));

drop policy if exists team_audit_logs_insert on public.team_audit_logs;
create policy team_audit_logs_insert on public.team_audit_logs
  for insert with check (public.is_active_org_member(organization_id));

-- 10. Atualizar accept_organization_invitation para aplicar custom_role_id, overrides, filial/equipa e auditoria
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
      'error', 'Este convite já foi utilizado, cancelado ou expirado.'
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
      'error', 'Este convite expirou. Peça um reenvio ao administrador.'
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

  insert into public.organization_members (
    organization_id, user_id, display_name, role, status, invited_by, custom_role_id
  )
  values (
    v_inv.organization_id,
    v_uid,
    coalesce(nullif(v_inv.full_name, ''), nullif(v_name, ''), v_email),
    v_inv.role,
    'active',
    v_inv.invited_by,
    v_inv.custom_role_id
  )
  on conflict (organization_id, user_id) do update
    set role = excluded.role,
        custom_role_id = excluded.custom_role_id,
        status = 'active',
        suspended_at = null,
        suspension_reason = null,
        removed_at = null,
        updated_at = now();

  if v_inv.permissions_json is not null or v_inv.custom_role_id is not null then
    insert into public.member_permission_overrides (
      organization_id, user_id, custom_role_id, data_scope, permissions_json, updated_by
    )
    values (
      v_inv.organization_id,
      v_uid,
      v_inv.custom_role_id,
      coalesce(v_inv.data_scope, 'own'),
      coalesce(v_inv.permissions_json, '{}'::jsonb),
      v_inv.invited_by
    )
    on conflict (organization_id, user_id) do update
      set custom_role_id = excluded.custom_role_id,
          data_scope = excluded.data_scope,
          permissions_json = excluded.permissions_json,
          updated_by = excluded.updated_by,
          updated_at = now();
  end if;

  update public.organization_invitations
  set status = 'accepted',
      accepted_by = v_uid,
      accepted_at = now()
  where id = v_inv.id;

  insert into public.team_audit_logs (
    organization_id, actor_user_id, target_user_id, target_email, action, summary, metadata
  )
  values (
    v_inv.organization_id,
    v_uid,
    v_uid,
    lower(v_inv.email::text),
    'invitation_accepted',
    format('Convite aceite por %s com função %s.', lower(v_inv.email::text), v_inv.role),
    jsonb_build_object('invitation_id', v_inv.id, 'role', v_inv.role, 'data_scope', v_inv.data_scope)
  );

  return jsonb_build_object(
    'ok', true,
    'status', 'accepted',
    'organization_id', v_inv.organization_id,
    'role', v_inv.role
  );
end;
$$;

revoke all on function public.accept_organization_invitation(text) from public, anon;
grant execute on function public.accept_organization_invitation(text) to authenticated;

commit;
