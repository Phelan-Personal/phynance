-- The schema grants in 001 and later migrations only granted privileges
-- to `anon` and `authenticated`. The cron routes connect with the
-- service-role key (sb_secret_*), which maps to the `service_role`
-- Postgres role, and that role never got GRANTs — so every query from
-- the cron routes came back "permission denied for table X".
--
-- This grants service_role full access to the public schema and makes
-- it the default for tables created later too.

grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;

alter default privileges in schema public
  grant all on tables to service_role;
alter default privileges in schema public
  grant all on sequences to service_role;
alter default privileges in schema public
  grant all on functions to service_role;
