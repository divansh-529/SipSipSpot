-- Sip Sip Spot phase 1: expense date (today / yesterday / any day) and item quantity.
-- Paste into Supabase -> SQL Editor -> Run. Safe to run more than once.
-- Old app versions keep working: their functions stay, the new ones are added next to them.

-- Date the money was spent (India time). Existing posts get the day they were posted.
alter table public.expense_posts add column if not exists expense_date date;
update public.expense_posts set expense_date = (created_at at time zone 'Asia/Kolkata')::date where expense_date is null;
alter table public.expense_posts alter column expense_date set default ((now() at time zone 'Asia/Kolkata')::date);
alter table public.expense_posts alter column expense_date set not null;
create index if not exists expense_posts_biz_date on public.expense_posts(business_id, expense_date desc, created_at desc);

-- Quantity as typed: "2", "2 kg", "1 dozen" (optional; the price is what was paid for the line)
alter table public.expense_post_items add column if not exists qty text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'expense_post_items_qty_len') then
    alter table public.expense_post_items add constraint expense_post_items_qty_len check (qty is null or length(qty) <= 20);
  end if;
end $$;

-- Post with a date and quantities. p_items = [{"name": "Milk", "qty": "2 L", "price": "120"}, ...]
create or replace function public.post_expense(p_id uuid, p_items jsonb, p_date date)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if p_date is null or p_date > v_today + 1 or p_date < date '2020-01-01' then
    raise exception 'Pick a date that is not in the future';
  end if;
  perform public.post_expense(p_id, p_items);  -- validates and saves (no-op on a retry)
  update expense_posts set expense_date = p_date where id = p_id and posted_by = auth.uid();
  update expense_post_items i
     set qty = nullif(left(btrim(x->>'qty'), 20), '')
    from jsonb_array_elements(p_items) with ordinality as t(x, ord)
   where i.post_id = p_id and i.position = t.ord and i.qty is null;
  return p_id;
end $$;

-- Feed by expense date (newest day first), with quantities
create or replace function public.expense_feed_v2(p_limit int default 60, p_offset int default 0)
returns jsonb language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(p order by p.expense_date desc, p.created_at desc), '[]'::jsonb) from (
    select ep.id, ep.posted_by, ep.total, ep.item_count, ep.created_at, ep.expense_date,
           (select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty, 'price', i.price) order by i.position)
              from expense_post_items i where i.post_id = ep.id) as items
      from expense_posts ep
     where ep.status = 'active'
     order by ep.expense_date desc, ep.created_at desc
     limit least(greatest(p_limit, 1), 500) offset greatest(p_offset, 0)
  ) p
$$;

-- Totals per person for expense dates from p_from up to (not including) p_to
create or replace function public.expense_totals_by_date(p_from date, p_to date)
returns jsonb language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('user_id', posted_by, 'total', total, 'posts', posts)), '[]'::jsonb)
    from (select posted_by, sum(total) total, count(*) posts from expense_posts
           where status = 'active' and expense_date >= p_from and expense_date < p_to
           group by posted_by) t
$$;

-- Suggestions now remember the last quantity too
create or replace function public.recent_items()
returns jsonb language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'price', price) order by uses desc, last_at desc), '[]'::jsonb)
    from (
      select * from (
        select distinct on (lower(i.name)) i.name, i.qty, i.price, ep.created_at last_at,
               count(*) over (partition by lower(i.name)) uses
          from expense_post_items i join expense_posts ep on ep.id = i.post_id
         where ep.status = 'active' and ep.created_at > now() - interval '120 days'
         order by lower(i.name), ep.created_at desc
      ) d
      order by uses desc, last_at desc
      limit 30
    ) t
$$;

revoke execute on function public.post_expense(uuid, jsonb, date), public.expense_feed_v2(int, int),
  public.expense_totals_by_date(date, date) from public, anon;
grant execute on function public.post_expense(uuid, jsonb, date), public.expense_feed_v2(int, int),
  public.expense_totals_by_date(date, date) to authenticated;
