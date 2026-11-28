-- =============================================
-- PHYNANCE — Supabase schema
-- Run this in: Supabase Dashboard → SQL Editor → New query → paste → Run
-- =============================================

-- =============================================
-- INCOME STREAMS
-- =============================================
create table if not exists income_streams (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  name text not null,
  type text check (type in (
    'business',
    'freelance',
    'rental',
    'investment',
    'side_business',
    'other'
  )) not null default 'business',
  avg_monthly numeric default 0,
  is_primary boolean default false,
  start_month date,
  end_month date,
  pay_days text,                                 -- comma-separated days of month, e.g. "1,15"
  notes text,
  created_at timestamptz default now()
);

create table if not exists income_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  stream_id uuid references income_streams on delete cascade not null,
  month date not null,
  amount numeric not null default 0,
  notes text,
  unique(stream_id, month)
);

-- Recurring revenue contracts (per-client subscriptions, retainers, etc.)
create table if not exists recurring_revenue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  stream_id uuid references income_streams on delete set null,
  name text not null,
  client_name text,
  amount numeric not null,
  category text,
  due_day int check (due_day between 1 and 31),
  start_month date,
  end_month date,
  notes text,
  is_archived boolean default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- =============================================
-- FINANCIAL SETTINGS (one row per user)
-- =============================================
create table if not exists financial_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null unique,
  personal_draw numeric default 0,
  se_tax_rate numeric default 15.3,
  income_tax_rate numeric default 22,
  payoff_strategy text check (payoff_strategy in ('avalanche', 'snowball')) default 'avalanche',
  extra_payment_override numeric,
  house_target_price numeric,
  house_down_payment_pct numeric default 20,
  house_current_savings numeric default 0,
  house_monthly_save numeric default 0,
  house_mortgage_rate numeric default 7.0,
  house_target_date date,
  cash_on_hand numeric default 0,
  updated_at timestamptz default now()
);

-- =============================================
-- DEBTS
-- =============================================
create table if not exists debts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  name text not null,
  type text check (type in ('personal', 'business')) not null,
  balance numeric not null default 0,
  interest_rate numeric not null default 0,
  min_payment numeric not null default 0,
  original_balance numeric,
  credit_limit numeric,                          -- credit line cap (cards, LOCs); null for installment loans
  due_day int check (due_day between 1 and 31),
  payment_url text,                              -- lender login / payment page
  is_auto_pay boolean not null default false,    -- minimum paid automatically each month
  rewards_description text,                      -- "2% cash back", "5% groceries"
  rewards_balance numeric not null default 0,    -- accumulated rewards $ value
  notes text,
  is_paid_off boolean default false,
  paid_off_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Debt payment history
create table if not exists debt_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  debt_id uuid references debts on delete cascade not null,
  amount numeric not null,
  payment_date date not null default current_date,
  balance_after numeric,
  notes text,
  created_at timestamptz default now()
);

-- =============================================
-- EXPENSES
-- =============================================
create table if not exists expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  name text not null,
  type text check (type in ('personal', 'business')) not null,
  amount numeric not null default 0,
  category text,
  due_day int check (due_day between 1 and 31),
  frequency text check (frequency in ('monthly', 'annual', 'quarterly', 'variable'))
    not null default 'monthly',
  due_month int check (due_month between 1 and 12),  -- only for annual/quarterly
  project_id uuid references projects on delete set null,
  is_recurring boolean default true,
  created_at timestamptz default now()
);

-- Monthly actuals for variable expenses (payroll, contractors, etc.)
create table if not exists expense_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  expense_id uuid references expenses on delete cascade not null,
  month date not null,
  amount numeric not null default 0,
  notes text,
  created_at timestamptz default now(),
  unique(expense_id, month)
);

-- =============================================
-- EXPENSE TRANSACTIONS (dated single-charge events)
-- =============================================
create table if not exists expense_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  name text not null,
  type text check (type in ('personal', 'business')) not null,
  amount numeric not null default 0,
  category text,
  occurred_on date not null,
  source text not null default 'manual',  -- 'manual' or 'bank_scan'
  project_id uuid references projects on delete set null,
  created_at timestamptz default now()
);

-- =============================================
-- PROJECTS (cost centers)
-- =============================================
create table if not exists projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  name text not null,
  notes text,
  is_archived boolean default false,
  created_at timestamptz default now()
);

-- =============================================
-- ASSETS (savings, crypto, stocks)
-- =============================================
create table if not exists assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  name text not null,
  type text check (type in ('savings', 'bank_account', 'crypto', 'stock', 'other')) not null default 'savings',
  symbol text,                                   -- ticker (BTC, AAPL); null for savings
  units numeric not null default 1,              -- 1 for savings; share/coin count otherwise
  price_per_unit numeric not null default 0,     -- $ per unit (for savings, = total balance)
  link_url text,                                 -- broker/bank login URL
  last_price_update timestamptz,                 -- when the cron last refreshed this price
  last_price_source text,                        -- "yahoo", "manual", etc.
  auto_update_price boolean not null default true, -- opt out of auto-updates per asset
  notes text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- =============================================
