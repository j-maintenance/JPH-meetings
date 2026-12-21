// E-mail job (GitHub Actions, hourly + started by Supabase when minutes are queued).
//   1. Minutes: every queued request (meeting closed / "Send minutes by e-mail") → e-mail with the MOM PDF.
//   2. Daily reminder at Admin › Settings time: one e-mail per person with overdue / soon-due actions.
//   3. Weekly summary on the chosen day and time to the weekly recipients.
// Each step checks what was already sent, so running the job more often is harmless.
//
// Usage: node run.mjs                                  normal run
//        node run.mjs --force reminder|weekly         send now, whatever the time
//        node run.mjs --request 12                    only this minutes request
//        node run.mjs --dry-run                       write the e-mails to jobs/out/, send and record nothing
import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { jsPDF } from 'jspdf';
import { applyPlugin } from 'jspdf-autotable';
import { t } from '../web/i18n.js';
import { minutesModel, drawMinutesPdf, dmy, kpiStatus, kpiNum, kpiTarget, sapFigures, sapFigStatus } from '../web/mom.js';
import { zonedParts, addDays, toMinutes, isoWeek } from './lib/time.mjs';
import { emailEnabled, sendEmail } from './lib/email.mjs';
import { loadMeetingData } from './lib/data.mjs';
import ExcelJS from 'exceljs';
import { driveConfigured, fileIdFrom, fileInfo, download, serviceAccountEmail } from './lib/drive.mjs';
import { parseSapSheet, csvIntoWorkbook, sapRows } from '../web/sap-parse.js';
import { wrap, h2, p, list, table, kpis, button, esc, statusBadge, badge } from './lib/mail.mjs';

