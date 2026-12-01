# Sip Sip Spot: café management app

> **Phase 1 is live: expense posting only.** Divansh and Anurag sign in with a name + 4-digit PIN and post what they bought (item names + prices). The other person gets a push notification. Each push to `main` builds a new APK, and the app shows an "Update available" popup.
> The phase-1 code is in `src/phase1/`. The full café app (sales, stock, purchases…) is still in `src/App.tsx` for later phases: switch the import in `src/main.tsx` back to bring it in.

## Phase 1 setup (one time)

**1. Create the two logins.** Supabase → **Authentication → Users → Add user → Create new user**, tick **Auto Confirm User**:
| Email | Password |
|---|---|
| `divansh@sipsipspot.app` | `pin-` + a 4-digit PIN, e.g. `pin-1234` |
| `anurag@sipsipspot.app` | `pin-` + a 4-digit PIN |

Each of you can change your PIN later from the app menu. Then go to **Authentication → Sign In / Providers** and turn off **Allow new users to sign up**.

**2. Database.** Supabase → **SQL Editor**: paste `supabase/migrations/006_phase1_expenses.sql` and **Run**. The result should list Divansh and Anurag with `active = true`.

**3. Push notifications (Firebase, free).**
1. <https://console.firebase.google.com> → **Create a project** (Analytics off).
2. Add app → **Android**, package name `com.sipsipspot.app` → **Download google-services.json** → save it as `android/app/google-services.json` and commit it.
3. Firebase **Project settings → Service accounts → Generate new private key**. A JSON file downloads.
4. Supabase → **Edge Functions → Secrets** → add `FCM_SERVICE_ACCOUNT`, and paste the *whole* content of that JSON file as the value. Then delete the downloaded file.
5. Supabase → **Edge Functions → Deploy a new function → Via editor**, name it `notify-expense`, paste `supabase/functions/notify-expense/index.ts`, **Deploy**. In the function's **Details**, turn **Verify JWT** off (the function checks the login itself).

**4. Update popup.** Supabase → **Project Settings → API Keys** → copy the **secret** key (or the legacy `service_role` key). GitHub → **Settings → Secrets and variables → Actions** → new secret `SUPABASE_SERVICE_ROLE_KEY`. Never put this key in the app or in a file.

**5. Install.** Push to `main` (or run **Actions → Build Android APK**). Install that first APK by hand from the run's *Artifacts*. After that, every push builds a new version and both phones show **Update available**. The commit message is shown as the "what's new" text.

A private app for the two partners (Divansh and Anurag) to record sales, expenses, purchases, stock, bills and partner money. It works in a phone browser, can be installed as a web app (PWA), and also ships as an Android APK. It costs ₹0 to run.

| Part | Uses | Cost |
|---|---|---|
| App | React + Vite + Tailwind | free |
| Database, login, bill storage | Supabase free plan (500 MB database, 1 GB files) | free |
| Web link (optional) | Vercel Hobby | free |
| Android app | Capacitor, installed directly from the APK file (no Play Store) | free |

---

## 0. Try it first: demo with a phone test screen (no setup)
```bash
npm install
npm run demo
```
This opens the **Test lab** at <http://localhost:5180/demo.html>:
- Phone frames run the real app side by side: **Developer**, **Divansh** and **Anurag** (choose which to show).
- Divansh and Anurag start with **no functions**. On the Developer phone, open **Developer** and switch functions on, then press ↻ Refresh.
- A phone-size picker (small Android, iPhone, Pixel, tablet).
- **Reset demo** puts back two weeks of example café data (partners go back to no functions).
- **On your real phone:** connect it to the same Wi-Fi and open the address printed in the terminal (e.g. `http://192.168.x.x:5180`). If Windows Firewall asks, allow Node.js on *Private networks*.
- Demo logins: `developer@demo.cafe`, `divansh@demo.cafe`, `anurag@demo.cafe`, password `demo1234`. **Create account** also works in the demo.

The demo uses a local test database (real Postgres running in WebAssembly, with the same migrations and security rules) stored in `demo/.data`. It never touches your real Supabase project. Press Ctrl+C to stop; your demo data is kept for next time.

---

## 1. One-time setup (about 15 minutes)

### a) Create the database
1. Sign up at <https://supabase.com> (free), click **New project**, choose region **Mumbai (ap-south-1)** and set a database password (store it safely).
2. Open **SQL Editor → New query**, then paste and **Run** each file in this order:
   1. `supabase/migrations/001_schema.sql`
   2. `supabase/migrations/002_triggers.sql`
   3. `supabase/migrations/003_security.sql`
   4. `supabase/migrations/004_functions.sql`
   5. `supabase/migrations/005_access.sql` (developer ID + per-user functions)
   6. `supabase/seed.sql` (creates the café, payment methods and expense categories)
3. **Project Settings → API**: copy the **Project URL** and the **anon public** key.

### b) Developer ID and access
Every login starts with **no functions**. The **developer** login decides who can use what.
1. Open the app and tap **Create account** with your developer email (for example a separate email used only for this).
2. In Supabase **SQL Editor**, run this once:
   ```sql
   select public.make_developer('your-developer@email.com');
   ```
