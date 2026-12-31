-- ============================================================================
-- MIGRATION 0013 — ABIZMAR KNOWLEDGE (Documentos da Empresa)
-- Ordem de execução: 13 (após 0001..0012; idempotente e não destrutiva)
-- ============================================================================

begin;

create table if not exists public.abizmar_knowledge_documents (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null check (char_length(trim(title)) >= 1),
  category text not null default 'Documento',
  file_name text not null default '',
  mime_type text not null default 'text/plain',
  size_bytes bigint not null default 0,
  content_text text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_abizmar_knowledge_docs_org
  on public.abizmar_knowledge_documents (organization_id, updated_at desc);

alter table public.abizmar_knowledge_documents enable row level security;

drop policy if exists abizmar_knowledge_select on public.abizmar_knowledge_documents;
create policy abizmar_knowledge_select
  on public.abizmar_knowledge_documents
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.organization_members om
      where om.organization_id = abizmar_knowledge_documents.organization_id
        and om.user_id = auth.uid()
        and om.status = 'active'
    )
  );

drop policy if exists abizmar_knowledge_insert on public.abizmar_knowledge_documents;
create policy abizmar_knowledge_insert
  on public.abizmar_knowledge_documents
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.organization_members om
      where om.organization_id = abizmar_knowledge_documents.organization_id
        and om.user_id = auth.uid()
        and om.status = 'active'
        and om.role in ('owner', 'admin', 'manager', 'agent')
    )
  );

drop policy if exists abizmar_knowledge_update on public.abizmar_knowledge_documents;
create policy abizmar_knowledge_update
  on public.abizmar_knowledge_documents
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.organization_members om
      where om.organization_id = abizmar_knowledge_documents.organization_id
        and om.user_id = auth.uid()
        and om.status = 'active'
        and om.role in ('owner', 'admin', 'manager', 'agent')
    )
  );

drop policy if exists abizmar_knowledge_delete on public.abizmar_knowledge_documents;
create policy abizmar_knowledge_delete
  on public.abizmar_knowledge_documents
  for delete
  to authenticated
  using (
    abizmar_knowledge_documents.created_by = auth.uid()
    or exists (
      select 1
      from public.organization_members om
      where om.organization_id = abizmar_knowledge_documents.organization_id
        and om.user_id = auth.uid()
        and om.status = 'active'
        and om.role in ('owner', 'admin')
    )
  );

commit;
