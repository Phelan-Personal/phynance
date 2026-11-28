-- A dedicated one-row table the keepalive route writes to every day.
-- This makes the keepalive ping an unambiguous DB write regardless of
-- whether the user has any auto-updating stock or crypto assets. A row
-- UPDATE every 24 hours is enough to keep Supabase from pausing the
-- project for inactivity.

create table if not exists keepalive_ping (
  id int primary key default 1 check (id = 1),
  last_ping_at timestamptz not null default now(),
  ping_count bigint not null default 0
);

-- Seed the single row (no-op if it already exists).
insert into keepalive_ping (id) values (1) on conflict (id) do nothing;

-- Service role writes; nobody else needs to read it.
grant select, update on keepalive_ping to service_role;
