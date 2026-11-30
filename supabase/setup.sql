-- Sip Sip Spot: COMPLETE database setup. Paste this whole file into Supabase -> SQL Editor -> Run (once).
-- Generated from migrations/001-005 + seed.sql

-- ======================= migrations/001_schema.sql =======================
-- Sip Sip Spot: core schema
-- Money: numeric(12,2). Quantities: numeric(14,3). Never float.
-- Financial records are never deleted: they are voided with a reason.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Business & people
-- ---------------------------------------------------------------------------
create table public.businesses (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  opening_cash  numeric(12,2) not null default 0,
  opening_date  date not null default current_date,
  timezone      text not null default 'Asia/Kolkata',
  created_at    timestamptz not null default now(),
  created_by    uuid,
  updated_at    timestamptz,
  updated_by    uuid,
  edit_reason   text
);

create table public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  business_id  uuid not null references public.businesses(id),
  full_name    text not null,
  email        text,
  role         text not null default 'partner' check (role in ('partner','staff')),
  created_at   timestamptz not null default now()
);
create index on public.profiles(business_id);

-- ---------------------------------------------------------------------------
-- Settings: payment methods & expense categories
-- ---------------------------------------------------------------------------
create table public.payment_methods (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses(id),
  name         text not null,
  kind         text not null check (kind in ('cash','online','other')),
  sort_order   int not null default 0,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  created_by   uuid,
  updated_at   timestamptz,
  updated_by   uuid,
  edit_reason  text,
  unique (business_id, name)
);

create table public.expense_categories (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses(id),
  name         text not null,
  sort_order   int not null default 0,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  created_by   uuid,
  updated_at   timestamptz,
  updated_by   uuid,
  edit_reason  text,
  unique (business_id, name)
);

-- ---------------------------------------------------------------------------
-- Sales (daily / shift summaries with a payment-method split)
-- payments = [{"method_id": uuid, "amount": "123.00"}, ...], must sum to net
-- ---------------------------------------------------------------------------
create table public.sales (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses(id),
  sale_date          date not null default current_date,
  gross              numeric(12,2) not null check (gross >= 0),
  discount           numeric(12,2) not null default 0 check (discount >= 0),
  refund             numeric(12,2) not null default 0 check (refund >= 0),
  net                numeric(12,2) generated always as (gross - discount - refund) stored,
  order_count        int not null default 0 check (order_count >= 0),
  channel            text not null default 'dine_in',
  payments           jsonb not null default '[]'::jsonb,
  recorded_by        uuid references public.profiles(id),
  notes              text,
  status             text not null default 'active' check (status in ('active','void')),
  void_reason        text,
  client_request_id  uuid unique,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz,
  updated_by         uuid,
  edit_reason        text,
  check (gross - discount - refund >= 0)
);
create index on public.sales(business_id, sale_date);

-- ---------------------------------------------------------------------------
-- Expenses
-- paid_from: 'business' (café money) or 'partner_personal' (partner paid
-- out of pocket -> becomes reimbursable to that partner)
-- ---------------------------------------------------------------------------
create table public.expenses (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses(id),
  expense_date       date not null default current_date,
  title              text not null,
  category_id        uuid not null references public.expense_categories(id),
  amount             numeric(12,2) not null check (amount > 0),
  payment_method_id  uuid not null references public.payment_methods(id),
  paid_by            uuid references public.profiles(id),
  paid_from          text not null default 'business' check (paid_from in ('business','partner_personal')),
  vendor             text,
  notes              text,
  status             text not null default 'active' check (status in ('active','void')),
  void_reason        text,
  client_request_id  uuid unique,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz,
  updated_by         uuid,
  edit_reason        text
);
create index on public.expenses(business_id, expense_date);

-- ---------------------------------------------------------------------------
-- Suppliers, inventory, purchases
-- ---------------------------------------------------------------------------
create table public.suppliers (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses(id),
  name         text not null,
  phone        text,
  email        text,
  address      text,
  gstin        text,
  notes        text,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  created_by   uuid,
  updated_at   timestamptz,
  updated_by   uuid,
  edit_reason  text
);
create index on public.suppliers(business_id);

