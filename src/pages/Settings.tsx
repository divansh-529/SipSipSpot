import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { canChangeConnection, clearConnection, supabase } from '@/lib/supabase'
import { useMe } from '@/hooks/useAuth'
import { useAccess } from '@/lib/access'
import { useCategories, usePaymentMethods, useSave } from '@/hooks/useData'
import { AmountInput, Badge, Button, Card, Field, Input, PageHeader, Select } from '@/components/ui'
import { fromPaise, isValidAmount, toPaise } from '@/lib/money'
import type { PaymentMethod } from '@/lib/types'

export default function Settings() {
  const { business, profile, bizId } = useMe()
  const qc = useQueryClient()
  const canSettings = useAccess().can('settings')
  const { data: methods = [] } = usePaymentMethods(true)
  const { data: categories = [] } = useCategories(true)

  const [name, setName] = useState(business.name)
  const [openingCash, setOpeningCash] = useState(fromPaise(toPaise(business.opening_cash)))
  const [openingDate, setOpeningDate] = useState(business.opening_date)
  const [myName, setMyName] = useState(profile.full_name)
  const [newMethod, setNewMethod] = useState({ name: '', kind: 'online' as PaymentMethod['kind'] })
  const [newCat, setNewCat] = useState('')
  const [pw, setPw] = useState('')

  const invalidateMe = () => qc.invalidateQueries({ queryKey: ['me'] })

  const saveBiz = useSave(async () => {
    const { error } = await supabase.from('businesses').update({
      name: name.trim(), opening_cash: fromPaise(toPaise(openingCash)), opening_date: openingDate,
    }).eq('id', bizId)
    if (error) throw error
  }, { invalidate: [], success: 'Café details saved', onSuccess: invalidateMe })

  const saveMe = useSave(async () => {
    const { error } = await supabase.from('profiles').update({ full_name: myName.trim() }).eq('id', profile.id)
    if (error) throw error
  }, { invalidate: ['profiles'], success: 'Name updated', onSuccess: invalidateMe })

  const addMethod = useSave(async () => {
    const { error } = await supabase.from('payment_methods').insert({
      business_id: bizId, name: newMethod.name.trim(), kind: newMethod.kind, sort_order: methods.length + 1,
    })
    if (error) throw error
  }, { invalidate: ['payment_methods'], success: 'Payment method added', onSuccess: () => setNewMethod({ name: '', kind: 'online' }) })

  const toggleMethod = useSave(async (m: PaymentMethod) => {
    const { error } = await supabase.from('payment_methods').update({ active: !m.active }).eq('id', m.id)
    if (error) throw error
  }, { invalidate: ['payment_methods'] })

  const addCat = useSave(async () => {
    const { error } = await supabase.from('expense_categories').insert({ business_id: bizId, name: newCat.trim(), sort_order: categories.length + 1 })
    if (error) throw error
  }, { invalidate: ['expense_categories'], success: 'Category added', onSuccess: () => setNewCat('') })

  const toggleCat = useSave(async (c: { id: string; active: boolean }) => {
    const { error } = await supabase.from('expense_categories').update({ active: !c.active }).eq('id', c.id)
    if (error) throw error
  }, { invalidate: ['expense_categories'] })

  const changePw = useSave(async () => {
    const { error } = await supabase.auth.updateUser({ password: pw })
    if (error) throw error
  }, { invalidate: [], success: 'Password changed', onSuccess: () => setPw('') })

  return (
    <div className="space-y-4">
      <PageHeader title={canSettings ? 'Settings' : 'My account'} />

      <Card className="space-y-3 p-4">
        <h2 className="font-semibold">My account</h2>
        <p className="text-sm text-stone-500">{profile.email}</p>
        <div className="flex gap-2">
          <Input value={myName} onChange={e => setMyName(e.target.value)} />
          <Button disabled={!myName.trim()} loading={saveMe.isPending} onClick={() => saveMe.mutate(undefined)}>Save name</Button>
        </div>
        <div className="flex gap-2">
          <Input type="password" autoComplete="new-password" placeholder="New password (min 8 characters)" value={pw} onChange={e => setPw(e.target.value)} />
          <Button variant="secondary" disabled={pw.length < 8} loading={changePw.isPending} onClick={() => changePw.mutate(undefined)}>Change</Button>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => supabase.auth.signOut()}>Sign out</Button>
          {canChangeConnection && (
            <Button variant="ghost" onClick={async () => { await supabase.auth.signOut(); clearConnection() }}>Change database connection</Button>
          )}
        </div>
      </Card>

      {canSettings && (<>
      <Card className="space-y-3 p-4">
        <h2 className="font-semibold">Café</h2>
        <Field label="Café name"><Input value={name} onChange={e => setName(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Opening cash in hand" hint="Cash in the drawer on the start date">
            <AmountInput value={openingCash} onChange={setOpeningCash} />
          </Field>
          <Field label="Start date"><Input type="date" value={openingDate} onChange={e => setOpeningDate(e.target.value)} /></Field>
        </div>
        <Button disabled={!name.trim() || !isValidAmount(openingCash, true)} loading={saveBiz.isPending} onClick={() => saveBiz.mutate(undefined)}>Save</Button>
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="font-semibold">Payment methods</h2>
        <p className="text-xs text-stone-500">“Cash” type methods count towards cash in hand. Turned-off methods stay on old records.</p>
        <ul className="divide-y divide-stone-100">
          {methods.map(m => (
            <li key={m.id} className="flex items-center justify-between py-2 text-sm">
              <span className={m.active ? '' : 'text-stone-400 line-through'}>{m.name} <Badge>{m.kind}</Badge></span>
              <Button size="sm" variant="ghost" onClick={() => toggleMethod.mutate(m)}>{m.active ? 'Turn off' : 'Turn on'}</Button>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Input placeholder="e.g. Swiggy payout" value={newMethod.name} onChange={e => setNewMethod({ ...newMethod, name: e.target.value })} />
          <Select className="w-28" value={newMethod.kind} onChange={e => setNewMethod({ ...newMethod, kind: e.target.value as PaymentMethod['kind'] })}>
            <option value="cash">cash</option><option value="online">online</option><option value="other">other</option>
          </Select>
          <Button disabled={!newMethod.name.trim()} loading={addMethod.isPending} onClick={() => addMethod.mutate(undefined)}>Add</Button>
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="font-semibold">Expense categories</h2>
        <div className="flex flex-wrap gap-1.5">
          {categories.map(c => (
            <button key={c.id} onClick={() => toggleCat.mutate(c)} title={c.active ? 'Tap to hide' : 'Tap to show'}
              className={`rounded-full border px-3 py-1 text-sm ${c.active ? 'border-stone-300 bg-white' : 'border-dashed border-stone-300 text-stone-400 line-through'}`}>
              {c.name}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <Input placeholder="New category" value={newCat} onChange={e => setNewCat(e.target.value)} />
          <Button disabled={!newCat.trim()} loading={addCat.isPending} onClick={() => addCat.mutate(undefined)}>Add</Button>
        </div>
      </Card>

      </>)}

      <p className="pb-4 text-center text-xs text-stone-400">Sip Sip Spot · v{__APP_VERSION__}</p>
    </div>
  )
}
