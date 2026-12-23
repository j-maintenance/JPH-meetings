// Shared state, Supabase client, icons, helpers and the app shell.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { t, getLang, setLang, LANGS, LANG_NAMES, locale, hasKey } from './i18n.js';

export const configured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
export const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } }) : null;
export const $app = document.getElementById('app');

export const state = {
  session: null, profile: null, settings: null,
  projects: [], memberships: [], people: {}, blocs: [], groups: [], groupMembers: [], series: [], categories: [],
  projectFilter: null,
};

// The router lives in app.js; the shell needs it for the language switch.
let router = () => {};
export function setRouter(fn) { router = fn; }
export const rerender = () => router();

// ───────── Icons: two-tone line icons, 24px grid (design-system §9) ─────────
const ICONS = {
  dashboard: '<rect class="tone" x="3" y="3" width="8" height="10" rx="2"/><rect x="3" y="3" width="8" height="10" rx="2"/><rect x="13" y="3" width="8" height="6" rx="2"/><rect x="13" y="11" width="8" height="10" rx="2"/><rect class="tone" x="3" y="15" width="8" height="6" rx="2"/><rect x="3" y="15" width="8" height="6" rx="2"/>',
  calendar: '<rect class="tone" x="3" y="5" width="18" height="16" rx="3"/><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4M8 14h2M14 14h2M8 17.5h2"/>',
  actions: '<rect class="tone" x="4.5" y="4" width="15" height="17" rx="3"/><rect x="4.5" y="4" width="15" height="17" rx="3"/><path d="M9 3h6v3H9zM8.5 11.5l1.5 1.5 3-3M8.5 16.5h7"/>',
  me: '<circle class="tone" cx="12" cy="8" r="4"/><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.8-4 3.8-6.5 7.5-6.5s6.7 2.5 7.5 6.5"/>',
  shield: '<path class="tone" d="M12 3 5 6v5.5c0 4.5 3 7.8 7 9.5 4-1.7 7-5 7-9.5V6z"/><path d="M12 3 5 6v5.5c0 4.5 3 7.8 7 9.5 4-1.7 7-5 7-9.5V6z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  layers: '<path class="tone" d="m12 3 9 5-9 5-9-5z"/><path d="m12 3 9 5-9 5-9-5z"/><path d="m3 12.5 9 5 9-5M3 16.5l9 5 9-5"/>',
  users: '<circle class="tone" cx="9" cy="8" r="3.5"/><circle cx="9" cy="8" r="3.5"/><path d="M3 20c.6-3.4 3-5.5 6-5.5s5.4 2.1 6 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.6.8 2.7 2.6 3 5.2"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle class="tone" cx="15" cy="7" r="2.3"/><circle cx="15" cy="7" r="2.3"/><circle class="tone" cx="9" cy="17" r="2.3"/><circle cx="9" cy="17" r="2.3"/>',
  logout: '<path d="M14 4h3a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3h-3"/><path d="M10 8l-4 4 4 4M6 12h9"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  pause: '<circle class="tone" cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="8.5"/><path d="M10 9v6M14 9v6"/>',
  board: '<rect class="tone" x="3" y="4" width="5" height="16" rx="1.5"/><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/>',
  sidebar: '<rect class="tone" x="3" y="4" width="6" height="16" rx="2"/><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16M14 10l-2 2 2 2"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  open: '<circle class="tone" cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="8.5"/>',
  progress: '<circle cx="12" cy="12" r="8.5"/><path class="tone" d="M12 3.5a8.5 8.5 0 0 1 0 17z"/><path d="M12 3.5v17" />',
  late: '<circle class="tone" cx="12" cy="13" r="8"/><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2.5h6"/>',
  soon: '<rect class="tone" x="3" y="5" width="18" height="16" rx="3"/><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4M12 13v3l2 1"/>',
  done: '<circle class="tone" cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.4 2.4 4.6-4.8"/>',
  cancelled: '<circle class="tone" cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="8.5"/><path d="m9 9 6 6M15 9l-6 6"/>',
  sap: '<rect class="tone" x="3" y="6" width="18" height="12" rx="3"/><rect x="3" y="6" width="18" height="12" rx="3"/><path d="M7 15h10M7 9h5"/><path d="m15 8 2 2-2 2"/>',
  info: '<circle class="tone" cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  key: '<circle class="tone" cx="8" cy="15" r="4"/><circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l2 2M14 9l1.5 1.5"/>',
  play: '<circle class="tone" cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l6-3.5z"/>',
  stop: '<rect class="tone" x="4" y="4" width="16" height="16" rx="4"/><rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8.5 12.2 2.4 2.4 4.6-4.8"/>',
  screen: '<rect class="tone" x="3" y="4" width="18" height="12" rx="2"/><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path class="tone" d="M4 15v2a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-2z"/><path d="M4 15v2a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-2"/>',
  file: '<path class="tone" d="M6 3h8l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M6 3h8l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M14 3v5h5M8 13h8M8 17h5"/>',
  trash: '<path class="tone" d="M6 7h12l-1 12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z"/><path d="M4 7h16M9 7V4.5h6V7M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M10 11v6M14 11v6"/>',
  edit: '<path class="tone" d="M4 20h4L19 9l-4-4L4 16z"/><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/>',
  decision: '<path class="tone" d="M12 3 4 7v4c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V7z"/><path d="M12 3 4 7v4c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V7z"/><path d="M9 12h6M12 9v6"/>',
  clock: '<circle class="tone" cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  pin: '<path class="tone" d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z"/><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z"/><circle cx="12" cy="10" r="2.3"/>',
  series: '<rect class="tone" x="3" y="5" width="18" height="16" rx="3"/><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/><path d="M8.5 15.5a3.5 3.5 0 1 0 1-2.5M8.5 12.5v1.5H10"/>',
  filter: '<path class="tone" d="M4 5h16l-6 7.5V19l-4 2v-8.5z"/><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4"/><path d="M12 8v4l3 2"/>',
  comment: '<path class="tone" d="M4 5h16v11H9l-5 4z"/><path d="M4 5h16v11H9l-5 4z"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  chart: '<rect class="tone" x="3" y="3" width="18" height="18" rx="4"/><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 16v-3.5M12 16V8M16 16v-5.5"/>',
  tag: '<path class="tone" d="M3 12V4.5A1.5 1.5 0 0 1 4.5 3H12l9 9-9 9z"/><path d="M3 12V4.5A1.5 1.5 0 0 1 4.5 3H12l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  inbox: '<path class="tone" d="M4 14h4l1.5 2.5h5L16 14h4v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M4 14h4l1.5 2.5h5L16 14h4v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M12 3.5v7M9 8l3 3 3-3"/>',
  send: '<path class="tone" d="M20.5 3.5 3.5 10l6.5 3.5z"/><path d="M20.5 3.5 3.5 10l6.5 3.5 3.5 7zM10 13.5l10.5-10"/>',
  phone: '<path class="tone" d="M6 3.5h3l1.5 4.5-2 1.5a11 11 0 0 0 6 6l1.5-2 4.5 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4 5.7 2 2 0 0 1 6 3.5z"/><path d="M6 3.5h3l1.5 4.5-2 1.5a11 11 0 0 0 6 6l1.5-2 4.5 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4 5.7 2 2 0 0 1 6 3.5z"/>',
  mail: '<rect class="tone" x="3" y="5" width="18" height="14" rx="3"/><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7.5 8 5.5 8-5.5"/>',
};
export const icon = (n) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const spinner = '<span class="spinner" aria-hidden="true"></span>';
export const initials = (p) => (p?.full_name || p?.username || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
export const pad = (n) => String(n).padStart(2, '0');
// Monthly series: rule 'w1-1' = 1st Monday … 'wL-5' = last Friday (1 = Monday), 'd5' = the 5th, 'dL' = last day of the month.
export const MONTHLY_RE = /^(w[1-4L]-[1-7]|d([1-9]|1[0-9]|2[0-8]|L))$/;
export function monthlyDate(rule, y, m) { // the meeting day of that month (m = 0…11)
  if (rule[0] === 'd') return new Date(y, m, rule === 'dL' ? new Date(y, m + 1, 0).getDate() : Number(rule.slice(1)), 12);
  const [wk, dow] = rule.slice(1).split('-'), js = Number(dow) % 7; // JS: 0 = Sunday
  if (wk === 'L') { const d = new Date(y, m + 1, 0, 12); while (d.getDay() !== js) d.setDate(d.getDate() - 1); return d; }
  const d = new Date(y, m, 1, 12); while (d.getDay() !== js) d.setDate(d.getDate() + 1);
  d.setDate(d.getDate() + 7 * (Number(wk) - 1)); return d;
}
export function nextMonthly(rule, from = new Date()) { // first meeting day on or after `from`
  if (!MONTHLY_RE.test(rule || '')) return null;
  const f = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 12);
  for (let k = 0; k < 13; k++) { const d = monthlyDate(rule, f.getFullYear(), f.getMonth() + k); if (d >= f) return d; }
  return null;
}
export function monthlyLabel(rule) {
  if (!MONTHLY_RE.test(rule || '')) return '';
  if (rule[0] === 'd') return rule === 'dL' ? t('mLastDay') : t('mDayN', { n: rule.slice(1) });
  const [wk, dow] = rule.slice(1).split('-');
  return `${t(`wk_${wk}`)} ${new Date(2024, 0, Number(dow), 12).toLocaleDateString(locale(), { weekday: 'long' })}`; // 1 Jan 2024 = Monday
}
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => isoDate(new Date());
export const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return isoDate(d); };
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ───────── Formatting ─────────
export const fmtDate = (iso) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(locale(), { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const fmtDateLong = (iso) => new Date(iso).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const fmtTime = (iso) => new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
export const fmtDateTime = (iso) => `${fmtDate(iso)} · ${fmtTime(iso)}`;
export const daysLate = (due) => Math.round((new Date(`${today()}T12:00:00`) - new Date(`${due}T12:00:00`)) / 864e5);
// 75 → "01:15", 3725 → "1:02:05"
export function fmtDur(sec) {
  const s = Math.max(0, Math.round(sec)), h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}
export const toLocalInput = (iso) => { const d = new Date(iso); return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export const STATUSES = ['open', 'in_progress', 'waiting', 'done', 'cancelled'];
export const OPEN_ST = ['open', 'in_progress', 'waiting'];
export const PRIORITIES = ['low', 'medium', 'high', 'critical'];
const ST_ICON = { open: 'open', in_progress: 'progress', waiting: 'pause', done: 'done', cancelled: 'cancelled' };
export const statusLabel = (s) => t(`st_${s}`);
export const prioLabel = (p) => t(`pr_${p}`);
export const prioLetter = (p) => t(`prl_${p}`);
export function statusBadge(a) {
  const late = a.overdue ?? (['open', 'in_progress', 'waiting'].includes(a.status) && a.due_date && a.due_date < today());
  return `<span class="badge st-${a.status}">${icon(ST_ICON[a.status])}${esc(statusLabel(a.status))}</span>${late ? ` ${lateBadge(a.due_date)}` : ''}`;
}
// "Related to me" (home page and the Actions filter `mine`): actions I own, I created, or raised in a meeting I chair or own.
// kind: '1' = any of them, 'own', 'created', 'meetings'. Call loadMyMeetingIds() first (cached for a minute).
export const MINE_KINDS = ['1', 'own', 'created', 'meetings'];
let myMeetings = { at: 0, ids: [] };
export async function loadMyMeetingIds(force = false) {
  if (!force && Date.now() - myMeetings.at < 60e3) return myMeetings.ids;
  const u = state.profile.id;
  const rows = await q(sb.from('meetings').select('id').or(`chair_id.eq.${u},owner_ids.cs.{${u}}`).limit(2000));
  myMeetings = { at: Date.now(), ids: rows.map((r) => r.id) };
  return myMeetings.ids;
}
export function relatedToMe(x, kind = '1') {
  const u = state.profile.id, ids = myMeetings.ids;
  if (kind === 'own') return x.eq('owner_id', u);
  if (kind === 'created') return x.eq('created_by', u);
  if (kind === 'meetings') return ids.length ? x.in('meeting_id', ids) : x.eq('meeting_id', '00000000-0000-0000-0000-000000000000');
  return x.or([`owner_id.eq.${u}`, `created_by.eq.${u}`, ...(ids.length ? [`meeting_id.in.(${ids.join(',')})`] : [])].join(','));
}

// Overdue by age: 1 = up to 7 days (bright), 2 = 8–30 days, 3 = over 30 days ("to review": quieter, so recent delays stand out).
export const LATE_OLD_DAYS = 30;
export const lateLevel = (due) => { const n = daysLate(due); return n > LATE_OLD_DAYS ? 3 : n > 7 ? 2 : 1; };
export const lateText = (due) => t(lateLevel(due) === 3 ? 'lateOld' : 'lateBy', { n: daysLate(due) });
export const lateBadge = (due) => `<span class="badge late late-${lateLevel(due)}"${lateLevel(due) === 3 ? ` title="${esc(t('lateOldHint'))}"` : ''}>${icon('late')}${esc(lateText(due))}</span>`;
export const prioBadge = (p) => `<span class="badge pr-${p}" title="${esc(prioLabel(p))}"><b aria-hidden="true">${esc(prioLetter(p))}</b>${esc(prioLabel(p))}</span>`;
export const typeBadge = () => ''; // SAP hand-off removed (kept so older imports still work)

// ───────── Feedback ─────────
export function toast(msg, isErr = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.textContent = msg;
  document.getElementById('toast').appendChild(el);
  setTimeout(() => el.remove(), isErr ? 6000 : 3000);
}
export function errText(e) {
  const m = String(e?.message || e || '');
  const code = /^[A-Z_]+$/.test(m) ? m : null;
  if (code && hasKey(code)) return t(code);
  if (e?.code === '23505') return t('DUPLICATE');
  return t('error', { m });
}
export function fail(e) { console.error(e); toast(errText(e), true); }
export async function busy(btn, fn, label = t('saving')) {
  const html = btn.innerHTML; btn.disabled = true; btn.innerHTML = spinner + ' ' + esc(label);
  try { return await fn(); } catch (e) { fail(e); return undefined; } finally { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = html; } }
}
export async function q(promise) { const { data, error, count } = await promise; if (error) throw error; return count !== undefined && count !== null && data === null ? count : data; }
// Show an error under a field (design-system §6) and focus it.
export function fieldError(input, msg) {
  const box = input.closest('.field'); if (!box) return;
  let err = box.querySelector('.err');
  if (!msg) { input.removeAttribute('aria-invalid'); err?.remove(); return; }
  if (!err) { err = document.createElement('span'); err.className = 'err'; err.id = `err-${Math.random().toString(36).slice(2, 9)}`; box.appendChild(err); }
  err.textContent = msg; input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', err.id);
}
export function validate(form, rules) {
  let first = null;
  for (const [name, check] of Object.entries(rules)) {
    const el = form.elements[name]; if (!el) continue;
    const msg = check(String(el.value ?? '').trim());
    fieldError(el, msg || null);
    if (msg && !first) first = el;
  }
  first?.focus();
  return !first;
}

// ───────── Access ─────────
export const isAdmin = () => state.profile?.role === 'admin';
// KPI page and dashboard KPI sections: administrators and people ticked in Admin › Users (KPIs stay visible in meetings).
// KPIs page / dashboard KPIs: the projects ticked "KPIs" in Admin › Users (JPH row = every project); admins: all.
export function kpiProjectIds() {
  const all = state.projects.filter((p) => p.active && !p.is_global).map((p) => p.id);
  if (isAdmin()) return all;
  const ticked = state.memberships.filter((m) => m.can_see_kpis);
  if (ticked.some((m) => state.projects.find((p) => p.id === m.project_id)?.is_global)) return all;
  return all.filter((id) => ticked.some((m) => m.project_id === id));
}
export const canSeeKpis = () => kpiProjectIds().length > 0;
// Client communications: Managers, and people ticked "Client" in Admin › Users (JPH row = every project); admins: all.
// The JPH level counts as one more project (its own row only).
export function commProjectIds() {
  const everywhere = state.memberships.some((m) => m.can_see_comms && isGlobal(m.project_id));
  return state.projects.filter((p) => p.active && (canSeeAll(p.id) || everywhere || state.memberships.some((m) => m.can_see_comms && m.project_id === p.id)))
    .sort((a, b) => Number(Boolean(a.is_global)) - Number(Boolean(b.is_global))).map((p) => p.id);
}
// Role in a project: its own membership, else the JPH role (a JPH membership = the same role in every project).
export const myRole = (projectId) => (isAdmin() ? 'admin' : state.memberships.find((m) => m.project_id === projectId)?.role
  || state.memberships.find((m) => state.projects.find((p) => p.id === m.project_id)?.is_global)?.role || null);
export const canManage = (projectId) => ['admin', 'manager', 'chair', 'planner'].includes(myRole(projectId));
// Sees everything of the project (else only what is relevant: own actions, series they are part of).
// Define KPIs, SAP KPIs and their targets.
export const canDefineKpis = (projectId) => isAdmin() || myRole(projectId) === 'manager';
export const canSeeAll = (projectId) => ['admin', 'manager'].includes(myRole(projectId));
export const activeProjects = () => state.projects.filter((p) => p.active && !p.is_global);
// The JPH-level "project": actions for all projects and blocs (numbered JPH-0001…).
export const globalProject = () => state.projects.find((p) => p.is_global) || null;
export const isGlobal = (projectId) => Boolean(projectById(projectId)?.is_global);
// Blocs of a project (active, in order); names for a list of ids.
export const blocsOf = (projectId, all = false) => state.blocs.filter((b) => b.project_id === projectId && (all || b.active)).sort((a, b) => a.position - b.position || a.id - b.id);
// Action categories (Build 32): administrators manage the list; inactive ones stay on the actions that use them.
export const categoryName = (id) => state.categories.find((c) => c.id === id)?.name || '';
export const activeCategories = () => state.categories.filter((c) => c.active !== false);
export const categoryTag = (a) => (a.category_name || categoryName(a.category_id) ? `<span class="cat-tag">${icon('tag')}${esc(a.category_name || categoryName(a.category_id))}</span>` : '');
export const blocName = (id) => state.blocs.find((b) => b.id === id)?.name || '?';
export const blocNames = (ids = []) => (ids || []).map(blocName).join(', ');
// Where an action belongs: "JPH" badge, or "CODE · Bloc 7, Bloc 8".
export function levelHtml(a, { showProject = true } = {}) {
  if (a.is_global || isGlobal(a.project_id)) return `<span class="badge jph">${icon('layers')}${esc(t('jphLevel'))}</span>`;
  const p = showProject ? projectById(a.project_id)?.code || a.project_code || '' : '';
  const b = a.bloc_names || blocNames(a.bloc_ids);
  return esc([p, blocsOf(a.project_id).length > 1 || !showProject ? b : ''].filter(Boolean).join(' · '));
}
export const levelText = (a) => (a.is_global || isGlobal(a.project_id) ? t('jphLevel') : [a.project_code || projectById(a.project_id)?.code || '', a.bloc_names || blocNames(a.bloc_ids)].filter(Boolean).join(' · '));
// Bloc checkboxes (hidden when the project has a single bloc, which is then always used).
export function blocChecks(projectId, selected = [], name = 'bloc') {
  const list = blocsOf(projectId);
  if (list.length <= 1) return list.map((b) => `<input type="hidden" name="${name}" value="${b.id}" data-only>`).join('');
  return `<fieldset class="bloc-box"><legend>${esc(t('blocs'))}</legend><div class="chips">${list.map((b) => `<label class="chip check-chip"><input type="checkbox" name="${name}" value="${b.id}" ${selected.includes(b.id) ? 'checked' : ''}><span>${esc(b.name)}</span></label>`).join('')}</div></fieldset>`;
}
export const readBlocs = (root, name = 'bloc') => [...root.querySelectorAll(`[name=${name}]`)].filter((x) => x.type === 'hidden' || x.checked).map((x) => Number(x.value));
// ───────── User groups (teams): no rights, only to organise people ─────────
export const groupsOf = (uid) => state.groups.filter((g) => state.groupMembers.some((m) => m.group_id === g.id && m.user_id === uid));
export const groupMemberIds = (gid) => state.groupMembers.filter((m) => m.group_id === gid).map((m) => m.user_id);
// Chips above a list of person checkboxes (name = inputName): a click ticks the group's members shown in the list (again: unticks).
export function groupChips(inputName) {
  if (!state.groups.length) return '';
  return `<div class="chips group-chips" data-for="${inputName}"><span class="small muted">${esc(t('addGroup'))}</span>${state.groups.map((g) => `<button type="button" class="chip" data-add-group="${g.id}">${icon('users')}${esc(g.name)}</button>`).join('')}</div>`;
}
// Long name lists: a search box + "n selected" above a .check-grid; ticked people listed first (see personChecks).
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function pickerSearch(name) {
  return `<div class="picker-tools"><label class="field grow"><span class="sr">${esc(t('search'))}</span><input class="input sm" type="search" data-pick-search="${name}" placeholder="${esc(t('searchName'))}"></label><span class="small muted" data-pick-count="${name}"></span></div>`;
}
export function personChecks(list, name, selected = []) {
  const sel = new Set(selected);
  const sorted = [...list].sort((a, b) => Number(sel.has(b.id)) - Number(sel.has(a.id)) || (a.full_name || a.username || '').localeCompare(b.full_name || b.username || ''));
  return sorted.map((m) => `<label class="check small" data-pick="${esc(fold(`${m.full_name || ''} ${m.username || ''} ${m.company || ''}`))}"><input type="checkbox" name="${name}" value="${m.id}" ${sel.has(m.id) ? 'checked' : ''}><span>${esc(m.full_name || m.username)}</span></label>`).join('')
    || `<p class="small muted">${esc(t('noMembers'))}</p>`;
}
export function bindPickers(root) {
  const count = (name) => { const c = root.querySelector(`[data-pick-count="${name}"]`); if (c) c.textContent = t('nSelected', { n: root.querySelectorAll(`[name="${name}"]:checked`).length }); };
  root.querySelectorAll('[data-pick-search]').forEach((inp) => {
    const name = inp.dataset.pickSearch;
    inp.oninput = () => { const q = fold(inp.value.trim()); root.querySelectorAll(`[name="${name}"]`).forEach((c) => { const l = c.closest('[data-pick]'); if (l) l.hidden = Boolean(q) && !l.dataset.pick.includes(q); }); };
    inp.onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); };
    count(name);
  });
  root.addEventListener('change', (e) => { if (e.target.matches?.('input[type=checkbox][name]')) count(e.target.name); });
}
export function bindGroupChips(root) {
  root.querySelectorAll('.group-chips').forEach((box) => box.querySelectorAll('[data-add-group]').forEach((b) => (b.onclick = () => {
    const ids = new Set(groupMemberIds(Number(b.dataset.addGroup)));
    const boxes = [...root.querySelectorAll(`[name=${box.dataset.for}]`)].filter((c) => ids.has(c.value) && !c.disabled);
    if (!boxes.length) return toast(t('groupNobodyHere'), true);
    const on = !boxes.every((c) => c.checked);
    boxes.forEach((c) => { c.checked = on; c.dispatchEvent(new Event('change', { bubbles: true })); });
  })));
}
// ───────── People table: one row per person, one tick column per role (series / meeting dialogs) ─────────
// cols: [{ key, label, ids (selectable people; null = everyone in the list), selected, implied: [keys] }]
// Checkboxes are named after the column key (value = user id), so the dialogs read them as before.
export function peopleTable(id, people, cols) {
  const byId = new Map(people.map((p) => [p.id, p]));
  const sel = Object.fromEntries(cols.map((c) => [c.key, new Set(c.selected || [])]));
  const rank = (p) => (cols.some((c) => sel[c.key].has(p.id)) ? 0 : cols.some((c) => c.ids && !c.ids.has(p.id)) ? 2 : 1);
  const nm = (p) => p.full_name || p.username || '';
  const list = [...byId.values()].sort((a, b) => rank(a) - rank(b) || nm(a).localeCompare(nm(b)));
  const one = cols.length === 1;
  const gcols = `minmax(0,1fr) ${cols.map(() => 'var(--pt-col)').join(' ')}`;
  const cell = (c, p) => {
    const can = !c.ids || c.ids.has(p.id);
    const box = `<input type="checkbox" name="${c.key}" value="${p.id}" ${sel[c.key].has(p.id) ? 'checked' : ''} ${can ? '' : 'disabled hidden'} aria-label="${esc(`${nm(p)} · ${c.label}`)}">`;
    return `<span class="pt-cell">${box}${c.implied ? `<span class="pt-implied" hidden title="${esc(t('ptImpliedHint'))}">${icon('check')}${esc(t('ptAlready'))}</span>` : ''}${can ? '' : `<span class="pt-na" title="${esc(t('ptNotInProject'))}">·</span>`}</span>`;
  };
  return `<div class="ptable" id="${id}" data-pt-cols="${cols.map((c) => c.key).join(',')}">
    <div class="pt-tools"><label class="field grow"><span class="sr">${esc(t('search'))}</span><input class="input sm" type="search" data-pt-search placeholder="${esc(t('searchName'))}"></label>
      <div class="pt-show" role="group" aria-label="${esc(t('ptShow'))}"><button type="button" data-pt-show="on" aria-pressed="true">${esc(t('ptTickedFirst'))}</button><button type="button" data-pt-show="all" aria-pressed="false">${esc(t('ptEveryone'))}</button></div>
      <span data-pt-extra></span></div>
    ${state.groups.length ? `<div class="chips pt-groups"><span class="small muted">${esc(t('addGroup'))}</span>${state.groups.map((g) => `<span class="pt-g"><button type="button" class="chip" data-pt-group="${g.id}" aria-haspopup="${one ? 'false' : 'menu'}">${icon('users')}${esc(g.name)}${one ? '' : ' ▾'}</button></span>`).join('')}</div>` : ''}
    <div class="pt-box" style="--pt-grid:${gcols}">
      <div class="pt-row pt-head"><span>${esc(t('name'))}</span>${cols.map((c) => `<span>${esc(c.label)}<b data-pt-count="${c.key}">0</b></span>`).join('')}</div>
      <div class="pt-body">${list.map((p) => `<div class="pt-row" data-pt-row="${p.id}" data-pick="${esc(fold(`${nm(p)} ${p.username || ''} ${p.company || ''}`))}" data-rank="${rank(p)}"><span class="pt-name">${esc(nm(p))}${p.company ? `<small>${esc(p.company)}</small>` : ''}</span>${cols.map((c) => cell(c, p)).join('')}</div>`).join('') || `<p class="small muted pt-empty">${esc(t('noMembers'))}</p>`}</div>
    </div></div>`;
}
export function bindPeopleTable(root, id, cols) {
  const box = root.querySelector(`#${id}`); if (!box) return;
  const body = box.querySelector('.pt-body');
  const sync = () => {
    cols.forEach((c) => { const n = box.querySelector(`[data-pt-count="${c.key}"]`); if (n) n.textContent = [...box.querySelectorAll(`[name="${c.key}"]:checked`)].filter((x) => !(c.implied && x.closest('.pt-cell').querySelector('.pt-implied:not([hidden])'))).length; });
    box.querySelectorAll('[data-pt-row]').forEach((r) => {
      const on = [...r.querySelectorAll('input:checked')].length > 0;
      r.classList.toggle('on', on);
      cols.filter((c) => c.implied).forEach((c) => {
        const imp = c.implied.some((k) => r.querySelector(`[name="${k}"]:checked`));
        const inp = r.querySelector(`[name="${c.key}"]`); const lab = inp?.parentElement.querySelector('.pt-implied');
        if (!inp || !lab) return;
        inp.hidden = imp || inp.disabled;
        lab.hidden = !imp;
      });
    });
  };
  const order = (ticked) => {
    const rows = [...body.querySelectorAll('[data-pt-row]')];
    const nm = (r) => r.querySelector('.pt-name').firstChild.textContent;
    rows.sort((a, b) => (ticked ? Number(!a.classList.contains('on')) - Number(!b.classList.contains('on')) || Number(a.dataset.rank === '2') - Number(b.dataset.rank === '2') : 0) || nm(a).localeCompare(nm(b)));
    rows.forEach((r) => body.appendChild(r));
  };
  box.querySelectorAll('[data-pt-show]').forEach((b) => (b.onclick = () => { box.querySelectorAll('[data-pt-show]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); order(b.dataset.ptShow === 'on'); }));
  const s = box.querySelector('[data-pt-search]');
  s.oninput = () => { const q = fold(s.value.trim()); box.querySelectorAll('[data-pt-row]').forEach((r) => (r.hidden = Boolean(q) && !r.dataset.pick.includes(q))); };
  s.onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); };
  box.addEventListener('change', (e) => { if (e.target.matches('input[type=checkbox]')) sync(); });
  // Group chip: one column = toggle that group; several columns = a small menu (add as attendees / owners / viewers).
  const addGroup = (gid, key) => {
    const ids = new Set(groupMemberIds(gid));
    const boxes = [...box.querySelectorAll(`[name="${key}"]`)].filter((c) => ids.has(c.value) && !c.disabled);
    if (!boxes.length) return toast(t('groupNobodyHere'), true);
    const on = !boxes.every((c) => c.checked);
    boxes.forEach((c) => (c.checked = on));
    sync();
  };
  const closeMenus = () => box.querySelectorAll('.pt-menu').forEach((m) => m.remove());
  box.querySelectorAll('[data-pt-group]').forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const gid = Number(b.dataset.ptGroup);
    if (cols.length === 1) return addGroup(gid, cols[0].key);
    const had = b.parentElement.querySelector('.pt-menu'); closeMenus(); if (had) return;
    const m = document.createElement('span'); m.className = 'pt-menu'; m.setAttribute('role', 'menu');
    m.innerHTML = cols.map((c) => `<button type="button" role="menuitem" data-k="${c.key}">${esc(c.groupLabel || c.label)}</button>`).join('');
    m.querySelectorAll('button').forEach((x) => (x.onclick = (ev) => { ev.stopPropagation(); closeMenus(); addGroup(gid, x.dataset.k); }));
    b.parentElement.appendChild(m);
  }));
  box.closest('dialog')?.addEventListener('click', closeMenus);
  sync();
  return { sync, order: () => order(box.querySelector('[data-pt-show="on"]').getAttribute('aria-pressed') === 'true') };
}
// ───────── Meeting series (actions belong to one) ─────────
export async function refreshSeries() {
  const { data, error } = await sb.from('meeting_series').select('id, name, project_id, active, include_jph').order('name');
  if (!error) state.series = data || [];
  return state.series;
}
export const seriesName = (id) => state.series.find((s) => s.id === id)?.name || '';
export const seriesLabel = (s) => `${projectById(s.project_id)?.code || ''} · ${s.name}`;
// Series an action of this project can belong to: the project's own series and the JPH-level ones.
export const seriesFor = (projectId) => state.series.filter((s) => s.active !== false && (s.project_id === projectId || isGlobal(s.project_id)));
export const managedProjects = () => activeProjects().filter((p) => canManage(p.id));
// Projects a meeting / series can be organised for: the managed projects, plus the JPH level (administrators).
// New meetings and series: chairs and administrators (JPH level: administrators).
export const canCreateMeeting = (projectId) => isAdmin() || ['manager', 'chair', 'planner'].includes(myRole(projectId));
export const meetingProjects = () => [...activeProjects().filter((p) => canCreateMeeting(p.id)), ...(globalProject() && canCreateMeeting(globalProject().id) ? [globalProject()] : [])];
// Meeting owners edit, invite, start, run and close it; owners and the project's chairs take notes, decisions and actions.
export const isMeetingOwner = (m) => isAdmin() || (m?.owner_ids || []).includes(state.profile?.id) || m?.chair_id === state.profile?.id;
export const canNoteMeeting = (m) => isMeetingOwner(m) || ['manager', 'chair'].includes(myRole(m?.project_id));
export const projectLabel = (p) => (p?.is_global ? t('jphLevelOption') : `${p?.code || ''} · ${p?.name || ''}`);
// JPH-level meetings: the follow-up also covers the open actions of the ticked blocs (any project); none = JPH-level only.
export function jphBlocChecks(selected = [], name = 'bloc') {
  const list = activeProjects().flatMap((p) => blocsOf(p.id).map((b) => ({ ...b, label: `${p.code} · ${b.name}` })));
  if (!list.length) return '';
  return `<fieldset class="bloc-box"><legend>${esc(t('jphFollowBlocs'))}</legend><div class="chips">${list.map((b) => `<label class="chip check-chip"><input type="checkbox" name="${name}" value="${b.id}" ${selected.includes(b.id) ? 'checked' : ''}><span>${esc(b.label)}</span></label>`).join('')}</div><p class="small muted" style="margin:6px 0 0">${esc(t('jphFollowHint'))}</p></fieldset>`;
}
export const projectById = (id) => state.projects.find((p) => p.id === id);
export const personName = (id) => (id ? state.people[id]?.full_name || state.people[id]?.username || '—' : '—');

