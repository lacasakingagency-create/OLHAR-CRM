-- ============================================================================
-- MIGRATION 0009 — Configuração Idempotente da Publicação Supabase Realtime
-- Ordem de execução: 9 de 9
-- Finalidade:
--   1. Garantir que a publicação `supabase_realtime` existe e inclui todas as
--      tabelas em tempo real autorizadas do OLHAR CRM / AI / Comunicação.
--   2. Definir `REPLICA IDENTITY FULL` nas tabelas Realtime para suportar
--      filtros de organização/produto em eventos UPDATE e DELETE via RLS.
--   3. Executar de forma 100% idempotente sem falhas se uma tabela já estiver
--      publicada na `supabase_realtime`.
-- Dependências: 0008_rls_security_policies_and_audit_triggers.sql.
-- ============================================================================

begin;

do $$
declare
  v_realtime_tables text[] := array[
    'leads',
    'lead_events',
    'client_contacts',
    'crm_settings',
    'clients',
    'activities',
    'appointments',
    'notifications',
    'ai_agents',
    'ai_conversations',
    'ai_messages',
    'ai_agent_runs',
    'automation_runs',
    'communication_conversations',
    'communication_messages',
    'communication_calls',
    'communication_handoffs',
    'autonomous_missions'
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
