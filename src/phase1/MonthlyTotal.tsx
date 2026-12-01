import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { format, parseISO } from 'date-fns'
import { Package, Users } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { today } from '@/lib/dates'
import { inr } from '@/lib/money'
import { ErrorBox, Spinner, cn } from '@/components/ui'
import { MonthBar, thisMonth } from './common'
import { billCat } from './Bills'

interface Summary {
  month: string; total: number
  expenses: { total: number; count: number }
  salaries: { total: number; staff: number; paid_out: number }
  bills: { total: number; by_category: { category: string; total: number }[] }
  /** added with daily sales; missing until 013_daily_sales.sql is run */
  sales?: { total: number; orders: number }
  profit?: number
}
interface TrendPoint { month: string; total: number; expenses: number; salaries: number; bills: number }

export default function MonthlyTotalTab() {
  const [month, setMonth] = useState(thisMonth)
  const isCurrent = month === thisMonth()
  const { data: s, isLoading, error } = useQuery({
    queryKey: ['p1', 'summary', month],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('month_summary', { p_month: month, p_today: today() })
      if (error) throw error
      return data as Summary
    },
  })
  const { data: trend = [] } = useQuery({
    queryKey: ['p1', 'trend', thisMonth()],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('month_trend', { p_month: thisMonth(), p_count: 6, p_today: today() })
      if (error) throw error
      return (data ?? []) as TrendPoint[]
    },
  })

  if (isLoading) return <><MonthBar month={month} onChange={setMonth} /><Spinner /></>
  if (error || !s) return <><MonthBar month={month} onChange={setMonth} /><ErrorBox error={error} /></>

  const total = Number(s.total)
  const rows = [
    { key: 'exp', label: 'Inventory & purchases', sub: `${s.expenses.count} expense post${s.expenses.count === 1 ? '' : 's'}`, amount: Number(s.expenses.total), icon: Package, color: 'bg-amber-500' },
    { key: 'sal', label: 'Staff salaries', sub: `${s.salaries.staff} staff${Number(s.salaries.paid_out) > 0 ? ` · ${inr(s.salaries.paid_out, { whole: true })} paid out` : ''}`, amount: Number(s.salaries.total), icon: Users, color: 'bg-teal-600' },
    ...s.bills.by_category.map(b => {
      const C = billCat(b.category)
      return { key: b.category, label: C.label, sub: 'bill', amount: Number(b.total), icon: C.icon, color: 'bg-brand-500' }
    }),
  ].filter(r => r.amount > 0 || r.key === 'exp' || r.key === 'sal')
  const maxTrend = Math.max(1, ...trend.map(t => Number(t.total)))

  return (
    <div>
      <MonthBar month={month} onChange={setMonth} />

      <section className="mb-4 rounded-3xl bg-brand-700 p-5 text-white">
        <div className="text-sm text-brand-100">Total spent{isCurrent ? ' so far' : ''} in {format(parseISO(month), 'MMMM')}</div>
        <div className="tabular text-4xl font-bold">{inr(total, { whole: true })}</div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          {[['Inventory', s.expenses.total], ['Salaries', s.salaries.total], ['Bills', s.bills.total]].map(([l, v]) => (
            <div key={l as string} className="rounded-2xl bg-white/10 px-2 py-2">
              <div className="text-[11px] text-brand-100">{l}</div>
              <div className="tabular text-sm font-semibold">{inr(v as number, { whole: true })}</div>
            </div>
          ))}
        </div>
      </section>

      {s.sales && (
        <section className="mb-4 rounded-2xl bg-white p-3 ring-1 ring-stone-200">
          <div className="flex justify-between text-sm"><span className="text-stone-600">Sales ({Number(s.sales.orders).toLocaleString('en-IN')} orders)</span><span className="tabular font-medium">{inr(s.sales.total, { whole: true })}</span></div>
          <div className="flex justify-between text-sm"><span className="text-stone-600">− Total spent</span><span className="tabular font-medium">{inr(total, { whole: true })}</span></div>
          <div className="mt-1 flex justify-between border-t border-stone-100 pt-1">
            <span className="font-semibold">{Number(s.profit) >= 0 ? 'Profit' : 'Loss'}</span>
            <span className={cn('tabular text-lg font-bold', Number(s.profit) >= 0 ? 'text-emerald-700' : 'text-red-700')}>
              {inr(Math.abs(Number(s.profit)), { whole: true })}
            </span>
          </div>
          {Number(s.sales.total) === 0 && <p className="mt-1 text-xs text-stone-500">Enter daily sales on the Daily sales page to see profit.</p>}
        </section>
      )}

      <section className="mb-4 rounded-2xl bg-white p-3 ring-1 ring-stone-200">
        <h3 className="mb-2 font-semibold">Where the money went</h3>
        <div className="space-y-3">
          {rows.map(r => (
            <div key={r.key}>
              <div className="flex items-center gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-stone-100 text-stone-600"><r.icon className="size-4" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-2">
                    <span className="truncate font-medium text-stone-800">{r.label}</span>
                    <span className="tabular font-semibold">{inr(r.amount, { whole: true })}</span>
                  </div>
                  <div className="flex justify-between gap-2 text-xs text-stone-500">
                    <span className="truncate">{r.sub}</span>
                    <span>{total > 0 ? Math.round((r.amount / total) * 100) : 0}%</span>
                  </div>
                </div>
              </div>
              <div className="ml-12 mt-1 h-1.5 overflow-hidden rounded-full bg-stone-100">
                <div className={cn('h-full rounded-full', r.color)} style={{ width: `${total > 0 ? (r.amount / total) * 100 : 0}%` }} />
              </div>
            </div>
          ))}
        </div>
        {isCurrent && <p className="mt-3 text-xs text-stone-500">Salaries are counted up to today, so this month’s total grows day by day.</p>}
      </section>

      {trend.length > 1 && (
        <section className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
          <h3 className="mb-3 font-semibold">Last 6 months</h3>
          <div className="flex h-40 items-end gap-2">
            {trend.map(t => {
              const on = t.month === month
              return (
                <button key={t.month} onClick={() => setMonth(t.month)} className="flex h-full flex-1 flex-col items-center justify-end gap-1" aria-label={format(parseISO(t.month), 'MMMM')}>
                  <span className={cn('tabular text-[10px]', on ? 'font-semibold text-brand-700' : 'text-stone-500')}>
                    {Number(t.total) >= 1000 ? `${Math.round(Number(t.total) / 1000)}k` : Math.round(Number(t.total))}
                  </span>
                  <div className={cn('w-full rounded-t-lg', on ? 'bg-brand-600' : 'bg-brand-200')}
                    style={{ height: `${Math.max(2, (Number(t.total) / maxTrend) * 100)}%` }} />
                  <span className={cn('text-[11px]', on ? 'font-semibold text-brand-700' : 'text-stone-500')}>{format(parseISO(t.month), 'MMM')}</span>
                </button>
              )
            })}
          </div>
        </section>
      )}
      <p className="mt-3 text-center text-xs text-stone-400">One-time investments (café purchase, equipment) are on the Investments page, not in this total.</p>
    </div>
  )
}
