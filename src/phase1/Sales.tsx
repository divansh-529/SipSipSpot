import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { eachDayOfInterval, endOfMonth, format, isToday, isYesterday, parseISO } from 'date-fns'
import { Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { iso, today } from '@/lib/dates'
import { inr, isValidAmount } from '@/lib/money'
import { errorMessage } from '@/lib/errors'
import { Button, ErrorBox, Input, Sheet, Spinner, cn } from '@/components/ui'
import { DatePick } from './AddExpense'
import { MonthBar, thisMonth } from './common'
import { useNames } from './data'

interface SaleDay { sale_date: string; amount: number; orders: number; note: string | null; by: string | null }
interface SalesMonth { days: SaleDay[]; total: number; orders: number; days_entered: number }

function useSalesMonth(month: string) {
  return useQuery({
    queryKey: ['p1', 'sales', month],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('sales_month', { p_month: month })
      if (error) throw error
      return data as SalesMonth
    },
  })
}

const dayLabel = (d: string) => isToday(parseISO(d)) ? 'Today' : isYesterday(parseISO(d)) ? 'Yesterday' : format(parseISO(d), 'EEE, d MMM')
const perOrder = (amount: number, orders: number) => orders > 0 ? inr(Number(amount) / orders, { whole: true }) : '—'

