// JESA AM BU Meetings — router, login, dashboard, my account and admin.
import { t, getLang, setLang, LANGS, LANG_NAMES, locale } from './i18n.js';
import {
  configured, sb, $app, state, setRouter, icon, esc, initials, isoDate, today, addDays, EMAIL_RE,
  fmtDate, fmtDateTime, toast, errText, fail, busy, q, validate, isAdmin, activeProjects, projectById, managedProjects,
  render, langRow, bindLang, openDialog, dialogHead, clearMemberCache, canManage, isMeetingOwner, canSeeKpis, kpiProjectIds, projectLabel, statusBadge, prioBadge, typeBadge, globalProject, blocsOf, confirmDialog, LATE_OLD_DAYS, MINE_KINDS, relatedToMe, loadMyMeetingIds,
} from './core.js';
import { dashboardSap, sapSetupDialog } from './sap.js';
import { importUsersDialog, exportUsers, welcomeDialog } from './users-import.js';
import { renderMeetings, renderSeries, renderMeeting, renderRun } from './meetings.js';
import { renderActions, actionRow, bindActionCards, tickSelect, bindTickSelect } from './actions.js';
import { renderKpis, dashboardKpis, dashboardCharts, kpiSetupDialog, destroyCharts } from './kpis.js';
import { LOOKS, countTo, skeleton, live, stopLive, displaySize, setSize, applyLook, lookPicker, myLook, setMyLook } from './core.js';

const usernameEmail = (u) => `${u.trim().toLowerCase()}@jph-meetings.local`;

async function loadContext() {
  const uid = state.session.user.id;
  const [profileRes, settingsRes, projectsRes, memRes, peopleRes, blocsRes, groupsRes, gmRes, seriesRes, catRes] = await Promise.all([
    sb.from('profiles').select('*').eq('id', uid).single(),
    sb.from('settings').select('*').eq('id', 1).single(),
    sb.from('projects').select('*').order('code'),
    sb.from('project_members').select('*').eq('user_id', uid),
    sb.from('profiles').select('id, username, full_name, role, active, email, language, company, phone, can_see_kpis'),
    sb.from('blocs').select('*').order('position').order('id'),
    sb.from('user_groups').select('*').order('position').order('name'),
    sb.from('user_group_members').select('*'),
    sb.from('meeting_series').select('id, name, project_id, active, include_jph').order('name'),
    sb.from('action_categories').select('*').order('position').order('name'),
  ]);
  const firstErr = [profileRes, settingsRes, projectsRes, memRes, peopleRes, blocsRes].find((r) => r.error)?.error;
  if (firstErr) throw new Error(firstErr.message);
  if (!profileRes.data) throw new Error('No profile found for this login.');
  if (!profileRes.data.active) throw new Error('This account is disabled.');
  state.profile = profileRes.data;
  state.settings = settingsRes.data;
  state.projects = projectsRes.data || [];
  state.memberships = memRes.data || [];
  state.people = Object.fromEntries((peopleRes.data || []).map((p) => [p.id, p]));
  state.blocs = blocsRes.data || [];
  state.groups = groupsRes.error ? [] : groupsRes.data || []; // before the Build 18 SQL is run: no groups
  state.groupMembers = gmRes.error ? [] : gmRes.data || [];
  state.series = seriesRes.error ? [] : seriesRes.data || [];
  state.categories = catRes.error ? [] : catRes.data || []; // before the Build 32 SQL is run: no categories
  if (state.profile.language && state.profile.language !== getLang()) setLang(state.profile.language);
  applyLook(); // organisation default unless this device has its own choice
}

// ───────── Router ─────────
let lastPath = '';
async function route() {
  if (!configured) return renderNotConfigured();
  // Password pages work without being signed in (link from the reset e-mail, "Forgot password?").
  const [rawPath, rawQs = ''] = (location.hash || '#/').slice(1).split('?');
  if (rawPath === '/reset') return renderReset(new URLSearchParams(rawQs).get('token') || '');
  if (rawPath === '/forgot') return renderForgot();
  if (!state.session) return renderLogin();
  if (!state.profile) {
    try { await loadContext(); }
    catch (e) {
      console.error(e);
      state.loginError = errText(e);
      state.session = null; state.profile = null;
      await sb.auth.signOut().catch(() => {});
      return renderLogin();
    }
  }
  // A temporary password (set by an administrator) must be replaced before using the app.
  if (state.profile.must_change_password) return renderMustChange();
  const [path, qs = ''] = (location.hash || '#/').slice(1).split('?');
  const [, page, sub] = path.split('/');
  const params = new URLSearchParams(qs);
  document.body.classList.remove('run-mode');
  destroyCharts();
  stopLive();
  try {
    if (page === 'meetings' && sub === 'series') return await renderSeries();
    if (page === 'meetings') return await renderMeetings(params);
    if (page === 'meeting' && sub) return await renderMeeting(sub);
    if (page === 'run' && sub) return await renderRun(sub);
    if (page === 'actions') return await renderActions(params, path === lastPath);
    if (page === 'kpis') { if (!canSeeKpis()) { location.hash = '#/'; return; } return await renderKpis(params); }
    if (page === 'me') return renderMe();
    if (page === 'admin' && isAdmin()) return await renderAdmin(sub || 'projects');
    return await renderDashboard();
  } catch (e) { fail(e); }
  finally { lastPath = path; }
}
setRouter(route);
window.addEventListener('hashchange', () => route());

// ───────── Not configured / Login ─────────
function renderNotConfigured() {
  $app.innerHTML = `<main id="main" class="login"><div class="card stack">
    <div class="login-brand"><img src="brand/jesa-logo.png" alt="JESA" width="379" height="88"><h1>${esc(t('appName'))}</h1><p class="small muted">${esc(t('tagline'))}</p></div>
    <div class="info">${icon('info')}<div><strong>${esc(t('notConfigured'))}</strong><p class="small muted" style="margin-top:4px">${esc(t('notConfiguredHelp'))}</p></div></div>
    ${langRow()}</div></main>`;
  bindLang($app, renderNotConfigured);
}

function renderLogin() {
  $app.innerHTML = `<main id="main" class="login"><form class="card stack" id="loginForm" novalidate>
    <div class="login-brand"><img src="brand/jesa-logo.png" alt="JESA" width="379" height="88"><h1>${esc(t('appName'))}</h1><p class="small muted">${esc(t('tagline'))}</p></div>
    <p class="muted small">${esc(t('signInHelp'))}</p>
    <label class="field"><span class="lbl">${esc(t('username'))}</span>
      <input class="input" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
    <label class="field"><span class="lbl">${esc(t('password'))}</span>
      <input class="input" name="password" type="password" autocomplete="current-password" required></label>
    <p class="small" id="loginErr" role="alert" style="color:var(--danger)"></p>
    <button class="btn primary block" type="submit">${esc(t('signIn'))}</button>
    <a class="small forgot-link" href="#/forgot">${esc(t('forgotPassword'))}</a>
    ${langRow()}
  </form></main>`;
  bindLang($app, renderLogin);
  const form = document.getElementById('loginForm'), err = document.getElementById('loginErr');
  if (state.loginInfo) { err.insertAdjacentHTML('afterend', `<p class="small ok-msg" role="status">${esc(state.loginInfo)}</p>`); state.loginInfo = ''; }
  if (state.loginError) err.textContent = state.loginError;
  form.onsubmit = async (e) => {
    e.preventDefault();
    err.textContent = ''; state.loginError = '';
    if (!validate(form, { username: (v) => (v ? '' : t('required')), password: (v) => (v ? '' : t('required')) })) return;
    await busy(form.querySelector('[type=submit]'), async () => {
      const { data, error } = await sb.auth.signInWithPassword({ email: usernameEmail(form.elements.username.value), password: form.elements.password.value });
      if (error) { err.textContent = /invalid login credentials/i.test(error.message) ? t('badLogin') : t('error', { m: error.message }); return; }
      state.session = data.session; state.profile = null;
      if (location.hash && location.hash !== '#/') history.replaceState(null, '', '#/');
      await route();
    }, t('signingIn'));
  };
}

// ───────── Passwords: forgotten, reset link, temporary password ─────────
const loginShell = (inner) => `<main id="main" class="login"><form class="card stack" id="pwForm" novalidate>
    <div class="login-brand"><img src="brand/jesa-logo.png" alt="JESA" width="379" height="88"><h1>${esc(t('appName'))}</h1></div>${inner}${langRow()}</form></main>`;
function renderForgot() {
  $app.innerHTML = loginShell(`<h2>${esc(t('forgotTitle'))}</h2><p class="small muted">${esc(t('forgotHelp'))}</p>
    <label class="field"><span class="lbl">${esc(t('username'))}</span><input class="input" name="username" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
    <div id="pwMsg" role="status"></div>
    <button class="btn primary block" type="submit">${esc(t('forgotSend'))}</button>
    <a class="small forgot-link" href="#/">${esc(t('backToLogin'))}</a>`);
  bindLang($app, renderForgot);
  const f = document.getElementById('pwForm');
  f.onsubmit = (e) => {
    e.preventDefault();
    if (!validate(f, { username: (v) => (v ? '' : t('required')) })) return;
    busy(f.querySelector('[type=submit]'), async () => {
      const { error } = await sb.rpc('request_password_reset', { p_username: f.elements.username.value.trim() });
      if (error) throw error;
      document.getElementById('pwMsg').innerHTML = `<div class="info">${icon('mail')}<p class="small">${esc(t('forgotSent'))}</p></div>`;
      f.querySelector('[type=submit]').hidden = true;
    }, t('sending'));
  };
}
// New password form shared by the reset link and the first sign-in with a temporary password.
function passwordFields() {
  return `<label class="field"><span class="lbl">${esc(t('newPassword'))}</span><input class="input" type="password" name="password" autocomplete="new-password"><span class="hint">${esc(t('passwordHint'))}</span></label>
    <label class="field"><span class="lbl">${esc(t('confirmPassword'))}</span><input class="input" type="password" name="password2" autocomplete="new-password"></label>`;
}
const checkPw = (f) => validate(f, { password: (v) => (v.length < 8 ? t('SHORT_PASSWORD') : ''), password2: (v) => (v !== f.elements.password.value ? t('passwordsDiffer') : '') });
function renderReset(token) {
  $app.innerHTML = loginShell(`<h2>${esc(t('resetTitle'))}</h2><p class="small muted">${esc(t('resetHelp'))}</p>${passwordFields()}
    <p class="small" id="pwErr" role="alert" style="color:var(--danger)"></p>
    <button class="btn primary block" type="submit">${esc(t('setPassword'))}</button>
    <a class="small forgot-link" href="#/forgot">${esc(t('resetNewLink'))}</a>`);
  bindLang($app, () => renderReset(token));
  const f = document.getElementById('pwForm');
  f.onsubmit = (e) => {
    e.preventDefault();
    if (!checkPw(f)) return;
    busy(f.querySelector('[type=submit]'), async () => {
      const { data, error } = await sb.rpc('reset_password', { p_token: token, p_password: f.elements.password.value });
      if (error) { document.getElementById('pwErr').textContent = errText(error); return; }
      if (state.session) await sb.auth.signOut().catch(() => {});
      state.session = null; state.profile = null;
      state.loginInfo = t('resetDone', { u: data || '' });
      history.replaceState(null, '', '#/'); renderLogin();
      const u = document.querySelector('#loginForm [name=username]'); if (u && data) { u.value = data; document.querySelector('#loginForm [name=password]').focus(); }
    });
  };
}
function renderMustChange() {
  $app.innerHTML = loginShell(`<h2>${esc(t('mustChangeTitle'))}</h2><p class="small muted">${esc(t('mustChangeHelp', { n: (state.profile.full_name || state.profile.username).split(' ')[0] }))}</p>${passwordFields()}
    <button class="btn primary block" type="submit">${esc(t('setPassword'))}</button>
    <button class="btn ghost block" type="button" data-act="logout">${icon('logout')}${esc(t('signOut'))}</button>`);
  bindLang($app, renderMustChange);
  $app.querySelector('[data-act=logout]').onclick = () => sb.auth.signOut();
  const f = document.getElementById('pwForm');
  f.onsubmit = (e) => {
    e.preventDefault();
    if (!checkPw(f)) return;
    busy(f.querySelector('[type=submit]'), async () => {
      const { error } = await sb.rpc('admin_set_password', { p_user: state.profile.id, p_password: f.elements.password.value });
      if (error) throw error;
      state.profile.must_change_password = false; toast(t('passwordSet'));
      history.replaceState(null, '', '#/'); route();
    });
  };
}
// Readable temporary password, e.g. "Jph-kawe-4827".
function tempPassword() {
  const L = 'abcdefghijkmnpqrstuvwxyz', r = crypto.getRandomValues(new Uint32Array(8));
  return `Jph-${[...r.slice(0, 4)].map((x) => L[x % L.length]).join('')}-${[...r.slice(4)].map((x) => x % 10).join('')}`;
}

