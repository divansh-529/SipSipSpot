-- Sip Sip Spot: investments (buying the café, equipment, renovation, deposits...).
-- Paste into Supabase -> SQL Editor -> Run. Safe to run more than once.
--
-- Who paid:  partner (one person) | both (split equally) | cafe (café money)
-- State:     paid | due  (e.g. the part still owed to the previous owner)

create table if not exists public.investments (
  id           uuid primary key,
  business_id  uuid not null references public.businesses(id),
  inv_date     date not null,
  title        text not null check (length(btrim(title)) between 1 and 120),
  category     text not null check (category in ('purchase', 'equipment', 'renovation', 'deposit', 'other')),
  amount       numeric(12,2) not null check (amount > 0),
  source       text not null check (source in ('partner', 'both', 'cafe')),
  partner_id   uuid references public.profiles(id),
  state        text not null default 'paid' check (state in ('paid', 'due')),
  paid_on      date,
  note         text check (note is null or length(note) <= 500),
  status       text not null default 'active' check (status in ('active', 'void')),
  created_at   timestamptz not null default now(),
  created_by   uuid default auth.uid(),
  updated_at   timestamptz,
  updated_by   uuid,
  check (source <> 'partner' or partner_id is not null)
);
create index if not exists investments_biz_date on public.investments(business_id, inv_date desc);

alter table public.investments enable row level security;
revoke all on public.investments from anon, authenticated;
grant select on public.investments to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on public.investments to service_role;
  end if;
end $$;
drop policy if exists investments_select on public.investments;
create policy investments_select on public.investments for select to authenticated
  using (business_id = public.my_business_id() and public.is_member());

-- Add or edit (p_id from the phone, so a double tap can't add twice)
create or replace function public.investment_save(p_id uuid, p_date date, p_title text, p_category text, p_amount numeric,
  p_source text, p_partner uuid, p_state text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_biz uuid := public.my_business_id();
begin
  if not public.is_member() then raise exception 'Your login is not approved yet' using errcode = '42501'; end if;
  if coalesce(btrim(p_title), '') = '' then raise exception 'Enter what the money was for'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount above 0'; end if;
  if p_date is null then raise exception 'Enter the date'; end if;
  if p_source = 'partner' and not exists (select 1 from profiles where id = p_partner and business_id = v_biz) then
    raise exception 'Choose who paid';
  end if;
  if exists (select 1 from investments where id = p_id and business_id <> v_biz) then raise exception 'Not found'; end if;

  insert into investments(id, business_id, inv_date, title, category, amount, source, partner_id, state, paid_on, note)
  values (p_id, v_biz, p_date, btrim(p_title), p_category, round(p_amount, 2), p_source,
          case when p_source = 'partner' then p_partner end, p_state,
          case when p_state = 'paid' then p_date end, nullif(btrim(p_note), ''))
  on conflict (id) do update set
    inv_date = excluded.inv_date, title = excluded.title, category = excluded.category, amount = excluded.amount,
    source = excluded.source, partner_id = excluded.partner_id, state = excluded.state,
    paid_on = case when excluded.state = 'paid' then coalesce(investments.paid_on, excluded.inv_date) end,
    note = excluded.note, updated_at = now(), updated_by = auth.uid();
  return p_id;
end $$;

-- "Still to pay" -> paid (on a date, by someone)
create or replace function public.investment_mark_paid(p_id uuid, p_paid_on date, p_source text, p_partner uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'Your login is not approved yet' using errcode = '42501'; end if;
  if p_source = 'partner' and not exists (select 1 from profiles where id = p_partner and business_id = public.my_business_id()) then
    raise exception 'Choose who paid';
  end if;
  update investments set state = 'paid', paid_on = coalesce(p_paid_on, current_date), source = p_source,
         partner_id = case when p_source = 'partner' then p_partner end, updated_at = now(), updated_by = auth.uid()
   where id = p_id and business_id = public.my_business_id() and status = 'active';
  if not found then raise exception 'Not found'; end if;
end $$;

create or replace function public.investment_void(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'Your login is not approved yet' using errcode = '42501'; end if;
  update investments set status = 'void', updated_at = now(), updated_by = auth.uid()
   where id = p_id and business_id = public.my_business_id();
end $$;

-- All active investments, newest first
create or replace function public.investment_list()
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(i) - 'business_id' - 'status' order by i.inv_date desc, i.created_at desc), '[]'::jsonb)
    from investments i where i.status = 'active'
$$;

revoke execute on function public.investment_save(uuid, date, text, text, numeric, text, uuid, text, text),
  public.investment_mark_paid(uuid, date, text, uuid), public.investment_void(uuid), public.investment_list() from public, anon;
grant execute on function public.investment_save(uuid, date, text, text, numeric, text, uuid, text, text),
  public.investment_mark_paid(uuid, date, text, uuid), public.investment_void(uuid), public.investment_list() to authenticated;
