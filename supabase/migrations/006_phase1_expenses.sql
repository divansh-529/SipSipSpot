-- Sip Sip Spot PHASE 1: quick expense posts, push notification tokens, in-app update info.
-- Paste this whole file into Supabase -> SQL Editor -> Run. Safe to run more than once.
-- Run it AFTER creating the two logins (Authentication -> Users -> Add user):
--   divansh@sipsipspot.app   and   anurag@sipsipspot.app
-- The last block below approves those two logins.

-- ---------------------------------------------------------------------------
-- Expense posts: one post = one shopping trip with one or more items
-- ---------------------------------------------------------------------------
create table if not exists public.expense_posts (
  id           uuid primary key,
  business_id  uuid not null references public.businesses(id),
  posted_by    uuid not null references public.profiles(id),
  total        numeric(12,2) not null check (total > 0),
  item_count   int not null check (item_count > 0),
  status       text not null default 'active' check (status in ('active','void')),
  created_at   timestamptz not null default now(),
  voided_at    timestamptz,
  notified_at  timestamptz
);
create index if not exists expense_posts_biz_created on public.expense_posts(business_id, created_at desc);

create table if not exists public.expense_post_items (
  id           uuid primary key default gen_random_uuid(),
  post_id      uuid not null references public.expense_posts(id),
  business_id  uuid not null references public.businesses(id),
  position     int not null,
  name         text not null check (length(btrim(name)) between 1 and 120),
  price        numeric(12,2) not null check (price > 0)
);
create index if not exists expense_post_items_post on public.expense_post_items(post_id);

-- Apps read these tables; all writes go through the functions below.
alter table public.expense_posts enable row level security;
alter table public.expense_post_items enable row level security;
revoke all on public.expense_posts, public.expense_post_items from anon, authenticated;
grant select on public.expense_posts, public.expense_post_items to authenticated;

drop policy if exists expense_posts_select on public.expense_posts;
create policy expense_posts_select on public.expense_posts for select to authenticated
  using (business_id = public.my_business_id() and public.is_member());
drop policy if exists expense_post_items_select on public.expense_post_items;
create policy expense_post_items_select on public.expense_post_items for select to authenticated
  using (business_id = public.my_business_id() and public.is_member());

-- Live updates in the app (Supabase Realtime). Skipped where the publication doesn't exist.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'expense_posts') then
    alter publication supabase_realtime add table public.expense_posts;
  end if;
end $$;

-- Post an expense. p_items = [{"name": "Milk", "price": "60"}, ...]
-- p_id is generated on the phone, so a double tap or a retry never creates a duplicate.
create or replace function public.post_expense(p_id uuid, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_biz uuid := public.my_business_id();
  v_n int;
  v_bad int;
begin
  if not public.is_member() then raise exception 'Your login is not approved yet' using errcode = '42501'; end if;
  if exists (select 1 from expense_posts where id = p_id) then
    if exists (select 1 from expense_posts where id = p_id and posted_by = auth.uid()) then return p_id; end if;
    raise exception 'Duplicate id';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Items missing'; end if;
  v_n := jsonb_array_length(p_items);
  if v_n = 0 then raise exception 'Add at least one item'; end if;
  if v_n > 100 then raise exception 'Too many items in one post (max 100)'; end if;

  select count(*) into v_bad from jsonb_array_elements(p_items) x
   where coalesce(btrim(x->>'name'), '') = ''
      or coalesce(x->>'price', '') !~ '^\d{1,10}(\.\d{1,2})?$'
      or (x->>'price')::numeric <= 0;
  if v_bad > 0 then raise exception 'Every item needs a name and a price above 0'; end if;

  insert into expense_posts(id, business_id, posted_by, total, item_count)
  select p_id, v_biz, auth.uid(), sum((x->>'price')::numeric(12,2)), v_n
    from jsonb_array_elements(p_items) x;

  insert into expense_post_items(post_id, business_id, position, name, price)
  select p_id, v_biz, ord, left(btrim(x->>'name'), 120), (x->>'price')::numeric(12,2)
    from jsonb_array_elements(p_items) with ordinality as t(x, ord);
  return p_id;
end $$;

-- Delete (void) a post. Only the person who posted it can, and it stays in the database.
create or replace function public.void_expense_post(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update expense_posts set status = 'void', voided_at = now()
   where id = p_id and posted_by = auth.uid() and status = 'active';
  if not found then raise exception 'You can only delete your own posts'; end if;
end $$;

-- Home screen data: latest posts with their items, newest first.
create or replace function public.expense_feed(p_limit int default 100, p_before timestamptz default null)
returns jsonb language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(p order by p.created_at desc), '[]'::jsonb) from (
    select ep.id, ep.posted_by, ep.total, ep.item_count, ep.created_at,
           (select jsonb_agg(jsonb_build_object('name', i.name, 'price', i.price) order by i.position)
              from expense_post_items i where i.post_id = ep.id) as items
      from expense_posts ep
     where ep.status = 'active' and (p_before is null or ep.created_at < p_before)
     order by ep.created_at desc
     limit least(greatest(p_limit, 1), 500)
  ) p
$$;

-- Totals for a period, per person: [{"user_id": ..., "total": ..., "posts": n}]
create or replace function public.expense_totals(p_from timestamptz, p_to timestamptz)
returns jsonb language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('user_id', posted_by, 'total', total, 'posts', posts)), '[]'::jsonb)
    from (select posted_by, sum(total) total, count(*) posts from expense_posts
           where status = 'active' and created_at >= p_from and created_at < p_to
           group by posted_by) t
