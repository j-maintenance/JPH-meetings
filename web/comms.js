// Client communications: log of what was exchanged with the client, and the replies still due (by us or by the client).
import { t } from './i18n.js';
import {
  sb, state, icon, esc, today, addDays, toast, busy, q, validate, render, openDialog, dialogHead, confirmDialog,
  isAdmin, canSeeAll, commProjectIds, projectById, projectLabel, isGlobal, globalProject, personName,
  fmtDate, fmtDateTime, lateBadge, live, skeleton,
} from './core.js';
import { tickSelect, bindTickSelect } from './actions.js';

const CHANNELS = ['email', 'letter', 'call', 'meeting', 'chat', 'other'];
const CH_ICON = { email: 'mail', letter: 'file', call: 'phone', meeting: 'users', chat: 'comment', other: 'info' };
const REPLY_FILTERS = ['us', 'client', 'late', 'mine', 'replied'];
const KEYS = ['q', 'project', 'dir', 'channel', 'reply', 'from', 'to'];
const REPLY_DAYS = 7; // proposed time to reply
const LIMIT = 500;

const isOpen = (c) => c.reply_from !== 'none' && !c.replied_on;
const isLate = (c) => isOpen(c) && c.reply_due < today();
const dirBadge = (c) => `<span class="badge cm-${c.direction}">${icon(c.direction === 'in' ? 'inbox' : 'send')}${esc(t(`cmDir_${c.direction}`))}</span>`;
const channelHtml = (c) => `<span class="cm-ch">${icon(CH_ICON[c.channel])}${esc(t(`cmCh_${c.channel}`))}</span>`;
function replyHtml(c) {
  if (c.reply_from === 'none') return '';
  if (c.replied_on) return `<span class="badge st-done">${icon('done')}${esc(t('cmRepliedOn', { d: fmtDate(c.replied_on) }))}</span>`;
  return `<span class="badge cm-wait-${c.reply_from}">${esc(t(`cmWait_${c.reply_from}`))}</span> ${isLate(c) ? lateBadge(c.reply_due) : `<span class="small muted nowrap">${esc(t('cmBy', { d: fmtDate(c.reply_due) }))}</span>`}`;
}
const codeOf = (c) => (isGlobal(c.project_id) ? t('jphCommon') : projectById(c.project_id)?.code || '');

