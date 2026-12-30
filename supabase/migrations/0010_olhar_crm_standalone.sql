-- ============================================================================
-- MIGRATION 0010 — OLHAR CRM Standalone (100% Independente, Isolamento por organization_id)
-- Ordem de execução: 10 de 10 (após 0001..0009; NÃO reescreve migrations históricas)
-- Finalidade (idempotente e não destrutiva):
--   1. Garantir DEFAULT 'olhar-crm' em todas as colunas legadas product_scope
--      (crítico para as 11 tabelas da Migration 0007, que não tinham DEFAULT).
--   2. Restringir constraints product_scope para 'olhar-crm' quando não existirem
--      registos legados divergentes (sem apagar dados).
--   3. Atualizar create_organization_with_owner() e seed_ai_defaults_for_org()
--      para operar exclusivamente no contexto OLHAR CRM.
--   4. Simplificar triggers de integridade (resolve_ai_agent_reference,
--      enforce_ai_message_scope e enforce_comm_scope_integrity) para validar
--      isolamento estrito por organization_id.
--   5. Garantir RLS ativa nas 35 tabelas do OLHAR CRM e publicação idempotente
--      na supabase_realtime (corrige de forma segura o bug PL/pgSQL da 0008:174
--      caso as políticas não tenham sido aplicadas numa instalação limpa).
-- ATENÇÃO: Não executar automaticamente em projetos remotos sem autorização.
-- ============================================================================

begin;

-- 1. Definir DEFAULT 'olhar-crm' e restringir CHECK (sem apagar linhas)
do $$
declare
  v_scope_tables text[] := array[
    'organizations',
    'clients',
    'leads',
    'crm_settings',
    'activities',
    'appointments',
    'ai_agents',
    'ai_agent_assignments',
    'ai_execution_policies',
    'ai_conversations',
    'ai_messages',
    'ai_agent_runs',
    'ai_audit_logs',
    'integrations',
    'notifications',
    'automation_workflows',
    'automation_runs',
    'communication_channels',
    'communication_consents',
    'communication_templates',
    'communication_conversations',
    'communication_messages',
    'communication_calls',
    'communication_assignments',
    'communication_handoffs',
    'communication_usage',
    'communication_audit_logs',
    'autonomous_missions'
  ];
  v_tbl text;
  v_has_col boolean;
  v_other_rows bigint;
  r_con record;
begin
  foreach v_tbl in array v_scope_tables loop
    if to_regclass('public.' || v_tbl) is not null then
      select exists (
        select 1
        from information_schema.columns
        where table_schema = 'public'
          and table_name = v_tbl
          and column_name = 'product_scope'
      ) into v_has_col;

      if v_has_col then
        execute format(
          'alter table public.%I alter column product_scope set default %L',
          v_tbl,
          'olhar-crm'
        );

        execute format(
          'select count(*) from public.%I where product_scope is distinct from %L',
          v_tbl,
          'olhar-crm'
        ) into v_other_rows;

        if v_other_rows = 0 then
          for r_con in
            select c.conname
            from pg_constraint c
            where c.conrelid = ('public.' || v_tbl)::regclass
              and c.contype = 'c'
              and pg_get_constraintdef(c.oid) like '%product_scope%'
          loop
            execute format('alter table public.%I drop constraint if exists %I', v_tbl, r_con.conname);
          end loop;

          execute format(
            'alter table public.%I add constraint %I check (product_scope = %L)',
            v_tbl,
            'chk_' || v_tbl || '_standalone_scope',
            'olhar-crm'
          );
        end if;
      end if;
    end if;
  end loop;
end $$;

