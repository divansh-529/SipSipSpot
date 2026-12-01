import { useEffect, useRef } from 'react'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { addDays, addMonths, startOfMonth } from 'date-fns'
import { iso } from '@/lib/dates'
import { toast } from 'sonner'
import { isDemo, supabase } from '@/lib/supabase'
import { inr } from '@/lib/money'
import { useProfiles } from '@/hooks/useData'

/** The two phase-1 logins. Sign-in email is fixed; the PIN becomes the password. */
export const PARTNERS = [
  { key: 'divansh', name: 'Divansh', email: 'divansh@sipsipspot.app', demoEmail: 'divansh@demo.cafe', color: 'bg-amber-600' },
  { key: 'anurag', name: 'Anurag', email: 'anurag@sipsipspot.app', demoEmail: 'anurag@demo.cafe', color: 'bg-teal-600' },
] as const
export type Partner = (typeof PARTNERS)[number]

/** Supabase needs 6+ characters, so a 4-digit PIN is stored as "pin-1234". */
export const pinPassword = (pin: string) => (isDemo ? 'demo1234' : `pin-${pin}`)

export interface FeedItem { name: string; qty?: string | null; price: number }
export interface Post {
  id: string; posted_by: string; total: number; item_count: number; created_at: string
  /** day the money was spent, yyyy-MM-dd */
  expense_date: string; items: FeedItem[]
}
export interface Total { user_id: string; total: number; posts: number }
export interface Recent { name: string; qty?: string | null; price: number }

const PAGE = 60

export function useFeed() {
  return useInfiniteQuery({
    queryKey: ['p1', 'feed'],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase.rpc('expense_feed_v2', { p_limit: PAGE, p_offset: pageParam })
      if (error) throw error
      return (data ?? []) as Post[]
    },
    getNextPageParam: (last, all) => (last.length === PAGE ? all.length * PAGE : undefined),
    refetchInterval: isDemo ? 5000 : false, // the demo has no live updates
  })
}

export function useTotals() {
  return useQuery({
    queryKey: ['p1', 'totals'],
    queryFn: async () => {
      // by the day the money was spent (expense date), in this phone's time zone
      const now = new Date()
      const call = (from: Date, to: Date) =>
        supabase.rpc('expense_totals_by_date', { p_from: iso(from), p_to: iso(to) })
      const [m, d] = await Promise.all([
        call(startOfMonth(now), addMonths(startOfMonth(now), 1)),
        call(now, addDays(now, 1)),
      ])
      if (m.error) throw m.error
      if (d.error) throw d.error
      return { month: (m.data ?? []) as Total[], today: (d.data ?? []) as Total[] }
    },
    refetchInterval: isDemo ? 5000 : false,
  })
}

export function useRecentItems() {
  return useQuery({
    queryKey: ['p1', 'recent'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('recent_items')
      if (error) throw error
      return (data ?? []) as Recent[]
    },
    staleTime: 5 * 60_000,
  })
}

/** id -> first name of each login */
export function useNames() {
  const { data } = useProfiles()
  return (id: string) => data?.find(p => p.id === id)?.full_name.split(' ')[0] ?? 'Someone'
}

export function partnerFor(name: string): Partner | undefined {
  return PARTNERS.find(p => p.name.toLowerCase() === name.toLowerCase())
}

/** Live updates: refresh the list and show a pop-up when the other partner posts. */
export function useLiveExpenses(uid: string) {
  const qc = useQueryClient()
  const names = useNames()
  const nameOf = useRef(names)
  nameOf.current = names
  useEffect(() => {
    if (isDemo) return
    const channel = supabase.channel('expense-posts')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expense_posts' }, payload => {
        qc.invalidateQueries({ queryKey: ['p1'] })
        const row = payload.new as { posted_by?: string; total?: number; item_count?: number } | undefined
        if (payload.eventType === 'INSERT' && row?.posted_by && row.posted_by !== uid) {
          toast(`${nameOf.current(row.posted_by)} spent ${inr(row.total ?? 0)}`, {
            description: `${row.item_count} item${row.item_count === 1 ? '' : 's'}`,
          })
        }
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [qc, uid])
}
