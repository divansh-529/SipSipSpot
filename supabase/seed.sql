-- Sip Sip Spot: initial data. Safe to run more than once.
-- Run AFTER the four migrations. Then invite the two partners in
-- Supabase Dashboard -> Authentication -> Users -> Invite user.

do $$
declare
  v_biz uuid;
begin
  select id into v_biz from public.businesses order by created_at limit 1;
  if v_biz is null then
    insert into public.businesses(name, opening_cash, opening_date)
    values ('Sip Sip Spot', 0, current_date)
    returning id into v_biz;
  end if;

  insert into public.payment_methods(business_id, name, kind, sort_order) values
    (v_biz, 'Cash', 'cash', 1),
    (v_biz, 'UPI', 'online', 2),
    (v_biz, 'Card', 'online', 3),
    (v_biz, 'Bank transfer', 'online', 4),
    (v_biz, 'Other', 'other', 5)
  on conflict (business_id, name) do nothing;

  insert into public.expense_categories(business_id, name, sort_order)
  select v_biz, c.name, c.ord
    from unnest(array['Ingredients','Dairy','Vegetables','Packaging','Cleaning','Utilities','Rent',
                      'Salaries','Maintenance','Transport','Marketing','Miscellaneous'])
         with ordinality as c(name, ord)
  on conflict (business_id, name) do nothing;

  -- Users created before the business existed get their profile now
  insert into public.profiles(id, business_id, full_name, email)
  select u.id, v_biz, coalesce(u.raw_user_meta_data->>'full_name', split_part(u.email, '@', 1)), u.email
    from auth.users u
   where not exists (select 1 from public.profiles p where p.id = u.id);
end $$;
