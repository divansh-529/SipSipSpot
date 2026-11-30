import { uuid } from '@/lib/uuid'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useMe } from '@/hooks/useAuth'
import { useProfiles, usePartners, usePaymentMethods, useSave, nameMap } from '@/hooks/useData'
import RecordActions from '@/components/RecordActions'
import { AmountInput, Button, Card, Empty, Field, Input, PageHeader, Select, Sheet, Spinner, Textarea, cn } from '@/components/ui'
import { fromPaise, inr, isValidAmount, toPaise } from '@/lib/money'
import { pretty, today } from '@/lib/dates'
import { downloadCsv } from '@/lib/csv'
import { isDuplicateSubmit } from '@/lib/errors'
import { PARTNER_TXN_LABELS, type PartnerTxn, type PartnerTxnType } from '@/lib/types'

interface Balance { partner_id: string; full_name: string; capital: number; withdrawals: number; paid_on_behalf: number; reimbursed: number; reimbursable: number }

export default function Partners() {
  const [adding, setAdding] = useState(false)
  const [showVoid, setShowVoid] = useState(false)
  const { data: partners } = useProfiles()
  const { data: methods } = usePaymentMethods(true)
  const who = nameMap(partners, p => p.full_name)
  const methodName = nameMap(methods, m => m.name)

  const balances = useQuery({
    queryKey: ['partner_transactions', 'balances'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('partner_balances')
      if (error) throw error
      return data as Balance[]
    },
  })
  const txns = useQuery({
    queryKey: ['partner_transactions', 'list'],
    queryFn: async () => {
      const { data, error } = await supabase.from('partner_transactions').select('*').order('txn_date', { ascending: false }).order('created_at', { ascending: false })
      if (error) throw error
      return data as PartnerTxn[]
    },
  })
  const rows = (txns.data ?? []).filter(t => showVoid || t.status === 'active')

  return (
    <div>
      <PageHeader title="Partners" subtitle="Partner money is kept separate from sales, expenses and profit."
        actions={<>
          <Button variant="secondary" disabled={!rows.length} onClick={() => downloadCsv(`partner_transactions_${today()}.csv`, rows, [
            { header: 'Date', value: t => t.txn_date }, { header: 'Partner', value: t => who(t.partner_id) },
            { header: 'Type', value: t => PARTNER_TXN_LABELS[t.type] }, { header: 'Amount', value: t => t.amount },
            { header: 'Method', value: t => methodName(t.payment_method_id) }, { header: 'Notes', value: t => t.notes },
            { header: 'Status', value: t => t.status }, { header: 'Void reason', value: t => t.void_reason },
          ])}><Download className="size-4" /> CSV</Button>
          <Button onClick={() => setAdding(true)}><Plus className="size-4" /> Add entry</Button>
        </>} />

      {balances.isLoading ? <Spinner /> : (
        <div className="mb-6 grid gap-3 sm:grid-cols-2">
          {balances.data?.map(b => (
            <Card key={b.partner_id} className="p-4">
              <h2 className="mb-2 text-lg font-semibold">{b.full_name}</h2>
              <Row label="Capital invested" v={b.capital} />
              <Row label="Withdrawals" v={b.withdrawals} />
              <Row label="Net investment" v={Number(b.capital) - Number(b.withdrawals)} bold />
              <div className="my-2 border-t border-stone-100" />
              <Row label="Paid from own pocket" v={b.paid_on_behalf} />
              <Row label="Already reimbursed" v={b.reimbursed} />
              <Row label="Café owes partner" v={b.reimbursable} bold highlight={Number(b.reimbursable) > 0} />
            </Card>
          ))}
        </div>
      )}

      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold">Transactions</h2>
        <label className="flex items-center gap-2 text-sm text-stone-600">
          <input type="checkbox" className="accent-brand-600" checked={showVoid} onChange={e => setShowVoid(e.target.checked)} /> Show voided
        </label>
      </div>
      <p className="mb-3 text-xs text-stone-500">Expenses and supplier payments marked “Partner’s own pocket” are counted automatically in “Paid from own pocket”.</p>
      {txns.isLoading ? <Spinner /> : rows.length === 0 ? <Empty title="No partner transactions yet" /> : (
        <Card className="divide-y divide-stone-100">
          {rows.map(t => (
            <div key={t.id} className={cn('flex items-center gap-3 px-3 py-2.5', t.status === 'void' && 'opacity-60')}>
              <div className="min-w-0 flex-1 text-sm">
                <div className={cn('font-medium', t.status === 'void' && 'line-through')}>{PARTNER_TXN_LABELS[t.type]} · {who(t.partner_id)}</div>
                <div className="text-xs text-stone-500">{pretty(t.txn_date)}{t.payment_method_id && <> · {methodName(t.payment_method_id)}</>}{t.notes && <> · {t.notes}</>}</div>
                {t.status === 'void' && <div className="text-xs text-red-600">Void: {t.void_reason}</div>}
              </div>
              <div className="font-semibold tabular">{inr(t.amount)}</div>
              <RecordActions table="partner_transactions" id={t.id} status={t.status} />
            </div>
          ))}
        </Card>
      )}
      {adding && <PartnerTxnForm onClose={() => setAdding(false)} />}
    </div>
  )
}

