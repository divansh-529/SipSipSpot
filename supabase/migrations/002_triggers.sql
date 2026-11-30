-- Sip Sip Spot: helpers, validation, audit and stock triggers

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.my_business_id()
returns uuid language sql stable security definer set search_path = public as $$
  select business_id from public.profiles where id = auth.uid()
$$;

-- "system" flag: lets trusted triggers / RPCs update records without a
-- user-supplied reason. Only settable inside the database (set_config is not
-- exposed through the API).
create or replace function public.is_system_update()
returns boolean language sql stable as $$
  select coalesce(current_setting('app.system_update', true), 'off') = 'on'
$$;

create or replace function public.set_system_update(p_on boolean)
returns void language sql as $$
  select set_config('app.system_update', case when p_on then 'on' else 'off' end, true)
$$;
revoke execute on function public.set_system_update(boolean) from public, anon, authenticated;

-- Conversion factor from unit p_from to unit p_to (controlled conversions only)
create or replace function public.unit_factor(p_from text, p_to text)
returns numeric language plpgsql immutable as $$
begin
  if p_from = p_to then return 1; end if;
  if p_from = 'kg' and p_to = 'g'  then return 1000; end if;
  if p_from = 'g'  and p_to = 'kg' then return 0.001; end if;
  if p_from = 'l'  and p_to = 'ml' then return 1000; end if;
  if p_from = 'ml' and p_to = 'l'  then return 0.001; end if;
  raise exception 'Cannot convert % to %', p_from, p_to using errcode = '22023';
end $$;

-- ---------------------------------------------------------------------------
-- Generic guard + audit trigger
--   TG_ARGV[0] = 'strict' -> updates need a reason (edit_reason), except
--                            system updates. Use for money / stock records.
--   TG_ARGV[0] = 'loose'  -> updates are logged, reason optional.
-- On insert: stamps created_by / business_id and logs.
-- On update: protects identity columns, stamps updated_*, logs old/new,
--            then clears edit_reason so every edit needs a fresh reason.
-- ---------------------------------------------------------------------------
create or replace function public.guard_and_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_mode   text := coalesce(TG_ARGV[0], 'loose');
  v_uid    uuid := auth.uid();
  v_old    jsonb;
  v_new    jsonb;
  v_action text;
  v_reason text;
