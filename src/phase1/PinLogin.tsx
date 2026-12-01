import { useEffect, useState } from 'react'
import { ArrowLeft, Delete, Loader2 } from 'lucide-react'
import { isDemo, supabase } from '@/lib/supabase'
import { errorMessage } from '@/lib/errors'
import { cn } from '@/components/ui'
import { PARTNERS, pinPassword, type Partner } from './data'

export default function PinLogin() {
  const [who, setWho] = useState<Partner | null>(null)
  return (
    <div className="pt-safe pb-safe flex min-h-full flex-col items-center justify-center p-6">
      <img src="./icon.svg" alt="" className="size-16" />
      <h1 className="mt-3 text-2xl font-semibold text-brand-800">Sip Sip Spot</h1>
      {who ? <PinPad who={who} onBack={() => setWho(null)} /> : (
        <>
          <p className="mb-6 mt-1 text-stone-500">Who’s this?</p>
          <div className="grid w-full max-w-xs gap-3">
            {PARTNERS.map(p => (
              <button key={p.key} onClick={() => setWho(p)}
                className="flex items-center gap-4 rounded-2xl border border-stone-200 bg-white px-5 py-4 text-left shadow-sm active:bg-stone-50">
                <span className={cn('flex size-12 items-center justify-center rounded-full text-xl font-semibold text-white', p.color)}>
                  {p.name[0]}
                </span>
                <span className="text-lg font-semibold text-stone-800">{p.name}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function PinPad({ who, onBack }: { who: Partner; onBack: () => void }) {
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function signIn(p: string) {
    setBusy(true); setError('')
    const { error: e } = await supabase.auth.signInWithPassword({
      email: isDemo ? who.demoEmail : who.email, password: pinPassword(p),
    })
    if (e) {
      setError(/invalid login/i.test(e.message) ? 'Wrong PIN, try again' : errorMessage(e))
      setPin(''); setBusy(false)
      navigator.vibrate?.(200)
    }
    // on success the app switches screens by itself
  }

  const press = (d: string) => {
    if (busy || pin.length >= 4) return
    setError('')
    const next = pin + d
    setPin(next)
    if (next.length === 4) signIn(next)
  }
  const back = () => !busy && setPin(p => p.slice(0, -1))

  // physical keyboard (web)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') back()
      else if (e.key === 'Escape') onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="mt-6 flex w-full max-w-xs flex-col items-center">
      <p className="text-stone-600">Hi <b>{who.name}</b>, enter your PIN</p>
      <div className="my-6 flex h-6 items-center gap-4" aria-label={`${pin.length} of 4 digits entered`}>
        {busy ? <Loader2 className="size-6 animate-spin text-brand-600" /> : [0, 1, 2, 3].map(i => (
          <span key={i} className={cn('size-4 rounded-full border-2 border-brand-600', i < pin.length && 'bg-brand-600')} />
        ))}
      </div>
      <p className={cn('mb-4 h-5 text-sm text-red-600', !error && 'invisible')} role="alert">{error || '.'}</p>
      <div className="grid w-full grid-cols-3 gap-3">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <Key key={d} onClick={() => press(d)}>{d}</Key>)}
        <Key onClick={onBack} aria-label="Back"><ArrowLeft className="size-6" /></Key>
        <Key onClick={() => press('0')}>0</Key>
        <Key onClick={back} aria-label="Delete digit"><Delete className="size-6" /></Key>
      </div>
      {isDemo && <p className="mt-4 text-xs text-amber-700">Demo: any 4 digits work</p>}
    </div>
  )
}

function Key({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest}
      className="flex h-16 items-center justify-center rounded-2xl bg-white text-2xl font-semibold text-stone-800 shadow-sm ring-1 ring-stone-200 active:bg-brand-50">
      {children}
    </button>
  )
}
