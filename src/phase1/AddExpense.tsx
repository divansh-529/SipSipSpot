import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Loader2, Plus, X } from 'lucide-react'
import { format, parseISO, subDays } from 'date-fns'
import { iso, today } from '@/lib/dates'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { uuid } from '@/lib/uuid'
import { fromPaise, inr, isValidAmount, toPaise } from '@/lib/money'
import { errorMessage } from '@/lib/errors'
import { cn } from '@/components/ui'
import { useRecentItems } from './data'
import { draftStore, notifyPartner } from './native'

interface Row { key: string; name: string; qty: string; price: string }
const blank = (): Row => ({ key: uuid(), name: '', qty: '', price: '' })
const filled = (r: Row) => r.name.trim() !== '' || r.price.trim() !== ''
const complete = (r: Row) => r.name.trim() !== '' && isValidAmount(r.price)

export default function AddExpense({ uid, partnerName, onClose }: { uid: string; partnerName: string; onClose: () => void }) {
  const qc = useQueryClient()
  const { data: recent = [] } = useRecentItems()
  const [rows, setRows] = useState<Row[]>(() => {
    try {
      const saved = JSON.parse(draftStore.get(uid) ?? 'null') as Row[] | null
      if (Array.isArray(saved) && saved.some(filled)) return [...saved.filter(filled).map(r => ({ ...r, qty: r.qty ?? '' })), blank()]
    } catch { /* no draft */ }
    return [blank()]
  })
  // One id per attempt: a retry after a network error can't post twice
  const [postId, setPostId] = useState(uuid)
  const [busy, setBusy] = useState(false)
  const [date, setDate] = useState(today)
  const [showErrors, setShowErrors] = useState(false)
  const refs = useRef(new Map<string, HTMLInputElement>())
  const focusLater = useRef<string | null>(null)

  const nameRef = (k: string) => (el: HTMLInputElement | null) => { if (el) refs.current.set(`${k}:name`, el); else refs.current.delete(`${k}:name`) }
  const qtyRef = (k: string) => (el: HTMLInputElement | null) => { if (el) refs.current.set(`${k}:qty`, el); else refs.current.delete(`${k}:qty`) }
  const priceRef = (k: string) => (el: HTMLInputElement | null) => { if (el) refs.current.set(`${k}:price`, el); else refs.current.delete(`${k}:price`) }

  // focus a field after React has rendered it
  useEffect(() => {
    if (!focusLater.current) return
    const el = refs.current.get(focusLater.current)
    focusLater.current = null
    if (el) { el.focus(); if (el.inputMode === 'decimal') el.select() }
  })
  useEffect(() => { refs.current.get(`${rows[0].key}:name`)?.focus() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // keep a draft in case the app gets closed mid-entry
  useEffect(() => {
    if (rows.some(filled)) draftStore.set(uid, JSON.stringify(rows.filter(filled)))
    else draftStore.del(uid)
  }, [rows, uid])

  const used = rows.filter(filled)
  const ready = used.length > 0 && used.every(complete)
  const total = fromPaise(used.filter(complete).reduce((s, r) => s + toPaise(r.price), 0))

  const update = (key: string, patch: Partial<Row>) => setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch } : r)))
  const remove = (key: string) => setRows(rs => {
    const left = rs.filter(r => r.key !== key)
    return left.length ? left : [blank()]
  })

  /** Moves to the next row's name, adding a row when on the last one. */
  function nextRow(key: string) {
    const i = rows.findIndex(r => r.key === key)
    if (i < rows.length - 1) { focusLater.current = `${rows[i + 1].key}:name`; setRows(rs => [...rs]); return }
    const r = blank()
    focusLater.current = `${r.key}:name`
    setRows(rs => [...rs, r])
  }

  /** Tap a suggestion: fills the empty row (or adds one) and jumps to its price. */
  function pick(s: { name: string; qty?: string | null; price: number }) {
    const empty = rows.find(r => !filled(r))
    const price = fromPaise(toPaise(s.price)).replace(/\.00$/, '')
    if (empty) {
      focusLater.current = `${empty.key}:price`
      update(empty.key, { name: s.name, qty: s.qty ?? '', price })
    } else {
      const r = { ...blank(), name: s.name, qty: s.qty ?? '', price }
      focusLater.current = `${r.key}:price`
      setRows(rs => [...rs, r])
    }
  }

  const inList = useMemo(() => new Set(rows.map(r => r.name.trim().toLowerCase())), [rows])
  const suggestions = recent.filter(s => !inList.has(s.name.toLowerCase())).slice(0, 16)

  async function post() {
    if (!ready) { setShowErrors(true); return }
    setBusy(true)
    const items = used.map(r => ({ name: r.name.trim(), qty: r.qty.trim(), price: fromPaise(toPaise(r.price)) }))
    const { error } = await supabase.rpc('post_expense', { p_id: postId, p_items: items, p_date: date })
    setBusy(false)
    if (error) { toast.error(errorMessage(error)); return }
    notifyPartner(postId)
    draftStore.del(uid)
    toast.success(`Posted ${inr(total)} · ${partnerName} will be notified`)
    qc.invalidateQueries({ queryKey: ['p1'] })
    setPostId(uuid())
    setDate(today())
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-surface" role="dialog" aria-modal="true" aria-label="Add expense">
      <header className="pt-safe border-b border-stone-200 bg-white">
        <div className="mx-auto flex h-14 max-w-lg items-center gap-2 px-2">
          <button onClick={onClose} className="rounded-full p-2 text-stone-600 active:bg-stone-100" aria-label="Close">
            <X className="size-6" />
          </button>
          <h2 className="text-lg font-semibold">Add expense</h2>
          {used.length > 0 && (
            <button onClick={() => { setRows([blank()]); setShowErrors(false) }}
              className="ml-auto rounded-lg px-3 py-1.5 text-sm text-stone-500 active:bg-stone-100">Clear</button>
          )}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-lg px-4 py-4">
          <DatePick value={date} onChange={setDate} />

          {suggestions.length > 0 && (
            <div className="mb-4">
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-stone-500">Tap to add</p>
              <div className="flex flex-wrap gap-2">
                {suggestions.map(s => (
                  <button key={s.name} type="button" onClick={() => pick(s)}
                    className="rounded-full border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 active:bg-brand-50">
                    {s.name}{s.qty ? ` · ${s.qty}` : ''} <span className="text-stone-400">{inr(s.price, { whole: Number(s.price) % 1 === 0 })}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2">
            {rows.map((r, i) => {
              const nameBad = showErrors && filled(r) && !r.name.trim()
              const priceBad = showErrors && filled(r) && !isValidAmount(r.price)
              return (
                <div key={r.key} className="flex items-center gap-1.5">
                  <input ref={nameRef(r.key)} value={r.name} placeholder={i === 0 ? 'Item, e.g. Milk' : 'Item'}
                    autoCapitalize="sentences" autoComplete="off" enterKeyHint="next" maxLength={120}
                    onChange={e => update(r.key, { name: e.target.value })}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); refs.current.get(`${r.key}:qty`)?.focus() } }}
                    className={cn('h-12 min-w-0 flex-1 rounded-xl border bg-white px-3 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200',
                      nameBad ? 'border-red-400' : 'border-stone-300')} />
                  <input ref={qtyRef(r.key)} value={r.qty} placeholder="Qty" autoComplete="off" enterKeyHint="next" maxLength={20}
                    aria-label="Quantity" onChange={e => update(r.key, { qty: e.target.value })}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); refs.current.get(`${r.key}:price`)?.focus() } }}
                    className="h-12 w-[4.5rem] shrink-0 rounded-xl border border-stone-300 bg-white px-2 text-center text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200" />
                  <div className="relative w-24 shrink-0">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-500">₹</span>
                    <input ref={priceRef(r.key)} value={r.price} placeholder="0" inputMode="decimal" enterKeyHint="next"
                      onChange={e => update(r.key, { price: e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1') })}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); nextRow(r.key) } }}
                      className={cn('tabular h-12 w-full rounded-xl border bg-white pl-7 pr-2 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200',
                        priceBad ? 'border-red-400' : 'border-stone-300')} />
                  </div>
                  <button type="button" onClick={() => remove(r.key)} aria-label="Remove item"
                    className={cn('rounded-full p-2 text-stone-400 active:bg-stone-100', rows.length === 1 && !filled(r) && 'invisible')}>
                    <X className="size-5" />
                  </button>
                </div>
              )
            })}
          </div>
          {showErrors && !ready && (
            <p className="mt-2 text-sm text-red-600">{used.length ? 'Each item needs a name and a price.' : 'Add at least one item.'}</p>
          )}

          <button type="button" onClick={() => nextRow(rows[rows.length - 1].key)}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-stone-300 py-3 text-sm font-medium text-stone-600 active:bg-stone-100">
            <Plus className="size-4" /> Add another item
          </button>
        </div>
      </div>

      <footer className="pb-safe border-t border-stone-200 bg-white">
        <div className="mx-auto max-w-lg px-4 py-3">
          <button type="button" onClick={post} disabled={busy}
            className={cn('flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-lg font-semibold text-white',
              ready ? 'bg-brand-600 active:bg-brand-700' : 'bg-brand-300')}>
            {busy && <Loader2 className="size-5 animate-spin" />}
            {ready ? `Post ${inr(total)}` : 'Post'}
            {ready && used.length > 1 && <span className="text-sm font-normal opacity-80">· {used.length} items</span>}
          </button>
        </div>
      </footer>
    </div>
  )
}

