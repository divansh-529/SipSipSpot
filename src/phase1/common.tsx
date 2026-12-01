import { addMonths, format, parseISO, startOfMonth } from 'date-fns'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { iso } from '@/lib/dates'
import { cn } from '@/components/ui'
import { PARTNERS } from './data'
import { useProfiles } from '@/hooks/useData'

export const monthKey = (d: Date) => iso(startOfMonth(d))
export const thisMonth = () => monthKey(new Date())

/** ‹ November 2026 › — can't go past the current month. */
export function MonthBar({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const isCurrent = month === thisMonth()
  return (
    <div className="mb-4 flex items-center justify-between rounded-2xl bg-white p-1 ring-1 ring-stone-200">
      <button onClick={() => onChange(monthKey(addMonths(parseISO(month), -1)))} className="rounded-xl p-2 active:bg-stone-100" aria-label="Previous month">
        <ChevronLeft className="size-5" />
      </button>
      <span className="font-semibold">{format(parseISO(month), 'MMMM yyyy')}</span>
      <button onClick={() => onChange(monthKey(addMonths(parseISO(month), 1)))} disabled={isCurrent}
        className="rounded-xl p-2 active:bg-stone-100 disabled:opacity-30" aria-label="Next month">
        <ChevronRight className="size-5" />
      </button>
    </div>
  )
}

/** The two partners with their login ids. */
export function usePartnerIds() {
  const { data: profiles = [] } = useProfiles()
  return PARTNERS.map(p => ({ ...p, id: profiles.find(x => x.full_name.toLowerCase().startsWith(p.name.toLowerCase()))?.id ?? null }))
}

/** Café money / Divansh / Anurag */
export function PaidFromPicker({ source, partner, onChange }:
  { source: 'cafe' | 'partner'; partner: string | null; onChange: (s: 'cafe' | 'partner', partner: string | null) => void }) {
  const partners = usePartnerIds()
  const opts = [
    { key: 'cafe', label: 'Café money', s: 'cafe' as const, pid: null },
    ...partners.filter(p => p.id).map(p => ({ key: p.id!, label: p.name, s: 'partner' as const, pid: p.id })),
  ]
  return (
    <div>
      <span className="mb-1 block text-sm font-medium text-stone-700">Who paid</span>
      <div className="grid grid-cols-3 gap-2">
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