create table public.inventory_items (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses(id),
  name         text not null,
  category     text,
  base_unit    text not null check (base_unit in ('kg','g','l','ml','pcs')),
  current_qty  numeric(14,3) not null default 0,   -- maintained by stock_movements trigger only
  avg_cost     numeric(14,4) not null default 0,   -- per base unit, weighted average
  min_stock    numeric(14,3) not null default 0,
  supplier_id  uuid references public.suppliers(id),
  expiry_date  date,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  created_by   uuid,
  updated_at   timestamptz,
  updated_by   uuid,
  edit_reason  text,
  unique (business_id, name)
);

create table public.purchases (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses(id),
  supplier_id        uuid not null references public.suppliers(id),
  invoice_no         text,
  purchase_date      date not null default current_date,
  subtotal           numeric(12,2) not null default 0,  -- maintained from purchase_items
  charges            numeric(12,2) not null default 0 check (charges >= 0), -- taxes / delivery / other
  total              numeric(12,2) generated always as (subtotal + charges) stored,
  amount_paid        numeric(12,2) not null default 0,  -- maintained from supplier_payments
  balance_due        numeric(12,2) generated always as (subtotal + charges - amount_paid) stored,
  payment_status     text generated always as (
                       case when amount_paid >= subtotal + charges then 'paid'
                            when amount_paid > 0 then 'partial'
                            else 'unpaid' end) stored,
  status             text not null default 'draft' check (status in ('draft','confirmed','void')),
  void_reason        text,
  notes              text,
  client_request_id  uuid unique,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz,
  updated_by         uuid,
  edit_reason        text
);
create index on public.purchases(business_id, purchase_date);
create index on public.purchases(supplier_id);

create table public.purchase_items (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses(id),
  purchase_id        uuid not null references public.purchases(id),
  inventory_item_id  uuid not null references public.inventory_items(id),
  quantity           numeric(14,3) not null check (quantity > 0),
  unit               text not null check (unit in ('kg','g','l','ml','pcs')),
  unit_rate          numeric(12,2) not null check (unit_rate >= 0),
  line_total         numeric(12,2) generated always as (round(quantity * unit_rate, 2)) stored,
  created_at         timestamptz not null default now(),
  created_by         uuid
);
create index on public.purchase_items(purchase_id);

create table public.supplier_payments (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses(id),
  purchase_id        uuid not null references public.purchases(id),
  supplier_id        uuid not null references public.suppliers(id),
  payment_date       date not null default current_date,
  amount             numeric(12,2) not null check (amount > 0),
  payment_method_id  uuid not null references public.payment_methods(id),
  paid_by            uuid references public.profiles(id),
  paid_from          text not null default 'business' check (paid_from in ('business','partner_personal')),
  notes              text,
  status             text not null default 'active' check (status in ('active','void')),
  void_reason        text,
  client_request_id  uuid unique,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz,
  updated_by         uuid,
  edit_reason        text
);
create index on public.supplier_payments(business_id, payment_date);
create index on public.supplier_payments(purchase_id);

-- type: in (received), out (other issue), usage (consumed in kitchen),
--       wastage, return (returned to supplier), adjustment (signed, needs reason)
-- quantity: as entered (positive; may be negative only for adjustment)
-- qty_base: signed quantity in the item's base unit (set by trigger)
-- cost_per_base: purchase cost for 'in', current avg_cost for outflows (set by trigger)
create table public.stock_movements (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses(id),
  inventory_item_id  uuid not null references public.inventory_items(id),
  movement_date      date not null default current_date,
  type               text not null check (type in ('in','out','usage','wastage','return','adjustment')),
  quantity           numeric(14,3) not null check (quantity <> 0),
  unit               text not null check (unit in ('kg','g','l','ml','pcs')),
  unit_rate          numeric(12,2),            -- price per entered unit (for 'in')
  qty_base           numeric(14,3) not null default 0,
  cost_per_base      numeric(14,4) not null default 0,
  reason             text,
  purchase_id        uuid references public.purchases(id),
  status             text not null default 'active' check (status in ('active','void')),
  void_reason        text,
  client_request_id  uuid unique,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz,
  updated_by         uuid,
  edit_reason        text
);
create index on public.stock_movements(business_id, movement_date);
create index on public.stock_movements(inventory_item_id);