applyPlugin(jsPDF);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({ options: {
  force: { type: 'string' }, request: { type: 'string' }, 'dry-run': { type: 'boolean', default: false },
} });
const DRY = args['dry-run'];
// The request number comes from Supabase (email-timer.sql); anything that is not a number is ignored.
const REQUEST = /^\d+$/.test(String(args.request ?? '').trim()) ? Number(String(args.request).trim()) : null;
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
// Not set up yet (GitHub secrets missing): stop quietly instead of failing every hour.
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { console.log('E-mail job not set up yet: add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (docs/SETUP.md).'); process.exit(0); }
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const log = (...a) => console.log(new Date().toISOString(), ...a);
const KST = { good: ['#D1FAE5', '#065F46'], warn: ['#FEF3C7', '#92400E'], bad: ['#FFEDD5', '#9A3412'] };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ───────── Context ─────────
const settings = must(await sb.from('settings').select('*').eq('id', 1).single());
const TZ = settings.timezone || 'Africa/Casablanca';
const APP = (process.env.APP_URL || settings.app_url || '').replace(/\/?$/, '/');
const SENDER = settings.sender_name || 'JESA AM BU Meetings';
const people = Object.fromEntries(must(await sb.from('profiles').select('*')).map((x) => [x.id, x]));
const now = new Date();
const loc = zonedParts(now, TZ);
const today = loc.ymd;
const nowMin = loc.hh * 60 + loc.mm;
const daysLate = (due) => Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${due}T12:00:00Z`)) / 864e5);
log(`Local ${today} ${loc.hh}:${String(loc.mm).padStart(2, '0')} (${TZ}); email=${emailEnabled} dry=${DRY} request=${REQUEST ?? '-'} force=${args.force || '-'}`);
if (args.request !== undefined && REQUEST === null) log(`Ignoring request value "${args.request}" (not a number): normal run.`);
if (!emailEnabled && !DRY) log('E-mail is not configured (EMAIL_API_KEY / EMAIL_FROM): nothing will be sent.');

async function deliver({ kind, related, to, subject, html, attachments = [], replyTo }) {
  const list = [...new Map(to.filter((x) => EMAIL_RE.test(x.email || '')).map((x) => [x.email.toLowerCase(), { ...x, email: x.email.toLowerCase() }])).values()];
  if (!list.length) { log(`${kind}: no recipient with an e-mail address`); return { sent: false, to: [] }; }
  if (DRY) {
    const dir = path.join(HERE, 'out'); await fs.mkdir(dir, { recursive: true });
    const base = `${kind}-${String(related).replace(/[^a-z0-9-]+/gi, '_')}`;
    await fs.writeFile(path.join(dir, `${base}.html`), html);
    for (const a of attachments) await fs.writeFile(path.join(dir, a.filename), a.content);
    log(`DRY ${kind} → ${list.map((x) => x.email).join(', ')} | ${subject}`);
    return { sent: true, to: list.map((x) => x.email) };
  }
  if (!emailEnabled) return { sent: false, to: [] };
  await sendEmail({ to: list, subject, html, senderName: SENDER, attachments, replyTo });
  await sb.from('email_log').insert(list.map((x) => ({ kind, to_email: x.email, subject, related_id: String(related), status: 'sent' })));
  log(`sent ${kind} → ${list.length} recipient(s) | ${subject}`);
  return { sent: true, to: list.map((x) => x.email) };
}
const alreadySent = async (kind, related) => (await sb.from('email_log').select('id', { count: 'exact', head: true }).eq('kind', kind).eq('related_id', related)).count > 0;

// ───────── 1. Minutes ─────────
async function logoDataUrl() {
  try { return `data:image/png;base64,${(await fs.readFile(path.join(HERE, '../web/brand/jesa-logo.png'))).toString('base64')}`; } catch { return null; }
}
async function minutesEmail(req) {
  const data = await loadMeetingData(sb, req.meeting_id, TZ);
  const { m, project, series } = data;
  const M = minutesModel(data, { people, tz: TZ });
  const lang = M.lang, tt = M.tt;
  const doc = drawMinutesPdf(new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' }), M, await logoDataUrl());
  const pdf = Buffer.from(doc.output('arraybuffer'));
  const fileName = `MOM_${M.title.replace(/[^A-Za-z0-9]+/g, '_')}_${dmy(m.starts_at, TZ).split('/').reverse().join('-')}.pdf`;
  // Final minutes uploaded during the review (edited in Word): attached instead of the generated PDF.
  const final = (await sb.from('meeting_minutes_files').select('filename, content').eq('meeting_id', m.id).maybeSingle()).data;
  const attachment = final ? { filename: final.filename, content: Buffer.from(final.content, 'base64') } : { filename: fileName, content: pdf };
  // Everyone invited (with an e-mail), the chair, the minutes taker, whoever created / closed the meeting or
  // asked for this e-mail, guests and the series' extra recipients.
  const to = [
    ...data.attendance.map((a) => people[a.user_id]).filter((x) => x?.active !== false),
    people[m.chair_id], people[m.prepared_by], people[m.created_by], people[m.closed_by], people[req.created_by],
    ...data.guests.map((g) => ({ email: g.email, name: g.name })),
    ...(series?.external_recipients || []),
  ].filter(Boolean).map((x) => ({ email: x.email, name: x.full_name || x.name || '' }));
  const decisions = data.decisions.map((d) => esc(d.text));
  const body = [
    p(esc(t('mailMinutesIntro', { title: M.title, date: M.info.date }, lang))),
    table([], [[`<b>${esc(tt('momDate'))}</b>`, `${esc(M.info.date)} · ${esc(M.info.time)}`], [`<b>${esc(tt('momLocation'))}</b>`, esc(M.info.location || '—')],
      [`<b>${esc(tt('chair'))}</b>`, esc(people[m.chair_id]?.full_name || '—')], [`<b>${esc(tt('momPrepared'))}</b>`, esc(M.info.preparedBy)]], ['38%']),
    M.objective ? h2(tt('objectiveLbl')) + p(esc(M.objective)) : '',
    M.kpis.length ? h2(tt('kpiItem')) + table([tt('kpis'), tt('kpiValue'), tt('kpiTarget'), tt('status')], M.kpis.map((k) => [esc(k.cells[0]), `<b>${esc(k.cells[1])}</b>`, esc(k.cells[2]), k.st === 'none' ? '' : badge(k.cells[3], KST[k.st])]), ['', '20%', '20%', '22%']) : '',
    M.sap.length ? h2(tt('sapTitle')) + table([tt('bloc'), tt('sap_performance'), tt('sap_quality'), tt('sapOffTarget')], M.sap.map((x) => [`<b>${esc(x.cells[0])}</b><br><span style="color:#475569;font-size:12px">${esc(x.cells[1])}</span>`,
      x.st[0] === 'none' ? esc(x.cells[2]) : badge(x.cells[2], KST[x.st[0]]), x.st[1] === 'none' ? esc(x.cells[3]) : badge(x.cells[3], KST[x.st[1]]), `<span style="font-size:12px">${esc(x.cells[4])}</span>`]), ['22%', '16%', '16%', '']) : '',
    // With uploaded final minutes the attachment is the reference: no summary that could differ from it.
    final ? '' : h2(`${tt('decisions')} (${decisions.length})`) + list(decisions),
    final ? '' : h2(`${tt('sec4').replace(/^\d+\.\s*/, '')} (${M.actions.length})`),
    final ? '' : M.actions.length ? table([tt('colAction'), tt('colOwner'), tt('colDue')], M.actions.map(([a, o, d]) => [esc(a), esc(o), esc(d)]), ['', '24%', '18%']) : p('—', true),
    M.next.date ? h2(tt('nextMeetingLbl')) + p(esc(`${M.next.date} · ${M.next.time}${M.next.location ? ` · ${M.next.location}` : ''}${M.next.objective ? ` — ${M.next.objective}` : ''}`)) : '',
    p(esc(t(final ? 'mailMinutesFinalAttached' : 'mailMinutesAttached', {}, lang)), !final),
    button(`${APP}#/meeting/${m.id}`, t('mailOpenMeeting', {}, lang)),
  ].join('');
  const subject = t('mailMinutesSubject', { code: project.code, title: M.title, date: M.info.date }, lang);
  const html = wrap({ title: `${tt('momTitle')} — ${M.title}`, preheader: subject, body, lang, appName: t('appName', {}, lang) });
  const res = await deliver({ kind: 'minutes', related: m.id, to, subject, html, attachments: [attachment], replyTo: people[m.prepared_by || m.chair_id]?.email || undefined });
  if (DRY) return;
  if (res.sent) {
    await sb.from('email_requests').update({ status: 'sent', sent_at: new Date().toISOString(), recipients: res.to, error: null }).eq('id', req.id);
    await sb.from('meetings').update({ minutes_sent_at: new Date().toISOString() }).eq('id', m.id);
  } else {
    await sb.from('email_requests').update({ status: emailEnabled ? 'skipped' : 'queued', error: emailEnabled ? 'No recipient with an e-mail address' : null }).eq('id', req.id);
  }
}
async function processMinutes() {
  let qy = sb.from('email_requests').select('*').eq('kind', 'minutes').order('created_at').limit(20);
  qy = (REQUEST ? qy.eq('id', REQUEST) : qy).eq('status', 'queued'); // never a request finished without sending
  for (const req of must(await qy)) {
    try { await minutesEmail(req); }
    catch (e) {
      log(`minutes request ${req.id} failed: ${e.message}`);
      if (!DRY) await sb.from('email_requests').update({ status: 'error', error: String(e.message).slice(0, 500) }).eq('id', req.id);
    }
  }
}

