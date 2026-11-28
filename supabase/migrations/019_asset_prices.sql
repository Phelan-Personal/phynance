-- =============================================
-- Migration 019 — auto price updates on assets
-- Run in Supabase SQL editor.
-- =============================================

alter table assets
  add column if not exists last_price_update timestamptz,
  add column if not exists last_price_source text,
  add column if not exists auto_update_price boolean not null default true;

create table if not exists asset_price_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  asset_id uuid references assets on delete cascade not null,
  symbol text,
  price numeric not null,
  source text,
  recorded_at timestamptz not null default now()
);

alter table asset_price_history enable row level security;

drop policy if exists "Users can only access their own asset_price_history"
  on asset_price_history;
create policy "Users can only access their own asset_price_history"
  on asset_price_history for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant all on asset_price_history to anon, authenticated;

create index if not exists asset_price_history_asset_id_idx
  on asset_price_history (asset_id, recorded_at desc);
