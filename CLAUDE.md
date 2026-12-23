# JESA AM BU Meetings (formerly JPH Meetings) — Project Brief

## Goal
Meeting management for the JPH maintenance team: plan meetings with an agenda, run them on a
projector (meeting mode), record actions and decisions, follow up open actions at the next meeting,
dashboard with extractable action plan (Excel, CSV, PDF, Word), e-mails (minutes, reminders, weekly
summary), daily KPIs and SAP PM performance / quality figures per bloc. Full spec: `docs/SPEC.md`.

## Decisions already made
- CMMS is SAP PM; SAP KPI figures come in by a daily Excel upload (one row per bloc)
- Planner creates notifications / work orders in SAP
- 3 projects (blocs 7&8, 9, 10; Bloc 7 and Bloc 8 hold separate meetings), ~20 users each; daily meetings
- English and French (UI, e-mails, exports)
- Equipment / functional location = free text
- Username + password accounts created by the admin, no SSO
- Same platform as JPH Housekeeping: GitHub Pages + Supabase + GitHub Actions + Brevo
- Separate Supabase project from Housekeeping; same Brevo account and the same sender address ("cleaning") as Housekeeping, with its own sender name (Admin › Settings) and its own API key
- Reminder time, weekly summary day/time, sender name: Admin › Settings
- Design: UI UX Pro Max skill data → `design-system/MASTER.md`. LIGHT THEME ONLY, no dark colours.
- Pushes go straight to `main` (GitHub Pages deploys from it)
- Roles: Admin (JPH Director, PMO) sees everything; per project Manager (site manager: sees all of the project) / Chair /
  Planner / Member. Everyone below Manager sees only what is relevant to them (own actions, series they are part of)
- People lists the user shares: prepare an import file and have it reviewed against the real accounts (import preview
  matches username, e-mail, then full name); welcome e-mails are sent only after the user's review (never at import)

## Build notes
- Usernames map to `<username>@jph-meetings.local` in Supabase Auth; users are created by the admin via
  the `admin_create_user` SQL function. First admin: `supabase/create-admin.sql`.
- Permissions are enforced in the database (row-level security + `can_manage(project)`); an action
  owner who does not manage the project can only change its status (trigger `actions_before_write`).
- Action references are per project: `<PROJECT CODE>-0001`. Status / due-date changes are logged in
  `action_updates` automatically.
- `actions_view` adds project, owner, meeting and the computed `overdue` flag.
- Error codes raised by SQL (`NOT_ALLOWED`, `LAST_ADMIN`, …) are translated in `web/i18n.js`.
- Re-running `supabase/schema.sql` is safe and never changes users or passwords.
  A new `email_requests.kind` must be added to every `email_requests_kind_check` in the file (an older, shorter list breaks the re-run).
- Front end is split in ES modules: `core.js` (client, state, icons, helpers, shell, dialogs), `app.js` (router,
  login, dashboard, account, admin), `meetings.js` (series, meetings, meeting mode), `actions.js` (list, dialog),
  `exports.js` (Excel via ExcelJS, PDF via jsPDF + autotable, Word via docx — loaded on demand from jsDelivr).
- Status / due changes go through `update_action_status(action, status, due, comment, meeting)`: one history row
  with the comment and meeting. In meeting mode the follow-up cards keep their initial order (no jumping).
- Any change to `supabase/schema.sql` must be re-run by the admin in the Supabase SQL Editor (safe to re-run).
- Testing: local Postgres + a small PostgREST-like stand-in (not in the repo) + Playwright; CDNs are not
  reachable from the build session, so libraries are served from local npm copies during tests.
- Timekeeper: `agenda_items.actual_seconds` holds banked time; `meetings.current_item_id` / `current_item_since`
  hold the running item (null since = paused). Time is banked when changing item, on Exit (any navigation
  away from `#/run/…`) and on close. Countdown warns in the last minute (or last 25 % for short items).
