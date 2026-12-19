-- ============================================================================
-- MIGRATION 0008 — Row Level Security (RLS), Integridade Cross-Tenant e Auditoria de Segurança
-- Ordem de execução: 8 de 9
-- Finalidade:
--   1. Criar public.security_audit_logs para registar operações sensíveis.
--   2. Remover dinamicamente TODAS as políticas antigas/permissivas nas 35 tabelas.
--   3. Ativar RLS estrita em TODAS as tabelas do OLHAR CRM / AI / Comunicação,
--      com matriz explícita SELECT / INSERT / UPDATE / DELETE.
--   4. Impedir que utilizadores comuns no browser manipulem diretamente:
--      execuções AI (ai_agent_runs), custos/uso (communication_usage),
--      estados de entrega (communication_messages/calls), logs de auditoria
--      (ai_audit_logs, communication_audit_logs, security_audit_logs),
--      resultados de automações (automation_runs), políticas críticas de
--      autonomia (apenas owner/admin) ou credenciais de integrações.
--   5. Criar triggers de integridade cross-tenant no CRM core.
-- Dependências: 0007_multichannel_communication_whatsapp_voice.sql.
-- ============================================================================

begin;

do $$
begin
  if to_regclass('public.security_audit_logs') is null then
    create table public.security_audit_logs (
      id uuid primary key default extensions.gen_random_uuid(),
      organization_id uuid references public.organizations(id) on delete cascade,
      actor_user_id uuid references auth.users(id) on delete set null,
      event_name text not null,
      target_table text not null,
      target_id text,
      details jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
  end if;
end $$;

create index if not exists idx_security_audit_org_created
  on public.security_audit_logs(organization_id, created_at desc);

create or replace function public.log_sensitive_security_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org_id uuid;
  v_target_id text;
begin
  if tg_op = 'DELETE' then
    v_org_id := old.organization_id;
    v_target_id := old.id::text;
  else
    v_org_id := new.organization_id;
    v_target_id := new.id::text;
  end if;

  insert into public.security_audit_logs (
    organization_id,
    actor_user_id,
    event_name,
    target_table,
    target_id,
    details
  ) values (
    v_org_id,
    auth.uid(),
    tg_op || '_' || tg_table_name,
    tg_table_name,
    v_target_id,
    jsonb_build_object('operation', tg_op)
  );

  return coalesce(new, old);
end;
$$;

revoke all on function public.log_sensitive_security_change() from public, anon, authenticated;

drop trigger if exists trg_audit_org_members on public.organization_members;
create trigger trg_audit_org_members
  after insert or update or delete on public.organization_members
  for each row execute function public.log_sensitive_security_change();

drop trigger if exists trg_audit_integrations on public.integrations;
create trigger trg_audit_integrations
  after insert or update or delete on public.integrations
  for each row execute function public.log_sensitive_security_change();

drop trigger if exists trg_audit_ai_policies on public.ai_execution_policies;
create trigger trg_audit_ai_policies
  after insert or update or delete on public.ai_execution_policies
  for each row execute function public.log_sensitive_security_change();

-- Triggers de integridade referencial cross-tenant para o CRM core
create or replace function public.enforce_crm_same_org()
returns trigger
language plpgsql
as $$
declare
  v_parent_org uuid;
begin
  if tg_table_name = 'leads' and new.client_id is not null then
    select organization_id into v_parent_org from public.clients where id = new.client_id;
    if v_parent_org is not null and v_parent_org <> new.organization_id then
      raise exception 'Violação multi-tenant em leads: client_id (%) pertence a outra organização.',
        new.client_id using errcode = '42501';
    end if;
  end if;

  if tg_table_name in ('lead_events', 'client_contacts', 'activities', 'appointments') and new.lead_id is not null then
    select organization_id into v_parent_org from public.leads where id = new.lead_id;
    if v_parent_org is not null and v_parent_org <> new.organization_id then
      raise exception 'Violação multi-tenant em %: lead_id (%) pertence a outra organização.',
        tg_table_name, new.lead_id using errcode = '42501';
    end if;
  end if;

  if tg_table_name in ('client_contacts', 'activities', 'appointments') and new.client_id is not null then
    select organization_id into v_parent_org from public.clients where id = new.client_id;
    if v_parent_org is not null and v_parent_org <> new.organization_id then
      raise exception 'Violação multi-tenant em %: client_id (%) pertence a outra organização.',
        tg_table_name, new.client_id using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_leads_same_org on public.leads;
create trigger trg_leads_same_org
  before insert or update on public.leads
  for each row execute function public.enforce_crm_same_org();

drop trigger if exists trg_client_contacts_same_org on public.client_contacts;
create trigger trg_client_contacts_same_org
  before insert or update on public.client_contacts
  for each row execute function public.enforce_crm_same_org();

drop trigger if exists trg_lead_events_same_org on public.lead_events;
drop trigger if exists trg_lead_event_same_org on public.lead_events;
create trigger trg_lead_event_same_org
  before insert or update on public.lead_events
  for each row execute function public.enforce_crm_same_org();

drop trigger if exists trg_activities_same_org on public.activities;
create trigger trg_activities_same_org
  before insert or update on public.activities
  for each row execute function public.enforce_crm_same_org();

drop trigger if exists trg_appointments_same_org on public.appointments;
create trigger trg_appointments_same_org
  before insert or update on public.appointments
  for each row execute function public.enforce_crm_same_org();

-- Inventário e remoção dinâmica de TODAS as políticas legadas nas 35 tabelas geridas
do $$
declare
  v_tables text[] := array[
    'profiles', 'organizations', 'role_permissions', 'organization_members',
    'organization_invitations', 'clients', 'leads', 'client_contacts',
    'crm_settings', 'lead_events', 'activities', 'appointments',
    'ai_agents', 'ai_agent_assignments', 'ai_execution_policies',
    'ai_conversations', 'ai_messages', 'ai_agent_runs', 'ai_audit_logs',
    'integrations', 'notifications', 'automation_workflows', 'automation_runs',
    'communication_channels', 'communication_consents', 'communication_templates',
    'communication_conversations', 'communication_messages', 'communication_calls',
    'communication_assignments', 'communication_handoffs', 'communication_usage',
    'communication_audit_logs', 'autonomous_missions', 'security_audit_logs'
  ];
  r_pol record;
begin
  foreach r_pol.tablename in array v_tables loop
    if to_regclass('public.' || r_pol.tablename) is not null then
      execute format('alter table public.%I enable row level security', r_pol.tablename);
      for r_pol in
        select policyname, tablename
        from pg_policies
        where schemaname = 'public' and tablename = r_pol.tablename
      loop
        execute format('drop policy if exists %I on public.%I', r_pol.policyname, r_pol.tablename);
      end loop;
    end if;
  end loop;
end $$;

-- ============================================================================
-- 1. Profiles & Role Permissions
-- ============================================================================
create policy "profiles_select_self_or_org_teammate"
  on public.profiles for select
  using (
    id = auth.uid()
    or exists (
      select 1
      from public.organization_members me
      join public.organization_members peer on peer.organization_id = me.organization_id
      where me.user_id = auth.uid() and me.status = 'active'
        and peer.user_id = public.profiles.id and peer.status = 'active'
    )
  );

create policy "profiles_update_self"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

create policy "role_permissions_select_authenticated"
  on public.role_permissions for select
  using (auth.uid() is not null);

-- ============================================================================
-- 2. Organizations, Members & Invitations
-- ============================================================================
create policy "organizations_select_active_members"
  on public.organizations for select
  using (public.is_active_org_member(id));

create policy "organizations_update_owner_or_admin"
  on public.organizations for update
  using (public.is_org_admin_or_owner(id))
  with check (public.is_org_admin_or_owner(id));

create policy "org_members_select_members"
  on public.organization_members for select
  using (public.is_active_org_member(organization_id));

create policy "org_members_insert_admins"
  on public.organization_members for insert
  with check (public.has_org_permission(organization_id, 'members.manage'));

create policy "org_members_update_admins"
  on public.organization_members for update
  using (public.has_org_permission(organization_id, 'members.manage'))
  with check (public.has_org_permission(organization_id, 'members.manage'));

create policy "org_members_delete_admins"
  on public.organization_members for delete
  using (public.has_org_permission(organization_id, 'members.manage') and role <> 'owner');

create policy "org_invitations_select_admins"
  on public.organization_invitations for select
  using (public.has_org_permission(organization_id, 'members.manage'));

create policy "org_invitations_insert_admins"
  on public.organization_invitations for insert
  with check (public.has_org_permission(organization_id, 'members.manage'));

create policy "org_invitations_update_admins"
  on public.organization_invitations for update
  using (public.has_org_permission(organization_id, 'members.manage'))
  with check (public.has_org_permission(organization_id, 'members.manage'));

create policy "org_invitations_delete_admins"
  on public.organization_invitations for delete
  using (public.has_org_permission(organization_id, 'members.manage'));

-- ============================================================================
-- 3. CRM Core (clients, leads, contacts, events, activities, appointments, settings)
-- ============================================================================
create policy "clients_select_crm_read"
  on public.clients for select
  using (public.has_org_permission(organization_id, 'crm.read'));

create policy "clients_insert_crm_write"
  on public.clients for insert
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "clients_update_crm_write"
  on public.clients for update
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "clients_delete_crm_write"
  on public.clients for delete
  using (public.has_org_permission(organization_id, 'crm.write'));

create policy "leads_select_crm_read"
  on public.leads for select
  using (public.has_org_permission(organization_id, 'crm.read'));

create policy "leads_insert_crm_write"
  on public.leads for insert
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "leads_update_crm_write"
  on public.leads for update
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "leads_delete_crm_write"
  on public.leads for delete
  using (public.has_org_permission(organization_id, 'crm.write'));

create policy "client_contacts_select_crm_read"
  on public.client_contacts for select
  using (public.has_org_permission(organization_id, 'crm.read'));

create policy "client_contacts_insert_crm_write"
  on public.client_contacts for insert
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "client_contacts_update_crm_write"
  on public.client_contacts for update
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "client_contacts_delete_crm_write"
  on public.client_contacts for delete
  using (public.has_org_permission(organization_id, 'crm.write'));

create policy "crm_settings_select_members"
  on public.crm_settings for select
  using (public.is_active_org_member(organization_id));

create policy "crm_settings_insert_writers"
  on public.crm_settings for insert
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "crm_settings_update_writers"
  on public.crm_settings for update
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "crm_settings_delete_admins"
  on public.crm_settings for delete
  using (public.is_org_admin_or_owner(organization_id));

create policy "lead_events_select_crm_read"
  on public.lead_events for select
  using (public.has_org_permission(organization_id, 'crm.read'));

create policy "lead_events_insert_crm_write"
  on public.lead_events for insert
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "lead_events_update_crm_write"
  on public.lead_events for update
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "lead_events_delete_crm_write"
  on public.lead_events for delete
  using (public.has_org_permission(organization_id, 'crm.write'));

create policy "activities_select_crm_read"
  on public.activities for select
  using (public.has_org_permission(organization_id, 'crm.read'));

create policy "activities_insert_crm_write"
  on public.activities for insert
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "activities_update_crm_write"
  on public.activities for update
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "activities_delete_crm_write"
  on public.activities for delete
  using (public.has_org_permission(organization_id, 'crm.write'));

create policy "appointments_select_crm_read"
  on public.appointments for select
  using (public.has_org_permission(organization_id, 'crm.read'));

create policy "appointments_insert_crm_write"
  on public.appointments for insert
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "appointments_update_crm_write"
  on public.appointments for update
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "appointments_delete_crm_write"
  on public.appointments for delete
  using (public.has_org_permission(organization_id, 'crm.write'));

-- ============================================================================
-- 4. OLHAR AI (execuções e auditoria são somente-leitura para o browser!)
-- ============================================================================
create policy "ai_agents_select_members"
  on public.ai_agents for select
  using (public.is_active_org_member(organization_id));

create policy "ai_agents_manage_admins"
  on public.ai_agents for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

create policy "ai_assignments_select_members"
  on public.ai_agent_assignments for select
  using (public.is_active_org_member(organization_id));

create policy "ai_assignments_manage_admins"
  on public.ai_agent_assignments for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

create policy "ai_policies_select_members"
  on public.ai_execution_policies for select
  using (public.is_active_org_member(organization_id));

-- Políticas de autonomia apenas por owner/admin (nunca por utilizadores comuns/agents)
create policy "ai_policies_manage_owner_admin_only"
  on public.ai_execution_policies for all
  using (public.is_org_admin_or_owner(organization_id))
  with check (public.is_org_admin_or_owner(organization_id));

create policy "ai_conversations_select_own_or_admin"
  on public.ai_conversations for select
  using (
    public.is_active_org_member(organization_id)
    and (user_id = auth.uid() or public.is_org_admin_or_owner(organization_id))
  );

create policy "ai_conversations_insert_own"
  on public.ai_conversations for insert
  with check (
    public.has_org_permission(organization_id, 'ai.use')
    and user_id = auth.uid()
  );

create policy "ai_conversations_update_own_or_admin"
  on public.ai_conversations for update
  using (
    public.has_org_permission(organization_id, 'ai.use')
    and (user_id = auth.uid() or public.is_org_admin_or_owner(organization_id))
  )
  with check (
    public.has_org_permission(organization_id, 'ai.use')
    and (user_id = auth.uid() or public.is_org_admin_or_owner(organization_id))
  );

create policy "ai_messages_select_conv_member"
  on public.ai_messages for select
  using (
    exists (
      select 1 from public.ai_conversations c
      where c.id = public.ai_messages.conversation_id
        and c.organization_id = public.ai_messages.organization_id
        and public.is_active_org_member(c.organization_id)
        and (c.user_id = auth.uid() or public.is_org_admin_or_owner(c.organization_id))
    )
  );

create policy "ai_messages_insert_own_conv"
  on public.ai_messages for insert
  with check (
    public.has_org_permission(organization_id, 'ai.use')
    and exists (
      select 1 from public.ai_conversations c
      where c.id = public.ai_messages.conversation_id
        and c.organization_id = public.ai_messages.organization_id
        and (c.user_id = auth.uid() or public.is_org_admin_or_owner(c.organization_id))
    )
  );

-- ai_agent_runs: leitura apenas (escrita exclusivamente via backend server-side após JWT + orquestrador)
create policy "ai_agent_runs_select_own_or_audit"
  on public.ai_agent_runs for select
  using (
    public.is_active_org_member(organization_id)
    and (user_id = auth.uid() or public.has_org_permission(organization_id, 'audit.read'))
  );

-- ai_audit_logs: leitura apenas (escrita imutável exclusivamente via backend/triggers)
create policy "ai_audit_logs_select_own_or_audit"
  on public.ai_audit_logs for select
  using (
    public.is_active_org_member(organization_id)
    and (actor_user_id = auth.uid() or public.has_org_permission(organization_id, 'audit.read'))
  );

-- ============================================================================
-- 5. Integrations, Notifications & Automations
-- ============================================================================
create policy "integrations_select_managers"
  on public.integrations for select
  using (public.has_org_permission(organization_id, 'integrations.manage'));

create policy "integrations_manage_admins"
  on public.integrations for all
  using (public.has_org_permission(organization_id, 'integrations.manage'))
  with check (public.has_org_permission(organization_id, 'integrations.manage'));

create policy "notifications_select_own"
  on public.notifications for select
  using (public.is_active_org_member(organization_id) and user_id = auth.uid());

create policy "notifications_update_own"
  on public.notifications for update
  using (public.is_active_org_member(organization_id) and user_id = auth.uid())
  with check (public.is_active_org_member(organization_id) and user_id = auth.uid());

create policy "notifications_delete_own"
  on public.notifications for delete
  using (public.is_active_org_member(organization_id) and user_id = auth.uid());

create policy "automation_workflows_select_members"
  on public.automation_workflows for select
  using (public.is_active_org_member(organization_id));

create policy "automation_workflows_manage_admins"
  on public.automation_workflows for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

-- automation_runs: leitura apenas no browser (execução e estado geridos exclusivamente pelo backend)
create policy "automation_runs_select_members"
  on public.automation_runs for select
  using (public.is_active_org_member(organization_id));

-- ============================================================================
-- 6. Multichannel Communication & Security Audit
--    Mensagens/Chamadas/Custos/Logs têm estados críticos protegidos no servidor
-- ============================================================================
create policy "comm_channels_select_members"
  on public.communication_channels for select
  using (public.is_active_org_member(organization_id));

create policy "comm_channels_manage_admins"
  on public.communication_channels for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

create policy "comm_consents_select_crm_read"
  on public.communication_consents for select
  using (public.has_org_permission(organization_id, 'crm.read'));

create policy "comm_consents_write_crm_write"
  on public.communication_consents for all
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "comm_templates_select_members"
  on public.communication_templates for select
  using (public.is_active_org_member(organization_id));

create policy "comm_templates_manage_admins"
  on public.communication_templates for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

create policy "comm_conversations_select_crm_read"
  on public.communication_conversations for select
  using (public.has_org_permission(organization_id, 'crm.read'));

create policy "comm_conversations_write_crm_write"
  on public.communication_conversations for update
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

-- communication_messages & communication_calls: SELECT apenas via browser (escrita/custos/estados exclusivamente servidor)
create policy "comm_messages_select_crm_read"
  on public.communication_messages for select
  using (public.has_org_permission(organization_id, 'crm.read'));

create policy "comm_calls_select_crm_read"
  on public.communication_calls for select
  using (public.has_org_permission(organization_id, 'crm.read'));

create policy "comm_assignments_select_crm_read"
  on public.communication_assignments for select
  using (public.has_org_permission(organization_id, 'crm.read'));

create policy "comm_assignments_manage_writers"
  on public.communication_assignments for all
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

create policy "comm_handoffs_select_crm_read"
  on public.communication_handoffs for select
  using (public.has_org_permission(organization_id, 'crm.read'));

create policy "comm_handoffs_update_writers"
  on public.communication_handoffs for update
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

-- communication_usage & communication_audit_logs & security_audit_logs: SELECT apenas
create policy "comm_usage_select_members"
  on public.communication_usage for select
  using (public.has_org_permission(organization_id, 'ai.use'));

create policy "comm_audit_logs_select_audit_or_members"
  on public.communication_audit_logs for select
  using (public.has_org_permission(organization_id, 'audit.read') or public.has_org_permission(organization_id, 'ai.manage'));

create policy "autonomous_missions_select_members"
  on public.autonomous_missions for select
  using (public.is_active_org_member(organization_id));

create policy "autonomous_missions_manage_admins"
  on public.autonomous_missions for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

create policy "security_audit_logs_select_admins"
  on public.security_audit_logs for select
  using (public.has_org_permission(organization_id, 'audit.read'));

commit;
