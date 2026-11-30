import { uuid } from '@/lib/uuid'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Plus, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useMe } from '@/hooks/useAuth'
import {
  compressImage, uploadDocument, useInventoryItems, usePartners, usePaymentMethods, useSave, useSuppliers,
} from '@/hooks/useData'
import { fromPaise, inr, isValidAmount, isValidQty, toPaise } from '@/lib/money'
import { today } from '@/lib/dates'
import { errorMessage } from '@/lib/errors'
import { UNIT_FAMILY, UNITS, type PaidFrom, type Unit } from '@/lib/types'
import { AmountInput, Button, Field, FilePicker, Input, Segmented, Select, Sheet, Textarea } from '@/components/ui'
import { useQueryClient } from '@tanstack/react-query'

interface Line { key: string; itemId: string; qty: string; unit: Unit | ''; rate: string }
const newLine = (): Line => ({ key: uuid(), itemId: '', qty: '', unit: '', rate: '' })
const lineTotalP = (l: Line) => Math.round(Number(l.qty || 0) * toPaise(l.rate))

export default function PurchaseForm({ onClose }: { onClose: () => void }) {
  const { bizId, uid } = useMe()
  const nav = useNavigate()
  const qc = useQueryClient()
  const { data: suppliers = [] } = useSuppliers()
  const { data: items = [] } = useInventoryItems()
  const { data: methods = [] } = usePaymentMethods()
  const { data: partners = [] } = usePartners()

  const [requestId] = useState(() => uuid())
  const [supplierId, setSupplierId] = useState('')
  const [invoiceNo, setInvoiceNo] = useState('')
  const [date, setDate] = useState(today())
  const [lines, setLines] = useState<Line[]>([newLine()])
  const [charges, setCharges] = useState('')
  const [received, setReceived] = useState(true)
  const [paid, setPaid] = useState('')
  const [methodId, setMethodId] = useState('')
  const [paidBy, setPaidBy] = useState(uid)
  const [paidFrom, setPaidFrom] = useState<PaidFrom>('business')
  const [notes, setNotes] = useState('')
  const [file, setFile] = useState<File | null>(null)

  // inline "new supplier" / "new item"
  const [newSupplier, setNewSupplier] = useState<string | null>(null)
  const [newItem, setNewItem] = useState<{ lineKey: string; name: string; unit: Unit } | null>(null)

  useEffect(() => { if (!methodId && methods.length) setMethodId(methods[0].id) }, [methods, methodId])

  const subtotalP = lines.reduce((a, l) => a + lineTotalP(l), 0)
  const totalP = subtotalP + toPaise(charges)
  const paidP = toPaise(paid)

  const linesValid = lines.length > 0 && lines.every(l => l.itemId && l.unit && isValidQty(l.qty) && isValidAmount(l.rate, true))
  const valid = supplierId && linesValid && (!charges || isValidAmount(charges, true))
    && (!paid || (isValidAmount(paid, true) && paidP <= totalP)) && (!received ? paidP === 0 : true)

  function setLine(key: string, patch: Partial<Line>) {
    setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)))
  }

  async function createSupplier() {
    if (!newSupplier?.trim()) return
    const { data, error } = await supabase.from('suppliers').insert({ business_id: bizId, name: newSupplier.trim() }).select('id').single()
    if (error) { toast.error(errorMessage(error)); return }
    await qc.invalidateQueries({ queryKey: ['suppliers'] })
    setSupplierId(data.id)
    setNewSupplier(null)
  }

  async function createItem() {
    if (!newItem?.name.trim()) return
    const { data, error } = await supabase.from('inventory_items')
      .insert({ business_id: bizId, name: newItem.name.trim(), base_unit: newItem.unit, supplier_id: supplierId || null })
      .select('id').single()
    if (error) { toast.error(errorMessage(error)); return }
    await qc.invalidateQueries({ queryKey: ['inventory_items'] })
    setLine(newItem.lineKey, { itemId: data.id, unit: newItem.unit })
    setNewItem(null)
  }

  const save = useSave(async () => {
    const { data: purchaseId, error } = await supabase.rpc('create_purchase', {
      p: {
        client_request_id: requestId, supplier_id: supplierId, invoice_no: invoiceNo.trim(), purchase_date: date,
        charges: fromPaise(toPaise(charges)), notes: notes.trim(), confirm: received,
        items: lines.map(l => ({ inventory_item_id: l.itemId, quantity: l.qty, unit: l.unit, unit_rate: fromPaise(toPaise(l.rate)) })),
        payment: paidP > 0 ? { amount: fromPaise(paidP), payment_method_id: methodId, paid_by: paidBy, paid_from: paidFrom } : null,
      },
    })
    if (error) throw error
    if (file) {
      try {
        await uploadDocument({
          bizId, file: await compressImage(file), linkedType: 'purchase', linkedId: purchaseId as string, docDate: date,
          supplierId, amount: fromPaise(totalP), category: 'Purchase invoice', notes: invoiceNo || null,
        })
      } catch (e) {
        toast.error(`Purchase saved, but the bill failed to upload: ${errorMessage(e)}`)
      }
    }
    return purchaseId as string
  }, {
    invalidate: ['purchases', 'inventory_items', 'stock_movements', 'supplier_payments', 'documents'],
    success: received ? 'Purchase saved and stock updated' : 'Purchase saved as draft',
    onSuccess: id => { onClose(); nav(`/purchases/${id}`) },
  })

  return (
    <Sheet open wide onClose={onClose} title="Add purchase" footer={
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-stone-500">Total</div>
          <div className="text-lg font-semibold tabular">{inr(fromPaise(totalP))}</div>
        </div>
        <Button size="lg" disabled={!valid} loading={save.isPending} onClick={() => save.mutate(undefined)}>Save purchase</Button>
      </div>
    }>
      <div className="space-y-4">
        <Field label="Supplier">
          {newSupplier === null ? (
            <Select value={supplierId} onChange={e => e.target.value === '__new' ? setNewSupplier('') : setSupplierId(e.target.value)}>
              <option value="">Select supplier…</option>
              {suppliers.filter(s => s.active).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value="__new">+ New supplier…</option>
            </Select>
          ) : (
            <div className="flex gap-2">
              <Input autoFocus placeholder="Supplier name" value={newSupplier} onChange={e => setNewSupplier(e.target.value)} />
              <Button type="button" onClick={createSupplier} disabled={!newSupplier.trim()}>Add</Button>
              <Button type="button" variant="ghost" onClick={() => setNewSupplier(null)}>Cancel</Button>
            </div>
          )}
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Invoice no. (optional)"><Input value={invoiceNo} onChange={e => setInvoiceNo(e.target.value)} /></Field>
          <Field label="Date"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
        </div>

        <div>
          <span className="mb-1 block text-sm font-medium text-stone-700">Items</span>
          <div className="space-y-3">
            {lines.map((l, idx) => {
              const item = items.find(i => i.id === l.itemId)
              const units = item ? UNIT_FAMILY[item.base_unit] : UNITS
              return (
                <div key={l.key} className="rounded-xl border border-stone-200 p-3">
                  {newItem?.lineKey === l.key ? (
                    <div className="flex gap-2">
                      <Input autoFocus placeholder="New item name" value={newItem.name}
                        onChange={e => setNewItem({ ...newItem, name: e.target.value })} />
                      <Select className="w-24" value={newItem.unit} onChange={e => setNewItem({ ...newItem, unit: e.target.value as Unit })}>
                        {UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                      </Select>
                      <Button type="button" onClick={createItem} disabled={!newItem.name.trim()}>Add</Button>
                      <Button type="button" variant="ghost" onClick={() => setNewItem(null)}>✕</Button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <Select value={l.itemId} onChange={e => {
                        if (e.target.value === '__new') { setNewItem({ lineKey: l.key, name: '', unit: 'kg' }); return }
                        const it = items.find(i => i.id === e.target.value)
                        setLine(l.key, { itemId: e.target.value, unit: it?.base_unit ?? '' })
                      }}>
                        <option value="">Item {idx + 1}…</option>
                        {items.filter(i => i.active).map(i => <option key={i.id} value={i.id}>{i.name} ({i.base_unit})</option>)}
                        <option value="__new">+ New item…</option>
                      </Select>
                      {lines.length > 1 && (
                        <Button type="button" variant="ghost" aria-label="Remove line" onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))}>
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </div>
                  )}
                  <div className="mt-2 grid grid-cols-[1fr_5rem_1fr] gap-2">
                    <Input inputMode="decimal" placeholder="Qty" value={l.qty}
                      onChange={e => setLine(l.key, { qty: e.target.value.replace(/[^\d.]/g, '') })} />
                    <Select value={l.unit} onChange={e => setLine(l.key, { unit: e.target.value as Unit })}>
                      {!l.unit && <option value="">unit</option>}
                      {units.map(u => <option key={u} value={u}>{u}</option>)}
                    </Select>
                    <AmountInput placeholder={`Rate / ${l.unit || 'unit'}`} value={l.rate} onChange={v => setLine(l.key, { rate: v })} />
                  </div>
                  {lineTotalP(l) > 0 && <div className="mt-1 text-right text-xs text-stone-500 tabular">= {inr(fromPaise(lineTotalP(l)))}</div>}
                </div>
              )
            })}
          </div>
          <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => setLines(ls => [...ls, newLine()])}>
            <Plus className="size-4" /> Add item
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Taxes / delivery / other charges"><AmountInput value={charges} onChange={setCharges} placeholder="0" /></Field>
          <div className="rounded-xl bg-stone-50 px-3 py-2 text-sm">
            <div className="flex justify-between"><span className="text-stone-500">Items</span><span className="tabular">{inr(fromPaise(subtotalP))}</span></div>
            <div className="flex justify-between font-semibold"><span>Total</span><span className="tabular">{inr(fromPaise(totalP))}</span></div>
          </div>
        </div>

        <label className="flex items-start gap-3 rounded-xl bg-brand-50 p-3">
          <input type="checkbox" className="mt-1 size-4 accent-brand-600" checked={received} onChange={e => setReceived(e.target.checked)} />
          <span className="text-sm">
            <span className="font-medium text-brand-800">Goods received: add to stock now</span>
            <span className="block text-xs text-stone-600">Untick to save as a draft and confirm when the goods arrive.</span>
          </span>
        </label>

        {received && (
          <div className="space-y-3 rounded-xl border border-stone-200 p-3">
            <Field label="Paid now" hint={paidP === 0 ? 'Leave empty if bought on credit.' : paidP < totalP ? `${inr(fromPaise(totalP - paidP))} will remain due to the supplier.` : 'Fully paid.'}
              error={paidP > totalP ? 'Cannot be more than the total' : null}>
              <div className="flex gap-2">
                <AmountInput className="flex-1" value={paid} onChange={setPaid} placeholder="0" />
                <Button type="button" variant="secondary" onClick={() => setPaid(fromPaise(totalP))} disabled={totalP === 0}>Full</Button>
              </div>
            </Field>
            {paidP > 0 && (
              <>
                <Segmented value={methodId} onChange={setMethodId} options={methods.map(m => ({ value: m.id, label: m.name }))} />
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Paid by">
                    <Select value={paidBy ?? ''} onChange={e => setPaidBy(e.target.value)}>
                      {partners.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                    </Select>
                  </Field>
                  <Field label="Whose money?">
                    <Select value={paidFrom} onChange={e => setPaidFrom(e.target.value as PaidFrom)}>
                      <option value="business">Café money</option>
                      <option value="partner_personal">Partner’s own pocket</option>
                    </Select>
                  </Field>
                </div>
              </>
            )}
          </div>
        )}

        <FilePicker file={file} onChange={setFile} label="Attach invoice / bill" />
        <Field label="Notes (optional)"><Textarea value={notes} onChange={e => setNotes(e.target.value)} /></Field>
      </div>
    </Sheet>
  )
}
