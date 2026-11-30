import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { supabase } from '@/lib/supabase'
import { useInventoryItems, nameMap } from '@/hooks/useData'
import DateRangeBar, { useDateRange } from '@/components/DateRangeBar'
import { Badge, Button, Card, Empty, ErrorBox, PageHeader, Spinner, Table, Td, Th } from '@/components/ui'
import { inr } from '@/lib/money'
import { prettyShort } from '@/lib/dates'
import { downloadCsv } from '@/lib/csv'

interface Pnl {
  gross_sales: number; discounts: number; refunds: number; net_sales: number
  cogs_consumed: number; cogs_wastage: number; cogs: number; gross_profit: number
  operating_expenses: number; expense_categories: { category: string; amount: number }[]
  estimated_net_profit: number; purchases_in_period: number
}
interface Day { day: string; net_sales: number; expenses: number; purchases: number; cogs: number; est_profit: number }
interface CostRow { inventory_item_id: string; type: string; cost_value: number }
interface Due { supplier_id: string; supplier_name: string; phone: string | null; open_invoices: number; total_due: number; oldest_due: string }

const BRAND = '#7c4a2d'
const AXIS = { fontSize: 11, fill: '#78716c' }
const money = (v: number) => inr(v, { whole: true })
const compact = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : String(v))

