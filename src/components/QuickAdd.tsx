import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import type { Expense, Sale } from '@/lib/types'
import SaleForm from '@/components/forms/SaleForm'
import ExpenseForm from '@/components/forms/ExpenseForm'
import PurchaseForm from '@/components/forms/PurchaseForm'

type Open =
  | { kind: 'sale'; record?: Sale }
  | { kind: 'expense'; record?: Expense }
  | { kind: 'purchase' }
  | null

interface Ctx {
  addSale: (record?: Sale) => void
  addExpense: (record?: Expense) => void
  addPurchase: () => void
}

const QuickAddContext = createContext<Ctx | null>(null)

/** Hosts the three quick-entry forms so any screen can open them. */
export function QuickAddProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open>(null)
  const close = useCallback(() => setOpen(null), [])
  const ctx: Ctx = {
    addSale: record => setOpen({ kind: 'sale', record }),
    addExpense: record => setOpen({ kind: 'expense', record }),
    addPurchase: () => setOpen({ kind: 'purchase' }),
  }
  return (
    <QuickAddContext.Provider value={ctx}>
      {children}
      {open?.kind === 'sale' && <SaleForm record={open.record} onClose={close} />}
      {open?.kind === 'expense' && <ExpenseForm record={open.record} onClose={close} />}
      {open?.kind === 'purchase' && <PurchaseForm onClose={close} />}
    </QuickAddContext.Provider>
  )
}

export function useQuickAdd() {
  const ctx = useContext(QuickAddContext)
  if (!ctx) throw new Error('useQuickAdd outside provider')
  return ctx
}
