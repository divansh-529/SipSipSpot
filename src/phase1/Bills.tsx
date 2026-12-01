import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { format, parseISO } from 'date-fns'
import { Home as HomeIcon, Plus, Receipt, Smartphone, Trash2, Wifi, Wrench, X, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { today } from '@/lib/dates'
import { inr, isValidAmount } from '@/lib/money'
import { errorMessage } from '@/lib/errors'
import { uuid } from '@/lib/uuid'
import { Button, ErrorBox, Field, Input, Segmented, Sheet, Spinner, cn } from '@/components/ui'
import { BottomButton } from './Staff'
import { MonthBar, PaidFromPicker, thisMonth, usePartnerIds } from './common'

export type BillCategory = 'rent' | 'maintenance' | 'wifi' | 'electricity' | 'recharge' | 'other'
export const BILL_CATEGORIES: { value: BillCategory; label: string; icon: typeof Zap }[] = [
  { value: 'rent', label: 'Rent', icon: HomeIcon },
  { value: 'maintenance', label: 'Maintenance', icon: Wrench },
  { value: 'wifi', label: 'WiFi', icon: Wifi },
  { value: 'electricity', label: 'Electricity', icon: Zap },
  { value: 'recharge', label: 'Recharge', icon: Smartphone },
  { value: 'other', label: 'Other', icon: Receipt },
]
export const billCat = (c: string) => BILL_CATEGORIES.find(x => x.value === c) ?? BILL_CATEGORIES[5]

interface BillPayment {
  id: string; bill_type_id: string | null; name: string; category: BillCategory; month: string; pay_date: string
  amount: number; source: 'cafe' | 'partner'; partner_id: string | null; note: string | null
}
interface BillType {
  id: string; name: string; category: BillCategory; default_amount: number | null; due_day: number | null; active: boolean
  payments: BillPayment[]
}

function useBillsMonth(month: string) {
  return useQuery({
    queryKey: ['p1', 'bills', month],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('bills_month', { p_month: month })
      if (error) throw error
      return data as { types: BillType[]; one_off: BillPayment[] }
    },
  })
}

const ordinal = (n: number) =>
  n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th')

