-- Sip Sip Spot: pay a "still to pay" investment in parts.
-- Paste into Supabase -> SQL Editor -> Run. Safe to run more than once.
--
-- Paying part of a due amount: the payment is saved as its own PAID entry (linked to the
-- due one with parent_id) and the due amount goes down by that much. Paying the rest turns
-- the due entry itself into a paid one. So "total invested" and each partner's share stay right.

alter table public.investments add column if not exists parent_id uuid references public.investments(id);

-- p_id: new id from the phone (a double tap can't pay twice); p_due: the "still to pay" entry
create or replace function public.investment_pay(p_id uuid, p_due uuid, p_amount numeric, p_paid_on date,
  p_source text, p_partner uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  d investments%rowtype;
  v_amount numeric := round(p_amount, 2);
begin
  if not public.is_member() then raise exception 'Your login is not approved yet' using errcode = '42501'; end if;
  if exists (select 1 from investments where id = p_id) then return; end if;  -- already saved (retry)
  select * into d from investments
   where id = p_due and business_id = public.my_business_id() and status = 'active' for update;
  if not found then raise exception 'Not found'; end if;
  if d.state <> 'due' then raise exception 'This is already paid'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Enter an amount above 0'; end if;
  if v_amount > d.amount then raise exception 'That is more than the ₹% still to pay', regexp_replace(d.amount::text, '\.00$', ''); end if;
  if p_source = 'partner' and not exists (select 1 from profiles where id = p_partner and business_id = d.business_id) then
    raise exception 'Choose who paid';
  end if;

  if v_amount = d.amount then
    -- last payment: the remaining entry becomes paid
    update investments set state = 'paid', paid_on = coalesce(p_paid_on, current_date), source = p_source,
           partner_id = case when p_source = 'partner' then p_partner end, updated_at = now(), updated_by = auth.uid()
     where id = d.id;
  else
    insert into investments(id, business_id, inv_date, title, category, amount, source, partner_id, state, paid_on, note, parent_id)
    values (p_id, d.business_id, coalesce(p_paid_on, current_date), d.title, d.category, v_amount, p_source,
            case when p_source = 'partner' then p_partner end, 'paid', coalesce(p_paid_on, current_date), null, d.id);
    update investments set amount = amount - v_amount, updated_at = now(), updated_by = auth.uid() where id = d.id;
  end if;
end $$;

revoke execute on function public.investment_pay(uuid, uuid, numeric, date, text, uuid) from public, anon;
grant execute on function public.investment_pay(uuid, uuid, numeric, date, text, uuid) to authenticated;
