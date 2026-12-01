-- Sip Sip Spot: staff, daily attendance, leave, advances and salary.
-- Paste into Supabase -> SQL Editor -> Run. Safe to run more than once.
--
-- Salary rule (same as the salary slip):
--   per day   = monthly salary / days in that month
--   leaves    = off (1) + absent (1) + half day (0.5)      -- every other day counts as present
--   LWP       = leaves - allowed paid leaves (never below 0)
--   earned    = (days employed in the month - LWP) x per day, rounded to the rupee
--               (a full month = salary - LWP x per day)
--   remaining = carried from earlier months + earned - advances/salary paid this month
-- Advances simply reduce what is owed; if they're more than was earned, the rest carries forward.

create table if not exists public.staff (
  id           uuid primary key,
  business_id  uuid not null references public.businesses(id),
  name         text not null check (length(btrim(name)) between 1 and 80),
  phone        text check (phone is null or length(phone) <= 20),
  paid_leaves  numeric(4,1) not null default 2 check (paid_leaves between 0 and 31),
  join_date    date not null,
  left_date    date,
  created_at   timestamptz not null default now(),
  created_by   uuid default auth.uid(),
  check (left_date is null or left_date >= join_date)
);

-- Salary history: a raise applies from a month onward and doesn't change earlier months
create table if not exists public.staff_salaries (
  staff_id    uuid not null references public.staff(id),
  from_month  date not null check (extract(day from from_month) = 1),
  amount      numeric(12,2) not null check (amount >= 0),
  primary key (staff_id, from_month)
);

-- Only non-present days are stored. No row = present.
create table if not exists public.staff_days (
  staff_id    uuid not null references public.staff(id),
  day         date not null,
  status      text not null check (status in ('off', 'half', 'absent')),
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid(),
  primary key (staff_id, day)
);

create table if not exists public.staff_payments (
  id          uuid primary key,
  staff_id    uuid not null references public.staff(id),
  pay_date    date not null,
  amount      numeric(12,2) not null check (amount > 0),
  kind        text not null check (kind in ('advance', 'salary')),
  note        text check (note is null or length(note) <= 200),
  status      text not null default 'active' check (status in ('active', 'void')),
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid()
);
create index if not exists staff_payments_staff_date on public.staff_payments(staff_id, pay_date);

-- Read: both partners. Write: only through the functions below.
do $$
declare t text;
begin
  foreach t in array array['staff', 'staff_salaries', 'staff_days', 'staff_payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant all on public.%I to service_role', t);
    end if;
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
  end loop;
end $$;
create policy staff_select on public.staff for select to authenticated
  using (business_id = public.my_business_id() and public.is_member());
create policy staff_salaries_select on public.staff_salaries for select to authenticated
  using (exists (select 1 from public.staff s where s.id = staff_id));
create policy staff_days_select on public.staff_days for select to authenticated
  using (exists (select 1 from public.staff s where s.id = staff_id));
create policy staff_payments_select on public.staff_payments for select to authenticated
  using (exists (select 1 from public.staff s where s.id = staff_id));

-- ---------------------------------------------------------------------------
-- Calculations
-- ---------------------------------------------------------------------------
create or replace function public.staff_salary_for(p_staff uuid, p_month date)
returns numeric language sql stable set search_path = public as $$
  select coalesce(
    (select amount from staff_salaries where staff_id = p_staff and from_month <= p_month order by from_month desc limit 1),
    (select amount from staff_salaries where staff_id = p_staff order by from_month limit 1),
    0)
$$;

-- One month for one person, counting days up to p_asof (today for the running month)
create or replace function public.staff_calc(p_staff uuid, p_month date, p_asof date)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  s        staff%rowtype;
  v_first  date := date_trunc('month', p_month)::date;
  v_last   date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_dim    int;
  v_start  date;
  v_end    date;
  v_count  int := 0;
  v_off    numeric := 0;
  v_half   numeric := 0;
  v_abs    numeric := 0;
  v_units  numeric;
  v_lwp    numeric;
  v_salary numeric;