export default function BillsTab() {
  const [month, setMonth] = useState(thisMonth)
  const { data, isLoading, error } = useBillsMonth(month)
  const partners = usePartnerIds()
  const [paying, setPaying] = useState<BillType | null>(null)
  const [editing, setEditing] = useState<BillType | 'new' | null>(null)
  const [removing, setRemoving] = useState<BillPayment | null>(null)

  const types = data?.types ?? []
  const oneOff = data?.one_off ?? []
  const paid = [...types.flatMap(t => t.payments), ...oneOff].reduce((s, p) => s + Number(p.amount), 0)
  const unpaid = types.filter(t => !t.payments.length).reduce((s, t) => s + Number(t.default_amount ?? 0), 0)
  const who = (p: BillPayment) => p.source === 'cafe' ? 'Café money' : partners.find(x => x.id === p.partner_id)?.name ?? 'Partner'

  return (
    <div>
      <MonthBar month={month} onChange={setMonth} />
      {isLoading ? <Spinner /> : error ? <ErrorBox error={error} /> : (
        <>
          <section className="mb-4 grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
              <div className="text-xs text-stone-500">Paid this month</div>
              <div className="tabular text-lg font-semibold">{inr(paid, { whole: true })}</div>
            </div>
            <div className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
              <div className="text-xs text-stone-500">Not paid yet</div>
              <div className={cn('tabular text-lg font-semibold', unpaid > 0 && 'text-amber-700')}>{inr(unpaid, { whole: true })}</div>
            </div>
          </section>

          {!types.length && !oneOff.length && (
            <div className="mb-4 rounded-3xl border border-dashed border-stone-300 px-6 py-10 text-center">
              <p className="font-medium text-stone-700">No bills yet</p>
              <p className="mt-1 text-sm text-stone-500">Tap <b>Add bill</b> and set up rent, maintenance, WiFi… once. Every month you just tap <b>Pay</b>.</p>
            </div>
          )}

          <div className="space-y-2">
            {types.map(t => {
              const C = billCat(t.category)
              const isPaid = t.payments.length > 0
              return (
                <article key={t.id} className={cn('rounded-2xl border bg-white p-3', isPaid ? 'border-stone-200' : 'border-amber-300')}>
                  <div className="flex items-center gap-3">
                    <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', isPaid ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700')}>
                      <C.icon className="size-5" />
                    </span>
                    <button className="min-w-0 flex-1 text-left" onClick={() => setEditing(t)}>
                      <div className="truncate font-semibold text-stone-800">{t.name}</div>
                      <div className="text-xs text-stone-500">
                        {t.default_amount ? `usually ${inr(t.default_amount, { whole: true })}` : C.label}
                        {t.due_day && ` · due ${ordinal(t.due_day)}`}
                      </div>
                    </button>
                    {isPaid ? (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">Paid</span>
                    ) : (
                      <Button size="sm" onClick={() => setPaying(t)}>Pay</Button>
                    )}
                  </div>
                  {t.payments.map(p => (
                    <PaymentLine key={p.id} p={p} who={who(p)} onRemove={() => setRemoving(p)} />
                  ))}
                  {isPaid && (
                    <button onClick={() => setPaying(t)} className="mt-1 text-xs font-medium text-brand-700">+ another payment</button>
                  )}
                </article>
              )
            })}
          </div>

          {oneOff.length > 0 && (
            <section className="mt-4 rounded-2xl bg-white p-3 ring-1 ring-stone-200">
              <h3 className="mb-1 text-sm font-semibold text-stone-700">Other bills this month</h3>
              {oneOff.map(p => {
                const C = billCat(p.category)
                return (
                  <div key={p.id} className="flex items-center gap-2 border-t border-stone-100 py-2 first:border-0 text-sm">
                    <C.icon className="size-4 shrink-0 text-stone-500" />
                    <span className="min-w-0 flex-1 truncate">{p.name} <span className="text-stone-500">· {format(parseISO(p.pay_date), 'd MMM')} · {who(p)}</span></span>
                    <span className="tabular font-medium">{inr(p.amount)}</span>
                    <button onClick={() => setRemoving(p)} className="rounded-full p-1 text-stone-400 active:bg-stone-100" aria-label="Remove"><X className="size-4" /></button>
                  </div>
                )
              })}
            </section>
          )}
        </>
      )}

      <BottomButton onClick={() => setEditing('new')}><Plus className="size-6" /> Add bill</BottomButton>
      {paying && <PaySheet type={paying} month={month} onClose={() => setPaying(null)} />}
      {editing && <AddBill row={editing === 'new' ? undefined : editing} month={month} onClose={() => setEditing(null)} />}
      {removing && <RemovePayment p={removing} onClose={() => setRemoving(null)} />}
    </div>
  )
}

function PaymentLine({ p, who, onRemove }: { p: BillPayment; who: string; onRemove: () => void }) {
  return (
    <div className="mt-2 flex items-center gap-2 border-t border-stone-100 pt-2 text-sm">
      <span className="min-w-0 flex-1 truncate text-stone-600">{format(parseISO(p.pay_date), 'd MMM')} · {who}{p.note && ` · ${p.note}`}</span>
      <span className="tabular font-medium">{inr(p.amount)}</span>
      <button onClick={onRemove} className="rounded-full p-1 text-stone-400 active:bg-stone-100" aria-label="Remove payment"><X className="size-4" /></button>
    </div>
  )
}

function useRefresh() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['p1'] })
}

