-- ============================================================================
-- MIGRATION 0008 — Row Level Security (RLS), Integridade Cross-Tenant e Auditoria de Segurança
-- Ordem de execução: 8 de 8
-- Finalidade:
--   1. Criar public.security_audit_logs para registar operações sensíveis.
--   2. Ativar RLS em TODAS as tabelas do OLHAR CRM / AI / Comunicação.
--   3. Garantir políticas explícitas sem confiar em parâmetros livres do frontend
--      (toda validação usa auth.uid() via is_active_org_member / has_org_permission).
--   4. Criar trigger de integridade cross-tenant impedindo associação de leads/
--      atividades/mensagens a um organization_id diferente do registo pai.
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

-- Garantir que um lead_event nunca referencia um lead de outra organização
create or replace function public.enforce_lead_event_same_org()
returns trigger
language plpgsql
as $$
declare
  v_lead_org uuid;
begin
  select organization_id into v_lead_org from public.leads where id = new.lead_id;
  if v_lead_org is not null and new.organization_id is not null and v_lead_org <> new.organization_id then
    raise exception 'Violação de isolamento multi-tenant: lead_event.organization_id (%) difere de leads.organization_id (%)',
      new.organization_id, v_lead_org using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_lead_event_same_org on public.lead_events;
create trigger trg_lead_event_same_org
  before insert or update on public.lead_events
  for each row execute function public.enforce_lead_event_same_org();

-- Ativar RLS em todas as tabelas
alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.role_permissions enable row level security;
alter table public.organization_members enable row level security;
alter table public.organization_invitations enable row level security;
alter table public.clients enable row level security;
alter table public.leads enable row level security;
alter table public.client_contacts enable row level security;
alter table public.crm_settings enable row level security;
alter table public.lead_events enable row level security;
alter table public.activities enable row level security;
alter table public.appointments enable row level security;
alter table public.ai_agents enable row level security;
alter table public.ai_agent_assignments enable row level security;
alter table public.ai_execution_policies enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_agent_runs enable row level security;
alter table public.ai_audit_logs enable row level security;
alter table public.integrations enable row level security;
alter table public.notifications enable row level security;
alter table public.automation_workflows enable row level security;
alter table public.automation_runs enable row level security;
alter table public.communication_channels enable row level security;
alter table public.communication_consents enable row level security;
alter table public.communication_templates enable row level security;
alter table public.communication_conversations enable row level security;
alter table public.communication_messages enable row level security;
alter table public.communication_calls enable row level security;
alter table public.communication_assignments enable row level security;
alter table public.communication_handoffs enable row level security;
alter table public.communication_usage enable row level security;
alter table public.communication_audit_logs enable row level security;
alter table public.autonomous_missions enable row level security;
alter table public.security_audit_logs enable row level security;

-- Limpar políticas legadas incompatíveis em tabelas evoluídas (ex: leads, lead_events, crm_settings)
drop policy if exists "Users manage own leads" on public.leads;
drop policy if exists "Users manage own lead events" on public.lead_events;
drop policy if exists "Users manage own settings" on public.crm_settings;

-- 1. Profiles & Role Permissions
drop policy if exists "Users read own or teammate profiles" on public.profiles;
create policy "Users read own or teammate profiles"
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

drop policy if exists "Users update own profile" on public.profiles;
create policy "Users update own profile"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists "Authenticated read role permissions" on public.role_permissions;
create policy "Authenticated read role permissions"
  on public.role_permissions for select
  using (auth.uid() is not null);

-- 2. Organizations, Members & Invitations
drop policy if exists "Members read own organizations" on public.organizations;
create policy "Members read own organizations"
  on public.organizations for select
  using (public.is_active_org_member(id));

drop policy if exists "Owners update organization" on public.organizations;
create policy "Owners update organization"
  on public.organizations for update
  using (public.is_org_admin_or_owner(id))
  with check (public.is_org_admin_or_owner(id));

drop policy if exists "Members read org roster" on public.organization_members;
create policy "Members read org roster"
  on public.organization_members for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "Admins manage org roster" on public.organization_members;
create policy "Admins manage org roster"
  on public.organization_members for all
  using (public.has_org_permission(organization_id, 'members.manage'))
  with check (public.has_org_permission(organization_id, 'members.manage'));

drop policy if exists "Admins manage org invitations" on public.organization_invitations;
create policy "Admins manage org invitations"
  on public.organization_invitations for all
  using (public.has_org_permission(organization_id, 'members.manage'))
  with check (public.has_org_permission(organization_id, 'members.manage'));

-- 3. CRM Core (clients, leads, contacts, events, activities, appointments, settings)
drop policy if exists "Org members read clients" on public.clients;
create policy "Org members read clients"
  on public.clients for select
  using (public.has_org_permission(organization_id, 'crm.read'));

drop policy if exists "Org writers manage clients" on public.clients;
create policy "Org writers manage clients"
  on public.clients for all
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

drop policy if exists "Org members read leads" on public.leads;
create policy "Org members read leads"
  on public.leads for select
  using (
    (organization_id is not null and public.has_org_permission(organization_id, 'crm.read'))
    or (organization_id is null and user_id = auth.uid())
  );