// ───────── User guide PDFs ─────────
// Kept in the private Storage bucket "guides" (else table app_files), not in the repository: the repository is public
// and the screenshots in the guide show real names and actions. jobs/assets/<file> is used instead when it exists (tests).
// The guide in the person's app language (French or English) plus the Arabic one.
const GUIDES = { fr: 'guide-utilisateur-fr.pdf', en: 'user-guide-en.pdf', ar: 'user-guide-ar.pdf' };
const guideCache = {};
async function guideFile(code) {
  if (!guideCache[code]) {
    const local = path.join(HERE, 'assets', GUIDES[code]);
    let content = await fs.readFile(local).catch(() => null);
    // Private Storage bucket "guides" (uploaded in the Supabase dashboard; a re-upload may add "_1" to the name).
    for (const name of [GUIDES[code], GUIDES[code].replace('.pdf', '_1.pdf')]) {
      if (content) break;
      const { data } = await sb.storage.from('guides').download(name);
      if (data) content = Buffer.from(await data.arrayBuffer());
    }
    if (!content) {
      const row = must(await sb.from('app_files').select('content').eq('name', GUIDES[code]).maybeSingle());
      if (!row) throw new Error(`User guide ${GUIDES[code]} is missing (bucket guides / app_files)`);
      content = Buffer.from(row.content, 'base64');
    }
    guideCache[code] = { filename: `JESA-AM-BU-Meetings-guide-${code.toUpperCase()}.pdf`, content };
  }
  return guideCache[code];
}
const guidesFor = async (lang) => Promise.all([lang === 'en' ? 'en' : 'fr', 'ar'].map(guideFile));

// ───────── 1b. Account e-mails: welcome / new temporary password / reset link ─────────
// The secret (temporary password or reset token) is read once here and deleted after sending.
async function accountEmail(req) {
  const u = people[req.user_id];
  const secretRow = (await sb.from('account_secrets').select('*').eq('request_id', req.id).maybeSingle()).data;
  const done = async (status, error = null, to = []) => {
    if (DRY) return;
    await sb.from('email_requests').update({ status, error, recipients: to, sent_at: status === 'sent' ? new Date().toISOString() : null }).eq('id', req.id);
    if (status !== 'queued') await sb.from('account_secrets').delete().eq('request_id', req.id);
  };
  if (!u || !secretRow) return done('skipped', 'Nothing to send (user or secret missing)');
  if (req.kind === 'reset' && Date.now() - Date.parse(req.created_at) > 3600e3) return done('skipped', 'Reset link expired before it could be sent');
  const lang = u.language || 'fr';
  const tl = (k, v = {}) => t(k, v, lang);
  const first = (u.full_name || u.username).split(' ')[0];
  // A missing guide never blocks the login e-mail: it then goes out without the attachments (and without the line about them).
  const attachments = req.kind === 'welcome' ? await guidesFor(lang).catch((e) => { log(`welcome without guide: ${e.message}`); return []; }) : [];
  let subject, title, body;
  if (req.kind === 'reset') {
    const link = `${APP}#/reset?token=${encodeURIComponent(secretRow.secret)}`;
    subject = tl('mailResetSubject'); title = tl('mailResetTitle');
    body = [p(esc(tl('mailHello', { n: first }))), p(esc(tl('mailResetIntro', { u: u.username }))), button(link, tl('mailResetButton')),
      p(esc(tl('mailResetValid')), true), p(`<span style="word-break:break-all;font-size:12px;color:#475569">${esc(link)}</span>`), p(esc(tl('mailResetIgnore')), true)].join('');
  } else {
    const mem = must(await sb.from('project_members').select('project_id, role').eq('user_id', u.id));
    const prj = mem.length ? must(await sb.from('projects').select('id, code, name, active, is_global').in('id', mem.map((m) => m.project_id))) : [];
    const roles = mem.map((m) => ({ role: m.role, projects: prj.find((x) => x.id === m.project_id) })).filter((r) => r.projects?.active);
    const roleName = { manager: tl('roleManager'), chair: tl('roleChair'), planner: tl('rolePlanner'), member: tl('roleMember') };
    subject = tl(req.kind === 'welcome' ? 'mailWelcomeSubject' : 'mailTempSubject'); title = tl(req.kind === 'welcome' ? 'mailWelcomeTitle' : 'mailTempTitle');
    body = [p(esc(tl('mailHello', { n: first }))), p(esc(tl(req.kind === 'welcome' ? 'mailWelcomeIntro' : 'mailTempIntro'))),
      table([], [[`<b>${esc(tl('username'))}</b>`, `<span style="font-family:Consolas,monospace;font-size:15px">${esc(u.username)}</span>`],
        [`<b>${esc(tl('mailTempPassword'))}</b>`, `<span style="font-family:Consolas,monospace;font-size:15px">${esc(secretRow.secret)}</span>`]], ['40%']),
      p(esc(tl('mailMustChange')), true),
      req.kind === 'welcome' && u.role === 'admin' ? p(esc(tl('mailYouAreAdmin'))) : '',
      req.kind === 'welcome' && roles.length ? h2(tl('mailYourProjects')) + list(roles.map((r) => `<b>${esc(r.projects.code)}</b> · ${esc(r.projects.is_global ? tl('jphAllProjects') : r.projects.name)} — ${esc(roleName[r.role] || r.role)}`)) : '',
      button(`${APP}`, tl('mailOpenApp')),
      req.kind === 'welcome' ? p(esc(tl('mailInstallHint')), true) : '',
      req.kind === 'welcome' && attachments.length ? p(esc(tl('mailGuideAttached')), true) : ''].join('');
  }
  const html = wrap({ title, preheader: subject, body, lang, appName: tl('appName'), footerNote: tl('mailFooterAuto') });
  const res = await deliver({ kind: req.kind, related: `${req.kind}:${req.id}`, to: [{ email: u.email, name: u.full_name }], subject, html, attachments });
  if (res.sent) await done('sent', null, res.to);
  else if (emailEnabled) await done('skipped', 'No e-mail address');
}
async function processAccounts() {
  // Every queued account e-mail, whatever request started this run: a bulk import starts many runs at once and
  // GitHub keeps only the latest waiting one, so each run sends everything still queued.
  const qy = sb.from('email_requests').select('*').in('kind', ['welcome', 'temp_password', 'reset']).eq('status', 'queued').order('created_at').limit(200);
  for (const req of must(await qy)) {
    try { await accountEmail(req); }
    catch (e) {
      log(`account request ${req.id} failed: ${e.message}`);
      if (!DRY) await sb.from('email_requests').update({ status: 'error', error: String(e.message).slice(0, 500) }).eq('id', req.id);
    }
  }
}

