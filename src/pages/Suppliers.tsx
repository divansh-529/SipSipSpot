import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Phone, Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useMe } from '@/hooks/useAuth'
import { useSave, useSuppliers } from '@/hooks/useData'
import { Button, Card, Empty, Field, Input, PageHeader, Sheet, Spinner, Textarea } from '@/components/ui'
import { inr } from '@/lib/money'
import type { Supplier } from '@/lib/types'

interface Due { supplier_id: string; total_due: number; open_invoices: number }

export default function Suppliers() {
  const { data: suppliers, isLoading } = useSuppliers()
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null)
  const [search, setSearch] = useState('')
  const dues = useQuery({
    queryKey: ['purchases', 'supplier_dues'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('supplier_dues')
      if (error) throw error
      return new Map((data as Due[]).map(d => [d.supplier_id, d]))
    },
  })
  const s = search.trim().toLowerCase()
  const rows = (suppliers ?? []).filter(x => !s || x.name.toLowerCase().includes(s) || x.phone?.includes(s))
  const totalDue = [...(dues.data?.values() ?? [])].reduce((a, d) => a + Number(d.total_due), 0)

  return (
    <div>
      <PageHeader title="Suppliers" subtitle={totalDue > 0 ? <>Total due to suppliers: <span className="font-semibold text-red-700">{inr(totalDue)}</span></> : undefined}
        actions={<Button onClick={() => setEditing('new')}><Plus className="size-4" /> Add supplier</Button>} />
      <Input className="mb-4" placeholder="Search suppliers" value={search} onChange={e => setSearch(e.target.value)} />
      {isLoading ? <Spinner /> : rows.length === 0 ? <Empty title="No suppliers yet">Suppliers are also added from the purchase form.</Empty> : (
        <div className="grid gap-2 sm:grid-cols-2">
          {rows.map(x => {
            const d = dues.data?.get(x.id)
            return (
              <Link key={x.id} to={`/suppliers/${x.id}`}>
                <Card className="flex items-center gap-3 p-3 hover:border-brand-300">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{x.name} {!x.active && <span className="text-xs font-normal text-stone-400">(inactive)</span>}</div>
                    <div className="text-xs text-stone-500">{x.phone || 'No phone'}</div>
                  </div>
                  {d && Number(d.total_due) > 0 && (
                    <div className="text-right">
                      <div className="font-semibold text-red-700 tabular">{inr(d.total_due)}</div>
                      <div className="text-xs text-stone-500">{d.open_invoices} unpaid</div>
                    </div>
                  )}
                </Card>
              </Link>
            )
          })}
        </div>
      )}
      {editing && <SupplierForm record={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

export function SupplierForm({ record, onClose }: { record?: Supplier; onClose: () => void }) {
  const { bizId } = useMe()
  const [f, setF] = useState({
    name: record?.name ?? '', phone: record?.phone ?? '', email: record?.email ?? '',
    address: record?.address ?? '', gstin: record?.gstin ?? '', notes: record?.notes ?? '',
  })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })
  const save = useSave(async () => {
    const row = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null]))
    const { error } = record
      ? await supabase.from('suppliers').update(row).eq('id', record.id)
      : await supabase.from('suppliers').insert({ ...row, business_id: bizId })
    if (error) throw error
  }, { invalidate: ['suppliers'], success: 'Supplier saved', onSuccess: onClose })

  return (
    <Sheet open onClose={onClose} title={record ? 'Edit supplier' : 'Add supplier'} footer={
      <Button size="lg" className="w-full" disabled={!f.name.trim()} loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button>
    }>
      <div className="space-y-3">
        <Field label="Name"><Input autoFocus value={f.name} onChange={set('name')} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Phone"><Input type="tel" value={f.phone} onChange={set('phone')} /></Field>
          <Field label="Email"><Input type="email" value={f.email} onChange={set('email')} /></Field>
        </div>
        <Field label="Address"><Textarea value={f.address} onChange={set('address')} /></Field>
        <Field label="GSTIN (optional)"><Input value={f.gstin} onChange={set('gstin')} /></Field>
        <Field label="Notes"><Textarea value={f.notes} onChange={set('notes')} /></Field>
      </div>
    </Sheet>
  )
}

export function CallLink({ phone }: { phone: string | null }) {
  if (!phone) return null
  return <a href={`tel:${phone}`} className="inline-flex items-center gap-1 text-sm text-brand-700"><Phone className="size-3.5" /> {phone}</a>
}