// ───────── Dashboard ─────────
// Tab of "My actions" on the home page (remembered on this device).
const myKind = () => { let v = ''; try { v = localStorage.getItem('myKind') || ''; } catch { /* private mode */ } return MINE_KINDS.includes(v) ? v : '1'; };
const setMyKind = (v) => { try { localStorage.setItem('myKind', v); } catch { /* private mode */ } };
async function renderDashboard() {
  const projects = activeProjects();
  const G = globalProject();
  // Filter: tick one or more projects and / or JPH common (none ticked = everything). Remembered on this device.
  // Every action figure, My open actions, the upcoming meetings and the trend charts follow the ticks.
  const optIds = [...(G ? [G.id] : []), ...projects.map((x) => x.id)];
  if (!state.dashProjects) { let v = ''; try { v = localStorage.getItem('dashProjects') || ''; } catch { /* private mode */ } state.dashProjects = v.split(',').map(Number).filter(Boolean); }
  const scope = state.dashProjects.filter((id) => optIds.includes(id));
  const sel = scope.length ? scope : null;
  const projOpts = [...(G ? [[String(G.id), t('jphCommon')]] : []), ...projects.map((x) => [String(x.id), `${x.code} · ${x.name}`])];
  const p = state.profile;
  const head = `<div class="dash-hero"><div><p class="eyebrow">${esc(new Date().toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</p><h1>${esc(t('hello', { n: (p.full_name || p.username).split(' ')[0] }))}</h1></div>
    <div class="hero-tools">
      ${projOpts.length > 1 ? `<div class="dash-proj">${tickSelect('dproj', t('projects'), projOpts, scope.join(','))}</div>` : ''}
      <a class="btn primary" id="heroBtn" href="#/meetings" hidden></a>
    </div></div>`;
  if (!projects.length) return render('dashboard', head + `<div class="card empty">${icon('layers')}<p>${esc(t('noProjects'))}</p></div>`);
  const pq = `&mine=1${sel ? `&project=${sel.join(',')}` : ''}`; // the home page counts actions related to me only
  const tiles = [
    ['open', 'open', t('openActions'), `#/actions?status=open,in_progress,waiting${pq}`],
    ['late', 'late', t('overdue'), `#/actions?overdue=1${pq}`],
    ['soon', 'soon', t('dueThisWeek'), `#/actions?status=open,in_progress,waiting&due_from=${today()}&due_to=${addDays(today(), 7)}${pq}`],
    ['done', 'done', t('closedThisMonth'), `#/actions?status=done&closed_from=${today().slice(0, 8)}01${pq}`],
    ['wait', 'pause', t('waitingTile'), `#/actions?status=waiting${pq}`],
  ];
  render('dashboard', head + `
    <section class="kpis" aria-label="${esc(t('keyFigures'))}">${tiles.map(([k, ic, lbl, href]) => `<a class="kpi${k === 'late' ? ' late' : ''}" href="${href}"><div class="kpi-top">${icon(ic)}<span>${esc(lbl)}</span></div><div class="kpi-val" id="kpi-${k}">…</div>${k === 'late' ? '<div class="kpi-sub" id="kpi-late-sub"></div>' : ''}</a>`).join('')}</section>
    <section id="dashAttn" class="attn" aria-labelledby="attnH" hidden></section>
    <div class="dash-row">
      <section><div class="sec-head"><h2 class="section-title">${esc(t('myActions'))}</h2><a class="small" id="mySeeAll" href="#/actions?mine=1&status=open,in_progress,waiting${pq.replace('&mine=1', '')}">${esc(t('seeAll'))}</a></div>
        <div class="seg mini my-seg" role="radiogroup" aria-label="${esc(t('myActions'))}">${MINE_KINDS.map((k) => `<label><input type="radio" name="mykind" value="${k}" ${k === myKind() ? 'checked' : ''}><span>${esc(t(`mineTab_${k}`))} <b class="my-n num" id="myn-${k}"></b></span></label>`).join('')}</div>
        <div id="myActions" class="panel-list">${skeleton(3)}</div></section>
      <section><div class="sec-head"><h2 class="section-title">${esc(t('upcomingMeetings'))}</h2><a class="small" href="#/meetings">${esc(t('seeAll'))}</a></div><div id="nextMeetings" class="panel-list">${skeleton(3)}</div></section>
    </div>
    <section id="dashSap" class="dash-block" hidden></section>
    <section id="dashKpis" class="dash-block" hidden></section>
    <section id="dashCharts" class="dash-block"></section>`);
  bindTickSelect($app, 'dproj', (vals) => {
    state.dashProjects = vals.map(Number);
    state.projectFilter = vals.length === 1 && !(G && Number(vals[0]) === G.id) ? Number(vals[0]) : null; // the KPIs page opens on it
    try { localStorage.setItem('dashProjects', vals.join(',')); } catch { /* private mode */ }
    renderDashboard();
  });

  // With projects (or JPH common) ticked, the figures count those levels' own actions only.
  await loadMyMeetingIds().catch((e) => console.warn(e));
  const base = () => { let x = relatedToMe(sb.from('actions_view').select('id', { count: 'exact', head: true })); if (sel) x = x.in('project_id', sel); return x; };
  const openSt = ['open', 'in_progress', 'waiting'];
  const queries = {
    open: base().in('status', openSt),
    late: base().eq('overdue', true),
    soon: base().in('status', openSt).gte('due_date', today()).lte('due_date', addDays(today(), 7)),
    done: base().eq('status', 'done').gte('closed_at', new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()),
    wait: base().eq('status', 'waiting'),
  };
  const kpis = Promise.all(Object.entries(queries).map(async ([k, x]) => {
    const { count, error } = await x;
    const el = document.getElementById(`kpi-${k}`);
    if (el) { if (error) el.textContent = '—'; else countTo(el, count ?? 0); }
    if (error) console.warn(error);
  }));
  const attn = dashboardAttention(sel, base).catch((e) => console.warn(e));
  // My actions: open actions related to me (own / created / raised in my meetings), one tab per kind, in the ticked projects.
  const myCounts = Promise.all(MINE_KINDS.map(async (k) => {
    let x = relatedToMe(sb.from('actions_view').select('id', { count: 'exact', head: true }).in('status', openSt), k); if (sel) x = x.in('project_id', sel);
    const { count } = await x; const el = document.getElementById(`myn-${k}`); if (el) el.textContent = count ?? '';
  })).catch((e) => console.warn(e));
  const showMine = async () => {
    const k = myKind();
    let x = relatedToMe(sb.from('actions_view').select('*').in('status', openSt), k).order('due_date', { ascending: true, nullsFirst: false }).limit(8);
    if (sel) x = x.in('project_id', sel);
    const rows = await q(x);
    const ma = document.getElementById('myActions'); if (!ma) return;
    const all = document.getElementById('mySeeAll'); if (all) all.href = `#/actions?mine=${k}&status=open,in_progress,waiting${pq.replace('&mine=1', '')}`;
    ma.innerHTML = rows.length ? rows.map((a) => actionRow(a)).join('') : `<div class="card flat empty small${state.refreshing || k !== '1' ? '' : ' all-done'}">${icon('done')}<p>${esc(t(k === '1' ? 'noOpenMine' : 'noOpenKind'))}</p></div>`;
    bindActionCards(ma, renderDashboard);
  };
  $app.querySelectorAll('[name=mykind]').forEach((r) => (r.onchange = () => { setMyKind(r.value); showMine(); }));
  let next = sb.from('meetings').select('*').neq('status', 'closed').gte('starts_at', new Date(Date.now() - 12 * 3600e3).toISOString()).order('starts_at').limit(5);
  if (sel) next = next.in('project_id', sel);
  const [nextRows] = await Promise.all([q(next), showMine(), myCounts]);
  const nm = document.getElementById('nextMeetings');
  const hb = document.getElementById('heroBtn'), runnable = nextRows.find((m) => isMeetingOwner(m)) || nextRows.find((m) => m.status === 'in_progress');
  if (hb && runnable) { hb.hidden = false; hb.href = runnable.status === 'in_progress' ? `#/run/${runnable.id}` : `#/meeting/${runnable.id}`; hb.innerHTML = `${icon(runnable.status === 'in_progress' ? 'screen' : 'play')}${esc(runnable.status === 'in_progress' ? t(isMeetingOwner(runnable) ? 'resumeMeeting' : 'followMeeting') : t('openNextMeeting', { t: runnable.title }))}`; }
  if (nm) nm.innerHTML = nextRows.length ? nextRows.map((m) => `<a class="list-card" href="#/meeting/${m.id}">
      <span class="date-chip"><b>${new Date(m.starts_at).getDate()}</b><span>${esc(new Date(m.starts_at).toLocaleDateString(locale(), { month: 'short' }))}</span></span>
      <span class="grow"><strong>${esc(m.title)}</strong><span class="small muted" style="display:block">${esc(projectById(m.project_id)?.code || '')} · ${esc(fmtDateTime(m.starts_at))}${m.location ? ` · ${esc(m.location)}` : ''}</span></span>
      ${m.status === 'in_progress' ? `<span class="badge live">${esc(t('mtg_in_progress'))}</span>` : ''}</a>`).join('')
    : `<div class="card flat empty small">${icon('calendar')}<p>${esc(t('noUpcoming'))}</p></div>`;
  live(['actions', 'meetings', 'kpi_values', 'project_kpis', 'sap_values', 'sap_kpis'], renderDashboard);
  await kpis; await attn;
  if (!canSeeKpis()) { document.getElementById('dashCharts')?.remove(); return; }
  const kp = kpiProjectIds(), own = (sel || []).filter((id) => !(G && id === G.id));
  const kpiScope = own.length ? own.filter((id) => kp.includes(id)) : kp; // ticked projects (JPH common alone = every project I may see)
  await dashboardSap(document.getElementById('dashSap'), kpiScope).catch((e) => console.warn(e));
  await dashboardKpis(document.getElementById('dashKpis'), kpiScope).catch((e) => console.warn(e));
  // Action charts: the ticked levels only (nothing ticked: every project plus the JPH level, its own bar last).
  const chartIds = sel ? [...sel.filter((id) => !(G && id === G.id)), ...sel.filter((id) => G && id === G.id)] : [...projects.map((x) => x.id), ...(G ? [G.id] : [])];
  await dashboardCharts(document.getElementById('dashCharts'), chartIds).catch((e) => console.warn(e));
}

