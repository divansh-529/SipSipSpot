import { useState } from 'react'
import { MoreVertical, Pencil, Ban } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useSave } from '@/hooks/useData'
import { Badge, ReasonDialog } from '@/components/ui'

type VoidableTable = 'sales' | 'expenses' | 'supplier_payments' | 'stock_movements' | 'partner_transactions' | 'documents'

export function useVoid(table: VoidableTable, invalidate: string[]) {
  return useSave(async ({ id, reason }: { id: string; reason: string }) => {
    const { error } = await supabase.from(table).update({ status: 'void', void_reason: reason }).eq('id', id)
    if (error) throw error
  }, { invalidate: [table, ...invalidate], success: 'Marked as void' })
}

/** ⋮ menu with Correct / Void for a financial record */
export default function RecordActions({ table, id, status, onCorrect, invalidate = [], voidLabel = 'Void' }:
  { table: VoidableTable; id: string; status: string; onCorrect?: () => void; invalidate?: string[]; voidLabel?: string }) {
  const [menu, setMenu] = useState(false)
  const [voiding, setVoiding] = useState(false)
  const voidM = useVoid(table, invalidate)

  if (status === 'void') return <Badge tone="bad">Void</Badge>

  return (
    <div className="relative inline-block text-left">
      <button className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100" aria-label="Actions" onClick={e => { e.stopPropagation(); setMenu(m => !m) }}>
        <MoreVertical className="size-4" />
      </button>
      {menu && (
        <>
          <div className="fixed inset-0 z-10" onClick={e => { e.stopPropagation(); setMenu(false) }} />
          <div className="absolute right-0 z-20 mt-1 w-40 overflow-hidden rounded-xl border border-stone-200 bg-white py-1 shadow-lg">
            {onCorrect && (
              <button className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-stone-50"
                onClick={e => { e.stopPropagation(); setMenu(false); onCorrect() }}>
                <Pencil className="size-4" /> Correct
              </button>
            )}
            <button className="flex w-full items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50"
              onClick={e => { e.stopPropagation(); setMenu(false); setVoiding(true) }}>
              <Ban className="size-4" /> {voidLabel}
            </button>
          </div>
        </>
      )}
      <ReasonDialog open={voiding} title={`${voidLabel} this record?`} confirmLabel={voidLabel} danger loading={voidM.isPending}
        description="Voided records stay visible (struck through) and are left out of all totals. This cannot be undone."
        onClose={() => setVoiding(false)}
        onConfirm={reason => voidM.mutate({ id, reason }, { onSuccess: () => setVoiding(false) })} />
    </div>
  )
}