- Minutes follow the JESA "Meeting Minutes" template (MOM_Monthly_Meeting_JPH_B78): header + info block on every
  page, navy numbered section bars (document only; the app UI stays light), attendance (users with company/phone +
  `meeting_guests` without login), discussion per agenda item as bullets (notes lines, follow-up outcomes, decisions),
  action items (owner = user or `actions.owner_text`, due "TBD" when empty), next meeting block, "Submitted by"
  footer. Labels use the series' minutes language.
- E-mails: `jobs/run.mjs` (GitHub Actions `emails.yml`, hourly at :17 + dispatched by Supabase via `email-timer.sql`).
  Closing a meeting inserts `email_requests` (trigger `queue_minutes_email`); the job sends minutes with the PDF from
  `web/mom.js` (shared, no browser APIs — also used by the download), daily reminders (`email_log` related_id
  `reminder:<date>:<user>`), weekly summary (`weekly:<ISO week>`). Brevo via `jobs/lib/email.mjs`. HTML in
  `jobs/lib/mail.mjs`, texts in `web/i18n.js` (`mail*`). PostgREST bulk inserts set missing keys to null: give every row
  the same fields.
- KPIs: `project_kpis` (≤ 20 active per project, trigger `kpis_limit`) + `kpi_values` (one per KPI per day). Status rule
  `kpiStatus` in `web/mom.js` (shared). UI in `web/kpis.js` (setup dialog, entry grid, KPI page, dashboard tiles + charts).
  "KPIs of the day" agenda item (`agenda_items.is_kpi`, series option `include_kpis`). Charts: Chart.js 4.4.6 from jsDelivr,
  colours validated with the dataviz skill (blue #257de0, orange #f47230, aqua #00b894, late #c2410c), every chart has a
  "View as table" toggle. Documents write KPI targets as "min/max" (PDF fonts lack ≥ ≤).
- Blocs (`blocs`, per project, `sap_entity` = row name in the SAP file). `actions.bloc_ids` / `meetings.bloc_ids` /
  `meeting_series.bloc_ids` (int[]; meeting empty = all blocs). Trigger `actions_check_blocs` (one bloc filled in when the
  project has one; `BLOC_REQUIRED` / `BAD_BLOC`). JPH level = project with `is_global` (code JPH): visible to everyone via
  `my_project_ids()`, actions created by admins, shown in every list and meeting follow-up. `actions_view` adds
  `is_global`, `bloc_names`. UI helpers in `core.js` (`blocsOf`, `blocChecks`, `readBlocs`, `levelHtml`, `globalProject`).
- Daily KPI values are per bloc: `kpi_values` pk (kpi_id, bloc_id, day). Multi-bloc meetings expand KPIs as "KPI · Bloc".
- SAP PM KPIs: `sap_kpis` (22 per project, seeded by `sap_kpis_seed`, codes P01–P14 performance, Q01–Q08 quality),
  `sap_values` (kpi, bloc, day), `projects.sap_target_perf/qual` (`set_sap_targets`). Score rule `sapScore` / `sapFigures`
  in `mom.js` (in the target ÷ counted KPIs with target and value; latest upload ≤ day, 7 days back). KPI status `sapKpiStatus`
  (2026-12-14): fixed 5-point margin — min X: ≥X conforme, X-5…<X à surveiller, <X-5 hors objectif; max X mirrored; the "Limite jaune"
  column was removed from the SAP settings (`sap_kpis.warn` stays in the database, unused). "Dans la cible" = conforme + à surveiller; off-target list = hors objectif only. UI and Excel upload
  (header cells start with the code; rows matched on `sap_entity`) in `web/sap.js`.
- Accounts: a password set by an admin for someone else is temporary (`profiles.must_change_password`; the app shows
  `renderMustChange` until the user sets their own). Welcome / temporary-password e-mails: `admin_send_login` →
  `email_requests` kind `welcome` / `temp_password` + `account_secrets` (service role only, deleted after sending).
  Forgot password: `request_password_reset(username)` (anon, max 3/h, silent for unknown users) → kind `reset`, link
  `#/reset?token=…` valid 1 h, once; `reset_password(token, password)`. Sent by `processAccounts` in `jobs/run.mjs`.
- Bulk users: `web/users-import.js` (Admin › Users › Export list / Import users). Same Excel format both ways (Username,
  Full name, E-mail, Language, Company, Phone, Admin, one column per project code with Chair/Planner/Member/None). No
  passwords in the file: random temporary password per new user, welcome e-mail if they have an address, login sheet
  (Excel, generated once, kept nowhere) for the rest. Existing usernames skipped unless "update" is ticked; passwords of
  existing users never change. The e-mail job's `processAccounts` sends every queued account e-mail on each run.
- Deleting: `admin_delete_user` / `admin_delete_project` only for never-used ones (`USER_IN_USE` / `PROJECT_IN_USE`
  otherwise; the app then offers to deactivate). Admin lists hide inactive users / projects behind a "Show inactive" switch.
- Base design (2026-11 redesign, from design direction A "Executive Clean"): desktop header bar (`.appbar`, no side menu),
  full-width pages (`--page-w` 1440px), hairline panels on #F5F7FB, connected figure strips (`.kpis`), compact empty states,
  Inter Tight for headings and figures. Dashboard order: figures › my actions | upcoming meetings › SAP › daily KPIs › trends.
- Looks (visual templates, all light): `classic` = the base design, labelled "Executive (default)" (`executive` is an alias), `engineering`, `corporate`, `soft`. CSS blocks
  `html[data-look=…]` at the end of `styles.css` override tokens (`--font`, `--font-head`, `--font-num`, radii, colours).
  Organisation default `settings.look` (Admin › Settings); personal choice per device in `localStorage 'look'` (My account).
  `applyLook` / `lookPicker` in `core.js` (fonts for a look are loaded on demand from Google Fonts).
- Real-time: `live(tables, refresh)` in `core.js` (Supabase Realtime postgres_changes; tables are in the
  `supabase_realtime` publication via schema.sql). Refresh waits while the user types or a dialog is open; keeps scroll.
- SAP from Google Drive: settings `sap_drive_enabled`, `sap_drive_file`, `sap_import_time`, `sap_day_offset`; `sapImport()` in
  `jobs/run.mjs` (service account, secret `GOOGLE_SA_KEY`, `jobs/lib/drive.mjs`, read-only; skipped when the file is unchanged),
  link = file or folder (folder: newest .xlsx/.csv/Sheet in it), log `sap_imports`, "Import now" = `request_sap_import()` → `email_requests` kind `sap_import`; admins get one alert e-mail
  (`sap:<day>`) 3 h after the import time if nothing was imported. File parsing shared in `web/sap-parse.js` (xlsx + csv).
- JPH-level meetings / series (project `is_global`, administrators only via `can_manage`): any active user can attend
  (`projectMembers` returns everyone), no KPI item, `bloc_ids` = blocs of any project whose open actions are also followed up
  (none = JPH-level actions only; `jphBlocChecks`, `meetingProjects`, `projectLabel` in `core.js`; same rule in `jobs/lib/data.mjs`).
- Meeting owners (`meetings.owner_ids`, series `owner_ids` = usual owners; trigger `meetings_owners` always adds the chair and
  the creator): only owners + admins edit / invite / start / run / close (`is_meeting_owner`); owners + project chairs take
  notes, decisions, follow-up (`can_note_meeting`; trigger `agenda_notes_only`); new meetings and series: managers, chairs,
  planners + admins (`can_create_meeting`; planners added 2026-12-23, the creator becomes an owner of the meeting). Owners who do not manage the project may raise actions in the meeting and review follow-up
  (`update_action_status` is security definer, scoped to actions the meeting follows up). Meeting mode roles: owner / note /
  view; non-owners follow the owner's current item read-only (`isMeetingOwner`, `canNoteMeeting`, `canCreateMeeting` in core.js).
- KPI access (Build 22): per membership `project_members.can_see_kpis` ("KPIs" tick beside each project in Admin › Users; JPH row =
  every project; choosing Manager ticks it; the old `profiles.can_see_kpis` was carried over once). `kpiProjectIds()` /
  `canSeeKpis()` in core.js gate the KPIs page (only ticked projects),
  menu entry and dashboard KPI sections (UI only: everyone still reads the KPIs of their meetings and minutes).
- KPIs per meeting: `kpi_ids` (null = all daily KPIs) + `show_sap` on `meeting_series` and `meetings` (`kpiPicker` /
  `readKpiPick` in meetings.js; filtered in run mode, `loadMeeting` and `jobs/lib/data.mjs`). With KPIs the agenda starts
  1. HSE & Safety moment (the series' own safety line if any), 2. KPIs of the day, 3. follow-up, then the template.
- JPH role: a `project_members` row on the JPH (`is_global`) project = that role in every project (present and future) and
  at JPH level; a project's own row takes priority (`project_role`, `my_project_ids` in SQL; `myRole` in core.js;
  `projectMembers` includes JPH-role people). Shown as "All projects (JPH level)" in Admin › Users and as the JPH column in
  the users import / export.
- Users import review: rows are matched to existing accounts by username, else e-mail, else full name (`rec.matched`,
  shown in the preview; never a second account); "Send the welcome e-mail" is off by default. `welcomeDialog` (Admin › Users
  › Send welcome e-mails) lists active people who have not signed in yet (`must_change_password`) and sends each ticked one a
  new temporary password (`admin_set_password` + `admin_send_login`).
- User groups (Build 18): `user_groups` + `user_group_members` (admin writes, everyone reads; no rights attached). Admin › Users:
  "Group the list" by group / project / none (`localStorage usersGroupBy`), Groups dialog (`groupsDialog`, suggested set), group
  ticks in the user dialog, `Groups` column in the users Excel (comma-separated; unknown names are created; "None" clears).
  `groupChips` / `bindGroupChips` in core.js add a whole group to attendee / owner checkboxes (series, meeting edit).
- Action import (Build 19): `web/actions-import.js` (Actions › Import actions, for project managers / JPH). Columns recognised by
  header synonyms (`COLS`, longest prefix wins); owners matched to accounts by sorted name tokens / username / e-mail, else
  `owner_text` (shared owners "A / B" always text); "Stand By" in status or due → waiting; created_at = meeting date,
  closed_at = closing date (trigger keeps an inserted closed_at); one history comment per action (source, MOM ref, meeting,
  remarks). Duplicates (same description + raised date in the project) are skipped, so re-importing is safe.
- Actions belong to a series (Build 20): `actions.series_id` (backfilled from the meeting's series; trigger
  `actions_series_default` fills it from `meeting_id`). A meeting follows up (since Build 28b): open actions of its series only;
  a meeting without a series: actions without a series of its project / blocs; + JPH-level actions without a series (JPH meetings / include_jph) (`loadFollowup` in meetings.js,
  same in `jobs/lib/data.mjs`). `actions_view.series_name`. Actions page: Series filter, "Group by" series (default) /
  project / owner / none (`grouped`), series on rows / cards / dialog (`seriesFor`, `seriesLabel`, `state.series`,
  `refreshSeries` in core.js); Series column in exports (PDF/Word widths by column key); series chosen in the action import.
- Visibility (Build 21): role `manager` (project or JPH) = `can_see_all` (sees everything of the project; also can_manage /
  can_create_meeting). Others: RLS via `my_series_ids()` (owner, usual attendee, viewer, creator, group in `viewer_group_ids`,
  or attendee / owner / chair of one of its meetings), `can_see_meeting`, `can_see_action` (own, created, its series, its
  meeting, or no series and followed up by one of my series by project / bloc). `meeting_series.viewer_ids` /
  `viewer_group_ids` = "Who else can see this series"; `created_by` on series. Pickers: `pickerSearch` / `personChecks` /
  `bindPickers` in core.js (search, ticked first, count).
- Defining KPIs (Build 23): `can_define_kpis` (admin or Manager) for `project_kpis`, `sap_kpis`, `set_sap_targets`; daily values
  (`kpi_values`: can_manage or meeting owner) and SAP uploads (`sap_values`: can_manage) unchanged. `canDefineKpis` in core.js.
- App name (2026-12): "JESA AM BU Meetings" in both languages (`appName` and `mail*` texts in i18n.js, index.html, manifest,
  e-mail sender fallback). JPH = the site: `siteBadge()` in core.js shows the JPH (global project code) badge after the
  name for admins and anyone with a membership. "JPH level" labels keep their meaning (all JPH projects).
- Meetings calendar: Meetings › Calendar tab (`renderCalendar` in meetings.js, `?tab=calendar&month=YYYY-MM&day=YYYY-MM-DD`):
  Monday-first month grid, chips by status (planned / in progress / closed), +n more, the chosen day's list below; on phones
  the chips become dots. Uses the normal meetings query, so it shows only what the person may see.
- Add to calendar: `web/ics.js` (.ics, folded lines, escaped text). Meeting page "Add to calendar" (UTC times, length = planned
  agenda minutes or 60), Calendar tab "My meetings (.ics)" (my non-closed meetings of the next 60 days), Series list button
  (recurring floating-time entry: daily = Mon–Fri, weekly = same weekday; ad hoc series have none).
- Action reminders (Build 24): "Send a reminder" in the action dialog (`reminderDialog` in actions.js) for `can_remind_action`
  (can_manage the project, owner of the action's meeting, or usual owner of its series); open actions only. RPC
  `send_action_reminder(action, users[], emails[], message)` → `email_requests` kind `action_reminder` (`action_id`, `to_users`,
  `recipients` = extra addresses, `message`), max 5 per action per day (`TOO_MANY_REMINDERS`), history line "Reminder: …"
  (shown translated). Sent by `processActionReminders` in jobs/run.mjs (one mail per person in their language, reply-to = sender).
- Attendance list = invitees only (`invitees(attendance)` in meetings.js: the attendance rows created from the series' usual
  attendees + people added with "Add / remove people" (`inviteDialog`, project members / everyone for JPH level; new = present,
  unticked = row deleted)). Same list in the meeting-mode attendance dialog.
- Guests as action owners: in the action dialog the Owner list adds the meeting's guests (`meetingGuests`, value `guest:<id>`);
  saving sets `owner_id` null and `owner_text` = `guestLabel` ("Name (Company)"), so minutes / exports show it. Reopening selects
  the guest again; "Send a reminder" pre-fills the guest's e-mail. No schema change.
- Minutes review (Build 25): `settings.minutes_review` (default on, Admin › Settings under "Send minutes"). Closing no longer
  queues the minutes e-mail (trigger `queue_minutes_email` only when review is off). Meeting page `reviewing` = closed + minutes
  e-mails on + review on + no minutes request yet: amber "Minutes to review" card (Preview PDF, "Approve & send" inserts the
  `email_requests` minutes row); while reviewing, owners can still edit agenda notes, attendance, guests, decisions (edit /
  delete) and raise actions. Others see "being reviewed".
- Finish without sending (Build 26): review card button "Finish without sending" inserts a minutes `email_requests` row with
  status `skipped`, error `NOT_SENT_BY_CHOICE` (insert policy allows only that or `queued`); meeting locks, page says so and keeps
  "Send minutes". `processMinutes` only ever handles `queued` requests (also when started for a request id).
- Final minutes upload (Build 27): `meeting_minutes_files` (one per meeting: filename, mime pdf/docx, size ≤ 10 MB, base64
  `content`; read = can_see_meeting, write = is_meeting_owner). Review card "Upload / Replace final minutes" (+ download /
  remove); closed meetings show the file with Download. `minutesEmail` attaches it instead of the generated PDF and drops the
  decisions / actions summary from the e-mail body (the file is the reference).
- Actions from the Word minutes: `web/minutes-sync.js` (no library: zip read with DecompressionStream). Uploading a .docx final
  file (or "Update actions from this file") reads the Action items table (header = colAction / colOwner / colDue in EN or FR),
  diffs with the meeting's raised actions (by ref; rows without ref matched by description, else new), preview with ticks; applies
  description / owner (account by name, else owner_text) via update, due via `update_action_status` (comment "Updated from the
  final minutes"), new rows inserted with the meeting's series / blocs. Rows missing from the file are only flagged.
- JPH-level follow-up per series (Build 28): `meeting_series.include_jph` (default off, "Also follow up JPH-level actions" in the
  series dialog, hidden for JPH-level series). JPH-level actions without a series are followed up in JPH-level meetings and in
  series that tick it; nowhere else (`loadFollowup` in meetings.js, same rule in `jobs/lib/data.mjs`; `state.series` carries it).
- Follow-up rule (Build 29): a meeting follows up its series' open actions; actions WITHOUT a series only in a follow-up meeting of
  the meeting they were raised in (`meetings.followup_of`, chain via `meeting_chain(meeting)`; "Plan follow-up meeting" button on
  meetings without a series, `followupMeetingDialog`: same project / blocs / KPIs, invitees and guests copied); JPH-level ones
  without a series in JPH meetings and `include_jph` series. Nothing else (the JPH ticked-bloc pull is gone). SQL
  `meeting_follows(meeting, action)` scopes `update_action_status`; `can_see_action` lets people of a follow-up meeting see the
  chain's actions. Same rule in `loadFollowup` (meetings.js) and `jobs/lib/data.mjs`. Meeting page shows "Follow-up of" / "Follow-up meetings".
- Agenda of a new meeting (Build 30): always 1. HSE & Safety moment (series' own safety line if any), then KPIs of the day (when the
  project has KPIs), then Follow-up of open actions only for a series / follow-up meeting (JPH-level meetings alike), then the template.
  The follow-up item can be deleted in a meeting with none of those (`createMeeting`, agenda list in meetings.js).
- JPH as any (Build 30b): JPH-level meetings follow the same rules as the others (no automatic JPH-level follow-up). JPH-level actions
  without a series: follow-up meetings of their own meeting, or series ticking `include_jph` (tick box shown on JPH series too).
- Import from Outlook (Build 31): New meeting dialog "Import from Outlook (.ics)" + "Paste attendees" (`web/outlook-import.js`, no library:
  `parseIcs` reads SUMMARY / DTSTART (Z, the file's own VTIMEZONE with STANDARD/DAYLIGHT rules, else Windows→IANA map) / LOCATION
  (or the room resource) / DESCRIPTION (Teams join block cut) / ORGANIZER / ATTENDEE; `parseAddresses` reads an Outlook To/Cc line;
  `matchPeople` = e-mail, then name in any word order). Preview with ticks: project accounts → attendance, others → meeting_guests
  ("account, not in this project" shown). Organizer becomes chair when a member. Imported details are not overwritten by the series.
  Same import in "Add / remove people" (`inviteDialog`, meeting page and meeting mode): project accounts are ticked (highlighted
  `.imp-hit`), others proposed as guests (skips guests already on the meeting by e-mail / name), saved with the dialog.
- Actions filters (Build 32): Projects = tick-box drop-down (`tickSelect` / `bindTickSelect` in actions.js; `f.project` comma list,
  "JPH (common)" = global project). Each tick shows only that level's own actions (no automatic JPH-level ones). Opening Actions with
  no URL params uses the remembered ticks (`localStorage actProjects`, 'all' = none), JPH common only the first time; Clear filters keeps them.
  Bloc chips = blocs of the ticked projects (no JPH chip).
- Dashboard projects (2026-12-08): tick-box picker (`tickSelect('dproj')`, exported from actions.js; `state.dashProjects`, `localStorage
  dashProjects`, none ticked = everything). Figure tiles, My open actions, upcoming meetings and the trend charts all follow the ticks
  (each level's own actions; JPH common only when ticked or nothing is). SAP / daily KPIs: the ticked projects (JPH common alone = all).
- Action categories (Build 32): `action_categories` (name, position, active; admin writes, everyone reads), `actions.category_id`,
  `actions_view.category_name`. Admin › Categories (add, rename, reorder, deactivate, delete if unused, suggested set). Category select in
  the action dialog, tag on rows / cards, "Category" tick-box filter (`f.cat`, ids + `none`), Group by category, Category column in exports
  when any exported action has one. `state.categories`, `categoryTag` / `categoryName` / `activeCategories` in core.js.
- Idea box (Build 33a): `ideas` table (title, details, category, name, email, lang, status new/reviewing/planned/done/declined, admin_note);
  RLS admin only; anyone (anon) sends via `submit_idea(...)` (security definer, lengths, e-mail check, max 30 per hour in total: `TOO_MANY_IDEAS`).
  Sent from the hub page j-maintenance.com (repo j-maintenance-home, "Suggest an idea"); reviewed in Admin › Ideas (`adminIdeas` in app.js).
- Motion (2026-12, all 10 samples approved): helpers in core.js (`motionOk`, `pageEnter` via `render` on a fresh page, live-refresh
  row glow `snapshotRows` / `glowChanged` on `[data-action]`, `[data-fu]`; `tickOn` follow-up Done, `doneBurst` meeting closed,
  `countTo` dashboard figures, `skeleton` loading rows, `ringSvg` timekeeper ring updated in place). CSS block "Motion" at the end of
  styles.css (page fade, dialog scale-in + blurred backdrop, board lift / settle, one overdue pulse on a new page, all-done cheer).
  KPIs move slower on purpose (count-up 1.1 s, KPI charts 1 s easeOutCubic, tiles 0.6 s staggered, SAP bars grow 1 s); action trend
  charts stay 450 ms. Nothing replays on a live refresh (`state.refreshing`); everything off with prefers-reduced-motion.
- Monthly series (Build 34): `meeting_series.recurrence` adds `monthly` + `monthly_rule` ('w1-1' … 'wL-5' = 1st…4th / last weekday,
  1 = Monday; 'd1' … 'd28' / 'dL' = a date / last day). Helpers `MONTHLY_RE`, `monthlyDate`, `nextMonthly`, `monthlyLabel` in core.js.
  Series dialog `#monthBox` (shows the next date), series list label, New meeting date = next meeting day, .ics RRULE FREQ=MONTHLY.
- People table (2026-12-08): series dialog "People" = one row per person, ticks Attends / Owner (project members) / Can see (anyone;
  "✓ already" for attendees / owners), one search, "Ticked first / A–Z", group chips with a menu (add as attendees / owners / viewers),
  counts in the headings, viewer groups below (`peopleTable` / `bindPeopleTable` in core.js; checkbox names att / own / viewer, saved
  fields unchanged). Meeting Edit dialog uses it for owners. "Import from invitation (.ics)" / "Paste attendees" in the series dialog:
  project accounts → Attends; accounts of other projects → administrators tick the project(s) + role to add them (`project_members`
  insert; series' project ticked = they attend; otherwise usual guest); no account → usual guests.
- Users from an invitation: Admin › Users › Import users also takes an Outlook invitation (.ics) or a pasted To/Cc line
  (`parsePeople` in users-import.js; same review: matched by e-mail, then full name in any order). Preview: tick the project(s)
  (JPH = all projects) + one role for the ticked people, untick rows; new people get accounts (welcome e-mail off by default),
  existing accounts only gain the projects they are not in (their other roles and details stay).
- Function permissions (2026-12-21): the last block of `schema.sql` revokes EXECUTE from PUBLIC / anon on every function in
  `public`, grants it to `authenticated` + `service_role` (trigger functions: nobody calls them directly; `sap_kpis_seed`,
  `username_email`: service role only; `dispatch_email_job`: database only), and re-opens only `request_password_reset`,
  `reset_password`, `submit_idea` to anon. A new function the anon key must call needs its own grant there.
- Overdue by age (2026-12-21): `lateLevel` / `lateText` / `lateBadge` in core.js (`LATE_OLD_DAYS` = 30). Level 1 (≤ 7 days) solid
  orange badge, 2 (8–30 d) the usual light orange, 3 (> 30 d) quiet outlined "Overdue · n d · review" with a hint (no page pulse;
  board card edge grey `.is-old`). Used by `statusBadge` and board cards. Dashboard Overdue tile shows "n over 30 days" (`#kpi-late-sub`).
- Dashboard "Needs attention" (2026-12-21): `dashboardAttention` in app.js, section `#dashAttn` under the figures, hidden when empty.
  Rows: minutes to review (closed in the last 60 days, I am an owner, review on, no `email_requests` row — same rule as the meeting
  page), my meetings still `planned` 12 h after their start, high / critical overdue actions, actions overdue > 30 days (link
  `overdue=1&due_to=…`). Max 3 meeting rows per kind, then "+n more". Follows the dashboard project ticks. Texts `attn*` in i18n.js.
- SAP trend per KPI (2026-12-21): KPIs › SAP KPIs, section "Trend per KPI" under the two tables (`kpiTrend` in sap.js). KPI select
  (optgroups Performance / Quality) + period 30 / 90 / 180 / 365 days, kept in the address (`&kpi=CODE&kdays=N`); clicking / Enter on a
  table row (`.kt-row`, `data-kt` = sap_kpis id, a uuid: compare as strings) selects it and scrolls there. Default = first off-target KPI.
  Summary (latest, average, best / worst by direction, days on target = status good) + line chart: points coloured by `sapKpiStatus`,
  dashed target, dotted watch limit (target ∓ `SAP_MARGIN`), axis starts at the first upload when later than the period start; "View as
  table" toggle. Each chart on the tab is dropped on its own (`dropChart` in kpis.js) so redrawing one keeps the other.
- Home page = actions I own (2026-12-21, owner only at the user's request): dashboard figures, the "Needs attention" action counts and
  "My open actions" (8 rows) use `relatedToMe(query, 'own')`; their links open Actions with `mine=own`. The meeting rows of "Needs attention"
  stay (minutes to review, my meetings left planned). The trend charts at the bottom stay team-wide.
- Actions page filter "Related to me" (`f.mine`, `MINE_KINDS` = '1' any / 'own' / 'created' / 'meetings'; `relatedToMe` + `loadMyMeetingIds()`
  in core.js: meetings with `chair_id` = me or `owner_ids` containing me, cached 60 s). The page still shows everything by default.
- User guide PDFs (2026-12-21): `guide-utilisateur-fr.pdf`, `user-guide-en.pdf`, `user-guide-ar.pdf` (rendered from the three Slides
  decks) are stored in the private Storage bucket `guides` (uploaded in the dashboard; `<name>` or `<name>_1.pdf`), fallback table
  `app_files` (base64 `content`; RLS on, no policies = service role only), NOT in the repo:
  the repo is public and the screenshots show real data. `jobs/assets/<name>` is read first when present (local tests only). The welcome e-mail attaches the guide in the
  person's language (FR / EN) + the Arabic one (`guidesFor` in run.mjs, line `mailGuideAttached`). Guide mailing: insert an
  `email_requests` row kind `guide` (SQL Editor; the insert trigger starts the job): `to_users` empty = every active user with an
  e-mail, once each (`email_log` related_id `guide:<user id>`); `to_users` set = only them, a test (`guide-req<id>:<user id>`, does not
  count as received). `processGuides` in run.mjs. Texts `mailGuide*` in i18n.js.
- User guide in the app (2026-12-21): account menu › "User guide" (`guideDialog` in core.js) lists the three PDFs (app language first)
  with Open (signed URL, 10 min, new tab opened inside the click) and Download (`saveBlob`). Storage policy `guides_read`: signed-in
  users read bucket `guides` (schema.sql); the file names are found with `list()` (accepts the `_1` suffix). Texts `userGuide*`, `guide*`.
- Client communications (Build 35, 2026-12-22): `web/comms.js`, page `#/comms` (menu "Client"), table `client_comms` (ref `<CODE>-C0001` from
  `projects.next_comm_no`, date, direction in / out, channel, client contact as free text with suggestions, subject, summary, `doc_ref`).
  Reply: `reply_from` none / us / client, `reply_due` (required when a reply is needed), `owner_id` (who follows it), `replied_on`; open =
  needed and no `replied_on`. "Log the reply" inserts an entry with `reply_to`; trigger `client_comms_reply` fills the original's
  `replied_on` when the direction matches. Access `can_see_comms(project)` (RLS) / `commProjectIds()` (core.js): admins, Managers, and
  the "Client" tick `project_members.can_see_comms` in Admin › Users (JPH row = every project). Those people log and edit everything of the
  project; delete = author, Manager, admin. Not included (not chosen by the user): attachments, e-mail import, Excel import,
  links to actions, e-mail reminders. Texts `cm*` in i18n.js.
