import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { addMonths, eachDayOfInterval, endOfMonth, format, getDay, parseISO, startOfMonth } from 'date-fns'
import { ArrowLeft, ChevronLeft, ChevronRight, Loader2, MessageCircle, Pencil, Trash2, UserPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { iso, today } from '@/lib/dates'
import { inr, isValidAmount } from '@/lib/money'
import { errorMessage } from '@/lib/errors'
import { uuid } from '@/lib/uuid'
import { Button, ErrorBox, Field, Input, Sheet, Spinner, cn } from '@/components/ui'
import { isNative } from './native'

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------
type DayStatus = 'present' | 'off' | 'half' | 'absent'
interface Calc {
  salary: number; days_in_month: number; per_day: number; days_counted: number
  off: number; half: number; absent: number; leave_total: number; allowed: number; lwp: number
  deduction: number; earned: number; month_complete: boolean
}
interface Payment { id: string; pay_date: string; amount: number; kind: 'advance' | 'salary'; note: string | null }
export interface StaffRow {
  id: string; name: string; phone: string | null; paid_leaves: number; join_date: string; left_date: string | null
  calc: Calc; carried: number; advances: number; salary_paid: number; remaining: number
  days: { day: string; status: Exclude<DayStatus, 'present'> }[]; payments: Payment[]
}

const STATUS: Record<DayStatus, { label: string; short: string; chip: string; cell: string }> = {
  present: { label: 'Present', short: 'P', chip: 'bg-emerald-600 text-white border-emerald-600', cell: 'bg-white text-stone-700' },
  half: { label: 'Half day', short: '½', chip: 'bg-amber-500 text-white border-amber-500', cell: 'bg-amber-100 text-amber-900' },
  off: { label: 'Leave / Off', short: 'L', chip: 'bg-sky-600 text-white border-sky-600', cell: 'bg-sky-100 text-sky-900' },
  absent: { label: 'Absent', short: 'A', chip: 'bg-red-600 text-white border-red-600', cell: 'bg-red-100 text-red-900' },
}
const ORDER: DayStatus[] = ['present', 'half', 'off', 'absent']

const monthKey = (d: Date) => iso(startOfMonth(d))

function useStaffMonth(month: string) {
  return useQuery({
    queryKey: ['p1', 'staff', month],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('staff_month', { p_month: month, p_today: today() })
      if (error) throw error
      return (data ?? []) as StaffRow[]
    },
  })
}

function useRefresh() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['p1', 'staff'] })
}

async function setDays(staff: string, from: string, to: string, status: DayStatus) {
  const { error } = await supabase.rpc('staff_set_days', { p_staff: staff, p_from: from, p_to: to, p_status: status })
  if (error) throw error
}

const statusOn = (s: StaffRow, day: string): DayStatus => s.days.find(d => d.day === day)?.status ?? 'present'
const working = (s: StaffRow, day: string) => day >= s.join_date && (!s.left_date || day <= s.left_date)
const num = (n: number) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })

// ---------------------------------------------------------------------------
// Staff tab
// ---------------------------------------------------------------------------
export default function StaffTab() {
  const [month, setMonth] = useState(() => monthKey(new Date()))
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const { data = [], isLoading, error } = useStaffMonth(month)
  const isCurrent = month === monthKey(new Date())
  const totals = useMemo(() => ({
    remaining: data.reduce((s, r) => s + Number(r.remaining), 0),
    earned: data.reduce((s, r) => s + Number(r.calc.earned), 0),
  }), [data])
  const openRow = data.find(r => r.id === open)

  return (
    <div>
      <div className="mb-4 flex items-center justify-between rounded-2xl bg-white p-1 ring-1 ring-stone-200">
        <button onClick={() => setMonth(monthKey(addMonths(parseISO(month), -1)))} className="rounded-xl p-2 active:bg-stone-100" aria-label="Previous month">
          <ChevronLeft className="size-5" />
        </button>
        <span className="font-semibold">{format(parseISO(month), 'MMMM yyyy')}</span>
        <button onClick={() => setMonth(monthKey(addMonths(parseISO(month), 1)))} disabled={isCurrent}
          className="rounded-xl p-2 active:bg-stone-100 disabled:opacity-30" aria-label="Next month">
          <ChevronRight className="size-5" />
        </button>
      </div>

      {isLoading ? <Spinner /> : error ? <ErrorBox error={error} /> : !data.length ? (
        <div className="rounded-3xl border border-dashed border-stone-300 px-6 py-12 text-center">
          <p className="font-medium text-stone-700">No staff yet</p>
          <p className="mt-1 text-sm text-stone-500">Tap <b>Add staff</b> to add someone with their monthly salary.</p>
        </div>
      ) : (
        <>
          {isCurrent && <TodayPanel rows={data.filter(r => working(r, today()))} />}

          <section className="mb-3 grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
              <div className="text-xs text-stone-500">{isCurrent ? 'Earned so far' : 'Salary for month'}</div>
              <div className="tabular text-lg font-semibold">{inr(totals.earned, { whole: true })}</div>
            </div>
            <div className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
              <div className="text-xs text-stone-500">Still to pay</div>
              <div className={cn('tabular text-lg font-semibold', totals.remaining < 0 && 'text-red-700')}>{inr(totals.remaining, { whole: true })}</div>
            </div>
          </section>

          <div className="space-y-2">
            {data.map(r => (
              <button key={r.id} onClick={() => setOpen(r.id)}
                className="w-full rounded-2xl border border-stone-200 bg-white p-3 text-left active:bg-stone-50">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-stone-800">{r.name}{r.left_date && <span className="ml-2 text-xs font-normal text-stone-400">left</span>}</div>
                    <div className="text-xs text-stone-500">
                      {inr(r.calc.salary, { whole: true })}/month · leave {num(r.calc.leave_total)}{r.calc.lwp > 0 && <span className="text-red-600"> · LWP {num(r.calc.lwp)}</span>}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className={cn('tabular text-lg font-semibold', r.remaining < 0 ? 'text-red-700' : 'text-stone-900')}>{inr(r.remaining, { whole: true })}</div>
                    <div className="text-[11px] text-stone-500">{r.remaining < 0 ? 'advance to recover' : 'to pay'}</div>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </>
      )}

      <BottomButton onClick={() => setAdding(true)}><UserPlus className="size-5" /> Add staff</BottomButton>
      {adding && <StaffForm onClose={() => setAdding(false)} />}
      {openRow && <StaffDetail row={openRow} month={month} onClose={() => setOpen(null)} />}
    </div>
  )
}

export function BottomButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <div className="pb-safe pointer-events-none fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-surface via-surface/90 to-transparent pt-6">
      <div className="mx-auto max-w-lg px-4 pb-4">
        <button onClick={onClick}
          className="pointer-events-auto flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand-600 text-lg font-semibold text-white shadow-lg active:bg-brand-700">
          {children}
        </button>
      </div>
    </div>
  )
}

/** Today's attendance in one tap per person. */
function TodayPanel({ rows }: { rows: StaffRow[] }) {
  const refresh = useRefresh()
  const [busy, setBusy] = useState<string | null>(null)
  const t = today()
  if (!rows.length) return null
  async function mark(r: StaffRow, s: DayStatus) {
    setBusy(r.id)
    try { await setDays(r.id, t, t, s); await refresh() } catch (e) { toast.error(errorMessage(e)) }
    setBusy(null)
  }
  return (
    <section className="mb-4 rounded-2xl bg-white p-3 ring-1 ring-stone-200">
      <h2 className="mb-1 text-sm font-semibold text-stone-700">Today · {format(new Date(), 'EEE d MMM')}</h2>
      <p className="mb-2 text-xs text-stone-500">Everyone is present unless you change it.</p>
      <div className="space-y-2">
        {rows.map(r => {
          const cur = statusOn(r, t)
          return (
            <div key={r.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.name}</span>
              {busy === r.id && <Loader2 className="size-4 animate-spin text-stone-400" />}
              <div className="flex gap-1">
                {ORDER.map(s => (
                  <button key={s} onClick={() => cur !== s && mark(r, s)} disabled={busy === r.id} aria-label={STATUS[s].label}
                    className={cn('size-9 rounded-lg border text-sm font-semibold',
                      cur === s ? STATUS[s].chip : 'border-stone-200 bg-white text-stone-500 active:bg-stone-100')}>
                    {STATUS[s].short}
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      <p className="mt-2 text-[11px] text-stone-400">P present · ½ half day · L leave/off · A absent</p>
    </section>
  )
}

// ---------------------------------------------------------------------------
// One person: calendar, slip, advances
// ---------------------------------------------------------------------------
function StaffDetail({ row: r, month, onClose }: { row: StaffRow; month: string; onClose: () => void }) {
  const [editing, setEditing] = useState(false)
  const [leave, setLeave] = useState(false)
  const [pay, setPay] = useState<'advance' | 'salary' | null>(null)
  const [dayPick, setDayPick] = useState<string | null>(null)
  const c = r.calc
  const isCurrent = month === monthKey(new Date())

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-surface" role="dialog" aria-modal="true" aria-label={r.name}>
      <header className="pt-safe border-b border-stone-200 bg-white">
        <div className="mx-auto flex h-14 max-w-lg items-center gap-2 px-2">
          <button onClick={onClose} className="rounded-full p-2 text-stone-600 active:bg-stone-100" aria-label="Back"><ArrowLeft className="size-6" /></button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-semibold leading-tight">{r.name}</h2>
            <p className="text-xs text-stone-500">{format(parseISO(month), 'MMMM yyyy')}</p>
          </div>
          <button onClick={() => setEditing(true)} className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm text-stone-600 active:bg-stone-100">
            <Pencil className="size-4" /> Edit
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-lg space-y-4 px-4 py-4 pb-10">
          {/* What they're owed */}
          <section className="rounded-3xl bg-brand-700 p-4 text-white">
            <div className="text-sm text-brand-100">{r.remaining < 0 ? 'Advance to recover' : 'Remaining to pay'}</div>
            <div className="tabular text-3xl font-bold">{inr(Math.abs(r.remaining), { whole: true })}</div>
            <div className="mt-3 space-y-1 text-sm">
              {Number(r.carried) !== 0 && <Line label={r.carried > 0 ? 'Due from earlier months' : 'Advance from earlier months'} value={inr(Math.abs(r.carried))} />}
              <Line label={isCurrent && !c.month_complete ? 'Earned so far this month' : 'Net salary this month'} value={inr(c.earned)} />
              {r.advances > 0 && <Line label="Advance given" value={`− ${inr(r.advances)}`} />}
              {r.salary_paid > 0 && <Line label="Salary paid" value={`− ${inr(r.salary_paid)}`} />}
            </div>
          </section>

          <div className="grid grid-cols-3 gap-2">
            <Button variant="secondary" onClick={() => setLeave(true)}>Add leave</Button>
            <Button variant="secondary" onClick={() => setPay('advance')}>Advance</Button>
            <Button variant="secondary" onClick={() => setPay('salary')}>Pay salary</Button>
          </div>

          <Calendar r={r} month={month} onPick={setDayPick} />

          {/* Slip */}
          <section className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
            <h3 className="mb-2 font-semibold">Salary calculation</h3>
            <div className="space-y-1 text-sm text-stone-700">
              <Line label="Monthly salary" value={inr(c.salary)} />
              <Line label="Allowed paid leaves" value={num(c.allowed)} />
              <Line label="Leaves taken" value={leaveText(c) || 'none'} />
              <Line label="Total leave" value={`${num(c.leave_total)} days`} />
              <Line label="LWP (leave without pay)" value={`${num(c.lwp)} days`} />
              <Line label="Per-day salary" value={`${inr(c.salary)} ÷ ${c.days_in_month} = ${inr(c.per_day)}`} />
              {c.lwp > 0 && <Line label="LWP deduction" value={`${num(c.lwp)} × ${inr(c.per_day)} = ${inr(c.deduction)}`} />}
              {c.days_counted < c.days_in_month && (
                <Line label={c.month_complete ? 'Days employed' : 'Days counted so far'} value={`${c.days_counted} of ${c.days_in_month}`} />
              )}
              <div className="border-t border-stone-100 pt-1"><Line label={<b>Net salary</b>} value={<b>{inr(c.earned, { whole: true })}</b>} /></div>
            </div>
            <Button className="mt-3 w-full bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800" onClick={() => sendSlip(r, month)}>
              <MessageCircle className="size-4" /> Send slip on WhatsApp
            </Button>
          </section>

          {r.payments.length > 0 && <Payments r={r} />}
        </div>
      </div>

      {editing && <StaffForm row={r} onClose={() => setEditing(false)} />}
      {leave && <LeaveForm r={r} onClose={() => setLeave(false)} />}
      {pay && <PayForm r={r} kind={pay} onClose={() => setPay(null)} />}
      {dayPick && <DayStatusSheet r={r} day={dayPick} onClose={() => setDayPick(null)} />}
    </div>
  )
}

function Line({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return <div className="flex justify-between gap-3"><span className="opacity-80">{label}</span><span className="tabular text-right">{value}</span></div>
}

function leaveText(c: Calc) {
  return [c.off && `${num(c.off)} off`, c.half && `${num(c.half)} half day`, c.absent && `${num(c.absent)} absent`].filter(Boolean).join(', ')
}

function Calendar({ r, month, onPick }: { r: StaffRow; month: string; onPick: (day: string) => void }) {
  const first = parseISO(month)
  const days = eachDayOfInterval({ start: first, end: endOfMonth(first) })
  const lead = (getDay(first) + 6) % 7 // Monday first
  const t = today()
  return (
    <section className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
      <div className="mb-2 flex items-baseline justify-between">
        <h3 className="font-semibold">Attendance</h3>
        <span className="text-xs text-stone-500">Tap a day to change</span>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-stone-400">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <div key={i}>{d}</div>)}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {Array.from({ length: lead }, (_, i) => <div key={`x${i}`} />)}
        {days.map(d => {
          const day = iso(d)
          const on = working(r, day)
          const s = statusOn(r, day)
          return (
            <button key={day} disabled={!on} onClick={() => onPick(day)}
              className={cn('flex aspect-square flex-col items-center justify-center rounded-lg text-sm ring-1 ring-stone-100',
                on ? STATUS[s].cell : 'bg-stone-50 text-stone-300', day === t && 'ring-2 ring-brand-500',
                day > t && s === 'present' && on && 'text-stone-400')}>
              <span className="leading-none">{d.getDate()}</span>
              {on && s !== 'present' && <span className="text-[10px] font-bold leading-none">{STATUS[s].short}</span>}
            </button>
          )
        })}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-stone-500">
        {(['half', 'off', 'absent'] as DayStatus[]).map(s => (
          <span key={s} className="flex items-center gap-1"><span className={cn('size-3 rounded', STATUS[s].cell)} />{STATUS[s].label}</span>
        ))}
      </div>
    </section>
  )
}

function DayStatusSheet({ r, day, onClose }: { r: StaffRow; day: string; onClose: () => void }) {
  const refresh = useRefresh()
  const [busy, setBusy] = useState(false)
  const cur = statusOn(r, day)
  async function pick(s: DayStatus) {
    if (s === cur) return onClose()
    setBusy(true)
    try { await setDays(r.id, day, day, s); await refresh(); onClose() } catch (e) { toast.error(errorMessage(e)); setBusy(false) }
  }
  return (
    <Sheet open onClose={onClose} title={`${r.name.split(' ')[0]} · ${format(parseISO(day), 'EEE d MMM')}`}>
      <div className="grid grid-cols-2 gap-2">
        {ORDER.map(s => (
          <button key={s} disabled={busy} onClick={() => pick(s)}
            className={cn('h-14 rounded-xl border text-base font-semibold', s === cur ? STATUS[s].chip : 'border-stone-300 bg-white active:bg-stone-50')}>
            {STATUS[s].label}
          </button>
        ))}
      </div>
    </Sheet>
  )
}

function LeaveForm({ r, onClose }: { r: StaffRow; onClose: () => void }) {
  const refresh = useRefresh()
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [status, setStatus] = useState<DayStatus>('off')
  const [busy, setBusy] = useState(false)
  const days = from && to && to >= from ? Math.round((parseISO(to).getTime() - parseISO(from).getTime()) / 86400000) + 1 : 0
  async function save() {
    setBusy(true)
    try {
      await setDays(r.id, from, to, status)
      await refresh()
      toast.success(status === 'present' ? 'Marked present' : `${STATUS[status].label} saved for ${days} day${days === 1 ? '' : 's'}`)
      onClose()
    } catch (e) { toast.error(errorMessage(e)); setBusy(false) }
  }
  return (
    <Sheet open onClose={onClose} title={`Leave for ${r.name.split(' ')[0]}`} footer={
      <Button size="lg" className="w-full" disabled={!days} loading={busy} onClick={save}>
        Save {days ? `${days} day${days === 1 ? '' : 's'}` : ''}
      </Button>
    }>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Field label="From"><Input type="date" value={from} onChange={e => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value) }} /></Field>
          <Field label="To"><Input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></Field>
        </div>
        <div>
          <span className="mb-1 block text-sm font-medium text-stone-700">Mark these days as</span>
          <div className="grid grid-cols-2 gap-2">
            {(['off', 'absent', 'half', 'present'] as DayStatus[]).map(s => (
              <button key={s} type="button" onClick={() => setStatus(s)}
                className={cn('h-11 rounded-xl border text-sm font-semibold', s === status ? STATUS[s].chip : 'border-stone-300 bg-white')}>
                {s === 'present' ? 'Present (undo)' : STATUS[s].label}
              </button>
            ))}
          </div>
        </div>
        <p className="text-xs text-stone-500">Up to {num(r.paid_leaves)} leave days a month are paid; the rest is LWP.</p>
      </div>
    </Sheet>
  )
}

function PayForm({ r, kind, onClose }: { r: StaffRow; kind: 'advance' | 'salary'; onClose: () => void }) {
  const refresh = useRefresh()
  const [id] = useState(uuid)
  const [amount, setAmount] = useState(kind === 'salary' && r.remaining > 0 ? String(Math.round(r.remaining)) : '')
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    const { error } = await supabase.rpc('staff_pay', { p_id: id, p_staff: r.id, p_date: date, p_amount: amount, p_kind: kind, p_note: note })
    if (error) { toast.error(errorMessage(error)); setBusy(false); return }
    await refresh()
    toast.success(kind === 'advance' ? `Advance ${inr(amount)} saved` : `Salary ${inr(amount)} paid`)
    onClose()
  }
  return (
    <Sheet open onClose={onClose} title={kind === 'advance' ? `Advance to ${r.name.split(' ')[0]}` : `Pay ${r.name.split(' ')[0]}`} footer={
      <Button size="lg" className="w-full" disabled={!isValidAmount(amount)} loading={busy} onClick={save}>Save</Button>
    }>
      <div className="space-y-3">
        <Field label="Amount">
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-500">₹</span>
            <Input autoFocus inputMode="decimal" className="pl-7 text-lg" value={amount}
              onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))} />
          </div>
        </Field>
        <Field label="Date"><Input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></Field>
        <Field label="Note (optional)"><Input value={note} maxLength={200} onChange={e => setNote(e.target.value)} placeholder={kind === 'advance' ? 'e.g. festival' : ''} /></Field>
        {kind === 'advance' && <p className="text-xs text-stone-500">Advances are taken off the salary automatically. If they’re more than the salary, the rest carries to next month.</p>}
      </div>
    </Sheet>
  )
}

function Payments({ r }: { r: StaffRow }) {
  const refresh = useRefresh()
  const [del, setDel] = useState<Payment | null>(null)
  const [busy, setBusy] = useState(false)
  async function remove() {
    if (!del) return
    setBusy(true)
    const { error } = await supabase.rpc('staff_void_payment', { p_id: del.id })
    setBusy(false)
    if (error) { toast.error(errorMessage(error)); return }
    await refresh(); setDel(null); toast.success('Removed')
  }
  return (
    <section className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
      <h3 className="mb-2 font-semibold">Money given this month</h3>
      <ul className="divide-y divide-stone-100 text-sm">
        {r.payments.map(p => (
          <li key={p.id} className="flex items-center gap-2 py-2">
            <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', p.kind === 'advance' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800')}>
              {p.kind === 'advance' ? 'Advance' : 'Salary'}
            </span>
            <span className="min-w-0 flex-1 truncate text-stone-600">{format(parseISO(p.pay_date), 'd MMM')}{p.note && ` · ${p.note}`}</span>
            <span className="tabular font-medium">{inr(p.amount)}</span>
            <button onClick={() => setDel(p)} className="rounded-full p-1 text-stone-400 active:bg-stone-100" aria-label="Remove"><X className="size-4" /></button>
          </li>
        ))}
      </ul>
      {del && (
        <Sheet open onClose={() => setDel(null)} title="Remove this entry?" footer={
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setDel(null)}>Keep</Button>
            <Button variant="danger" className="flex-1" loading={busy} onClick={remove}><Trash2 className="size-4" /> Remove</Button>
          </div>
        }>
          <p className="text-stone-600">{del.kind === 'advance' ? 'Advance' : 'Salary'} of {inr(del.amount)} on {format(parseISO(del.pay_date), 'd MMM')}. Use this only for mistakes.</p>
        </Sheet>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Add / edit a person
// ---------------------------------------------------------------------------
function StaffForm({ row, onClose }: { row?: StaffRow; onClose: () => void }) {
  const refresh = useRefresh()
  const [id] = useState(() => row?.id ?? uuid())
  const [name, setName] = useState(row?.name ?? '')
  const [phone, setPhone] = useState(row?.phone ?? '')
  const [salary, setSalary] = useState(row ? String(Number(row.calc.salary)) : '')
  const [salaryFrom, setSalaryFrom] = useState(() => monthKey(new Date()).slice(0, 7))
  const [leaves, setLeaves] = useState(row ? String(Number(row.paid_leaves)) : '2')
  const [join, setJoin] = useState(row?.join_date ?? today())
  const [left, setLeft] = useState(row?.left_date ?? '')
  const [busy, setBusy] = useState(false)
  const salaryChanged = row && Number(salary) !== Number(row.calc.salary)
  const valid = name.trim() && isValidAmount(salary, true) && /^\d+(\.5)?$/.test(leaves) && join

  async function save() {
    setBusy(true)
    const { error } = await supabase.rpc('staff_save', {
      p_id: id, p_name: name, p_phone: phone, p_salary: salary, p_salary_from: `${salaryFrom}-01`,
      p_paid_leaves: leaves, p_join: join, p_left: left || null,
    })
    if (error) { toast.error(errorMessage(error)); setBusy(false); return }
    await refresh()
    toast.success(row ? 'Saved' : `${name.trim()} added`)
    onClose()
  }

  return (
    <Sheet open onClose={onClose} title={row ? `Edit ${row.name}` : 'Add staff'} footer={
      <Button size="lg" className="w-full" disabled={!valid} loading={busy} onClick={save}>{row ? 'Save changes' : 'Add staff'}</Button>
    }>
      <div className="space-y-3">
        <Field label="Name"><Input autoFocus={!row} value={name} maxLength={80} onChange={e => setName(e.target.value)} /></Field>
        <Field label="Phone (for WhatsApp slip, optional)">
          <Input type="tel" inputMode="tel" value={phone} maxLength={20} onChange={e => setPhone(e.target.value)} placeholder="98xxxxxxxx" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Monthly salary">
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-500">₹</span>
              <Input inputMode="numeric" className="pl-7" value={salary} onChange={e => setSalary(e.target.value.replace(/[^\d.]/g, ''))} />
            </div>
          </Field>
          <Field label="Paid leaves / month">
            <Input inputMode="decimal" value={leaves} onChange={e => setLeaves(e.target.value.replace(/[^\d.]/g, ''))} />
          </Field>
        </div>
        {salaryChanged && (
          <Field label="New salary applies from" hint="Earlier months keep the old salary.">
            <Input type="month" value={salaryFrom} onChange={e => setSalaryFrom(e.target.value)} />
          </Field>
        )}
        <Field label="Joining date" hint="Salary counts from this day."><Input type="date" value={join} onChange={e => setJoin(e.target.value)} /></Field>
        {row && (
          <Field label="Left on (only if they stopped working)">
            <div className="flex gap-2">
              <Input type="date" value={left} min={join} onChange={e => setLeft(e.target.value)} />
              {left && <Button variant="ghost" onClick={() => setLeft('')}>Clear</Button>}
            </div>
          </Field>
        )}
      </div>
    </Sheet>
  )
}

// ---------------------------------------------------------------------------
// WhatsApp salary slip (same layout as the café's paper slip)
// ---------------------------------------------------------------------------
function sendSlip(r: StaffRow, month: string) {
  const c = r.calc
  const rs = (n: number) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })
  const full = c.days_counted === c.days_in_month
  const exact = full ? Number(c.salary) - Number(c.deduction) : (c.days_counted - c.lwp) * Number(c.per_day)
  const exactText = rs(Math.round(exact * 100) / 100)
  const lines = [
    `Hi ${r.name},`,
    '',
    `Sharing your Salary Slip for ${format(parseISO(month), 'MMMM yyyy')} from Sip Sip Spot.`,
    '',
    '_Salary Details_',
    `Monthly Salary: ${rs(c.salary)}`,
    ...(!full ? [`Days counted: ${c.days_counted} of ${c.days_in_month}`] : []),
    '',
    '_Leave Details_',
    `Allowed Leaves: ${num(c.allowed)}`,
    `Leaves Taken: ${leaveText(c) || 'none'}`,
    `Total Leave = ${num(c.leave_total)} days`,
    `LWP = ${num(c.lwp)} days`,
    '',
    '_Calculation_',
    `Per-day Salary = ${rs(c.salary)} ÷ ${c.days_in_month} = ${rs(c.per_day)}`,
    ...(c.lwp > 0 ? [`LWP Deduction = ${num(c.lwp)} × ${rs(c.per_day)} = ${rs(c.deduction)}`] : []),
    '',
    exactText === rs(c.earned)
      ? `✅ _Net Salary Payable = ${rs(c.earned)}_`
      : `✅ _Net Salary Payable = ${exactText}_\n(Rounded ${rs(c.earned)})`,
    ...(r.advances > 0 || r.salary_paid > 0 || Number(r.carried) !== 0 ? [
      '',
      ...(Number(r.carried) > 0 ? [`Due from earlier months: ${rs(r.carried)}`] : []),
      ...(Number(r.carried) < 0 ? [`Advance from earlier months: ${rs(-r.carried)}`] : []),
      ...(r.advances > 0 ? [`Advance taken: ${rs(r.advances)}`] : []),
      ...(r.salary_paid > 0 ? [`Salary paid: ${rs(r.salary_paid)}`] : []),
      r.remaining >= 0 ? `_Remaining to pay = ${rs(Math.round(r.remaining))}_` : `_Advance still to recover = ${rs(Math.round(-r.remaining))}_`,
    ] : []),
    '',
    '— From Management',
    'Sip Sip Spot',
  ]
  const digits = (r.phone ?? '').replace(/\D/g, '')
  const to = digits.length === 10 ? `91${digits}` : digits.length > 10 ? digits : ''
  const url = `https://wa.me/${to}?text=${encodeURIComponent(lines.join('\n'))}`
  if (isNative) window.location.href = url // opens WhatsApp
  else window.open(url, '_blank')
}
