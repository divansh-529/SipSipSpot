// Phone-only features: push notifications and in-app updates.
import { useQuery } from '@tanstack/react-query'
import { Capacitor } from '@capacitor/core'
import { PushNotifications } from '@capacitor/push-notifications'
import { supabase } from '@/lib/supabase'

export const isNative = Capacitor.isNativePlatform()
export const pushAvailable = __PUSH__ && isNative
export const VERSION_CODE = __VERSION_CODE__

const TOKEN_KEY = 'sss_push_token'
const store = {
  get: (k: string) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* ignore */ } },
  del: (k: string) => { try { localStorage.removeItem(k) } catch { /* ignore */ } },
}

/** Asks for notification permission once, then registers this phone for the signed-in partner. */
export async function setupPush(onEvent: () => void): Promise<'on' | 'denied' | 'unavailable'> {
  if (!pushAvailable) return 'unavailable'
  try {
    await PushNotifications.createChannel({
      id: 'expenses', name: 'Expenses', description: 'When your partner posts an expense',
      importance: 5, visibility: 1, vibration: true,
    })
    let perm = await PushNotifications.checkPermissions()
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') perm = await PushNotifications.requestPermissions()
    if (perm.receive !== 'granted') return 'denied'

    await PushNotifications.removeAllListeners()
    await PushNotifications.addListener('registration', async t => {
      store.set(TOKEN_KEY, t.value)
      const { error } = await supabase.rpc('register_push_token', { p_token: t.value })
      if (error) console.warn('Could not save push token', error)
    })
    await PushNotifications.addListener('registrationError', e => console.warn('Push registration failed', e))
    await PushNotifications.addListener('pushNotificationReceived', () => onEvent())
    await PushNotifications.addListener('pushNotificationActionPerformed', () => onEvent())
    await PushNotifications.register()
    return 'on'
  } catch (e) {
    console.warn('Push setup failed', e)
    return 'unavailable'
  }
}

/** Before signing out: stop sending this partner's notifications to this phone. */
export async function teardownPush() {
  const token = store.get(TOKEN_KEY)
  if (!token) return
  await supabase.rpc('unregister_push_token', { p_token: token })
  store.del(TOKEN_KEY)
}

export async function signOut() {
  try { await teardownPush() } catch { /* offline: still sign out */ }
  await supabase.auth.signOut()
}

/** Asks the server to notify the other partner. Failure is fine: they still see it in the app. */
export function notifyPartner(postId: string) {
  supabase.functions.invoke('notify-expense', { body: { post_id: postId } })
    .catch(() => { /* not set up yet or offline */ })
}

export interface Release { version_code: number; version_name: string; apk_url: string; notes: string | null; created_at: string }

/** Newest APK published by the GitHub build, if it is newer than this one. */
export function useUpdate() {
  return useQuery({
    queryKey: ['p1', 'release'],
    enabled: isNative && VERSION_CODE > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('app_releases').select('*')
        .order('version_code', { ascending: false }).limit(1).maybeSingle()
      if (error) throw error
      const r = data as Release | null
      return r && r.version_code > VERSION_CODE ? r : null
    },
    staleTime: 10 * 60_000,
    refetchInterval: 60 * 60_000,
  })
}

export const dismissedUpdate = {
  get: () => Number(store.get('sss_update_dismissed') ?? 0),
  set: (code: number) => store.set('sss_update_dismissed', String(code)),
}

/** Opens the APK link in the phone's browser, which downloads it; tapping the download installs it. */
export function downloadUpdate(r: Release) {
  window.location.href = r.apk_url
}

/** Last time this phone looked at the feed, for "NEW" badges. */
export const lastSeen = {
  get: (uid: string) => store.get(`sss_seen_${uid}`),
  set: (uid: string, iso: string) => store.set(`sss_seen_${uid}`, iso),
}

export const draftStore = {
  get: (uid: string) => store.get(`sss_draft_${uid}`),
  set: (uid: string, v: string) => store.set(`sss_draft_${uid}`, v),
  del: (uid: string) => store.del(`sss_draft_${uid}`),
}
