import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { Business, Profile } from '@/lib/types'

interface AuthState {
  session: Session | null
  loading: boolean
  profile: Profile | null
  business: Business | null
  profileLoading: boolean
  profileError: unknown
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  const uid = session?.user.id
  const { data, isLoading, error } = useQuery({
    queryKey: ['me', uid],
    enabled: Boolean(uid),
    queryFn: async () => {
      const { data: profile, error: pe } = await supabase.from('profiles').select('*').eq('id', uid!).maybeSingle()
      if (pe) throw pe
      if (!profile) return { profile: null, business: null }
      const { data: business, error: be } = await supabase.from('businesses').select('*').eq('id', profile.business_id).single()
      if (be) throw be
      return { profile: profile as Profile, business: business as Business }
    },
  })

  return (
    <AuthContext.Provider value={{
      session, loading,
      profile: data?.profile ?? null, business: data?.business ?? null,
      profileLoading: isLoading, profileError: error,
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth outside AuthProvider')
  return ctx
}

/** Business + profile, guaranteed present inside the signed-in app shell. */
export function useMe() {
  const { profile, business } = useAuth()
  if (!profile || !business) throw new Error('Not signed in')
  return { profile, business, bizId: business.id, uid: profile.id }
}