// "Needs attention": minutes waiting for my review, my meetings left planned after their date,
// high / critical overdue actions and actions overdue for more than 30 days. Hidden when there is nothing.
async function dashboardAttention(sel, base) {
  const box = document.getElementById('dashAttn');
  if (!box) return;
  const oldTo = addDays(today(), -(LATE_OLD_DAYS + 1)), pq = `&mine=1${sel ? `&project=${sel.join(',')}` : ''}`;
  const review = state.settings?.email_minutes !== false && state.settings?.minutes_review !== false;
  let closed = sb.from('meetings').select('*').eq('status', 'closed').gte('closed_at', new Date(Date.now() - 60 * 864e5).toISOString()).order('closed_at', { ascending: false }).limit(50);
  let stale = sb.from('meetings').select('*').eq('status', 'planned').lt('starts_at', new Date(Date.now() - 12 * 3600e3).toISOString()).order('starts_at', { ascending: false }).limit(50);
  if (sel) { closed = closed.in('project_id', sel); stale = stale.in('project_id', sel); }
  const [closedRows, staleRows, high, old] = await Promise.all([
    review ? q(closed) : [], q(stale),
    base().eq('overdue', true).in('priority', ['high', 'critical']),
    base().eq('overdue', true).lte('due_date', oldTo),
  ]);
  const sub = document.getElementById('kpi-late-sub');
  if (sub) sub.textContent = old.count ? t('lateOldSub', { n: old.count }) : '';
  // Minutes to review = closed meetings I own with no minutes e-mail request yet (same rule as the meeting page).
  let toReview = closedRows.filter((m) => isMeetingOwner(m));
  if (toReview.length) {
    const sent = new Set((await q(sb.from('email_requests').select('meeting_id').in('meeting_id', toReview.map((m) => m.id)))).map((r) => r.meeting_id));
    toReview = toReview.filter((m) => !sent.has(m.id));
  }
  const staleMine = staleRows.filter((m) => isMeetingOwner(m));
  const row = (tone, ic, href, title, hint) => `<a class="attn-item ${tone}" href="${href}">${icon(ic)}<span class="grow"><strong>${esc(title)}</strong><span class="small muted">${esc(hint)}</span></span>${icon('chevron')}</a>`;
  const meetingRows = (list, tone, ic, title, hintKey, dateOf) => {
    const shown = list.slice(0, 3).map((m) => row(tone, ic, `#/meeting/${m.id}`, `${title} · ${m.title}`, `${projectById(m.project_id)?.code || ''} · ${t(hintKey, { d: fmtDate(dateOf(m)) })}`));
    if (list.length > 3) shown.push(`<a class="attn-more small" href="#/meetings">${esc(t('attnMore', { n: list.length - 3 }))}</a>`);
    return shown;
  };
  const items = [
    ...meetingRows(toReview, 'warn', 'mail', t('attnMinutes'), 'attnMinutesHint', (m) => m.closed_at),
    ...(high.count ? [row('late', 'late', `#/actions?overdue=1&priority=high,critical${pq}`, t('attnHigh', { n: high.count }), t('attnHighHint'))] : []),
    ...meetingRows(staleMine, 'info', 'calendar', t('attnStale'), 'attnStaleHint', (m) => m.starts_at),
    ...(old.count ? [row('old', 'late', `#/actions?overdue=1&due_to=${oldTo}${pq}`, t('attnOld', { n: old.count }), t('attnOldHint'))] : []),
  ];
  box.hidden = !items.length;
  box.innerHTML = items.length ? `<h2 class="section-title" id="attnH">${esc(t('attnTitle'))} <span class="muted">(${toReview.length + staleMine.length + (high.count ? 1 : 0) + (old.count ? 1 : 0)})</span></h2><div class="attn-list">${items.join('')}</div>` : '';
}

// ───────── My account ─────────
function renderMe() {
  const p = state.profile;
  render('', `<div class="page-head"><h1>${esc(t('myAccount'))}</h1></div>
    <div class="form-grid two" style="align-items:start">
      <form class="card stack" id="prefs" novalidate>
        <h2>${esc(p.full_name || p.username)}</h2><p class="small muted" style="margin-top:2px">${esc(p.username)}</p>
        <label class="field"><span class="lbl">${esc(t('email'))} <span class="opt">(${esc(t('optional'))})</span></span><input class="input" type="email" name="email" autocomplete="email" value="${esc(p.email)}"><span class="hint">${esc(t('emailHint'))}</span></label>
        <label class="field"><span class="lbl">${esc(t('language'))}</span><select class="input" name="language">${LANGS.map((l) => `<option value="${l}" ${l === p.language ? 'selected' : ''}>${LANG_NAMES[l]}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" name="reminders" ${p.reminders ? 'checked' : ''}><span>${esc(t('remindersMe'))}</span></label>
        <button class="btn primary" type="submit">${esc(t('save'))}</button>
      </form>
      <section class="card stack"><h2>${esc(t('displaySize'))}</h2><p class="small muted">${esc(t('displaySizeHint'))}</p>
        <div class="seg" role="radiogroup" aria-label="${esc(t('displaySize'))}">${['compact', 'normal', 'large'].map((k) => `<label><input type="radio" name="size" value="${k}" ${displaySize() === k ? 'checked' : ''}><span>${esc(t(`size_${k}`))}</span></label>`).join('')}</div></section>
      <section class="card stack" style="grid-column: 1 / -1"><h2>${esc(t('look'))}</h2><p class="small muted">${esc(t('lookHintMe'))}</p>
        ${lookPicker(myLook(), true)}</section>
      <form class="card stack" id="pw" novalidate>
        <h2>${esc(t('password'))}</h2>
        <label class="field"><span class="lbl">${esc(t('newPassword'))}</span><input class="input" type="password" name="password" autocomplete="new-password"><span class="hint">${esc(t('passwordHint'))}</span></label>
        <button class="btn" type="submit">${icon('key')}${esc(t('setPassword'))}</button>
      </form>
    </div>`);
  document.querySelectorAll('[name=size]').forEach((r) => (r.onchange = () => setSize(r.value)));
  document.querySelectorAll('[name=look]').forEach((r) => (r.onchange = () => { setMyLook(r.value); toast(t('lookApplied')); }));
  const f = document.getElementById('prefs');
  f.onsubmit = (e) => {
    e.preventDefault();
    if (!validate(f, { email: (v) => (v && !EMAIL_RE.test(v) ? t('badEmail') : '') })) return;
    busy(f.querySelector('[type=submit]'), async () => {
      const prefs = { p_language: f.elements.language.value, p_email: f.elements.email.value.trim(), p_reminders: f.elements.reminders.checked };
      const { error } = await sb.rpc('update_my_prefs', prefs); if (error) throw error;
      Object.assign(state.profile, { language: prefs.p_language, email: prefs.p_email.toLowerCase(), reminders: prefs.p_reminders });
      setLang(prefs.p_language); toast(t('prefsSaved')); renderMe();
    });
  };
  const pw = document.getElementById('pw');
  pw.onsubmit = (e) => {
    e.preventDefault();
    if (!validate(pw, { password: (v) => (v.length < 8 ? t('SHORT_PASSWORD') : '') })) return;
    busy(pw.querySelector('[type=submit]'), async () => {
      const { error } = await sb.rpc('admin_set_password', { p_user: p.id, p_password: pw.elements.password.value }); if (error) throw error;
      pw.reset(); toast(t('passwordSet'));
    });
  };
}


// ───────── Admin ─────────
async function renderAdmin(tab) {
  const tabs = [['projects', 'layers'], ['users', 'users'], ['categories', 'tag'], ['ideas', 'comment'], ['settings', 'sliders'], ['emails', 'mail']];
  if (!tabs.some(([k]) => k === tab)) tab = 'projects';
  render('admin', `<div class="page-head"><h1>${esc(t('admin'))}</h1></div>
    <nav class="tabs">${tabs.map(([k, ic]) => `<a href="#/admin/${k}"${k === tab ? ' aria-current="page"' : ''}>${icon(ic)}${esc(t(k))}</a>`).join('')}</nav>
    <section id="pane">${skeleton(4)}</section>`);
  const pane = document.getElementById('pane');
  await ({ projects: adminProjects, users: adminUsers, categories: adminCategories, ideas: adminIdeas, settings: adminSettings, emails: adminEmails })[tab](pane);
}

async function refreshProjects() {
  const [{ data, error }, { data: blocs, error: e2 }] = await Promise.all([sb.from('projects').select('*').order('code'), sb.from('blocs').select('*').order('position').order('id')]);
  if (error || e2) throw error || e2;
  state.projects = data || []; state.blocs = blocs || [];
}

let showInactiveProjects = false, showInactiveUsers = false;
async function adminProjects(pane) {
  const [, { data: members, error }] = await Promise.all([refreshProjects(), sb.from('project_members').select('project_id, role')]);
  if (error) throw error;
  const count = (pid, role) => (members || []).filter((m) => m.project_id === pid && (!role || m.role === role)).length;
  const inactiveN = state.projects.filter((p) => !p.is_global && !p.active).length;
  pane.innerHTML = `<div class="row wrap" style="justify-content:space-between;margin-bottom:var(--s3)">
      <label class="check small">${inactiveN ? `<input type="checkbox" id="showInactiveP" ${showInactiveProjects ? 'checked' : ''}><span>${esc(t('showInactive', { n: inactiveN }))}</span>` : ''}</label>
      <button class="btn primary" id="addProj">${icon('plus')}${esc(t('newProject'))}</button></div>
    ${state.projects.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('code'))}</th><th>${esc(t('name'))}</th><th>${esc(t('blocs'))}</th><th>${esc(t('members'))}</th><th>${esc(t('active'))}</th><th><span class="sr">${esc(t('edit'))}</span></th></tr></thead><tbody>
      ${state.projects.filter((p) => !p.is_global && (p.active || showInactiveProjects)).map((p) => `<tr><td class="num"><strong>${esc(p.code)}</strong></td><td>${esc(p.name)}</td>
        <td class="small">${blocsOf(p.id, true).map((b) => `<span class="badge${b.active ? '' : ' off'}">${esc(b.name)}</span>`).join(' ')}</td>
        <td class="small">${count(p.id)} <span class="muted">· ${esc(t('roleManager'))} ${count(p.id, 'manager')} · ${esc(t('roleChair'))} ${count(p.id, 'chair')} · ${esc(t('rolePlanner'))} ${count(p.id, 'planner')}</span></td>
        <td>${p.active ? `<span class="badge">${icon('done')}${esc(t('active'))}</span>` : `<span class="badge off">${esc(t('inactive'))}</span>`}</td>
        <td style="text-align:end" class="nowrap"><button class="btn sm" data-kpis="${p.id}">${icon('chart')}${esc(t('kpis'))}</button> <button class="btn sm" data-sap="${p.id}">${icon('chart')}SAP</button> <button class="btn sm" data-edit="${p.id}">${esc(t('edit'))}</button></td></tr>`).join('')}
    </tbody></table></div>` : `<div class="card empty">${icon('layers')}<p>${esc(t('noResults'))}</p></div>`}
    ${globalProject() ? `<div class="info" style="margin-top:var(--s4)">${icon('info')}<p class="small">${esc(t('jphLevelInfo', { c: globalProject().code }))}</p></div>` : ''}`;
  pane.querySelector('#addProj').onclick = () => projectDialog(null, pane);
  pane.querySelector('#showInactiveP')?.addEventListener('change', (e) => { showInactiveProjects = e.target.checked; adminProjects(pane); });
  pane.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => projectDialog(state.projects.find((p) => p.id === Number(b.dataset.edit)), pane)));
  pane.querySelectorAll('[data-kpis]').forEach((b) => (b.onclick = () => kpiSetupDialog(Number(b.dataset.kpis), () => adminProjects(pane))));
  pane.querySelectorAll('[data-sap]').forEach((b) => (b.onclick = () => sapSetupDialog(Number(b.dataset.sap), () => adminProjects(pane))));
}