function AmountField({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-500">₹</span>
      <Input autoFocus={autoFocus} inputMode="decimal" className="pl-7 text-lg" value={value} onFocus={e => e.target.select()}
        onChange={e => onChange(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))} />
    </div>
  )
}

/** Pay a regular bill (or, with no type, a one-off bill) for the month. */
function PaySheet({ type, month, onClose, oneOff }:
  { type?: BillType; month: string; onClose: () => void; oneOff?: { name: string; category: BillCategory } }) {
  const refresh = useRefresh()
  const [id] = useState(uuid)
  const [amount, setAmount] = useState(type?.default_amount ? String(Number(type.default_amount)) : '')
  const [date, setDate] = useState(() => month === thisMonth() ? today() : month)
  const [source, setSource] = useState<'cafe' | 'partner'>('cafe')
  const [partner, setPartner] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const valid = isValidAmount(amount) && (source !== 'partner' || partner)
  async function save() {
    setBusy(true)
    const { error } = await supabase.rpc('bill_pay', {
      p_id: id, p_bill_type: type?.id ?? null, p_name: oneOff?.name ?? null, p_category: oneOff?.category ?? null,
      p_month: month, p_pay_date: date, p_amount: amount, p_source: source, p_partner: partner, p_note: note,
    })
    setBusy(false)
    if (error) { toast.error(errorMessage(error)); return }
    await refresh()
    toast.success(`${type?.name ?? oneOff?.name} ${inr(amount, { whole: true })} paid`)
    onClose()
  }
  return (
    <Sheet open onClose={onClose} title={`Pay ${type?.name ?? oneOff?.name} · ${format(parseISO(month), 'MMM yyyy')}`} footer={
      <Button size="lg" className="w-full" disabled={!valid} loading={busy} onClick={save}>
        {isValidAmount(amount) ? `Pay ${inr(amount, { whole: true })}` : 'Pay'}
      </Button>
    }>
      <div className="space-y-3">
        <Field label="Amount"><AmountField autoFocus value={amount} onChange={setAmount} /></Field>
        <Field label="Paid on"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
        <PaidFromPicker source={source} partner={partner} onChange={(s, p) => { setSource(s); setPartner(p) }} />
        <Field label="Note (optional)"><Input value={note} maxLength={200} onChange={e => setNote(e.target.value)} placeholder="e.g. paid by UPI" /></Field>
      </div>
    </Sheet>
  )
}

