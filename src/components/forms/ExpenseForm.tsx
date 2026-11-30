import { uuid } from '@/lib/uuid'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { useMe } from '@/hooks/useAuth'
import { compressImage, uploadDocument, useCategories, usePartners, usePaymentMethods, useSave } from '@/hooks/useData'
import { fromPaise, isValidAmount, toPaise } from '@/lib/money'
import { today } from '@/lib/dates'
import { errorMessage, isDuplicateSubmit } from '@/lib/errors'
import type { Expense, PaidFrom } from '@/lib/types'
import { AmountInput, Button, Field, FilePicker, Input, Segmented, Select, Sheet, Textarea, cn } from '@/components/ui'

export default function ExpenseForm({ record, onClose }: { record?: Expense; onClose: () => void }) {
  const { bizId, uid } = useMe()
  const { data: categories = [] } = useCategories()
  const { data: methods = [] } = usePaymentMethods()
  const { data: partners = [] } = usePartners()
  const editing = Boolean(record)

  const [id] = useState(() => record?.id ?? uuid())
  const [amount, setAmount] = useState(record ? fromPaise(toPaise(record.amount)) : '')
  const [categoryId, setCategoryId] = useState(record?.category_id ?? '')
  const [title, setTitle] = useState(record?.title ?? '')
  const [date, setDate] = useState(record?.expense_date ?? today())
  const [methodId, setMethodId] = useState(record?.payment_method_id ?? '')
  const [paidBy, setPaidBy] = useState(record?.paid_by ?? uid)
  const [paidFrom, setPaidFrom] = useState<PaidFrom>(record?.paid_from ?? 'business')
  const [vendor, setVendor] = useState(record?.vendor ?? '')
  const [notes, setNotes] = useState(record?.notes ?? '')
  const [file, setFile] = useState<File | null>(null)
  const [reason, setReason] = useState('')

  // sensible default: first method (Cash)
  useEffect(() => { if (!methodId && methods.length) setMethodId(methods[0].id) }, [methods, methodId])

  const category = categories.find(c => c.id === categoryId)
  const valid = isValidAmount(amount) && categoryId && methodId && (!editing || reason.trim().length >= 3)

  const save = useSave(async () => {
    const row = {
      expense_date: date, title: title.trim() || category?.name || 'Expense', category_id: categoryId,
      amount: fromPaise(toPaise(amount)), payment_method_id: methodId, paid_by: paidBy, paid_from: paidFrom,
      vendor: vendor.trim() || null, notes: notes.trim() || null,
    }
    if (record) {
      const { error } = await supabase.from('expenses').update({ ...row, edit_reason: reason.trim() }).eq('id', record.id)
      if (error) throw error
    } else {
      const { error } = await supabase.from('expenses').insert({ ...row, id, business_id: bizId, client_request_id: id })
      if (error && !isDuplicateSubmit(error)) throw error
    }
    if (file) {
      try {
        await uploadDocument({
          bizId, file: await compressImage(file), linkedType: 'expense', linkedId: id, docDate: date,
          category: category?.name, amount: row.amount, notes: row.title,
        })
      } catch (e) {
        toast.error(`Expense saved, but the receipt failed to upload: ${errorMessage(e)}. Add it from Bills & documents.`)
      }
    }
  }, { invalidate: ['expenses', 'documents'], success: editing ? 'Expense corrected' : 'Expense saved', onSuccess: onClose })

  return (
    <Sheet open onClose={onClose} title={editing ? 'Correct expense' : 'Add expense'} footer={
      <Button size="lg" className="w-full" disabled={!valid} loading={save.isPending} onClick={() => save.mutate(undefined)}>
        {editing ? 'Save correction' : 'Save expense'}
      </Button>
    }>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (valid) save.mutate(undefined) }}>
        <Field label="Amount">
          <AmountInput autoFocus={!editing} value={amount} onChange={setAmount} placeholder="0" />
        </Field>

        <div>
          <span className="mb-1 block text-sm font-medium text-stone-700">Category</span>
          <div className="flex flex-wrap gap-1.5">
            {categories.map(c => (
              <button type="button" key={c.id} onClick={() => setCategoryId(c.id)}
                className={cn('rounded-full border px-3 py-1.5 text-sm',
                  categoryId === c.id ? 'border-brand-600 bg-brand-600 text-white' : 'border-stone-300 bg-white text-stone-700')}>
                {c.name}
              </button>
            ))}
          </div>
        </div>

        <Field label="What was it for?" hint="Optional. Uses the category name if left empty.">
          <Input value={title} onChange={e => setTitle(e.target.value)} placeholder={category?.name ?? 'e.g. Electricity bill'} />
        </Field>

        <div>
          <span className="mb-1 block text-sm font-medium text-stone-700">Paid with</span>
          <Segmented value={methodId} onChange={setMethodId} options={methods.map(m => ({ value: m.id, label: m.name }))} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Paid by">
            <Select value={paidBy ?? ''} onChange={e => setPaidBy(e.target.value)}>
              {partners.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </Select>
          </Field>
          <Field label="Date"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
        </div>

        <div>
          <span className="mb-1 block text-sm font-medium text-stone-700">Whose money?</span>
          <Segmented<PaidFrom> value={paidFrom} onChange={setPaidFrom} options={[
            { value: 'business', label: 'Café money' }, { value: 'partner_personal', label: 'Partner’s own pocket' },
          ]} />
          {paidFrom === 'partner_personal' && (
            <p className="mt-1 text-xs text-amber-700">This amount will show as owed back to the partner on the Partners page.</p>
          )}
        </div>

        <Field label="Vendor / shop (optional)"><Input value={vendor} onChange={e => setVendor(e.target.value)} /></Field>
        <FilePicker file={file} onChange={setFile} />
        <Field label="Notes (optional)"><Textarea value={notes} onChange={e => setNotes(e.target.value)} /></Field>
        {editing && (
          <Field label="Reason for correction" hint="Required. The original values are kept in the activity log.">
            <Textarea value={reason} onChange={e => setReason(e.target.value)} />
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Sheet>
  )
}
