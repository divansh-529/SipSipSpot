import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { demoAs, isDemo, supabase } from '@/lib/supabase'
import { errorMessage } from '@/lib/errors'
import { Button, Field, Input } from '@/components/ui'

const DEMO_USERS = [
  { key: 'developer', name: 'Developer', email: 'developer@demo.cafe' },
  { key: 'divansh', name: 'Divansh', email: 'divansh@demo.cafe' },
  { key: 'anurag', name: 'Anurag', email: 'anurag@demo.cafe' },
]
const DEMO_PASSWORD = 'demo1234'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'login' | 'signup' | 'reset'>('login')
  const [name, setName] = useState('')

  async function demoSignIn(userEmail: string) {
    setBusy(true)
    const { error } = await supabase.auth.signInWithPassword({ email: userEmail, password: DEMO_PASSWORD })
    if (error) toast.error(errorMessage(error))
    setBusy(false)
  }
  // Test lab phone frames open with ?as=<partner> and sign in automatically
  useEffect(() => {
    const u = DEMO_USERS.find(d => d.key === demoAs)
    if (isDemo && u) demoSignIn(u.email)
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw error
      } else if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(), password, options: { data: { full_name: name.trim() } },
        })
        if (error) throw error
        if (!data.session) {
          toast.success('Account created. Open the confirmation email, then sign in.')
          setMode('login')
        }
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: import.meta.env.VITE_SITE_URL || window.location.origin })
        if (error) throw error
        toast.success('Password reset link sent. Check your email.')
        setMode('login')
      }
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="pt-safe flex min-h-full items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-3xl border border-stone-200 bg-white p-6 shadow-sm">
        <img src="./icon.svg" alt="" className="mx-auto size-14" />
        <h1 className="mt-3 text-center text-2xl font-semibold text-brand-800">Sip Sip Spot</h1>
        <p className="mb-6 text-center text-sm text-stone-500">{mode === 'signup' ? 'Create your login' : 'Sign in'}</p>
        {isDemo && mode === 'login' && (
          <div className="mb-5 rounded-2xl bg-amber-50 p-3">
            <p className="mb-2 text-center text-xs font-medium text-amber-800">Demo mode: tap to sign in (password {DEMO_PASSWORD})</p>
            <div className="grid grid-cols-3 gap-2">
              {DEMO_USERS.map(u => (
                <Button key={u.key} type="button" variant="secondary" disabled={busy} onClick={() => demoSignIn(u.email)}>{u.name}</Button>
              ))}
            </div>
          </div>
        )}
        <div className="space-y-3">
          {mode === 'signup' && (
            <Field label="Your name"><Input autoComplete="name" required value={name} onChange={e => setName(e.target.value)} /></Field>
          )}
          <Field label="Email">
            <Input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} />
          </Field>
          {mode !== 'reset' && (
            <Field label="Password" hint={mode === 'signup' ? 'At least 8 characters' : undefined}>
              <Input type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} required
                minLength={mode === 'signup' ? 8 : undefined} value={password} onChange={e => setPassword(e.target.value)} />
            </Field>
          )}
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            {mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'}
          </Button>
          {mode === 'login' ? (
            <div className="flex justify-between text-sm">
              <button type="button" className="text-brand-700" onClick={() => setMode('signup')}>Create account</button>
              <button type="button" className="text-stone-500" onClick={() => setMode('reset')}>Forgot password?</button>
            </div>
          ) : (
            <button type="button" className="w-full text-center text-sm text-brand-700" onClick={() => setMode('login')}>Back to sign in</button>
          )}
        </div>
      </form>
    </div>
  )
}