function projectDialog(p, pane) {
  openDialog(`<form method="dialog" novalidate>${dialogHead(p ? `${t('edit')} · ${p.code}` : t('newProject'))}
    <div class="form-grid two">
      <label class="field"><span class="lbl">${esc(t('code'))}</span><input class="input" name="code" value="${esc(p?.code || '')}" ${p ? 'readonly' : ''} autocapitalize="characters" maxlength="12"><span class="hint">${esc(t('codeHint', { c: p?.code || 'PRJ1' }))}</span></label>
      <label class="field"><span class="lbl">${esc(t('name'))}</span><input class="input" name="name" value="${esc(p?.name || '')}"></label>
    </div>
    <label class="check" style="margin-top:var(--s4)"><input type="checkbox" name="active" ${!p || p.active ? 'checked' : ''}><span>${esc(t('active'))}</span></label>
    <fieldset style="margin-top:var(--s5)"><legend>${esc(t('blocs'))}</legend>
      <p class="small muted" style="margin-bottom:var(--s3)">${esc(t('blocsHelp'))}</p>
      <div id="blocRows" class="stack-sm"></div>
      <button class="btn sm" type="button" id="addBloc" style="margin-top:var(--s2)">${icon('plus')}${esc(t('addBloc'))}</button>
    </fieldset>
    <div class="dialog-foot">${p ? `<button class="btn danger" type="button" id="delProj" style="margin-inline-end:auto">${icon('trash')}${esc(t('delete'))}</button>` : ''}<button class="btn" type="button" data-close>${esc(t('cancel'))}</button><button class="btn primary" type="submit" value="save">${esc(t('save'))}</button></div></form>`, (d) => {
    const f = d.querySelector('form');
    d.querySelector('#delProj')?.addEventListener('click', async () => {
      if (!(await confirmDialog(t('confirmDeleteProject', { c: p.code }), t('delete'), true))) return;
      const { error } = await sb.rpc('admin_delete_project', { p_project: p.id });
      if (!error) { d.close(); toast(t('deleted')); return adminProjects(pane); }
      if (!/PROJECT_IN_USE/.test(error.message)) return toast(errText(error), true);
      if (!p.active) return toast(t('inUseKept'), true);
      if (!(await confirmDialog(t('PROJECT_IN_USE'), t('deactivate')))) return;
      const r = await sb.from('projects').update({ active: false }).eq('id', p.id); if (r.error) return toast(errText(r.error), true);
      d.close(); toast(t('deactivated')); adminProjects(pane);
    });
    // Blocs: name, row name in the SAP KPI file, active. A new project starts with one bloc named like the project.
    const blocs = p ? blocsOf(p.id, true).map((b) => ({ ...b })) : [];
    const box = d.querySelector('#blocRows');
    const readB = () => box.querySelectorAll('[data-b]').forEach((r) => { const b = blocs[Number(r.dataset.b)]; b.name = r.querySelector('[data-f=name]').value; b.sap_entity = r.querySelector('[data-f=sap]').value; b.active = r.querySelector('[data-f=active]').checked; });
    const drawB = () => {
      box.innerHTML = blocs.length ? blocs.map((b, i) => `<div class="bloc-row" data-b="${i}">
        <label class="field"><span class="lbl">${esc(t('name'))}</span><input class="input" data-f="name" value="${esc(b.name)}" placeholder="${esc(t('blocNamePh'))}"></label>
        <label class="field"><span class="lbl">${esc(t('sapEntity'))}</span><input class="input" data-f="sap" value="${esc(b.sap_entity || '')}" placeholder="JESA-JPH-BLOC9"></label>
        <label class="check small"><input type="checkbox" data-f="active" ${b.active !== false ? 'checked' : ''}><span>${esc(t('active'))}</span></label></div>`).join('')
        : `<p class="small muted">${esc(t('blocsNew'))}</p>`;
    };
    drawB();
    d.querySelector('#addBloc').onclick = () => { readB(); blocs.push({ id: null, name: '', sap_entity: '', active: true }); drawB(); box.querySelector('.bloc-row:last-child input')?.focus(); };
    f.elements.code.addEventListener('input', () => { f.elements.code.value = f.elements.code.value.toUpperCase(); });
    f.onsubmit = (e) => {
      e.preventDefault();
      if (!validate(f, { code: (v) => (/^[A-Z0-9][A-Z0-9-]{1,11}$/.test(v) ? '' : t('badCode')), name: (v) => (v ? '' : t('required')) })) return;
      readB();
      if (blocs.some((b) => !b.name.trim())) return toast(t('blocNameRequired'), true);
      busy(f.querySelector('[type=submit]'), async () => {
        const row = { name: f.elements.name.value.trim(), active: f.elements.active.checked };
        let pid = p?.id;
        if (p) { const { error } = await sb.from('projects').update(row).eq('id', p.id); if (error) throw error; }
        else {
          const { data, error } = await sb.from('projects').insert({ ...row, code: f.elements.code.value.trim() }).select('id').single(); if (error) throw error;
          pid = data.id;
          // the database created a first bloc named like the project: use it for the first row typed here
          const first = (await q(sb.from('blocs').select('*').eq('project_id', pid)))[0];
          if (first && blocs.length) blocs[0].id = first.id;
        }
        for (const [i, b] of blocs.entries()) {
          const rowB = { name: b.name.trim(), sap_entity: (b.sap_entity || '').trim(), active: b.active !== false, position: i };
          const r = b.id ? await sb.from('blocs').update(rowB).eq('id', b.id) : await sb.from('blocs').insert({ ...rowB, project_id: pid });
          if (r.error) throw r.error;
        }
        await refreshProjects();
        d.close(); toast(p ? t('saved') : t('projectCreated')); adminProjects(pane);
      });
    };
  });
}

