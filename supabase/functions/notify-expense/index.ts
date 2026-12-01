// Supabase Edge Function "notify-expense": sends a push notification to the other partner
// when an expense is posted. The app calls it right after posting, with { post_id }.
//
// Needs one secret (Supabase -> Edge Functions -> Secrets):
//   FCM_SERVICE_ACCOUNT = the whole JSON file from Firebase -> Project settings -> Service accounts
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

interface ServiceAccount { project_id: string; client_email: string; private_key: string }

const b64url = (data: ArrayBuffer | string) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

let cachedToken: { value: string; exp: number } | null = null

/** OAuth access token for the FCM HTTP v1 API, signed with the service account key. */
async function googleAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  if (cachedToken && cachedToken.exp - 60 > now) return cachedToken.value
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }))
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`))
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${b64url(sig)}`,
    }),
  })
  if (!res.ok) throw new Error(`Google token error ${res.status}: ${await res.text()}`)
  const t = await res.json()
  cachedToken = { value: t.access_token, exp: now + (t.expires_in ?? 3600) }
  return cachedToken.value
}

const inr = (v: number) => '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json(405, { error: 'POST only' })

  const raw = Deno.env.get('FCM_SERVICE_ACCOUNT')
  if (!raw) return json(500, { error: 'FCM_SERVICE_ACCOUNT secret is not set' })
  let sa: ServiceAccount
  try { sa = JSON.parse(raw) } catch { return json(500, { error: 'FCM_SERVICE_ACCOUNT is not valid JSON' }) }

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })

  // Who is calling? (the signed-in partner's token from the app)
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: userData, error: userErr } = await admin.auth.getUser(jwt)
  if (userErr || !userData.user) return json(401, { error: 'Not signed in' })
  const uid = userData.user.id

  let postId = ''
  try { postId = String((await req.json()).post_id ?? '') } catch { /* empty body */ }
  if (!/^[0-9a-f-]{36}$/i.test(postId)) return json(400, { error: 'post_id missing' })

  // Claim the post once, so a retry never sends the notification twice
  const { data: post } = await admin.from('expense_posts')
    .update({ notified_at: new Date().toISOString() })
    .eq('id', postId).eq('posted_by', uid).eq('status', 'active').is('notified_at', null)
    .select('*').maybeSingle()
  if (!post) return json(200, { sent: 0, note: 'already notified or not your post' })

  const [{ data: me }, { data: items }, { data: others }] = await Promise.all([
    admin.from('profiles').select('full_name').eq('id', uid).single(),
    admin.from('expense_post_items').select('*').eq('post_id', postId).order('position'),
    admin.from('profiles').select('id').eq('business_id', post.business_id).eq('active', true).neq('id', uid),
  ])
  const otherIds = (others ?? []).map(o => o.id)
  if (!otherIds.length) return json(200, { sent: 0 })
  const { data: tokens } = await admin.from('push_tokens').select('token').in('user_id', otherIds)
  if (!tokens?.length) return json(200, { sent: 0, note: 'no phones registered' })

  const name = me?.full_name?.split(' ')[0] ?? 'Partner'
  const list = (items ?? []).map(i => `${i.name}${i.qty ? ` (${i.qty})` : ''} ${inr(i.price)}`)
  // say which day, unless it was today (India time)
  const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10)
  const now = new Date()
  const day = !post.expense_date || post.expense_date === ist(now) ? ''
    : post.expense_date === ist(new Date(now.getTime() - 86400_000)) ? ' yesterday'
    : ` on ${new Date(post.expense_date + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`
  const title = `${name} spent ${inr(post.total)}${day}`
  const body = list.length <= 3 ? list.join(', ') : `${list.slice(0, 3).join(', ')} +${list.length - 3} more`

  const access = await googleAccessToken(sa)
  let sent = 0
  const dead: string[] = []
  await Promise.all(tokens.map(async ({ token }) => {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: { title, body },
          data: { post_id: postId },
          android: {
            priority: 'high',
            notification: { channel_id: 'expenses', sound: 'default', tag: postId },
          },
        },
      }),
    })
    if (res.ok) { sent++; return }
    const text = await res.text()
    if (res.status === 404 || text.includes('UNREGISTERED')) dead.push(token)
    console.error('FCM send failed', res.status, text)
  }))
  if (dead.length) await admin.from('push_tokens').delete().in('token', dead)
  return json(200, { sent, removed: dead.length })
})