// ───────── 1b-2. Action reminders sent from the action dialog ─────────
// One e-mail per person with an account (in their language) and one per extra address (in the sender's language).
async function actionReminder(req) {
  const done = async (status, error = null, to = []) => {
    if (DRY) return;
    await sb.from('email_requests').update({ status, error, recipients: to, sent_at: status === 'sent' ? new Date().toISOString() : null }).eq('id', req.id);
  };
  const a = (await sb.from('actions_view').select('*').eq('id', req.action_id).maybeSingle()).data;
  if (!a) return done('skipped', 'Action not found');
  const from = people[req.created_by];
  const sender = from ? (from.full_name || from.username) : SENDER;
  const targets = [
    ...(req.to_users || []).map((id) => people[id]).filter((u) => u && u.active && EMAIL_RE.test(u.email || '')).map((u) => ({ email: u.email, name: u.full_name || u.username, lang: u.language || 'fr' })),
    ...(req.recipients || []).map((e) => ({ email: e, name: '', lang: from?.language || 'fr' })),
  ];
  const sentTo = [];
  for (const r of targets) {
    const tl = (k, v = {}) => t(k, v, r.lang);
    const rows = [
      [`<b>${esc(tl('ref'))}</b>`, `<b>${esc(a.ref)}</b>`],
      [`<b>${esc(tl('description'))}</b>`, esc(a.description) + (a.equipment ? `<br><span style="color:#475569;font-size:12px">${esc(a.equipment)}</span>` : '')],
      [`<b>${esc(tl('owner'))}</b>`, esc([a.owner_name, a.owner_text].filter(Boolean).join(' · ') || '—')],
      [`<b>${esc(tl('due'))}</b>`, a.due_date ? esc(dmy(a.due_date, TZ)) : 'TBD'],
      [`<b>${esc(tl('status'))}</b>`, statusBadge({ ...a, days_late: a.due_date ? daysLate(a.due_date) : 0 }, r.lang)],
      ...(a.series_name ? [[`<b>${esc(tl('seriesOne'))}</b>`, esc(a.series_name)]] : []),
      ...(a.meeting_title ? [[`<b>${esc(tl('raisedIn'))}</b>`, `${esc(a.meeting_title)}${a.meeting_date ? ` (${esc(dmy(a.meeting_date, TZ))})` : ''}`]] : []),
    ];
    const body = [
      r.name ? p(esc(tl('mailHello', { n: r.name.split(' ')[0] }))) : '',
      p(esc(tl('mailActRemIntro', { s: sender }))),
      req.message ? `<div style="margin:0 0 14px;padding:10px 14px;border-left:3px solid #257de0;background:#F5F7FB;font-family:Inter,'Segoe UI',Arial,sans-serif;font-size:14px;line-height:1.5;color:#0f172a"><div style="font-size:12px;color:#475569;margin-bottom:4px">${esc(tl('mailActRemMsg', { s: sender }))}</div>${esc(req.message).replace(/\n/g, '<br>')}</div>` : '',
      table([], rows, ['30%']),
      button(`${APP}#/actions?q=${encodeURIComponent(a.ref)}`, tl('mailOpenAction')),
      from && EMAIL_RE.test(from.email || '') ? p(esc(tl('mailActRemReply', { s: sender })), true) : '',
    ].join('');
    const subject = tl('mailActRemSubject', { r: a.ref, d: a.description.length > 70 ? `${a.description.slice(0, 67)}…` : a.description });
    const html = wrap({ title: tl('mailActRemTitle'), preheader: subject, body, lang: r.lang, appName: tl('appName'), footerNote: tl('mailFooterAuto') });
    const res = await deliver({ kind: 'action_reminder', related: `action_reminder:${req.id}`, to: [{ email: r.email, name: r.name }], subject, html,
      replyTo: from && EMAIL_RE.test(from.email || '') ? from.email : undefined });
    sentTo.push(...res.to);
  }
  if (sentTo.length) await done('sent', null, sentTo);
  else if (emailEnabled || DRY) await done('skipped', 'No recipient with an e-mail address');
}
async function processActionReminders() {
  const qy = sb.from('email_requests').select('*').eq('kind', 'action_reminder').eq('status', 'queued').order('created_at').limit(100);
  for (const req of must(await qy)) {
    try { await actionReminder(req); }
    catch (e) {
      log(`action reminder ${req.id} failed: ${e.message}`);
      if (!DRY) await sb.from('email_requests').update({ status: 'error', error: String(e.message).slice(0, 500) }).eq('id', req.id);
    }
  }
}