-- ---------------------------------------------------------------------------
-- Partner money (kept out of sales / expenses / P&L)
-- ---------------------------------------------------------------------------
create table public.partner_transactions (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses(id),
  partner_id         uuid not null references public.profiles(id),
  txn_date           date not null default current_date,
  type               text not null check (type in ('capital','paid_on_behalf','reimbursement','withdrawal')),
  amount             numeric(12,2) not null check (amount > 0),
  payment_method_id  uuid references public.payment_methods(id),
  notes              text,
  status             text not null default 'active' check (status in ('active','void')),
  void_reason        text,
  client_request_id  uuid unique,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz,
  updated_by         uuid,
  edit_reason        text
);
create index on public.partner_transactions(business_id, txn_date);

-- ---------------------------------------------------------------------------
-- Documents (files live in Storage bucket "documents" under {business_id}/...)
-- ---------------------------------------------------------------------------
create table public.documents (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses(id),
  storage_path  text not null unique,
  file_name     text not null,
  mime_type     text,
  size_bytes    bigint,
  linked_type   text check (linked_type in ('expense','purchase','supplier_payment','sale','partner_transaction','other')),
  linked_id     uuid,
  doc_date      date not null default current_date,
  supplier_id   uuid references public.suppliers(id),
  category      text,
  amount        numeric(12,2),
  notes         text,
  status        text not null default 'active' check (status in ('active','void')),
  void_reason   text,
  created_at    timestamptz not null default now(),
  created_by    uuid,
  updated_at    timestamptz,
  updated_by    uuid,
  edit_reason   text
);
create index on public.documents(business_id, doc_date);
create index on public.documents(linked_type, linked_id);

-- ---------------------------------------------------------------------------
-- Audit log (written only by triggers)
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id           bigint generated always as identity primary key,
  business_id  uuid,
  table_name   text not null,
  record_id    uuid,
  action       text not null check (action in ('insert','update','void')),
  old_data     jsonb,
  new_data     jsonb,
  reason       text,
  changed_by   uuid,
  changed_at   timestamptz not null default now()
);
create index on public.audit_logs(business_id, changed_at desc);
create index on public.audit_logs(table_name, record_id);

-- ======================= migrations/002_triggers.sql =======================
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

-- ======================= migrations/003_security.sql =======================
-- Sip Sip Spot: Row Level Security, grants and private document storage
-- Rule: a signed-in user sees and writes only rows of their own business.
-- Nobody (including partners) can DELETE financial rows through the API.

-- ---------------------------------------------------------------------------
-- Grants: anon gets nothing; authenticated gets select/insert/update only
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke delete, truncate on all tables in schema public from authenticated;
revoke insert, update on public.audit_logs from authenticated;
revoke insert, update on public.profiles from authenticated;
grant update (full_name) on public.profiles to authenticated;