export default function Reports() {
  const [range, setRange] = useDateRange('month')
  const { data: items } = useInventoryItems()
  const itemName = nameMap(items, i => i.name)
  const key = [range.from, range.to]

  const pnl = useQuery({
    queryKey: ['reports', 'pnl', ...key],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('pnl_estimate', { p_from: range.from, p_to: range.to })
      if (error) throw error
      return data as Pnl
    },
  })
  const series = useQuery({
    queryKey: ['reports', 'series', ...key],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('daily_series', { p_from: range.from, p_to: range.to })
      if (error) throw error
      return (data as Day[]).map(d => ({ ...d, label: prettyShort(d.day), net_sales: Number(d.net_sales), est_profit: Number(d.est_profit) }))
    },
  })
  const costs = useQuery({
    queryKey: ['reports', 'stock-cost', ...key],
    queryFn: async () => {
      const { data, error } = await supabase.from('v_stock_cost').select('inventory_item_id, type, cost_value')
        .gte('movement_date', range.from).lte('movement_date', range.to)
      if (error) throw error
      return data as CostRow[]
    },
  })
  const dues = useQuery({
    queryKey: ['reports', 'dues'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('supplier_dues')
      if (error) throw error
      return data as Due[]
    },
  })

  // stock consumption & wastage by item
  const byItem = new Map<string, { used: number; wasted: number }>()
  costs.data?.forEach(c => {
    const e = byItem.get(c.inventory_item_id) ?? { used: 0, wasted: 0 }
    if (c.type === 'wastage') e.wasted += Number(c.cost_value)
    else e.used += Number(c.cost_value)
    byItem.set(c.inventory_item_id, e)
  })
  const consumption = [...byItem.entries()].map(([id, v]) => ({ id, name: itemName(id), ...v }))
    .sort((a, b) => b.used + b.wasted - (a.used + a.wasted))
  const wastage = consumption.filter(c => c.wasted > 0).sort((a, b) => b.wasted - a.wasted)

  const p = pnl.data
  const suffix = `${range.from}_to_${range.to}`

  return (
    <div>
      <PageHeader title="Reports" subtitle="Filter by date, then export any table to CSV (opens in Excel)." />
      <DateRangeBar value={range} onChange={setRange} keys={['7d', 'week', 'month', 'custom']} />

      {pnl.error ? <ErrorBox error={pnl.error} /> : !p ? <Spinner /> : (
        <div className="space-y-4">
          {/* P&L */}
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2"><h2 className="font-semibold">Profit &amp; loss</h2><Badge tone="warn">Estimated</Badge></div>
              <Button size="sm" variant="secondary" onClick={() => downloadCsv(`profit_loss_${suffix}.csv`, pnlRows(p), [
                { header: 'Line', value: r => r[0] }, { header: 'Amount', value: r => r[1] },
              ])}><Download className="size-4" /> CSV</Button>
            </div>
            <div className="grid gap-x-8 sm:grid-cols-2">
              <div>
                <Line2 label="Gross sales" v={p.gross_sales} />
                <Line2 label="− Discounts" v={p.discounts} />
                <Line2 label="− Refunds" v={p.refunds} />
                <Line2 label="Net sales" v={p.net_sales} bold />
                <Line2 label="− Ingredients used (COGS)" v={p.cogs_consumed} />
                <Line2 label="− Wastage" v={p.cogs_wastage} />
                <Line2 label="Gross profit" v={p.gross_profit} bold />
              </div>
              <div>
                <Line2 label="− Operating expenses" v={p.operating_expenses} />
                <Line2 label="Estimated net profit" v={p.estimated_net_profit} bold tone />
                <p className="mt-3 text-xs text-stone-500">
                  Purchases this period: {inr(p.purchases_in_period)}. Purchases count as cost only when stock is recorded as used or wasted;
                  unused stock stays in inventory. Record daily usage on the Inventory page for an accurate profit.
                </p>
              </div>
            </div>
          </Card>

          {/* Trend charts */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 [&>*]:min-w-0">
            <ChartCard title="Net sales per day" onCsv={() => series.data && downloadCsv(`daily_${suffix}.csv`, series.data, [
              { header: 'Date', value: d => d.day }, { header: 'Net sales', value: d => d.net_sales }, { header: 'Expenses', value: d => d.expenses },
              { header: 'Purchases', value: d => d.purchases }, { header: 'COGS', value: d => d.cogs }, { header: 'Estimated profit', value: d => d.est_profit },
            ])}>
              {series.data && (
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={series.data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#e7e5e4" />
                    <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} minTickGap={16} />
                    <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={compact} width={40} />
                    <Tooltip formatter={(v: number) => [money(v), 'Net sales']} cursor={{ fill: '#f5f5f4' }} />
                    <Bar dataKey="net_sales" fill={BRAND} radius={[4, 4, 0, 0]} maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard title="Estimated profit per day">
              {series.data && (
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart data={series.data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#e7e5e4" />
                    <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} minTickGap={16} />
                    <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={compact} width={40} />
                    <ReferenceLine y={0} stroke="#a8a29e" />
                    <Tooltip formatter={(v: number) => [money(v), 'Estimated profit']} />
                    <Line dataKey="est_profit" stroke={BRAND} strokeWidth={2} dot={series.data.length <= 31 ? { r: 3 } : false} activeDot={{ r: 5 }} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </ChartCard>

            <ChartCard title="Expenses by category" onCsv={() => downloadCsv(`expense_categories_${suffix}.csv`, p.expense_categories, [
              { header: 'Category', value: c => c.category }, { header: 'Amount', value: c => c.amount },
            ])}>
              {p.expense_categories.length === 0 ? <Empty title="No expenses in this period" /> : (
                <HBar data={p.expense_categories.map(c => ({ name: c.category, value: Number(c.amount) }))} label="Spent" />
              )}
            </ChartCard>

            <ChartCard title="Stock consumption (cost)" onCsv={() => downloadCsv(`stock_consumption_${suffix}.csv`, consumption, [
              { header: 'Item', value: c => c.name }, { header: 'Used (cost)', value: c => c.used.toFixed(2) }, { header: 'Wasted (cost)', value: c => c.wasted.toFixed(2) },
            ])}>
              {consumption.length === 0 ? <Empty title="No stock usage recorded">Record usage on the Inventory page.</Empty> : (
                <HBar data={consumption.slice(0, 8).map(c => ({ name: c.name, value: Number((c.used + c.wasted).toFixed(2)) }))} label="Cost" />
              )}
            </ChartCard>
          </div>

          {/* Wastage */}
          <Card className="p-4">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-semibold">Wastage</h2>
              <Button size="sm" variant="secondary" disabled={!wastage.length} onClick={() => downloadCsv(`wastage_${suffix}.csv`, wastage, [
                { header: 'Item', value: c => c.name }, { header: 'Wasted (cost)', value: c => c.wasted.toFixed(2) },
              ])}><Download className="size-4" /> CSV</Button>
            </div>
            {wastage.length === 0 ? <p className="text-sm text-stone-500">No wastage recorded in this period. 🎉</p> : (
              <Table>
                <thead><tr><Th>Item</Th><Th right>Wasted value</Th></tr></thead>
                <tbody>{wastage.map(w => <tr key={w.id}><Td><Link className="hover:underline" to={`/inventory/${w.id}`}>{w.name}</Link></Td><Td right>{inr(w.wasted.toFixed(2))}</Td></tr>)}</tbody>
              </Table>
            )}
          </Card>

          {/* Supplier dues */}
          <Card className="p-4">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-semibold">Supplier dues <span className="text-xs font-normal text-stone-500">(all time)</span></h2>
              <Button size="sm" variant="secondary" disabled={!dues.data?.length} onClick={() => dues.data && downloadCsv(`supplier_dues_${range.to}.csv`, dues.data, [
                { header: 'Supplier', value: d => d.supplier_name }, { header: 'Phone', value: d => d.phone }, { header: 'Unpaid bills', value: d => d.open_invoices },
                { header: 'Total due', value: d => d.total_due }, { header: 'Oldest bill', value: d => d.oldest_due },
              ])}><Download className="size-4" /> CSV</Button>
            </div>
            {!dues.data?.length ? <p className="text-sm text-stone-500">Nothing owed to suppliers.</p> : (
              <Table>
                <thead><tr><Th>Supplier</Th><Th right>Bills</Th><Th right>Oldest</Th><Th right>Due</Th></tr></thead>
                <tbody>{dues.data.map(d => (
                  <tr key={d.supplier_id}>
                    <Td><Link className="hover:underline" to={`/suppliers/${d.supplier_id}`}>{d.supplier_name}</Link></Td>
                    <Td right>{d.open_invoices}</Td><Td right>{prettyShort(String(d.oldest_due).slice(0, 10))}</Td><Td right>{inr(d.total_due)}</Td>
                  </tr>
                ))}</tbody>
              </Table>
            )}
          </Card>

          <Card className="p-4 text-sm text-stone-600">
            More exports: <Link className="text-brand-700" to="/sales">Sales</Link> · <Link className="text-brand-700" to="/expenses">Expenses</Link> ·{' '}
            <Link className="text-brand-700" to="/purchases">Purchases</Link> · <Link className="text-brand-700" to="/inventory">Stock</Link> ·{' '}
            <Link className="text-brand-700" to="/partners">Partner transactions</Link>. Each page has a CSV button using its own filters.
          </Card>
        </div>
      )}
    </div>
  )
}

function pnlRows(p: Pnl): [string, number][] {
  return [
    ['Gross sales', p.gross_sales], ['Discounts', p.discounts], ['Refunds', p.refunds], ['Net sales', p.net_sales],
    ['Cost of goods used', p.cogs_consumed], ['Wastage', p.cogs_wastage], ['Gross profit', p.gross_profit],
    ...p.expense_categories.map(c => [`Expense: ${c.category}`, c.amount] as [string, number]),
    ['Operating expenses total', p.operating_expenses], ['Estimated net profit', p.estimated_net_profit],
    ['(Purchases in period, for reference)', p.purchases_in_period],
  ]
}

function Line2({ label, v, bold, tone }: { label: string; v: number; bold?: boolean; tone?: boolean }) {
  return (
    <div className={`flex justify-between py-1 text-sm ${bold ? 'border-t border-stone-100 font-semibold' : 'text-stone-600'}`}>
      <span>{label}</span>
      <span className={`tabular ${tone ? (v >= 0 ? 'text-emerald-700' : 'text-red-700') : ''}`}>{inr(v)}</span>
    </div>
  )
}

function ChartCard({ title, children, onCsv }: { title: string; children: React.ReactNode; onCsv?: () => void }) {
  return (
    <Card className="p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold">{title}</h2>
        {onCsv && <Button size="sm" variant="ghost" onClick={onCsv}><Download className="size-4" /> CSV</Button>}
      </div>
      {children}
    </Card>
  )
}

function HBar({ data, label }: { data: { name: string; value: number }[]; label: string }) {
  return (
    <ResponsiveContainer width="100%" height={Math.max(120, data.length * 34)}>
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
        <CartesianGrid horizontal={false} stroke="#e7e5e4" />
        <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} tickFormatter={compact} />
        <YAxis type="category" dataKey="name" tick={AXIS} tickLine={false} axisLine={false} width={96} />
        <Tooltip formatter={(v: number) => [money(v), label]} cursor={{ fill: '#f5f5f4' }} />
        <Bar dataKey="value" fill={BRAND} radius={[0, 4, 4, 0]} maxBarSize={20} />
      </BarChart>
    </ResponsiveContainer>
  )
}
