export type Status = 'active' | 'void'
export type PaidFrom = 'business' | 'partner_personal'
export type Unit = 'kg' | 'g' | 'l' | 'ml' | 'pcs'
export const UNITS: Unit[] = ['kg', 'g', 'l', 'ml', 'pcs']
export const UNIT_FAMILY: Record<Unit, Unit[]> = { kg: ['kg', 'g'], g: ['g', 'kg'], l: ['l', 'ml'], ml: ['ml', 'l'], pcs: ['pcs'] }

export interface Business { id: string; name: string; opening_cash: number; opening_date: string }
export interface Profile {
  id: string; business_id: string; full_name: string; email: string | null
  role: 'developer' | 'user'; active: boolean; permissions: string[]
}
export interface PaymentMethod { id: string; name: string; kind: 'cash' | 'online' | 'other'; sort_order: number; active: boolean }
export interface Category { id: string; name: string; sort_order: number; active: boolean }

interface Base { id: string; business_id: string; created_at: string; created_by: string | null; updated_at: string | null; updated_by: string | null }

export interface SalePayment { method_id: string; amount: string }
export interface Sale extends Base {
  sale_date: string; gross: number; discount: number; refund: number; net: number; order_count: number
  channel: string; payments: SalePayment[]; recorded_by: string | null; notes: string | null; status: Status; void_reason: string | null
}
export interface Expense extends Base {
  expense_date: string; title: string; category_id: string; amount: number; payment_method_id: string
  paid_by: string | null; paid_from: PaidFrom; vendor: string | null; notes: string | null; status: Status; void_reason: string | null
}
export interface Supplier extends Base {
  name: string; phone: string | null; email: string | null; address: string | null; gstin: string | null; notes: string | null; active: boolean
}
export interface InventoryItem extends Base {
  name: string; category: string | null; base_unit: Unit; current_qty: number; avg_cost: number; min_stock: number
  supplier_id: string | null; expiry_date: string | null; active: boolean
}
export interface Purchase extends Base {
  supplier_id: string; invoice_no: string | null; purchase_date: string; subtotal: number; charges: number; total: number
  amount_paid: number; balance_due: number; payment_status: 'paid' | 'partial' | 'unpaid'; status: 'draft' | 'confirmed' | 'void'
  void_reason: string | null; notes: string | null
}
export interface PurchaseItem { id: string; purchase_id: string; inventory_item_id: string; quantity: number; unit: Unit; unit_rate: number; line_total: number }
export interface SupplierPayment extends Base {
  purchase_id: string; supplier_id: string; payment_date: string; amount: number; payment_method_id: string
  paid_by: string | null; paid_from: PaidFrom; notes: string | null; status: Status; void_reason: string | null
}
export type MovementType = 'in' | 'out' | 'usage' | 'wastage' | 'return' | 'adjustment'
export interface StockMovement extends Base {
  inventory_item_id: string; movement_date: string; type: MovementType; quantity: number; unit: Unit; unit_rate: number | null
  qty_base: number; cost_per_base: number; reason: string | null; purchase_id: string | null; status: Status; void_reason: string | null
}
export type PartnerTxnType = 'capital' | 'paid_on_behalf' | 'reimbursement' | 'withdrawal'
export interface PartnerTxn extends Base {
  partner_id: string; txn_date: string; type: PartnerTxnType; amount: number; payment_method_id: string | null
  notes: string | null; status: Status; void_reason: string | null
}
export type LinkedType = 'expense' | 'purchase' | 'supplier_payment' | 'sale' | 'partner_transaction' | 'other'
export interface DocumentRow extends Base {
  storage_path: string; file_name: string; mime_type: string | null; size_bytes: number | null
  linked_type: LinkedType | null; linked_id: string | null; doc_date: string; supplier_id: string | null
  category: string | null; amount: number | null; notes: string | null; status: Status
}
export interface AuditLog {
  id: number; table_name: string; record_id: string | null; action: 'insert' | 'update' | 'void'
  old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null; reason: string | null
  changed_by: string | null; changed_at: string
}

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  in: 'Stock in', out: 'Stock out', usage: 'Used', wastage: 'Wastage', return: 'Returned to supplier', adjustment: 'Adjustment',
}
export const PARTNER_TXN_LABELS: Record<PartnerTxnType, string> = {
  capital: 'Capital contribution', paid_on_behalf: 'Paid on behalf of café', reimbursement: 'Reimbursement to partner', withdrawal: 'Withdrawal',
}
export const CHANNELS = [
  { value: 'dine_in', label: 'Dine-in' }, { value: 'takeaway', label: 'Takeaway' },
  { value: 'delivery', label: 'Delivery app' }, { value: 'mixed', label: 'All / mixed' },
]
export const LINKED_LABELS: Record<LinkedType, string> = {
  expense: 'Expense', purchase: 'Purchase', supplier_payment: 'Supplier payment', sale: 'Sale',
  partner_transaction: 'Partner transaction', other: 'Other',
}
