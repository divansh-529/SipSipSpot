// Free backup: exports every table to JSON and downloads every bill/receipt file.
// Uses a normal partner login, so it sees exactly what the app sees.
//
//   npm run backup
// (asks for URL, anon key, email, password; or set SUPABASE_URL, SUPABASE_ANON_KEY, BACKUP_EMAIL, BACKUP_PASSWORD)
//
// Output: backups/<date-time>/  with one .json per table and a files/ folder.
// Keep a copy somewhere safe (Google Drive / pen drive). Weekly is a good habit.
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline/promises'
import { createClient } from '@supabase/supabase-js'

const TABLES = [
  'businesses', 'profiles', 'payment_methods', 'expense_categories', 'sales', 'expenses', 'suppliers',
  'inventory_items', 'purchases', 'purchase_items', 'supplier_payments', 'stock_movements',
  'partner_transactions', 'documents', 'audit_logs',
]

const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
const ask = async (env, q) => process.env[env] || (await rl.question(q)).trim()
const url = await ask('SUPABASE_URL', 'Supabase project URL: ')
const key = await ask('SUPABASE_ANON_KEY', 'Anon public key: ')
const email = await ask('BACKUP_EMAIL', 'Partner email: ')
const password = await ask('BACKUP_PASSWORD', 'Password: ')
rl.close()

const sb = createClient(url, key, { auth: { persistSession: false } })
const { error: loginErr } = await sb.auth.signInWithPassword({ email, password })
if (loginErr) { console.error('Login failed:', loginErr.message); process.exit(1) }

const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
const dir = path.join('backups', stamp)
fs.mkdirSync(path.join(dir, 'files'), { recursive: true })

for (const t of TABLES) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(t).select('*').range(from, from + 999)
    if (error) { console.error(`  ${t}: ${error.message}`); break }
    rows.push(...data)
    if (data.length < 1000) break
  }
  fs.writeFileSync(path.join(dir, `${t}.json`), JSON.stringify(rows, null, 1))
  console.log(`  ${t}: ${rows.length} rows`)
}

const docs = JSON.parse(fs.readFileSync(path.join(dir, 'documents.json'), 'utf8'))
let n = 0
for (const d of docs) {
  const { data, error } = await sb.storage.from('documents').download(d.storage_path)
  if (error) { console.error(`  file ${d.storage_path}: ${error.message}`); continue }
  const out = path.join(dir, 'files', d.storage_path)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, Buffer.from(await data.arrayBuffer()))
  n++
}
console.log(`  files: ${n}/${docs.length}`)
console.log(`\nBackup saved to ${path.resolve(dir)}`)
await sb.auth.signOut()
