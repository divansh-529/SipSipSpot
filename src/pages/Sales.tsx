import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useProfiles, usePaymentMethods, nameMap } from '@/hooks/useData'
import { useQuickAdd } from '@/components/QuickAdd'
import DateRangeBar, { useDateRange } from '@/components/DateRangeBar'
import RecordActions from '@/components/RecordActions'
import { Button, Card, Empty, ErrorBox, PageHeader, Spinner, Stat, cn } from '@/components/ui'
import { inr, sumAmounts, toPaise, fromPaise } from '@/lib/money'
import { pretty } from '@/lib/dates'
import { downloadCsv } from '@/lib/csv'
import { CHANNELS, type Sale } from '@/lib/types'

export default function Sales() {
  const qa = useQuickAdd()
  const [range, setRange] = useDateRange('month')
  const [showVoid, setShowVoid] = useState(false)
  const { data: methods } = usePaymentMethods(true)
  const { data: partners } = useProfiles()
  const methodName = nameMap(methods, m => m.name)
  const who = nameMap(partners, p => p.full_name)

  const q = useQuery({
    queryKey: ['sales', range.from, range.to],
    queryFn: async () => {
      const { data, error } = await supabase.from('sales').select('*')
        .gte('sale_date', range.from).lte('sale_date', range.to)
        .order('sale_date', { ascending: false }).order('created_at', { ascending: false })
      if (error) throw error
      return data as Sale[]
    },
  })

  const all = q.data ?? []
  const active = all.filter(s => s.status === 'active')
  const rows = showVoid ? all : active

  // payment-method totals (reconciliation, PRD §11)
  const byMethod = new Map<string, number>()
  active.forEach(s => s.payments.forEach(p => byMethod.set(p.method_id, (byMethod.get(p.method_id) ?? 0) + toPaise(p.amount))))
  const channel = (c: string) => CHANNELS.find(x => x.value === c)?.label ?? c

  function exportCsv() {
    const mids = [...byMethod.keys()]
    downloadCsv(`sales_${range.from}_to_${range.to}.csv`, rows, [
      { header: 'Date', value: s => s.sale_date },
      { header: 'Gross', value: s => s.gross },
      { header: 'Discount', value: s => s.discount },
      { header: 'Refund', value: s => s.refund },
      { header: 'Net', value: s => s.net },
      { header: 'Orders', value: s => s.order_count },
      { header: 'Channel', value: s => channel(s.channel) },
      ...mids.map(id => ({ header: methodName(id), value: (s: Sale) => s.payments.find(p => p.method_id === id)?.amount ?? '0' })),
      { header: 'Recorded by', value: s => who(s.recorded_by) },
      { header: 'Notes', value: s => s.notes },
      { header: 'Status', value: s => s.status },
      { header: 'Void reason', value: s => s.void_reason },
    ])
  }

  return (
    <div>
      <PageHeader title="Sales" actions={<>
        <Button variant="secondary" onClick={exportCsv} disabled={!rows.length}><Download className="size-4" /> CSV</Button>
        <Button onClick={() => qa.addSale()}><Plus className="size-4" /> Add sale</Button>
      </>} />
      <DateRangeBar value={range} onChange={setRange} />

      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
            <Stat label="Net sales" value={inr(sumAmounts(active.map(s => s.net)), { whole: true })} />
            <Stat label="Gross" value={inr(sumAmounts(active.map(s => s.gross)), { whole: true })} />
            <Stat label="Discounts + refunds" value={inr(sumAmounts(active.flatMap(s => [s.discount, s.refund])), { whole: true })} />
            <Stat label="Orders" value={active.reduce((a, s) => a + s.order_count, 0)} />
          </div>
          {byMethod.size > 0 && (
            <Card className="mb-4 flex flex-wrap gap-x-6 gap-y-1 px-4 py-3 text-sm">
              {[...byMethod.entries()].map(([id, p]) => (
                <span key={id}><span className="text-stone-500">{methodName(id)}:</span> <span className="font-semibold tabular">{inr(fromPaise(p))}</span></span>
              ))}
            </Card>
          )}

          <div className="mb-2 flex justify-end">
            <label className="flex items-center gap-2 text-sm text-stone-600">
              <input type="checkbox" className="accent-brand-600" checked={showVoid} onChange={e => setShowVoid(e.target.checked)} /> Show voided
            </label>
          </div>

          {rows.length === 0 ? <Empty title="No sales in this period">Tap “Add sale” to record today’s sales.</Empty> : (
            <div className="space-y-2">
              {rows.map(s => (
                <Card key={s.id} className={cn('flex items-start gap-3 p-3', s.status === 'void' && 'opacity-60')}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={cn('font-semibold', s.status === 'void' && 'line-through')}>{pretty(s.sale_date)}</span>
                      <span className={cn('text-lg font-semibold tabular', s.status === 'void' && 'line-through')}>{inr(s.net)}</span>
                    </div>
                    <div className="mt-0.5 text-xs text-stone-500">
                      {s.order_count} orders · {channel(s.channel)} · by {who(s.recorded_by)}
                      {(s.discount > 0 || s.refund > 0) && <> · gross {inr(s.gross)}</>}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-stone-600">
                      {s.payments.map(p => <span key={p.method_id}>{methodName(p.method_id)} {inr(p.amount)}</span>)}
                    </div>
                    {s.notes && <div className="mt-1 text-xs text-stone-500">{s.notes}</div>}
                    {s.status === 'void' && <div className="mt-1 text-xs text-red-600">Void: {s.void_reason}</div>}
                    {s.updated_at && s.status === 'active' && <div className="mt-1 text-xs text-amber-700">Corrected · see activity log</div>}
                  </div>
                  <RecordActions table="sales" id={s.id} status={s.status} onCorrect={() => qa.addSale(s)} />
                </Card>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