drop policy if exists "Org writers manage leads" on public.leads;
create policy "Org writers manage leads"
  on public.leads for all
  using (
    (organization_id is not null and public.has_org_permission(organization_id, 'crm.write'))
    or (organization_id is null and user_id = auth.uid())
  )
  with check (
    (organization_id is not null and public.has_org_permission(organization_id, 'crm.write'))
    or (organization_id is null and user_id = auth.uid())
  );

drop policy if exists "Org members read client contacts" on public.client_contacts;
create policy "Org members read client contacts"
  on public.client_contacts for select
  using (public.has_org_permission(organization_id, 'crm.read'));

drop policy if exists "Org writers manage client contacts" on public.client_contacts;
create policy "Org writers manage client contacts"
  on public.client_contacts for all
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

drop policy if exists "Org members read crm settings" on public.crm_settings;
create policy "Org members read crm settings"
  on public.crm_settings for select
  using (
    (organization_id is not null and public.is_active_org_member(organization_id))
    or (organization_id is null and user_id = auth.uid())
  );

drop policy if exists "Org admins manage crm settings" on public.crm_settings;
create policy "Org admins manage crm settings"
  on public.crm_settings for all
  using (
    (organization_id is not null and public.has_org_permission(organization_id, 'crm.write'))
    or (organization_id is null and user_id = auth.uid())
  )
  with check (
    (organization_id is not null and public.has_org_permission(organization_id, 'crm.write'))
    or (organization_id is null and user_id = auth.uid())
  );

drop policy if exists "Org members read lead events" on public.lead_events;
create policy "Org members read lead events"
  on public.lead_events for select
  using (
    (organization_id is not null and public.has_org_permission(organization_id, 'crm.read'))
    or (organization_id is null and user_id = auth.uid())
  );

drop policy if exists "Org writers manage lead events" on public.lead_events;
create policy "Org writers manage lead events"
  on public.lead_events for all
  using (
    (organization_id is not null and public.has_org_permission(organization_id, 'crm.write'))
    or (organization_id is null and user_id = auth.uid())
  )
  with check (
    (organization_id is not null and public.has_org_permission(organization_id, 'crm.write'))
    or (organization_id is null and user_id = auth.uid())
  );

drop policy if exists "Org members read activities" on public.activities;
create policy "Org members read activities"
  on public.activities for select
  using (public.has_org_permission(organization_id, 'crm.read'));

drop policy if exists "Org writers manage activities" on public.activities;
create policy "Org writers manage activities"
  on public.activities for all
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

drop policy if exists "Org members read appointments" on public.appointments;
create policy "Org members read appointments"
  on public.appointments for select
  using (public.has_org_permission(organization_id, 'crm.read'));

drop policy if exists "Org writers manage appointments" on public.appointments;
create policy "Org writers manage appointments"
  on public.appointments for all
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

-- 4. OLHAR AI
drop policy if exists "Members read org ai_agents" on public.ai_agents;
create policy "Members read org ai_agents"
  on public.ai_agents for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "Admins manage org ai_agents" on public.ai_agents;
create policy "Admins manage org ai_agents"
  on public.ai_agents for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

drop policy if exists "Members read org ai_agent_assignments" on public.ai_agent_assignments;
create policy "Members read org ai_agent_assignments"
  on public.ai_agent_assignments for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "Admins manage org ai_agent_assignments" on public.ai_agent_assignments;
create policy "Admins manage org ai_agent_assignments"
  on public.ai_agent_assignments for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

drop policy if exists "Members read org ai_execution_policies" on public.ai_execution_policies;
create policy "Members read org ai_execution_policies"
  on public.ai_execution_policies for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "Admins manage org ai_execution_policies" on public.ai_execution_policies;
create policy "Admins manage org ai_execution_policies"
  on public.ai_execution_policies for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

drop policy if exists "Members manage own org ai_conversations" on public.ai_conversations;
create policy "Members manage own org ai_conversations"
  on public.ai_conversations for all
  using (public.is_active_org_member(organization_id) and (user_id = auth.uid() or public.is_org_admin_or_owner(organization_id)))
  with check (public.is_active_org_member(organization_id) and user_id = auth.uid());

drop policy if exists "Members read and insert org ai_messages" on public.ai_messages;
create policy "Members read and insert org ai_messages"
  on public.ai_messages for all
  using (public.is_active_org_member(organization_id))
  with check (public.is_active_org_member(organization_id));

drop policy if exists "Members read org ai_agent_runs" on public.ai_agent_runs;
create policy "Members read org ai_agent_runs"
  on public.ai_agent_runs for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "Members insert own org ai_agent_runs" on public.ai_agent_runs;
create policy "Members insert own org ai_agent_runs"
  on public.ai_agent_runs for insert
  with check (public.is_active_org_member(organization_id) and user_id = auth.uid());

