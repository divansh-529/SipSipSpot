import { uuid } from '@/lib/uuid'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Download, Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useMe } from '@/hooks/useAuth'
import { useInventoryItems, useSave, useSuppliers } from '@/hooks/useData'
import { AmountInput, Badge, Button, Card, Empty, Field, Input, PageHeader, Segmented, Select, Sheet, Spinner, Stat, Textarea, cn } from '@/components/ui'
import { fromPaise, inr, isValidAmount, isValidQty, qty, toPaise } from '@/lib/money'
import { today } from '@/lib/dates'
import { downloadCsv } from '@/lib/csv'
import { isDuplicateSubmit } from '@/lib/errors'
import { MOVEMENT_LABELS, UNIT_FAMILY, UNITS, type InventoryItem, type MovementType, type Unit } from '@/lib/types'

type Filter = 'all' | 'low' | 'expiring'

export const isLow = (i: InventoryItem) => i.active && Number(i.min_stock) > 0 && Number(i.current_qty) <= Number(i.min_stock)
const isExpiring = (i: InventoryItem) => {
  if (!i.expiry_date) return false
  const days = (new Date(i.expiry_date).getTime() - Date.now()) / 86_400_000
  return days <= 7
}

export default function Inventory() {
  const { data: items, isLoading } = useInventoryItems()
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<InventoryItem | 'new' | null>(null)
  const [moving, setMoving] = useState<InventoryItem | null | 'pick'>(null)

  const s = search.trim().toLowerCase()
  const active = (items ?? []).filter(i => i.active)
  const rows = active.filter(i =>
    (filter === 'all' || (filter === 'low' && isLow(i)) || (filter === 'expiring' && isExpiring(i))) &&
    (!s || i.name.toLowerCase().includes(s) || i.category?.toLowerCase().includes(s)))
  const stockValue = active.reduce((a, i) => a + Math.max(0, Number(i.current_qty)) * Number(i.avg_cost), 0)

  function exportCsv() {
    downloadCsv(`stock_${today()}.csv`, rows, [
      { header: 'Item', value: i => i.name },
      { header: 'Category', value: i => i.category },
      { header: 'Quantity', value: i => i.current_qty },
      { header: 'Unit', value: i => i.base_unit },
      { header: 'Avg cost per unit', value: i => Number(i.avg_cost).toFixed(2) },
      { header: 'Stock value', value: i => (Number(i.current_qty) * Number(i.avg_cost)).toFixed(2) },
      { header: 'Minimum', value: i => i.min_stock },
      { header: 'Low', value: i => (isLow(i) ? 'yes' : '') },
      { header: 'Expiry', value: i => i.expiry_date },
    ])
  }

  return (
    <div>
      <PageHeader title="Inventory" actions={<>
        <Button variant="secondary" onClick={exportCsv} disabled={!rows.length}><Download className="size-4" /> CSV</Button>
        <Button variant="secondary" onClick={() => setEditing('new')}><Plus className="size-4" /> Item</Button>
        <Button onClick={() => setMoving('pick')}>Record stock use</Button>
      </>} />
      <div className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
        <Stat label="Items" value={active.length} />
        <Stat label="Low stock" value={active.filter(isLow).length} tone={active.some(isLow) ? 'warn' : undefined} onClick={() => setFilter('low')} />
        <Stat label="Stock value" value={inr(stockValue.toFixed(2), { whole: true })} sub="at average cost" />
      </div>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row">
        <Segmented<Filter> value={filter} onChange={setFilter} options={[
          { value: 'all', label: 'All' }, { value: 'low', label: 'Low stock' }, { value: 'expiring', label: 'Expiring ≤7 days' },
        ]} />
        <Input placeholder="Search items" value={search} onChange={e => setSearch(e.target.value)} />
      </div>

      {isLoading ? <Spinner /> : rows.length === 0 ? <Empty title="No items">Add items here or while entering a purchase.</Empty> : (
        <div className="grid gap-2 sm:grid-cols-2">
          {rows.map(i => (
            <Card key={i.id} className="flex items-center gap-3 p-3">
              <Link to={`/inventory/${i.id}`} className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-semibold">{i.name}</span>
                  {isLow(i) && <AlertTriangle className="size-4 shrink-0 text-amber-600" />}
                  {isExpiring(i) && <Badge tone="bad">Expiry</Badge>}
                </div>
                <div className="text-xs text-stone-500">{i.category || 'Uncategorised'} · min {qty(i.min_stock, i.base_unit)}</div>
              </Link>
              <div className={cn('text-right font-semibold tabular', Number(i.current_qty) < 0 ? 'text-red-700' : isLow(i) ? 'text-amber-700' : '')}>
                {qty(i.current_qty, i.base_unit)}
              </div>
              <Button size="sm" variant="secondary" onClick={() => setMoving(i)}>±</Button>
            </Card>
          ))}
        </div>
      )}

      {editing && <ItemForm record={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {moving && <MovementForm item={moving === 'pick' ? undefined : moving} items={active} onClose={() => setMoving(null)} />}
    </div>
  )
}

export function ItemForm({ record, onClose }: { record?: InventoryItem; onClose: () => void }) {
  const { bizId } = useMe()
  const { data: suppliers = [] } = useSuppliers()
  const [name, setName] = useState(record?.name ?? '')
  const [category, setCategory] = useState(record?.category ?? '')
  const [unit, setUnit] = useState<Unit>(record?.base_unit ?? 'kg')
  const [minStock, setMinStock] = useState(record ? String(Number(record.min_stock)) : '')
  const [supplierId, setSupplierId] = useState(record?.supplier_id ?? '')
  const [expiry, setExpiry] = useState(record?.expiry_date ?? '')
  const save = useSave(async () => {
    const row = {
      name: name.trim(), category: category.trim() || null, min_stock: minStock || '0',
      supplier_id: supplierId || null, expiry_date: expiry || null,
    }
    const { error } = record
      ? await supabase.from('inventory_items').update(row).eq('id', record.id)
      : await supabase.from('inventory_items').insert({ ...row, base_unit: unit, business_id: bizId })
    if (error) throw error
  }, { invalidate: ['inventory_items'], success: 'Item saved', onSuccess: onClose })
  const valid = name.trim() && (!minStock || /^\d+(\.\d{1,3})?$/.test(minStock))

  return (
    <Sheet open onClose={onClose} title={record ? 'Edit item' : 'New inventory item'} footer={
      <Button size="lg" className="w-full" disabled={!valid} loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button>
    }>
      <div className="space-y-3">
        <Field label="Name"><Input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Milk" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category"><Input value={category} onChange={e => setCategory(e.target.value)} placeholder="e.g. Dairy" /></Field>
          <Field label="Stock unit" hint={record ? 'Cannot change after creation' : 'kg ↔ g and l ↔ ml convert automatically'}>
            <Select value={unit} disabled={Boolean(record)} onChange={e => setUnit(e.target.value as Unit)}>
              {UNITS.map(u => <option key={u} value={u}>{u}</option>)}
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Minimum stock (${unit})`} hint="Alert when stock falls to this level">
            <Input inputMode="decimal" value={minStock} onChange={e => setMinStock(e.target.value.replace(/[^\d.]/g, ''))} />
          </Field>
          <Field label="Expiry date (optional)"><Input type="date" value={expiry} onChange={e => setExpiry(e.target.value)} /></Field>
        </div>
        <Field label="Usual supplier">
          <Select value={supplierId} onChange={e => setSupplierId(e.target.value)}>
            <option value="">—</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
      </div>
    </Sheet>
  )
}

const MOVE_TYPES: MovementType[] = ['usage', 'wastage', 'in', 'out', 'return', 'adjustment']

export function MovementForm({ item: initial, items, onClose }: { item?: InventoryItem; items: InventoryItem[]; onClose: () => void }) {
  const { bizId } = useMe()
  const [requestId] = useState(() => uuid())
  const [itemId, setItemId] = useState(initial?.id ?? '')
  const item = items.find(i => i.id === itemId)
  const [type, setType] = useState<MovementType>('usage')
  const [quantity, setQuantity] = useState('')
  const [unit, setUnit] = useState<Unit | ''>(initial?.base_unit ?? '')
  const [rate, setRate] = useState('')
  const [date, setDate] = useState(today())
  const [reason, setReason] = useState('')
  useEffect(() => { if (item && (!unit || !UNIT_FAMILY[item.base_unit].includes(unit as Unit))) setUnit(item.base_unit) }, [item, unit])

  const needsReason = type === 'adjustment'
  const valid = item && unit && isValidQty(quantity, type === 'adjustment')
    && (!needsReason || reason.trim().length >= 3) && (type !== 'in' || !rate || isValidAmount(rate, true))

  const save = useSave(async () => {
    const { error } = await supabase.from('stock_movements').insert({
      business_id: bizId, inventory_item_id: itemId, movement_date: date, type, quantity, unit,
      unit_rate: type === 'in' && rate ? fromPaise(toPaise(rate)) : null, reason: reason.trim() || null, client_request_id: requestId,
    })
    if (error && !isDuplicateSubmit(error)) throw error
  }, { invalidate: ['inventory_items', 'stock_movements'], success: 'Stock updated', onSuccess: onClose })

  return (
    <Sheet open onClose={onClose} title="Record stock movement" footer={
      <Button size="lg" className="w-full" disabled={!valid} loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button>
    }>
      <div className="space-y-4">
        <Field label="Item" hint={item ? `In stock: ${qty(item.current_qty, item.base_unit)}` : undefined}>
          <Select value={itemId} onChange={e => setItemId(e.target.value)}>
            <option value="">Select item…</option>
            {items.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
          </Select>
        </Field>
        <div>
          <span className="mb-1 block text-sm font-medium text-stone-700">Type</span>
          <div className="grid grid-cols-3 gap-1.5">
            {MOVE_TYPES.map(t => (
              <button key={t} type="button" onClick={() => setType(t)}
                className={cn('rounded-xl border px-2 py-2 text-sm', type === t ? 'border-brand-600 bg-brand-600 text-white' : 'border-stone-300 bg-white')}>
                {MOVEMENT_LABELS[t]}
              </button>
            ))}
          </div>
          {type === 'in' && <p className="mt-1 text-xs text-stone-500">For goods bought from a supplier, use Add purchase instead so the bill and payment are tracked.</p>}
          {type === 'adjustment' && <p className="mt-1 text-xs text-stone-500">Use + to add or − to remove, e.g. −0.5 after a stock count.</p>}
        </div>
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <Field label="Quantity">
            <Input autoFocus inputMode="decimal" value={quantity}
              onChange={e => setQuantity(e.target.value.replace(type === 'adjustment' ? /[^\d.-]/g : /[^\d.]/g, ''))} />
          </Field>
          <Field label="Unit">
            <Select value={unit} onChange={e => setUnit(e.target.value as Unit)}>
              {(item ? UNIT_FAMILY[item.base_unit] : UNITS).map(u => <option key={u} value={u}>{u}</option>)}
            </Select>
          </Field>
        </div>
        {type === 'in' && <Field label={`Cost per ${unit || 'unit'} (optional)`}><AmountInput value={rate} onChange={setRate} /></Field>}
        <Field label="Date"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
        <Field label={needsReason ? 'Reason (required)' : 'Note (optional)'}>
          <Textarea value={reason} onChange={e => setReason(e.target.value)} placeholder={type === 'wastage' ? 'e.g. Milk spoiled' : ''} />
        </Field>
      </div>
    </Sheet>
  )
}
