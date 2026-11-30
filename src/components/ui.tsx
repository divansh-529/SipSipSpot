import { useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { Loader2, X, Paperclip, Camera } from 'lucide-react'

export function cn(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
const variants: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-800 disabled:bg-brand-300',
  secondary: 'bg-white text-stone-800 border border-stone-300 hover:bg-stone-50 active:bg-stone-100 disabled:text-stone-400',
  ghost: 'text-stone-700 hover:bg-stone-100 active:bg-stone-200 disabled:text-stone-400',
  danger: 'bg-red-600 text-white hover:bg-red-700 disabled:bg-red-300',
}

export function Button({ variant = 'primary', loading, className, children, size = 'md', ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-colors disabled:cursor-not-allowed',
        size === 'sm' && 'h-8 px-3 text-sm',
        size === 'md' && 'h-10 px-4 text-sm',
        size === 'lg' && 'h-12 px-5 text-base',
        variants[variant], className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Form controls
// ---------------------------------------------------------------------------
const control = 'w-full rounded-xl border border-stone-300 bg-white px-3 text-[15px] text-stone-900 placeholder:text-stone-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200 disabled:bg-stone-100'

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={cn(control, 'h-11', className)} />
}

export function AmountInput({ value, onChange, className, ...rest }:
  Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & { value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-500">₹</span>
      <input
        {...rest}
        inputMode="decimal"
        value={value}
        onChange={e => onChange(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))}
        className={cn(control, 'h-11 pl-7 tabular', className)}
      />
    </div>
  )
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={2} {...rest} className={cn(control, 'py-2', className)} />
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...rest} className={cn(control, 'h-11 pr-8', className)}>{children}</select>
}

export function Field({ label, hint, error, children, className }:
  { label: string; hint?: ReactNode; error?: string | false | null; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block', className)}>
      <span className="mb-1 block text-sm font-medium text-stone-700">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-red-600">{error}</span>
        : hint ? <span className="mt-1 block text-xs text-stone-500">{hint}</span> : null}
    </label>
  )
}

/** Pill toggle group, e.g. date range or paid-from */
export function Segmented<T extends string>({ value, onChange, options, className }:
  { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; className?: string }) {
  return (
    <div className={cn('flex gap-1 overflow-x-auto rounded-xl bg-stone-100 p-1', className)}>
      {options.map(o => (
        <button
          type="button"
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cn('whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
            value === o.value ? 'bg-white text-brand-700 shadow-sm' : 'text-stone-600 hover:text-stone-900')}
        >{o.label}</button>
      ))}
    </div>
  )
}

