import { useState } from 'react'
import { rangeFor, RANGE_LABELS, type DateRange, type RangeKey } from '@/lib/dates'
import { Input, Segmented } from '@/components/ui'

const KEYS: RangeKey[] = ['today', 'yesterday', '7d', 'month', 'custom']

export function useDateRange(initial: RangeKey = 'today') {
  const [range, setRange] = useState<DateRange>(() => rangeFor(initial))
  return [range, setRange] as const
}

export default function DateRangeBar({ value, onChange, keys = KEYS }:
  { value: DateRange; onChange: (r: DateRange) => void; keys?: RangeKey[] }) {
  return (
    <div className="mb-4 space-y-2">
      <Segmented<RangeKey>
        value={value.key}
        onChange={k => onChange(k === 'custom' ? { ...value, key: 'custom' } : rangeFor(k))}
        options={keys.map(k => ({ value: k, label: RANGE_LABELS[k] }))}
      />
      {value.key === 'custom' && (
        <div className="flex items-center gap-2">
          <Input type="date" value={value.from} max={value.to} onChange={e => e.target.value && onChange({ ...value, from: e.target.value })} />
          <span className="text-sm text-stone-500">to</span>
          <Input type="date" value={value.to} min={value.from} onChange={e => e.target.value && onChange({ ...value, to: e.target.value })} />
        </div>
      )}
    </div>
  )
}
