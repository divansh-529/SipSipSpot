import { useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useProfiles, nameMap } from '@/hooks/useData'
import { Badge, Button, Card, Empty, ErrorBox, PageHeader, Select, Spinner } from '@/components/ui'
import { inr } from '@/lib/money'
import { prettyTime } from '@/lib/dates'
import type { AuditLog } from '@/lib/types'

const TABLE_LABELS: Record<string, string> = {
  sales: 'Sale', expenses: 'Expense', purchases: 'Purchase', supplier_payments: 'Supplier payment',
  stock_movements: 'Stock movement', partner_transactions: 'Partner transaction', suppliers: 'Supplier',
  inventory_items: 'Inventory item', documents: 'Document', payment_methods: 'Payment method',
  expense_categories: 'Expense category', businesses: 'Café settings',
}
const HIDDEN_FIELDS = new Set(['id', 'business_id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'client_request_id', 'edit_reason'])
const MONEY_FIELDS = new Set(['amount', 'gross', 'discount', 'refund', 'net', 'total', 'subtotal', 'charges', 'amount_paid', 'balance_due', 'opening_cash'])

export function describeAudit(a: AuditLog): string {
  const d = (a.new_data ?? a.old_data ?? {}) as Record<string, unknown>
  const label = TABLE_LABELS[a.table_name] ?? a.table_name
  const amount = d.net ?? d.amount ?? d.total
  const name = (d.title ?? d.name) as string | undefined
  const what = [label, name && `“${name}”`, amount != null && a.table_name !== 'stock_movements' ? inr(amount as number) : null].filter(Boolean).join(' ')
  const verb = a.action === 'insert' ? 'added' : a.action === 'void' ? 'voided' : 'changed'
  return `${what} ${verb}`
}

function fmt(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  if (MONEY_FIELDS.has(field)) return inr(v as number)
  if (field === 'payments' && Array.isArray(v)) return v.map((p: { amount: string }) => inr(p.amount)).join(' + ')
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

function Diff({ a }: { a: AuditLog }) {
  if (!a.old_data || !a.new_data) return null
  const changed = Object.keys(a.new_data).filter(k => !HIDDEN_FIELDS.has(k) &&
    JSON.stringify(a.old_data![k]) !== JSON.stringify(a.new_data![k]))
  if (!changed.length) return null
  return (
    <div className="mt-2 space-y-0.5 rounded-lg bg-stone-50 px-3 py-2 text-xs">
      {changed.map(k => (
        <div key={k} className="flex flex-wrap gap-x-1">
          <span className="font-medium text-stone-600">{k.replace(/_/g, ' ')}:</span>
          <span className="text-red-700 line-through">{fmt(k, a.old_data![k])}</span>
          <span>→</span>
          <span className="text-emerald-700">{fmt(k, a.new_data![k])}</span>
        </div>
      ))}
    </div>
  )
}

const PAGE = 50

export default function Activity() {
  const [table, setTable] = useState('')
  const [action, setAction] = useState('')
  const { data: partners } = useProfiles()
  const who = nameMap(partners, p => p.full_name)

  const q = useInfiniteQuery({
    queryKey: ['audit', 'list', table, action],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      let req = supabase.from('audit_logs').select('*').order('changed_at', { ascending: false }).range(pageParam, pageParam + PAGE - 1)
      if (table) req = req.eq('table_name', table)
      if (action) req = req.eq('action', action)
      const { data, error } = await req
      if (error) throw error
      return data as AuditLog[]
    },
    getNextPageParam: (last, all) => (last.length === PAGE ? all.length * PAGE : undefined),
  })
  const rows = q.data?.pages.flat() ?? []

  return (
    <div>
      <PageHeader title="Activity log" subtitle="Every addition, correction and void, with who did it and when. Records are never deleted." />
      <div className="mb-4 grid grid-cols-2 gap-2">
        <Select value={table} onChange={e => setTable(e.target.value)}>
          <option value="">All records</option>
          {Object.entries(TABLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select value={action} onChange={e => setAction(e.target.value)}>
          <option value="">All actions</option>
          <option value="insert">Added</option>
          <option value="update">Corrected / changed</option>
          <option value="void">Voided</option>
        </Select>
      </div>
      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : rows.length === 0 ? <Empty title="No activity yet" /> : (
        <Card className="divide-y divide-stone-100">
          {rows.map(a => (
            <div key={a.id} className="px-4 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="text-sm font-medium">{describeAudit(a)}</div>
                <Badge tone={a.action === 'void' ? 'bad' : a.action === 'update' ? 'warn' : 'neutral'}>
                  {a.action === 'insert' ? 'Added' : a.action === 'void' ? 'Voided' : 'Changed'}
                </Badge>
              </div>
              <div className="text-xs text-stone-500">{a.changed_by ? who(a.changed_by) : 'Setup'} · {prettyTime(a.changed_at)}</div>
              {a.reason && <div className="mt-1 text-xs text-stone-700">Reason: <span className="italic">{a.reason}</span></div>}
              <Diff a={a} />
            </div>
          ))}
        </Card>
      )}
      {q.hasNextPage && (
        <div className="mt-4 text-center">
          <Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load more</Button>
        </div>
      )}
    </div>
  )
}