// Project members (for owner / attendee pickers), cached per project.
const memberCache = {};
export async function projectMembers(projectId, refresh = false) {
  if (!refresh && memberCache[projectId]) return memberCache[projectId];
  if (isGlobal(projectId)) { // JPH level: everyone can be invited
    memberCache[projectId] = Object.values(state.people).filter((p) => p.active !== false).map((p) => ({ ...p, id: p.id }))
      .sort((a, b) => (a.full_name || a.username || '').localeCompare(b.full_name || b.username || ''));
    return memberCache[projectId];
  }
  // Members of the project plus people with a JPH role (they belong to every project).
  const G = globalProject();
  const rows = await q(sb.from('project_members').select('user_id, role, project_id').in('project_id', [projectId, ...(G ? [G.id] : [])]));
  const own = rows.filter((r) => r.project_id === projectId);
  const all = [...own, ...rows.filter((r) => r.project_id !== projectId && !own.some((o) => o.user_id === r.user_id))];
  memberCache[projectId] = all.map((r) => ({ ...r, ...(state.people[r.user_id] || {}), id: r.user_id }))
    .filter((p) => p.active !== false).sort((a, b) => (a.full_name || '').localeCompare(b.full_name || ''));
  return memberCache[projectId];
}
export function clearMemberCache() { for (const k of Object.keys(memberCache)) delete memberCache[k]; }

