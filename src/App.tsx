import { lazy, Suspense, useState, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/hooks/useAuth'
import { useAccess, type ModuleKey } from '@/lib/access'
import { isConfigured, saveConnection, supabase } from '@/lib/supabase'
import { Button, Field, Input, Spinner } from '@/components/ui'
import Layout from '@/components/Layout'
import Login from '@/pages/Login'
import Dashboard from '@/pages/Dashboard'
import Sales from '@/pages/Sales'
import Expenses from '@/pages/Expenses'
import Purchases from '@/pages/Purchases'
import PurchaseDetail from '@/pages/PurchaseDetail'
import Suppliers from '@/pages/Suppliers'
import SupplierDetail from '@/pages/SupplierDetail'
import Inventory from '@/pages/Inventory'
import InventoryItemDetail from '@/pages/InventoryItemDetail'
import Partners from '@/pages/Partners'
import Documents from '@/pages/Documents'
const Reports = lazy(() => import('@/pages/Reports'))
import Activity from '@/pages/Activity'
import Settings from '@/pages/Settings'
import More from '@/pages/More'
import Developer from '@/pages/Developer'

export default function App() {
  const { session, loading, profile, profileLoading, profileError } = useAuth()

  if (!isConfigured) return <NotConfigured />
  if (loading) return <Spinner className="h-full items-center" />
  if (!session) return <Login />
  if (profileLoading) return <Spinner className="h-full items-center" />
  if (profileError || !profile) return <NoProfile error={profileError} />
  if (!profile.active && profile.role !== 'developer') return <Waiting name={profile.full_name} />

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="sales" element={<Need m="sales"><Sales /></Need>} />
        <Route path="expenses" element={<Need m="expenses"><Expenses /></Need>} />
        <Route path="purchases" element={<Need m="purchases"><Purchases /></Need>} />
        <Route path="purchases/:id" element={<Need m="purchases"><PurchaseDetail /></Need>} />
        <Route path="suppliers" element={<Need m="purchases"><Suppliers /></Need>} />
        <Route path="suppliers/:id" element={<Need m="purchases"><SupplierDetail /></Need>} />
        <Route path="inventory" element={<Need m="inventory"><Inventory /></Need>} />
        <Route path="inventory/:id" element={<Need m="inventory"><InventoryItemDetail /></Need>} />
        <Route path="partners" element={<Need m="partners"><Partners /></Need>} />
        <Route path="documents" element={<Need m="documents"><Documents /></Need>} />
        <Route path="reports" element={<Need m="reports"><Suspense fallback={<Spinner />}><Reports /></Suspense></Need>} />
        <Route path="activity" element={<Need m="activity"><Activity /></Need>} />
        <Route path="settings" element={<Settings />} />
        <Route path="developer" element={<DeveloperOnly />} />
        <Route path="more" element={<More />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export function NotConfigured() {
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function connect(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError('')
    try { await saveConnection(url, key) } catch (err) { setError((err as Error).message); setBusy(false) }
  }
  return (
    <div className="pt-safe flex min-h-full items-center justify-center p-4">
      <form onSubmit={connect} className="w-full max-w-sm space-y-3 rounded-3xl border border-stone-200 bg-white p-6">
        <img src="./icon.svg" alt="" className="mx-auto size-12" />
        <h1 className="text-center text-xl font-semibold">Connect to your café</h1>
        <p className="text-center text-sm text-stone-600">
          One-time setup. In Supabase open <b>Project Settings → API</b> and copy the Project URL and the <b>anon public</b> key.
        </p>
        <Field label="Project URL"><Input required placeholder="https://xxxx.supabase.co" value={url} onChange={e => setUrl(e.target.value)} /></Field>
        <Field label="Anon public key"><Input required value={key} onChange={e => setKey(e.target.value)} /></Field>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button type="submit" size="lg" className="w-full" loading={busy}>Connect</Button>
      </form>
    </div>
  )
}

function NoProfile({ error }: { error: unknown }) {
  return (
    <div className="mx-auto max-w-md p-6 pt-16 text-center">
      <h1 className="text-xl font-semibold">Account not linked</h1>
      <p className="mt-2 text-sm text-stone-600">
        {error ? String((error as Error).message ?? error)
          : 'Your login works, but it is not linked to the café yet. Ask your partner to run supabase/seed.sql once more in the Supabase SQL editor.'}
      </p>
      <Button className="mt-6" variant="secondary" onClick={() => supabase.auth.signOut()}>Sign out</Button>
    </div>
  )
}

/** Shows the page only if this login has the function; otherwise a friendly message. */
function Need({ m, children }: { m: ModuleKey; children: ReactNode }) {
  const { can } = useAccess()
  if (can(m)) return <>{children}</>
  return (
    <div className="pt-16 text-center">
      <h1 className="text-lg font-semibold">No access</h1>
      <p className="mt-2 text-sm text-stone-600">This function is not turned on for your login. Ask the developer.</p>
    </div>
  )
}

function DeveloperOnly() {
  const { isDeveloper } = useAccess()
  return isDeveloper ? <Developer /> : <Navigate to="/" replace />
}

function Waiting({ name }: { name: string }) {
  const qc = useQueryClient()
  return (
    <div className="pt-safe flex min-h-full items-center justify-center p-6">
      <div className="max-w-sm text-center">
        <img src="./icon.svg" alt="" className="mx-auto size-14" />
        <h1 className="mt-4 text-xl font-semibold">Hi {name.split(' ')[0]}, you’re signed up 🎉</h1>
        <p className="mt-2 text-stone-600">The developer needs to approve your login and choose what you can use. Check again after they do.</p>
        <div className="mt-6 flex justify-center gap-2">
          <Button onClick={() => qc.invalidateQueries({ queryKey: ['me'] })}>Check again</Button>
          <Button variant="secondary" onClick={() => supabase.auth.signOut()}>Sign out</Button>
        </div>
      </div>
    </div>
  )
}
