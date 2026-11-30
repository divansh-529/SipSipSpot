import { uuid } from '@/lib/uuid'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Paperclip } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { useMe } from '@/hooks/useAuth'
import {
  compressImage, openDocument, uploadDocument, useInventoryItems, useLinkedDocuments, useProfiles, usePartners, usePaymentMethods, useSave, useSuppliers, nameMap,
} from '@/hooks/useData'
import RecordActions from '@/components/RecordActions'
import { PaymentBadge } from '@/pages/Purchases'
import { AmountInput, Button, Card, ErrorBox, Field, FilePicker, Input, ReasonDialog, Segmented, Select, Sheet, Spinner, Table, Td, Th, cn } from '@/components/ui'
import { fromPaise, inr, isValidAmount, qty, toPaise } from '@/lib/money'
import { pretty, today } from '@/lib/dates'
import { isDuplicateSubmit } from '@/lib/errors'
import type { PaidFrom, Purchase, PurchaseItem, SupplierPayment } from '@/lib/types'

export default function PurchaseDetail() {
  const { id } = useParams<{ id: string }>()
  const { bizId } = useMe()
  const { data: suppliers } = useSuppliers()
  const { data: items } = useInventoryItems()
  const { data: methods } = usePaymentMethods(true)
  const { data: partners } = useProfiles()
  const supplierName = nameMap(suppliers, s => s.name)
  const itemName = nameMap(items, i => i.name)
  const methodName = nameMap(methods, m => m.name)
  const who = nameMap(partners, p => p.full_name)
  const [paying, setPaying] = useState(false)
  const [voiding, setVoiding] = useState(false)
  const [file, setFile] = useState<File | null>(null)

  const q = useQuery({
    queryKey: ['purchases', 'detail', id],
    queryFn: async () => {
      const [p, li, pay] = await Promise.all([
        supabase.from('purchases').select('*').eq('id', id!).single(),
        supabase.from('purchase_items').select('*').eq('purchase_id', id!).order('created_at'),
        supabase.from('supplier_payments').select('*').eq('purchase_id', id!).order('payment_date'),
      ])
      if (p.error) throw p.error
      if (li.error) throw li.error
      if (pay.error) throw pay.error
      return { purchase: p.data as Purchase, lines: li.data as PurchaseItem[], payments: pay.data as SupplierPayment[] }
    },
  })
  const docs = useLinkedDocuments('purchase', id)

  const confirm = useSave(async () => {
    const { error } = await supabase.rpc('confirm_purchase', { p_purchase_id: id })
    if (error) throw error
  }, { invalidate: ['purchases', 'inventory_items', 'stock_movements'], success: 'Purchase confirmed and stock updated' })

  const voidP = useSave(async (reason: string) => {
    const { error } = await supabase.rpc('void_purchase', { p_purchase_id: id, p_reason: reason })
    if (error) throw error
  }, { invalidate: ['purchases', 'inventory_items', 'stock_movements', 'supplier_payments'], success: 'Purchase voided, stock reversed', onSuccess: () => setVoiding(false) })

  const attach = useSave(async () => {
    if (!file || !q.data) return
    await uploadDocument({ bizId, file: await compressImage(file), linkedType: 'purchase', linkedId: id!, docDate: q.data.purchase.purchase_date,
      supplierId: q.data.purchase.supplier_id, amount: q.data.purchase.total, category: 'Purchase invoice', notes: q.data.purchase.invoice_no })
  }, { invalidate: ['documents'], success: 'Bill attached', onSuccess: () => setFile(null) })

  if (q.isLoading) return <Spinner />
  if (q.error || !q.data) return <ErrorBox error={q.error} />
  const { purchase: p, lines, payments } = q.data

  return (
    <div>
      <Link to="/purchases" className="mb-3 inline-flex items-center gap-1 text-sm text-stone-600"><ArrowLeft className="size-4" /> Purchases</Link>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold"><Link to={`/suppliers/${p.supplier_id}`} className="hover:underline">{supplierName(p.supplier_id)}</Link></h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-stone-500">
            <PaymentBadge p={p} /> {pretty(p.purchase_date)} {p.invoice_no && <>· Invoice #{p.invoice_no}</>}
          </div>
          {p.status === 'void' && <div className="mt-1 text-sm text-red-600">Void: {p.void_reason}</div>}
        </div>
        <div className="flex gap-2">
          {p.status === 'draft' && <Button onClick={() => confirm.mutate(undefined)} loading={confirm.isPending}>Goods received → add to stock</Button>}
          {p.status === 'confirmed' && p.balance_due > 0 && <Button onClick={() => setPaying(true)}>Record payment</Button>}
          {p.status !== 'void' && <Button variant="secondary" onClick={() => setVoiding(true)}>Void</Button>}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Table>
            <thead><tr><Th>Item</Th><Th right>Qty</Th><Th right>Rate</Th><Th right>Amount</Th></tr></thead>
            <tbody>
              {lines.map(l => (
                <tr key={l.id}>
                  <Td><Link to={`/inventory/${l.inventory_item_id}`} className="hover:underline">{itemName(l.inventory_item_id)}</Link></Td>
                  <Td right>{qty(l.quantity, l.unit)}</Td><Td right>{inr(l.unit_rate)}/{l.unit}</Td><Td right>{inr(l.line_total)}</Td>
                </tr>
              ))}
              <tr><Td className="text-stone-500">Taxes / charges</Td><Td /><Td /><Td right>{inr(p.charges)}</Td></tr>
              <tr className="font-semibold"><Td>Total</Td><Td /><Td /><Td right>{inr(p.total)}</Td></tr>
            </tbody>
          </Table>

          <Card className="p-4">
            <h2 className="mb-2 font-semibold">Payments</h2>
            {payments.length === 0 ? <p className="text-sm text-stone-500">No payments yet.</p> : (
              <ul className="divide-y divide-stone-100">
                {payments.map(sp => (
                  <li key={sp.id} className={cn('flex items-center gap-3 py-2 text-sm', sp.status === 'void' && 'opacity-60')}>
                    <div className="min-w-0 flex-1">
                      <div className={cn('font-medium tabular', sp.status === 'void' && 'line-through')}>{inr(sp.amount)}</div>
                      <div className="text-xs text-stone-500">
                        {pretty(sp.payment_date)} · {methodName(sp.payment_method_id)} · {who(sp.paid_by)}
                        {sp.paid_from === 'partner_personal' && ' · own pocket'}
                      </div>
                      {sp.status === 'void' && <div className="text-xs text-red-600">Void: {sp.void_reason}</div>}
                    </div>
                    <RecordActions table="supplier_payments" id={sp.id} status={sp.status} invalidate={['purchases']} />
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 space-y-1 border-t border-stone-100 pt-3 text-sm">
              <div className="flex justify-between"><span className="text-stone-500">Paid</span><span className="tabular">{inr(p.amount_paid)}</span></div>
              <div className="flex justify-between font-semibold"><span>Balance due</span><span className={cn('tabular', p.balance_due > 0 && 'text-red-700')}>{inr(p.balance_due)}</span></div>
            </div>
          </Card>
        </div>

        <Card className="h-fit p-4">
          <h2 className="mb-2 font-semibold">Bills</h2>
          {docs.data?.length ? (
            <ul className="mb-3 space-y-1">
              {docs.data.map(d => (
                <li key={d.id}>
                  <button onClick={() => openDocument(d.storage_path)} className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
                    <Paperclip className="size-3.5" /> {d.file_name}
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="mb-3 text-sm text-stone-500">No bill attached.</p>}
          {p.status !== 'void' && (
            <>
              <FilePicker file={file} onChange={setFile} label="Attach bill" />
              {file && <Button className="mt-2 w-full" loading={attach.isPending} onClick={() => attach.mutate(undefined)}>Upload</Button>}
            </>
          )}
          {p.notes && <p className="mt-3 border-t border-stone-100 pt-3 text-sm text-stone-600">{p.notes}</p>}
        </Card>
      </div>

      {paying && <SupplierPaymentForm purchase={p} onClose={() => setPaying(false)} />}
      <ReasonDialog open={voiding} title="Void this purchase?" confirmLabel="Void purchase" danger loading={voidP.isPending}
        description={p.status === 'confirmed' ? 'Its stock will be removed from inventory and its payments voided. The record stays visible.' : undefined}
        onClose={() => setVoiding(false)} onConfirm={r => voidP.mutate(r)} />
    </div>
  )
}

export function SupplierPaymentForm({ purchase, onClose }: { purchase: Purchase; onClose: () => void }) {
  const { bizId, uid } = useMe()
  const { data: methods = [] } = usePaymentMethods()
  const { data: partners = [] } = usePartners()
  const [requestId] = useState(() => uuid())
  const [amount, setAmount] = useState(fromPaise(toPaise(purchase.balance_due)))
  const [date, setDate] = useState(today())
  const [methodId, setMethodId] = useState('')
  const [paidBy, setPaidBy] = useState(uid)
  const [paidFrom, setPaidFrom] = useState<PaidFrom>('business')
  const [notes, setNotes] = useState('')
  useEffect(() => { if (!methodId && methods.length) setMethodId(methods[0].id) }, [methods, methodId])

  const over = toPaise(amount) > toPaise(purchase.balance_due)
  const valid = isValidAmount(amount) && !over && methodId

  const save = useSave(async () => {
    const { error } = await supabase.from('supplier_payments').insert({
      business_id: bizId, purchase_id: purchase.id, supplier_id: purchase.supplier_id, payment_date: date,
      amount: fromPaise(toPaise(amount)), payment_method_id: methodId, paid_by: paidBy, paid_from: paidFrom,
      notes: notes.trim() || null, client_request_id: requestId,
    })
    if (error && !isDuplicateSubmit(error)) throw error
  }, { invalidate: ['purchases', 'supplier_payments'], success: 'Payment recorded', onSuccess: onClose })

  return (
    <Sheet open onClose={onClose} title="Pay supplier" footer={
      <Button size="lg" className="w-full" disabled={!valid} loading={save.isPending} onClick={() => save.mutate(undefined)}>Save payment</Button>
    }>
      <div className="space-y-4">
        <p className="text-sm text-stone-600">Balance due: <span className="font-semibold">{inr(purchase.balance_due)}</span></p>
        <Field label="Amount" error={over ? 'More than the balance due' : null}><AmountInput autoFocus value={amount} onChange={setAmount} /></Field>
        <Segmented value={methodId} onChange={setMethodId} options={methods.map(m => ({ value: m.id, label: m.name }))} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Paid by">
            <Select value={paidBy ?? ''} onChange={e => setPaidBy(e.target.value)}>
              {partners.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </Select>
          </Field>
          <Field label="Date"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
        </div>
        <Field label="Whose money?">
          <Select value={paidFrom} onChange={e => { setPaidFrom(e.target.value as PaidFrom); if (e.target.value === 'partner_personal') toast.info('This will show as owed back to the partner.') }}>
            <option value="business">Café money</option>
            <option value="partner_personal">Partner’s own pocket</option>
          </Select>
        </Field>
        <Field label="Notes (optional)"><Input value={notes} onChange={e => setNotes(e.target.value)} /></Field>
      </div>
    </Sheet>
  )
}
