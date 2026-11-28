-- Daily financial snapshots.
-- The keepalive cron computes one row per user per day capturing total
-- assets, total debt (with business/personal breakdown), liquid cash,
-- and net worth. This gives real historical tracking for net-worth
-- trajectory over time — the main thing that was missing.
--
-- debt_snapshots does the same per-debt, so individual card/loan
-- balances can be charted over time to see burndown progress.

create table if not exists financial_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  snapshot_date date not null,
  total_assets numeric not null default 0,
  total_debt numeric not null default 0,
  total_debt_business numeric not null default 0,
  total_debt_personal numeric not null default 0,
  liquid_cash numeric not null default 0,
  net_worth numeric not null default 0,
  asset_count int not null default 0,
  debt_count int not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, snapshot_date)
);

create index if not exists financial_snapshots_user_date_idx
  on financial_snapshots (user_id, snapshot_date desc);

alter table financial_snapshots enable row level security;

create policy "own snapshots read"
  on financial_snapshots for select
  to authenticated
  using (user_id = auth.uid());

grant all on financial_snapshots to anon, authenticated, service_role;

-- Per-debt daily snapshots.
create table if not exists debt_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  debt_id uuid references debts on delete cascade not null,
  snapshot_date date not null,
  balance numeric not null,
  credit_limit numeric,
  utilization_pct numeric,
  created_at timestamptz not null default now(),
  unique (debt_id, snapshot_date)
);

create index if not exists debt_snapshots_user_date_idx
  on debt_snapshots (user_id, snapshot_date desc);

create index if not exists debt_snapshots_debt_date_idx
  on debt_snapshots (debt_id, snapshot_date desc);

alter table debt_snapshots enable row level security;

create policy "own debt snapshots read"
  on debt_snapshots for select
  to authenticated
  using (user_id = auth.uid());

grant all on debt_snapshots to anon, authenticated, service_role;
