import { uuid } from '@/lib/uuid'
import { useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useMe } from '@/hooks/useAuth'
import { usePartners, usePaymentMethods, useSave } from '@/hooks/useData'
import { fromPaise, inr, isValidAmount, toPaise } from '@/lib/money'
import { today } from '@/lib/dates'
import { isDuplicateSubmit } from '@/lib/errors'
import { CHANNELS, type Sale } from '@/lib/types'
import { AmountInput, Button, Field, Input, Select, Sheet, Textarea, cn } from '@/components/ui'

export default function SaleForm({ record, onClose }: { record?: Sale; onClose: () => void }) {
  const { bizId, uid } = useMe()
  const { data: methods = [] } = usePaymentMethods()
  const { data: partners = [] } = usePartners()
  const editing = Boolean(record)

  const [requestId] = useState(() => uuid())
  const [date, setDate] = useState(record?.sale_date ?? today())
  const [gross, setGross] = useState(record ? fromPaise(toPaise(record.gross)) : '')
  const [discount, setDiscount] = useState(record && record.discount ? fromPaise(toPaise(record.discount)) : '')
  const [refund, setRefund] = useState(record && record.refund ? fromPaise(toPaise(record.refund)) : '')
  const [orders, setOrders] = useState(record ? String(record.order_count) : '')
  const [channel, setChannel] = useState(record?.channel ?? 'mixed')
  const [recordedBy, setRecordedBy] = useState(record?.recorded_by ?? uid)
  const [notes, setNotes] = useState(record?.notes ?? '')
  const [reason, setReason] = useState('')
  const [split, setSplit] = useState<Record<string, string>>(() => {
    const m: Record<string, string> = {}
    record?.payments.forEach(p => { m[p.method_id] = fromPaise(toPaise(p.amount)) })
    return m
  })
  const [showMore, setShowMore] = useState(Boolean(record && (record.discount || record.refund)))

  const netP = toPaise(gross) - toPaise(discount) - toPaise(refund)
  const allocatedP = Object.values(split).reduce((a, v) => a + toPaise(v), 0)
  const remainingP = netP - allocatedP

  // Methods shown: active ones + any inactive one already used on this record
  const shownMethods = useMemo(() => methods, [methods])

  function fillRemaining(methodId: string) {
    const current = toPaise(split[methodId])
    setSplit(s => ({ ...s, [methodId]: fromPaise(current + remainingP) }))
  }

  const errors = {
    gross: gross && !isValidAmount(gross, true) ? 'Enter a valid amount' : null,
    net: netP < 0 ? 'Discount + refund cannot exceed gross sales' : null,
    split: gross && remainingP !== 0 ? `₹${fromPaise(Math.abs(remainingP))} ${remainingP > 0 ? 'still to assign' : 'too much'} across payment methods` : null,
  }
  const valid = gross !== '' && isValidAmount(gross, true) && netP >= 0 && remainingP === 0
    && [discount, refund].every(v => !v || isValidAmount(v, true))
    && Object.values(split).every(v => !v || isValidAmount(v, true))
    && (!editing || reason.trim().length >= 3)

  const save = useSave(async () => {
    const payments = Object.entries(split)
      .filter(([, v]) => toPaise(v) > 0)
      .map(([method_id, v]) => ({ method_id, amount: fromPaise(toPaise(v)) }))
    const row = {
      sale_date: date, gross: fromPaise(toPaise(gross)), discount: fromPaise(toPaise(discount)), refund: fromPaise(toPaise(refund)),
      order_count: Number(orders || 0), channel, payments, recorded_by: recordedBy, notes: notes.trim() || null,
    }
    if (record) {
      const { error } = await supabase.from('sales').update({ ...row, edit_reason: reason.trim() }).eq('id', record.id)
      if (error) throw error
    } else {
      const { error } = await supabase.from('sales').insert({ ...row, business_id: bizId, client_request_id: requestId })
      if (error && !isDuplicateSubmit(error)) throw error
    }
  }, { invalidate: ['sales'], success: editing ? 'Sale corrected' : 'Sale saved', onSuccess: onClose })

  return (
    <Sheet open onClose={onClose} title={editing ? 'Correct sale' : 'Add sale'} footer={
      <Button size="lg" className="w-full" disabled={!valid} loading={save.isPending} onClick={() => save.mutate(undefined)}>
        {editing ? 'Save correction' : `Save sale${netP > 0 ? ` · ${inr(fromPaise(netP))}` : ''}`}
      </Button>
    }>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (valid) save.mutate(undefined) }}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Gross sales" error={errors.gross}>
            <AmountInput autoFocus={!editing} value={gross} onChange={setGross} placeholder="0" />
          </Field>
          <Field label="Orders">
            <Input inputMode="numeric" value={orders} onChange={e => setOrders(e.target.value.replace(/\D/g, ''))} placeholder="0" />
          </Field>
        </div>

        {showMore ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Discounts"><AmountInput value={discount} onChange={setDiscount} placeholder="0" /></Field>
            <Field label="Refunds"><AmountInput value={refund} onChange={setRefund} placeholder="0" /></Field>
          </div>
        ) : (
          <button type="button" className="text-sm font-medium text-brand-700" onClick={() => setShowMore(true)}>+ Add discount / refund</button>
        )}

        <div className="flex items-center justify-between rounded-xl bg-brand-50 px-4 py-3">
          <span className="text-sm font-medium text-brand-800">Net sales</span>
          <span className={cn('text-lg font-semibold tabular', netP < 0 ? 'text-red-700' : 'text-brand-800')}>{inr(fromPaise(netP))}</span>
        </div>
        {errors.net && <p className="-mt-2 text-xs text-red-600">{errors.net}</p>}

        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-sm font-medium text-stone-700">Received by payment method</span>
          </div>
          <div className="space-y-2">
            {shownMethods.map(m => (
              <div key={m.id} className="flex items-center gap-2">
                <span className="w-28 shrink-0 text-sm text-stone-700">{m.name}</span>
                <AmountInput className="flex-1" value={split[m.id] ?? ''} placeholder="0"
                  onChange={v => setSplit(s => ({ ...s, [m.id]: v }))} />
                <Button type="button" size="sm" variant="ghost" disabled={remainingP <= 0} onClick={() => fillRemaining(m.id)}
                  title="Put the remaining amount here">Rest</Button>
              </div>
            ))}
          </div>
          {errors.split && <p className={cn('mt-2 text-xs', remainingP > 0 ? 'text-amber-700' : 'text-red-600')}>{errors.split}</p>}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
          <Field label="Channel">
            <Select value={channel} onChange={e => setChannel(e.target.value)}>
              {CHANNELS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Recorded by">
          <Select value={recordedBy ?? ''} onChange={e => setRecordedBy(e.target.value)}>
            {partners.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </Select>
        </Field>
        <Field label="Notes (optional)"><Textarea value={notes} onChange={e => setNotes(e.target.value)} /></Field>
        {editing && (
          <Field label="Reason for correction" hint="Required. The original values are kept in the activity log.">
            <Textarea value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. UPI amount was wrong" />
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Sheet>
  )
}
