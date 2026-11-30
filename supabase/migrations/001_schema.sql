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
