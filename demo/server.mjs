// Sip Sip Spot DEMO: runs the whole app on this PC with a local test database.
//   npm run demo   ->  opens the Test lab at http://localhost:5180/demo.html
//
// The database is PGlite (real Postgres compiled to WebAssembly) running the project's
// real migrations, with Row Level Security enforced. A small stand-in for the Supabase
// APIs (REST, login, file storage) is served from the same port as the app.
// Data is kept in demo/.data between runs. Nothing here touches the real Supabase project.
import fs from 'node:fs'
import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { exec } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { createServer } from 'vite'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = path.join(ROOT, 'demo', '.data')
const PORT = Number(process.env.PORT || 5180)
const PASSWORD = 'demo1234'
const BASE_USERS = {
  'developer@demo.cafe': { id: '33333333-3333-4333-8333-333333333333', name: 'Developer', password: PASSWORD },
  'divansh@demo.cafe': { id: '11111111-1111-4111-8111-111111111111', name: 'Divansh', password: PASSWORD },
  'anurag@demo.cafe': { id: '22222222-2222-4222-8222-222222222222', name: 'Anurag', password: PASSWORD },
}
const DIVANSH = BASE_USERS['divansh@demo.cafe'].id, ANURAG = BASE_USERS['anurag@demo.cafe'].id
const ALL_PERMS = `array['sales','expenses','purchases','inventory','partners','documents','reports','activity','settings']`
// Logins (incl. ones created with "Create account") are kept in demo/.data/users.json
const USERS_FILE = path.join(DATA, 'users.json')
let USERS = { ...BASE_USERS }
try { USERS = { ...BASE_USERS, ...JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')) } } catch { /* first run */ }
const saveUsers = () => fs.writeFileSync(USERS_FILE, JSON.stringify(USERS, null, 1))

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------
fs.mkdirSync(DATA, { recursive: true })
const db = new PGlite(path.join(DATA, 'pg'))
const files = new Map() // uploaded bills: kept on disk under demo/.data/files
const FILES_DIR = path.join(DATA, 'files')

const STUBS = `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
create schema auth; grant usage on schema auth to anon, authenticated;
create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;
create schema storage; grant usage on schema storage to authenticated;
create table storage.buckets(id text primary key, name text, public bool, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text);
grant select, insert on storage.objects to authenticated;
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql as $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
grant execute on function storage.foldername(text) to authenticated;
`
const sql = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8').replace('create extension if not exists pgcrypto;', '')

async function freshDatabase() {
  await db.exec(`drop schema if exists public cascade; drop schema if exists auth cascade; drop schema if exists storage cascade; create schema public;`)
  await db.exec(STUBS)
  for (const f of ['migrations/001_schema.sql', 'migrations/002_triggers.sql', 'migrations/003_security.sql', 'migrations/004_functions.sql', 'migrations/005_access.sql', 'migrations/006_phase1_expenses.sql', 'migrations/007_table_grants.sql', 'migrations/008_expense_date_qty.sql', 'migrations/009_staff.sql', 'migrations/010_investments.sql', 'migrations/011_investment_part_payments.sql', 'migrations/012_bills_and_monthly_total.sql', 'migrations/013_daily_sales.sql', 'seed.sql']) await db.exec(sql(f))
  USERS = { ...BASE_USERS }
  saveUsers()
  for (const [email, u] of Object.entries(USERS))
    await db.query(`insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,$3)`, [u.id, email, { full_name: u.name }])
  await db.query(`select make_developer('developer@demo.cafe')`)
  // Partners are approved but start with NO functions: the developer turns them on one by one
  await db.query(`update profiles set active = true where id in ($1, $2)`, [DIVANSH, ANURAG])
  fs.rmSync(FILES_DIR, { recursive: true, force: true })
  files.clear()
}

async function isInitialised() {
  // rebuilt automatically when the demo database is older than the current migrations
  const r = await db.query(`select exists (select 1 from information_schema.columns
                             where table_schema = 'public' and table_name = 'profiles' and column_name = 'permissions')
                             and exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'expense_posts')
                             and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'expense_posts' and column_name = 'expense_date')
                             and exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'staff')
                             and exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'investments')
                             and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'investments' and column_name = 'parent_id')
                             and exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'bill_types')
                             and exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'daily_sales') as ok`)
  return r.rows[0].ok
}

// ---------------------------------------------------------------------------
// Sample data: two weeks of realistic café activity
// ---------------------------------------------------------------------------
function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296) }
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d) }
const money = v => (Math.round(v * 100) / 100).toFixed(2)