/** Today / Yesterday / any other day (never in the future). */
export function DatePick({ value, onChange }: { value: string; onChange: (d: string) => void }) {
  const t = today()
  const y = iso(subDays(new Date(), 1))
  const other = value !== t && value !== y
  const chip = (active: boolean) => cn('flex h-10 items-center gap-1.5 rounded-full border px-4 text-sm font-medium',
    active ? 'border-brand-600 bg-brand-600 text-white' : 'border-stone-300 bg-white text-stone-700 active:bg-stone-100')
  return (
    <div className="mb-4">
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-stone-500">Date</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={chip(value === t)} onClick={() => onChange(t)}>Today</button>
        <button type="button" className={chip(value === y)} onClick={() => onChange(y)}>Yesterday</button>
        {/* the real date input sits invisibly on top, so tapping opens the phone's calendar */}
        <label className={cn(chip(other), 'relative')}>
          <CalendarDays className="size-4" />
          {other ? format(parseISO(value), 'EEE, d MMM') : 'Pick date'}
          <input type="date" value={value} max={t} aria-label="Pick a date"
            onChange={e => e.target.value && onChange(e.target.value > t ? t : e.target.value)}
            className="absolute inset-0 cursor-pointer opacity-0" />
        </label>
      </div>
    </div>
  )
}
