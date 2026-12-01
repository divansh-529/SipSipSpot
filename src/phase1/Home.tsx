import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { format, isToday, isYesterday, parseISO } from 'date-fns'
import { iso } from '@/lib/dates'
import {
  BellOff, Download, KeyRound, Landmark, LogOut, Menu as MenuIcon, MoreVertical, PieChart, Plus, Receipt, Trash2, TrendingUp, Users, X, Zap,
} from 'lucide-react'
import { toast } from 'sonner'
import { supabase, isDemo } from '@/lib/supabase'
import { inr, sumAmounts } from '@/lib/money'
import { errorMessage } from '@/lib/errors'
import { useMe } from '@/hooks/useAuth'
import { Button, ErrorBox, Sheet, Spinner, cn } from '@/components/ui'
import AddExpense from './AddExpense'
import StaffTab, { BottomButton } from './Staff'
import InvestmentsTab from './Investments'
import BillsTab from './Bills'
import MonthlyTotalTab from './MonthlyTotal'
import SalesTab from './Sales'
import { PARTNERS, partnerFor, pinPassword, useFeed, useLiveExpenses, useNames, useTotals, type Post } from './data'
import {
  VERSION_CODE, dismissedUpdate, downloadUpdate, isNative, lastSeen, setupPush, signOut, useUpdate, type Release,
} from './native'

const PAGES = [
  { key: 'expenses', label: 'Expenses', icon: Receipt },
  { key: 'sales', label: 'Daily sales', icon: TrendingUp },
  { key: 'bills', label: 'Monthly bills', icon: Zap },
  { key: 'staff', label: 'Staff', icon: Users },
  { key: 'investments', label: 'Investments', icon: Landmark },
  { key: 'total', label: 'Monthly total', icon: PieChart },
] as const
type Tab = (typeof PAGES)[number]['key']

export default function Home() {
  const { uid, profile } = useMe()
  const qc = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const saved = localStorage.getItem('sss_tab')
      return PAGES.some(p => p.key === saved) ? saved as Tab : 'expenses'
    } catch { return 'expenses' }
  })
  const [drawer, setDrawer] = useState(false)
  const pickTab = (t: Tab) => {
    setTab(t)
    setDrawer(false)
    try { localStorage.setItem('sss_tab', t) } catch { /* ignore */ }
    window.scrollTo(0, 0)
  }
  const page = PAGES.find(p => p.key === tab)!
  const [menu, setMenu] = useState(false)
  const [push, setPush] = useState<'on' | 'denied' | 'unavailable' | null>(null)
  const me = profile.full_name.split(' ')[0]
  const partnerName = PARTNERS.find(p => p.name.toLowerCase() !== me.toLowerCase())?.name ?? 'Your partner'

  useLiveExpenses(uid)
  useEffect(() => {
    setupPush(() => qc.invalidateQueries({ queryKey: ['p1'] })).then(setPush)
  }, [qc])

  // "NEW" = posted by the partner since this phone last opened the feed
  const [seenBefore] = useState(() => lastSeen.get(uid))
  useEffect(() => {
    const mark = () => lastSeen.set(uid, new Date().toISOString())
    mark()
    const onHide = () => document.visibilityState === 'hidden' && mark()
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [uid])

  return (
    <div className="min-h-full">
      <header className="pt-safe sticky top-0 z-30 border-b border-stone-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-lg items-center gap-1 px-2">
          <button onClick={() => setDrawer(true)} aria-label="Open menu" className="rounded-full p-2 text-stone-700 active:bg-stone-100">
            <MenuIcon className="size-6" />
          </button>
          <span className="text-lg font-semibold text-brand-800">{page.label}</span>
          {isDemo && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">DEMO</span>}
          <button onClick={() => setMenu(true)} aria-label="Account"
            className="ml-auto rounded-full p-1 active:bg-stone-100">
            <Avatar name={me} size="sm" />
          </button>
        </div>
      </header>

      {drawer && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="animate-fade absolute inset-0 bg-stone-900/40" onClick={() => setDrawer(false)} />
          <nav className="pt-safe pb-safe animate-slide-in absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl">
            <div className="flex items-center gap-3 border-b border-stone-100 px-4 py-4">
              <img src="./icon.svg" alt="" className="size-10" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-brand-800">Sip Sip Spot</div>
                <div className="text-xs text-stone-500">Signed in as {me}</div>
              </div>
              <button onClick={() => setDrawer(false)} className="rounded-full p-2 text-stone-500 active:bg-stone-100" aria-label="Close menu">
                <X className="size-5" />
              </button>
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto p-3">
              {PAGES.map(p => (
                <button key={p.key} onClick={() => pickTab(p.key)}
                  className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-base font-medium',
                    tab === p.key ? 'bg-brand-50 text-brand-700' : 'text-stone-700 active:bg-stone-100')}>
                  <p.icon className="size-5" /> {p.label}
                </button>
              ))}
            </div>
            <div className="border-t border-stone-100 p-3">
              <button onClick={() => { setDrawer(false); setMenu(true) }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left font-medium text-stone-700 active:bg-stone-100">
                <Avatar name={me} size="sm" /> My account
              </button>
            </div>
          </nav>
        </div>
      )}

      <main className="mx-auto max-w-lg px-4 pb-32 pt-4">
        <UpdateBanner />
        {push === 'denied' && (
          <div className="mb-3 flex items-start gap-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">
            <BellOff className="mt-0.5 size-4 shrink-0" />
            <span>Notifications are off, so you won’t hear when {partnerName} posts. Turn them on in Android Settings → Apps → Sip Sip Spot → Notifications.</span>
          </div>
        )}
        {tab === 'staff' ? <StaffTab /> : tab === 'investments' ? <InvestmentsTab />
          : tab === 'bills' ? <BillsTab /> : tab === 'total' ? <MonthlyTotalTab /> : tab === 'sales' ? <SalesTab /> : (
          <>
            <Totals uid={uid} />
            <Feed uid={uid} seenBefore={seenBefore} />
            <BottomButton onClick={() => setAdding(true)}><Plus className="size-6" /> Add expense</BottomButton>
          </>
        )}
      </main>

      {adding && <AddExpense uid={uid} partnerName={partnerName} onClose={() => setAdding(false)} />}
      {menu && <Menu me={me} push={push} onClose={() => setMenu(false)} />}
    </div>
  )
}

function Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' }) {
  const color = partnerFor(name)?.color ?? 'bg-stone-500'
  return (
    <span className={cn('flex shrink-0 items-center justify-center rounded-full font-semibold text-white', color,
      size === 'sm' ? 'size-8 text-sm' : 'size-10 text-base')}>
      {name[0]?.toUpperCase()}
    </span>
  )
}

function Totals({ uid }: { uid: string }) {
  const { data } = useTotals()
  const nameOf = useNames()
  const month = data?.month ?? []
  const monthTotal = sumAmounts(month.map(t => t.total))
  const todayTotal = sumAmounts((data?.today ?? []).map(t => t.total))
  // always show both partners, even with ₹0
  const people = PARTNERS.map(p => {
    const row = month.find(t => nameOf(t.user_id).toLowerCase() === p.name.toLowerCase())
    return { ...p, total: row?.total ?? 0, mine: row?.user_id === uid }
  })
  return (
    <section className="mb-5 rounded-3xl bg-brand-700 p-5 text-white">
      <div className="flex items-baseline justify-between">
        <span className="text-sm text-brand-100">Spent in {format(new Date(), 'MMMM')}</span>
        <span className="text-sm text-brand-100">Today {inr(todayTotal, { whole: true })}</span>
      </div>
      <div className="tabular mt-1 text-4xl font-bold">{inr(monthTotal, { whole: true })}</div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        {people.map(p => (
          <div key={p.key} className="rounded-2xl bg-white/10 px-3 py-2">
            <div className="text-xs text-brand-100">{p.name}</div>
            <div className="tabular text-lg font-semibold">{inr(p.total, { whole: true })}</div>
          </div>
        ))}
      </div>
    </section>
  )
}

/** label for an expense date (yyyy-MM-dd) */
function dayLabel(day: string) {
  const d = parseISO(day)
  if (isToday(d)) return 'Today'
  if (isYesterday(d)) return 'Yesterday'
  return format(d, 'EEE, d MMM')
}