async function loadSample() {
  const r = rng(42)
  // temporarily allow everything so the sample can be written as the partners, then restore their access
  const before = (await db.query(`select id, permissions from profiles where id in ($1,$2)`, [DIVANSH, ANURAG])).rows
  await db.query(`update profiles set permissions = ${ALL_PERMS} where id in ($1,$2)`, [DIVANSH, ANURAG])
  try { await writeSample(r) } finally {
    for (const b of before) await db.query(`update profiles set permissions = $2 where id = $1`, [b.id, b.permissions])
  }
}

async function writeSample(r) {
  await asUser(DIVANSH, async tx => {
    const one = async (q, p) => (await tx.query(q, p)).rows[0]
    const biz = (await one(`select id from businesses limit 1`)).id
    await tx.query(`update businesses set opening_cash = 5000, opening_date = $1 where id = $2`, [daysAgo(14), biz])
    const pm = Object.fromEntries((await tx.query(`select name, id from payment_methods`)).rows.map(x => [x.name, x.id]))
    const cat = Object.fromEntries((await tx.query(`select name, id from expense_categories`)).rows.map(x => [x.name, x.id]))

    // partners put in capital
    for (const [who, amt] of [[DIVANSH, 150000], [ANURAG, 150000]])
      await tx.query(`insert into partner_transactions(business_id, partner_id, txn_date, type, amount, payment_method_id, notes) values ($1,$2,$3,'capital',$4,$5,'Initial investment')`, [biz, who, daysAgo(14), amt, pm['Bank transfer']])

    // suppliers & items
    const sup = {}
    for (const [name, phone] of [['Amul Dairy Distributor', '9876500001'], ['Blue Tokai Wholesale', '9876500002'], ['PackRight Supplies', '9876500003'], ['City Bakery', '9876500004']])
      sup[name] = (await one(`insert into suppliers(business_id, name, phone) values ($1,$2,$3) returning id`, [biz, name, phone])).id
    const item = {}
    for (const [name, unit, min, category, s] of [
      ['Milk', 'l', 15, 'Dairy', 'Amul Dairy Distributor'], ['Coffee beans', 'kg', 2, 'Coffee', 'Blue Tokai Wholesale'],
      ['Sugar', 'kg', 3, 'Dry goods', 'PackRight Supplies'], ['Paper cups', 'pcs', 300, 'Packaging', 'PackRight Supplies'],
      ['Bread loaf', 'pcs', 6, 'Bakery', 'City Bakery'], ['Paneer', 'kg', 1, 'Dairy', 'Amul Dairy Distributor'],
    ]) item[name] = (await one(`insert into inventory_items(business_id, name, base_unit, min_stock, category, supplier_id) values ($1,$2,$3,$4,$5,$6) returning id`, [biz, name, unit, min, category, sup[s]])).id

    const purchase = async (day, supplier, lines, paid, method = 'UPI', invoice = null) => {
      await tx.query(`select create_purchase($1)`, [JSON.stringify({
        supplier_id: sup[supplier], invoice_no: invoice, purchase_date: daysAgo(day), charges: '0',
        items: lines.map(([n, q, u, rate]) => ({ inventory_item_id: item[n], quantity: String(q), unit: u, unit_rate: String(rate) })),
        payment: paid > 0 ? { amount: money(paid), payment_method_id: pm[method], paid_by: DIVANSH } : null,
      })])
    }
    await purchase(14, 'Amul Dairy Distributor', [['Milk', 80, 'l', 56], ['Paneer', 3, 'kg', 380]], 5620, 'UPI', 'AD-1021')
    await purchase(14, 'Blue Tokai Wholesale', [['Coffee beans', 5, 'kg', 950]], 4750, 'Bank transfer', 'BT-554')
    await purchase(13, 'PackRight Supplies', [['Paper cups', 1500, 'pcs', 2.4], ['Sugar', 10, 'kg', 46]], 2000, 'Cash', 'PR-88')
    await purchase(12, 'City Bakery', [['Bread loaf', 30, 'pcs', 40]], 1200, 'Cash')
    await purchase(7, 'Amul Dairy Distributor', [['Milk', 60, 'l', 56]], 0, 'UPI', 'AD-1087')            // on credit
    await purchase(5, 'City Bakery', [['Bread loaf', 30, 'pcs', 40]], 1200, 'Cash')
    await purchase(3, 'Blue Tokai Wholesale', [['Coffee beans', 3, 'kg', 950]], 1500, 'UPI', 'BT-571')    // part paid

    // daily sales + stock usage
    for (let d = 13; d >= 0; d--) {
      const weekend = [0, 6].includes(new Date(daysAgo(d)).getDay())
      const gross = Math.round((weekend ? 9000 : 5500) + r() * 3000)
      const discount = Math.round(r() * 250), refund = r() < 0.15 ? Math.round(r() * 300) : 0
      const net = gross - discount - refund
      const cash = Math.round(net * (0.25 + r() * 0.15)), card = Math.round(net * r() * 0.1)
      const payments = [{ method_id: pm.Cash, amount: money(cash) }, { method_id: pm.UPI, amount: money(net - cash - card) }]
      if (card) payments.push({ method_id: pm.Card, amount: money(card) })
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [d % 3 === 0 ? ANURAG : DIVANSH])
      await tx.query(`insert into sales(business_id, sale_date, gross, discount, refund, order_count, channel, payments, recorded_by) values ($1,$2,$3,$4,$5,$6,'mixed',$7,$8)`,
        [biz, daysAgo(d), gross, discount, refund, Math.round(gross / 75), JSON.stringify(payments), d % 3 === 0 ? ANURAG : DIVANSH])
      const use = async (n, q, u, type = 'usage', reason = null) =>
        tx.query(`insert into stock_movements(business_id, inventory_item_id, movement_date, type, quantity, unit, reason) values ($1,$2,$3,$4,$5,$6,$7)`, [biz, item[n], daysAgo(d), type, q, u, reason])
      await use('Milk', (8 + r() * 3).toFixed(1), 'l')
      await use('Coffee beans', Math.round(380 + r() * 200), 'g')
      await use('Sugar', Math.round(250 + r() * 150), 'g')
      await use('Paper cups', Math.round(70 + r() * 40), 'pcs')
      await use('Bread loaf', Math.round(3 + r() * 2), 'pcs')
      if (d % 4 === 1) await use('Milk', '1.5', 'l', 'wastage', 'Spoiled overnight')
    }
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [DIVANSH])

    // expenses
    const exp = async (d, title, c, amt, method, by, from = 'business', vendor = null) =>
      tx.query(`insert into expenses(business_id, expense_date, title, category_id, amount, payment_method_id, paid_by, paid_from, vendor) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [biz, daysAgo(d), title, cat[c], amt, pm[method], by, from, vendor])
    await exp(14, 'Shop rent (this month)', 'Rent', 25000, 'Bank transfer', DIVANSH)
    await exp(13, 'Gas cylinder', 'Utilities', 1850, 'Cash', ANURAG)
    await exp(12, 'Vegetables', 'Vegetables', 640, 'Cash', ANURAG, 'business', 'Local mandi')
    await exp(10, 'Instagram promotion', 'Marketing', 1500, 'UPI', DIVANSH, 'partner_personal')
    await exp(9, 'Cleaning supplies', 'Cleaning', 420, 'Cash', ANURAG)
    await exp(8, 'Vegetables', 'Vegetables', 710, 'Cash', ANURAG, 'business', 'Local mandi')
    await exp(7, 'Staff salary – Ravi (half month)', 'Salaries', 7000, 'UPI', DIVANSH)
    await exp(6, 'Coffee machine service', 'Maintenance', 2200, 'UPI', ANURAG, 'partner_personal', 'Brewtech Services')
    await exp(4, 'Vegetables', 'Vegetables', 590, 'Cash', ANURAG, 'business', 'Local mandi')
    await exp(2, 'Electricity bill', 'Utilities', 3480, 'UPI', DIVANSH)
    await exp(1, 'Auto fare for supplies', 'Transport', 180, 'Cash', ANURAG)

    // a reimbursement and a withdrawal
    await tx.query(`insert into partner_transactions(business_id, partner_id, txn_date, type, amount, payment_method_id, notes) values ($1,$2,$3,'reimbursement',1500,$4,'Instagram promo paid back')`, [biz, DIVANSH, daysAgo(5), pm.UPI])
    await tx.query(`insert into partner_transactions(business_id, partner_id, txn_date, type, amount, payment_method_id, notes) values ($1,$2,$3,'withdrawal',3000,$4,'Personal drawing')`, [biz, ANURAG, daysAgo(2), pm.Cash])

    // one corrected sale + one voided expense, so the activity log has examples
    const s = await one(`select id from sales where sale_date = $1 limit 1`, [daysAgo(3)])
    await tx.query(`update sales set order_count = order_count + 4, edit_reason = 'Forgot 4 takeaway orders' where id = $1`, [s.id])
    await exp(0, 'Vegetables', 'Vegetables', 590, 'Cash', ANURAG, 'business', 'Local mandi')
    await tx.query(`update expenses set status='void', void_reason='Entered twice by mistake' where expense_date = $1 and title='Vegetables'`, [daysAgo(0)])
  })
}

// ---------------------------------------------------------------------------
// Supabase stand-in (PostgREST subset, auth, storage)
// ---------------------------------------------------------------------------
let queue = Promise.resolve()
const serial = fn => (queue = queue.then(fn, fn))

const tokenFor = uid => {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: uid, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 * 24 * 30, aud: 'authenticated' })}.demo`
}
const uidFrom = req => {
  try { return JSON.parse(Buffer.from((req.headers.authorization || '').split(' ')[1].split('.')[1], 'base64url').toString()).sub } catch { return null }
}
const ident = s => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw Object.assign(new Error('bad identifier ' + s), { code: '42601' }); return `"${s}"` }
// Lists of plain values (e.g. ['sales','expenses']) go to Postgres as arrays; objects/lists of objects as JSON
const jsonParam = v => (Array.isArray(v) && v.every(x => x === null || typeof x !== 'object') ? v
  : v !== null && typeof v === 'object' ? JSON.stringify(v) : v)