function buildQuery(f) {
  let x = sb.from('client_comms').select('*');
  if (f.project) x = x.in('project_id', f.project.split(',').map(Number));
  if (f.dir) x = x.eq('direction', f.dir);
  if (f.channel) x = x.eq('channel', f.channel);
  if (f.from) x = x.gte('comm_date', f.from);
  if (f.to) x = x.lte('comm_date', f.to);
  if (f.reply === 'replied') x = x.not('replied_on', 'is', null);
  else if (f.reply) {
    x = x.neq('reply_from', 'none').is('replied_on', null);
    if (f.reply === 'late') x = x.lt('reply_due', today());
    else if (f.reply === 'mine') x = x.eq('owner_id', state.profile.id);
    else x = x.eq('reply_from', f.reply);
  }
  if (f.q) {
    const s = f.q.replace(/[%,()*"\\]/g, ' ').trim();
    if (s) x = x.or(['ref', 'subject', 'summary', 'contact', 'doc_ref'].map((k) => `${k}.ilike.*${s}*`).join(','));
  }
  // Replies still due: the most urgent first. Everything else: the latest first.
  if (f.reply && f.reply !== 'replied') x = x.order('reply_due');
  return x.order('comm_date', { ascending: false }).order('created_at', { ascending: false }).limit(LIMIT);
}

export async function renderComms(params) {
  const f = {};
  for (const k of KEYS) { const v = params.get(k); if (v) f[k] = v; }
  if (!REPLY_FILTERS.includes(f.reply)) delete f.reply;
  const ids = commProjectIds(), G = globalProject();
  const projOpts = ids.map((id) => [String(id), G && id === G.id ? t('jphCommon') : projectLabel(projectById(id))]);
  if (f.project) { const ok = f.project.split(',').filter((v) => ids.includes(Number(v))); if (ok.length) f.project = ok.join(','); else delete f.project; }
  const sel = (name, opts) => `<select class="input" name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${(f[name] || '') === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const tiles = [['us', 'send', t('cmTile_us')], ['client', 'inbox', t('cmTile_client')], ['late', 'late', t('cmTile_late')], ['mine', 'me', t('cmTile_mine')]];
  render('comms', `<div class="page-head"><div><h1>${esc(t('cmTitle'))}</h1><p class="muted" id="count">…</p></div>
      <button class="btn primary" type="button" id="newComm">${icon('plus')}${esc(t('cmNew'))}</button></div>
    <section class="kpis cm-tiles" aria-label="${esc(t('keyFigures'))}">${tiles.map(([k, ic, l]) => `<button type="button" class="kpi${k === 'late' ? ' late' : ''}" data-tile="${k}" aria-pressed="false"><span class="kpi-top">${icon(ic)}<span>${esc(l)}</span></span><span class="kpi-val" id="cm-${k}">…</span></button>`).join('')}</section>
    <button class="btn phone-only-flex filter-toggle" type="button" id="toggleF" aria-expanded="false" aria-controls="filters">${icon('filter')}${esc(t('filtersOn'))}<span class="badge" id="fCount" hidden></span></button>
    <form class="filters card flat collapsed" id="filters" role="search">
      <label class="field f-search"><span class="lbl">${esc(t('search'))}</span><input class="input" type="search" name="q" value="${esc(f.q || '')}" placeholder="${esc(t('cmSearchPh'))}"></label>
      ${projOpts.length > 1 ? tickSelect('project', t('projects'), projOpts, f.project) : ''}
      <label class="field"><span class="lbl">${esc(t('cmDirection'))}</span>${sel('dir', [['', t('all')], ...['in', 'out'].map((k) => [k, t(`cmDir_${k}`)])])}</label>
      <label class="field"><span class="lbl">${esc(t('cmChannel'))}</span>${sel('channel', [['', t('all')], ...CHANNELS.map((k) => [k, t(`cmCh_${k}`)])])}</label>
      <label class="field"><span class="lbl">${esc(t('cmReply'))}</span>${sel('reply', [['', t('all')], ...REPLY_FILTERS.map((k) => [k, t(`cmTile_${k}`)])])}</label>
      <label class="field"><span class="lbl">${esc(t('cmFrom'))}</span><input class="input" type="date" name="from" value="${esc(f.from || '')}"></label>
      <label class="field"><span class="lbl">${esc(t('cmTo'))}</span><input class="input" type="date" name="to" value="${esc(f.to || '')}"></label>
      <div class="f-clear"><button class="btn ghost" type="button" id="clearF">${esc(t('clearFilters'))}</button></div>
    </form>
    <div id="list" style="margin-top:var(--s4)">${skeleton(5)}</div>`);

  const form = document.getElementById('filters'), list = document.getElementById('list');
  let run = 0;
  const load = async () => {
    const mine = ++run; // a slower, older answer never replaces a newer one
    const p = new URLSearchParams(); for (const k of KEYS) if (f[k]) p.set(k, f[k]);
    history.replaceState(null, '', `#/comms${p.toString() ? `?${p}` : ''}`);
    const n = KEYS.filter((k) => f[k]).length, fc = document.getElementById('fCount'); fc.hidden = !n; fc.textContent = n;
    document.querySelectorAll('[data-tile]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tile === f.reply)));
    let open = sb.from('client_comms').select('reply_from, reply_due, replied_on, owner_id').neq('reply_from', 'none').is('replied_on', null);
    if (f.project) open = open.in('project_id', f.project.split(',').map(Number));
    let rows, due;
    try { [rows, due] = await Promise.all([q(buildQuery(f)), q(open)]); }
    catch (e) {
      if (mine !== run || !list.isConnected) return;
      const noTable = ['42P01', 'PGRST205'].includes(e.code);
      list.innerHTML = `<div class="card empty">${esc(noTable ? t('runSqlFirst') : String(e.message || e))}</div>`; return;
    }
    if (mine !== run || !list.isConnected) return;
    const figures = { us: due.filter((c) => c.reply_from === 'us'), client: due.filter((c) => c.reply_from === 'client'), late: due.filter(isLate), mine: due.filter((c) => c.owner_id === state.profile.id) };
    for (const [k, v] of Object.entries(figures)) document.getElementById(`cm-${k}`).textContent = v.length;
    document.getElementById('count').textContent = rows.length === LIMIT ? t('cmCountMax', { n: LIMIT }) : t('cmCount', { n: rows.length });
    list.innerHTML = rows.length ? table(rows, ids.length > 1) : `<div class="card empty">${icon('mail')}<p>${esc(t(n ? 'cmNoMatch' : 'cmEmpty'))}</p></div>`;
    list.querySelectorAll('[data-comm]').forEach((el) => {
      const show = () => commDialog({ comm: rows.find((c) => c.id === el.dataset.comm), onSaved: load });
      el.onclick = show;
      if (el.tagName === 'TR') el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(); } };
    });
  };
  const set = (k, v) => { if (v) f[k] = v; else delete f[k]; };
  let timer;
  form.addEventListener('input', (e) => {
    const el = e.target; if (!KEYS.includes(el.name)) return;
    set(el.name, el.value); clearTimeout(timer); timer = setTimeout(load, el.name === 'q' ? 300 : 0);
  });
  form.onsubmit = (e) => e.preventDefault();
  bindTickSelect(form, 'project', (vals) => { set('project', vals.join(',')); load(); });
  document.querySelectorAll('[data-tile]').forEach((b) => (b.onclick = () => { set('reply', f.reply === b.dataset.tile ? '' : b.dataset.tile); form.elements.reply.value = f.reply || ''; load(); }));
  const tf = document.getElementById('toggleF');
  tf.onclick = () => tf.setAttribute('aria-expanded', String(!form.classList.toggle('collapsed')));
  document.getElementById('clearF').onclick = () => renderComms(new URLSearchParams());
  document.getElementById('newComm').onclick = () => commDialog({ projectId: f.project ? Number(f.project.split(',')[0]) : undefined, onSaved: load });
  live(['client_comms'], load);
  await load();
}