begin
  if TG_OP = 'DELETE' then
    raise exception 'Records in % cannot be deleted. Void them instead.', TG_TABLE_NAME
      using errcode = '42501';
  end if;

  if TG_OP = 'INSERT' then
    new.created_by := coalesce(v_uid, new.created_by);
    new.created_at := now();
    v_new := to_jsonb(new);
    if TG_TABLE_NAME <> 'businesses' and (v_new->>'business_id') is null then
      raise exception 'business_id is required';
    end if;
    insert into audit_logs(business_id, table_name, record_id, action, new_data, changed_by)
    values (case when TG_TABLE_NAME = 'businesses' then new.id else (v_new->>'business_id')::uuid end,
            TG_TABLE_NAME, new.id, 'insert', v_new - 'edit_reason', v_uid);
    return new;
  end if;

  -- UPDATE
  new.id := old.id;
  new.created_at := old.created_at;
  new.created_by := old.created_by;
  if TG_TABLE_NAME <> 'businesses' then
    if (to_jsonb(new)->>'business_id') is distinct from (to_jsonb(old)->>'business_id') then
      raise exception 'business_id cannot be changed';
    end if;
  end if;

  v_old := to_jsonb(old);
  v_new := to_jsonb(new);
  v_reason := nullif(btrim(coalesce(v_new->>'edit_reason', '')), '');

  if (v_old ? 'status') and v_old->>'status' = 'void' and not is_system_update() then
    raise exception 'This record is void and cannot be changed' using errcode = '42501';
  end if;

  if (v_new ? 'status') and v_new->>'status' = 'void' and v_old->>'status' <> 'void' then
    v_action := 'void';
    if nullif(btrim(coalesce(v_new->>'void_reason', '')), '') is null then
      raise exception 'A reason is required to void a record' using errcode = '23514';
    end if;
    v_reason := coalesce(v_reason, v_new->>'void_reason');
  else
    v_action := 'update';
  end if;

  if v_mode = 'strict' and v_reason is null and not is_system_update() then
    raise exception 'A reason is required to correct this record' using errcode = '23514';
  end if;

  -- nothing actually changed (apart from bookkeeping) -> skip log
  if (v_old - array['updated_at','updated_by','edit_reason']) =
     (v_new - array['updated_at','updated_by','edit_reason']) then
    new.edit_reason := null;
    return new;
  end if;

  new.updated_at := now();
  new.updated_by := coalesce(v_uid, old.updated_by);
  new.edit_reason := null;

  insert into audit_logs(business_id, table_name, record_id, action, old_data, new_data, reason, changed_by)
  values (case when TG_TABLE_NAME = 'businesses' then new.id else (v_new->>'business_id')::uuid end,
          TG_TABLE_NAME, new.id, v_action,
          v_old - 'edit_reason', to_jsonb(new) - 'edit_reason',
          case when is_system_update() and v_reason is null then 'system' else v_reason end,
          v_uid);
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Sales validation: payment split must match net, methods must belong to business
-- ---------------------------------------------------------------------------
create or replace function public.validate_sale()
returns trigger language plpgsql set search_path = public as $$
declare
  v_sum   numeric(12,2) := 0;
  v_el    jsonb;
  v_net   numeric(12,2) := new.gross - new.discount - new.refund;
begin
  if jsonb_typeof(new.payments) <> 'array' then
    raise exception 'payments must be a list';
  end if;
  for v_el in select * from jsonb_array_elements(new.payments) loop
    if (v_el->>'amount')::numeric < 0 then
      raise exception 'Payment amounts cannot be negative' using errcode = '23514';
    end if;
    if not exists (select 1 from payment_methods
                   where id = (v_el->>'method_id')::uuid and business_id = new.business_id) then
      raise exception 'Unknown payment method' using errcode = '23503';
    end if;
    v_sum := v_sum + (v_el->>'amount')::numeric(12,2);
  end loop;
  if v_sum <> v_net then
    raise exception 'Payment split (₹%) must equal net sales (₹%)', v_sum, v_net using errcode = '23514';
  end if;
  return new;
end $$;

create trigger a_validate_sale before insert or update on public.sales
  for each row execute function public.validate_sale();

-- ---------------------------------------------------------------------------
-- Stock movements: compute base qty + cost, keep item quantity in sync
-- ---------------------------------------------------------------------------
create or replace function public.stock_movement_before()
returns trigger language plpgsql set search_path = public as $$
declare
  v_item inventory_items%rowtype;
  v_qty  numeric;
begin
  if TG_OP = 'UPDATE' then
    -- only status/void/notes may change; quantities are immutable (void + re-enter instead)
    if new.quantity <> old.quantity or new.unit <> old.unit or new.type <> old.type
       or new.inventory_item_id <> old.inventory_item_id
       or new.qty_base <> old.qty_base or new.cost_per_base <> old.cost_per_base then
      raise exception 'Stock movements cannot be edited. Void it and record a new one.' using errcode = '42501';
    end if;
    if old.status = 'active' and new.status = 'void' and old.purchase_id is not null
       and not is_system_update() then
      raise exception 'This stock came from a purchase. Void the purchase instead.' using errcode = '42501';
    end if;
    return new;
  end if;

  select * into v_item from inventory_items
   where id = new.inventory_item_id and business_id = new.business_id
   for update;
  if not found then raise exception 'Unknown inventory item' using errcode = '23503'; end if;

  if new.type <> 'adjustment' and new.quantity < 0 then
    raise exception 'Quantity must be positive' using errcode = '23514';
  end if;
  if new.type = 'adjustment' and nullif(btrim(coalesce(new.reason,'')), '') is null then
    raise exception 'A reason is required for a stock adjustment' using errcode = '23514';
  end if;

  v_qty := new.quantity * unit_factor(new.unit, v_item.base_unit);
  new.qty_base := case when new.type in ('in') then v_qty
                       when new.type = 'adjustment' then v_qty
                       else -v_qty end;

  if new.type = 'in' then
    new.cost_per_base := coalesce(new.unit_rate, 0) / unit_factor(new.unit, v_item.base_unit);
  else
    new.cost_per_base := v_item.avg_cost;
  end if;
  return new;
