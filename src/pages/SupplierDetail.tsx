import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useSave, useSuppliers } from '@/hooks/useData'
import { SupplierForm, CallLink } from '@/pages/Suppliers'
import { PaymentBadge } from '@/pages/Purchases'
import { Button, Card, Empty, Spinner, Stat, cn } from '@/components/ui'
import { inr, sumAmounts } from '@/lib/money'
import { pretty } from '@/lib/dates'
import type { Purchase } from '@/lib/types'

export default function SupplierDetail() {
  const { id } = useParams<{ id: string }>()
  const { data: suppliers, isLoading } = useSuppliers()
  const [editing, setEditing] = useState(false)
  const supplier = suppliers?.find(s => s.id === id)
  const q = useQuery({
    queryKey: ['purchases', 'by-supplier', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('purchases').select('*').eq('supplier_id', id!).order('purchase_date', { ascending: false })
      if (error) throw error
      return data as Purchase[]
    },
  })
  const toggle = useSave(async () => {
    const { error } = await supabase.from('suppliers').update({ active: !supplier!.active }).eq('id', id!)
    if (error) throw error
  }, { invalidate: ['suppliers'], success: 'Supplier updated' })

  if (isLoading) return <Spinner />
  if (!supplier) return <Empty title="Supplier not found" />
  const confirmed = (q.data ?? []).filter(p => p.status === 'confirmed')

  return (
    <div>
      <Link to="/suppliers" className="mb-3 inline-flex items-center gap-1 text-sm text-stone-600"><ArrowLeft className="size-4" /> Suppliers</Link>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{supplier.name}</h1>
          <div className="mt-1 flex flex-wrap gap-3 text-sm text-stone-500">
            <CallLink phone={supplier.phone} />
            {supplier.email && <span>{supplier.email}</span>}
            {supplier.gstin && <span>GSTIN {supplier.gstin}</span>}
          </div>
          {supplier.address && <p className="mt-1 text-sm text-stone-500">{supplier.address}</p>}
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button>
          <Button variant="ghost" onClick={() => toggle.mutate(undefined)}>{supplier.active ? 'Mark inactive' : 'Mark active'}</Button>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
        <Stat label="Total purchased" value={inr(sumAmounts(confirmed.map(p => p.total)), { whole: true })} />
        <Stat label="Paid" value={inr(sumAmounts(confirmed.map(p => p.amount_paid)), { whole: true })} />
        <Stat label="Due" value={inr(sumAmounts(confirmed.map(p => p.balance_due)), { whole: true })} tone="bad" />
      </div>

      <h2 className="mb-2 font-semibold">Purchase history</h2>
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title="No purchases yet" /> : (
        <div className="space-y-2">
          {q.data.map(p => (
            <Link key={p.id} to={`/purchases/${p.id}`} className="block">
              <Card className={cn('flex items-center justify-between gap-2 p-3 hover:border-brand-300', p.status === 'void' && 'opacity-60')}>
                <div className="text-sm">
                  <div className="font-medium">{pretty(p.purchase_date)} {p.invoice_no && <span className="text-stone-500">#{p.invoice_no}</span>}</div>
                  <div className="mt-0.5"><PaymentBadge p={p} /></div>
                </div>
                <div className="text-right">
                  <div className="font-semibold tabular">{inr(p.total)}</div>
                  {p.status === 'confirmed' && p.balance_due > 0 && <div className="text-xs text-red-700">{inr(p.balance_due)} due</div>}
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
      {editing && <SupplierForm record={supplier} onClose={() => setEditing(false)} />}
    </div>
  )
}