async function asUser(uid, fn) {
  return db.transaction(async tx => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid || ''])
    await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`)
    return fn(tx)
  })
}

function where(params, vals) {
  const conds = []
  for (const [k, v] of params) {
    if (['select', 'order', 'limit', 'offset', 'columns'].includes(k)) continue
    const m = /^(eq|neq|gte|lte|gt|lt|in|is)\.(.*)$/s.exec(v)
    if (!m) continue
    const [, op, raw] = m
    if (op === 'in') { vals.push(raw.replace(/^\(|\)$/g, '').split(',').map(s => s.replace(/^"|"$/g, ''))); conds.push(`${ident(k)}::text = any($${vals.length})`) }
    else if (op === 'is') conds.push(`${ident(k)} is ${raw === 'null' ? 'null' : raw === 'true' ? 'true' : 'false'}`)
    else { vals.push(raw); conds.push(`${ident(k)}::text ${{ eq: '=', neq: '<>', gte: '>=', lte: '<=', gt: '>', lt: '<' }[op]} $${vals.length}`) }
  }
  return conds.length ? ' where ' + conds.join(' and ') : ''
}

async function rest(req, url, body) {
  const uid = uidFrom(req)
  const parts = url.pathname.replace('/rest/v1/', '').split('/')
  const single = (req.headers.accept || '').includes('pgrst.object')
  const returning = (req.headers.prefer || '').includes('return=representation')

  if (parts[0] === 'rpc') {
    const args = body ? JSON.parse(body) : {}
    const keys = Object.keys(args)
    const call = `public.${ident(parts[1])}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(', ')})`
    return asUser(uid, async tx => {
      const setof = (await tx.query(`select proretset from pg_proc where proname = $1`, [parts[1]])).rows[0]?.proretset
      const r = setof ? await tx.query(`select coalesce(json_agg(t), '[]') j from (select * from ${call}) t`, keys.map(k => jsonParam(args[k])))
        : await tx.query(`select to_json(${call}) j`, keys.map(k => jsonParam(args[k])))
      return [200, r.rows[0].j]
    })
  }
  const table = ident(parts[0])
  const params = [...url.searchParams.entries()]
  const vals = []
  if (req.method === 'GET') {
    const sel = url.searchParams.get('select') || '*'
    let q = `select ${sel === '*' ? '*' : sel.split(',').map(c => ident(c.trim())).join(', ')} from public.${table}${where(params, vals)}`
    const order = url.searchParams.get('order')
    if (order) q += ' order by ' + order.split(',').map(o => { const [c, d] = o.split('.'); return `${ident(c)} ${d === 'desc' ? 'desc' : 'asc'}` }).join(', ')
    if (url.searchParams.get('limit')) q += ` limit ${Number(url.searchParams.get('limit'))}`
    if (url.searchParams.get('offset')) q += ` offset ${Number(url.searchParams.get('offset'))}`
    return asUser(uid, async tx => {
      const rows = (await tx.query(`select coalesce(json_agg(t), '[]') j from (${q}) t`, vals)).rows[0].j
      if (single) return rows.length === 1 ? [200, rows[0]] : [406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: '', hint: null }]
      return [200, rows]
    })
  }
  if (req.method === 'POST') {
    const data = JSON.parse(body)
    return asUser(uid, async tx => {
      const out = []
      for (const row of Array.isArray(data) ? data : [data]) {
        const keys = Object.keys(row)
        const r = await tx.query(`with ins as (insert into public.${table} (${keys.map(ident).join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')}) returning *) select row_to_json(ins) j from ins`, keys.map(k => jsonParam(row[k])))
        out.push(r.rows[0].j)
      }
      return returning ? [201, single ? out[0] : out] : [201, null]
    })
  }
  if (req.method === 'PATCH') {
    const row = JSON.parse(body)
    const keys = Object.keys(row)
    keys.forEach(k => vals.push(jsonParam(row[k])))
    const w = where(params, vals)
    return asUser(uid, async tx => {
      const r = await tx.query(`with up as (update public.${table} set ${keys.map((k, i) => `${ident(k)} = $${i + 1}`).join(', ')}${w} returning *) select coalesce(json_agg(up), '[]') j from up`, vals)
      return returning ? [200, single ? r.rows[0].j[0] : r.rows[0].j] : [204, null]
    })
  }
  if (req.method === 'DELETE') {
    const w = where(params, vals)
    return asUser(uid, async tx => { await tx.query(`delete from public.${table}${w}`, vals); return [204, null] })
  }
  return [405, { message: 'Method not allowed' }]
}