begin
  select * into s from staff where id = p_staff;
  v_dim := v_last - v_first + 1;
  v_salary := staff_salary_for(p_staff, v_first);
  v_start := greatest(v_first, s.join_date);
  v_end := least(v_last, p_asof, coalesce(s.left_date, v_last));
  if v_end >= v_start then
    v_count := v_end - v_start + 1;
    select count(*) filter (where status = 'off'), count(*) filter (where status = 'half'),
           count(*) filter (where status = 'absent')
      into v_off, v_half, v_abs
      from staff_days where staff_id = p_staff and day between v_start and v_end;
  end if;
  v_units := v_off + v_abs + 0.5 * v_half;
  v_lwp := greatest(0, v_units - s.paid_leaves);
  return jsonb_build_object(
    'salary', v_salary, 'days_in_month', v_dim, 'per_day', round(v_salary / v_dim, 2),
    'days_counted', v_count, 'off', v_off, 'half', v_half, 'absent', v_abs,
    'leave_total', v_units, 'allowed', s.paid_leaves, 'lwp', v_lwp,
    'deduction', round(v_lwp * round(v_salary / v_dim, 2), 2),
    'earned', round(greatest(0, v_count - v_lwp) * v_salary / v_dim),
    'month_complete', p_asof >= v_last or (s.left_date is not null and s.left_date <= p_asof));
end $$;

-- Everything the Staff screen needs for one month, per person
create or replace function public.staff_month(p_month date, p_today date)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_first  date := date_trunc('month', p_month)::date;
  v_next   date := (date_trunc('month', p_month) + interval '1 month')::date;
  r        record;
  m        date;
  v_calc   jsonb;
  v_prior  numeric;
  v_before numeric;
  v_adv    numeric;
  v_sal    numeric;
  v_rem    numeric;
  v_out    jsonb := '[]'::jsonb;
begin
  for r in select * from staff where join_date < v_next order by lower(name) loop
    v_calc := staff_calc(r.id, v_first, p_today);
    v_prior := 0;
    m := date_trunc('month', r.join_date)::date;
    while m < v_first loop
      v_prior := v_prior + (staff_calc(r.id, m, p_today)->>'earned')::numeric;
      m := (m + interval '1 month')::date;
    end loop;
    select coalesce(sum(amount), 0) into v_before from staff_payments
     where staff_id = r.id and status = 'active' and pay_date < v_first;
    select coalesce(sum(amount) filter (where kind = 'advance'), 0), coalesce(sum(amount) filter (where kind = 'salary'), 0)
      into v_adv, v_sal from staff_payments
     where staff_id = r.id and status = 'active' and pay_date >= v_first and pay_date < v_next;
    v_rem := (v_prior - v_before) + (v_calc->>'earned')::numeric - v_adv - v_sal;
    -- people who left earlier only show while something is still owed either way
    continue when r.left_date is not null and r.left_date < v_first and v_rem = 0;
    v_out := v_out || jsonb_build_object(
      'id', r.id, 'name', r.name, 'phone', r.phone, 'paid_leaves', r.paid_leaves,
      'join_date', r.join_date, 'left_date', r.left_date,
      'calc', v_calc, 'carried', v_prior - v_before, 'advances', v_adv, 'salary_paid', v_sal, 'remaining', v_rem,
      'days', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'status', status) order by day)
                          from staff_days where staff_id = r.id and day >= v_first and day < v_next), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'pay_date', pay_date, 'amount', amount,
                                                                'kind', kind, 'note', note) order by pay_date, created_at)
                              from staff_payments where staff_id = r.id and status = 'active'
                               and pay_date >= v_first and pay_date < v_next), '[]'::jsonb));
  end loop;
  return v_out;
end $$;

