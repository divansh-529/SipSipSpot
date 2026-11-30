import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Download, Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useSuppliers, nameMap } from '@/hooks/useData'
import { useQuickAdd } from '@/components/QuickAdd'
import DateRangeBar, { useDateRange } from '@/components/DateRangeBar'
import { Badge, Button, Card, Empty, ErrorBox, PageHeader, Segmented, Spinner, Stat, cn } from '@/components/ui'
import { inr, sumAmounts } from '@/lib/money'
import { pretty } from '@/lib/dates'
import { downloadCsv } from '@/lib/csv'
import type { Purchase } from '@/lib/types'

export function PaymentBadge({ p }: { p: Pick<Purchase, 'status' | 'payment_status'> }) {
  if (p.status === 'void') return <Badge tone="bad">Void</Badge>
  if (p.status === 'draft') return <Badge tone="info">Draft</Badge>
  return p.payment_status === 'paid' ? <Badge tone="good">Paid</Badge>
    : p.payment_status === 'partial' ? <Badge tone="warn">Part paid</Badge> : <Badge tone="bad">Unpaid</Badge>
}

type Filter = 'all' | 'due' | 'draft' | 'void'

export default function Purchases() {
  const qa = useQuickAdd()
  const [range, setRange] = useDateRange('month')
  const [filter, setFilter] = useState<Filter>('all')
  const { data: suppliers } = useSuppliers()
  const supplierName = nameMap(suppliers, s => s.name)

  const q = useQuery({
    queryKey: ['purchases', range.from, range.to],
    queryFn: async () => {
      const { data, error } = await supabase.from('purchases').select('*')
        .gte('purchase_date', range.from).lte('purchase_date', range.to)
        .order('purchase_date', { ascending: false }).order('created_at', { ascending: false })
      if (error) throw error
      return data as Purchase[]
    },
  })

  const all = q.data ?? []
  const confirmed = all.filter(p => p.status === 'confirmed')
  const rows = all.filter(p =>
    filter === 'all' ? p.status !== 'void'
      : filter === 'due' ? p.status === 'confirmed' && p.balance_due > 0
        : p.status === filter)

  function exportCsv() {
    downloadCsv(`purchases_${range.from}_to_${range.to}.csv`, rows, [
      { header: 'Date', value: p => p.purchase_date },
      { header: 'Supplier', value: p => supplierName(p.supplier_id) },
      { header: 'Invoice no', value: p => p.invoice_no },
      { header: 'Items subtotal', value: p => p.subtotal },
      { header: 'Charges', value: p => p.charges },
      { header: 'Total', value: p => p.total },
      { header: 'Paid', value: p => p.amount_paid },
      { header: 'Balance due', value: p => p.balance_due },
      { header: 'Payment status', value: p => p.payment_status },
      { header: 'Status', value: p => p.status },
      { header: 'Notes', value: p => p.notes },
    ])
  }

  return (
    <div>
      <PageHeader title="Purchases" subtitle="Supplier bills. Confirmed purchases add to stock." actions={<>
        <Button variant="secondary" onClick={exportCsv} disabled={!rows.length}><Download className="size-4" /> CSV</Button>
        <Button onClick={qa.addPurchase}><Plus className="size-4" /> Add purchase</Button>
      </>} />
      <DateRangeBar value={range} onChange={setRange} />

      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : (
        <>
          <div className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
            <Stat label="Purchased" value={inr(sumAmounts(confirmed.map(p => p.total)), { whole: true })} sub={`${confirmed.length} bills`} />
            <Stat label="Paid" value={inr(sumAmounts(confirmed.map(p => p.amount_paid)), { whole: true })} />
            <Stat label="Still due" value={inr(sumAmounts(confirmed.map(p => p.balance_due)), { whole: true })} tone="bad" />
          </div>
          <Segmented<Filter> className="mb-3" value={filter} onChange={setFilter} options={[
            { value: 'all', label: 'All' }, { value: 'due', label: 'Unpaid / part paid' }, { value: 'draft', label: 'Drafts' }, { value: 'void', label: 'Voided' },
          ]} />
          {rows.length === 0 ? <Empty title="No purchases here" /> : (
            <div className="space-y-2">
              {rows.map(p => (
                <Link key={p.id} to={`/purchases/${p.id}`} className="block">
                  <Card className={cn('p-3 hover:border-brand-300', p.status === 'void' && 'opacity-60')}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-semibold">{supplierName(p.supplier_id)}</span>
                      <span className="shrink-0 text-lg font-semibold tabular">{inr(p.total)}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                      <PaymentBadge p={p} />
                      <span>{pretty(p.purchase_date)}</span>
                      {p.invoice_no && <span>· #{p.invoice_no}</span>}
                      {p.status === 'confirmed' && p.balance_due > 0 && <span className="font-medium text-red-700">· {inr(p.balance_due)} due</span>}
                    </div>
                  </Card>
                </Link>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