// ───────── Shell: sidebar (desktop), top bar + bottom nav (phone) ─────────
function navItems() {
  return [
    ['dashboard', '#/', 'dashboard', t('dashboard')],
    ['meetings', '#/meetings', 'calendar', t('meetings')],
    ['actions', '#/actions', 'actions', t('actions')],
    ...(canSeeKpis() ? [['kpis', '#/kpis', 'chart', t('kpis')]] : []),
    ...(commProjectIds().length ? [['comms', '#/comms', 'mail', t('cmNav')]] : []),
    ...(isAdmin() ? [['admin', '#/admin', 'shield', t('admin')]] : []),
  ];
}
export function langRow() {
  return `<div class="lang-row" role="group" aria-label="${esc(t('language'))}">${LANGS.map((l) => `<button class="btn ghost" type="button" data-lang="${l}" lang="${l}" aria-pressed="${l === getLang()}">${LANG_NAMES[l]}</button>`).join('')}</div>`;
}
// Display size per device: compact / normal / large (scales the whole page).
const SIZES = { compact: 0.9, normal: 1, large: 1.15 };
export function displaySize() { try { return SIZES[localStorage.getItem('size')] ? localStorage.getItem('size') : 'normal'; } catch { return 'normal'; } }
export function applySize(v = displaySize()) {
  document.documentElement.style.zoom = SIZES[v] === 1 ? '' : String(SIZES[v]);
  fitHeight();
  document.documentElement.dataset.size = v;
}
// Full-height parts (menu, login, meeting mode) use --full-h: the window height in page pixels at this zoom,
// measured in pixels because browsers disagree on how vh units behave under zoom.
function fitHeight() {
  const z = Number(document.documentElement.style.zoom) || 1;
  document.documentElement.style.setProperty('--full-h', `${Math.round(window.innerHeight / z)}px`);
}
window.addEventListener('resize', fitHeight);
export function setSize(v) { try { localStorage.setItem('size', v); } catch { /* ignore */ } applySize(v); window.dispatchEvent(new Event('resize')); }
export const sizeRow = () => `<div class="lang-row size-row" role="group" aria-label="${esc(t('displaySize'))}">${Object.keys(SIZES).map((k) => `<button class="btn ghost" type="button" data-size="${k}" aria-pressed="${k === displaySize()}" title="${esc(t(`size_${k}`))}"><span class="sz sz-${k}" aria-hidden="true">A</span><span class="sr">${esc(t(`size_${k}`))}</span></button>`).join('')}</div>`;
applySize();
// Look (visual template): organisation default in Admin › Settings, personal choice per device in My account.
// 'classic' is the base design (Executive since the 2026-11 redesign); a saved 'executive' means the same.
export const LOOKS = ['classic', 'engineering', 'corporate', 'soft'];
const normLook = (v) => (v === 'executive' ? 'classic' : v);
const LOOK_FONTS = {
  executive: 'family=Inter+Tight:wght@600;700',
  engineering: 'family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500;600',
  soft: 'family=Manrope:wght@400;500;600;700;800',
};
export function myLook() { try { const v = normLook(localStorage.getItem('look')); return LOOKS.includes(v) ? v : ''; } catch { return ''; } }
export const orgLook = () => (LOOKS.includes(normLook(state.settings?.look)) ? normLook(state.settings.look) : 'classic');
export const currentLook = () => myLook() || orgLook();
export function applyLook(v = currentLook()) {
  document.documentElement.dataset.look = v;
  if (LOOK_FONTS[v] && !document.getElementById(`font-${v}`)) {
    const l = document.createElement('link'); l.id = `font-${v}`; l.rel = 'stylesheet';
    l.href = `https://fonts.googleapis.com/css2?${LOOK_FONTS[v]}&display=swap`; document.head.appendChild(l);
  }
}
export function setMyLook(v) { try { if (v) localStorage.setItem('look', v); else localStorage.removeItem('look'); } catch { /* ignore */ } applyLook(); window.dispatchEvent(new Event('resize')); }
// Picker: name="look"; with `withDefault`, an "organisation default" option (value "").
const LOOK_SWATCH = {
  classic: ['#F5F7FB', '#253C8D', '#FFFFFF', '#E3E8F0'],
  engineering: ['#F3F5F8', '#9AA5B6', '#FFFFFF', '#0483BA'], corporate: ['#E2EEEF', '#253C8D', '#F8FCFD', '#0483BA'], soft: ['#F3F6FB', '#253C8D', '#FFFFFF', '#E6EEFB'],
};
export function lookPicker(current, withDefault = false) {
  const opt = (v, title, desc, sw) => `<label class="look-opt"><input type="radio" name="look" value="${v}" ${current === v ? 'checked' : ''}>
    <span class="look-swatch" aria-hidden="true" style="background:${sw[0]}"><i style="background:${sw[1]}"></i><i style="background:${sw[2]};border:1px solid #DDE3EC"></i><i style="background:${sw[3]}"></i></span>
    <strong>${esc(title)}</strong><span class="small muted">${esc(desc)}</span></label>`;
  return `<div class="look-grid" role="radiogroup" aria-label="${esc(t('look'))}">
    ${withDefault ? opt('', t('lookDefault'), t('lookDefaultHint', { l: t(`look_${orgLook()}`) }), LOOK_SWATCH[orgLook()]) : ''}
    ${LOOKS.map((v) => opt(v, t(`look_${v}`), t(`look_${v}_hint`), LOOK_SWATCH[v])).join('')}</div>`;
}
applyLook(myLook() || 'classic');
function userMenu(id) {
  const p = state.profile;
  return `<div class="menu" id="${id}" hidden>
    <div class="menu-who"><strong>${esc(p.full_name || p.username)}</strong><div class="small muted">${esc(p.username)}</div></div>
    ${langRow()}
    <div class="menu-label small muted">${esc(t('displaySize'))}</div>${sizeRow()}
    <a class="btn ghost" href="#/me">${icon('me')}${esc(t('myAccount'))}</a>
    <button class="btn ghost" type="button" data-act="guide">${icon('file')}${esc(t('userGuide'))}</button>
    <button class="btn ghost" type="button" data-act="logout">${icon('logout')}${esc(t('signOut'))}</button>
  </div>`;
}
const brand = (cls = '') => `<a class="brand ${cls}" href="#/"><img class="brand-mini" src="icons/icon.svg" alt="" width="36" height="36"><img class="brand-logo" src="brand/jesa-logo.png" alt="JESA" width="379" height="88"><span class="brand-sep" aria-hidden="true"></span><span class="brand-name">${esc(t('appName'))}</span>${siteBadge()}</a>`;
// Site badge next to the app name for people working in JPH (every project is a JPH project today).
function siteBadge() {
  const G = globalProject();
  if (!G || !state.profile || !(isAdmin() || state.memberships.length)) return '';
  return `<span class="site-badge" title="${esc(t('siteBadgeHint'))}">${esc(G.code)}</span>`;
}
export function shell(active, content) {
  const items = navItems();
  const p = state.profile;
  // Desktop: one header bar (brand · navigation · account) and a full-width page. Phones: top bar + bottom navigation.
  return `<a class="skip" href="#main">${esc(t('skip'))}</a><div class="shell">
    <header class="appbar">
      <div class="appbar-in">
        ${brand()}
        <nav class="top-links" aria-label="${esc(t('mainNav'))}">${items.map(([k, href, ic, lbl]) => `<a class="top-link" href="${href}"${k === active ? ' aria-current="page"' : ''}>${icon(ic)}<span>${esc(lbl)}</span></a>`).join('')}</nav>
        <div style="position:relative">
          <button class="btn ghost user-btn" type="button" data-menu="m1" aria-haspopup="true" aria-expanded="false">
            <span class="avatar" aria-hidden="true">${esc(initials(p))}</span><span class="user-who"><span class="user-name">${esc(p.full_name || p.username)}</span><span class="small muted">${esc(isAdmin() ? t('roleAdmin') : t('roleUser'))}</span></span>${icon('down')}
          </button>${userMenu('m1')}
        </div>
      </div>
    </header>
    <div class="main-col">
      <header class="topbar">
        ${brand('grow')}
        <div style="position:relative"><button class="btn ghost icon-btn" type="button" data-menu="m2" aria-haspopup="true" aria-expanded="false" aria-label="${esc(t('menu'))}"><span class="avatar" aria-hidden="true">${esc(initials(p))}</span></button>${userMenu('m2')}</div>
      </header>
      ${navigator.onLine ? '' : `<div class="banner" role="status">${esc(t('offline'))}</div>`}
      <main id="main" class="page">${content}</main>
    </div>
  </div>
  <nav class="bottom-nav" aria-label="${esc(t('mainNav'))}">${items.map(([k, href, ic, lbl]) =>
    `<a href="${href}" class="nav-item"${k === active ? ' aria-current="page"' : ''}><span class="nav-ic">${icon(ic)}</span><span class="nav-lbl">${esc(lbl)}</span></a>`).join('')}</nav>`;
}
function closeMenus() {
  $app.querySelectorAll('.menu').forEach((m) => (m.hidden = true));
  $app.querySelectorAll('[data-menu]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}
export function bindLang(root = $app, after = rerender) {
  root.querySelectorAll('[data-lang]').forEach((b) => (b.onclick = () => {
    setLang(b.dataset.lang);
    if (state.profile) {
      state.profile.language = b.dataset.lang;
      sb.rpc('update_my_prefs', { p_language: b.dataset.lang, p_email: state.profile.email, p_reminders: state.profile.reminders })
        .then(({ error }) => error && console.warn(error));
    }
    after();
  }));
}
// Left menu: full or collapsed to icons (remembered on this device).
function sideCollapsed() { try { return localStorage.getItem('side') === 'collapsed'; } catch { return false; } }
export function bindShell() {
  const st = document.getElementById('sideToggle');
  if (st) st.onclick = () => {
    const shellEl = $app.querySelector('.shell');
    const now = !shellEl.classList.contains('side-collapsed');
    shellEl.classList.toggle('side-collapsed', now);
    try { localStorage.setItem('side', now ? 'collapsed' : 'open'); } catch { /* ignore */ }
    st.setAttribute('aria-expanded', String(!now)); st.setAttribute('aria-label', t(now ? 'showMenu' : 'hideMenu')); st.title = t(now ? 'showMenu' : 'hideMenu');
    window.dispatchEvent(new Event('resize')); // let charts fit the new width
  };
  $app.querySelectorAll('[data-menu]').forEach((btn) => {
    const menu = document.getElementById(btn.dataset.menu);
    btn.onclick = (e) => {
      e.stopPropagation();
      const open = menu.hidden; closeMenus(); menu.hidden = !open; btn.setAttribute('aria-expanded', String(open));
      if (open) document.addEventListener('click', closeMenus, { once: true });
    };
    menu.onclick = (e) => e.stopPropagation();
  });
  bindLang();
  $app.querySelectorAll('[data-size]').forEach((b) => (b.onclick = () => {
    setSize(b.dataset.size);
    $app.querySelectorAll('[data-size]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.size === b.dataset.size)));
  }));
  $app.querySelectorAll('[data-act=logout]').forEach((b) => (b.onclick = () => sb.auth.signOut()));
  $app.querySelectorAll('[data-act=guide]').forEach((b) => (b.onclick = () => { closeMenus(); guideDialog(); }));
}
// ───────── User guide (PDFs in the private Storage bucket "guides", signed-in users only) ─────────
const GUIDE_FILES = [['fr', 'guide-utilisateur-fr', 'Français'], ['en', 'user-guide-en', 'English'], ['ar', 'user-guide-ar', 'العربية']];
let guideNames = null; // base name → stored file name (a dashboard re-upload may add "_1")
async function guideFileName(base) {
  if (!guideNames) {
    const { data, error } = await sb.storage.from('guides').list('', { limit: 100 });
    if (error) throw error;
    guideNames = {};
    for (const f of data || []) {
      const m = /^(.*?)(_\d+)?\.pdf$/i.exec(f.name);
      if (m && (!guideNames[m[1]] || f.name === `${m[1]}.pdf`)) guideNames[m[1]] = f.name;
    }
  }
  return guideNames[base];
}
export function guideDialog() {
  const mine = getLang() === 'en' ? 'en' : 'fr';
  const order = [...GUIDE_FILES].sort((a, b) => (a[0] === mine ? -1 : b[0] === mine ? 1 : 0));
  openDialog(`<div class="stack">${dialogHead(t('userGuide'), esc(t('userGuideHint')))}
    <ul class="guide-list">${order.map(([code, base, label]) => `<li>
      <span class="guide-ic" aria-hidden="true">${icon('file')}</span>
      <span class="guide-name"><strong${code === 'ar' ? ' lang="ar"' : ''}>${esc(label)}</strong><span class="small muted">PDF · 17 ${esc(t('guidePages'))}</span></span>
      <button class="btn" type="button" data-guide="${base}" data-mode="open">${esc(t('guideOpen'))}</button>
      <button class="btn ghost icon-btn" type="button" data-guide="${base}" data-mode="save" aria-label="${esc(t('download'))} · ${esc(label)}" title="${esc(t('download'))}">${icon('download')}</button>
    </li>`).join('')}</ul>
    <div class="dialog-foot"><button class="btn" type="button" data-close>${esc(t('close'))}</button></div></div>`, (d) => {
    d.querySelectorAll('[data-guide]').forEach((b) => (b.onclick = async () => {
      // Open the tab now (inside the click) so the browser does not block it, then point it at the file.
      const win = b.dataset.mode === 'open' ? window.open('', '_blank') : null;
      b.disabled = true;
      try {
        const name = await guideFileName(b.dataset.guide);
        if (!name) throw new Error(t('guideMissing'));
        if (win) {
          const { data, error } = await sb.storage.from('guides').createSignedUrl(name, 600);
          if (error) throw error;
          win.location.href = data.signedUrl;
        } else {
          const { data, error } = await sb.storage.from('guides').download(name);
          if (error) throw error;
          saveBlob(data, `JESA-AM-BU-Meetings-${name.replace(/_\d+(?=\.pdf$)/i, '')}`);
        }
      } catch (e) { win?.close(); toast(e.message || String(e), true); }
      finally { b.disabled = false; }
    }));
  }, 'narrow');
}
export function render(active, content) {
  const y = window.scrollY, fresh = !state.keepScroll && !state.refreshing;
  $app.innerHTML = shell(active, content); bindShell();
  if (fresh) pageEnter(document.getElementById('main'));
  window.scrollTo(0, state.keepScroll ? y : 0); // a live refresh keeps the reader's place
  state.keepScroll = false;
  markLive();
}

// ───────── Real-time: refresh the current screen when its data changes (Supabase Realtime) ─────────
// The callback waits while someone is typing or a dialog is open, so nothing they are doing is lost.
let liveChannel = null, liveFn = null, liveTimer = null, liveOk = false;
export function live(tables, onChange) {
  stopLive();
  if (!sb) return;
  liveFn = onChange;
  liveChannel = sb.channel(`live-${Math.random().toString(36).slice(2)}`);
  for (const table of tables) liveChannel.on('postgres_changes', { event: '*', schema: 'public', table }, () => { clearTimeout(liveTimer); liveTimer = setTimeout(runLive, 700); });
  liveChannel.subscribe((status) => { liveOk = status === 'SUBSCRIBED'; markLive(); });
}
function runLive() {
  if (!liveFn) return;
  const a = document.activeElement;
  const busyTyping = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && $app.contains(a);
  if (document.querySelector('dialog[open]') || busyTyping) { liveTimer = setTimeout(runLive, 1500); return; }
  state.keepScroll = true; state.refreshing = true; // refreshing: entrance motion is not replayed
  const before = snapshotRows();
  Promise.resolve(liveFn()).then(() => glowChanged(before)).catch((e) => console.warn(e)).finally(() => { state.keepScroll = false; state.refreshing = false; });
}
export function stopLive() {
  clearTimeout(liveTimer); liveFn = null; liveOk = false;
  if (liveChannel) { sb.removeChannel(liveChannel); liveChannel = null; }
  markLive();
}
function markLive() {
  let el = document.getElementById('liveDot');
  if (!el) { el = document.createElement('div'); el.id = 'liveDot'; el.className = 'live-dot'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.hidden = !liveOk;
  el.innerHTML = `<span aria-hidden="true"></span>${esc(t('liveOn'))}`;
  el.title = t('liveHint');
}

// ───────── Motion (transform / opacity only; everything is skipped with "reduce motion") ─────────
export const motionOk = () => !matchMedia('(prefers-reduced-motion: reduce)').matches;
const replay = (el, cls) => { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); el.addEventListener('animationend', () => el.classList.remove(cls), { once: true }); };
// New page: content fades in and rises a little; overdue badges pulse once while the page is new.
let enterTimer = null;
function pageEnter(main) {
  if (!main || !motionOk()) return;
  main.classList.add('page-enter');
  clearTimeout(enterTimer); enterTimer = setTimeout(() => main.classList.remove('page-enter'), 2500);
}
// Live refresh: rows whose content changed glow softly, so everyone sees what moved.
const ROW_SEL = '[data-action],[data-fu],[data-meeting-row],[data-comm]';
const rowKey = (el) => `${el.dataset.action || ''}|${el.dataset.fu || ''}|${el.dataset.meetingRow || ''}|${el.dataset.comm || ''}`;
function snapshotRows() {
  const m = new Map();
  $app.querySelectorAll(ROW_SEL).forEach((el) => m.set(rowKey(el), el.textContent.replace(/\s+/g, ' ').trim()));
  return m;
}
function glowChanged(before) {
  if (!motionOk() || !before.size) return;
  const rows = [...$app.querySelectorAll(ROW_SEL)];
  const added = rows.filter((el) => !before.has(rowKey(el)));
  rows.forEach((el) => {
    const was = before.get(rowKey(el));
    // New rows glow too, unless many appeared at once (another view, e.g. the next agenda item).
    if (was === undefined ? added.length <= 3 : was !== el.textContent.replace(/\s+/g, ' ').trim()) replay(el, 'row-glow');
  });
}
export const glow = (el) => motionOk() && replay(el, 'row-glow');
// Green tick drawn over an element (follow-up "Done").
const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
export function tickOn(el) {
  if (!el || !motionOk()) return;
  const s = document.createElement('span'); s.className = 'done-tick'; s.innerHTML = TICK;
  el.appendChild(s); setTimeout(() => s.remove(), 1600);
}
// Short centred confirmation (meeting closed). Survives the page change that follows.
export function doneBurst(text) {
  if (!motionOk()) return;
  const d = document.createElement('div'); d.className = 'done-burst'; d.setAttribute('aria-hidden', 'true');
  d.innerHTML = `<span class="done-tick">${TICK}</span><p>${esc(text)}</p>`;
  document.body.appendChild(d); setTimeout(() => d.remove(), 1900);
}
// Number counting up to its final text (dashboard figures). KPI figures use their own slower count-up (kpis.js).
export function countTo(el, n, ms = 600) {
  const txt = Number(n).toLocaleString(locale());
  if (!el) return;
  if (!motionOk() || !n || state.refreshing) { el.textContent = txt; return; } // no replay on a live refresh
  const t0 = performance.now();
  const step = (now) => { const p = Math.min(1, (now - t0) / ms); el.textContent = Math.round(n * (1 - (1 - p) ** 3)).toLocaleString(locale()); if (p < 1) requestAnimationFrame(step); else el.textContent = txt; };
  requestAnimationFrame(step);
}
// Grey shimmering rows while a list loads.
export const skeleton = (n = 3, cls = '') => `<div class="skel ${cls}" aria-busy="true" aria-label="${esc(t('loading'))}">${'<span class="sk"></span>'.repeat(n)}</div>`;
// Timer ring (meeting mode): fraction of the item's time left.
export function ringSvg(frac) {
  const C = 2 * Math.PI * 9, f = Math.max(0, Math.min(1, frac));
  return `<svg class="t-ring" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" class="tr-bg"/><circle cx="12" cy="12" r="9" class="tr-fg" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${(C * (1 - f)).toFixed(2)}"/></svg>`;
}

// ───────── Dialogs ─────────
export function openDialog(html, onReady, cls = '') {
  const d = document.createElement('dialog');
  d.className = `dialog ${cls}`; d.innerHTML = html;
  document.body.appendChild(d);
  d.addEventListener('close', () => d.remove());
  d.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => d.close()));
  d.showModal();
  onReady?.(d);
  return d;
}
export const dialogHead = (title, sub = '') => `<div class="dialog-head"><div><h2>${esc(title)}</h2>${sub ? `<p class="small muted">${sub}</p>` : ''}</div><button class="btn ghost icon-btn" type="button" data-close aria-label="${esc(t('close'))}">${icon('close')}</button></div>`;
export function confirmDialog(message, okLabel = t('confirm'), danger = false) {
  return new Promise((resolve) => {
    let ok = false;
    const d = openDialog(`<form method="dialog" class="stack">${dialogHead(t('pleaseConfirm'))}<p>${esc(message)}</p>
      <div class="dialog-foot"><button class="btn" type="button" data-close>${esc(t('cancel'))}</button><button class="btn ${danger ? 'danger-fill' : 'primary'}" type="submit">${esc(okLabel)}</button></div></form>`, (dd) => {
      dd.querySelector('form').onsubmit = () => { ok = true; };
    }, 'narrow');
    d.addEventListener('close', () => resolve(ok));
  });
}

// ───────── Files ─────────
export function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const scripts = {};
export function loadScript(src) {
  scripts[src] ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src; s.crossOrigin = 'anonymous';
    s.onload = res; s.onerror = () => { delete scripts[src]; rej(new Error(`Could not load ${src}`)); };
    document.head.appendChild(s);
  });
  return scripts[src];
}
export const fileStamp = () => { const d = new Date(); return `${isoDate(d)}_${pad(d.getHours())}${pad(d.getMinutes())}`; };
export const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