const filePath = p => path.join(FILES_DIR, p.replace(/\.\./g, '_'))
async function storage(req, url, raw) {
  const uid = uidFrom(req)
  let m
  const visible = (bucket, p) => asUser(uid, async tx => (await tx.query(`select 1 from storage.objects where bucket_id=$1 and name=$2`, [bucket, p])).rows.length > 0)
  if (req.method === 'POST' && (m = /^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/.exec(url.pathname))) {
    const p = decodeURIComponent(m[2])
    if (!(await visible(m[1], p))) return [400, { statusCode: '404', error: 'not_found', message: 'Object not found' }]
    return [200, { signedURL: `/object/public-demo/${p}` }] // supabase-js URL-encodes it
  }
  if (req.method === 'GET' && (m = /^\/storage\/v1\/object\/public-demo\/(.+)$/.exec(url.pathname))) {
    const p = decodeURIComponent(m[1]), meta = files.get(p)
    return fs.existsSync(filePath(p)) ? [200, fs.readFileSync(filePath(p)), meta?.type] : [404, { message: 'File not found' }]
  }
  if (req.method === 'GET' && (m = /^\/storage\/v1\/object\/(?:authenticated\/)?([^/]+)\/(.+)$/.exec(url.pathname))) {
    const p = decodeURIComponent(m[2])
    return (await visible(m[1], p)) && fs.existsSync(filePath(p)) ? [200, fs.readFileSync(filePath(p)), files.get(p)?.type] : [400, { statusCode: '404', error: 'not_found', message: 'Object not found' }]
  }
  if (req.method === 'POST' && (m = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/.exec(url.pathname))) {
    const p = decodeURIComponent(m[2])
    await asUser(uid, async tx => tx.query(`insert into storage.objects(bucket_id, name) values ($1,$2)`, [m[1], p]))
    let buf = raw, type = req.headers['content-type']
    // supabase-js uploads File objects as multipart form data
    if (type?.startsWith('multipart/form-data')) {
      const boundary = '--' + type.split('boundary=')[1]
      const text = raw.toString('latin1')
      const part = text.split(boundary).find(s => s.includes('filename=') || s.includes('name=""')) ?? text.split(boundary)[1]
      const headEnd = part.indexOf('\r\n\r\n')
      type = /content-type:\s*([^\r\n]+)/i.exec(part.slice(0, headEnd))?.[1] ?? 'application/octet-stream'
      buf = Buffer.from(part.slice(headEnd + 4, part.length - 2), 'latin1')
    }
    fs.mkdirSync(path.dirname(filePath(p)), { recursive: true })
    fs.writeFileSync(filePath(p), buf)
    files.set(p, { type })
    return [200, { Key: `${m[1]}/${p}`, Id: p }]
  }
  return [404, { message: 'Unknown storage route' }]
}