// ───────── 1c. SAP KPI file from Google Drive (daily, plus "Import now") ─────────
// At settings.sap_import_time, read the shared file and save its figures for yesterday (or today, per settings).
// Retried every hour until a new version of the file is found; administrators are told once if it has not arrived
// three hours after the import time.
async function sapImport() {
  const asked = must(await sb.from('email_requests').select('*').eq('kind', 'sap_import').eq('status', 'queued').order('created_at'));
  const finishRequests = async (status, error = null) => { if (!DRY && asked.length) await sb.from('email_requests').update({ status, error, sent_at: new Date().toISOString() }).in('id', asked.map((r) => r.id)); };
  const due = settings.sap_drive_enabled && nowMin >= toMinutes(settings.sap_import_time || '07:00');
  if (!asked.length && !due) return;
  const day = addDays(today, -(settings.sap_day_offset ?? 1));
  const record = async (row) => { log(`SAP import ${row.status}: ${row.message}`); if (!DRY) await sb.from('sap_imports').insert({ source: 'drive', file_name: '', file_modified: null, day, blocs: 0, values_saved: 0, message: '', ...row }); };
  if (!driveConfigured || !fileIdFrom(settings.sap_drive_file)) {
    if (asked.length) { await record({ status: 'error', message: !driveConfigured ? 'Google service account key (GOOGLE_SA_KEY) is not set in GitHub.' : 'No Google Drive file is set in Admin › Settings.' }); await finishRequests('error', 'not configured'); }
    return;
  }
  const done = must(await sb.from('sap_imports').select('*').in('status', ['ok', 'partial']).order('created_at', { ascending: false }).limit(1))[0];
  if (!asked.length && done && done.day === day) return; // today's import already done
  try {
    const info = await fileInfo(fileIdFrom(settings.sap_drive_file));
    if (!asked.length && done && done.file_modified && Date.parse(done.file_modified) === Date.parse(info.modifiedTime)) {
      // The script has not refreshed the file yet: note it once, tell administrators after 3 hours.
      const noted = must(await sb.from('sap_imports').select('id').eq('day', day).eq('status', 'unchanged').limit(1)).length;
      if (!noted) await record({ status: 'unchanged', file_name: info.name, file_modified: info.modifiedTime, message: `The file has not changed since ${dmy(done.file_modified, TZ)}: waiting for the new version.` });
      if (nowMin >= toMinutes(settings.sap_import_time || '07:00') + 180) await sapAlert(day, info.name);
      return;
    }
    const { buffer, kind } = await download(info);
    const wb = new ExcelJS.Workbook();
    if (kind === 'csv') csvIntoWorkbook(buffer.toString('utf8'), wb); else await wb.xlsx.load(buffer);
    const [kpis, blocs] = await Promise.all([sb.from('sap_kpis').select('*').eq('active', true).then(must), sb.from('blocs').select('*').eq('active', true).then(must)]);
    const parsed = parseSapSheet(wb, kpis, blocs);
    if (!parsed) throw new Error('No KPI columns found (headers must start with P01…P14, Q01…Q08).');
    const rows = sapRows(parsed, kpis, day);
    if (!DRY && rows.length) { const { error } = await sb.from('sap_values').upsert(rows, { onConflict: 'sap_kpi_id,bloc_id,day' }); if (error) throw new Error(error.message); }
    const missing = parsed.missingBlocs.map((b) => b.sap_entity);
    await record({ status: missing.length || !parsed.matched.length ? 'partial' : 'ok', file_name: info.name, file_modified: info.modifiedTime, blocs: parsed.matched.length, values_saved: rows.length,
      message: [`${parsed.matched.length} bloc(s), ${rows.length} values for ${dmy(day, TZ)}`, missing.length ? `not in the file: ${missing.join(', ')}` : '', parsed.missingCodes.length ? `columns missing: ${parsed.missingCodes.join(', ')}` : ''].filter(Boolean).join(' · ') });
    await finishRequests('sent');
  } catch (e) {
    await record({ status: 'error', message: String(e.message).slice(0, 500) });
    await finishRequests('error', String(e.message).slice(0, 300));
    if (due && nowMin >= toMinutes(settings.sap_import_time || '07:00') + 180) await sapAlert(day, '', e.message);
  }
}
async function sapAlert(day, fileName, error = '') {
  const related = `sap:${day}`;
  if (!DRY && await alreadySent('sap_alert', related)) return;
  const admins = Object.values(people).filter((u) => u.role === 'admin' && u.active && EMAIL_RE.test(u.email || ''));
  for (const u of admins) {
    const lang = u.language || 'fr';
    const body = [p(esc(t('mailHello', { n: (u.full_name || u.username).split(' ')[0] }, lang))), p(esc(t(error ? 'mailSapError' : 'mailSapStale', { d: dmy(day, TZ), f: fileName, e: error }, lang))),
      p(esc(t('mailSapHint', { a: serviceAccountEmail() }, lang)), true), button(`${APP}#/admin/settings`, t('mailOpenSettings', {}, lang))].join('');
    await deliver({ kind: 'sap_alert', related, to: [{ email: u.email, name: u.full_name }], subject: t('mailSapSubject', { d: dmy(day, TZ) }, lang),
      html: wrap({ title: t('mailSapSubject', { d: dmy(day, TZ) }, lang), body, lang, appName: t('appName', {}, lang), footerNote: t('mailFooterAuto', {}, lang) }) });
  }
}