end $$;

create or replace function public.stock_movement_after()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_item inventory_items%rowtype;
  v_prev text := coalesce(current_setting('app.system_update', true), 'off');
begin
  perform set_config('app.system_update', 'on', true);
  if TG_OP = 'INSERT' and new.status = 'active' then
    select * into v_item from inventory_items where id = new.inventory_item_id for update;
    update inventory_items
       set current_qty = v_item.current_qty + new.qty_base,
           avg_cost = case
             when new.type = 'in' and v_item.current_qty > 0 then
               round((v_item.current_qty * v_item.avg_cost + new.qty_base * new.cost_per_base)
                     / (v_item.current_qty + new.qty_base), 4)
             when new.type = 'in' then new.cost_per_base
             else v_item.avg_cost end
     where id = new.inventory_item_id;
  elsif TG_OP = 'UPDATE' and old.status = 'active' and new.status = 'void' then
    update inventory_items set current_qty = current_qty - old.qty_base
     where id = old.inventory_item_id;
  end if;
  perform set_config('app.system_update', v_prev, true);
  return null;
end $$;

create trigger a_stock_movement_before before insert or update on public.stock_movements
  for each row execute function public.stock_movement_before();
create trigger stock_movement_after after insert or update on public.stock_movements
  for each row execute function public.stock_movement_after();

-- inventory_items.current_qty / avg_cost are only changed by the trigger above
create or replace function public.inventory_item_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if TG_OP = 'INSERT' then
    new.current_qty := 0;
    new.avg_cost := 0;
  elsif not is_system_update() and
        (new.current_qty <> old.current_qty or new.avg_cost <> old.avg_cost) then
    raise exception 'Stock quantity changes must be recorded as stock movements' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger a_inventory_item_guard before insert or update on public.inventory_items
  for each row execute function public.inventory_item_guard();

-- ---------------------------------------------------------------------------
-- Purchases: maintain subtotal from items and amount_paid from payments
-- ---------------------------------------------------------------------------
create or replace function public.purchase_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if TG_OP = 'INSERT' then
    new.subtotal := 0;
    new.amount_paid := 0;
    if new.status = 'confirmed' then
      raise exception 'Create the purchase as draft, then confirm it' using errcode = '23514';
    end if;
    return new;
  end if;
  if not is_system_update() then
    if new.subtotal <> old.subtotal or new.amount_paid <> old.amount_paid then
      raise exception 'Purchase totals are calculated automatically' using errcode = '42501';
    end if;
    if new.status <> old.status then
      raise exception 'Use confirm/void actions to change purchase status' using errcode = '42501';
    end if;
    if old.status = 'confirmed' and (new.charges <> old.charges or new.supplier_id <> old.supplier_id) then
      raise exception 'Confirmed purchase amounts cannot be edited. Void and re-enter it.' using errcode = '42501';
    end if;
  end if;
  if new.amount_paid > new.subtotal + new.charges then
    raise exception 'Payments (₹%) exceed purchase total (₹%)', new.amount_paid, new.subtotal + new.charges
      using errcode = '23514';
  end if;
  return new;
end $$;
create trigger a_purchase_guard before insert or update on public.purchases
  for each row execute function public.purchase_guard();