3. Partners (and later staff) tap **Create account** in the app. They see *“Waiting for approval”*.
4. Sign in as the developer → **Developer** → tick *Allow this login*, tick the functions (Sales, Expenses, …) → **Save access**.

Access is enforced by the database itself: a login without “Sales” cannot read or change sales even outside the app.
If you don't want strangers to be able to create (useless) accounts, turn off "Allow new users to sign up" in **Authentication → Sign In / Providers** after everyone has signed up, and add future users from **Authentication → Users → Add user**.

### c) Connect the app
- **Android app or web link:** open the app. It asks for the Project URL and anon key once per device.
- **Or bake them in:** copy `.env.example` to `.env.local` and paste both values. Builds made after that won't ask.

> The anon key is safe to put in the app. Every table has Row Level Security: only signed-in partners can read their own café's data, and no one can delete financial records.

## 2. Run on your computer
```bash
npm install
npm run dev        # http://localhost:5173
```

## 3. Put it online (free web link)
1. Push this folder to a **private** GitHub repo.
2. At <https://vercel.com> choose **Add New → Project**, import the repo and add the environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Deploy.
3. In Supabase, go to **Authentication → URL Configuration** and set **Site URL** to the Vercel address (this is used for password-reset emails). Optionally set `VITE_SITE_URL` to the same address.
4. On each phone, open the link in Chrome, then **⋮ → Add to Home screen**.

## 4. Android APK
Pick either option:

**Option A: build on this PC.** Install [Android Studio](https://developer.android.com/studio) (free), open it once so it downloads the SDK, then run:
```powershell
npm run apk
```
The result is `release\SipSipSpot.apk`. Send it to both phones (WhatsApp or Drive), open it, and allow "Install unknown apps".

**Option B: let GitHub build it (no Android Studio).** Push to a private GitHub repo, open **Actions → Build Android APK → Run workflow**, and download the APK from the run's *Artifacts*. See `.github/workflows/android-apk.yml` for the optional signing secrets.

**⚠️ Signing key.** `android/sipsipspot-release.jks` and `android/keystore.properties` (it holds the password) sign every APK. **Back up both files to Google Drive now.** If they are lost, future updates can't be installed over the existing app; you would have to uninstall and reinstall it. Your data is not affected, because it lives in Supabase. Never commit or share these files; they are already in `.gitignore`.

Updating the app: build a new APK and install it over the old one. `npm run apk` raises the version number automatically.

## 5. Backups (do this weekly)
```bash
npm run backup
```
This signs in as a partner and saves every table as JSON, plus every bill and receipt file, into `backups/<date>/`. Copy that folder to Drive or a pen drive.
For a full database dump you can restore from, install PostgreSQL client tools and run `pg_dump` with the connection string from **Project Settings → Database**. Practise restoring it into a spare free project once.

**Free-plan note:** Supabase pauses a free project after 7 days with no activity. Daily use keeps it awake. If it does pause, click **Restore** in the dashboard; no data is lost.

---

## How the app works

- **Quick entry:** use the big **Add sale / Add expense / Add purchase** buttons, or the **+** button on phones. Date and partner are filled in for you. A double tap can't create duplicates, and the top bar shows *Saving… / Synced / Offline*.
- **Sales:** enter one daily (or per-shift) summary with gross sales, discounts, refunds, orders and the split by Cash/UPI/Card. The split must add up to net sales before you can save.
- **Expenses:** choose a category, payment method and who paid. A receipt photo is optional. If a partner paid **from their own pocket**, the amount shows as owed to them on the Partners page.
- **Purchases:** enter supplier bills with item lines. Ticking *Goods received* adds the quantities to stock. Paid, partly paid and credit bills are tracked, and you can record later payments from the purchase screen.
- **Inventory:** quantities change only through recorded movements (stock in, used, wastage, returned, adjustment). Units convert automatically (kg↔g, l↔ml). You get low-stock and expiry warnings.
- **Partners:** capital, withdrawals, reimbursements and payments made on the café's behalf are kept out of sales, expenses and profit.
- **Corrections:** nothing is ever deleted. You either **correct** a record (a reason is required) or **void** it (a reason is required, and it is excluded from totals). The **Activity log** shows who changed what, when, and the old and new values.
- **Profit is labelled *estimated*:** purchases become cost only when stock is recorded as used or wasted. For a meaningful profit figure, record usage regularly (for example a daily or weekly stock count with *Used*).
- **Reports:** P&L estimate, daily sales and profit charts, expense categories, stock consumption, wastage and supplier dues. Every list has a **CSV** button, and CSV files open in Excel.

## Project layout
```
supabase/migrations   database: tables, triggers (audit, stock, totals), security, report functions
supabase/seed.sql     café row, payment methods, expense categories
src/pages             one file per screen
src/components        layout, forms (sale / expense / purchase), shared UI
src/lib               money (exact paise maths), dates, CSV, Supabase client
android/              Capacitor Android project
scripts/              build-apk.ps1, backup.mjs
```

## Later (Phase 2 and 3 in the requirements doc)
Recipe costing and automatic ingredient deduction, menu-item sales, staff logins with limited access, POS integration and GST workflows.