function table(rows, showProject) {
  const who = (c) => [c.contact, c.doc_ref].filter(Boolean).map(esc).join(' · ');
  return `<div class="table-wrap desk-only"><table class="table actions-table"><thead><tr>
      <th>${esc(t('ref'))}</th><th>${esc(t('cmDate'))}</th><th>${esc(t('cmDirection'))}</th><th>${esc(t('cmSubject'))}</th><th>${esc(t('cmContact'))}</th><th>${esc(t('cmReply'))}</th><th>${esc(t('cmOwner'))}</th>
    </tr></thead><tbody>${rows.map((c) => `<tr data-comm="${c.id}" tabindex="0">
      <td class="num nowrap"><strong>${esc(c.ref)}</strong></td>
      <td class="num nowrap">${esc(fmtDate(c.comm_date))}</td>
      <td class="nowrap">${dirBadge(c)}<span class="small muted" style="display:block;margin-top:4px">${channelHtml(c)}</span></td>
      <td><span class="desc">${esc(c.subject)}</span>${c.summary ? `<span class="small muted cm-sum">${esc(c.summary)}</span>` : ''}</td>
      <td class="small">${who(c) || '—'}</td>
      <td>${replyHtml(c) || '<span class="muted">—</span>'}</td>
      <td class="small">${c.owner_id ? esc(personName(c.owner_id)) : '—'}</td></tr>`).join('')}</tbody></table></div>
    <div class="stack-sm phone-only">${rows.map((c) => `<button type="button" class="list-card" data-comm="${c.id}"><span class="grow">
      <span class="row wrap" style="gap:6px"><span class="ref">${esc(c.ref)}</span>${dirBadge(c)}</span>
      <span class="desc">${esc(c.subject)}</span>
      <span class="small muted">${showProject ? `${esc(codeOf(c))} · ` : ''}${channelHtml(c)} · ${esc(fmtDate(c.comm_date))}${c.contact ? ` · ${esc(c.contact)}` : ''}</span>
      ${c.reply_from !== 'none' ? `<span class="row wrap" style="gap:6px;margin-top:4px">${replyHtml(c)}</span>` : ''}</span></button>`).join('')}</div>`;
}