-- 2. RPC create_organization_with_owner: mantém assinatura compatível, sempre OLHAR CRM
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
begin
  if v_uid is null then
    raise exception 'Utilizador não autenticado.' using errcode = '28000';
  end if;

  if p_product_scope is not null and p_product_scope <> 'olhar-crm' then
    raise exception 'Apenas organizações OLHAR CRM são suportadas nesta instância.' using errcode = '22023';
  end if;

  v_clean_name := coalesce(nullif(trim(p_name), ''), 'Minha Organização');
  v_clean_slug := coalesce(
    nullif(regexp_replace(lower(trim(coalesce(p_slug, v_clean_name))), '[^a-z0-9]+', '-', 'g'), ''),
    'org'
  );
  v_clean_slug := trim(both '-' from left(v_clean_slug, 44)) || '-' || substr(replace(extensions.gen_random_uuid()::text, '-', ''), 1, 8);

  select full_name into v_user_name from public.profiles where id = v_uid;

  insert into public.organizations (name, slug, product_scope, is_personal, created_by)
  values (v_clean_name, v_clean_slug, 'olhar-crm', p_is_personal, v_uid)
  returning id into v_org_id;

  insert into public.organization_members (organization_id, user_id, display_name, role, status, invited_by)
  values (v_org_id, v_uid, coalesce(nullif(v_user_name, ''), 'Proprietário'), 'owner', 'active', v_uid);

  update public.profiles
  set default_organization_id = coalesce(default_organization_id, v_org_id)
  where id = v_uid;

  return v_org_id;
end;
$$;

revoke all on function public.create_organization_with_owner(text, text, text, boolean) from public, anon;
grant execute on function public.create_organization_with_owner(text, text, text, boolean) to authenticated;

-- 3. Seed dos 9 agentes OLHAR AI exclusivamente para OLHAR CRM
create or replace function public.seed_ai_defaults_for_org(p_org_id uuid, p_scope text default 'olhar-crm')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scope constant text := 'olhar-crm';
begin
  insert into public.ai_execution_policies (
    id, organization_id, product_scope, name,
    allow_chat, allow_assisted, allow_autonomous, allow_external_actions, is_default
  )
  values (
    'pol-default-' || p_org_id::text || '-' || v_scope,
    p_org_id,
    v_scope,
    'default',
    true,
    true,
    false,
    false,
    true
  )
  on conflict (organization_id, product_scope) where is_default = true do nothing;

  insert into public.ai_agents (organization_id, product_scope, slug, name, description, kind, system_prompt, department)
  values
    (p_org_id, v_scope, 'olhar-orchestrator', 'OLHAR Orquestrador', 'Coordena os 8 especialistas e consolida planos.', 'orchestrator', 'Coordenar especialistas OLHAR AI com base em dados reais da organização.', 'Coordenação'),
    (p_org_id, v_scope, 'olhar-sales', 'Agente Comercial', 'Analisa funil, objeções, follow-ups e fecho.', 'specialist', 'Apoiar equipa comercial em prospecção e fecho B2B.', 'Comercial'),
    (p_org_id, v_scope, 'olhar-marketing', 'Agente de Marketing', 'Analisa campanhas, aquisição e copy.', 'specialist', 'Avaliar funil de aquisição e mensagens de campanha.', 'Marketing'),
    (p_org_id, v_scope, 'olhar-support', 'Agente de Atendimento', 'Atende dúvidas e suporta clientes em múltiplos canais.', 'specialist', 'Prestar atendimento cordial e preciso com histórico CRM.', 'Atendimento'),
    (p_org_id, v_scope, 'olhar-finance', 'Agente Financeiro', 'Analisa receita ganha, previsão e orçamento.', 'specialist', 'Analisar métricas financeiras registadas no CRM.', 'Financeiro'),
    (p_org_id, v_scope, 'olhar-intelligence', 'Agente de Inteligência', 'Identifica padrões e prioridades de pipeline.', 'specialist', 'Produzir diagnósticos operacionais baseados em evidências.', 'Inteligência'),
    (p_org_id, v_scope, 'olhar-management', 'Agente de Gestão', 'Acompanha SLAs, atrasos e agenda.', 'specialist', 'Monitorizar marcações e tarefas em atraso.', 'Gestão'),
    (p_org_id, v_scope, 'olhar-prospecting', 'Agente de Prospecção', 'Qualifica novos contactos e prepara cadências.', 'specialist', 'Qualificar oportunidades respeitando consentimento e limites.', 'Prospecção'),
    (p_org_id, v_scope, 'olhar-automation', 'Agente de Automação', 'Desenha fluxos e missões aprovadas.', 'specialist', 'Estruturar automações e integrações auditáveis.', 'Automação')
  on conflict (organization_id, product_scope, slug) do nothing;
end;
$$;

revoke all on function public.seed_ai_defaults_for_org(uuid, text) from public, anon, authenticated;

-- 4. Triggers de integridade estritamente por organization_id
create or replace function public.resolve_ai_agent_reference()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_found_id uuid;
  v_found_slug text;
  v_found_org uuid;
