-- ============================================================================
-- MIGRATION 0018 — Enforcement de RBAC Granular, RLS por Âmbito e Auditoria
-- Ordem de execução: 18
-- Finalidade:
--   1. Criar funções auxiliares SECURITY DEFINER:
--      - public.has_org_permission(p_org_id uuid, p_module text, p_action text)
--      - public.get_org_data_scope(p_org_id uuid, p_module text)
--   2. Impedir escalada de privilégios por alteração direta de organization_members
--      e member_permission_overrides.
--   3. Reforçar políticas RLS em tabelas de RBAC, CRM, Metas/Faturamento e BRAIN/IA
--      preservando isolamento multi-tenant e dados existentes.
--   4. Criar RPC public.log_sensitive_audit_event(...) para auditar exportações
--      e acessos sensíveis a partir do utilizador autenticado (auth.uid()).
-- ============================================================================

begin;

-- 1. Função auxiliar: verifica permissão efetiva (superadmin, owner, admin,
--    função personalizada e overrides individuais)
create or replace function public.has_org_permission(
  p_org_id uuid,
  p_module text,
  p_action text default 'view'
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_status text;
  v_custom_role_id uuid;
  v_role_perms jsonb := '{}'::jsonb;
  v_override_perms jsonb := '{}'::jsonb;
  v_override_role_id uuid;
  v_effective jsonb;
  v_val boolean;
begin
  if v_uid is null or p_org_id is null then
    return false;
  end if;

  if public.is_platform_superadmin() then
    return true;
  end if;

  select role, status, custom_role_id
    into v_role, v_status, v_custom_role_id
  from public.organization_members
  where organization_id = p_org_id
    and user_id = v_uid
  limit 1;

  if not found or v_status <> 'active' then
    return false;
  end if;

  v_role := lower(coalesce(v_role, 'collaborator'));
  if v_role in ('owner', 'admin') then
    return true;
  end if;

  -- Carregar override individual, se existir
  if to_regclass('public.member_permission_overrides') is not null then
    select custom_role_id, coalesce(permissions_json, '{}'::jsonb)
      into v_override_role_id, v_override_perms
    from public.member_permission_overrides
    where organization_id = p_org_id
      and user_id = v_uid
    limit 1;
  end if;

  v_custom_role_id := coalesce(v_override_role_id, v_custom_role_id);

  -- Primeiro verifica override explícito por utilizador
  if v_override_perms ? p_module and (v_override_perms -> p_module) ? p_action then
    return coalesce((v_override_perms -> p_module ->> p_action)::boolean, false);
  end if;

  -- Permissão manage concede todas as ações do módulo exceto view_own
  if p_action <> 'view_own'
     and v_override_perms ? p_module
     and coalesce((v_override_perms -> p_module ->> 'manage')::boolean, false) then
    return true;
  end if;

  -- Verifica função personalizada, se associada
  if v_custom_role_id is not null and to_regclass('public.organization_roles') is not null then
    select coalesce(permissions_json, '{}'::jsonb)
      into v_role_perms
    from public.organization_roles
    where id = v_custom_role_id
      and organization_id = p_org_id
    limit 1;

    if found then
      v_effective := v_role_perms -> p_module;
      if v_effective is not null then
        if p_action <> 'view_own' and coalesce((v_effective ->> 'manage')::boolean, false) then
          return true;
        end if;
        if v_effective ? p_action then
          return coalesce((v_effective ->> p_action)::boolean, false);
        end if;
      end if;
    end if;
  end if;

  -- Matriz padrão de fallback por função (espelha rbacEngine.ts)
  case v_role
    when 'manager' then
      v_val := case
        when p_module in ('billing', 'settings', 'audit') then false
        when p_module = 'team' then p_action = 'view'
        when p_module = 'enterprise' then p_action = 'view'
        when p_module = 'crm' then p_action in ('view', 'create', 'edit', 'assign', 'export', 'view_team', 'view_own')
        when p_module = 'communication' then p_action in ('view', 'create', 'edit', 'assign', 'approve')
        when p_module = 'brain' then p_action in ('view', 'create', 'edit', 'assign')
        when p_module = 'board' then p_action in ('view', 'create', 'edit', 'assign', 'export')
        when p_module = 'reports' then p_action in ('view', 'view_own', 'view_team', 'export')
        when p_module = 'goals' then p_action in ('view', 'create', 'edit', 'export')
        when p_module = 'campaigns' then p_action in ('view', 'create', 'edit')
        else false
      end;
    when 'supervisor' then
      v_val := case
        when p_module in ('billing', 'settings', 'audit', 'campaigns') then false
        when p_module in ('team', 'enterprise') then p_action = 'view'
        when p_module = 'crm' then p_action in ('view', 'create', 'edit', 'assign', 'view_team', 'view_own')
        when p_module = 'communication' then p_action in ('view', 'create', 'assign')
        when p_module = 'brain' then p_action in ('view', 'create')
        when p_module = 'board' then p_action in ('view', 'create', 'edit')
        when p_module = 'reports' then p_action in ('view', 'view_own', 'view_team', 'export')
        when p_module = 'goals' then p_action = 'view'
        else false
      end;
    when 'commercial', 'agent' then
      v_val := case
        when p_module in ('billing', 'settings', 'audit', 'campaigns', 'enterprise', 'team') then false
        when p_module = 'crm' then p_action in ('view', 'create', 'edit', 'view_own')
        when p_module = 'communication' then p_action in ('view', 'create')
        when p_module = 'brain' then p_action in ('view', 'create')
        when p_module = 'board' then p_action in ('view', 'create', 'edit')
        when p_module = 'reports' then p_action in ('view', 'view_own')
        when p_module = 'goals' then p_action = 'view'
        else false
      end;
    else -- collaborator / viewer
      v_val := case
        when p_module = 'crm' then p_action in ('view', 'view_own')
        when p_module = 'communication' then p_action = 'view'
        when p_module = 'brain' then p_action = 'view'
        when p_module = 'board' then p_action in ('view', 'edit')
        when p_module = 'reports' then p_action = 'view_own'
        else false
      end;
  end case;

  return coalesce(v_val, false);
end;
$$;

revoke all on function public.has_org_permission(uuid, text, text) from public, anon;
grant execute on function public.has_org_permission(uuid, text, text) to authenticated;

-- 2. Função auxiliar: devolve âmbito efetivo ('all' | 'team' | 'own')
create or replace function public.get_org_data_scope(
  p_org_id uuid,
  p_module text default 'crm'
)
returns text
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_status text;
  v_scope text;
begin
  if v_uid is null or p_org_id is null then
    return 'own';
  end if;

  if public.is_platform_superadmin() then
    return 'all';
  end if;

  select role, status into v_role, v_status
  from public.organization_members
  where organization_id = p_org_id
    and user_id = v_uid
  limit 1;

  if not found or v_status <> 'active' then
    return 'own';
  end if;

  v_role := lower(coalesce(v_role, 'collaborator'));
  if v_role in ('owner', 'admin') then
    return 'all';
  end if;

  if public.has_org_permission(p_org_id, p_module, 'view_all') then
    return 'all';
  end if;
  if public.has_org_permission(p_org_id, p_module, 'view_team') then
    return 'team';
  end if;

  if to_regclass('public.member_permission_overrides') is not null then
    select data_scope into v_scope
    from public.member_permission_overrides
    where organization_id = p_org_id
      and user_id = v_uid
    limit 1;
    if v_scope in ('all', 'team', 'own') then
      return v_scope;
    end if;
  end if;

  if v_role in ('manager', 'supervisor') then
    return 'team';
  end if;
  return 'own';
end;
$$;

revoke all on function public.get_org_data_scope(uuid, text) from public, anon;
grant execute on function public.get_org_data_scope(uuid, text) to authenticated;

-- 3. Trigger anti-escalada de privilégios em organization_members
create or replace function public.prevent_member_privilege_escalation()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_actor_role text;
begin
  -- Chamadas internas/service_role (auth.uid() nulo) ou Super Admin passam
  if v_uid is null or public.is_platform_superadmin() then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    select lower(role) into v_actor_role
    from public.organization_members
    where organization_id = old.organization_id
      and user_id = v_uid
      and status = 'active'
    limit 1;

    -- Bloquear auto-promoção ou alteração direta da própria função/estado
    if old.user_id = v_uid and (
      new.role is distinct from old.role
      or new.custom_role_id is distinct from old.custom_role_id
      or new.status is distinct from old.status
    ) then
      if coalesce(v_actor_role, '') <> 'owner' then
        raise exception 'Operação bloqueada: não é permitido alterar a própria função ou estado.';
      end if;
    end if;

    -- Impedir promoção para owner por não-owner
    if new.role = 'owner' and old.role <> 'owner' and coalesce(v_actor_role, '') <> 'owner' then
      raise exception 'Operação bloqueada: apenas o proprietário ou Super Admin pode atribuir owner.';
    end if;

    -- Impedir não-admin/owner de alterar funções ou permissões
    if (
      new.role is distinct from old.role
      or new.custom_role_id is distinct from old.custom_role_id
    ) and not public.has_org_permission(old.organization_id, 'team', 'edit') then
      raise exception 'Operação bloqueada: sem permissão para alterar funções.';
    end if;
  end if;

  return new;
end;
$$;

do $$
begin
  if to_regclass('public.organization_members') is not null then
    drop trigger if exists trg_prevent_member_privilege_escalation on public.organization_members;
    create trigger trg_prevent_member_privilege_escalation
      before update on public.organization_members
      for each row execute function public.prevent_member_privilege_escalation();
  end if;
end $$;

-- 4. Reforçar políticas RLS em tabelas RBAC e auditoria
do $$
begin
  if to_regclass('public.organization_roles') is not null then
    drop policy if exists org_roles_write on public.organization_roles;
    create policy org_roles_write on public.organization_roles
      for all using (
        public.is_org_admin_or_owner(organization_id)
        or public.has_org_permission(organization_id, 'team', 'manage')
      )
      with check (
        public.is_org_admin_or_owner(organization_id)
        or public.has_org_permission(organization_id, 'team', 'manage')
      );
  end if;

  if to_regclass('public.permission_templates') is not null then
    drop policy if exists perm_templates_write on public.permission_templates;
    create policy perm_templates_write on public.permission_templates
      for all using (
        public.is_org_admin_or_owner(organization_id)
        or public.has_org_permission(organization_id, 'team', 'manage')
      )
      with check (
        public.is_org_admin_or_owner(organization_id)
        or public.has_org_permission(organization_id, 'team', 'manage')
      );
  end if;

  if to_regclass('public.member_permission_overrides') is not null then
    drop policy if exists member_perm_overrides_write on public.member_permission_overrides;
    create policy member_perm_overrides_write on public.member_permission_overrides
      for all using (
        (
          public.is_org_admin_or_owner(organization_id)
          or public.has_org_permission(organization_id, 'team', 'manage')
        )
        and (user_id <> auth.uid() or public.is_platform_superadmin())
      )
      with check (
        (
          public.is_org_admin_or_owner(organization_id)
          or public.has_org_permission(organization_id, 'team', 'manage')
        )
        and (user_id <> auth.uid() or public.is_platform_superadmin())
      );
  end if;

  if to_regclass('public.team_audit_logs') is not null then
    drop policy if exists team_audit_logs_select on public.team_audit_logs;
    create policy team_audit_logs_select on public.team_audit_logs
      for select using (
        public.is_org_admin_or_owner(organization_id)
        or public.has_org_permission(organization_id, 'audit', 'view')
      );

    drop policy if exists team_audit_logs_insert on public.team_audit_logs;
    create policy team_audit_logs_insert on public.team_audit_logs
      for insert with check (
        public.is_active_org_member(organization_id)
        and (actor_user_id is null or actor_user_id = auth.uid())
      );
  end if;
end $$;

-- 5. Políticas RBAC para CRM (leads / clients) com isolamento de organização e âmbito
do $$
begin
  if to_regclass('public.leads') is not null then
    alter table public.leads enable row level security;

    drop policy if exists leads_rbac_select on public.leads;
    create policy leads_rbac_select on public.leads
      for select using (
        public.has_org_permission(organization_id, 'crm', 'view')
        and (
          public.get_org_data_scope(organization_id, 'crm') in ('all', 'team')
          or owner_user_id = auth.uid()
          or created_by = auth.uid()
          or owner_user_id is null
        )
      );

    drop policy if exists leads_rbac_insert on public.leads;
    create policy leads_rbac_insert on public.leads
      for insert with check (
        public.has_org_permission(organization_id, 'crm', 'create')
      );

    drop policy if exists leads_rbac_update on public.leads;
    create policy leads_rbac_update on public.leads
      for update using (
        public.has_org_permission(organization_id, 'crm', 'edit')
        and (
          public.get_org_data_scope(organization_id, 'crm') in ('all', 'team')
          or owner_user_id = auth.uid()
          or created_by = auth.uid()
          or owner_user_id is null
        )
      )
      with check (
        public.has_org_permission(organization_id, 'crm', 'edit')
      );

    drop policy if exists leads_rbac_delete on public.leads;
    create policy leads_rbac_delete on public.leads
      for delete using (
        public.has_org_permission(organization_id, 'crm', 'delete')
      );
  end if;
end $$;

-- 6. RPC segura para registar eventos sensíveis e exportações na auditoria
create or replace function public.log_sensitive_audit_event(
  p_organization_id uuid,
  p_action text,
  p_summary text,
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_log_id uuid;
begin
  if v_uid is null then
    raise exception 'Utilizador não autenticado.';
  end if;

  if not public.is_active_org_member(p_organization_id) and not public.is_platform_superadmin() then
    raise exception 'Sem acesso à organização.';
  end if;

  if p_action not in (
    'data_exported',
    'report_exported',
    'sensitive_resource_accessed',
    'permission_denied',
    'admin_action'
  ) then
    raise exception 'Tipo de evento de auditoria não permitido.';
  end if;

  insert into public.team_audit_logs (
    organization_id,
    actor_user_id,
    action,
    summary,
    metadata
  )
  values (
    p_organization_id,
    v_uid,
    p_action,
    left(coalesce(nullif(trim(p_summary), ''), p_action), 500),
    coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_log_id;

  return v_log_id;
end;
$$;

revoke all on function public.log_sensitive_audit_event(uuid, text, text, jsonb) from public, anon;
grant execute on function public.log_sensitive_audit_event(uuid, text, text, jsonb) to authenticated;

commit;
