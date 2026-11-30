import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { AlertTriangle, ChevronRight, IndianRupee, Receipt, ShoppingCart } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useMe } from '@/hooks/useAuth'
import { useAccess } from '@/lib/access'
import { useQuickAdd } from '@/components/QuickAdd'
import { Card, Segmented, Spinner } from '@/components/ui'
import { inr } from '@/lib/money'
import { rangeFor, type RangeKey } from '@/lib/dates'

interface Summary {
  net_sales: number; orders: number; expenses: number; estimated_profit: number; cash_balance: number
  low_stock_count: number; supplier_dues: number; supplier_dues_count: number
}

export default function Dashboard() {
  const { profile } = useMe()
  const { can, modules, isDeveloper } = useAccess()
  const qa = useQuickAdd()
  const [key, setKey] = useState<RangeKey>('today')
  const range = rangeFor(key)

  const seeSales = can('sales') || can('reports')
  const seeExpenses = can('expenses') || can('reports')
  const seeMoney = can('reports')
  const seeAlerts = can('inventory') || can('purchases') || can('reports')
  const showNumbers = seeSales || seeExpenses || seeMoney

  const q = useQuery({
    queryKey: ['dashboard', range.from, range.to],
    enabled: showNumbers || seeAlerts,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('dashboard_summary', { p_from: range.from, p_to: range.to })
      if (error) throw error
      return data as Summary
    },
  })
  const s = q.data

  const actions = [
    can('sales') && { icon: IndianRupee, label: 'Add sale', onClick: () => qa.addSale() },
    can('expenses') && { icon: Receipt, label: 'Add expense', onClick: () => qa.addExpense() },
    can('purchases') && { icon: ShoppingCart, label: 'Add purchase', onClick: qa.addPurchase },
  ].filter(Boolean) as { icon: typeof Receipt; label: string; onClick: () => void }[]

  if (modules.length === 0) {
    return (
      <div className="pt-10 text-center">
        <h1 className="text-xl font-semibold">Hi {profile.full_name.split(' ')[0]} 👋</h1>
        <p className="mx-auto mt-3 max-w-xs text-stone-600">No functions are turned on for your login yet. Ask the developer to give you access.</p>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <h1 className="text-xl font-semibold">Hi {profile.full_name.split(' ')[0]} 👋</h1>

      {actions.length > 0 && (
        <div className={`grid gap-3 ${actions.length === 1 ? 'grid-cols-1' : actions.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
          {actions.map((a, i) => (
            <button key={a.label} onClick={a.onClick}
              className={`flex flex-col items-center justify-center gap-2 rounded-2xl px-2 py-5 text-sm font-semibold shadow-sm active:scale-[0.98] ${
                i === 0 ? 'bg-brand-600 text-white' : 'border border-stone-200 bg-white text-brand-800'}`}>
              <a.icon className="size-7" />{a.label}
            </button>
          ))}
        </div>
      )}

      {showNumbers && (
        <>
          <Segmented<RangeKey> value={key} onChange={setKey} options={[
            { value: 'today', label: 'Today' }, { value: 'week', label: 'This week' }, { value: 'month', label: 'This month' },
          ]} />
          {q.isLoading ? <Spinner /> : s && (
            <div className="grid grid-cols-2 gap-3">
              {seeSales && <Big label="Sales" value={inr(s.net_sales, { whole: true })} sub={`${s.orders} orders`} to={can('sales') ? '/sales' : undefined} />}
              {seeExpenses && <Big label="Expenses" value={inr(s.expenses, { whole: true })} to={can('expenses') ? '/expenses' : undefined} />}
              {seeMoney && <Big label="Profit (estimate)" value={inr(s.estimated_profit, { whole: true })} tone={s.estimated_profit >= 0 ? 'good' : 'bad'} to="/reports" />}
              {seeMoney && <Big label="Cash in hand" value={inr(s.cash_balance, { whole: true })} sub="right now" />}
            </div>
          )}
        </>
      )}

      {seeAlerts && s && (s.low_stock_count > 0 || s.supplier_dues > 0) && (
        <Card className="divide-y divide-stone-100">
          {s.low_stock_count > 0 && (can('inventory') || can('reports')) && (
            <Alert to="/inventory" text={`${s.low_stock_count} item${s.low_stock_count > 1 ? 's are' : ' is'} running low`} />
          )}
          {s.supplier_dues > 0 && (can('purchases') || can('reports')) && (
            <Alert to="/purchases" text={`${inr(s.supplier_dues, { whole: true })} to pay suppliers`} />
          )}
        </Card>
      )}

      {isDeveloper && (
        <Link to="/developer" className="block rounded-2xl border border-dashed border-brand-300 bg-brand-50 px-4 py-3 text-sm font-medium text-brand-800">
          Developer: manage who can use which functions →
        </Link>
      )}
    </div>
  )
}

function Big({ label, value, sub, tone, to }: { label: string; value: string; sub?: string; tone?: 'good' | 'bad'; to?: string }) {
  const body = (
    <Card className="h-full p-4">
      <div className="text-sm text-stone-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular ${tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-red-700' : ''}`}>{value}</div>
      {sub && <div className="text-xs text-stone-500">{sub}</div>}
    </Card>
  )
  return to ? <Link to={to}>{body}</Link> : body
}

function Alert({ to, text }: { to: string; text: string }) {
  return (
    <Link to={to} className="flex items-center gap-3 px-4 py-3 text-sm">
      <AlertTriangle className="size-4 shrink-0 text-amber-600" />
      <span className="flex-1">{text}</span>
      <ChevronRight className="size-4 text-stone-400" />
    </Link>
  )
}