// ───────── 2. Daily reminder ─────────
async function reminders() {
  const due = args.force === 'reminder' || (settings.email_reminders && nowMin >= toMinutes(settings.reminder_time) && nowMin < toMinutes(settings.reminder_time) + 180);
  if (!due) return;
  const until = addDays(today, settings.reminder_days_ahead ?? 2);
  const rows = must(await sb.from('actions_view').select('*').in('status', ['open', 'in_progress', 'waiting']).not('owner_id', 'is', null)
    .lte('due_date', until).order('due_date').order('number'));
  const byOwner = new Map();
  for (const a of rows) { if (!byOwner.has(a.owner_id)) byOwner.set(a.owner_id, []); byOwner.get(a.owner_id).push({ ...a, days_late: daysLate(a.due_date), overdue: a.due_date < today }); }
  for (const [uid, acts] of byOwner) {
    const u = people[uid];
    if (!u || !u.active || !u.reminders || !EMAIL_RE.test(u.email || '')) continue;
    const related = `reminder:${today}:${uid}`;
    if (!DRY && args.force !== 'reminder' && await alreadySent('reminder', related)) continue;
    const lang = u.language || 'fr';
    const late = acts.filter((a) => a.overdue), soon = acts.filter((a) => !a.overdue);
    const rowsOf = (list) => list.map((a) => [`<b style="white-space:nowrap">${esc(a.ref)}</b>`, esc(a.description) + (a.equipment ? `<br><span style="color:#475569;font-size:12px">${esc(a.equipment)}</span>` : ''), esc(dmy(a.due_date, TZ)), statusBadge(a, lang)]);
    const head = [t('ref', {}, lang), t('description', {}, lang), t('due', {}, lang), t('status', {}, lang)];
    const body = [
      p(esc(t('mailHello', { n: (u.full_name || u.username).split(' ')[0] }, lang))),
      p(esc(t('mailReminderIntro', { late: late.length, soon: soon.length }, lang))),
      kpis([[t('overdue', {}, lang), late.length, late.length > 0], [t('mailDueSoon', { d: settings.reminder_days_ahead ?? 2 }, lang), soon.length]]),
      late.length ? h2(t('overdue', {}, lang)) + table(head, rowsOf(late), ['14%', '', '16%', '20%']) : '',
      soon.length ? h2(t('mailDueSoon', { d: settings.reminder_days_ahead ?? 2 }, lang)) + table(head, rowsOf(soon), ['14%', '', '16%', '20%']) : '',
      button(`${APP}#/actions?owner=me&status=open,in_progress,waiting`, t('mailOpenMyActions', {}, lang)),
      p(esc(t('mailReminderOff', {}, lang)), true),
    ].join('');
    const subject = t('mailReminderSubject', { late: late.length, soon: soon.length }, lang);
    await deliver({ kind: 'reminder', related, to: [{ email: u.email, name: u.full_name }], subject, html: wrap({ title: t('mailReminderTitle', {}, lang), preheader: subject, body, lang, appName: t('appName', {}, lang), footerNote: t('mailFooterAuto', {}, lang) }) });
  }
}