/** Set up a regular bill, edit one, or record a one-off bill. */
function AddBill({ row, month, onClose }: { row?: BillType; month: string; onClose: () => void }) {
  const refresh = useRefresh()
  const [kind, setKind] = useState<'regular' | 'once'>('regular')
  const [id] = useState(() => row?.id ?? uuid())
  const [name, setName] = useState(row?.name ?? '')
  const [category, setCategory] = useState<BillCategory>(row?.category ?? 'rent')
  const [amount, setAmount] = useState(row?.default_amount ? String(Number(row.default_amount)) : '')
  const [dueDay, setDueDay] = useState(row?.due_day ? String(row.due_day) : '')
  const [busy, setBusy] = useState(false)
  const [payOnce, setPayOnce] = useState<{ name: string; category: BillCategory } | null>(null)
  const [confirmStop, setConfirmStop] = useState(false)

  const pickCategory = (c: BillCategory) => {
    // fill the name from the category unless the user typed their own
    if (!name.trim() || BILL_CATEGORIES.some(x => x.label === name.trim())) setName(billCat(c).label)
    setCategory(c)
  }
  const dueOk = !dueDay || (/^\d+$/.test(dueDay) && Number(dueDay) >= 1 && Number(dueDay) <= 31)
  const valid = name.trim() && dueOk && (!amount || isValidAmount(amount, true))

  async function save(active = true) {
    setBusy(true)
    const { error } = await supabase.rpc('bill_type_save', {
      p_id: id, p_name: name, p_category: category, p_amount: amount || null, p_due_day: dueDay ? Number(dueDay) : null, p_active: active,
    })
    setBusy(false)
    if (error) { toast.error(errorMessage(error)); return }
    await refresh()
    toast.success(!active ? `${name} removed` : row ? 'Saved' : `${name} added. Tap Pay when you pay it.`)
    onClose()
  }

  if (payOnce) return <PaySheet month={month} oneOff={payOnce} onClose={onClose} />

  return (
    <Sheet open onClose={onClose} title={row ? `Edit ${row.name}` : 'Add bill'} footer={
      confirmStop ? (
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setConfirmStop(false)}>Keep</Button>
          <Button variant="danger" className="flex-1" loading={busy} onClick={() => save(false)}>Remove bill</Button>
        </div>
      ) : kind === 'once' && !row ? (
        <Button size="lg" className="w-full" disabled={!name.trim()} onClick={() => setPayOnce({ name: name.trim(), category })}>Next: amount</Button>
      ) : (
        <div className="flex gap-2">
          {row && <Button variant="ghost" onClick={() => setConfirmStop(true)} aria-label="Remove bill"><Trash2 className="size-4" /></Button>}
          <Button size="lg" className="flex-1" disabled={!valid} loading={busy} onClick={() => save()}>{row ? 'Save' : 'Add monthly bill'}</Button>
        </div>
      )
    }>
      <div className="space-y-3">
        {!row && (
          <Segmented value={kind} onChange={setKind} className="w-full [&>button]:flex-1"
            options={[{ value: 'regular', label: 'Every month' }, { value: 'once', label: 'Just this once' }]} />
        )}
        <div>
          <span className="mb-1 block text-sm font-medium text-stone-700">Type</span>
          <div className="grid grid-cols-3 gap-2">
            {BILL_CATEGORIES.map(c => (
              <button key={c.value} type="button" onClick={() => pickCategory(c.value)}
                className={cn('flex h-16 flex-col items-center justify-center gap-1 rounded-xl border text-xs font-semibold',
                  category === c.value ? 'border-brand-600 bg-brand-600 text-white' : 'border-stone-300 bg-white text-stone-700')}>
                <c.icon className="size-5" />{c.label}
              </button>
            ))}
          </div>
        </div>
        <Field label="Name"><Input value={name} maxLength={60} onChange={e => setName(e.target.value)} placeholder="e.g. Shop rent, Airtel WiFi" /></Field>
        {(kind === 'regular' || row) && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Usual amount"><AmountField value={amount} onChange={setAmount} /></Field>
            <Field label="Due on day" error={!dueOk && '1 to 31'}>
              <Input inputMode="numeric" value={dueDay} maxLength={2} placeholder="e.g. 5" onChange={e => setDueDay(e.target.value.replace(/\D/g, ''))} />
            </Field>
          </div>
        )}
        {kind === 'once' && !row && <p className="text-xs text-stone-500">For bills that don’t come every month, e.g. a repair or a gas cylinder.</p>}
      </div>
    </Sheet>
  )
}

function RemovePayment({ p, onClose }: { p: BillPayment; onClose: () => void }) {
  const refresh = useRefresh()
  const [busy, setBusy] = useState(false)
  async function remove() {
    setBusy(true)
    const { error } = await supabase.rpc('bill_payment_void', { p_id: p.id })
    setBusy(false)
    if (error) { toast.error(errorMessage(error)); return }
    await refresh(); toast.success('Removed'); onClose()
  }
  return (
    <Sheet open onClose={onClose} title="Remove this payment?" footer={
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={onClose}>Keep</Button>
        <Button variant="danger" className="flex-1" loading={busy} onClick={remove}><Trash2 className="size-4" /> Remove</Button>
      </div>
    }>
      <p className="text-stone-600">{p.name} · {inr(p.amount)} on {format(parseISO(p.pay_date), 'd MMM')}. Use this only for mistakes.</p>
    </Sheet>
  )
}