export default function SalesTab() {
  const [month, setMonth] = useState(thisMonth)
  const { data, isLoading, error } = useSalesMonth(month)
  const [editing, setEditing] = useState<SaleDay | null>(null)
  const nameOf = useNames()
  const isCurrent = month === thisMonth()
  const total = Number(data?.total ?? 0)
  const orders = Number(data?.orders ?? 0)
  const daysEntered = Number(data?.days_entered ?? 0)

  return (
    <div>
      {isCurrent && <QuickEntry />}
      <MonthBar month={month} onChange={setMonth} />
      {isLoading ? <Spinner /> : error ? <ErrorBox error={error} /> : (
        <>
          <section className="mb-4 rounded-3xl bg-brand-700 p-5 text-white">
            <div className="text-sm text-brand-100">Sales in {format(parseISO(month), 'MMMM')}</div>
            <div className="tabular text-4xl font-bold">{inr(total, { whole: true })}</div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              {[
                ['Orders', orders.toLocaleString('en-IN')],
                ['Per order', perOrder(total, orders)],
                ['Per day', daysEntered ? inr(total / daysEntered, { whole: true }) : '—'],
              ].map(([l, v]) => (
                <div key={l} className="rounded-2xl bg-white/10 px-2 py-2">
                  <div className="text-[11px] text-brand-100">{l}</div>
                  <div className="tabular text-sm font-semibold">{v}</div>
                </div>
              ))}
            </div>
          </section>

          {data && data.days.length > 0 && <DailyChart month={month} days={data.days} />}

          {!data?.days.length ? (
            <div className="rounded-3xl border border-dashed border-stone-300 px-6 py-10 text-center">
              <p className="font-medium text-stone-700">No sales entered for this month</p>
              <p className="mt-1 text-sm text-stone-500">At the end of each day, enter the total sale and the number of orders.</p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl bg-white ring-1 ring-stone-200">
              <div className="grid grid-cols-[1fr_auto_auto] gap-x-4 border-b border-stone-100 px-3 py-2 text-xs font-medium text-stone-500">
                <span>Day</span><span className="text-right">Orders</span><span className="w-20 text-right">Sale</span>
              </div>
              {data.days.map(d => (
                <button key={d.sale_date} onClick={() => setEditing(d)}
                  className="grid w-full grid-cols-[1fr_auto_auto] items-center gap-x-4 border-b border-stone-100 px-3 py-2.5 text-left last:border-0 active:bg-stone-50">
                  <span className="min-w-0">
                    <span className="block font-medium text-stone-800">{dayLabel(d.sale_date)}</span>
                    <span className="block truncate text-xs text-stone-500">
                      {perOrder(d.amount, d.orders)}/order{d.by && ` · by ${nameOf(d.by)}`}{d.note && ` · ${d.note}`}
                    </span>
                  </span>
                  <span className="tabular text-right text-stone-600">{d.orders}</span>
                  <span className="tabular w-20 text-right font-semibold">{inr(d.amount, { whole: true })}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {editing && <EditDay day={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

/** Enter (or update) a day's total sale and orders. */
function QuickEntry() {
  const qc = useQueryClient()
  const [date, setDate] = useState(today)
  const [amount, setAmount] = useState('')
  const [orders, setOrders] = useState('')
  const [busy, setBusy] = useState(false)
  // if that day is already entered, show its numbers so saving updates them
  const { data: month } = useSalesMonth(date.slice(0, 8) + '01')
  const existing = month?.days.find(d => d.sale_date === date)
  useEffect(() => {
    setAmount(existing ? String(Number(existing.amount)) : '')
    setOrders(existing ? String(existing.orders) : '')
  }, [date, existing?.amount, existing?.orders]) // eslint-disable-line react-hooks/exhaustive-deps

  const valid = isValidAmount(amount, true) && /^\d+$/.test(orders)
  async function save() {
    setBusy(true)
    const { error } = await supabase.rpc('daily_sale_save', { p_date: date, p_amount: amount, p_orders: Number(orders), p_note: existing?.note ?? null })
    setBusy(false)
    if (error) { toast.error(errorMessage(error)); return }
    qc.invalidateQueries({ queryKey: ['p1'] })
    toast.success(`${dayLabel(date)}: ${inr(amount, { whole: true })} · ${orders} orders ${existing ? 'updated' : 'saved'}`)
    ;(document.activeElement as HTMLElement | null)?.blur()
  }

  return (
    <section className="mb-4 rounded-2xl bg-white p-3 ring-1 ring-stone-200">
      <DatePick value={date} onChange={setDate} />
      <div className="grid grid-cols-[1fr_7rem] gap-2">
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-stone-700">Total sale</span>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-500">₹</span>
            <Input inputMode="decimal" enterKeyHint="next" className="h-12 pl-7 text-lg" value={amount} placeholder="0"
              onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (document.getElementById('sale-orders') as HTMLInputElement)?.focus() } }} />
          </div>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-stone-700">Orders</span>
          <Input id="sale-orders" inputMode="numeric" enterKeyHint="done" className="h-12 text-lg" value={orders} placeholder="0"
            onChange={e => setOrders(e.target.value.replace(/\D/g, ''))}
            onKeyDown={e => { if (e.key === 'Enter' && valid) { e.preventDefault(); save() } }} />
        </label>
      </div>
      <Button size="lg" className="mt-3 w-full" disabled={!valid} loading={busy} onClick={save}>
        {existing ? `Update ${dayLabel(date).toLowerCase()}’s sale` : `Save ${dayLabel(date).toLowerCase()}’s sale`}
      </Button>
      {existing && <p className="mt-2 text-center text-xs text-stone-500">Already entered for this day. Saving replaces it.</p>}
    </section>
  )
}

function DailyChart({ month, days }: { month: string; days: SaleDay[] }) {
  const all = eachDayOfInterval({ start: parseISO(month), end: endOfMonth(parseISO(month)) }).map(iso)
  const byDay = new Map(days.map(d => [d.sale_date, Number(d.amount)]))
  const max = Math.max(1, ...byDay.values())
  return (
    <section className="mb-4 rounded-2xl bg-white p-3 ring-1 ring-stone-200">
      <h3 className="mb-2 text-sm font-semibold text-stone-700">Daily sales</h3>
      <div className="flex h-24 items-end gap-[2px]">
        {all.map(d => {
          const v = byDay.get(d)
          return (
            <div key={d} title={`${format(parseISO(d), 'd MMM')}: ${v != null ? inr(v, { whole: true }) : 'not entered'}`}
              className={cn('flex-1 rounded-t-sm', v != null ? 'bg-brand-500' : 'bg-stone-100')}
              style={{ height: v != null ? `${Math.max(3, (v / max) * 100)}%` : '3%' }} />
          )
        })}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-stone-400"><span>1</span><span>{all.length}</span></div>
    </section>
  )
}

function EditDay({ day, onClose }: { day: SaleDay; onClose: () => void }) {
  const qc = useQueryClient()
  const [amount, setAmount] = useState(String(Number(day.amount)))
  const [orders, setOrders] = useState(String(day.orders))
  const [note, setNote] = useState(day.note ?? '')
  const [busy, setBusy] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)
  const valid = isValidAmount(amount, true) && /^\d+$/.test(orders)
  async function run(fn: () => PromiseLike<{ error: unknown }>, msg: string) {
    setBusy(true)
    const { error } = await fn()
    setBusy(false)
    if (error) { toast.error(errorMessage(error)); return }
    qc.invalidateQueries({ queryKey: ['p1'] })
    toast.success(msg)
    onClose()
  }
  const save = () => run(() => supabase.rpc('daily_sale_save', { p_date: day.sale_date, p_amount: amount, p_orders: Number(orders), p_note: note }), 'Saved')
  const del = () => run(() => supabase.rpc('daily_sale_delete', { p_date: day.sale_date }), 'Deleted')
  return (
    <Sheet open onClose={onClose} title={`Sale · ${format(parseISO(day.sale_date), 'EEE d MMM yyyy')}`} footer={
      confirmDel ? (
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setConfirmDel(false)}>Keep</Button>
          <Button variant="danger" className="flex-1" loading={busy} onClick={del}><Trash2 className="size-4" /> Delete</Button>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => setConfirmDel(true)} aria-label="Delete"><Trash2 className="size-4" /></Button>
          <Button size="lg" className="flex-1" disabled={!valid} loading={busy} onClick={save}>Save</Button>
        </div>
      )
    }>
      <div className="space-y-3">
        <div className="grid grid-cols-[1fr_7rem] gap-2">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-stone-700">Total sale</span>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-500">₹</span>
              <Input autoFocus inputMode="decimal" className="pl-7 text-lg" value={amount}
                onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))} />
            </div>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-stone-700">Orders</span>
            <Input inputMode="numeric" className="text-lg" value={orders} onChange={e => setOrders(e.target.value.replace(/\D/g, ''))} />
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-stone-700">Note (optional)</span>
          <Input value={note} maxLength={200} onChange={e => setNote(e.target.value)} placeholder="e.g. festival, closed early" />
        </label>
      </div>
    </Sheet>
  )
}