function Row({ label, v, bold, highlight }: { label: string; v: number; bold?: boolean; highlight?: boolean }) {
  return (
    <div className={cn('flex justify-between py-0.5 text-sm', bold ? 'font-semibold' : 'text-stone-600')}>
      <span>{label}</span><span className={cn('tabular', highlight && 'text-amber-700')}>{inr(v)}</span>
    </div>
  )
}

const HINTS: Record<PartnerTxnType, string> = {
  capital: 'Money the partner put into the café.',
  paid_on_behalf: 'Partner paid a café cost personally that is NOT already entered as an expense or supplier payment.',
  reimbursement: 'The café paid the partner back.',
  withdrawal: 'Partner took money out of the café (drawings / profit share).',
}

function PartnerTxnForm({ onClose }: { onClose: () => void }) {
  const { bizId, uid } = useMe()
  const { data: partners = [] } = usePartners()
  const { data: methods = [] } = usePaymentMethods()
  const [requestId] = useState(() => uuid())
  const [partnerId, setPartnerId] = useState(uid)
  const [type, setType] = useState<PartnerTxnType>('capital')
  const [amount, setAmount] = useState('')
  const [methodId, setMethodId] = useState('')
  const [date, setDate] = useState(today())
  const [notes, setNotes] = useState('')
  useEffect(() => { if (!methodId && methods.length) setMethodId(methods[0].id) }, [methods, methodId])

  const save = useSave(async () => {
    const { error } = await supabase.from('partner_transactions').insert({
      business_id: bizId, partner_id: partnerId, txn_date: date, type, amount: fromPaise(toPaise(amount)),
      payment_method_id: type === 'paid_on_behalf' ? null : methodId, notes: notes.trim() || null, client_request_id: requestId,
    })
    if (error && !isDuplicateSubmit(error)) throw error
  }, { invalidate: ['partner_transactions'], success: 'Saved', onSuccess: onClose })

  return (
    <Sheet open onClose={onClose} title="Partner money" footer={
      <Button size="lg" className="w-full" disabled={!isValidAmount(amount)} loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button>
    }>
      <div className="space-y-4">
        <Field label="Partner">
          <Select value={partnerId} onChange={e => setPartnerId(e.target.value)}>
            {partners.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </Select>
        </Field>
        <Field label="Type" hint={HINTS[type]}>
          <Select value={type} onChange={e => setType(e.target.value as PartnerTxnType)}>
            {(Object.keys(PARTNER_TXN_LABELS) as PartnerTxnType[]).map(t => <option key={t} value={t}>{PARTNER_TXN_LABELS[t]}</option>)}
          </Select>
        </Field>
        <Field label="Amount"><AmountInput autoFocus value={amount} onChange={setAmount} /></Field>
        <div className="grid grid-cols-2 gap-3">
          {type !== 'paid_on_behalf' && (
            <Field label="Method">
              <Select value={methodId} onChange={e => setMethodId(e.target.value)}>
                {methods.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Date"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
        </div>
        <Field label="Notes"><Textarea value={notes} onChange={e => setNotes(e.target.value)} /></Field>
      </div>
    </Sheet>
  )
}
