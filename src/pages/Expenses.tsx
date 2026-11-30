import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, Paperclip, Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCategories, useProfiles, usePaymentMethods, nameMap, openDocument } from '@/hooks/useData'
import { useQuickAdd } from '@/components/QuickAdd'
import DateRangeBar, { useDateRange } from '@/components/DateRangeBar'
import RecordActions from '@/components/RecordActions'
import { Badge, Button, Card, Empty, ErrorBox, Input, PageHeader, Select, Spinner, Stat, cn } from '@/components/ui'
import { inr, sumAmounts, toPaise, fromPaise } from '@/lib/money'
import { pretty } from '@/lib/dates'
import { downloadCsv } from '@/lib/csv'
import type { Expense } from '@/lib/types'

export default function Expenses() {
  const qa = useQuickAdd()
  const [range, setRange] = useDateRange('month')
  const [categoryId, setCategoryId] = useState('')
  const [search, setSearch] = useState('')
  const [showVoid, setShowVoid] = useState(false)
  const { data: categories } = useCategories(true)
  const { data: methods } = usePaymentMethods(true)
  const { data: partners } = useProfiles()
  const catName = nameMap(categories, c => c.name)
  const methodName = nameMap(methods, m => m.name)
  const who = nameMap(partners, p => p.full_name)

  const q = useQuery({
    queryKey: ['expenses', range.from, range.to],
    queryFn: async () => {
      const { data, error } = await supabase.from('expenses').select('*')
        .gte('expense_date', range.from).lte('expense_date', range.to)
        .order('expense_date', { ascending: false }).order('created_at', { ascending: false })
      if (error) throw error
      return data as Expense[]
    },
  })
  const docs = useQuery({
    queryKey: ['documents', 'expense-links', range.from, range.to],
    queryFn: async () => {
      const { data, error } = await supabase.from('documents').select('linked_id, storage_path')
        .eq('linked_type', 'expense').eq('status', 'active').gte('doc_date', range.from).lte('doc_date', range.to)
      if (error) throw error
      return new Map((data ?? []).map(d => [d.linked_id as string, d.storage_path as string]))
    },
  })

  const s = search.trim().toLowerCase()
  const all = (q.data ?? []).filter(e =>
    (!categoryId || e.category_id === categoryId) &&
    (!s || [e.title, e.vendor, e.notes, String(e.amount)].some(v => v?.toLowerCase().includes(s))))
  const active = all.filter(e => e.status === 'active')
  const rows = showVoid ? all : active

  const byCat = new Map<string, number>()
  active.forEach(e => byCat.set(e.category_id, (byCat.get(e.category_id) ?? 0) + toPaise(e.amount)))
  const topCats = [...byCat.entries()].sort((a, b) => b[1] - a[1])

  function exportCsv() {
    downloadCsv(`expenses_${range.from}_to_${range.to}.csv`, rows, [
      { header: 'Date', value: e => e.expense_date },
      { header: 'Title', value: e => e.title },
      { header: 'Category', value: e => catName(e.category_id) },
      { header: 'Amount', value: e => e.amount },
      { header: 'Payment method', value: e => methodName(e.payment_method_id) },
      { header: 'Paid by', value: e => who(e.paid_by) },
      { header: 'Paid from', value: e => (e.paid_from === 'business' ? 'Café money' : 'Partner personal') },
      { header: 'Vendor', value: e => e.vendor },
      { header: 'Notes', value: e => e.notes },
      { header: 'Receipt', value: e => (docs.data?.has(e.id) ? 'yes' : 'no') },
      { header: 'Status', value: e => e.status },
      { header: 'Void reason', value: e => e.void_reason },
    ])
  }

  return (
    <div>
      <PageHeader title="Expenses" actions={<>
        <Button variant="secondary" onClick={exportCsv} disabled={!rows.length}><Download className="size-4" /> CSV</Button>
        <Button onClick={() => qa.addExpense()}><Plus className="size-4" /> Add expense</Button>
      </>} />
      <DateRangeBar value={range} onChange={setRange} />
      <div className="mb-4 grid grid-cols-2 gap-2">
        <Select value={categoryId} onChange={e => setCategoryId(e.target.value)}>
          <option value="">All categories</option>
          {categories?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Input placeholder="Search title, vendor, amount" value={search} onChange={e => setSearch(e.target.value)} />
      </div>

      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
            <Stat label="Total expenses" value={inr(sumAmounts(active.map(e => e.amount)), { whole: true })} sub={`${active.length} entries`} />
            {topCats.slice(0, 3).map(([id, p]) => <Stat key={id} label={catName(id)} value={inr(fromPaise(p), { whole: true })} />)}
          </div>

          <div className="mb-2 flex justify-end">
            <label className="flex items-center gap-2 text-sm text-stone-600">
              <input type="checkbox" className="accent-brand-600" checked={showVoid} onChange={e => setShowVoid(e.target.checked)} /> Show voided
            </label>
          </div>

          {rows.length === 0 ? <Empty title="No expenses found" /> : (
            <div className="space-y-2">
              {rows.map(e => {
                const doc = docs.data?.get(e.id)
                return (
                  <Card key={e.id} className={cn('flex items-start gap-3 p-3', e.status === 'void' && 'opacity-60')}>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className={cn('truncate font-semibold', e.status === 'void' && 'line-through')}>{e.title}</span>
                        <span className={cn('shrink-0 text-lg font-semibold tabular', e.status === 'void' && 'line-through')}>{inr(e.amount)}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-500">
                        <Badge>{catName(e.category_id)}</Badge>
                        <span>{pretty(e.expense_date)}</span>·<span>{methodName(e.payment_method_id)}</span>·<span>{who(e.paid_by)}</span>
                        {e.paid_from === 'partner_personal' && <Badge tone="warn">Own pocket</Badge>}
                        {e.vendor && <span>· {e.vendor}</span>}
                      </div>
                      {doc && (
                        <button className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand-700" onClick={() => openDocument(doc)}>
                          <Paperclip className="size-3" /> View receipt
                        </button>
                      )}
                      {e.status === 'void' && <div className="mt-1 text-xs text-red-600">Void: {e.void_reason}</div>}
                      {e.updated_at && e.status === 'active' && <div className="mt-1 text-xs text-amber-700">Corrected · see activity log</div>}
                    </div>
                    <RecordActions table="expenses" id={e.id} status={e.status} onCorrect={() => qa.addExpense(e)} />
                  </Card>
                )
              })}
            </div>
          )}
        </>
      )}
    </div>
  )
}