// ───────── 3. Weekly summary ─────────
async function weekly() {
  const due = args.force === 'weekly' || (settings.email_weekly && loc.weekday === settings.weekly_day && nowMin >= toMinutes(settings.weekly_time));
  if (!due) return;
  const related = `weekly:${isoWeek(today)}`;
  if (!DRY && args.force !== 'weekly' && await alreadySent('weekly', related)) return;
  const to = (settings.weekly_recipients || []).map((email) => ({ email }));
  if (!to.length) { log('weekly: no recipients set in Admin › Settings'); return; }
  const lang = settings.weekly_language || 'fr';
  const since = addDays(today, -7);
  const projects = must(await sb.from('projects').select('*').eq('active', true).order('code'));
  // SAP PM: latest Performance / Quality per bloc, and the change over the week
  const blocsAll = must(await sb.from('blocs').select('*').eq('active', true).order('position'));
  const sapK = must(await sb.from('sap_kpis').select('*').eq('active', true));
  const pcode = (b) => projects.find((x) => x.id === b.project_id)?.code || '';
  const sapBlocs = blocsAll.filter((b) => b.sap_entity).sort((a, b) => pcode(a).localeCompare(pcode(b)) || a.position - b.position || a.id - b.id);
  const sapV = sapK.length && sapBlocs.length ? must(await sb.from('sap_values').select('*').in('bloc_id', sapBlocs.map((b) => b.id)).gte('day', addDays(today, -15)).lte('day', today).limit(20000)) : [];
  const fig = (v) => (v === null ? '—' : `${v} %`);
  const sapRows = sapBlocs.map((b) => {
    const pr = projects.find((x) => x.id === b.project_id); if (!pr) return null;
    const ks = sapK.filter((k) => k.project_id === b.project_id);
    const now = sapFigures(ks, sapV, b.id, today); if (!now.day) return null;
    const before = sapFigures(ks, sapV, b.id, addDays(now.day, -7));
    const cell = (g, tg) => { const v = now.score[g].pct, st = sapFigStatus(v, tg), d = before.day && v !== null && before.score[g].pct !== null ? v - before.score[g].pct : null;
      return `${st === 'none' ? esc(fig(v)) : badge(fig(v), KST[st])}${d !== null ? `<br><span style="color:#475569;font-size:12px">${d > 0 ? '+' : ''}${d} ${esc(t('mailVsWeek', {}, lang))}</span>` : ''}`; };
    return [`<b>${esc(pr.code)}</b> · ${esc(b.name)}<br><span style="color:#475569;font-size:12px">${esc(dmy(now.day, TZ))}</span>`, cell('performance', pr.sap_target_perf ?? 90), cell('quality', pr.sap_target_qual ?? 90)];
  }).filter(Boolean);
  const sapBlock = sapRows.length ? h2(t('sapTitle', {}, lang)) + table([t('bloc', {}, lang), t('sap_performance', {}, lang), t('sap_quality', {}, lang)], sapRows, ['', '25%', '25%']) : '';
  const open = must(await sb.from('actions_view').select('*').in('status', ['open', 'in_progress', 'waiting']));
  const closed = must(await sb.from('actions_view').select('id, project_id').eq('status', 'done').gte('closed_at', `${since}T00:00:00Z`));
  const created = must(await sb.from('actions').select('id, project_id').gte('created_at', `${since}T00:00:00Z`));
  const meetings = must(await sb.from('meetings').select('id, project_id').eq('status', 'closed').gte('closed_at', `${since}T00:00:00Z`));
  const n = (arr, pid) => arr.filter((x) => x.project_id === pid).length;
  // KPIs: latest value of the week, 7-day average, status of the latest value
  const allKpis = must(await sb.from('project_kpis').select('*').eq('active', true).in('project_id', projects.map((x) => x.id)).order('position'));
  const kv = allKpis.length ? must(await sb.from('kpi_values').select('*').in('kpi_id', allKpis.map((k) => k.id)).gte('day', since).lte('day', today).order('day')) : [];
  const kpiBlock = !allKpis.length ? '' : h2(t('kpis', {}, lang)) + projects.filter((pr) => allKpis.some((k) => k.project_id === pr.id)).map((pr) => {
    const bl = blocsAll.filter((x) => x.project_id === pr.id);
    const rowsK = allKpis.filter((k) => k.project_id === pr.id).flatMap((k) => (bl.length ? bl : [null]).map((bb) => ({ k, bb }))).map(({ k, bb }) => {
      const vs = kv.filter((v) => v.kpi_id === k.id && v.value !== null && (!bb || v.bloc_id === bb.id));
      const last = vs[vs.length - 1];
      const avg = vs.length ? vs.reduce((s2, v) => s2 + Number(v.value), 0) / vs.length : null;
      const st = kpiStatus(k, last?.value);
      return [esc(k.name) + (bb && bl.length > 1 ? `<br><span style="color:#475569;font-size:12px">${esc(bb.name)}</span>` : ''), `<b>${esc(kpiNum(k, last?.value, lang))}</b>`, esc(kpiNum(k, avg, lang)), esc(kpiTarget(k, lang)), st === 'none' ? '' : badge(t(`kst_${st}`, {}, lang), KST[st])];
    });
    return `<p style="margin:12px 0 6px;font-weight:700;color:#253C8D;font-family:Inter,Arial,sans-serif;font-size:14px">${esc(pr.code)} · ${esc(pr.name)}</p>`
      + table([t('kpis', {}, lang), t('mailKpiLast', {}, lang), t('mailKpiAvg', {}, lang), t('kpiTarget', {}, lang), t('status', {}, lang)], rowsK, ['', '16%', '16%', '16%', '20%']);
  }).join('');
  const late = open.filter((a) => a.due_date && a.due_date < today).map((a) => ({ ...a, overdue: true, days_late: daysLate(a.due_date) }))
    .sort((a, b) => b.days_late - a.days_late);
  const body = [
    p(esc(t('mailWeeklyIntro', { from: dmy(since, TZ), to: dmy(today, TZ) }, lang))),
    kpis([[t('openActions', {}, lang), open.length], [t('overdue', {}, lang), late.length, late.length > 0], [t('mailClosed7', {}, lang), closed.length], [t('mailNew7', {}, lang), created.length]]),
    h2(t('projects', {}, lang)),
    table([t('project', {}, lang), t('openActions', {}, lang), t('overdue', {}, lang), t('mailClosed7', {}, lang), t('mailMeetings7', {}, lang)],
      projects.map((pr) => [`<b>${esc(pr.code)}</b><br><span style="color:#475569;font-size:12px">${esc(pr.name)}</span>`, n(open, pr.id), n(late, pr.id) ? `<b style="color:#9A3412">${n(late, pr.id)}</b>` : '0', n(closed, pr.id), n(meetings, pr.id)])),
    sapBlock,
    kpiBlock,
    late.length ? h2(t('mailTopOverdue', { n: Math.min(late.length, 15) }, lang)) + table([t('ref', {}, lang), t('description', {}, lang), t('owner', {}, lang), t('due', {}, lang)],
      late.slice(0, 15).map((a) => [`<b style="white-space:nowrap">${esc(a.ref)}</b>`, esc(a.description), esc(a.owner_name || '—'), `${esc(dmy(a.due_date, TZ))}<br>${statusBadge(a, lang)}`]), ['14%', '', '22%', '20%']) : '',
    button(`${APP}#/actions?overdue=1`, t('mailOpenOverdue', {}, lang)),
  ].join('');
  const subject = t('mailWeeklySubject', { week: isoWeek(today).split('-W')[1] }, lang);
  await deliver({ kind: 'weekly', related, to, subject, html: wrap({ title: t('mailWeeklyTitle', {}, lang), preheader: subject, body, lang, appName: t('appName', {}, lang), footerNote: t('mailFooterAuto', {}, lang) }) });
}

