// PHASE 1: only the two partners and the expense feed.
// The full café app (src/App.tsx: sales, stock, purchases...) stays in the code for later phases.
import { useAuth } from '@/hooks/useAuth'
import { isConfigured } from '@/lib/supabase'
import { Button, Spinner } from '@/components/ui'
import { NotConfigured } from '@/App'
import PinLogin from './PinLogin'
import Home from './Home'
import { signOut } from './native'

export default function PhaseOneApp() {
  const { session, loading, profile, profileLoading, profileError } = useAuth()

  if (!isConfigured) return <NotConfigured />
  if (loading) return <Spinner className="h-full items-center" />
  if (!session) return <PinLogin />
  if (profileLoading) return <Spinner className="h-full items-center" />
  if (profileError || !profile || !(profile.active || profile.role === 'developer')) {
    return (
      <div className="pt-safe mx-auto max-w-sm p-6 pt-20 text-center">
        <h1 className="text-xl font-semibold">Login not set up</h1>
        <p className="mt-2 text-sm text-stone-600">
          {profileError ? String((profileError as Error).message ?? profileError)
            : 'This login works but is not approved yet. Run supabase/migrations/006_phase1_expenses.sql in the Supabase SQL editor once more.'}
        </p>
        <Button className="mt-6" variant="secondary" onClick={() => signOut()}>Sign out</Button>
      </div>
    )
  }
  return <Home />
}