function Feed({ uid, seenBefore }: { uid: string; seenBefore: string | null }) {
  const { data, isLoading, error, fetchNextPage, hasNextPage, isFetchingNextPage } = useFeed()
  const nameOf = useNames()
  const [actionFor, setActionFor] = useState<Post | null>(null)
  const posts = useMemo(() => data?.pages.flat() ?? [], [data])
  const groups = useMemo(() => {
    const out: { label: string; posts: Post[]; total: string }[] = []
    for (const p of posts) {
      const label = dayLabel(p.expense_date)
      const g = out[out.length - 1]
      if (g?.label === label) g.posts.push(p)
      else out.push({ label, posts: [p], total: '0' })
    }
    for (const g of out) g.total = sumAmounts(g.posts.map(p => p.total))
    return out
  }, [posts])

  if (isLoading) return <Spinner />
  if (error) return <ErrorBox error={error} />
  if (!posts.length) return (
    <div className="rounded-3xl border border-dashed border-stone-300 px-6 py-12 text-center">
      <p className="font-medium text-stone-700">No expenses yet</p>
      <p className="mt-1 text-sm text-stone-500">Tap <b>Add expense</b> when you buy something. Your partner gets a notification.</p>
    </div>
  )

  return (
    <div className="space-y-5">
      {groups.map(g => (
        <section key={g.label}>
          <div className="mb-2 flex items-baseline justify-between px-1">
            <h2 className="text-sm font-semibold text-stone-600">{g.label}</h2>
            <span className="tabular text-sm text-stone-500">{inr(g.total)}</span>
          </div>
          <div className="space-y-2">
            {g.posts.map(p => {
              const name = nameOf(p.posted_by)
              const mine = p.posted_by === uid
              const isNew = !mine && seenBefore !== null && p.created_at > seenBefore
              return (
                <article key={p.id} className={cn('rounded-2xl border bg-white p-3', isNew ? 'border-brand-400' : 'border-stone-200')}>
                  <div className="flex items-center gap-3">
                    <Avatar name={name} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-stone-800">{mine ? 'You' : name}</span>
                        {isNew && <span className="rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-bold text-white">NEW</span>}
                      </div>
                      <div className="text-xs text-stone-500">
                        {iso(new Date(p.created_at)) === p.expense_date
                          ? format(new Date(p.created_at), 'h:mm a')
                          : `added ${format(new Date(p.created_at), 'd MMM, h:mm a')}`}
                      </div>
                    </div>
                    <div className="tabular text-lg font-semibold text-stone-900">{inr(p.total)}</div>
                    {mine && (
                      <button onClick={() => setActionFor(p)} aria-label="Options"
                        className="-mr-1 rounded-full p-1.5 text-stone-400 active:bg-stone-100">
                        <MoreVertical className="size-4" />
                      </button>
                    )}
                  </div>
                  <ul className="mt-2 space-y-0.5 border-t border-stone-100 pt-2 text-sm">
                    {p.items.map((it, i) => (
                      <li key={i} className="flex justify-between gap-3 text-stone-600">
                        <span className="min-w-0 truncate">{it.name}{it.qty && <span className="text-stone-400"> · {it.qty}</span>}</span>
                        <span className="tabular shrink-0">{inr(it.price)}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              )
            })}
          </div>
        </section>
      ))}
      {hasNextPage && (
        <Button variant="secondary" className="w-full" loading={isFetchingNextPage} onClick={() => fetchNextPage()}>
          Show older
        </Button>
      )}
      {actionFor && <DeletePost post={actionFor} onClose={() => setActionFor(null)} />}
    </div>
  )
}

function DeletePost({ post, onClose }: { post: Post; onClose: () => void }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  async function del() {
    setBusy(true)
    const { error } = await supabase.rpc('void_expense_post', { p_id: post.id })
    setBusy(false)
    if (error) { toast.error(errorMessage(error)); return }
    toast.success('Expense deleted')
    qc.invalidateQueries({ queryKey: ['p1'] })
    onClose()
  }
  return (
    <Sheet open onClose={onClose} title="Delete this expense?" footer={
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={onClose}>Keep</Button>
        <Button variant="danger" className="flex-1" loading={busy} onClick={del}><Trash2 className="size-4" /> Delete</Button>
      </div>
    }>
      <p className="text-stone-600">
        {inr(post.total)} · {dayLabel(post.expense_date)} · {post.items.map(i => i.name).join(', ')}
      </p>
      <p className="mt-2 text-sm text-stone-500">Use this for mistakes. It disappears for both of you.</p>
    </Sheet>
  )
}

function UpdateBanner() {
  const { data: update } = useUpdate()
  const [popup, setPopup] = useState(false)
  useEffect(() => { if (update && dismissedUpdate.get() < update.version_code) setPopup(true) }, [update])
  if (!update) return null
  const later = () => { dismissedUpdate.set(update.version_code); setPopup(false) }
  return (
    <>
      <button onClick={() => downloadUpdate(update)}
        className="mb-3 flex w-full items-center gap-3 rounded-2xl bg-emerald-600 p-3 text-left text-white active:bg-emerald-700">
        <Download className="size-5 shrink-0" />
        <span className="flex-1 text-sm"><b>Update available</b> · tap to download</span>
      </button>
      {popup && <UpdatePopup update={update} onLater={later} />}
    </>
  )
}

function UpdatePopup({ update, onLater }: { update: Release; onLater: () => void }) {
  return (
    <Sheet open onClose={onLater} title="New update 🎉" footer={
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={onLater}>Later</Button>
        <Button className="flex-1" onClick={() => downloadUpdate(update)}><Download className="size-4" /> Update now</Button>
      </div>
    }>
      <p className="font-medium text-stone-800">Version {update.version_name}</p>
      {update.notes && <p className="mt-2 whitespace-pre-line text-sm text-stone-600">{update.notes}</p>}
      <p className="mt-3 text-sm text-stone-500">
        The new app downloads in your browser. Open the downloaded file and tap <b>Update</b>. Your data stays as it is.
      </p>
    </Sheet>
  )
}

function Menu({ me, push, onClose }: { me: string; push: string | null; onClose: () => void }) {
  const [changing, setChanging] = useState(false)
  if (changing) return <ChangePin onClose={onClose} />
  return (
    <Sheet open onClose={onClose} title={me}>
      <div className="-mx-2 space-y-1">
        <MenuItem icon={KeyRound} label="Change PIN" onClick={() => setChanging(true)} />
        <MenuItem icon={LogOut} label="Sign out" onClick={() => { onClose(); signOut() }} />
      </div>
      <p className="mt-4 text-center text-xs text-stone-400">
        {isNative ? `App build ${VERSION_CODE || 'local'}` : 'Web version'}
        {isNative && ` · notifications ${push === 'on' ? 'on' : push === 'denied' ? 'off' : 'not set up'}`}
      </p>
    </Sheet>
  )
}

function MenuItem({ icon: Icon, label, onClick }: { icon: typeof X; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left font-medium text-stone-700 active:bg-stone-100">
      <Icon className="size-5 text-stone-500" /> {label}
    </button>
  )
}

function ChangePin({ onClose }: { onClose: () => void }) {
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const ok = /^\d{4}$/.test(pin) && pin === again
  async function save() {
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password: pinPassword(pin) })
    setBusy(false)
    if (error) { toast.error(errorMessage(error)); return }
    toast.success('PIN changed')
    onClose()
  }
  const pinInput = (value: string, set: (v: string) => void, label: string, autoFocus?: boolean) => (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-stone-700">{label}</span>
      <input type="password" inputMode="numeric" autoComplete="off" maxLength={4} autoFocus={autoFocus} value={value}
        onChange={e => set(e.target.value.replace(/\D/g, '').slice(0, 4))}
        className="h-12 w-full rounded-xl border border-stone-300 px-3 text-center text-2xl tracking-[0.5em] focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200" />
    </label>
  )
  return (
    <Sheet open onClose={onClose} title="Change PIN" footer={
      <Button size="lg" className="w-full" disabled={!ok} loading={busy} onClick={save}>Save new PIN</Button>
    }>
      <div className="space-y-3">
        {pinInput(pin, setPin, 'New 4-digit PIN', true)}
        {pinInput(again, setAgain, 'Type it again')}
        {again.length === 4 && pin !== again && <p className="text-sm text-red-600">The two PINs don’t match.</p>}
      </div>
    </Sheet>
  )
}
