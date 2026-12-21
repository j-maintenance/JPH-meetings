# Setup guide

All services below have free plans. Each step says **who** does it.

## 1. Supabase: database and logins (admin, ~10 min)
1. Go to <https://supabase.com> → sign in → **New project** → name `jph-meetings`, choose a strong
   database password (keep it safe), region **Europe (Paris / Frankfurt)** → Create.
2. When it is ready: **SQL Editor → New query**, paste the whole content of
   [`supabase/schema.sql`](../supabase/schema.sql) → **Run**.
3. New query again, paste [`supabase/create-admin.sql`](../supabase/create-admin.sql),
   **change the username, name and password** in it → **Run**. This is your admin login.
4. **Project Settings → API**: note
   - the **Project URL** (public)
   - the **publishable / anon key** (public, safe to share)
   - the **secret / service_role key** (SECRET — only goes into GitHub secrets, step 3)

## 2. E-mail: Brevo (admin, ~5 min)
1. Use the **existing Brevo account** (the one Housekeeping uses) — or a new one if you prefer.
   The free plan's 300 e-mails/day are shared between the apps of one account (Meetings ≈ 60–100/day).
2. **Sender address:** use the **same verified address as Housekeeping** ("cleaning") — nothing to add in Brevo.
   Recipients see the app's own sender name (Admin › Settings › Sender name, default "JPH Meetings").
3. **SMTP & API → API keys → Generate a new API key** named "jph-meetings" — a separate key from Housekeeping's,
   so each app can be switched off on its own (keep it secret, step 3).

## 3. GitHub settings (admin, ~10 min)
Repository → **Settings → Pages → Source: GitHub Actions** (done).

**Settings → Secrets and variables → Actions**:

| Secret | Value |
|---|---|
| `SUPABASE_URL` | `https://djamieeusiqzkekkaggi.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API keys → **secret** key (`sb_secret_…`) |
| `EMAIL_API_KEY` | Brevo API key |

| Variable | Value |
|---|---|
| `EMAIL_FROM` | the verified sender address (the same "cleaning" address as Housekeeping) |
| `APP_URL` | `https://meetings.j-maintenance.com/` (link in the e-mails) |

**Instant minutes + hourly timer** (recommended — GitHub's own hourly schedule can be late):
1. GitHub → your picture → **Settings → Developer settings → Personal access tokens → Fine-grained tokens →
   Generate new token**: repository access **Only JPH-meetings**, permission **Actions: Read and write**.
2. Open [`supabase/email-timer.sql`](../supabase/email-timer.sql), paste the token in place of
   `PASTE-YOUR-GITHUB-TOKEN-HERE`, run it in Supabase → SQL Editor. Don't save the token elsewhere.

**Test without sending:** GitHub → **Actions → E-mails → Run workflow**, choose `reminder` or `weekly`,
tick **dry run** → download the e-mails from the run page.

### What is sent
| E-mail | When | To |
|---|---|---|
| Minutes (+ PDF in the MOM template) | a few minutes after a meeting is closed, or **Send minutes by e-mail** on the meeting page | everyone on the attendance list with an e-mail, chair, minutes taker, guests, the series' extra recipients |
| Daily reminder | Admin › Settings › reminder time (within 3 hours after it) | each person with overdue / soon-due actions, in their language; they can turn it off in My account |
| Weekly summary | Admin › Settings › weekly day and time | weekly recipients, in the weekly language |

Users receive e-mails only if they have an **e-mail address** (Admin › Users or My account).
Everything sent is listed in **Admin › E-mails**.

## 4. Connect the app (Claude does this)
`web/config.js` gets the Project URL and publishable key; pushing to `main` publishes the app at
`https://meetings.j-maintenance.com/`.

## 5. First use
1. Open the app link, sign in with the admin login.
2. **Admin → Projects**: create the projects (code is used in action numbers, e.g. `B78-0042`). In **Edit**,
   set the project's blocs (e.g. Bloc 7, Bloc 8) and each bloc's row name in the SAP KPI file (e.g. `JESA-JPH-BLOC7`).
   The **SAP** button sets the SAP KPI targets, direction, yellow limit and the Performance / Quality targets.
   A `JPH` entry is created automatically for JPH-level actions (all projects and blocs; created by administrators).
3. **Admin → Users**: create the logins and set each person's role per project. A temporary password is suggested;
   with an e-mail address, tick "E-mail the login details" to send a welcome e-mail. Everyone must choose their own
   password at the first sign-in; "Forgot your password?" on the sign-in page e-mails a reset link (needs an e-mail
   address on the account and the e-mail job set up).
4. **Admin → Settings**: sender name, reminder time, weekly summary day and time.
5. Install on a phone: Android Chrome → menu → **Install app**; iPhone Safari → Share → **Add to Home Screen**.

## 6. SAP KPI file from Google Drive (optional, admin, ~10 min)
The e-mail job can read the daily SAP KPI file (.xlsx, .csv or a Google Sheet; one row per bloc) from Google Drive
every day and save the figures for the previous day. It uses a **service account** with read-only access: it sees
only the files shared with it.
1. Google Cloud console, the project already used for Housekeeping → **IAM & Admin → Service accounts → Create**
   (name `jph-meetings-sap`, no roles). Open it → **Keys → Add key → JSON**: a .json file downloads.
   (APIs & Services → Library: **Google Drive API** must be enabled.)
2. GitHub, repository `JPH-meetings` → **Settings → Secrets and variables → Actions → New repository secret**:
   name `GOOGLE_SA_KEY`, value = the whole content of the .json file. Then delete the .json file from your computer.
3. Google Drive: right-click the SAP file — or the folder that holds it (e.g. `JPH SAP`) — → **Share** → add the
   service account address (`jph-meetings-sap@…iam.gserviceaccount.com`) as **Viewer**. Copy its link.
   With a folder link, the most recently changed .xlsx / .csv / Google Sheet in the folder is read each day.
4. App → **Admin › Settings › SAP KPIs from Google Drive**: tick the option, paste the link, set the time (e.g. 07:00)
   and "the previous day", **Save**, then **Import now**. The result appears in the list below within a few minutes.

The job runs hourly at :17, so a 07:00 import happens at about 07:17. A file that has not changed since the last
import is not read again. If nothing could be imported 3 hours after the import time, administrators get one e-mail.