// People who can open this project's communications (so the person following a reply can see it).
async function commPeople(projectId) {
  const G = globalProject();
  const rows = await q(sb.from('project_members').select('user_id, project_id, role, can_see_comms').in('project_id', [projectId, ...(G ? [G.id] : [])]));
  const own = new Map(rows.filter((r) => r.project_id === projectId).map((r) => [r.user_id, r.role]));
  const ok = new Set(rows.filter((r) => r.can_see_comms || (own.get(r.user_id) || r.role) === 'manager').map((r) => r.user_id));
  return Object.values(state.people).filter((p) => p.active !== false && (p.role === 'admin' || ok.has(p.id)))
    .sort((a, b) => (a.full_name || '').localeCompare(b.full_name || ''));
}

// opts: { comm?, projectId?, replyTo?, onSaved? }. replyTo = the entry this one answers.
async function commDialog(opts = {}) {
  const c = opts.comm || null, parent = opts.replyTo || null;
  const ids = commProjectIds();
  let projectId = c?.project_id || parent?.project_id || (ids.includes(opts.projectId) ? opts.projectId : ids[0]);
  let people, contacts, links;
  const loadContacts = async (pid) => [...new Set((await q(sb.from('client_comms').select('contact').eq('project_id', pid).neq('contact', '').order('created_at', { ascending: false }).limit(300))).map((r) => r.contact))];
  try {
    [people, contacts, links] = await Promise.all([commPeople(projectId), loadContacts(projectId),
      c ? q(sb.from('client_comms').select('*').or(`reply_to.eq.${c.id}${c.reply_to ? `,id.eq.${c.reply_to}` : ''}`).order('comm_date')) : []]);
  } catch (e) { return toast(['42P01', 'PGRST205', '42703'].includes(e.code) ? t('runSqlFirst') : t('error', { m: e.message || e }), true); }
  const v = c || {
    comm_date: today(), direction: parent ? (parent.reply_from === 'us' ? 'out' : 'in') : 'in', channel: parent?.channel || 'email', contact: parent?.contact || '',
    subject: parent ? (/^re\s*:/i.test(parent.subject) ? parent.subject : `RE: ${parent.subject}`).slice(0, 200) : '', summary: '', doc_ref: '', reply_from: 'none', reply_due: null, owner_id: state.profile.id,
  };
  const canDelete = c && (isAdmin() || canSeeAll(c.project_id) || c.created_by === state.profile.id);
  const seg = (name, vals, cur, lbl) => `<div class="seg" role="radiogroup" aria-label="${esc(lbl)}">${vals.map(([k, l]) => `<label><input type="radio" name="${name}" value="${k}" ${k === cur ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;
  const opt = `<span class="opt">(${esc(t('optional'))})</span>`;
  const ownerOpts = () => {
    const cur = v.owner_id && !people.some((p) => p.id === v.owner_id) && c ? [{ id: v.owner_id, full_name: personName(v.owner_id) }] : [];
    return `<option value="">${esc(t('unassigned'))}</option>${[...cur, ...people].map((p) => `<option value="${p.id}" ${p.id === v.owner_id ? 'selected' : ''}>${esc(p.full_name || p.username)}</option>`).join('')}`;
  };
  const contactOpts = () => contacts.map((x) => `<option value="${esc(x)}"></option>`).join('');
  const linkBtn = (x) => `<button type="button" class="list-card" data-link="${x.id}"><span class="grow"><span class="small muted">${esc(t(x.id === c.reply_to ? 'cmAnswers' : 'cmAnsweredBy'))}</span><span class="desc"><b>${esc(x.ref)}</b> · ${esc(x.subject)}</span></span><span class="small muted nowrap">${esc(fmtDate(x.comm_date))}</span></button>`;
  const sub = c ? `${esc(codeOf(c))} · ${esc(t('cmLoggedBy', { n: personName(c.created_by), d: fmtDateTime(c.created_at) }))}${c.updated_by ? ` · ${esc(t('cmChangedBy', { n: personName(c.updated_by), d: fmtDateTime(c.updated_at) }))}` : ''}`
    : parent ? esc(t('cmReplyTo', { r: `${parent.ref} · ${parent.subject}` })) : '';

  openDialog(`<form method="dialog" novalidate class="stack">${dialogHead(c ? c.ref : t(parent ? 'cmLogReply' : 'cmNew'), sub)}
    ${links.length ? `<div class="stack-sm">${links.map(linkBtn).join('')}</div>` : ''}
    ${!c && !parent && ids.length > 1 ? `<label class="field"><span class="lbl">${esc(t('project'))}</span><select class="input" name="project_id">${ids.map((id) => `<option value="${id}" ${id === projectId ? 'selected' : ''}>${esc(projectLabel(projectById(id)))}</option>`).join('')}</select></label>` : ''}
    ${seg('direction', ['in', 'out'].map((k) => [k, t(`cmDirL_${k}`)]), v.direction, t('cmDirection'))}
    <div class="form-grid three">
      <label class="field"><span class="lbl">${esc(t('cmDate'))}</span><input class="input" type="date" name="comm_date" max="${today()}" value="${esc(v.comm_date)}"></label>
      <label class="field"><span class="lbl">${esc(t('cmChannel'))}</span><select class="input" name="channel">${CHANNELS.map((k) => `<option value="${k}" ${k === v.channel ? 'selected' : ''}>${esc(t(`cmCh_${k}`))}</option>`).join('')}</select></label>
      <label class="field"><span class="lbl">${esc(t('cmDocRef'))} ${opt}</span><input class="input" name="doc_ref" maxlength="120" value="${esc(v.doc_ref)}" placeholder="${esc(t('cmDocRefPh'))}"></label>
    </div>
    <label class="field"><span class="lbl">${esc(t('cmContact'))}</span><input class="input" name="contact" maxlength="160" list="cmContacts" autocomplete="off" value="${esc(v.contact)}" placeholder="${esc(t('cmContactPh'))}"><datalist id="cmContacts">${contactOpts()}</datalist></label>
    <label class="field"><span class="lbl">${esc(t('cmSubject'))}</span><input class="input" name="subject" maxlength="200" value="${esc(v.subject)}"></label>
    <label class="field"><span class="lbl">${esc(t('cmSummary'))} ${opt}</span><textarea class="input" name="summary" rows="4" maxlength="5000" placeholder="${esc(t('cmSummaryPh'))}">${esc(v.summary)}</textarea></label>
    <fieldset class="status-box"><legend>${esc(t('cmReply'))}</legend>
      ${seg('reply_from', ['none', 'us', 'client'].map((k) => [k, t(`cmNeed_${k}`)]), v.reply_from, t('cmReply'))}
      <div class="form-grid ${c ? 'three' : 'two'}" id="replyBox" style="margin-top:var(--s3)">
        <label class="field"><span class="lbl">${esc(t('cmReplyDue'))}</span><input class="input" type="date" name="reply_due" value="${esc(v.reply_due || '')}"></label>
        <label class="field"><span class="lbl">${esc(t('cmOwner'))}</span><select class="input" name="owner_id">${ownerOpts()}</select></label>
        ${c ? `<label class="field"><span class="lbl">${esc(t('cmReplied'))}</span><input class="input" type="date" name="replied_on" max="${today()}" value="${esc(c.replied_on || '')}"><span class="hint">${esc(t('cmRepliedHint'))}</span></label>` : ''}
      </div></fieldset>
    <div class="dialog-foot">
      ${canDelete ? `<button class="btn danger" type="button" data-act="delete" style="margin-inline-end:auto">${icon('trash')}${esc(t('delete'))}</button>` : ''}
      ${c && isOpen(c) ? `<button class="btn" type="button" data-act="reply">${icon('send')}${esc(t('cmLogReply'))}</button>` : ''}
      <button class="btn" type="button" data-close>${esc(t('cancel'))}</button>
      <button class="btn primary" type="submit">${esc(t('save'))}</button>
    </div></form>`, (d) => {
    const f = d.querySelector('form'), el = f.elements;
    const syncReply = () => {
      const need = el.reply_from.value !== 'none';
      d.querySelector('#replyBox').hidden = !need;
      if (need && !el.reply_due.value) el.reply_due.value = addDays(el.comm_date.value || today(), REPLY_DAYS);
    };
    f.querySelectorAll('[name=reply_from]').forEach((r) => r.addEventListener('change', syncReply)); syncReply();
    if (el.project_id) el.project_id.onchange = async () => {
      projectId = Number(el.project_id.value);
      const keep = el.owner_id.value;
      try { [people, contacts] = await Promise.all([commPeople(projectId), loadContacts(projectId)]); } catch (e) { return toast(t('error', { m: e.message }), true); }
      el.owner_id.innerHTML = ownerOpts(); if (people.some((p) => p.id === keep)) el.owner_id.value = keep;
      d.querySelector('#cmContacts').innerHTML = contactOpts();
    };
    if (!c) setTimeout(() => el[parent ? 'summary' : 'contact'].focus(), 30);
    d.querySelectorAll('[data-link]').forEach((b) => (b.onclick = () => { d.close(); commDialog({ comm: links.find((x) => x.id === b.dataset.link), onSaved: opts.onSaved }); }));
    d.querySelector('[data-act=reply]')?.addEventListener('click', () => { d.close(); commDialog({ replyTo: c, onSaved: opts.onSaved }); });
    d.querySelector('[data-act=delete]')?.addEventListener('click', async (e) => {
      if (!(await confirmDialog(t('cmConfirmDelete', { r: c.ref }), t('delete'), true))) return;
      busy(e.target.closest('button'), async () => {
        const gone = await q(sb.from('client_comms').delete().eq('id', c.id).select('id'));
        if (!gone.length) throw new Error('NOT_ALLOWED');
        d.close(); toast(t('deleted')); opts.onSaved?.();
      });
    });
    f.onsubmit = (e) => {
      e.preventDefault();
      const need = el.reply_from.value !== 'none';
      const minDate = parent?.comm_date || '';
      if (!validate(f, {
        comm_date: (x) => (!x ? t('required') : x > today() ? t('cmFuture') : x < minDate ? t('cmBeforeOriginal', { d: fmtDate(minDate) }) : ''),
        contact: (x) => (x ? '' : t('required')),
        subject: (x) => (x ? '' : t('required')),
        reply_due: (x) => (!need ? '' : !x ? t('required') : x < el.comm_date.value ? t('cmDueBefore') : ''),
        replied_on: (x) => (!need || !x ? '' : x > today() ? t('cmFuture') : x < el.comm_date.value ? t('cmDueBefore') : ''),
      })) return;
      busy(f.querySelector('[type=submit]'), async () => {
        const row = {
          direction: el.direction.value, comm_date: el.comm_date.value, channel: el.channel.value, doc_ref: el.doc_ref.value.trim(), contact: el.contact.value.trim(),
          subject: el.subject.value.trim(), summary: el.summary.value.trim(), reply_from: el.reply_from.value,
          reply_due: need ? el.reply_due.value : null, owner_id: need ? el.owner_id.value || null : null,
        };
        if (c) {
          const done = await q(sb.from('client_comms').update({ ...row, replied_on: need ? el.replied_on.value || null : null }).eq('id', c.id).select('id'));
          if (!done.length) throw new Error('NOT_ALLOWED');
          toast(t('saved'));
        } else {
          const saved = await q(sb.from('client_comms').insert({ ...row, project_id: projectId, reply_to: parent?.id || null }).select('ref').single());
          toast(t('cmCreated', { r: saved.ref }));
        }
        d.close(); opts.onSaved?.();
      });
    };
  }, 'wide');
}
