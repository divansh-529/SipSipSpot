import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useInventoryItems, useProfiles, useSave, useSuppliers, nameMap } from '@/hooks/useData'
import { ItemForm, MovementForm, isLow } from '@/pages/Inventory'
import RecordActions from '@/components/RecordActions'
import { Button, Card, Empty, Spinner, Stat, cn } from '@/components/ui'
import { inr, qty } from '@/lib/money'
import { pretty } from '@/lib/dates'
import { MOVEMENT_LABELS, type StockMovement } from '@/lib/types'

export default function InventoryItemDetail() {
  const { id } = useParams<{ id: string }>()
  const { data: items, isLoading } = useInventoryItems()
  const { data: suppliers } = useSuppliers()
  const { data: partners } = useProfiles()
  const supplierName = nameMap(suppliers, s => s.name)
  const who = nameMap(partners, p => p.full_name)
  const [editing, setEditing] = useState(false)
  const [moving, setMoving] = useState(false)
  const item = items?.find(i => i.id === id)

  const q = useQuery({
    queryKey: ['stock_movements', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('stock_movements').select('*').eq('inventory_item_id', id!)
        .order('movement_date', { ascending: false }).order('created_at', { ascending: false }).limit(300)
      if (error) throw error
      return data as StockMovement[]
    },
  })
  const archive = useSave(async () => {
    const { error } = await supabase.from('inventory_items').update({ active: !item!.active }).eq('id', id!)
    if (error) throw error
  }, { invalidate: ['inventory_items'], success: 'Item updated' })

  if (isLoading) return <Spinner />
  if (!item) return <Empty title="Item not found" />

  return (
    <div>
      <Link to="/inventory" className="mb-3 inline-flex items-center gap-1 text-sm text-stone-600"><ArrowLeft className="size-4" /> Inventory</Link>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{item.name}</h1>
          <p className="text-sm text-stone-500">
            {item.category || 'Uncategorised'} · unit {item.base_unit}
            {item.supplier_id && <> · <Link className="hover:underline" to={`/suppliers/${item.supplier_id}`}>{supplierName(item.supplier_id)}</Link></>}
            {item.expiry_date && <> · expires {pretty(item.expiry_date)}</>}
          </p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => setMoving(true)}>Record movement</Button>
          <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button>
          <Button variant="ghost" onClick={() => archive.mutate(undefined)}>{item.active ? 'Archive' : 'Restore'}</Button>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
        <Stat label="In stock" value={qty(item.current_qty, item.base_unit)} tone={isLow(item) ? 'warn' : Number(item.current_qty) < 0 ? 'bad' : undefined} />
        <Stat label="Avg cost" value={`${inr(Number(item.avg_cost).toFixed(2))}/${item.base_unit}`} />
        <Stat label="Value" value={inr((Number(item.current_qty) * Number(item.avg_cost)).toFixed(2), { whole: true })} />
      </div>

      <h2 className="mb-2 font-semibold">Movement history</h2>
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title="No movements yet" /> : (
        <Card className="divide-y divide-stone-100">
          {q.data.map(m => (
            <div key={m.id} className={cn('flex items-center gap-3 px-3 py-2', m.status === 'void' && 'opacity-60')}>
              <div className="min-w-0 flex-1 text-sm">
                <div className={cn('font-medium', m.status === 'void' && 'line-through')}>
                  {MOVEMENT_LABELS[m.type]} · {qty(Math.abs(m.quantity), m.unit)}
                  {m.unit !== item.base_unit && <span className="text-stone-500"> (= {qty(Math.abs(m.qty_base), item.base_unit)})</span>}
                </div>
                <div className="text-xs text-stone-500">
                  {pretty(m.movement_date)} · {who(m.created_by)}
                  {m.purchase_id && <> · <Link className="text-brand-700" to={`/purchases/${m.purchase_id}`}>purchase</Link></>}
                  {m.reason && <> · {m.reason}</>}
                </div>
                {m.status === 'void' && <div className="text-xs text-red-600">Void: {m.void_reason}</div>}
              </div>
              <div className={cn('font-semibold tabular', m.qty_base >= 0 ? 'text-emerald-700' : 'text-red-700')}>
                {m.qty_base >= 0 ? '+' : '−'}{qty(Math.abs(m.qty_base))}
              </div>
              {m.purchase_id ? <span className="w-7" /> : <RecordActions table="stock_movements" id={m.id} status={m.status} invalidate={['inventory_items']} />}
            </div>
          ))}
        </Card>
      )}
      {editing && <ItemForm record={item} onClose={() => setEditing(false)} />}
      {moving && <MovementForm item={item} items={(items ?? []).filter(i => i.active)} onClose={() => setMoving(false)} />}
    </div>
  )
}
