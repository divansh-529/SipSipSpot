import { IndianRupee, Receipt, ShoppingCart, Package, Users, FileText, BarChart3, History, Settings } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'

/** Every function the developer can switch on per login. Order = order in menus. */
export const MODULES = [
  { key: 'sales', label: 'Sales', path: '/sales', icon: IndianRupee, desc: 'Add and view daily sales' },
  { key: 'expenses', label: 'Expenses', path: '/expenses', icon: Receipt, desc: 'Add and view expenses with bill photos' },
  { key: 'purchases', label: 'Purchases', path: '/purchases', icon: ShoppingCart, desc: 'Supplier bills, payments and suppliers' },
  { key: 'inventory', label: 'Stock', path: '/inventory', icon: Package, desc: 'Stock levels, usage and wastage' },
  { key: 'partners', label: 'Partner money', path: '/partners', icon: Users, desc: 'Capital, withdrawals, who owes whom' },
  { key: 'documents', label: 'Bills', path: '/documents', icon: FileText, desc: 'All uploaded bills and receipts' },
  { key: 'reports', label: 'Reports', path: '/reports', icon: BarChart3, desc: 'Profit, charts, CSV export (can view all numbers)' },
  { key: 'activity', label: 'Activity log', path: '/activity', icon: History, desc: 'Who changed what and when' },
  { key: 'settings', label: 'Café settings', path: '/settings', icon: Settings, desc: 'Café name, payment methods, categories' },
] as const

export type ModuleKey = (typeof MODULES)[number]['key']

export function useAccess() {
  const { profile } = useAuth()
  const isDeveloper = profile?.role === 'developer'
  const active = Boolean(profile && (profile.active || isDeveloper))
  const perms = new Set<string>(profile?.permissions ?? [])
  const can = (m: ModuleKey) => isDeveloper || (active && perms.has(m))
  const modules = MODULES.filter(m => can(m.key))
  return { can, isDeveloper, active, modules }
}
