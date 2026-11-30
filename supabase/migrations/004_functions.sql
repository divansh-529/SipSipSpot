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