-- ---------------------------------------------------------------------------
-- Changes (both partners)
-- ---------------------------------------------------------------------------
create or replace function public.staff_check(p_staff uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'Your login is not approved yet' using errcode = '42501'; end if;
  if p_staff is not null and not exists (select 1 from staff where id = p_staff and business_id = public.my_business_id()) then
    raise exception 'Staff member not found';
  end if;
end $$;

-- Add or edit a person. The salary applies from p_salary_from's month onward.
create or replace function public.staff_save(p_id uuid, p_name text, p_phone text, p_salary numeric,
  p_salary_from date, p_paid_leaves numeric, p_join date, p_left date)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_new  boolean := not exists (select 1 from staff where id = p_id);
  v_from date;
begin
  perform staff_check(case when v_new then null else p_id end);
  if coalesce(btrim(p_name), '') = '' then raise exception 'Enter a name'; end if;
  if p_salary is null or p_salary < 0 then raise exception 'Enter the monthly salary'; end if;
  if p_join is null then raise exception 'Enter the joining date'; end if;
  if v_new then
    insert into staff(id, business_id, name, phone, paid_leaves, join_date, left_date)
    values (p_id, my_business_id(), btrim(p_name), nullif(btrim(p_phone), ''), coalesce(p_paid_leaves, 2), p_join, p_left);
    v_from := date_trunc('month', p_join)::date;
  else
    update staff set name = btrim(p_name), phone = nullif(btrim(p_phone), ''), paid_leaves = coalesce(p_paid_leaves, 2),
                     join_date = p_join, left_date = p_left
     where id = p_id;
    v_from := date_trunc('month', coalesce(p_salary_from, current_date))::date;
  end if;
  if v_new or staff_salary_for(p_id, v_from) is distinct from p_salary then
    delete from staff_salaries where staff_id = p_id and from_month > v_from;
    insert into staff_salaries(staff_id, from_month, amount) values (p_id, v_from, p_salary)
    on conflict (staff_id, from_month) do update set amount = excluded.amount;
  end if;
  return p_id;
end $$;

-- Mark one day or a range (e.g. a week of leave). p_status: present | off | half | absent
create or replace function public.staff_set_days(p_staff uuid, p_from date, p_to date, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform staff_check(p_staff);
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Check the dates'; end if;
  if p_to - p_from > 92 then raise exception 'Pick at most 3 months at a time'; end if;
  if p_status = 'present' then
    delete from staff_days where staff_id = p_staff and day between p_from and p_to;
  elsif p_status in ('off', 'half', 'absent') then
    insert into staff_days(staff_id, day, status)
    select p_staff, d::date, p_status from generate_series(p_from, p_to, interval '1 day') d
    on conflict (staff_id, day) do update set status = excluded.status, updated_at = now(), updated_by = auth.uid();
  else
    raise exception 'Unknown status %', p_status;
  end if;
end $$;

-- Give an advance or pay salary. p_id comes from the phone so a double tap can't pay twice.
create or replace function public.staff_pay(p_id uuid, p_staff uuid, p_date date, p_amount numeric, p_kind text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  perform staff_check(p_staff);
  if exists (select 1 from staff_payments where id = p_id) then return p_id; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount above 0'; end if;
  if p_kind not in ('advance', 'salary') then raise exception 'Unknown payment type'; end if;
  insert into staff_payments(id, staff_id, pay_date, amount, kind, note)
  values (p_id, p_staff, coalesce(p_date, current_date), round(p_amount, 2), p_kind, nullif(left(btrim(p_note), 200), ''));
  return p_id;
end $$;

create or replace function public.staff_void_payment(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_staff uuid;
begin
  select staff_id into v_staff from staff_payments where id = p_id;
  perform staff_check(coalesce(v_staff, '00000000-0000-0000-0000-000000000000'));
  update staff_payments set status = 'void' where id = p_id;
end $$;

revoke execute on function public.staff_salary_for(uuid, date), public.staff_calc(uuid, date, date),
  public.staff_month(date, date), public.staff_check(uuid),
  public.staff_save(uuid, text, text, numeric, date, numeric, date, date),
  public.staff_set_days(uuid, date, date, text), public.staff_pay(uuid, uuid, date, numeric, text, text),
  public.staff_void_payment(uuid) from public, anon;
grant execute on function public.staff_salary_for(uuid, date), public.staff_calc(uuid, date, date),
  public.staff_month(date, date), public.staff_check(uuid),
  public.staff_save(uuid, text, text, numeric, date, numeric, date, date),
  public.staff_set_days(uuid, date, date, text), public.staff_pay(uuid, uuid, date, numeric, text, text),
  public.staff_void_payment(uuid) to authenticated;
