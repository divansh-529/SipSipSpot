import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { FileText, Image as ImageIcon, Upload } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useMe } from '@/hooks/useAuth'
import { compressImage, openDocument, uploadDocument, useSave, useSuppliers, nameMap } from '@/hooks/useData'
import DateRangeBar, { useDateRange } from '@/components/DateRangeBar'
import RecordActions from '@/components/RecordActions'
import { AmountInput, Button, Card, Empty, ErrorBox, Field, FilePicker, Input, PageHeader, Select, Sheet, Spinner } from '@/components/ui'
import { fromPaise, inr, isValidAmount, toPaise } from '@/lib/money'
import { pretty, today } from '@/lib/dates'
import { LINKED_LABELS, type DocumentRow } from '@/lib/types'

const linkPath = (d: DocumentRow) =>
  d.linked_type === 'purchase' && d.linked_id ? `/purchases/${d.linked_id}`
    : d.linked_type === 'expense' ? '/expenses'
      : d.linked_type === 'sale' ? '/sales' : null

export default function Documents() {
  const [range, setRange] = useDateRange('month')
  const [supplierId, setSupplierId] = useState('')
  const [search, setSearch] = useState('')
  const [uploading, setUploading] = useState(false)
  const { data: suppliers } = useSuppliers()
  const supplierName = nameMap(suppliers, s => s.name)

  const q = useQuery({
    queryKey: ['documents', 'list', range.from, range.to],
    queryFn: async () => {
      const { data, error } = await supabase.from('documents').select('*').eq('status', 'active')
        .gte('doc_date', range.from).lte('doc_date', range.to).order('doc_date', { ascending: false })
      if (error) throw error
      return data as DocumentRow[]
    },
  })
  const s = search.trim().toLowerCase()
  const rows = (q.data ?? []).filter(d =>
    (!supplierId || d.supplier_id === supplierId) &&
    (!s || [d.file_name, d.category, d.notes, d.amount != null ? String(d.amount) : ''].some(v => v?.toLowerCase().includes(s))))

  return (
    <div>
      <PageHeader title="Bills & documents" subtitle="Stored privately. Only the two partners can open them."
        actions={<Button onClick={() => setUploading(true)}><Upload className="size-4" /> Upload</Button>} />
      <DateRangeBar value={range} onChange={setRange} keys={['7d', 'month', 'custom']} />
      <div className="mb-4 grid grid-cols-2 gap-2">
        <Select value={supplierId} onChange={e => setSupplierId(e.target.value)}>
          <option value="">All suppliers</option>
          {suppliers?.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
        </Select>
        <Input placeholder="Search name, category, amount" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : rows.length === 0 ? <Empty title="No documents found" /> : (
        <div className="grid gap-2 sm:grid-cols-2">
          {rows.map(d => {
            const to = linkPath(d)
            return (
              <Card key={d.id} className="flex items-center gap-3 p-3">
                <button onClick={() => openDocument(d.storage_path)} className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700" aria-label="Open">
                  {d.mime_type?.startsWith('image/') ? <ImageIcon className="size-5" /> : <FileText className="size-5" />}
                </button>
                <button onClick={() => openDocument(d.storage_path)} className="min-w-0 flex-1 text-left">
                  <div className="truncate text-sm font-medium">{d.notes || d.file_name}</div>
                  <div className="truncate text-xs text-stone-500">
                    {pretty(d.doc_date)} · {d.linked_type ? LINKED_LABELS[d.linked_type] : 'Other'}
                    {d.supplier_id && <> · {supplierName(d.supplier_id)}</>}{d.category && <> · {d.category}</>}
                  </div>
                </button>
                <div className="text-right">
                  {d.amount != null && <div className="text-sm font-semibold tabular">{inr(d.amount)}</div>}
                  {to && <Link to={to} className="text-xs text-brand-700">Open record</Link>}
                </div>
                <RecordActions table="documents" id={d.id} status={d.status} voidLabel="Remove" />
              </Card>
            )
          })}
        </div>
      )}
      {uploading && <UploadForm onClose={() => setUploading(false)} />}
    </div>
  )
}

function UploadForm({ onClose }: { onClose: () => void }) {
  const { bizId } = useMe()
  const { data: suppliers = [] } = useSuppliers()
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [date, setDate] = useState(today())
  const [supplierId, setSupplierId] = useState('')
  const [category, setCategory] = useState('')
  const [amount, setAmount] = useState('')
  const save = useSave(async () => {
    await uploadDocument({
      bizId, file: await compressImage(file!), linkedType: 'other', linkedId: null, docDate: date,
      supplierId: supplierId || null, category: category.trim() || null,
      amount: amount ? fromPaise(toPaise(amount)) : null, notes: title.trim() || null,
    })
  }, { invalidate: ['documents'], success: 'Document uploaded', onSuccess: onClose })

  return (
    <Sheet open onClose={onClose} title="Upload document" footer={
      <Button size="lg" className="w-full" disabled={!file || (Boolean(amount) && !isValidAmount(amount, true))} loading={save.isPending} onClick={() => save.mutate(undefined)}>Upload</Button>
    }>
      <div className="space-y-3">
        <p className="text-sm text-stone-500">To attach a bill to a purchase or expense, open that record or add it from the entry form.</p>
        <FilePicker file={file} onChange={setFile} label="File (photo or PDF)" />
        <Field label="Title"><Input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Rent agreement" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
          <Field label="Amount (optional)"><AmountInput value={amount} onChange={setAmount} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Supplier (optional)">
            <Select value={supplierId} onChange={e => setSupplierId(e.target.value)}>
              <option value="">—</option>
              {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Category (optional)"><Input value={category} onChange={e => setCategory(e.target.value)} /></Field>
        </div>
      </div>
    </Sheet>
  )
}
