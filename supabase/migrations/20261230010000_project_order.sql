-- 0028 — the order of projects in the sidebar: one row per person, so it never changes anyone else's.

create table public.project_orders (
  user_id     uuid        primary key default auth.uid() references auth.users (id) on delete cascade,
  project_ids text[]      not null default '{}' check (cardinality(project_ids) <= 1000),
  updated_at  timestamptz not null default now()
);

alter table public.project_orders enable row level security;
revoke all on public.project_orders from anon, authenticated;
grant select, insert, update on public.project_orders to authenticated;

create policy project_orders_own on public.project_orders
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
