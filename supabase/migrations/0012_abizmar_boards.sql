-- ============================================================================
-- MIGRATION 0012 — ABIZMAR BOARD (Whiteboard Colaborativo Integrado ao BRAIN)
-- Ordem de execução: 12 (após 0001..0011; idempotente e não destrutiva)
-- ============================================================================

begin;

create table if not exists public.abizmar_boards (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null check (char_length(trim(title)) >= 1),
  description text not null default '',
  category text not null default 'Estratégia',
  visibility text not null default 'organization'
    check (visibility in ('private', 'organization', 'shared')),
  shared_user_ids uuid[] not null default '{}',
  elements_json jsonb not null default '[]'::jsonb,
  connectors_json jsonb not null default '[]'::jsonb,
  comments_json jsonb not null default '[]'::jsonb,
  viewport_json jsonb not null default '{"x": 80, "y": 80, "zoom": 0.9}'::jsonb,
  version bigint not null default 1,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_abizmar_boards_org
  on public.abizmar_boards (organization_id, updated_at desc);

create index if not exists idx_abizmar_boards_creator
  on public.abizmar_boards (created_by);

-- Helper trigger function for updated_at (reuses set_updated_at if present)
create or replace function public.abizmar_boards_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  if tg_op = 'UPDATE' then
    new.version = coalesce(old.version, 1) + 1;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_abizmar_boards_touch_updated_at on public.abizmar_boards;
create trigger trg_abizmar_boards_touch_updated_at
  before update on public.abizmar_boards
  for each row
  execute function public.abizmar_boards_touch_updated_at();

alter table public.abizmar_boards enable row level security;

-- Read policy: org member AND (org visibility OR owner OR explicitly shared OR org admin/owner)
drop policy if exists abizmar_boards_select on public.abizmar_boards;
create policy abizmar_boards_select
  on public.abizmar_boards
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.organization_members om
      where om.organization_id = abizmar_boards.organization_id
        and om.user_id = auth.uid()
        and om.status = 'active'
    )
    and (
      abizmar_boards.visibility = 'organization'
      or abizmar_boards.created_by = auth.uid()
      or auth.uid() = any(abizmar_boards.shared_user_ids)
      or exists (
        select 1
        from public.organization_members om2
        where om2.organization_id = abizmar_boards.organization_id
          and om2.user_id = auth.uid()
          and om2.status = 'active'
          and om2.role in ('owner', 'admin')
      )
    )
  );

-- Insert policy: active org member (except viewer)
drop policy if exists abizmar_boards_insert on public.abizmar_boards;
create policy abizmar_boards_insert
  on public.abizmar_boards
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.organization_members om
      where om.organization_id = abizmar_boards.organization_id
        and om.user_id = auth.uid()
        and om.status = 'active'
        and om.role in ('owner', 'admin', 'manager', 'agent')
    )
  );

-- Update policy: owner/admin/manager/agent who can see the board
drop policy if exists abizmar_boards_update on public.abizmar_boards;
create policy abizmar_boards_update
  on public.abizmar_boards
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.organization_members om
      where om.organization_id = abizmar_boards.organization_id
        and om.user_id = auth.uid()
        and om.status = 'active'
        and om.role in ('owner', 'admin', 'manager', 'agent')
    )
    and (
      abizmar_boards.visibility = 'organization'
      or abizmar_boards.created_by = auth.uid()
      or auth.uid() = any(abizmar_boards.shared_user_ids)
      or exists (
        select 1
        from public.organization_members om2
        where om2.organization_id = abizmar_boards.organization_id
          and om2.user_id = auth.uid()
          and om2.status = 'active'
          and om2.role in ('owner', 'admin')
      )
    )
  )
  with check (
    exists (
      select 1
      from public.organization_members om
      where om.organization_id = abizmar_boards.organization_id
        and om.user_id = auth.uid()
        and om.status = 'active'
        and om.role in ('owner', 'admin', 'manager', 'agent')
    )
  );

-- Delete policy: creator or org owner/admin
drop policy if exists abizmar_boards_delete on public.abizmar_boards;
create policy abizmar_boards_delete
  on public.abizmar_boards
  for delete
  to authenticated
  using (
    abizmar_boards.created_by = auth.uid()
    or exists (
      select 1
      from public.organization_members om
      where om.organization_id = abizmar_boards.organization_id
        and om.user_id = auth.uid()
        and om.status = 'active'
        and om.role in ('owner', 'admin')
    )
  );

-- Enable Supabase Realtime publication when available
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.abizmar_boards;
    exception when duplicate_object then
      null;
    end;
  end if;
end $$;

commit;