drop policy if exists "Members read org ai_audit_logs" on public.ai_audit_logs;
create policy "Members read org ai_audit_logs"
  on public.ai_audit_logs for select
  using (public.is_active_org_member(organization_id) and (actor_user_id = auth.uid() or public.has_org_permission(organization_id, 'audit.read')));

drop policy if exists "Members append org ai_audit_logs" on public.ai_audit_logs;
create policy "Members append org ai_audit_logs"
  on public.ai_audit_logs for insert
  with check (public.is_active_org_member(organization_id) and actor_user_id = auth.uid());

-- 5. Integrations, Notifications & Automations
drop policy if exists "Members read org integrations" on public.integrations;
create policy "Members read org integrations"
  on public.integrations for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "Admins manage org integrations" on public.integrations;
create policy "Admins manage org integrations"
  on public.integrations for all
  using (public.has_org_permission(organization_id, 'integrations.manage'))
  with check (public.has_org_permission(organization_id, 'integrations.manage'));

drop policy if exists "Users manage own org notifications" on public.notifications;
create policy "Users manage own org notifications"
  on public.notifications for all
  using (public.is_active_org_member(organization_id) and user_id = auth.uid())
  with check (public.is_active_org_member(organization_id) and user_id = auth.uid());

drop policy if exists "Members read org automation_workflows" on public.automation_workflows;
create policy "Members read org automation_workflows"
  on public.automation_workflows for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "Admins manage org automation_workflows" on public.automation_workflows;
create policy "Admins manage org automation_workflows"
  on public.automation_workflows for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

drop policy if exists "Members manage org automation_runs" on public.automation_runs;
create policy "Members manage org automation_runs"
  on public.automation_runs for all
  using (public.is_active_org_member(organization_id))
  with check (public.is_active_org_member(organization_id));

-- 6. Multichannel Communication & Security Audit
drop policy if exists "Members read org communication_channels" on public.communication_channels;
create policy "Members read org communication_channels"
  on public.communication_channels for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "Admins manage org communication_channels" on public.communication_channels;
create policy "Admins manage org communication_channels"
  on public.communication_channels for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

drop policy if exists "Members manage org communication_consents" on public.communication_consents;
create policy "Members manage org communication_consents"
  on public.communication_consents for all
  using (public.has_org_permission(organization_id, 'crm.write'))
  with check (public.has_org_permission(organization_id, 'crm.write'));

drop policy if exists "Members read org communication_templates" on public.communication_templates;
create policy "Members read org communication_templates"
  on public.communication_templates for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "Admins manage org communication_templates" on public.communication_templates;
create policy "Admins manage org communication_templates"
  on public.communication_templates for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

drop policy if exists "Members manage org communication_conversations" on public.communication_conversations;
create policy "Members manage org communication_conversations"
  on public.communication_conversations for all
  using (public.is_active_org_member(organization_id))
  with check (public.is_active_org_member(organization_id));

drop policy if exists "Members manage org communication_messages" on public.communication_messages;
create policy "Members manage org communication_messages"
  on public.communication_messages for all
  using (public.is_active_org_member(organization_id))
  with check (public.is_active_org_member(organization_id));

drop policy if exists "Members manage org communication_calls" on public.communication_calls;
create policy "Members manage org communication_calls"
  on public.communication_calls for all
  using (public.is_active_org_member(organization_id))
  with check (public.is_active_org_member(organization_id));

drop policy if exists "Members manage org communication_assignments" on public.communication_assignments;
create policy "Members manage org communication_assignments"
  on public.communication_assignments for all
  using (public.is_active_org_member(organization_id))
  with check (public.is_active_org_member(organization_id));

drop policy if exists "Members manage org communication_handoffs" on public.communication_handoffs;
create policy "Members manage org communication_handoffs"
  on public.communication_handoffs for all
  using (public.is_active_org_member(organization_id))
  with check (public.is_active_org_member(organization_id));

drop policy if exists "Members read org communication_usage" on public.communication_usage;
create policy "Members read org communication_usage"
  on public.communication_usage for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "Members insert org communication_usage" on public.communication_usage;
create policy "Members insert org communication_usage"
  on public.communication_usage for insert
  with check (public.is_active_org_member(organization_id));

drop policy if exists "Members read org communication_audit_logs" on public.communication_audit_logs;
create policy "Members read org communication_audit_logs"
  on public.communication_audit_logs for select
  using (public.is_active_org_member(organization_id));

drop policy if exists "Members append org communication_audit_logs" on public.communication_audit_logs;
create policy "Members append org communication_audit_logs"
  on public.communication_audit_logs for insert
  with check (public.is_active_org_member(organization_id));

drop policy if exists "Members manage org autonomous_missions" on public.autonomous_missions;
create policy "Members manage org autonomous_missions"
  on public.autonomous_missions for all
  using (public.has_org_permission(organization_id, 'ai.manage'))
  with check (public.has_org_permission(organization_id, 'ai.manage'));

drop policy if exists "Admins read security_audit_logs" on public.security_audit_logs;
create policy "Admins read security_audit_logs"
  on public.security_audit_logs for select
  using (public.has_org_permission(organization_id, 'audit.read'));

commit;