export function FilePicker({ file, onChange, label = 'Attach bill / receipt' }:
  { file: File | null; onChange: (f: File | null) => void; label?: string }) {
  const camRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  return (
    <div>
      <span className="mb-1 block text-sm font-medium text-stone-700">{label}</span>
      {file ? (
        <div className="flex items-center gap-2 rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm">
          <Paperclip className="size-4 shrink-0 text-stone-500" />
          <span className="truncate">{file.name}</span>
          <span className="ml-auto shrink-0 text-xs text-stone-500">{Math.round(file.size / 1024)} KB</span>
          <button type="button" onClick={() => onChange(null)} className="rounded p-1 text-stone-500 hover:bg-stone-100" aria-label="Remove file">
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button type="button" variant="secondary" className="flex-1" onClick={() => camRef.current?.click()}>
            <Camera className="size-4" /> Take photo
          </Button>
          <Button type="button" variant="secondary" className="flex-1" onClick={() => fileRef.current?.click()}>
            <Paperclip className="size-4" /> Choose file
          </Button>
        </div>
      )}
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden
        onChange={e => { onChange(e.target.files?.[0] ?? null); e.target.value = '' }} />
      <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden
        onChange={e => { onChange(e.target.files?.[0] ?? null); e.target.value = '' }} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Layout pieces
// ---------------------------------------------------------------------------
export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={cn('rounded-2xl border border-stone-200 bg-white', className)}>{children}</div>
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold text-stone-900 sm:text-2xl">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-stone-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

export function Stat({ label, value, sub, tone, onClick }:
  { label: string; value: ReactNode; sub?: ReactNode; tone?: 'good' | 'bad' | 'warn'; onClick?: () => void }) {
  return (
    <Card className={cn('p-3 sm:p-4', onClick && 'cursor-pointer hover:border-brand-300')} onClick={onClick}>
      <div className="text-xs font-medium uppercase tracking-wide text-stone-500">{label}</div>
      <div className={cn('mt-1 truncate text-lg font-semibold tabular sm:text-2xl',
        tone === 'good' && 'text-emerald-700', tone === 'bad' && 'text-red-700', tone === 'warn' && 'text-amber-700')}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-stone-500">{sub}</div>}
    </Card>
  )
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'good' | 'bad' | 'warn' | 'info' }) {
  const t = {
    neutral: 'bg-stone-100 text-stone-700', good: 'bg-emerald-50 text-emerald-700', bad: 'bg-red-50 text-red-700',
    warn: 'bg-amber-50 text-amber-800', info: 'bg-sky-50 text-sky-700',
  }[tone]
  return <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', t)}>{children}</span>
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-stone-300 px-4 py-10 text-center">
      <div className="font-medium text-stone-700">{title}</div>
      {children && <div className="mt-1 text-sm text-stone-500">{children}</div>}
    </div>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <div className={cn('flex justify-center py-10', className)}><Loader2 className="size-6 animate-spin text-brand-500" /></div>
}

export function ErrorBox({ error }: { error: unknown }) {
  const msg = (error as { message?: string })?.message ?? 'Could not load data'
  return <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{msg}</div>
}

// ---------------------------------------------------------------------------
// Sheet: bottom sheet on phones, centered dialog on larger screens
// ---------------------------------------------------------------------------
export function Sheet({ open, onClose, title, children, footer, wide }:
  { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-stone-900/40" onClick={onClose} />
      <div className={cn('relative flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-white shadow-xl sm:rounded-3xl',
        wide ? 'sm:max-w-2xl' : 'sm:max-w-lg')}>
        <div className="flex items-center justify-between border-b border-stone-100 px-5 py-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="-mr-2 rounded-full p-2 text-stone-500 hover:bg-stone-100" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="pb-safe border-t border-stone-100 px-5 py-3">{footer}</div>}
      </div>
    </div>
  )
}

/** Asks for a reason (void / correction). Resolves with the text. */
export function ReasonDialog({ open, title, confirmLabel = 'Confirm', danger, onClose, onConfirm, loading, description }:
  { open: boolean; title: string; confirmLabel?: string; danger?: boolean; loading?: boolean; description?: ReactNode
    onClose: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState('')
  useEffect(() => { if (open) setReason('') }, [open])
  return (
    <Sheet open={open} onClose={onClose} title={title} footer={
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={onClose}>Cancel</Button>
        <Button variant={danger ? 'danger' : 'primary'} className="flex-1" loading={loading}
          disabled={reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>{confirmLabel}</Button>
      </div>
    }>
      {description && <div className="mb-3 text-sm text-stone-600">{description}</div>}
      <Field label="Reason" hint="Saved in the activity log so both partners can see why.">
        <Textarea autoFocus value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Entered twice by mistake" />
      </Field>
    </Sheet>
  )
}

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-stone-200 bg-white">
      <table className="w-full min-w-[560px] text-sm">{children}</table>
    </div>
  )
}
export const Th = ({ children, right }: { children?: ReactNode; right?: boolean }) =>
  <th className={cn('border-b border-stone-200 bg-stone-50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-stone-500', right ? 'text-right' : 'text-left')}>{children}</th>
export const Td = ({ children, right, className }: { children?: ReactNode; right?: boolean; className?: string }) =>
  <td className={cn('border-b border-stone-100 px-3 py-2', right && 'text-right tabular', className)}>{children}</td>