-- Default privileges so future tables don't silently expose DELETE
alter default privileges in schema public revoke delete, truncate on tables from authenticated;
alter default privileges in schema public revoke all on tables from anon;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'payment_methods','expense_categories','sales','expenses','suppliers','inventory_items',
    'purchases','purchase_items','supplier_payments','stock_movements','partner_transactions','documents'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "%s_select" on public.%I for select to authenticated
                    using (business_id = public.my_business_id())', t, t);
    execute format('create policy "%s_insert" on public.%I for insert to authenticated
                    with check (business_id = public.my_business_id())', t, t);
    execute format('create policy "%s_update" on public.%I for update to authenticated
                    using (business_id = public.my_business_id())
                    with check (business_id = public.my_business_id())', t, t);
  end loop;
end $$;

alter table public.businesses enable row level security;
create policy businesses_select on public.businesses for select to authenticated
  using (id = public.my_business_id());
create policy businesses_update on public.businesses for update to authenticated
  using (id = public.my_business_id()) with check (id = public.my_business_id());
revoke insert on public.businesses from authenticated;

alter table public.profiles enable row level security;
create policy profiles_select on public.profiles for select to authenticated
  using (business_id = public.my_business_id());
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

alter table public.audit_logs enable row level security;
create policy audit_select on public.audit_logs for select to authenticated
  using (business_id = public.my_business_id());

-- ---------------------------------------------------------------------------
-- Storage: private bucket, files under "{business_id}/..."
-- No update/delete policies -> uploaded bills cannot be overwritten or removed.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 10485760,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf'])
on conflict (id) do update set public = false;

create policy "documents_read_own_business" on storage.objects for select to authenticated
  using (bucket_id = 'documents'
         and (storage.foldername(name))[1] = public.my_business_id()::text);

create policy "documents_upload_own_business" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents'
              and (storage.foldername(name))[1] = public.my_business_id()::text);

-- ======================= migrations/004_functions.sql =======================
-- Sip Sip Spot: transaction-safe actions and report functions

-- ---------------------------------------------------------------------------
-- Purchases
-- ---------------------------------------------------------------------------

-- Confirm a draft purchase: adds every line to stock in one transaction.
create or replace function public.confirm_purchase(p_purchase_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_biz  uuid := my_business_id();
  v_p    purchases%rowtype;
  v_line purchase_items%rowtype;
  v_prev text := coalesce(current_setting('app.system_update', true), 'off');
begin
  if v_biz is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into v_p from purchases where id = p_purchase_id and business_id = v_biz for update;
  if not found then raise exception 'Purchase not found' using errcode = 'P0002'; end if;
  if v_p.status <> 'draft' then raise exception 'Only a draft purchase can be confirmed'; end if;
  if not exists (select 1 from purchase_items where purchase_id = p_purchase_id) then
    raise exception 'Add at least one item before confirming';
  end if;

  perform set_config('app.system_update', 'on', true);
  for v_line in select * from purchase_items where purchase_id = p_purchase_id loop
    insert into stock_movements(business_id, inventory_item_id, movement_date, type, quantity, unit,
                                unit_rate, reason, purchase_id)
    values (v_biz, v_line.inventory_item_id, v_p.purchase_date, 'in', v_line.quantity, v_line.unit,
            v_line.unit_rate, 'Purchase ' || coalesce(v_p.invoice_no, ''), p_purchase_id);
  end loop;
  update purchases set status = 'confirmed' where id = p_purchase_id;
  perform set_config('app.system_update', v_prev, true);
end $$;

-- Create a purchase with its lines (and optionally confirm + record a first payment)
-- p = {client_request_id, supplier_id, invoice_no, purchase_date, charges, notes,
--      confirm: bool,
--      items: [{inventory_item_id, quantity, unit, unit_rate}],
--      payment: {amount, payment_method_id, paid_by, paid_from, payment_date} | null}
create or replace function public.create_purchase(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_biz  uuid := my_business_id();
  v_id   uuid;
  v_item jsonb;
  v_pay  jsonb := p->'payment';
begin
  if v_biz is null then raise exception 'Not signed in' using errcode = '42501'; end if;

  if p->>'client_request_id' is not null then
    select id into v_id from purchases where client_request_id = (p->>'client_request_id')::uuid;
    if found then return v_id; end if;  -- duplicate submit
  end if;

  if jsonb_array_length(coalesce(p->'items', '[]'::jsonb)) = 0 then
    raise exception 'Add at least one item';
  end if;
  if not exists (select 1 from suppliers where id = (p->>'supplier_id')::uuid and business_id = v_biz) then
    raise exception 'Unknown supplier';
  end if;

  insert into purchases(business_id, supplier_id, invoice_no, purchase_date, charges, notes, client_request_id)
  values (v_biz, (p->>'supplier_id')::uuid, nullif(p->>'invoice_no', ''),
          coalesce((p->>'purchase_date')::date, current_date),
          coalesce((p->>'charges')::numeric, 0), nullif(p->>'notes', ''),
          (p->>'client_request_id')::uuid)
  returning id into v_id;

  for v_item in select * from jsonb_array_elements(p->'items') loop
    if not exists (select 1 from inventory_items
                   where id = (v_item->>'inventory_item_id')::uuid and business_id = v_biz) then
      raise exception 'Unknown inventory item';
    end if;
    insert into purchase_items(business_id, purchase_id, inventory_item_id, quantity, unit, unit_rate)
    values (v_biz, v_id, (v_item->>'inventory_item_id')::uuid, (v_item->>'quantity')::numeric,
            v_item->>'unit', (v_item->>'unit_rate')::numeric);
  end loop;

  if coalesce((p->>'confirm')::boolean, true) then
    perform confirm_purchase(v_id);
    if v_pay is not null and coalesce((v_pay->>'amount')::numeric, 0) > 0 then
      insert into supplier_payments(business_id, purchase_id, supplier_id, payment_date, amount,
                                    payment_method_id, paid_by, paid_from)
      values (v_biz, v_id, (p->>'supplier_id')::uuid,
              coalesce((v_pay->>'payment_date')::date, (p->>'purchase_date')::date, current_date),
              (v_pay->>'amount')::numeric, (v_pay->>'payment_method_id')::uuid,
              (v_pay->>'paid_by')::uuid, coalesce(v_pay->>'paid_from', 'business'));
    end if;
  end if;
  return v_id;
end $$;

-- Void a purchase: reverses its stock and voids its payments, all-or-nothing.
create or replace function public.void_purchase(p_purchase_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_biz  uuid := my_business_id();
  v_p    purchases%rowtype;
  v_prev text := coalesce(current_setting('app.system_update', true), 'off');
begin
  if v_biz is null then raise exception 'Not signed in' using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'A reason is required to void a purchase';
  end if;
  select * into v_p from purchases where id = p_purchase_id and business_id = v_biz for update;
  if not found then raise exception 'Purchase not found'; end if;
  if v_p.status = 'void' then raise exception 'Purchase is already void'; end if;

  perform set_config('app.system_update', 'on', true);
  update supplier_payments set status = 'void', void_reason = 'Purchase voided: ' || p_reason
   where purchase_id = p_purchase_id and status = 'active';
  update stock_movements set status = 'void', void_reason = 'Purchase voided: ' || p_reason
   where purchase_id = p_purchase_id and status = 'active';
  update purchases set status = 'void', void_reason = p_reason, edit_reason = p_reason
   where id = p_purchase_id;
  perform set_config('app.system_update', v_prev, true);
end $$;

-- ---------------------------------------------------------------------------
-- Reports (security invoker: RLS limits everything to the caller's business)
-- ---------------------------------------------------------------------------

-- Sales payment lines exploded: one row per (sale, method)
create or replace view public.v_sale_payments with (security_invoker = true) as
select s.id as sale_id, s.business_id, s.sale_date, pm.id as method_id, pm.name as method_name, pm.kind,
       (e->>'amount')::numeric(12,2) as amount
  from public.sales s
  cross join lateral jsonb_array_elements(s.payments) e
  join public.payment_methods pm on pm.id = (e->>'method_id')::uuid
 where s.status = 'active';

-- Every cash/online money movement of the business, signed (+in / -out)
create or replace view public.v_money_flows with (security_invoker = true) as
  select business_id, sale_date as flow_date, kind, amount, 'sale'::text as source
    from public.v_sale_payments
  union all
  select e.business_id, e.expense_date, pm.kind, -e.amount, 'expense'
    from public.expenses e join public.payment_methods pm on pm.id = e.payment_method_id
   where e.status = 'active' and e.paid_from = 'business'
  union all
  select sp.business_id, sp.payment_date, pm.kind, -sp.amount, 'supplier_payment'
    from public.supplier_payments sp join public.payment_methods pm on pm.id = sp.payment_method_id
   where sp.status = 'active' and sp.paid_from = 'business'
  union all
  select pt.business_id, pt.txn_date, pm.kind,
         case when pt.type = 'capital' then pt.amount else -pt.amount end, 'partner_' || pt.type
    from public.partner_transactions pt join public.payment_methods pm on pm.id = pt.payment_method_id
   where pt.status = 'active' and pt.type in ('capital','withdrawal','reimbursement');

-- Cost of goods consumed (usage / wastage / out / adjustments) valued at avg cost
create or replace view public.v_stock_cost with (security_invoker = true) as
select m.business_id, m.movement_date, m.type, m.inventory_item_id,
       round(-m.qty_base * m.cost_per_base, 2) as cost_value
  from public.stock_movements m
 where m.status = 'active' and m.type in ('usage','wastage','out','adjustment');

create or replace function public.dashboard_summary(p_from date, p_to date)
returns jsonb language sql stable security invoker set search_path = public as $$
  with b as (select * from businesses where id = my_business_id()),
  s as (
    select coalesce(sum(gross),0) gross, coalesce(sum(discount),0) discount,
           coalesce(sum(refund),0) refund, coalesce(sum(net),0) net,
           coalesce(sum(order_count),0) orders
      from sales where status = 'active' and sale_date between p_from and p_to
  ),
  pm as (
    select coalesce(jsonb_agg(jsonb_build_object('method', method_name, 'kind', kind, 'amount', amt)
                              order by amt desc), '[]'::jsonb) by_method
      from (select method_name, kind, sum(amount) amt from v_sale_payments
             where sale_date between p_from and p_to group by method_name, kind) x
  ),
  e as (select coalesce(sum(amount),0) total from expenses
         where status = 'active' and expense_date between p_from and p_to),
  pu as (select coalesce(sum(total),0) total, count(*) n from purchases
          where status = 'confirmed' and purchase_date between p_from and p_to),
  sp as (select coalesce(sum(amount),0) total from supplier_payments
          where status = 'active' and payment_date between p_from and p_to),
  c as (select coalesce(sum(cost_value),0) cogs from v_stock_cost
         where movement_date between p_from and p_to),
  cash as (select (select opening_cash from b) + coalesce(sum(amount),0) bal from v_money_flows
            where kind = 'cash' and flow_date between (select opening_date from b) and p_to),
  flows as (select coalesce(sum(amount) filter (where amount > 0),0) inflow,
                   coalesce(-sum(amount) filter (where amount < 0),0) outflow,
                   coalesce(sum(amount) filter (where kind = 'online' and source = 'sale'),0) online_sales
              from v_money_flows where flow_date between p_from and p_to),
  low as (select count(*) n from inventory_items where active and current_qty <= min_stock and min_stock > 0),
  dues as (select coalesce(sum(balance_due),0) total, count(*) n from purchases
            where status = 'confirmed' and balance_due > 0)
  select jsonb_build_object(
    'gross', s.gross, 'discount', s.discount, 'refund', s.refund, 'net_sales', s.net, 'orders', s.orders,
    'by_method', pm.by_method,
    'expenses', e.total,
    'purchases', pu.total, 'purchase_count', pu.n,
    'supplier_payments', sp.total,
    'cogs', c.cogs,
    'estimated_profit', s.net - c.cogs - e.total,
    'cash_balance', cash.bal,
    'cash_inflow', flows.inflow, 'cash_outflow', flows.outflow, 'online_sales', flows.online_sales,
    'low_stock_count', low.n,
    'supplier_dues', dues.total, 'supplier_dues_count', dues.n
  )
  from s, pm, e, pu, sp, c, cash, flows, low, dues
$$;

-- Day-by-day series for charts
create or replace function public.daily_series(p_from date, p_to date)
returns table(day date, net_sales numeric, expenses numeric, purchases numeric, cogs numeric, est_profit numeric)
language sql stable security invoker set search_path = public as $$
  with d as (select generate_series(p_from, p_to, interval '1 day')::date as day),
  s as (select sale_date as day, sum(net) v from sales where status='active' and sale_date between p_from and p_to group by 1),
  e as (select expense_date as day, sum(amount) v from expenses where status='active' and expense_date between p_from and p_to group by 1),
  p as (select purchase_date as day, sum(total) v from purchases where status='confirmed' and purchase_date between p_from and p_to group by 1),
  c as (select movement_date as day, sum(cost_value) v from v_stock_cost where movement_date between p_from and p_to group by 1)
  select d.day, coalesce(s.v,0), coalesce(e.v,0), coalesce(p.v,0), coalesce(c.v,0),
         coalesce(s.v,0) - coalesce(c.v,0) - coalesce(e.v,0)
    from d left join s using (day) left join e using (day) left join p using (day) left join c using (day)
   order by d.day
$$;

-- Profit & loss estimate
create or replace function public.pnl_estimate(p_from date, p_to date)
returns jsonb language sql stable security invoker set search_path = public as $$
  with s as (select coalesce(sum(gross),0) gross, coalesce(sum(discount),0) discount,
                    coalesce(sum(refund),0) refund, coalesce(sum(net),0) net
               from sales where status='active' and sale_date between p_from and p_to),
  c as (select coalesce(sum(cost_value) filter (where type <> 'wastage'),0) consumed,
               coalesce(sum(cost_value) filter (where type = 'wastage'),0) wastage
          from v_stock_cost where movement_date between p_from and p_to),
  e as (select coalesce(jsonb_agg(jsonb_build_object('category', name, 'amount', amt) order by amt desc), '[]'::jsonb) cats,
               coalesce(sum(amt),0) total
          from (select ec.name, sum(x.amount) amt from expenses x join expense_categories ec on ec.id = x.category_id
                 where x.status='active' and x.expense_date between p_from and p_to group by ec.name) y),
  pu as (select coalesce(sum(total),0) total from purchases where status='confirmed' and purchase_date between p_from and p_to)
  select jsonb_build_object(
    'gross_sales', s.gross, 'discounts', s.discount, 'refunds', s.refund, 'net_sales', s.net,
    'cogs_consumed', c.consumed, 'cogs_wastage', c.wastage, 'cogs', c.consumed + c.wastage,
    'gross_profit', s.net - c.consumed - c.wastage,
    'operating_expenses', e.total, 'expense_categories', e.cats,
    'estimated_net_profit', s.net - c.consumed - c.wastage - e.total,
    'purchases_in_period', pu.total
  ) from s, c, e, pu
$$;

-- Partner-wise money summary (all time)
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
   order by p.full_name
$$;

-- Supplier dues
create or replace function public.supplier_dues()
returns table(supplier_id uuid, supplier_name text, phone text, open_invoices bigint, total_due numeric, oldest_due date)
language sql stable security invoker set search_path = public as $$
  select s.id, s.name, s.phone, count(p.id), coalesce(sum(p.balance_due),0), min(p.purchase_date)
    from suppliers s join purchases p on p.supplier_id = s.id
   where p.status = 'confirmed' and p.balance_due > 0
   group by s.id, s.name, s.phone
   order by 5 desc
$$;

-- Cash closing for a single day
create or replace function public.cash_closing(p_day date)
returns jsonb language sql stable security invoker set search_path = public as $$
  with b as (select * from businesses where id = my_business_id()),
  prior as (select (select opening_cash from b) + coalesce(sum(amount),0) v from v_money_flows
              where kind='cash' and flow_date >= (select opening_date from b) and flow_date < p_day),
  today as (select
      coalesce(sum(amount) filter (where source='sale'),0) cash_sales,
      coalesce(sum(amount) filter (where source='partner_capital'),0) cash_received,
      coalesce(-sum(amount) filter (where source in ('expense','supplier_payment')),0) cash_expenses,
      coalesce(-sum(amount) filter (where source in ('partner_withdrawal','partner_reimbursement')),0) cash_payouts
    from v_money_flows where kind='cash' and flow_date = p_day)
  select jsonb_build_object('opening', prior.v, 'cash_sales', t.cash_sales, 'cash_received', t.cash_received,
           'cash_expenses', t.cash_expenses, 'cash_payouts', t.cash_payouts,
           'closing', prior.v + t.cash_sales + t.cash_received - t.cash_expenses - t.cash_payouts)
    from prior, today t
$$;

grant select on public.v_sale_payments, public.v_money_flows, public.v_stock_cost to authenticated;
revoke all on public.v_sale_payments, public.v_money_flows, public.v_stock_cost from anon;
revoke execute on function public.confirm_purchase(uuid), public.create_purchase(jsonb),
  public.void_purchase(uuid, text), public.dashboard_summary(date, date), public.daily_series(date, date),
  public.pnl_estimate(date, date), public.partner_balances(), public.supplier_dues(), public.cash_closing(date)
  from anon, public;
grant execute on function public.confirm_purchase(uuid), public.create_purchase(jsonb),
  public.void_purchase(uuid, text), public.dashboard_summary(date, date), public.daily_series(date, date),
  public.pnl_estimate(date, date), public.partner_balances(), public.supplier_dues(), public.cash_closing(date)
  to authenticated;

-- ======================= migrations/005_access.sql =======================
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

-- ======================= seed.sql =======================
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
