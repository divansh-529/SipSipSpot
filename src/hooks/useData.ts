import { uuid } from '@/lib/uuid'
import { useMutation, useQuery, useQueryClient, useIsMutating } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase, DOC_BUCKET } from '@/lib/supabase'
import { errorMessage } from '@/lib/errors'
import type { Category, InventoryItem, PaymentMethod, Profile, Supplier, LinkedType } from '@/lib/types'

// ---------------------------------------------------------------------------
// Lookups used by many forms
// ---------------------------------------------------------------------------
export function usePaymentMethods(includeInactive = false) {
  return useQuery({
    queryKey: ['payment_methods'],
    queryFn: async () => {
      const { data, error } = await supabase.from('payment_methods').select('*').order('sort_order')
      if (error) throw error
      return data as PaymentMethod[]
    },
    select: rows => (includeInactive ? rows : rows.filter(r => r.active)),
  })
}

export function useCategories(includeInactive = false) {
  return useQuery({
    queryKey: ['expense_categories'],
    queryFn: async () => {
      const { data, error } = await supabase.from('expense_categories').select('*').order('sort_order')
      if (error) throw error
      return data as Category[]
    },
    select: rows => (includeInactive ? rows : rows.filter(r => r.active)),
  })
}

export function useProfiles() {
  return useQuery({
    queryKey: ['profiles'],
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('*').order('full_name')
      if (error) throw error
      return data as Profile[]
    },
  })
}

/** People shown in "paid by" / "recorded by" lists: approved logins, not the developer account. */
export function usePartners() {
  const q = useProfiles()
  return { ...q, data: q.data?.filter(p => p.role !== 'developer' && p.active) }
}

export function useSuppliers() {
  return useQuery({
    queryKey: ['suppliers'],
    queryFn: async () => {
      const { data, error } = await supabase.from('suppliers').select('*').order('name')
      if (error) throw error
      return data as Supplier[]
    },
  })
}

export function useInventoryItems() {
  return useQuery({
    queryKey: ['inventory_items'],
    queryFn: async () => {
      const { data, error } = await supabase.from('inventory_items').select('*').order('name')
      if (error) throw error
      return data as InventoryItem[]
    },
  })
}

/** id -> name lookup helper */
export function nameMap<T extends { id: string }>(rows: T[] | undefined, key: (r: T) => string) {
  const m = new Map<string, string>()
  rows?.forEach(r => m.set(r.id, key(r)))
  return (id: string | null | undefined) => (id ? m.get(id) ?? '—' : '—')
}

// ---------------------------------------------------------------------------
// Mutations: toast + invalidate the affected lists
// ---------------------------------------------------------------------------
export function useSave<TVars, TResult = unknown>(
  fn: (v: TVars) => Promise<TResult>,
  opts: { invalidate: string[]; success?: string; onSuccess?: (r: TResult, v: TVars) => void },
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (r, v) => {
      if (opts.success) toast.success(opts.success)
      ;[...opts.invalidate, 'dashboard', 'reports', 'audit'].forEach(k => qc.invalidateQueries({ queryKey: [k] }))
      opts.onSuccess?.(r, v)
    },
    onError: e => toast.error(errorMessage(e)),
  })
}

export const useSaving = () => useIsMutating() > 0

// ---------------------------------------------------------------------------
// Documents: upload a file to private storage and link it to a record
// ---------------------------------------------------------------------------
export async function uploadDocument(args: {
  bizId: string
  file: File
  linkedType: LinkedType
  linkedId: string | null
  docDate: string
  supplierId?: string | null
  category?: string | null
  amount?: string | number | null
  notes?: string | null
}) {
  const safe = args.file.name.replace(/[^\w.-]+/g, '_').slice(-80) || 'file'
  const path = `${args.bizId}/${args.docDate.slice(0, 7)}/${uuid()}-${safe}`
  const { error: upErr } = await supabase.storage.from(DOC_BUCKET).upload(path, args.file, {
    contentType: args.file.type || undefined,
    upsert: false,
  })
  if (upErr) throw upErr
  const { error } = await supabase.from('documents').insert({
    business_id: args.bizId,
    storage_path: path,
    file_name: args.file.name,
    mime_type: args.file.type || null,
    size_bytes: args.file.size,
    linked_type: args.linkedType,
    linked_id: args.linkedId,
    doc_date: args.docDate,
    supplier_id: args.supplierId ?? null,
    category: args.category ?? null,
    amount: args.amount ?? null,
    notes: args.notes ?? null,
  })
  if (error) throw error
}

export async function openDocument(path: string) {
  const { data, error } = await supabase.storage.from(DOC_BUCKET).createSignedUrl(path, 300)
  if (error) { toast.error(errorMessage(error)); return }
  window.open(data.signedUrl, '_blank', 'noopener')
}

export function useLinkedDocuments(linkedType: LinkedType, linkedId: string | null | undefined) {
  return useQuery({
    queryKey: ['documents', linkedType, linkedId],
    enabled: Boolean(linkedId),
    queryFn: async () => {
      const { data, error } = await supabase.from('documents').select('id, file_name, storage_path, mime_type')
        .eq('linked_type', linkedType).eq('linked_id', linkedId!).eq('status', 'active')
      if (error) throw error
      return data as { id: string; file_name: string; storage_path: string; mime_type: string | null }[]
    },
  })
}

/** Shrinks big phone photos before upload (keeps storage well inside the free tier). */
export async function compressImage(file: File, maxSide = 1600, quality = 0.8): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/heic' || file.size < 400_000) return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', quality))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  }
}
