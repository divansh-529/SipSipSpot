import { format, subDays, startOfMonth, parseISO, startOfWeek } from 'date-fns'

export const iso = (d: Date) => format(d, 'yyyy-MM-dd')
export const today = () => iso(new Date())
export const pretty = (s?: string | null) => (s ? format(parseISO(s), 'd MMM yyyy') : '')
export const prettyShort = (s?: string | null) => (s ? format(parseISO(s), 'd MMM') : '')
export const prettyTime = (s?: string | null) => (s ? format(new Date(s), 'd MMM yyyy, h:mm a') : '')

export type RangeKey = 'today' | 'yesterday' | '7d' | 'week' | 'month' | 'custom'
export interface DateRange { key: RangeKey; from: string; to: string }

export function rangeFor(key: RangeKey, custom?: { from: string; to: string }): DateRange {
  const now = new Date()
  switch (key) {
    case 'today': return { key, from: iso(now), to: iso(now) }
    case 'yesterday': { const y = subDays(now, 1); return { key, from: iso(y), to: iso(y) } }
    case '7d': return { key, from: iso(subDays(now, 6)), to: iso(now) }
    case 'week': return { key, from: iso(startOfWeek(now, { weekStartsOn: 1 })), to: iso(now) }
    case 'month': return { key, from: iso(startOfMonth(now)), to: iso(now) }
    case 'custom': return { key, from: custom?.from ?? iso(startOfMonth(now)), to: custom?.to ?? iso(now) }
  }
}

export const RANGE_LABELS: Record<RangeKey, string> = {
  today: 'Today', yesterday: 'Yesterday', '7d': 'Last 7 days', week: 'This week', month: 'This month', custom: 'Custom',
}