begin
  if new.agent_uuid is not null then
    select id, slug, organization_id
      into v_found_id, v_found_slug, v_found_org
    from public.ai_agents
    where id = new.agent_uuid;

    if not found then
      raise exception 'Agente AI (%) não encontrado.', new.agent_uuid using errcode = '23503';
    end if;

    if v_found_org <> new.organization_id then
      raise exception 'Violação multi-tenant: agent_uuid (%) pertence a outra organização.', new.agent_uuid using errcode = '42501';
    end if;

    new.agent_id := coalesce(nullif(new.agent_id, ''), v_found_slug);
  elsif new.agent_id is not null and length(trim(new.agent_id)) > 0 then
    select id into v_found_id
    from public.ai_agents
    where organization_id = new.organization_id
      and slug = new.agent_id
    limit 1;

    new.agent_uuid := v_found_id;
  end if;

  return new;
end;
$$;

revoke all on function public.resolve_ai_agent_reference() from public, anon, authenticated;

create or replace function public.enforce_ai_message_scope()
returns trigger
language plpgsql
as $$
declare
  v_org uuid;
begin
  select organization_id into v_org
  from public.ai_conversations
  where id = new.conversation_id;

  if not found then
    raise exception 'Conversa AI (%) não encontrada.', new.conversation_id using errcode = '23503';
  end if;

  if v_org <> new.organization_id then
    raise exception 'Violação multi-tenant: mensagem AI não corresponde à organização da conversa.' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function public.enforce_comm_scope_integrity()
returns trigger
language plpgsql
as $$
declare
  v_conv_org uuid;
  v_call_org uuid;
  v_lead_org uuid;
begin
  if tg_table_name in ('communication_messages', 'communication_calls', 'communication_assignments', 'communication_handoffs') then
    if new.conversation_id is not null then
      select organization_id into v_conv_org
      from public.communication_conversations where id = new.conversation_id;

      if not found then
        raise exception 'Conversa de comunicação (%) não encontrada.', new.conversation_id using errcode = '23503';
      end if;

      if v_conv_org <> new.organization_id then
        raise exception 'Violação multi-tenant em %: conversation_id (%) pertence a outra organização.',
          tg_table_name, new.conversation_id using errcode = '42501';
      end if;
    end if;
  end if;

  if tg_table_name = 'communication_handoffs' and new.call_id is not null then
    select organization_id into v_call_org
    from public.communication_calls where id = new.call_id;

    if found and v_call_org <> new.organization_id then
      raise exception 'Violação multi-tenant em handoff: call_id (%) pertence a outra organização.',
        new.call_id using errcode = '42501';
    end if;
  end if;

  if tg_table_name in ('communication_consents', 'communication_conversations', 'communication_calls') and new.lead_id is not null then
    select organization_id into v_lead_org from public.leads where id = new.lead_id;
    if v_lead_org is not null and v_lead_org <> new.organization_id then
      raise exception 'Violação multi-tenant em %: lead_id (%) pertence a outra organização.',
        tg_table_name, new.lead_id using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

-- 5. Garantir RLS ativa em todas as 35 tabelas do OLHAR CRM (usa v_tbl escalar,
--    contornando de forma segura o bug `foreach r_pol.tablename` da 0008:174)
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
  v_tbl text;
begin
  foreach v_tbl in array v_tables loop
    if to_regclass('public.' || v_tbl) is not null then
      execute format('alter table public.%I enable row level security', v_tbl);
    end if;
  end loop;
end $$;

-- 6. Garantir publicação idempotente supabase_realtime para as 18 tabelas autorizadas
do $$
declare
  v_realtime_tables text[] := array[
    'leads', 'lead_events', 'client_contacts', 'crm_settings', 'clients',
    'activities', 'appointments', 'notifications', 'ai_agents',
    'ai_conversations', 'ai_messages', 'ai_agent_runs', 'automation_runs',
    'communication_conversations', 'communication_messages',
    'communication_calls', 'communication_handoffs', 'autonomous_missions'
  ];
  v_tbl text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;

  foreach v_tbl in array v_realtime_tables loop
    if to_regclass('public.' || v_tbl) is not null then
      execute format('alter table public.%I replica identity full', v_tbl);
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_tbl);
      end if;
    end if;
  end loop;
end $$;

commit;
