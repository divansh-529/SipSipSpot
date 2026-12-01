-- Sip Sip Spot: daily sales (total sale + number of orders, one entry per day)
-- and sales/profit on the Monthly total page.
-- Paste into Supabase -> SQL Editor -> Run. Safe to run more than once.

create table if not exists public.daily_sales (
  business_id  uuid not null references public.businesses(id),
  sale_date    date not null,
  amount       numeric(12,2) not null check (amount >= 0),
  orders       int not null default 0 check (orders >= 0),
  note         text check (note is null or length(note) <= 200),
  created_at   timestamptz not null default now(),
  created_by   uuid default auth.uid(),
  updated_at   timestamptz,
  updated_by   uuid,
  primary key (business_id, sale_date)
);

alter table public.daily_sales enable row level security;
revoke all on public.daily_sales from anon, authenticated;
grant select on public.daily_sales to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on public.daily_sales to service_role;
  end if;
end $$;
drop policy if exists daily_sales_select on public.daily_sales;
create policy daily_sales_select on public.daily_sales for select to authenticated
  using (business_id = public.my_business_id() and public.is_member());

-- Save the day's sale (entering the same date again updates it)
create or replace function public.daily_sale_save(p_date date, p_amount numeric, p_orders int, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'Your login is not approved yet' using errcode = '42501'; end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Kolkata')::date + 1 then raise exception 'Pick a date that is not in the future'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter the total sale'; end if;
  if p_orders is null or p_orders < 0 then raise exception 'Enter the number of orders'; end if;
  insert into daily_sales(business_id, sale_date, amount, orders, note)
  values (public.my_business_id(), p_date, round(p_amount, 2), p_orders, nullif(btrim(p_note), ''))
  on conflict (business_id, sale_date) do update set amount = excluded.amount, orders = excluded.orders,
    note = excluded.note, updated_at = now(), updated_by = auth.uid();
end $$;

create or replace function public.daily_sale_delete(p_date date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'Your login is not approved yet' using errcode = '42501'; end if;
  delete from daily_sales where business_id = public.my_business_id() and sale_date = p_date;
end $$;

-- Sales screen for one month
create or replace function public.sales_month(p_month date)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'days', coalesce(jsonb_agg(jsonb_build_object('sale_date', sale_date, 'amount', amount, 'orders', orders, 'note', note,
                                                  'by', coalesce(updated_by, created_by)) order by sale_date desc), '[]'::jsonb),
    'total', coalesce(sum(amount), 0), 'orders', coalesce(sum(orders), 0), 'days_entered', count(*))
  from daily_sales
  where sale_date >= date_trunc('month', p_month)::date and sale_date < (date_trunc('month', p_month) + interval '1 month')::date
$$;

-- Monthly total now also returns sales and profit (sales - spent)
create or replace function public.month_summary(p_month date, p_today date)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_first   date := date_trunc('month', p_month)::date;
  v_next    date := (date_trunc('month', p_month) + interval '1 month')::date;
  v_exp     numeric;
  v_exp_n   int;
  v_sal     numeric := 0;
  v_sal_out numeric;
  v_staff_n int := 0;
  v_bills   numeric;
  v_by_cat  jsonb;
  v_sales   numeric;
  v_orders  int;
  r         record;
begin
  select coalesce(sum(total), 0), count(*) into v_exp, v_exp_n
    from expense_posts where status = 'active' and expense_date >= v_first and expense_date < v_next;

  for r in select id from staff where join_date < v_next and (left_date is null or left_date >= v_first) loop
    v_sal := v_sal + (staff_calc(r.id, v_first, p_today)->>'earned')::numeric;
    v_staff_n := v_staff_n + 1;
  end loop;
  select coalesce(sum(p.amount), 0) into v_sal_out
    from staff_payments p join staff s on s.id = p.staff_id
   where p.status = 'active' and p.pay_date >= v_first and p.pay_date < v_next;

  select coalesce(sum(amount), 0) into v_bills from bill_payments where status = 'active' and month = v_first;
  select coalesce(jsonb_agg(jsonb_build_object('category', category, 'total', total) order by total desc), '[]'::jsonb)
    into v_by_cat
    from (select category, sum(amount) total from bill_payments
           where status = 'active' and month = v_first group by category) c;

  select coalesce(sum(amount), 0), coalesce(sum(orders), 0) into v_sales, v_orders
    from daily_sales where sale_date >= v_first and sale_date < v_next;

  return jsonb_build_object(
    'month', v_first,
    'expenses', jsonb_build_object('total', v_exp, 'count', v_exp_n),
    'salaries', jsonb_build_object('total', v_sal, 'staff', v_staff_n, 'paid_out', v_sal_out),
    'bills', jsonb_build_object('total', v_bills, 'by_category', v_by_cat),
    'total', v_exp + v_sal + v_bills,
    'sales', jsonb_build_object('total', v_sales, 'orders', v_orders),
    'profit', v_sales - (v_exp + v_sal + v_bills));
end $$;

create or replace function public.month_trend(p_month date, p_count int, p_today date)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_out jsonb := '[]'::jsonb;
  m date;
  s jsonb;
begin
  for i in reverse least(greatest(p_count, 1), 12) - 1 .. 0 loop
    m := (date_trunc('month', p_month) - make_interval(months => i))::date;
    s := month_summary(m, p_today);
    v_out := v_out || jsonb_build_object('month', m, 'total', s->'total',
      'expenses', s->'expenses'->'total', 'salaries', s->'salaries'->'total', 'bills', s->'bills'->'total',
      'sales', s->'sales'->'total', 'profit', s->'profit');
  end loop;
  return v_out;
end $$;

revoke execute on function public.daily_sale_save(date, numeric, int, text), public.daily_sale_delete(date),
  public.sales_month(date) from public, anon;
grant execute on function public.daily_sale_save(date, numeric, int, text), public.daily_sale_delete(date),
  public.sales_month(date) to authenticated;
