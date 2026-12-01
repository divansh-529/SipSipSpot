-- Sip Sip Spot: explicit table permissions.
-- Newer Supabase projects no longer give the API roles access to new tables automatically,
-- so the app got "permission denied for table profiles". This grants what the earlier
-- migrations assumed. Row Level Security still decides WHICH rows each login sees.
-- Safe to run more than once.

grant usage on schema public to authenticated;

-- Signed-in users: read/add/change (never delete), filtered by RLS
grant select, insert, update on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Keep the restrictions from 003_security.sql
revoke insert, update on public.audit_logs from authenticated;
revoke insert, update on public.profiles from authenticated;
grant update (full_name) on public.profiles to authenticated;
revoke insert on public.businesses from authenticated;

-- Phase 1: these are written only through post_expense / void_expense_post / the GitHub build
revoke insert, update on public.expense_posts, public.expense_post_items, public.app_releases from authenticated;
revoke all on public.push_tokens from authenticated;

-- Server key (GitHub build, notify-expense function); the role exists on Supabase only
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant all on all tables in schema public to service_role;
    grant usage, select on all sequences in schema public to service_role;
  end if;
end $$;

-- Not logged in: nothing
revoke all on all tables in schema public from anon;
