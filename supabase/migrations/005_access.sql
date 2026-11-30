-- Sip Sip Spot: per-user function access controlled by a developer account.
--
-- profiles.role         'developer' (sees everything + manages access) or 'user'
-- profiles.active       a new login can do nothing until the developer approves it
-- profiles.permissions  functions this user may use:
--   sales, expenses, purchases, inventory, partners, documents, reports, activity, settings
--
-- Rules are enforced here (Row Level Security), not only by hiding screens.
-- Make your developer account (run once in the SQL editor after signing up):
--   select public.make_developer('developer@email.com');

alter table public.profiles drop constraint if exists profiles_role_check;
update public.profiles set role = 'user' where role not in ('developer', 'user');
alter table public.profiles alter column role set default 'user';
alter table public.profiles add constraint profiles_role_check check (role in ('developer', 'user'));
alter table public.profiles add column if not exists active boolean not null default false;
alter table public.profiles add column if not exists permissions text[] not null default '{}';

create or replace function public.is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select active or role = 'developer' from profiles where id = auth.uid()), false)
$$;

-- can('sales') etc. The developer can do everything.
create or replace function public.can(p_perm text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'developer' or (active and p_perm = any(permissions))
                     from profiles where id = auth.uid()), false)
$$;

create or replace function public.can_any(p_perms text[])
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'developer' or (active and permissions && p_perms)
                     from profiles where id = auth.uid()), false)
$$;

-- Developer only: approve a login and choose its functions
create or replace function public.set_user_access(p_user uuid, p_active boolean, p_permissions text[])
returns void language plpgsql security definer set search_path = public as $$
declare
  v_me profiles%rowtype;
  v_bad text;
begin
  select * into v_me from profiles where id = auth.uid();
  if v_me.role is distinct from 'developer' then
    raise exception 'Only the developer can change access' using errcode = '42501';
  end if;
  select x into v_bad from unnest(p_permissions) x
   where x not in ('sales','expenses','purchases','inventory','partners','documents','reports','activity','settings') limit 1;
  if v_bad is not null then raise exception 'Unknown function: %', v_bad; end if;
  update profiles set active = p_active, permissions = coalesce(p_permissions, '{}')
   where id = p_user and business_id = v_me.business_id and role <> 'developer';
  if not found then raise exception 'User not found (or is the developer)'; end if;
  insert into audit_logs(business_id, table_name, record_id, action, new_data, reason, changed_by)
  values (v_me.business_id, 'profiles', p_user, 'update',
          jsonb_build_object('active', p_active, 'permissions', p_permissions), 'Access changed by developer', auth.uid());
end $$;

-- Run by the project owner in the SQL editor (not callable from the app)
create or replace function public.make_developer(p_email text)
returns text language plpgsql security definer set search_path = public as $$
begin
  update profiles set role = 'developer', active = true where lower(email) = lower(p_email);
  if not found then return 'No login with that email yet: sign up in the app first, then run this again.'; end if;
  return 'Done: ' || p_email || ' is now the developer.';
end $$;

revoke execute on function public.make_developer(text) from public, anon, authenticated;
revoke execute on function public.set_user_access(uuid, boolean, text[]) from public, anon;
grant execute on function public.set_user_access(uuid, boolean, text[]) to authenticated;
grant execute on function public.can(text), public.can_any(text[]), public.is_member() to authenticated;

-- New sign-ups: inactive, no functions, until the developer approves them
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_business uuid;
begin
  select id into v_business from businesses order by created_at limit 1;
  if v_business is null then return new; end if;
  insert into profiles(id, business_id, full_name, email, role, active, permissions)
  values (new.id, v_business,
          coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), split_part(new.email, '@', 1)),
          new.email, 'user', false, '{}')
  on conflict (id) do nothing;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Replace the "same business" policies with per-function policies.
-- 'reports' gives read-only access to all numbers.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in select schemaname, tablename, policyname from pg_policies
            where schemaname = 'public' loop
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

create or replace function public.mk_policies(p_table text, p_read text[], p_write text[])
returns void language plpgsql as $$
begin
  execute format('create policy %I on public.%I for select to authenticated using (business_id = public.my_business_id() and public.can_any(%L))',
                 p_table || '_select', p_table, p_read);
  if p_write is not null then
    execute format('create policy %I on public.%I for insert to authenticated with check (business_id = public.my_business_id() and public.can_any(%L))',
                   p_table || '_insert', p_table, p_write);
    execute format('create policy %I on public.%I for update to authenticated using (business_id = public.my_business_id() and public.can_any(%L)) with check (business_id = public.my_business_id())',
                   p_table || '_update', p_table, p_write);
  end if;
end $$;

select public.mk_policies('sales',                array['sales','reports'],                       array['sales']);
select public.mk_policies('expenses',             array['expenses','reports'],                    array['expenses']);
select public.mk_policies('suppliers',            array['purchases','inventory','reports'],       array['purchases']);
select public.mk_policies('inventory_items',      array['inventory','purchases','reports'],       array['inventory','purchases']);
select public.mk_policies('purchases',            array['purchases','reports'],                   array['purchases']);
select public.mk_policies('purchase_items',       array['purchases','reports'],                   array['purchases']);
select public.mk_policies('supplier_payments',    array['purchases','reports'],                   array['purchases']);
select public.mk_policies('stock_movements',      array['inventory','purchases','reports'],       array['inventory']);
select public.mk_policies('partner_transactions', array['partners','reports'],                    array['partners']);
select public.mk_policies('documents',            array['documents','expenses','purchases','reports'], array['documents','expenses','purchases']);
drop function public.mk_policies(text, text[], text[]);