create or replace function public.purchase_item_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_p purchases%rowtype;
begin
  if TG_OP = 'DELETE' then
    raise exception 'Purchase lines cannot be deleted' using errcode = '42501';
  end if;
  if TG_OP = 'UPDATE' then
    raise exception 'Purchase lines cannot be edited. Void the purchase and re-enter it.' using errcode = '42501';
  end if;
  select * into v_p from purchases where id = new.purchase_id and business_id = new.business_id;
  if not found then raise exception 'Unknown purchase' using errcode = '23503'; end if;
  if v_p.status <> 'draft' then
    raise exception 'Lines can only be added to a draft purchase' using errcode = '42501';
  end if;
  new.created_by := coalesce(auth.uid(), new.created_by);
  -- validate unit compatibility with the item
  perform unit_factor(new.unit, (select base_unit from inventory_items
                                 where id = new.inventory_item_id and business_id = new.business_id));
  return new;
end $$;
create trigger a_purchase_item_guard before insert or update or delete on public.purchase_items
  for each row execute function public.purchase_item_guard();

create or replace function public.purchase_item_after()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_prev text := coalesce(current_setting('app.system_update', true), 'off');
begin
  perform set_config('app.system_update', 'on', true);
  update purchases
     set subtotal = (select coalesce(sum(line_total), 0) from purchase_items where purchase_id = new.purchase_id)
   where id = new.purchase_id;
  perform set_config('app.system_update', v_prev, true);
  return null;
end $$;
create trigger purchase_item_after after insert on public.purchase_items
  for each row execute function public.purchase_item_after();

create or replace function public.supplier_payment_before()
returns trigger language plpgsql set search_path = public as $$
declare
  v_p purchases%rowtype;
begin
  if TG_OP = 'INSERT' then
    select * into v_p from purchases where id = new.purchase_id and business_id = new.business_id;
    if not found then raise exception 'Unknown purchase' using errcode = '23503'; end if;
    if v_p.status <> 'confirmed' then
      raise exception 'Payments can only be recorded against a confirmed purchase' using errcode = '23514';
    end if;
    new.supplier_id := v_p.supplier_id;
  elsif new.amount <> old.amount or new.purchase_id <> old.purchase_id then
    raise exception 'Payment amount cannot be edited. Void it and record a new one.' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.supplier_payment_after()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_prev text := coalesce(current_setting('app.system_update', true), 'off');
begin
  perform set_config('app.system_update', 'on', true);
  update purchases
     set amount_paid = (select coalesce(sum(amount), 0) from supplier_payments
                         where purchase_id = new.purchase_id and status = 'active')
   where id = new.purchase_id;
  perform set_config('app.system_update', v_prev, true);
  return null;
end $$;

create trigger a_supplier_payment_before before insert or update on public.supplier_payments
  for each row execute function public.supplier_payment_before();
create trigger supplier_payment_after after insert or update on public.supplier_payments
  for each row execute function public.supplier_payment_after();

-- ---------------------------------------------------------------------------
-- Attach guard/audit triggers (named zz_ so they run after validation triggers)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['sales','expenses','purchases','supplier_payments','stock_movements','partner_transactions'] loop
    execute format('create trigger zz_audit before insert or update or delete on public.%I
                    for each row execute function public.guard_and_audit(''strict'')', t);
  end loop;
  foreach t in array array['businesses','payment_methods','expense_categories','suppliers','inventory_items','documents'] loop
    execute format('create trigger zz_audit before insert or update or delete on public.%I
                    for each row execute function public.guard_and_audit(''loose'')', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- New auth user -> partner profile in the (single) business
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_business uuid;
begin
  select id into v_business from businesses order by created_at limit 1;
  if v_business is null then
    return new;  -- run seed.sql first; profile can be created later by re-running seed
  end if;
  insert into profiles(id, business_id, full_name, email)
  values (new.id, v_business,
          coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
          new.email)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