// ───────── 1b-3. User guide e-mail (email_requests kind 'guide') ─────────
// to_users empty = every active user with an e-mail address, once each (email_log related_id `guide:<user id>`, so a second
// request never sends twice). to_users set = only those people (a test): logged as `guide-req<request>:<user id>`, so they
// still get it with the everyone request.
async function guideRequest(req) {
  const everyone = !(req.to_users || []).length;
  const users = (everyone ? Object.values(people) : req.to_users.map((id) => people[id]))
    .filter((u) => u && u.active && EMAIL_RE.test(u.email || ''));
  const sentTo = []; let skipped = 0, failed = 0;
  for (const u of users) {
    const related = everyone ? `guide:${u.id}` : `guide-req${req.id}:${u.id}`;
    if (!DRY && await alreadySent('guide', related)) { skipped++; continue; }
    const lang = u.language || 'fr';
    const tl = (k, v = {}) => t(k, v, lang);
    const first = (u.full_name || u.username).split(' ')[0];
    const body = [p(esc(tl('mailHello', { n: first }))), p(esc(tl('mailGuideIntro'))), p(esc(tl('mailGuideAttached'))),
      table([], [[`<b>${esc(tl('username'))}</b>`, `<span style="font-family:Consolas,monospace;font-size:15px">${esc(u.username)}</span>`]], ['40%']),
      button(`${APP}`, tl('mailOpenApp')), p(esc(tl('mailGuideForgot')), true)].join('');
    const subject = tl('mailGuideSubject');
    try {
      const res = await deliver({ kind: 'guide', related, to: [{ email: u.email, name: u.full_name }], subject, attachments: await guidesFor(lang),
        html: wrap({ title: tl('mailGuideTitle'), preheader: subject, body, lang, appName: tl('appName'), footerNote: tl('mailFooterAuto') }) });
      if (res.sent) sentTo.push(...res.to);
    } catch (e) { failed++; log(`guide → ${u.email} failed: ${e.message}`); }
  }
  log(`guide request ${req.id}: ${sentTo.length} sent, ${skipped} already had it, ${failed} failed, ${users.length} people`);
  if (DRY) return;
  await sb.from('email_requests').update({ status: failed ? 'error' : 'sent', error: failed ? `${failed} failed (see the job log)` : null,
    recipients: sentTo, sent_at: new Date().toISOString() }).eq('id', req.id);
}
async function processGuides() {
  for (const req of must(await sb.from('email_requests').select('*').eq('kind', 'guide').eq('status', 'queued').order('created_at').limit(20))) {
    try { await guideRequest(req); }
    catch (e) {
      log(`guide request ${req.id} failed: ${e.message}`);
      if (!DRY) await sb.from('email_requests').update({ status: 'error', error: String(e.message).slice(0, 500) }).eq('id', req.id);
    }
  }
}

await processMinutes();
await processAccounts();
await processActionReminders();
await processGuides();
await sapImport().catch((e) => log(`SAP import failed: ${e.message}`));
if (!REQUEST) { await reminders(); await weekly(); }
log('done');
