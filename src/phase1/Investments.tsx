import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { format, parseISO } from 'date-fns'
import { Check, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { today } from '@/lib/dates'
import { inr, isValidAmount } from '@/lib/money'
import { errorMessage } from '@/lib/errors'
import { uuid } from '@/lib/uuid'
import { useProfiles } from '@/hooks/useData'
import { Button, ErrorBox, Field, Input, Sheet, Spinner, Textarea, cn } from '@/components/ui'
import { PARTNERS } from './data'
import { BottomButton } from './Staff'

type Category = 'purchase' | 'equipment' | 'renovation' | 'deposit' | 'other'
type Source = 'partner' | 'both' | 'cafe'
interface Investment {
  id: string; inv_date: string; title: string; category: Category; amount: number; source: Source
  partner_id: string | null; state: 'paid' | 'due'; paid_on: string | null; note: string | null
  /** set on a part payment: the "still to pay" entry it was paid against */
  parent_id?: string | null
}

const CATEGORIES: { value: Category; label: string }[] = [
  { value: 'purchase', label: 'Café purchase' },
  { value: 'equipment', label: 'Equipment' },
  { value: 'renovation', label: 'Renovation' },
  { value: 'deposit', label: 'Deposit / advance' },
  { value: 'other', label: 'Other' },
]
const catLabel = (c: Category) => CATEGORIES.find(x => x.value === c)?.label ?? c

function useInvestments() {
  return useQuery({
    queryKey: ['p1', 'investments'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('investment_list')
      if (error) throw error
      return (data ?? []) as Investment[]
    },
  })
}

/** The two partners with their login ids, for "who paid". */
function usePartnerIds() {
  const { data: profiles = [] } = useProfiles()
  return PARTNERS.map(p => ({ ...p, id: profiles.find(x => x.full_name.toLowerCase().startsWith(p.name.toLowerCase()))?.id ?? null }))
}

function whoPaid(i: Investment, partners: ReturnType<typeof usePartnerIds>) {
  if (i.source === 'both') return 'Both equally'
  if (i.source === 'cafe') return 'Café money'
  return partners.find(p => p.id === i.partner_id)?.name ?? 'Partner'
}

export default function InvestmentsTab() {
  const { data = [], isLoading, error } = useInvestments()
  const partners = usePartnerIds()
  const [editing, setEditing] = useState<Investment | 'new' | null>(null)
  const [paying, setPaying] = useState<Investment | null>(null)

  const sums = useMemo(() => {
    const paid = data.filter(i => i.state === 'paid')
    const total = paid.reduce((s, i) => s + Number(i.amount), 0)
    const due = data.filter(i => i.state === 'due').reduce((s, i) => s + Number(i.amount), 0)
    const byPartner = partners.map(p => ({
      name: p.name,
      amount: paid.reduce((s, i) => s + (i.source === 'both' ? Number(i.amount) / 2 : i.source === 'partner' && i.partner_id === p.id ? Number(i.amount) : 0), 0),
    }))
    const cafe = paid.filter(i => i.source === 'cafe').reduce((s, i) => s + Number(i.amount), 0)
    const byCat = CATEGORIES.map(c => ({ ...c, amount: data.filter(i => i.category === c.value).reduce((s, i) => s + Number(i.amount), 0) }))
      .filter(c => c.amount > 0)
    return { total, due, byPartner, cafe, byCat }
  }, [data, partners])

  return (
    <div>
      {isLoading ? <Spinner /> : error ? <ErrorBox error={error} /> : (
        <>
          <section className="mb-4 rounded-3xl bg-brand-700 p-5 text-white">
            <div className="text-sm text-brand-100">Total invested</div>
            <div className="tabular text-4xl font-bold">{inr(sums.total, { whole: true })}</div>
            {sums.due > 0 && <div className="mt-1 text-sm text-amber-200">+ {inr(sums.due, { whole: true })} still to pay</div>}
            <div className="mt-4 grid grid-cols-2 gap-2">
              {sums.byPartner.map(p => (
                <div key={p.name} className="rounded-2xl bg-white/10 px-3 py-2">
                  <div className="text-xs text-brand-100">{p.name} put in</div>
                  <div className="tabular text-lg font-semibold">{inr(p.amount, { whole: true })}</div>
                </div>
              ))}
            </div>
            {sums.cafe > 0 && <div className="mt-2 text-xs text-brand-100">Paid from café money: {inr(sums.cafe, { whole: true })}</div>}
          </section>

          {sums.byCat.length > 1 && (
            <section className="mb-4 rounded-2xl bg-white p-3 ring-1 ring-stone-200">
              {sums.byCat.map(c => (
                <div key={c.value} className="flex justify-between py-0.5 text-sm">
                  <span className="text-stone-600">{c.label}</span><span className="tabular font-medium">{inr(c.amount, { whole: true })}</span>
                </div>
              ))}
            </section>
          )}

          {!data.length ? (
            <div className="rounded-3xl border border-dashed border-stone-300 px-6 py-12 text-center">
              <p className="font-medium text-stone-700">No investments yet</p>
              <p className="mt-1 text-sm text-stone-500">Add what you paid to buy the café, equipment, renovation… Use <b>Still to pay</b> for what you still owe the previous owner.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {data.map(i => {
                const partsPaid = data.filter(x => x.parent_id === i.id).reduce((s, x) => s + Number(x.amount), 0)
                return (
                <article key={i.id} className={cn('rounded-2xl border bg-white p-3', i.state === 'due' ? 'border-amber-300' : 'border-stone-200')}>
                  <button className="w-full text-left" onClick={() => setEditing(i)}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-stone-800">
                          {i.title}
                          {i.parent_id && <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 align-middle text-[11px] font-semibold text-emerald-700">part payment</span>}
                        </div>
                        <div className="mt-0.5 text-xs text-stone-500">
                          {format(parseISO(i.inv_date), 'd MMM yyyy')} · {catLabel(i.category)} · {whoPaid(i, partners)}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="tabular text-lg font-semibold">{inr(i.amount, { whole: true })}</div>
                        {i.state === 'due'
                          ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Still to pay</span>
                          : i.paid_on && i.paid_on !== i.inv_date && <span className="text-[11px] text-stone-500">paid {format(parseISO(i.paid_on), 'd MMM')}</span>}
                      </div>
                    </div>
                    {i.note && <p className="mt-2 text-sm text-stone-600">{i.note}</p>}
                  </button>
                  {partsPaid > 0 && (
                    <div className="mt-2">
                      <div className="flex justify-between text-xs text-stone-600">
                        <span>Paid {inr(partsPaid, { whole: true })} of {inr(partsPaid + Number(i.amount), { whole: true })}</span>
                        {i.state === 'due' && <span>{inr(i.amount, { whole: true })} left</span>}
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-stone-100">
                        <div className="h-full rounded-full bg-emerald-500"
                          style={{ width: `${i.state === 'due' ? (partsPaid / (partsPaid + Number(i.amount))) * 100 : 100}%` }} />
                      </div>
                    </div>
                  )}
                  {i.state === 'due' && (
                    <Button size="sm" variant="secondary" className="mt-2 w-full" onClick={() => setPaying(i)}>
                      <Check className="size-4" /> Pay
                    </Button>
                  )}
                </article>
                )
              })}
            </div>
          )}
        </>
      )}

      <BottomButton onClick={() => setEditing('new')}><Plus className="size-6" /> Add investment</BottomButton>
      {editing && <InvestmentForm row={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {paying && <MarkPaid row={paying} onClose={() => setPaying(null)} />}
    </div>
  )
}

function WhoPaidPicker({ source, partner, onChange }:
  { source: Source; partner: string | null; onChange: (s: Source, partner: string | null) => void }) {
  const partners = usePartnerIds()
  const opts = [
    ...partners.filter(p => p.id).map(p => ({ key: p.id!, label: p.name, s: 'partner' as Source, pid: p.id })),
    { key: 'both', label: 'Both equally', s: 'both' as Source, pid: null },
    { key: 'cafe', label: 'Café money', s: 'cafe' as Source, pid: null },
  ]
  return (
    <div>
      <span className="mb-1 block text-sm font-medium text-stone-700">Who paid</span>
      <div className="grid grid-cols-2 gap-2">
        {opts.map(o => {
          const on = source === o.s && (o.s !== 'partner' || partner === o.pid)
          return (
            <button key={o.key} type="button" onClick={() => onChange(o.s, o.pid)}
              className={cn('h-11 rounded-xl border text-sm font-semibold', on ? 'border-brand-600 bg-brand-600 text-white' : 'border-stone-300 bg-white text-stone-700')}>
              {o.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function InvestmentForm({ row, onClose }: { row?: Investment; onClose: () => void }) {
  const qc = useQueryClient()
  const [id] = useState(() => row?.id ?? uuid())
  const [amount, setAmount] = useState(row ? String(Number(row.amount)) : '')
  const [title, setTitle] = useState(row?.title ?? '')
  const [category, setCategory] = useState<Category>(row?.category ?? 'purchase')
  const [date, setDate] = useState(row?.inv_date ?? today())
  const [source, setSource] = useState<Source>(row?.source ?? 'both')
  const [partner, setPartner] = useState<string | null>(row?.partner_id ?? null)
  const [state, setState] = useState<'paid' | 'due'>(row?.state ?? 'paid')
  const [note, setNote] = useState(row?.note ?? '')
  const [busy, setBusy] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)
  const valid = isValidAmount(amount) && title.trim() && date && (source !== 'partner' || partner)

  async function save() {
    setBusy(true)
    const { error } = await supabase.rpc('investment_save', {
      p_id: id, p_date: date, p_title: title, p_category: category, p_amount: amount,
      p_source: source, p_partner: partner, p_state: state, p_note: note,
    })
    setBusy(false)
    if (error) { toast.error(errorMessage(error)); return }
    qc.invalidateQueries({ queryKey: ['p1', 'investments'] })
    toast.success(row ? 'Saved' : 'Investment added')
    onClose()
  }
  async function remove() {
    setBusy(true)
    const { error } = await supabase.rpc('investment_void', { p_id: id })
    setBusy(false)
    if (error) { toast.error(errorMessage(error)); return }
    qc.invalidateQueries({ queryKey: ['p1', 'investments'] })
    toast.success('Deleted')
    onClose()
  }

  return (
    <Sheet open onClose={onClose} title={row ? 'Edit investment' : 'Add investment'} footer={
      confirmDel ? (
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setConfirmDel(false)}>Keep</Button>
          <Button variant="danger" className="flex-1" loading={busy} onClick={remove}><Trash2 className="size-4" /> Delete</Button>
        </div>
      ) : (
        <div className="flex gap-2">
          {row && <Button variant="ghost" onClick={() => setConfirmDel(true)} aria-label="Delete"><Trash2 className="size-4" /></Button>}
          <Button size="lg" className="flex-1" disabled={!valid} loading={busy} onClick={save}>{row ? 'Save changes' : 'Add investment'}</Button>
        </div>
      )
    }>
      <div className="space-y-3">
        <Field label="Amount">
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-500">₹</span>
            <Input autoFocus={!row} inputMode="decimal" className="pl-7 text-lg" value={amount}
              onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))} />
          </div>
        </Field>
        <Field label="What was it for">
          <Input value={title} maxLength={120} onChange={e => setTitle(e.target.value)} placeholder="e.g. Café purchase – previous owner" />
        </Field>
        <div>
          <span className="mb-1 block text-sm font-medium text-stone-700">Category</span>
          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map(c => (
              <button key={c.value} type="button" onClick={() => setCategory(c.value)}
                className={cn('rounded-full border px-3 py-1.5 text-sm', category === c.value ? 'border-brand-600 bg-brand-600 text-white' : 'border-stone-300 bg-white text-stone-700')}>
                {c.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="mb-1 block text-sm font-medium text-stone-700">Status</span>
          <div className="grid grid-cols-2 gap-2">
            {(['paid', 'due'] as const).map(s => (
              <button key={s} type="button" onClick={() => setState(s)}
                className={cn('h-11 rounded-xl border text-sm font-semibold', state === s
                  ? (s === 'paid' ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-amber-500 bg-amber-500 text-white')
                  : 'border-stone-300 bg-white text-stone-700')}>
                {s === 'paid' ? 'Paid' : 'Still to pay'}
              </button>
            ))}
          </div>
        </div>
        <Field label={state === 'due' ? 'Date agreed' : 'Date paid'}>
          <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
        </Field>
        <WhoPaidPicker source={source} partner={partner} onChange={(s, p) => { setSource(s); setPartner(p) }} />
        <Field label="Note (optional)">
          <Textarea value={note} maxLength={500} onChange={e => setNote(e.target.value)} placeholder="e.g. paid by bank transfer, receipt with Anurag" />
        </Field>
      </div>
    </Sheet>
  )
}

/** Pay all or part of a "still to pay" entry. */
function MarkPaid({ row, onClose }: { row: Investment; onClose: () => void }) {
  const qc = useQueryClient()
  const [id] = useState(uuid)
  const left = Number(row.amount)
  const [amount, setAmount] = useState(String(left))
  const [date, setDate] = useState(today)
  const [source, setSource] = useState<Source>(row.source)
  const [partner, setPartner] = useState<string | null>(row.partner_id)
  const [busy, setBusy] = useState(false)
  const n = Number(amount)
  const tooMuch = isValidAmount(amount) && n > left
  const valid = isValidAmount(amount) && !tooMuch && (source !== 'partner' || partner)
  async function save() {
    setBusy(true)
    const { error } = await supabase.rpc('investment_pay', {
      p_id: id, p_due: row.id, p_amount: amount, p_paid_on: date, p_source: source, p_partner: partner,
    })
    setBusy(false)
    if (error) { toast.error(errorMessage(error)); return }
    qc.invalidateQueries({ queryKey: ['p1', 'investments'] })
    toast.success(n >= left ? 'Fully paid 🎉' : `${inr(n, { whole: true })} paid · ${inr(left - n, { whole: true })} left`)
    onClose()
  }
  return (
    <Sheet open onClose={onClose} title="Pay" footer={
      <Button size="lg" className="w-full" disabled={!valid} loading={busy} onClick={save}>
        {n >= left ? `Pay full ${inr(left, { whole: true })}` : isValidAmount(amount) ? `Pay ${inr(n, { whole: true })}` : 'Pay'}
      </Button>
    }>
      <div className="space-y-3">
        <p className="text-stone-600">{row.title} · <b>{inr(left, { whole: true })}</b> still to pay</p>
        <Field label="Amount paying now" error={tooMuch && `Only ${inr(left, { whole: true })} is left to pay`}
          hint={isValidAmount(amount) && n < left ? `${inr(left - n, { whole: true })} will still be left to pay` : undefined}>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-500">₹</span>
            <Input autoFocus inputMode="decimal" className="pl-7 text-lg" value={amount}
              onFocus={e => e.target.select()}
              onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))} />
          </div>
        </Field>
        <Field label="Paid on"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
        <WhoPaidPicker source={source} partner={partner} onChange={(s, p) => { setSource(s); setPartner(p) }} />
      </div>
    </Sheet>
  )
}
