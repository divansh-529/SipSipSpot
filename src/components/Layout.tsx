import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  Home, IndianRupee, Receipt, Menu, Plus, Truck, Settings as Cog, ShieldCheck,
  ShoppingCart, Wifi, WifiOff, Check, Loader2, LogOut, X,
} from 'lucide-react'
import { supabase, isDemo } from '@/lib/supabase'
import { useMe } from '@/hooks/useAuth'
import { useSaving } from '@/hooks/useData'
import { useAccess } from '@/lib/access'
import { QuickAddProvider, useQuickAdd } from '@/components/QuickAdd'
import { cn } from '@/components/ui'

interface NavItem { to: string; label: string; icon: typeof Home; end?: boolean }

/** Menu built from the functions this login is allowed to use. */
export function useNavItems(): NavItem[] {
  const { modules, can, isDeveloper } = useAccess()
  const items: NavItem[] = [{ to: '/', label: 'Home', icon: Home, end: true }]
  for (const m of modules) {
    items.push({ to: m.path, label: m.label, icon: m.icon })
    if (m.key === 'purchases') items.push({ to: '/suppliers', label: 'Suppliers', icon: Truck })
  }
  if (isDeveloper) items.push({ to: '/developer', label: 'Developer', icon: ShieldCheck })
  items.push({ to: '/settings', label: can('settings') ? 'Settings' : 'My account', icon: Cog })
  return items.filter((it, i, all) => all.findIndex(x => x.to === it.to) === i)
}

function useCanAdd() {
  const { can } = useAccess()
  return can('sales') || can('expenses') || can('purchases')
}

export default function Layout() {
  return (
    <QuickAddProvider>
      <Shell />
    </QuickAddProvider>
  )
}

function Shell() {
  const { business, profile } = useMe()
  const NAV = useNavItems()
  const loc = useLocation()
  useEffect(() => { window.scrollTo(0, 0) }, [loc.pathname])

  return (
    <div className="min-h-full lg:flex">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-stone-200 bg-white lg:flex">
        <div className="flex items-center gap-2 px-5 py-5">
          <img src="./icon.svg" alt="" className="size-8" />
          <div className="min-w-0">
            <div className="truncate font-semibold text-brand-800">{business.name}</div>
            <div className="truncate text-xs text-stone-500">{profile.full_name}</div>
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3">
          {NAV.map(n => (
            <NavLink key={n.to} to={n.to} end={n.end}
              className={({ isActive }) => cn('flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium',
                isActive ? 'bg-brand-50 text-brand-700' : 'text-stone-600 hover:bg-stone-50')}>
              <n.icon className="size-4" /> {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-stone-100 p-3">
          <SyncStatus />
          <button onClick={() => supabase.auth.signOut()}
            className="mt-2 flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-stone-600 hover:bg-stone-50">
            <LogOut className="size-4" /> Sign out
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {/* Mobile top bar */}
        <header className="pt-safe sticky top-0 z-30 border-b border-stone-200 bg-white/90 backdrop-blur lg:hidden">
          <div className="flex h-12 items-center gap-2 px-4">
            <img src="./icon.svg" alt="" className="size-7" />
            <span className="truncate font-semibold text-brand-800">{business.name}</span>
            {isDemo && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">DEMO</span>}
            <div className="ml-auto"><SyncStatus compact /></div>
          </div>
        </header>

        <main className="mx-auto min-w-0 max-w-6xl px-4 pb-28 pt-4 sm:px-6 lg:pb-10 lg:pt-8">
          <Outlet />
        </main>
      </div>

      <BottomNav />
    </div>
  )
}

function SyncStatus({ compact }: { compact?: boolean }) {
  const saving = useSaving()
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  const [icon, text, tone] = !online
    ? [<WifiOff className="size-3.5" />, 'Offline', 'text-red-600 bg-red-50']
    : saving
      ? [<Loader2 className="size-3.5 animate-spin" />, 'Saving…', 'text-amber-700 bg-amber-50']
      : [compact ? <Check className="size-3.5" /> : <Wifi className="size-3.5" />, compact ? 'Synced' : 'Online · all saved', 'text-emerald-700 bg-emerald-50']
  return (
    <div className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium', tone)} role="status">
      {icon}{text}
    </div>
  )
}

function BottomNav() {
  const [menu, setMenu] = useState(false)
  const qa = useQuickAdd()
  const { can } = useAccess()
  const canAdd = useCanAdd()
  const primary = useNavItems().filter(n => n.to !== '/' && n.to !== '/settings' && n.to !== '/suppliers').slice(0, 2)
  const items: (NavItem | null)[] = [
    { to: '/', label: 'Home', icon: Home, end: true },
    primary[0] ?? null,
    ...(canAdd ? [null] : []),
    primary[1] ?? null,
    { to: '/more', label: 'More', icon: Menu },
  ].filter((x, i) => x !== null || (canAdd && i === 2))
  const pick = (fn: () => void) => { setMenu(false); fn() }
  return (
    <>
      {menu && (
        <div className="fixed inset-0 z-40 bg-stone-900/30 lg:hidden" onClick={() => setMenu(false)}>
          <div className="absolute inset-x-4 bottom-24 space-y-2" onClick={e => e.stopPropagation()}>
            {can('sales') && <QuickBtn icon={IndianRupee} label="Add sale" onClick={() => pick(() => qa.addSale())} />}
            {can('expenses') && <QuickBtn icon={Receipt} label="Add expense" onClick={() => pick(() => qa.addExpense())} />}
            {can('purchases') && <QuickBtn icon={ShoppingCart} label="Add purchase" onClick={() => pick(qa.addPurchase)} />}
          </div>
        </div>
      )}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-white lg:hidden">
        <div className="grid h-16" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
          {items.map((n, i) => n ? (
            <NavLink key={n.to} to={n.to} end={n.end}
              className={({ isActive }) => cn('flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium',
                isActive ? 'text-brand-700' : 'text-stone-500')}>
              <n.icon className="size-5" /><span className="max-w-full truncate px-1">{n.label}</span>
            </NavLink>
          ) : (
            <div key={i} className="flex items-center justify-center">
              <button onClick={() => setMenu(m => !m)} aria-label="Quick add"
                className="-mt-6 flex size-14 items-center justify-center rounded-full bg-brand-600 text-white shadow-lg active:bg-brand-700">
                {menu ? <X className="size-7" /> : <Plus className="size-7" />}
              </button>
            </div>
          ))}
        </div>
      </nav>
    </>
  )
}

function QuickBtn({ icon: Icon, label, onClick }: { icon: typeof Plus; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick}
      className="flex w-full items-center gap-3 rounded-2xl bg-white px-5 py-4 text-left text-base font-semibold text-stone-800 shadow-lg active:bg-stone-50">
      <span className="flex size-10 items-center justify-center rounded-full bg-brand-50 text-brand-700"><Icon className="size-5" /></span>
      {label}
    </button>
  )
}