-- GOALS (multi-goal income planner)
-- =============================================
create table if not exists goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  name text not null,
  kind text check (kind in (
    'emergency_fund',
    'retirement',
    'savings',
    'investment',
    'debt_payoff',
    'custom'
  )) not null default 'custom',
  target_amount numeric not null,
  current_amount numeric not null default 0,
  linked_asset_id uuid references assets on delete set null,
  target_date date,
  monthly_contribution_override numeric,
  priority int default 5,
  notes text,
  is_archived boolean default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- =============================================
-- NEXT STEPS (user-managed action checklist)
-- =============================================
create table if not exists next_steps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  title text not null,
  description text,
  category text check (category in (
    'debt', 'cashflow', 'income', 'savings', 'tax', 'house',
    'rewards', 'other'
  )) not null default 'other',
  priority int not null default 5,
  is_completed boolean not null default false,
  completed_at timestamptz,
  due_date date,
  source_key text,
  created_at timestamptz default now()
);

-- Historical asset price snapshots (written by the daily price cron)
create table if not exists asset_price_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  asset_id uuid references assets on delete cascade not null,
  symbol text,
  price numeric not null,
  source text,
  recorded_at timestamptz not null default now()
);

-- =============================================
-- BANK SCAN SESSIONS (optional persistence)
-- =============================================
create table if not exists bank_scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  scanned_at timestamptz default now(),
  filename text,
  total_transactions int,
  total_outflow numeric,
  summary jsonb
);

-- =============================================
-- PRIVILEGES — required when project defaults don't grant
-- public schema access to anon/authenticated automatically.
-- =============================================
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

-- =============================================
-- ROW LEVEL SECURITY
-- =============================================
alter table income_streams enable row level security;
alter table income_history enable row level security;
alter table financial_settings enable row level security;
alter table debts enable row level security;
alter table debt_payments enable row level security;
alter table expenses enable row level security;
alter table expense_transactions enable row level security;
alter table expense_history enable row level security;
alter table pending_payments enable row level security;
alter table recurring_revenue enable row level security;
alter table projects enable row level security;
alter table assets enable row level security;
alter table goals enable row level security;
alter table next_steps enable row level security;
alter table bank_scans enable row level security;

drop policy if exists "Users can only access their own income_streams" on income_streams;
create policy "Users can only access their own income_streams"
  on income_streams for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own income_history" on income_history;
create policy "Users can only access their own income_history"
  on income_history for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own financial_settings" on financial_settings;
create policy "Users can only access their own financial_settings"
  on financial_settings for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own debts" on debts;
create policy "Users can only access their own debts"
  on debts for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own debt_payments" on debt_payments;
create policy "Users can only access their own debt_payments"
  on debt_payments for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own expenses" on expenses;
create policy "Users can only access their own expenses"
  on expenses for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own expense_transactions" on expense_transactions;
create policy "Users can only access their own expense_transactions"
  on expense_transactions for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own expense_history" on expense_history;
create policy "Users can only access their own expense_history"
  on expense_history for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own pending_payments" on pending_payments;
create policy "Users can only access their own pending_payments"
  on pending_payments for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own recurring_revenue" on recurring_revenue;
create policy "Users can only access their own recurring_revenue"
  on recurring_revenue for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own projects" on projects;
create policy "Users can only access their own projects"
  on projects for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own assets" on assets;
create policy "Users can only access their own assets"
  on assets for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own goals" on goals;
create policy "Users can only access their own goals"
  on goals for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own next_steps" on next_steps;
create policy "Users can only access their own next_steps"
  on next_steps for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can only access their own bank_scans" on bank_scans;
create policy "Users can only access their own bank_scans"
  on bank_scans for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- =============================================
-- UPDATED_AT TRIGGER
-- =============================================
create or replace function handle_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists debts_updated_at on debts;
create trigger debts_updated_at before update on debts
  for each row execute procedure handle_updated_at();

drop trigger if exists settings_updated_at on financial_settings;
create trigger settings_updated_at before update on financial_settings
  for each row execute procedure handle_updated_at();

drop trigger if exists assets_updated_at on assets;
create trigger assets_updated_at before update on assets
  for each row execute procedure handle_updated_at();

drop trigger if exists goals_updated_at on goals;
create trigger goals_updated_at before update on goals
  for each row execute procedure handle_updated_at();

drop trigger if exists recurring_revenue_updated_at on recurring_revenue;
create trigger recurring_revenue_updated_at before update on recurring_revenue
  for each row execute procedure handle_updated_at();
