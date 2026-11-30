import { createClient } from '@supabase/supabase-js'

// Connection settings come from the build (.env.local) or, if the app was built
// without them (e.g. a generic APK), from a one-time setup screen saved on the device.
// The anon key is designed to be public: Row Level Security protects the data.
const STORAGE_KEY = 'sss_connection'

function readSaved(): { url: string; key: string } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

// Demo mode (`npm run demo`): a local test database is served by the same dev server.
export const isDemo = import.meta.env.VITE_DEMO === '1'
/** Which demo partner this window is (?as=divansh / ?as=anurag), so two phone frames keep separate logins. */
export const demoAs = isDemo ? new URLSearchParams(window.location.search).get('as') : null

const envUrl = isDemo ? window.location.origin : import.meta.env.VITE_SUPABASE_URL
const envKey = isDemo ? 'demo' : import.meta.env.VITE_SUPABASE_ANON_KEY
const envOk = Boolean(envUrl && envKey && !envUrl.includes('YOUR-PROJECT'))
const saved = envOk ? null : readSaved()

const url = envOk ? envUrl! : saved?.url
const key = envOk ? envKey! : saved?.key

export const isConfigured = Boolean(url && key)
export const canChangeConnection = !envOk

export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing', {
  auth: {
    persistSession: true, autoRefreshToken: !isDemo, detectSessionInUrl: !isDemo,
    storageKey: demoAs ? `sss-demo-${demoAs}` : undefined,
  },
})

export const DOC_BUCKET = 'documents'

/** Checks the URL/key work, then stores them and reloads the app. */
export async function saveConnection(rawUrl: string, rawKey: string) {
  const u = rawUrl.trim().replace(/\/+$/, '')
  const k = rawKey.trim()
  if (!/^https:\/\/.+/.test(u)) throw new Error('The project URL should start with https://')
  const res = await fetch(`${u}/auth/v1/settings`, { headers: { apikey: k } }).catch(() => null)
  if (!res) throw new Error('Could not reach that URL. Check the address and your internet connection.')
  if (!res.ok) throw new Error('The project URL or anon key is not correct.')
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ url: u, key: k }))
  window.location.reload()
}

export function clearConnection() {
  localStorage.removeItem(STORAGE_KEY)
  window.location.reload()
}