$$;

-- Item names you typed before (most used first) with the last price, for one-tap entry.
create or replace function public.recent_items()
returns jsonb language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'price', price) order by uses desc, last_at desc), '[]'::jsonb)
    from (
      select distinct on (lower(i.name)) i.name, i.price, ep.created_at last_at,
             count(*) over (partition by lower(i.name)) uses
        from expense_post_items i join expense_posts ep on ep.id = i.post_id
       where ep.status = 'active' and ep.created_at > now() - interval '120 days'
       order by lower(i.name), ep.created_at desc
    ) t

   limit 30
$$;

revoke execute on function public.post_expense(uuid, jsonb), public.void_expense_post(uuid),
  public.expense_feed(int, timestamptz), public.expense_totals(timestamptz, timestamptz), public.recent_items()
  from public, anon;
grant execute on function public.post_expense(uuid, jsonb), public.void_expense_post(uuid),
  public.expense_feed(int, timestamptz), public.expense_totals(timestamptz, timestamptz), public.recent_items()
  to authenticated;

-- ---------------------------------------------------------------------------
-- Push notification tokens (one per phone). Only the server reads them.
-- ---------------------------------------------------------------------------
create table if not exists public.push_tokens (
  token       text primary key,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  platform    text not null default 'android',
  updated_at  timestamptz not null default now()
);
alter table public.push_tokens enable row level security;
revoke all on public.push_tokens from anon, authenticated;

-- A phone belongs to whoever signed in on it last.
create or replace function public.register_push_token(p_token text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then return; end if;
  if length(coalesce(p_token, '')) < 20 then raise exception 'Bad token'; end if;
  insert into push_tokens(token, user_id) values (p_token, auth.uid())
  on conflict (token) do update set user_id = excluded.user_id, updated_at = now();
end $$;

create or replace function public.unregister_push_token(p_token text)
returns void language sql security definer set search_path = public as $$
  delete from push_tokens where token = p_token and user_id = auth.uid()
$$;

revoke execute on function public.register_push_token(text), public.unregister_push_token(text) from public, anon;
grant execute on function public.register_push_token(text), public.unregister_push_token(text) to authenticated;

-- ---------------------------------------------------------------------------
-- App updates: each GitHub build uploads the APK and adds a row here.
-- The app compares it with its own version and shows "Update available".
-- ---------------------------------------------------------------------------
create table if not exists public.app_releases (
  version_code  int primary key,
  version_name  text not null,
  apk_url       text not null,
  notes         text,
  created_at    timestamptz not null default now()
);
alter table public.app_releases enable row level security;
revoke all on public.app_releases from anon, authenticated;
grant select on public.app_releases to authenticated;
drop policy if exists app_releases_select on public.app_releases;
create policy app_releases_select on public.app_releases for select to authenticated using (true);

-- Public bucket for the APK files (written only by the GitHub build with the secret key)
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage')
     and exists (select 1 from information_schema.columns
                  where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('app-releases', 'app-releases', true, 52428800)
    on conflict (id) do update set public = true;
  end if;
end $$;

-- The server key (service_role) is used by the GitHub build (app_releases) and by the
-- notify-expense function (posts, items, names, phone tokens). Newer Supabase projects
-- don't grant it new tables automatically.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.app_releases, public.expense_posts,
      public.expense_post_items, public.push_tokens to service_role;
    grant select on public.profiles to service_role;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Approve the two partner logins (does nothing until they exist)
-- ---------------------------------------------------------------------------
update public.profiles
   set active = true,
       full_name = case lower(email) when 'divansh@sipsipspot.app' then 'Divansh' else 'Anurag' end,
       permissions = (select array(select distinct unnest(permissions || array['expenses'])))
 where lower(email) in ('divansh@sipsipspot.app', 'anurag@sipsipspot.app');

select full_name, email, active from public.profiles
 where lower(email) in ('divansh@sipsipspot.app', 'anurag@sipsipspot.app');
