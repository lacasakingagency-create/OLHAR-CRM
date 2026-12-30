-- ============================================================================
-- AUDITORIA E TEMPLATE DE LIMPEZA SEGURA — REMOÇÃO DA REDEAULA (APENAS REVISÃO)
-- ============================================================================
-- ATENÇÃO:
--   • Este ficheiro está fora de supabase/migrations/ de propósito para impedir
--     execução automática em `supabase db push`.
--   • Todas as operações destrutivas ou de alteração estão COMENTADAS.
--   • NÃO execute em produção sem:
--       1. Concluir o backup completo (schema + dados + Storage).
--       2. Executar a SECÇÃO 1 (read-only) no SQL Editor do Supabase atual.
--       3. Confirmar zero foreign keys / triggers / funções partilhadas.
--       4. Obter aprovação explícita antes de descomentar qualquer bloco.
--   • ZERO utilização de CASCADE indiscriminado.
-- ============================================================================


-- ============================================================================
-- SECÇÃO 1 — INVENTÁRIO READ-ONLY DO SUPABASE REMOTO ATUAL
-- (Execute esta secção com segurança: não altera dados, schema nem RLS)
-- ============================================================================

-- 1A. Tabelas em public.* que NÃO pertencem às 35 tabelas do OLHAR CRM
--     (candidatas a "Exclusivo RedeAula" ou "Dependência desconhecida")
with olhar_tables(tablename) as (
  values
    ('profiles'), ('organizations'), ('role_permissions'), ('organization_members'),
    ('organization_invitations'), ('clients'), ('leads'), ('client_contacts'),
    ('crm_settings'), ('lead_events'), ('activities'), ('appointments'),
    ('ai_agents'), ('ai_agent_assignments'), ('ai_execution_policies'),
    ('ai_conversations'), ('ai_messages'), ('ai_agent_runs'), ('ai_audit_logs'),
    ('integrations'), ('notifications'), ('automation_workflows'), ('automation_runs'),
    ('communication_channels'), ('communication_consents'), ('communication_templates'),
    ('communication_conversations'), ('communication_messages'), ('communication_calls'),
    ('communication_assignments'), ('communication_handoffs'), ('communication_usage'),
    ('communication_audit_logs'), ('autonomous_missions'), ('security_audit_logs')
)
select
  t.tablename,
  t.rowsecurity as rls_enabled,
  (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = t.tablename) as policy_count,
  pg_total_relation_size(format('public.%I', t.tablename)) as total_bytes
from pg_tables t
left join olhar_tables o on o.tablename = t.tablename
where t.schemaname = 'public'
  and o.tablename is null
order by t.tablename;

-- 1B. Foreign keys que ligam tabelas EXTERNAS (candidatas RedeAula)
--     às 35 tabelas do OLHAR CRM (identifica elementos PARTILHADOS / riscos!)
with olhar_tables(tablename) as (
  values
    ('profiles'), ('organizations'), ('role_permissions'), ('organization_members'),
    ('organization_invitations'), ('clients'), ('leads'), ('client_contacts'),
    ('crm_settings'), ('lead_events'), ('activities'), ('appointments'),
    ('ai_agents'), ('ai_agent_assignments'), ('ai_execution_policies'),
    ('ai_conversations'), ('ai_messages'), ('ai_agent_runs'), ('ai_audit_logs'),
    ('integrations'), ('notifications'), ('automation_workflows'), ('automation_runs'),
    ('communication_channels'), ('communication_consents'), ('communication_templates'),
    ('communication_conversations'), ('communication_messages'), ('communication_calls'),
    ('communication_assignments'), ('communication_handoffs'), ('communication_usage'),
    ('communication_audit_logs'), ('autonomous_missions'), ('security_audit_logs')
)
select
  con.conname as constraint_name,
  src_tbl.relname as source_table,
  tgt_tbl.relname as target_table,
  pg_get_constraintdef(con.oid) as definition,
  case
    when src_tbl.relname in (select tablename from olhar_tables)
     and tgt_tbl.relname not in (select tablename from olhar_tables)
      then 'CRÍTICO: OLHAR depende de tabela externa'
    when src_tbl.relname not in (select tablename from olhar_tables)
     and tgt_tbl.relname in (select tablename from olhar_tables)
      then 'ATENÇÃO: tabela externa referencia OLHAR'
    else 'Externa -> Externa'
  end as risk_level
from pg_constraint con
join pg_class src_tbl on src_tbl.oid = con.conrelid
join pg_namespace src_ns on src_ns.oid = src_tbl.relnamespace
join pg_class tgt_tbl on tgt_tbl.oid = con.confrelid
join pg_namespace tgt_ns on tgt_ns.oid = tgt_tbl.relnamespace
where con.contype = 'f'
  and src_ns.nspname = 'public'
  and tgt_ns.nspname = 'public'
  and (
    src_tbl.relname not in (select tablename from olhar_tables)
    or tgt_tbl.relname not in (select tablename from olhar_tables)
  )
order by risk_level, source_table, target_table;