async function auth(req, url, body) {
  if (url.pathname === '/auth/v1/settings') return [200, { external: {}, disable_signup: true }]
  if (url.pathname === '/auth/v1/token') {
    const { email, password } = JSON.parse(body || '{}')
    const u = USERS[email?.toLowerCase?.()]
    if (!u || password !== u.password) return [400, { error: 'invalid_grant', error_description: 'Invalid login credentials', code: 'invalid_credentials', msg: 'Invalid login credentials' }]
    const user = { id: u.id, email, aud: 'authenticated', role: 'authenticated', user_metadata: { full_name: u.name }, app_metadata: {}, created_at: new Date().toISOString() }
    return [200, { access_token: tokenFor(u.id), token_type: 'bearer', expires_in: 2592000, expires_at: Math.floor(Date.now() / 1000) + 2592000, refresh_token: 'demo-' + u.id, user }]
  }
  if (url.pathname === '/auth/v1/signup') {
    const { email: rawEmail, password, data } = JSON.parse(body || '{}')
    const email = String(rawEmail || '').trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return [400, { code: 'validation_failed', msg: 'Enter a valid email', message: 'Enter a valid email' }]
    if (!password || password.length < 8) return [422, { code: 'weak_password', msg: 'Password should be at least 8 characters', message: 'Password should be at least 8 characters' }]
    if (USERS[email]) return [422, { code: 'user_already_exists', msg: 'This email already has a login. Sign in instead.', message: 'This email already has a login. Sign in instead.' }]
    const id = crypto.randomUUID()
    const name = String(data?.full_name || '').trim() || email.split('@')[0]
    await db.query(`insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,$3)`, [id, email, { full_name: name }])
    USERS[email] = { id, name, password }
    saveUsers()
    const user = { id, email, aud: 'authenticated', role: 'authenticated', user_metadata: { full_name: name }, app_metadata: {}, created_at: new Date().toISOString() }
    return [200, { access_token: tokenFor(id), token_type: 'bearer', expires_in: 2592000, expires_at: Math.floor(Date.now() / 1000) + 2592000, refresh_token: 'demo-' + id, user }]
  }
  if (url.pathname === '/auth/v1/user') {
    const uid = uidFrom(req)
    if (req.method === 'PUT') return [200, { id: uid }] // password change: accepted, ignored in demo
    const e = Object.entries(USERS).find(([, u]) => u.id === uid)
    return e ? [200, { id: uid, email: e[0], aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {} }] : [401, { message: 'Not signed in' }]
  }
  if (url.pathname === '/auth/v1/logout') return [204, null]
  if (url.pathname === '/auth/v1/recover') return [200, {}]
  return [404, { message: 'Unknown auth route ' + url.pathname }]
}