-- Lookups every approved user needs for forms
create policy payment_methods_select on public.payment_methods for select to authenticated
  using (business_id = public.my_business_id() and public.is_member());
create policy payment_methods_insert on public.payment_methods for insert to authenticated
  with check (business_id = public.my_business_id() and public.can('settings'));
create policy payment_methods_update on public.payment_methods for update to authenticated
  using (business_id = public.my_business_id() and public.can('settings')) with check (business_id = public.my_business_id());
create policy expense_categories_select on public.expense_categories for select to authenticated
  using (business_id = public.my_business_id() and public.is_member());
create policy expense_categories_insert on public.expense_categories for insert to authenticated
  with check (business_id = public.my_business_id() and public.can('settings'));
create policy expense_categories_update on public.expense_categories for update to authenticated
  using (business_id = public.my_business_id() and public.can('settings')) with check (business_id = public.my_business_id());

create policy businesses_select on public.businesses for select to authenticated
  using (id = public.my_business_id());
create policy businesses_update on public.businesses for update to authenticated
  using (id = public.my_business_id() and public.can('settings')) with check (id = public.my_business_id());

-- Everyone in the café can see names (for "paid by" lists); a user sees their own row even before approval
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or (business_id = public.my_business_id() and public.is_member()));
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy audit_select on public.audit_logs for select to authenticated
  using (business_id = public.my_business_id() and public.can('activity'));

-- Storage: bills can be uploaded/opened by whoever can use documents, expenses or purchases
drop policy if exists "documents_read_own_business" on storage.objects;
drop policy if exists "documents_upload_own_business" on storage.objects;
create policy "documents_read_own_business" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = public.my_business_id()::text
         and public.can_any(array['documents','expenses','purchases','reports']));
create policy "documents_upload_own_business" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = public.my_business_id()::text
              and public.can_any(array['documents','expenses','purchases']));

-- ---------------------------------------------------------------------------
-- Purchase actions run with elevated rights, so they check the permission themselves
-- ---------------------------------------------------------------------------
create or replace function public.require(p_perm text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can(p_perm) then
    raise exception 'You do not have access to %', p_perm using errcode = '42501';
  end if;
end $$;

do $$
declare
  f text;
begin
  -- prepend a permission check to the three purchase RPCs
  foreach f in array array['confirm_purchase(uuid)', 'create_purchase(jsonb)', 'void_purchase(uuid, text)'] loop
    execute format('alter function public.%s rename to %s', f, split_part(f, '(', 1) || '_impl');
  end loop;
end $$;

create or replace function public.confirm_purchase(p_purchase_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin perform require('purchases'); perform confirm_purchase_impl(p_purchase_id); end $$;
create or replace function public.create_purchase(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
begin perform require('purchases'); return create_purchase_impl(p); end $$;
create or replace function public.void_purchase(p_purchase_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin perform require('purchases'); perform void_purchase_impl(p_purchase_id, p_reason); end $$;

revoke execute on function public.confirm_purchase_impl(uuid), public.create_purchase_impl(jsonb),
  public.void_purchase_impl(uuid, text) from public, anon, authenticated;
revoke execute on function public.confirm_purchase(uuid), public.create_purchase(jsonb), public.void_purchase(uuid, text) from public, anon;
grant execute on function public.confirm_purchase(uuid), public.create_purchase(jsonb), public.void_purchase(uuid, text) to authenticated;

-- Partner balances: only real people, not the developer account
create or replace function public.partner_balances()
returns table(partner_id uuid, full_name text, capital numeric, withdrawals numeric,
              paid_on_behalf numeric, reimbursed numeric, reimbursable numeric)
language sql stable security invoker set search_path = public as $$
  with pt as (
    select partner_id,
           sum(amount) filter (where type='capital') capital,
           sum(amount) filter (where type='withdrawal') withdrawals,
           sum(amount) filter (where type='paid_on_behalf') pob,
           sum(amount) filter (where type='reimbursement') reimb
      from partner_transactions where status='active' group by partner_id),
  ex as (select paid_by pid, sum(amount) v from expenses
          where status='active' and paid_from='partner_personal' group by paid_by),
  sp as (select paid_by pid, sum(amount) v from supplier_payments
          where status='active' and paid_from='partner_personal' group by paid_by)
  select p.id, p.full_name,
         coalesce(pt.capital,0), coalesce(pt.withdrawals,0),
         coalesce(pt.pob,0) + coalesce(ex.v,0) + coalesce(sp.v,0),
         coalesce(pt.reimb,0),
         coalesce(pt.pob,0) + coalesce(ex.v,0) + coalesce(sp.v,0) - coalesce(pt.reimb,0)
    from profiles p
    left join pt on pt.partner_id = p.id
    left join ex on ex.pid = p.id
    left join sp on sp.pid = p.id
   where p.role <> 'developer' and (p.active or pt.partner_id is not null)
   order by p.full_name
$$;