-- 1C. Funções em public.* fora das 17 funções do OLHAR CRM
select
  p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as args,
  p.prosecdef as is_security_definer
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname not in (
    'set_updated_at', 'handle_new_auth_user',
    'is_active_org_member', 'is_org_admin_or_owner', 'has_org_permission',
    'create_organization_with_owner', 'create_organization_invitation',
    'accept_organization_invitation', 'resolve_ai_agent_reference',
    'enforce_ai_message_scope', 'seed_ai_defaults_for_org',
    'seed_default_ai_for_organization', 'prevent_plaintext_secrets_in_integrations',
    'enforce_automation_run_scope', 'enforce_comm_scope_integrity',
    'log_sensitive_security_change', 'enforce_crm_same_org'
  )
order by p.proname;

-- 1D. Triggers em auth.users e em tabelas public.* (inclui triggers sobre tabelas OLHAR)
select
  event_object_schema,
  event_object_table,
  trigger_name,
  action_timing,
  event_manipulation,
  action_statement
from information_schema.triggers
where event_object_schema in ('public', 'auth')
order by event_object_schema, event_object_table, trigger_name;

-- 1E. Views e Materialized Views em public.*
select schemaname, viewname, 'view' as kind
from pg_views
where schemaname = 'public'
union all
select schemaname, matviewname, 'materialized_view' as kind
from pg_matviews
where schemaname = 'public'
order by kind, viewname;

-- 1F. Buckets e contagem de ficheiros no Supabase Storage
select
  b.id as bucket_id,
  b.name,
  b.public,
  count(o.id) as object_count,
  coalesce(sum((o.metadata ->> 'size')::bigint), 0) as total_bytes
from storage.buckets b
left join storage.objects o on o.bucket_id = b.id
group by b.id, b.name, b.public
order by b.id;

-- 1G. Políticas RLS em storage.objects
select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;

-- 1H. Registos não-OLHAR em tabelas partilhadas (organizations / product_scope)
select
  id, name, slug, product_scope, is_personal, status, created_at
from public.organizations
where product_scope is distinct from 'olhar-crm'
order by created_at;

-- 1I. Contagem de membros exclusivos de organizações não-OLHAR
select
  o.id as organization_id,
  o.name,
  o.product_scope,
  count(m.id) as member_count
from public.organizations o
left join public.organization_members m on m.organization_id = o.id
where o.product_scope is distinct from 'olhar-crm'
group by o.id, o.name, o.product_scope;

-- 1J. Tabelas não-OLHAR presentes na publicação supabase_realtime
select tablename
from pg_publication_tables
where pubname = 'supabase_realtime'
  and schemaname = 'public'
order by tablename;


-- ============================================================================
-- SECÇÃO 2 — FASE DE QUARENTENA (REVERSÍVEL, SEM DROP, SEM CASCADE)
-- Só descomente após validar a Secção 1 e aprovar a lista exata de tabelas.
-- ============================================================================
/*
begin;

create schema if not exists archive_redeaula;
revoke all on schema archive_redeaula from public, anon, authenticated;

-- Exemplo de quarentena reversível (substitua pelos nomes EXATOS confirmados na 1A
-- e confirme antes que 1B devolve zero dependências vindas do OLHAR CRM):
-- alter table public.<tabela_redeaula_confirmada> set schema archive_redeaula;

-- Remover da publicação supabase_realtime se constar na 1J:
-- alter publication supabase_realtime drop table archive_redeaula.<tabela_redeaula_confirmada>;

-- Mantenha em quarentena por 14-30 dias enquanto valida o OLHAR CRM em produção.

commit;
*/


-- ============================================================================
-- SECÇÃO 3 — TEMPLATE DE ELIMINAÇÃO DEFINITIVA (COMENTADO, SEM CASCADE)
-- Requer aprovação explícita + backup validado + período de quarentena concluído.
-- ============================================================================
/*
begin;

-- 3A. Remover views exclusivas da RedeAula (ordem: dependentes primeiro)
-- drop view if exists public.<view_redeaula_confirmada>;

-- 3B. Remover triggers exclusivos da RedeAula em tabelas preservadas
-- drop trigger if exists <trigger_redeaula_confirmado> on public.<tabela_preservada>;

-- 3C. Remover funções exclusivas da RedeAula (especificar assinatura exata)
-- drop function if exists public.<funcao_redeaula_confirmada>(<argumentos_exatos>);

-- 3D. Remover tabelas confirmadas em ordem inversa das foreign keys (SEM CASCADE!)
-- drop table if exists archive_redeaula.<tabela_filha_confirmada>;
-- drop table if exists archive_redeaula.<tabela_pai_confirmada>;

-- 3E. Apenas após esvaziar e confirmar 0 referências a buckets RedeAula:
--     1. Exportar todos os ficheiros via Supabase CLI/API para backup externo.
--     2. Apagar objetos pela API Storage (nunca diretamente em storage.objects em produção).
--     3. Apagar o bucket via Dashboard/API Storage.

-- 3F. Após zero registos não-OLHAR em public.organizations e tabelas filhas,
--     aplicar a migration já preparada: supabase/migrations/0010_olhar_crm_standalone.sql

commit;
*/
