// Money helpers. Amounts travel to the database as strings ("123.45") and are
// added up client-side as integer paise, so no floating-point drift.

export type Amount = number | string | null | undefined

export function toPaise(v: Amount): number {
  if (v === null || v === undefined || v === '') return 0
  const s = typeof v === 'number' ? v.toFixed(2) : String(v).trim()
  const neg = s.startsWith('-')
  const [rupees, frac = ''] = s.replace('-', '').split('.')
  const p = Number(rupees || '0') * 100 + Number((frac + '00').slice(0, 2))
  return neg ? -p : p
}

export function fromPaise(p: number): string {
  const neg = p < 0
  const abs = Math.abs(Math.round(p))
  return `${neg ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

export function sumAmounts(values: Amount[]): string {
  return fromPaise(values.reduce<number>((acc, v) => acc + toPaise(v), 0))
}

const fmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
const fmt0 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

export function inr(v: Amount, opts: { whole?: boolean } = {}): string {
  const p = toPaise(v)
  return (opts.whole ? fmt0 : fmt).format(p / 100)
}

/** Validates a user-typed amount: digits with at most 2 decimals. */
export function isValidAmount(s: string, allowZero = false): boolean {
  if (!/^\d+(\.\d{1,2})?$/.test(s.trim())) return false
  return allowZero || toPaise(s) > 0
}

export function isValidQty(s: string, allowNegative = false): boolean {
  const re = allowNegative ? /^-?\d+(\.\d{1,3})?$/ : /^\d+(\.\d{1,3})?$/
  return re.test(s.trim()) && Number(s) !== 0
}

export function qty(v: Amount, unit?: string): string {
  const n = Number(v ?? 0)
  const s = n.toLocaleString('en-IN', { maximumFractionDigits: 3 })
  return unit ? `${s} ${unit}` : s
}