async function adminUsers(pane) {
  const [{ data: users, error: e1 }, { data: members, error: e2 }] = await Promise.all([
    sb.from('profiles').select('*').order('full_name'), sb.from('project_members').select('*'), refreshProjects(),
  ]);
  if (e1 || e2) throw e1 || e2;
  state.people = Object.fromEntries((users || []).map((u) => [u.id, u]));
  const rolesOf = (uid) => (members || []).filter((m) => m.user_id === uid);
  const code = (pid) => state.projects.find((p) => p.id === pid)?.code || '?';
  const roleName = { manager: t('roleManager'), chair: t('roleChair'), planner: t('rolePlanner'), member: t('roleMember') };
  const gm = state.groupMembers;
  const groupBy = (() => { try { return localStorage.getItem('usersGroupBy') || (state.groups.length ? 'group' : 'project'); } catch { return 'project'; } })();
  const row = (u) => `<button class="user-row" type="button" data-user="${u.id}">
      <span class="avatar" aria-hidden="true">${esc(initials(u))}</span>
      <span class="grow"><strong>${esc(u.full_name || u.username)}</strong> <span class="small muted">${esc(u.username)}</span>
        <span class="row wrap small" style="margin-top:4px">${u.role === 'admin' ? `<span class="badge admin">${icon('shield')}${esc(t('roleAdmin'))}</span>` : ''}
        ${rolesOf(u.id).map((m) => `<span class="badge">${esc(code(m.project_id))} · ${esc(roleName[m.role])}</span>`).join('')}
        ${u.role !== 'admin' && rolesOf(u.id).some((m) => m.can_see_kpis) ? `<span class="badge">${icon('chart')}${esc(t('kpis'))}</span>` : ''}
        ${state.groups.filter((g) => gm.some((m) => m.group_id === g.id && m.user_id === u.id)).map((g) => `<span class="badge grp">${icon('users')}${esc(g.name)}</span>`).join('')}
        ${u.active ? '' : `<span class="badge off">${esc(t('inactive'))}</span>`}</span></span>
      <span class="small muted" style="white-space:nowrap">${esc(t('edit'))}</span></button>`;
  // Sections: by group (people in several groups appear in each; "No group" last) or by project (JPH role: own section).
  const sections = (list, by) => {
    if (by === 'group') return [...state.groups.map((g) => [g.name, list.filter((u) => gm.some((m) => m.group_id === g.id && m.user_id === u.id))]),
      [t('noGroup'), list.filter((u) => !gm.some((m) => m.user_id === u.id))]];
    if (by === 'project') {
      const ps = [...state.projects.filter((p) => !p.is_global && p.active), ...state.projects.filter((p) => p.is_global)];
      return [...ps.map((p) => [p.is_global ? `${p.code} · ${t('jphAllProjects')}` : `${p.code} · ${p.name}`, list.filter((u) => rolesOf(u.id).some((m) => m.project_id === p.id))]),
        [t('roleAdmin'), list.filter((u) => u.role === 'admin' && !rolesOf(u.id).length)],
        [t('noProject'), list.filter((u) => u.role !== 'admin' && !rolesOf(u.id).length)]];
    }
    return [[null, list]];
  };
  const render = (q = '') => {
    const list = (users || []).filter((u) => (u.active || showInactiveUsers) && (!q || `${u.username} ${u.full_name} ${u.email}`.toLowerCase().includes(q.toLowerCase())));
    const by = pane.querySelector('#groupBy')?.value || groupBy;
    pane.querySelector('#userList').innerHTML = !list.length ? `<p class="muted">${esc(t('noResults'))}</p>`
      : sections(list, by).filter(([, l]) => l.length).map(([name, l]) => (name === null ? l.map(row).join('')
        : `<details class="user-group" open><summary><span>${esc(name)}</span><span class="badge">${l.length}</span></summary><div class="user-list">${l.map(row).join('')}</div></details>`)).join('');
    pane.querySelectorAll('[data-user]').forEach((b) => (b.onclick = () => userDialog(users.find((u) => u.id === b.dataset.user), rolesOf(b.dataset.user), pane)));
  };
  pane.innerHTML = `<div class="row wrap" style="margin-bottom:var(--s3)">
      <label class="field grow" style="min-width:200px"><span class="sr">${esc(t('search'))}</span><input class="input" type="search" id="userSearch" placeholder="${esc(t('search'))}"></label>
      ${(users || []).some((u) => !u.active) ? `<label class="check small"><input type="checkbox" id="showInactiveU" ${showInactiveUsers ? 'checked' : ''}><span>${esc(t('showInactive', { n: users.filter((u) => !u.active).length }))}</span></label>` : ''}
      <label class="field" style="min-width:170px"><span class="sr">${esc(t('groupBy'))}</span><select class="input" id="groupBy">${[['group', t('byGroup')], ['project', t('byProject')], ['none', t('noGrouping')]].map(([v, l]) => `<option value="${v}" ${v === groupBy ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <button class="btn" id="groupsBtn">${icon('users')}${esc(t('groups'))}</button>
      <button class="btn" id="exportUsers">${icon('download')}${esc(t('impExport'))}</button>
      <button class="btn" id="importUsers">${icon('file')}${esc(t('impTitle'))}</button>
      <button class="btn" id="welcomeUsers">${icon('mail')}${esc(t('welTitle'))}</button>
      <button class="btn primary" id="addUser">${icon('plus')}${esc(t('newUser'))}</button></div>
    <div class="user-list" id="userList"></div>`;
  render();
  pane.querySelector('#userSearch').oninput = (e) => render(e.target.value);
  pane.querySelector('#showInactiveU')?.addEventListener('change', (e) => { showInactiveUsers = e.target.checked; render(pane.querySelector('#userSearch').value); });
  pane.querySelector('#addUser').onclick = () => userDialog(null, [], pane);
  pane.querySelector('#exportUsers').onclick = (e) => busy(e.currentTarget, exportUsers, t('preparing'));
  pane.querySelector('#importUsers').onclick = () => importUsersDialog(() => { clearMemberCache(); adminUsers(pane); });
  pane.querySelector('#welcomeUsers').onclick = () => welcomeDialog(() => adminUsers(pane));
  pane.querySelector('#groupBy').onchange = (e) => { try { localStorage.setItem('usersGroupBy', e.target.value); } catch { /* private mode */ } render(pane.querySelector('#userSearch').value); };
  pane.querySelector('#groupsBtn').onclick = () => groupsDialog(() => adminUsers(pane));
}

// Admin › Users › Groups: create, rename, order, delete (members are kept per person in the user dialog).
const SUGGESTED_GROUPS = ['Management', 'Planning', 'Methods & Reliability', 'Execution', 'HSE', 'Client / OCP'];
async function reloadGroups() {
  const [g, m] = await Promise.all([q(sb.from('user_groups').select('*').order('position').order('name')), q(sb.from('user_group_members').select('*'))]);
  state.groups = g; state.groupMembers = m;
}
function groupsDialog(onDone) {
  const count = (gid) => state.groupMembers.filter((m) => m.group_id === gid).length;
  const draw = (d) => {
    d.querySelector('#grpRows').innerHTML = state.groups.length ? state.groups.map((g, i) => `<div class="row grp-row" data-g="${g.id}">
        <label class="field grow"><span class="sr">${esc(t('name'))}</span><input class="input" value="${esc(g.name)}" data-name="${g.id}" maxlength="60"></label>
        <span class="small muted nowrap">${esc(t('groupPeople', { n: count(g.id) }))}</span>
        <button class="btn ghost icon-btn sm" type="button" data-gup="${g.id}" aria-label="${esc(t('moveUp'))}" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button>
        <button class="btn ghost icon-btn sm" type="button" data-gdel="${g.id}" aria-label="${esc(t('delete'))} ${esc(g.name)}">${icon('trash')}</button></div>`).join('')
      : `<p class="muted small">${esc(t('noGroupsYet'))}</p>`;
    d.querySelector('#grpSuggest').hidden = state.groups.length > 0;
    d.querySelectorAll('[data-name]').forEach((inp) => (inp.onchange = async () => {
      const v = inp.value.replace(/[,;]/g, ' ').replace(/\s+/g, ' ').trim(); if (!v) return draw(d); // commas separate groups in the Excel
      const { error } = await sb.from('user_groups').update({ name: v }).eq('id', inp.dataset.name);
      if (error) return toast(errText(error), true);
      await reloadGroups(); toast(t('saved'));
    }));
    d.querySelectorAll('[data-gup]').forEach((b) => (b.onclick = async () => {
      const i = state.groups.findIndex((g) => g.id === Number(b.dataset.gup)); if (i < 1) return;
      const list = state.groups.slice(); [list[i - 1], list[i]] = [list[i], list[i - 1]];
      await Promise.all(list.map((g, k) => sb.from('user_groups').update({ position: k }).eq('id', g.id)));
      await reloadGroups(); draw(d);
    }));
    d.querySelectorAll('[data-gdel]').forEach((b) => (b.onclick = async () => {
      const g = state.groups.find((x) => x.id === Number(b.dataset.gdel));
      if (!(await confirmDialog(t('confirmDeleteGroup', { g: g.name, n: count(g.id) }), t('delete'), true))) return;
      const { error } = await sb.from('user_groups').delete().eq('id', g.id);
      if (error) return toast(errText(error), true);
      await reloadGroups(); draw(d);
    }));
  };
  openDialog(`<form method="dialog" novalidate class="stack">${dialogHead(t('groups'))}
    <div class="info">${icon('info')}<p class="small">${esc(t('groupsHelp'))}</p></div>
    <div id="grpRows" class="stack-sm"></div>
    <div class="row" id="grpAdd"><label class="field grow"><span class="sr">${esc(t('newGroup'))}</span><input class="input" name="newg" maxlength="60" placeholder="${esc(t('newGroupPh'))}"></label><button class="btn" type="submit">${icon('plus')}${esc(t('add'))}</button></div>
    <button class="btn ghost" type="button" id="grpSuggest">${icon('plus')}${esc(t('addSuggestedGroups', { g: SUGGESTED_GROUPS.join(', ') }))}</button>
    <div class="dialog-foot"><button class="btn primary" type="button" data-close>${esc(t('done'))}</button></div></form>`, (d) => {
    const f = d.querySelector('form');
    draw(d);
    f.onsubmit = (e) => {
      e.preventDefault();
      const v = f.elements.newg.value.replace(/[,;]/g, ' ').replace(/\s+/g, ' ').trim(); if (!v) return;
      busy(f.querySelector('[type=submit]'), async () => {
        await q(sb.from('user_groups').insert({ name: v, position: state.groups.length }).select('id'));
        f.elements.newg.value = ''; await reloadGroups(); draw(d);
      });
    };
    d.querySelector('#grpSuggest').onclick = (e) => busy(e.currentTarget, async () => {
      await q(sb.from('user_groups').insert(SUGGESTED_GROUPS.map((name, position) => ({ name, position }))).select('id'));
      await reloadGroups(); draw(d);
    });
    d.addEventListener('close', () => onDone?.());
  }, 'wide');
}

function userDialog(u, roles, pane) {
  const roleOf = (pid) => roles.find((r) => r.project_id === pid)?.role || '';
  const kpiOf = (pid) => Boolean(roles.find((r) => r.project_id === pid)?.can_see_kpis);
  const opts = (pid) => [['', t('notMember')], ['member', t('roleMember')], ['planner', t('rolePlanner')], ['chair', t('roleChair')], ['manager', t('roleManager')]]
    .map(([v, l]) => `<option value="${v}" ${roleOf(pid) === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const self = u && u.id === state.profile.id;
  openDialog(`<form method="dialog" novalidate>${dialogHead(u ? (u.full_name || u.username) : t('newUser'))}
    <div class="form-grid two">
      <label class="field"><span class="lbl">${esc(t('username'))}</span><input class="input" name="username" value="${esc(u?.username || '')}" ${u ? 'readonly' : ''} autocapitalize="none" spellcheck="false" autocomplete="off"></label>
      <label class="field"><span class="lbl">${esc(t('fullName'))}</span><input class="input" name="full_name" value="${esc(u?.full_name || '')}" autocomplete="off"></label>
      <label class="field"><span class="lbl">${esc(t('email'))} <span class="opt">(${esc(t('optional'))})</span></span><input class="input" type="email" name="email" value="${esc(u?.email || '')}" autocomplete="off"><span class="hint">${esc(t('emailHint'))}</span></label>
      <label class="field"><span class="lbl">${esc(t('language'))}</span><select class="input" name="language">${LANGS.map((l) => `<option value="${l}" ${l === (u?.language || 'fr') ? 'selected' : ''}>${LANG_NAMES[l]}</option>`).join('')}</select></label>
      <label class="field"><span class="lbl">${esc(t('company'))}</span><input class="input" name="company" value="${esc(u?.company ?? 'JESA')}" placeholder="${esc(t('companyPh'))}"><span class="hint">${esc(t('companyHint'))}</span></label>
      <label class="field"><span class="lbl">${esc(t('phone'))} <span class="opt">(${esc(t('optional'))})</span></span><input class="input" type="tel" name="phone" value="${esc(u?.phone || '')}" autocomplete="off"></label>
      <label class="field"><span class="lbl">${esc(t('globalRole'))}</span><select class="input" name="role" ${self ? 'disabled' : ''}><option value="user">${esc(t('roleUser'))}</option><option value="admin" ${u?.role === 'admin' ? 'selected' : ''}>${esc(t('roleAdmin'))}</option></select></label>
      <label class="field"><span class="lbl">${esc(u ? t('newPassword') : t('tempPasswordLbl'))}${u ? ` <span class="opt">(${esc(t('optional'))})</span>` : ''}</span>
        <span class="row" style="gap:6px"><input class="input grow" type="text" name="password" autocomplete="off" spellcheck="false" value="${u ? '' : esc(tempPassword())}"><button class="btn sm" type="button" id="genPw">${esc(t('generate'))}</button></span>
        <span class="hint">${esc(t('tempPasswordHint'))}</span></label>
    </div>
    <label class="check" style="margin-top:var(--s3)"><input type="checkbox" name="send_login" ${u ? '' : 'checked'}><span>${esc(t(u ? 'sendTempByEmail' : 'sendWelcome'))}</span></label>
    <p class="small muted" id="sendHint"></p>
    ${u ? `<label class="check" style="margin-top:var(--s4)"><input type="checkbox" name="active" ${u.active ? 'checked' : ''} ${self ? 'disabled' : ''}><span>${esc(t('active'))}</span></label>` : ''}
    ${state.groups.length ? `<fieldset style="margin-top:var(--s4)"><legend>${esc(t('groups'))}</legend><div class="chips">${state.groups.map((g) => `<label class="chip check-chip"><input type="checkbox" name="grp" value="${g.id}" ${u && state.groupMembers.some((m) => m.group_id === g.id && m.user_id === u.id) ? 'checked' : ''}><span>${esc(g.name)}</span></label>`).join('')}</div></fieldset>` : ''}
    <fieldset style="margin-top:var(--s5)"><legend>${esc(t('projectMembership'))}</legend>
      <p class="small muted" style="margin-bottom:var(--s3)">${esc(t('roleHelp'))} ${esc(t('jphRoleHint'))}</p>
      <div class="member-grid">${[...state.projects.filter((p) => !p.is_global), ...state.projects.filter((p) => p.is_global)].map((p) => `<div class="row${p.is_global ? ' jph-role' : ''}"><span><strong>${esc(p.code)}</strong> <span class="muted small">${esc(p.is_global ? t('jphAllProjects') : p.name)}</span></span>
        <span class="row" style="gap:var(--s3)"><label class="check small" title="${esc(t('kpiTickHint'))}"><input type="checkbox" data-kpi="${p.id}" ${kpiOf(p.id) ? 'checked' : ''} ${roleOf(p.id) ? '' : 'disabled'}><span>${icon('chart')}${esc(t('kpis'))}</span></label>
        <label class="sr" for="pr-${p.id}">${esc(t('role'))} ${esc(p.code)}</label><select class="input" id="pr-${p.id}" data-project="${p.id}">${opts(p.id)}</select></span></div>`).join('') || `<p class="muted small">${esc(t('noResults'))}</p>`}</div>
      <p class="small muted" style="margin-top:var(--s2)">${esc(t('canSeeKpisHint'))}</p>
    </fieldset>
    <div class="dialog-foot">${u && !self ? `<button class="btn danger" type="button" id="delUser" style="margin-inline-end:auto">${icon('trash')}${esc(t('delete'))}</button>` : ''}<button class="btn" type="button" data-close>${esc(t('cancel'))}</button><button class="btn primary" type="submit">${esc(t('save'))}</button></div></form>`, (d) => {
    const f = d.querySelector('form');
    // KPIs tick: only with a role; choosing Manager ticks it (can be unticked).
    f.querySelectorAll('[data-project]').forEach((sel) => sel.addEventListener('change', () => {
      const k = f.querySelector(`[data-kpi="${sel.dataset.project}"]`); if (!k) return;
      k.disabled = !sel.value; if (!sel.value) k.checked = false; if (sel.value === 'manager') k.checked = true;
    }));
    d.querySelector('#delUser')?.addEventListener('click', async () => {
      if (!(await confirmDialog(t('confirmDeleteUser', { n: u.full_name || u.username }), t('delete'), true))) return;
      const { error } = await sb.rpc('admin_delete_user', { p_user: u.id });
      if (!error) { d.close(); toast(t('deleted')); clearMemberCache(); return adminUsers(pane); }
      if (!/USER_IN_USE/.test(error.message)) return toast(errText(error), true);
      if (!u.active) return toast(t('inUseKept'), true);
      if (!(await confirmDialog(t('USER_IN_USE'), t('deactivate')))) return;
      const r = await sb.rpc('admin_update_user', { p_user: u.id, p_full_name: u.full_name, p_role: u.role, p_active: false, p_email: u.email, p_language: u.language });
      if (r.error) return toast(errText(r.error), true);
      d.close(); toast(t('deactivated')); adminUsers(pane);
    });
    d.querySelector('#genPw').onclick = () => { f.elements.password.value = tempPassword(); if (u) f.elements.send_login.checked = true; syncSend(); };
    const syncSend = () => {
      const hasMail = EMAIL_RE.test(f.elements.email.value.trim()), hasPw = Boolean(f.elements.password.value);
      f.elements.send_login.disabled = !hasMail || !hasPw;
      d.querySelector('#sendHint').textContent = !hasMail ? t('sendNeedsEmail') : !hasPw ? '' : f.elements.send_login.checked ? t('sendWillMail') : t('sendGiveYourself');
    };
    f.elements.email.addEventListener('input', syncSend); f.elements.password.addEventListener('input', syncSend); f.elements.send_login.addEventListener('change', syncSend); syncSend();
    f.onsubmit = (e) => {
      e.preventDefault();
      const ok = validate(f, {
        username: (v) => (u || /^[a-zA-Z0-9._-]{3,30}$/.test(v) ? '' : t('BAD_USERNAME')),
        full_name: (v) => (v ? '' : t('required')),
        email: (v) => (v && !EMAIL_RE.test(v) ? t('badEmail') : ''),
        password: (v) => ((!u || v) && v.length < 8 ? t('SHORT_PASSWORD') : ''),
      });
      if (!ok) return;
      busy(f.querySelector('[type=submit]'), async () => {
        const el = f.elements;
        let uid = u?.id;
        if (u) {
          const { error } = await sb.rpc('admin_update_user', {
            p_user: uid, p_full_name: el.full_name.value.trim(), p_role: self ? 'admin' : el.role.value,
            p_active: self ? true : el.active.checked, p_email: el.email.value.trim(), p_language: el.language.value,
          });
          if (error) throw error;
          if (el.password.value) { const r = await sb.rpc('admin_set_password', { p_user: uid, p_password: el.password.value }); if (r.error) throw r.error; }
        } else {
          const { data, error } = await sb.rpc('admin_create_user', {
            p_username: el.username.value.trim(), p_full_name: el.full_name.value.trim(), p_password: el.password.value,
            p_role: el.role.value, p_email: el.email.value.trim(), p_language: el.language.value,
          });
          if (error) throw error;
          uid = data;
        }
        { const r = await sb.rpc('admin_set_contact', { p_user: uid, p_company: el.company.value.trim(), p_phone: el.phone.value.trim() }); if (r.error) throw r.error; }
        { // groups: only write what changed
          const want = new Set([...f.querySelectorAll('[name=grp]:checked')].map((c) => Number(c.value)));
          const had = new Set(state.groupMembers.filter((m) => m.user_id === uid).map((m) => m.group_id));
          const add = [...want].filter((g) => !had.has(g)).map((g) => ({ group_id: g, user_id: uid })), del = [...had].filter((g) => !want.has(g));
          if (add.length) { const r = await sb.from('user_group_members').insert(add); if (r.error) throw r.error; }
          if (del.length) { const r = await sb.from('user_group_members').delete().eq('user_id', uid).in('group_id', del); if (r.error) throw r.error; }
          state.groupMembers = [...state.groupMembers.filter((m) => !(m.user_id === uid && del.includes(m.group_id))), ...add];
        }
        // A password set here is temporary: the user changes it at the next sign-in (except your own).
        // Project roles: only write what changed.
        const wanted = [...f.querySelectorAll('[data-project]')].map((s) => ({ project_id: Number(s.dataset.project), role: s.value, can_see_kpis: Boolean(f.querySelector(`[data-kpi="${s.dataset.project}"]`)?.checked) }));
        const removed = wanted.filter((w) => !w.role && roleOf(w.project_id)).map((w) => w.project_id);
        const upserts = wanted.filter((w) => w.role && (w.role !== roleOf(w.project_id) || w.can_see_kpis !== kpiOf(w.project_id))).map((w) => ({ ...w, user_id: uid }));
        if (removed.length) { const r = await sb.from('project_members').delete().eq('user_id', uid).in('project_id', removed); if (r.error) throw r.error; }
        if (upserts.length) { const r = await sb.from('project_members').upsert(upserts, { onConflict: 'project_id,user_id' }); if (r.error) throw r.error; }
        let mailed = false;
        if (el.password.value && uid !== state.profile.id) {
          if (!u) { const r = await sb.rpc('admin_set_password', { p_user: uid, p_password: el.password.value }); if (r.error) throw r.error; } // marks it temporary
          if (el.send_login.checked && !el.send_login.disabled) {
            const r = await sb.rpc('admin_send_login', { p_user: uid, p_password: el.password.value, p_kind: u ? 'temp_password' : 'welcome' }); if (r.error) throw r.error;
            mailed = true;
          }
        }
        d.close(); toast(mailed ? t('loginMailed', { e: el.email.value.trim() }) : u ? t('saved') : t('userCreated'));
        clearMemberCache();
        if (uid === state.profile.id) await loadContext(); // own language and memberships
        adminUsers(pane);
      });
    };
  });
}

// Admin › E-mails: what the e-mail job sent, and the minutes requests with their status.
// ───────── Admin › Categories (Build 32): the list every action chooses from ─────────
const SUGGESTED_CATEGORIES = ['Safety', 'Maintenance', 'Reliability', 'Quality', 'Planning', 'Operations', 'Environment', 'Training'];
async function reloadCategories() { state.categories = await q(sb.from('action_categories').select('*').order('position').order('name')); }
async function adminCategories(pane) {
  let showInactive = false;
  try { await reloadCategories(); } catch (e) { pane.innerHTML = `<div class="card empty">${esc(t('runSqlFirst'))}</div>`; return; }
  const counts = {};
  const used = await sb.from('actions').select('category_id').not('category_id', 'is', null);
  (used.data || []).forEach((r) => { counts[r.category_id] = (counts[r.category_id] || 0) + 1; });
  const draw = () => {
    const list = state.categories.filter((c) => showInactive || c.active !== false);
    const inactive = state.categories.filter((c) => c.active === false).length;
    pane.innerHTML = `<div class="card stack">
      <div class="row wrap"><div class="grow"><h2 class="section-title" style="margin:0">${esc(t('categories'))}</h2><p class="small muted" style="margin:4px 0 0">${esc(t('categoriesHelp'))}</p></div>
        ${inactive ? `<label class="check small"><input type="checkbox" id="catInactive" ${showInactive ? 'checked' : ''}><span>${esc(t('showInactive', { n: inactive }))}</span></label>` : ''}</div>
      <div class="stack-sm" id="catRows">${list.length ? list.map((c, i) => `<div class="row grp-row${c.active === false ? ' muted' : ''}">
          <label class="field grow"><span class="sr">${esc(t('name'))}</span><input class="input" value="${esc(c.name)}" data-cname="${c.id}" maxlength="60"></label>
          <span class="small muted nowrap">${esc(t('nActions', { n: counts[c.id] || 0 }))}</span>
          ${c.active === false ? `<span class="badge">${esc(t('inactive'))}</span>` : ''}
          <button class="btn ghost icon-btn sm" type="button" data-cup="${c.id}" aria-label="${esc(t('moveUp'))}" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button>
          <button class="btn ghost sm" type="button" data-cact="${c.id}">${esc(c.active === false ? t('activate') : t('deactivate'))}</button>
          ${counts[c.id] ? '' : `<button class="btn ghost icon-btn sm" type="button" data-cdel="${c.id}" aria-label="${esc(t('delete'))} ${esc(c.name)}">${icon('trash')}</button>`}</div>`).join('')
        : `<p class="muted small">${esc(t('noCategoriesYet'))}</p>`}</div>
      <form class="row" id="catAdd" novalidate><label class="field grow"><span class="sr">${esc(t('newCategory'))}</span><input class="input" name="newc" maxlength="60" placeholder="${esc(t('newCategoryPh'))}"></label><button class="btn" type="submit">${icon('plus')}${esc(t('add'))}</button></form>
      ${SUGGESTED_CATEGORIES.some((n) => !state.categories.some((c) => c.name.toLowerCase() === n.toLowerCase())) ? `<div><button class="btn ghost" type="button" id="catSuggest">${icon('plus')}${esc(t('addSuggestedCategories', { g: SUGGESTED_CATEGORIES.filter((n) => !state.categories.some((c) => c.name.toLowerCase() === n.toLowerCase())).join(', ') }))}</button></div>` : ''}
    </div>`;
    const save = async (fn) => { try { await fn(); await reloadCategories(); draw(); } catch (e) { toast(errText(e), true); } };
    pane.querySelector('#catInactive')?.addEventListener('change', (e) => { showInactive = e.target.checked; draw(); });
    pane.querySelectorAll('[data-cname]').forEach((inp) => (inp.onchange = () => {
      const v = inp.value.replace(/\s+/g, ' ').trim(); if (!v) return draw();
      save(async () => { await q(sb.from('action_categories').update({ name: v }).eq('id', inp.dataset.cname).select('id')); toast(t('saved')); });
    }));
    pane.querySelectorAll('[data-cup]').forEach((b) => (b.onclick = () => save(async () => {
      const all = state.categories.slice(), i = all.findIndex((c) => c.id === Number(b.dataset.cup));
      // Swap with the previous one shown (inactive ones may be hidden in between).
      const shown = all.filter((c) => showInactive || c.active !== false), k = shown.findIndex((c) => c.id === Number(b.dataset.cup));
      if (k < 1) return;
      const j = all.indexOf(shown[k - 1]); [all[j], all[i]] = [all[i], all[j]];
      await Promise.all(all.map((c, n) => sb.from('action_categories').update({ position: n }).eq('id', c.id)));
    })));
    pane.querySelectorAll('[data-cact]').forEach((b) => (b.onclick = () => save(async () => {
      const c = state.categories.find((x) => x.id === Number(b.dataset.cact));
      await q(sb.from('action_categories').update({ active: c.active === false }).eq('id', c.id).select('id'));
    })));
    pane.querySelectorAll('[data-cdel]').forEach((b) => (b.onclick = async () => {
      const c = state.categories.find((x) => x.id === Number(b.dataset.cdel));
      if (!(await confirmDialog(t('confirmDeleteCategory', { g: c.name }), t('delete'), true))) return;
      save(() => q(sb.from('action_categories').delete().eq('id', c.id).select('id')));
    }));
    const form = pane.querySelector('#catAdd');
    form.onsubmit = (e) => {
      e.preventDefault();
      const v = form.elements.newc.value.replace(/\s+/g, ' ').trim(); if (!v) return;
      if (state.categories.some((c) => c.name.toLowerCase() === v.toLowerCase())) return toast(t('categoryExists'), true);
      busy(form.querySelector('[type=submit]'), () => save(() => q(sb.from('action_categories').insert({ name: v, position: state.categories.length }).select('id'))));
    };
    pane.querySelector('#catSuggest')?.addEventListener('click', (e) => busy(e.currentTarget, () => save(async () => {
      const add = SUGGESTED_CATEGORIES.filter((n) => !state.categories.some((c) => c.name.toLowerCase() === n.toLowerCase()));
      await q(sb.from('action_categories').insert(add.map((name, k) => ({ name, position: state.categories.length + k }))).select('id'));
    })));
  };
  draw();
}

// ───────── Admin › Ideas: suggestions sent from the hub page (j-maintenance.com) ─────────
const IDEA_STATUSES = ['new', 'reviewing', 'planned', 'done', 'declined'];
async function adminIdeas(pane) {
  let filter = 'open';
  let rows;
  try { rows = await q(sb.from('ideas').select('*').order('created_at', { ascending: false }).limit(500)); }
  catch (e) { pane.innerHTML = `<div class="card empty">${esc(t('runSqlFirst'))}</div>`; return; }
  const draw = () => {
    const list = rows.filter((r) => filter === 'all' || (filter === 'open' ? ['new', 'reviewing', 'planned'].includes(r.status) : r.status === filter));
    const n = (st) => rows.filter((r) => r.status === st).length;
    pane.innerHTML = `<div class="card stack">
      <div class="row wrap"><div class="grow"><h2 class="section-title" style="margin:0">${esc(t('ideas'))}</h2><p class="small muted" style="margin:4px 0 0">${esc(t('ideasHelp'))}</p></div>
        <label class="field" style="min-width:200px"><span class="sr">${esc(t('status'))}</span><select class="input" id="ideaFilter">
          ${[['open', t('ideaOpen')], ...IDEA_STATUSES.map((st) => [st, `${t(`idea_${st}`)} (${n(st)})`]), ['all', t('all')]].map(([v, l]) => `<option value="${v}" ${v === filter ? 'selected' : ''}>${esc(l)}</option>`).join('')}
        </select></label></div>
      <div class="stack-sm">${list.length ? list.map((r) => `<article class="idea-row" data-idea="${r.id}">
          <div class="row wrap" style="gap:8px"><strong class="grow">${esc(r.title)}</strong>${r.category ? `<span class="cat-tag">${icon('tag')}${esc(r.category)}</span>` : ''}<span class="small muted nowrap">${esc(fmtDateTime(r.created_at))}</span></div>
          ${r.details ? `<p class="idea-details">${esc(r.details)}</p>` : ''}
          <p class="small muted" style="margin:0">${esc(r.name || t('ideaAnonymous'))}${r.email ? ` · <a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ''} · ${esc(r.lang.toUpperCase())}</p>
          <div class="row wrap" style="gap:8px;margin-top:8px">
            <select class="input" data-ist="${r.id}" style="max-width:180px" aria-label="${esc(t('status'))}">${IDEA_STATUSES.map((st) => `<option value="${st}" ${st === r.status ? 'selected' : ''}>${esc(t(`idea_${st}`))}</option>`).join('')}</select>
            <input class="input grow" data-inote="${r.id}" maxlength="1000" value="${esc(r.admin_note || '')}" placeholder="${esc(t('ideaNotePh'))}" aria-label="${esc(t('ideaNotePh'))}">
            <button class="btn ghost icon-btn sm" type="button" data-idel="${r.id}" aria-label="${esc(t('delete'))}">${icon('trash')}</button>
          </div></article>`).join('') : `<p class="muted small">${esc(t('noIdeas'))}</p>`}</div></div>`;
    pane.querySelector('#ideaFilter').onchange = (e) => { filter = e.target.value; draw(); };
    const save = async (id, patch) => {
      const { error } = await sb.from('ideas').update(patch).eq('id', id);
      if (error) return toast(errText(error), true);
      Object.assign(rows.find((r) => String(r.id) === String(id)), patch); toast(t('saved'));
    };
    pane.querySelectorAll('[data-ist]').forEach((el) => (el.onchange = () => save(el.dataset.ist, { status: el.value }).then(draw)));
    pane.querySelectorAll('[data-inote]').forEach((el) => (el.onchange = () => save(el.dataset.inote, { admin_note: el.value.trim() })));
    pane.querySelectorAll('[data-idel]').forEach((b) => (b.onclick = async () => {
      if (!(await confirmDialog(t('confirmDeleteIdea'), t('delete'), true))) return;
      const { error } = await sb.from('ideas').delete().eq('id', b.dataset.idel);
      if (error) return toast(errText(error), true);
      rows = rows.filter((r) => String(r.id) !== b.dataset.idel); draw();
    }));
  };
  draw();
}

async function adminEmails(pane) {
  const [log, reqs, mtgs] = await Promise.all([
    q(sb.from('email_log').select('*').order('sent_at', { ascending: false }).limit(100)),
    q(sb.from('email_requests').select('*').order('created_at', { ascending: false }).limit(30)),
    q(sb.from('meetings').select('id, title, starts_at').order('starts_at', { ascending: false }).limit(200)),
  ]);
  const mt = (id) => mtgs.find((x) => x.id === id);
  pane.innerHTML = `<div class="stack">
    <div class="info">${icon('info')}<p class="small">${esc(t('emailsInfo'))}</p></div>
    <h2>${esc(t('emailRequests'))}</h2>
    ${reqs.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('when'))}</th><th>${esc(t('meetings'))}</th><th>${esc(t('status'))}</th><th>${esc(t('recipient'))}</th></tr></thead><tbody>
      ${reqs.map((r) => `<tr><td class="nowrap small">${esc(fmtDateTime(r.created_at))}</td><td>${r.meeting_id ? `<a href="#/meeting/${r.meeting_id}">${esc(mt(r.meeting_id)?.title || '—')}</a> <span class="small muted">${esc(mt(r.meeting_id) ? fmtDate(mt(r.meeting_id).starts_at) : '')}</span>` : `${esc(t(`kind_${r.kind}`))} · ${esc(state.people[r.user_id]?.full_name || '—')}`}</td>
        <td><span class="badge rq-${r.status}">${esc(t(`rq_${r.status}`))}</span>${r.error ? `<div class="small" style="color:var(--danger)">${esc(r.error)}</div>` : ''}</td><td class="small">${r.recipients?.length || ''}</td></tr>`).join('')}
    </tbody></table></div>` : `<p class="muted">${esc(t('noEmails'))}</p>`}
    <h2>${esc(t('emailLog'))}</h2>
    ${log.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('when'))}</th><th>${esc(t('kind'))}</th><th>${esc(t('recipient'))}</th><th>${esc(t('subject'))}</th></tr></thead><tbody>
      ${log.map((l) => `<tr><td class="nowrap small">${esc(fmtDateTime(l.sent_at))}</td><td class="small">${esc(t(`kind_${l.kind}`))}</td><td class="small">${esc(l.to_email)}</td><td class="small">${esc(l.subject)}</td></tr>`).join('')}
    </tbody></table></div>` : `<p class="muted">${esc(t('noEmails'))}</p>`}
  </div>`;
}

async function adminSettings(pane) {
  const { data: s, error } = await sb.from('settings').select('*').eq('id', 1).single(); if (error) throw error;
  const days = t('days');
  pane.innerHTML = `<form class="card stack" id="setForm" novalidate style="max-width:760px">
    <h2>${esc(t('emailSection'))}</h2>
    <div class="form-grid two">
      <label class="field"><span class="lbl">${esc(t('senderName'))}</span><input class="input" name="sender_name" value="${esc(s.sender_name)}"></label>
      <label class="field"><span class="lbl">${esc(t('timezone'))}</span><input class="input" name="timezone" value="${esc(s.timezone)}"></label>
    </div>
    <label class="check"><input type="checkbox" name="email_minutes" ${s.email_minutes ? 'checked' : ''}><span>${esc(t('emailMinutes'))}</span></label>
    <label class="check" style="margin-inline-start:var(--s5)"><input type="checkbox" name="minutes_review" ${s.minutes_review !== false ? 'checked' : ''}><span>${esc(t('minutesReviewSetting'))}</span></label>
    <fieldset class="stack-sm" style="border-top:1px solid var(--border);padding-top:var(--s4)">
      <label class="check"><input type="checkbox" name="email_reminders" ${s.email_reminders ? 'checked' : ''}><span>${esc(t('emailReminders'))}</span></label>
      <div class="form-grid two">
        <label class="field"><span class="lbl">${esc(t('reminderTime'))}</span><input class="input" type="time" name="reminder_time" value="${esc(s.reminder_time)}"></label>
        <label class="field"><span class="lbl">${esc(t('reminderDays'))}</span><input class="input" type="number" min="0" max="14" name="reminder_days_ahead" value="${s.reminder_days_ahead}"></label>
      </div>
    </fieldset>
    <fieldset class="stack-sm" style="border-top:1px solid var(--border);padding-top:var(--s4)">
      <label class="check"><input type="checkbox" name="email_weekly" ${s.email_weekly ? 'checked' : ''}><span>${esc(t('emailWeekly'))}</span></label>
      <div class="form-grid two">
        <label class="field"><span class="lbl">${esc(t('weeklyDay'))}</span><select class="input" name="weekly_day">${days.map((d, i) => `<option value="${i + 1}" ${s.weekly_day === i + 1 ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
        <label class="field"><span class="lbl">${esc(t('weeklyTime'))}</span><input class="input" type="time" name="weekly_time" value="${esc(s.weekly_time)}"></label>
      </div>
      <label class="field"><span class="lbl">${esc(t('weeklyLanguage'))}</span><select class="input" name="weekly_language">${LANGS.map((l) => `<option value="${l}" ${l === (s.weekly_language || 'fr') ? 'selected' : ''}>${LANG_NAMES[l]}</option>`).join('')}</select></label>
      <label class="field"><span class="lbl">${esc(t('weeklyRecipients'))}</span><textarea class="input" name="weekly_recipients" rows="2" style="min-height:72px">${esc((s.weekly_recipients || []).join(', '))}</textarea><span class="hint">${esc(t('commaSeparated'))}</span></label>
    </fieldset>
    <fieldset class="stack-sm" style="border-top:1px solid var(--border);padding-top:var(--s4)">
      <h2>${esc(t('sapDriveTitle'))}</h2><p class="small muted">${esc(t('sapDriveHelp'))}</p>
      <label class="check"><input type="checkbox" name="sap_drive_enabled" ${s.sap_drive_enabled ? 'checked' : ''}><span>${esc(t('sapDriveEnable'))}</span></label>
      <label class="field"><span class="lbl">${esc(t('sapDriveFile'))}</span><input class="input" name="sap_drive_file" value="${esc(s.sap_drive_file || '')}" placeholder="https://drive.google.com/drive/folders/…"><span class="hint">${esc(t('sapDriveFileHint'))}</span></label>
      <div class="form-grid two">
        <label class="field"><span class="lbl">${esc(t('sapImportTime'))}</span><input class="input" type="time" name="sap_import_time" value="${esc(s.sap_import_time || '07:00')}"></label>
        <label class="field"><span class="lbl">${esc(t('sapDayOffset'))}</span><select class="input" name="sap_day_offset"><option value="1" ${(s.sap_day_offset ?? 1) === 1 ? 'selected' : ''}>${esc(t('sapDayPrev'))}</option><option value="0" ${s.sap_day_offset === 0 ? 'selected' : ''}>${esc(t('sapDaySame'))}</option></select></label>
      </div>
      <div class="row wrap"><button class="btn" type="button" id="sapNow">${icon('download')}${esc(t('sapImportNow'))}</button><span class="small muted">${esc(t('sapImportNowHint'))}</span></div>
      <div id="sapLog"></div>
    </fieldset>
    <fieldset class="stack-sm" style="border-top:1px solid var(--border);padding-top:var(--s4)">
      <h2>${esc(t('lookDefaultTitle'))}</h2><p class="small muted">${esc(t('lookHintAdmin'))}</p>
      ${lookPicker(LOOKS.includes(s.look === 'executive' ? 'classic' : s.look) ? (s.look === 'executive' ? 'classic' : s.look) : 'classic')}
    </fieldset>
    <button class="btn primary" type="submit">${esc(t('save'))}</button></form>`;
  const f = pane.querySelector('#setForm');
  // Latest SAP imports (automatic or "Import now"), refreshed live.
  const drawSapLog = async () => {
    const box = pane.querySelector('#sapLog'); if (!box) return;
    const rows = await q(sb.from('sap_imports').select('*').order('created_at', { ascending: false }).limit(8)).catch(() => []);
    box.innerHTML = rows.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('when'))}</th><th>${esc(t('day'))}</th><th>${esc(t('status'))}</th><th>${esc(t('sapImportMsg'))}</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td class="nowrap small">${esc(fmtDateTime(r.created_at))}</td><td class="nowrap small">${r.day ? esc(fmtDate(r.day)) : '—'}</td><td><span class="badge ${{ ok: 'st-done', partial: 'mtg-planned', unchanged: 'mtg-planned', error: 'late' }[r.status] || ''}">${esc(t(`sapImp_${r.status}`))}</span></td><td class="small">${esc(r.file_name ? `${r.file_name} · ` : '')}${esc(r.message)}</td></tr>`).join('')}</tbody></table></div>`
      : `<p class="small muted">${esc(t('sapNoImports'))}</p>`;
  };
  drawSapLog();
  live(['sap_imports'], drawSapLog);
  pane.querySelector('#sapNow').onclick = (e) => busy(e.currentTarget, async () => {
    const { error } = await sb.rpc('request_sap_import'); if (error) throw error;
    toast(t('sapImportQueued'));
  });
  const emails = () => f.elements.weekly_recipients.value.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  f.onsubmit = (e) => {
    e.preventDefault();
    const ok = validate(f, {
      sender_name: (v) => (v ? '' : t('required')),
      sap_import_time: (v) => (/^\d\d:\d\d$/.test(v) ? '' : t('required')),
      sap_drive_file: (v) => (!f.elements.sap_drive_enabled.checked || /[A-Za-z0-9_-]{20,}/.test(v) ? '' : t('sapDriveFileBad')),
      timezone: (v) => (v ? '' : t('required')),
      reminder_time: (v) => (/^\d\d:\d\d$/.test(v) ? '' : t('required')),
      weekly_time: (v) => (/^\d\d:\d\d$/.test(v) ? '' : t('required')),
      reminder_days_ahead: (v) => (/^\d+$/.test(v) && Number(v) <= 14 ? '' : '0–14'),
      weekly_recipients: () => (emails().every((x) => EMAIL_RE.test(x)) ? '' : t('badEmail')),
    });
    if (!ok) return;
    busy(f.querySelector('[type=submit]'), async () => {
      const el = f.elements;
      const row = {
        sender_name: el.sender_name.value.trim(), timezone: el.timezone.value.trim(),
        email_minutes: el.email_minutes.checked, minutes_review: el.minutes_review.checked, email_reminders: el.email_reminders.checked, email_weekly: el.email_weekly.checked,
        reminder_time: el.reminder_time.value, reminder_days_ahead: Number(el.reminder_days_ahead.value),
        weekly_day: Number(el.weekly_day.value), weekly_time: el.weekly_time.value, weekly_recipients: emails(), weekly_language: el.weekly_language.value,
        look: el.look.value || 'classic',
        sap_drive_enabled: el.sap_drive_enabled.checked, sap_drive_file: el.sap_drive_file.value.trim(), sap_import_time: el.sap_import_time.value || '07:00', sap_day_offset: Number(el.sap_day_offset.value),
        updated_at: new Date().toISOString(),
      };
      const { error: err } = await sb.from('settings').update(row).eq('id', 1); if (err) throw err;
      state.settings = { ...state.settings, ...row }; applyLook(); toast(t('saved'));
    });
  };
}


// ───────── Boot ─────────
window.addEventListener('online', () => route());
window.addEventListener('offline', () => route());
(async () => {
  document.documentElement.lang = getLang();
  if (sb) {
    sb.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') { state.session = null; state.profile = null; history.replaceState(null, '', '#/'); renderLogin(); }
      else if (session) state.session = session;
    });
    const { data } = await sb.auth.getSession();
    state.session = data.session;
  }
  await route();
})().catch(fail);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
