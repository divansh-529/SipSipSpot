-- Sip Sip Spot: monthly bills (rent, maintenance, wifi, electricity, recharge...) and the monthly total.
-- Paste into Supabase -> SQL Editor -> Run. Safe to run more than once.

-- A regular bill, set up once ("Rent, usually 25000, due on the 5th")
create table if not exists public.bill_types (
  id              uuid primary key,
  business_id     uuid not null references public.businesses(id),
  name            text not null check (length(btrim(name)) between 1 and 60),
  category        text not null check (category in ('rent', 'maintenance', 'wifi', 'electricity', 'recharge', 'other')),
  default_amount  numeric(12,2) check (default_amount is null or default_amount >= 0),
  due_day         int check (due_day between 1 and 31),
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  created_by      uuid default auth.uid()
);

-- A payment of a bill for a month (bill_type_id is empty for one-off bills)
create table if not exists public.bill_payments (
  id            uuid primary key,
  business_id   uuid not null references public.businesses(id),
  bill_type_id  uuid references public.bill_types(id),
  name          text not null check (length(btrim(name)) between 1 and 60),
  category      text not null check (category in ('rent', 'maintenance', 'wifi', 'electricity', 'recharge', 'other')),
  month         date not null check (extract(day from month) = 1),
  pay_date      date not null,
  amount        numeric(12,2) not null check (amount > 0),
  source        text not null default 'cafe' check (source in ('partner', 'cafe')),
  partner_id    uuid references public.profiles(id),
  note          text check (note is null or length(note) <= 200),
  status        text not null default 'active' check (status in ('active', 'void')),
  created_at    timestamptz not null default now(),
  created_by    uuid default auth.uid(),
  check (source <> 'partner' or partner_id is not null)
);
create index if not exists bill_payments_biz_month on public.bill_payments(business_id, month);

do $$
declare t text;
begin
  foreach t in array array['bill_types', 'bill_payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant all on public.%I to service_role', t);
    end if;
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated
                    using (business_id = public.my_business_id() and public.is_member())', t || '_select', t);
  end loop;
end $$;

-- Add or edit a regular bill (p_active false = stop showing it)
create or replace function public.bill_type_save(p_id uuid, p_name text, p_category text, p_amount numeric, p_due_day int, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_biz uuid := public.my_business_id();
begin
  if not public.is_member() then raise exception 'Your login is not approved yet' using errcode = '42501'; end if;
  if coalesce(btrim(p_name), '') = '' then raise exception 'Enter the bill name'; end if;
  if exists (select 1 from bill_types where id = p_id and business_id <> v_biz) then raise exception 'Not found'; end if;
  insert into bill_types(id, business_id, name, category, default_amount, due_day, active)
  values (p_id, v_biz, btrim(p_name), p_category, p_amount, p_due_day, coalesce(p_active, true))
  on conflict (id) do update set name = excluded.name, category = excluded.category,
    default_amount = excluded.default_amount, due_day = excluded.due_day, active = excluded.active;
  return p_id;
end $$;

-- Pay a bill for a month. p_bill_type empty = one-off bill (then p_name/p_category are used).
create or replace function public.bill_pay(p_id uuid, p_bill_type uuid, p_name text, p_category text, p_month date,
  p_pay_date date, p_amount numeric, p_source text, p_partner uuid, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_biz uuid := public.my_business_id();
  b bill_types%rowtype;
begin
  if not public.is_member() then raise exception 'Your login is not approved yet' using errcode = '42501'; end if;
  if exists (select 1 from bill_payments where id = p_id) then return p_id; end if;  -- retry / double tap
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount above 0'; end if;
  if p_bill_type is not null then
    select * into b from bill_types where id = p_bill_type and business_id = v_biz;
    if not found then raise exception 'Bill not found'; end if;
  elsif coalesce(btrim(p_name), '') = '' then
    raise exception 'Enter what the bill was for';
  end if;
  if p_source = 'partner' and not exists (select 1 from profiles where id = p_partner and business_id = v_biz) then
    raise exception 'Choose who paid';
  end if;
  insert into bill_payments(id, business_id, bill_type_id, name, category, month, pay_date, amount, source, partner_id, note)
  values (p_id, v_biz, p_bill_type, coalesce(b.name, btrim(p_name)), coalesce(b.category, p_category),
          date_trunc('month', p_month)::date, coalesce(p_pay_date, current_date), round(p_amount, 2),
          coalesce(p_source, 'cafe'), case when p_source = 'partner' then p_partner end, nullif(btrim(p_note), ''));
  return p_id;
end $$;

create or replace function public.bill_payment_void(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'Your login is not approved yet' using errcode = '42501'; end if;
  update bill_payments set status = 'void' where id = p_id and business_id = public.my_business_id();
end $$;

-- Bills screen for one month: every active regular bill with its payments, plus one-off bills
create or replace function public.bills_month(p_month date)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'types', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'name', t.name, 'category', t.category, 'default_amount', t.default_amount,
               'due_day', t.due_day, 'active', t.active,
               'payments', coalesce((select jsonb_agg(to_jsonb(p) - 'business_id' order by p.pay_date)
                                       from bill_payments p
                                      where p.bill_type_id = t.id and p.status = 'active'
                                        and p.month = date_trunc('month', p_month)::date), '[]'::jsonb))
             order by t.due_day nulls last, lower(t.name))
        from bill_types t where t.active), '[]'::jsonb),
    'one_off', coalesce((
      select jsonb_agg(to_jsonb(p) - 'business_id' order by p.pay_date)
        from bill_payments p
       where p.bill_type_id is null and p.status = 'active' and p.month = date_trunc('month', p_month)::date), '[]'::jsonb))
$$;

-- ---------------------------------------------------------------------------
-- Monthly total: inventory & purchases (expense posts) + staff salaries + bills
-- ---------------------------------------------------------------------------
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

  return jsonb_build_object(
    'month', v_first,
    'expenses', jsonb_build_object('total', v_exp, 'count', v_exp_n),
    'salaries', jsonb_build_object('total', v_sal, 'staff', v_staff_n, 'paid_out', v_sal_out),
    'bills', jsonb_build_object('total', v_bills, 'by_category', v_by_cat),
    'total', v_exp + v_sal + v_bills);
end $$;

-- Totals for the last p_count months up to p_month (for the chart)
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
      'expenses', s->'expenses'->'total', 'salaries', s->'salaries'->'total', 'bills', s->'bills'->'total');
  end loop;
  return v_out;
end $$;

revoke execute on function public.bill_type_save(uuid, text, text, numeric, int, boolean),
  public.bill_pay(uuid, uuid, text, text, date, date, numeric, text, uuid, text), public.bill_payment_void(uuid),
  public.bills_month(date), public.month_summary(date, date), public.month_trend(date, int, date) from public, anon;
grant execute on function public.bill_type_save(uuid, text, text, numeric, int, boolean),
  public.bill_pay(uuid, uuid, text, text, date, date, numeric, text, uuid, text), public.bill_payment_void(uuid),
  public.bills_month(date), public.month_summary(date, date), public.month_trend(date, int, date) to authenticated;
