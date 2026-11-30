import { useEffect, useState } from 'react'
import { Check, ShieldCheck } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useProfiles, useSave } from '@/hooks/useData'
import { MODULES } from '@/lib/access'
import { Badge, Button, Card, Empty, PageHeader, Spinner, cn } from '@/components/ui'
import type { Profile } from '@/lib/types'

export default function Developer() {
  const { data: profiles, isLoading } = useProfiles()
  const users = (profiles ?? []).filter(p => p.role !== 'developer')
  const pending = users.filter(p => !p.active)

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Developer panel" subtitle="Approve logins and choose which functions each person can use. Changes apply the next time they open the app." />
      {isLoading ? <Spinner /> : users.length === 0 ? (
        <Empty title="No other logins yet">When someone signs up in the app, they appear here waiting for your approval.</Empty>
      ) : (
        <div className="space-y-3">
          {pending.length > 0 && <p className="text-sm font-medium text-amber-700">{pending.length} waiting for approval</p>}
          {[...pending, ...users.filter(p => p.active)].map(p => <UserCard key={p.id} user={p} />)}
        </div>
      )}
    </div>
  )
}

function UserCard({ user }: { user: Profile }) {
  const [active, setActive] = useState(user.active)
  const [perms, setPerms] = useState<string[]>(user.permissions)
  useEffect(() => { setActive(user.active); setPerms(user.permissions) }, [user])
  const dirty = active !== user.active || perms.slice().sort().join() !== user.permissions.slice().sort().join()

  const save = useSave(async () => {
    const { error } = await supabase.rpc('set_user_access', { p_user: user.id, p_active: active, p_permissions: perms })
    if (error) throw error
  }, { invalidate: ['profiles', 'me'], success: `Access saved for ${user.full_name}` })

  const toggle = (k: string) => setPerms(p => (p.includes(k) ? p.filter(x => x !== k) : [...p, k]))

  return (
    <Card className={cn('p-4', !user.active && 'border-amber-300')}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{user.full_name}</div>
          <div className="truncate text-xs text-stone-500">{user.email}</div>
        </div>
        {user.active ? <Badge tone="good">Approved</Badge> : <Badge tone="warn">Waiting</Badge>}
      </div>

      <label className="mt-3 flex items-center gap-3 rounded-xl bg-stone-50 px-3 py-2.5">
        <input type="checkbox" className="size-5 accent-brand-600" checked={active} onChange={e => setActive(e.target.checked)} />
        <span className="text-sm font-medium">Allow this login to use the app</span>
      </label>

      <div className={cn('mt-3 grid gap-2 sm:grid-cols-2', !active && 'pointer-events-none opacity-40')}>
        {MODULES.map(m => {
          const on = perms.includes(m.key)
          return (
            <button key={m.key} type="button" onClick={() => toggle(m.key)}
              className={cn('flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left',
                on ? 'border-brand-500 bg-brand-50' : 'border-stone-200 bg-white')}>
              <span className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border',
                on ? 'border-brand-600 bg-brand-600 text-white' : 'border-stone-300')}>
                {on && <Check className="size-3.5" />}
              </span>
              <span>
                <span className="flex items-center gap-1.5 text-sm font-medium"><m.icon className="size-4 text-brand-600" />{m.label}</span>
                <span className="block text-xs text-stone-500">{m.desc}</span>
              </span>
            </button>
          )
        })}
      </div>

      <div className="mt-3 flex items-center justify-end gap-2">
        {dirty && <span className="text-xs text-amber-700">Not saved</span>}
        <Button disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(undefined)}>
          <ShieldCheck className="size-4" /> Save access
        </Button>
      </div>
    </Card>
  )
}