function lanUrls() {
  return Object.values(os.networkInterfaces()).flat()
    .filter(i => i && i.family === 'IPv4' && !i.internal)
    .map(i => `http://${i.address}:${PORT}/`)
}

async function demoApi(req, url) {
  if (url.pathname === '/demo-api/info') {
    const r = await db.query(`select (select count(*) from sales)::int sales, (select count(*) from expenses)::int expenses,
      (select count(*) from purchases)::int purchases, (select count(*) from audit_logs)::int activity`)
    return [200, { lan: lanUrls(), counts: r.rows[0], password: PASSWORD, users: Object.entries(BASE_USERS).map(([email, u]) => ({ email, name: u.name })) }]
  }
  if (url.pathname === '/demo-api/reset' && req.method === 'POST') {
    await freshDatabase()
    if (url.searchParams.get('sample') === '1') await loadSample()
    return [200, { ok: true }]
  }
  return [404, { message: 'Unknown demo route' }]
}

function handle(req, res, next) {
  const url = new URL(req.url, 'http://x')
  const route = url.pathname.startsWith('/rest/v1/') ? rest : url.pathname.startsWith('/storage/v1/') ? storage
    : url.pathname.startsWith('/auth/v1/') ? auth : url.pathname.startsWith('/demo-api/') ? demoApi : null
  if (!route) return next()
  const chunks = []
  req.on('data', c => chunks.push(c))
  req.on('end', () => serial(async () => {
    const raw = Buffer.concat(chunks)
    let out
    try {
      out = await route(req, url, route === storage ? raw : raw.toString())
    } catch (e) {
      out = [400, { code: e.code ?? 'XX000', message: e.message, details: e.detail ?? null, hint: null }]
    }
    const [status, data, type] = out
    if (data === null) { res.writeHead(status); return res.end() }
    if (Buffer.isBuffer(data)) { res.writeHead(status, { 'Content-Type': type || 'application/octet-stream' }); return res.end(data) }
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(data))
  }))
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
if (!(await isInitialised())) {
  console.log('First run: creating the demo database with sample data…')
  await freshDatabase()
  await loadSample()
}

process.env.VITE_DEMO = '1' // turns on demo mode inside the app (see src/lib/supabase.ts)
const server = await createServer({
  root: ROOT,
  configFile: path.join(ROOT, 'vite.config.ts'),
  server: { port: PORT, strictPort: true, host: true },
  plugins: [{ name: 'sss-demo-backend', configureServer(s) { s.middlewares.use(handle) } }],
})
await server.listen()
const local = `http://localhost:${PORT}/demo.html`
console.log(`\n  ☕ Sip Sip Spot demo is running\n`)
console.log(`  Test lab (PC):   ${local}`)
for (const u of lanUrls()) console.log(`  On your phone:   ${u}   (same Wi-Fi)`)
console.log(`\n  Logins: developer@demo.cafe, divansh@demo.cafe, anurag@demo.cafe  (password ${PASSWORD})`)
console.log('  Press Ctrl+C to stop.\n')
if (!process.env.NO_OPEN) exec(process.platform === 'win32' ? `start "" "${local}"` : `open "${local}"`)
