// Daily KPIs: settings editor (≤ 20 per project), entry grid (meeting mode + KPI page),
// KPI page with 30-day trend charts and Excel export, dashboard tiles.
import { t, locale } from './i18n.js';
import { kpiStatus } from './mom.js';
import {
  sb, state, $app, icon, esc, today, addDays, toast, busy, q, render, openDialog, dialogHead, live,
  canManage, activeProjects, projectById, loadScript, saveBlob, fileStamp, slug, fmtDate, blocsOf, blocName,
  kpiProjectIds, canDefineKpis,
  skeleton,
} from './core.js';
import { renderSapTab } from './sap.js';

export const MAX_KPIS = 20;
const CHART_JS = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.6/dist/chart.umd.js';
// Chart colours (validated with the dataviz palette check, light surface).
export const SERIES = { blue: '#257de0', orange: '#f47230', aqua: '#00b894', late: '#c2410c', target: '#64748B', grid: '#E2E8F0', text: '#475569' };

// ───────── Status: on target / watch / off target (rule shared with the minutes and e-mails, see mom.js) ─────────
export { kpiStatus };
const ST_ICON = { good: 'done', warn: 'late', bad: 'cancelled', none: 'open' };
export const kpiBadge = (st) => (st === 'none' ? '' : `<span class="badge kst-${st}">${icon(ST_ICON[st])}${esc(t(`kst_${st}`))}</span>`);
export function fmtKpi(k, v) {
  if (v === null || v === undefined || v === '') return '—';
  return `${Number(v).toLocaleString(locale(), { minimumFractionDigits: k.decimals ?? 0, maximumFractionDigits: k.decimals ?? 0 })}${k.unit ? ` ${k.unit}` : ''}`;
}
const targetText = (k) => (k.target === null || k.target === undefined ? '' : `${k.direction === 'lower' ? '≤' : '≥'} ${fmtKpi(k, k.target)}`);

export async function loadKpis(projectId, { all = false } = {}) {
  let x = sb.from('project_kpis').select('*').eq('project_id', projectId).order('position').order('created_at');
  if (!all) x = x.eq('active', true);
  return q(x);
}
export async function loadValues(kpiIds, from, to, blocId = null) {
  if (!kpiIds.length) return [];
  let x = sb.from('kpi_values').select('*').in('kpi_id', kpiIds).gte('day', from).lte('day', to);
  if (blocId) x = x.eq('bloc_id', blocId);
  return q(x.order('day'));
}
// Minutes / e-mails: one row per KPI, or per KPI and bloc when a meeting covers several blocs.
export function expandKpisForBlocs(kpis, values, blocs) {
  if (blocs.length <= 1) {
    const b = blocs[0]?.id;
    return { kpis, kpiValues: values.filter((v) => !b || v.bloc_id === b) };
  }
  const out = [], vals = [];
  for (const k of kpis) for (const b of blocs) {
    const id = `${k.id}:${b.id}`;
    out.push({ ...k, id, name: `${k.name} · ${b.name}` });
    const v = values.find((x) => x.kpi_id === k.id && x.bloc_id === b.id);
    if (v) vals.push({ ...v, kpi_id: id });
  }
  return { kpis: out, kpiValues: vals };
}

// ───────── Settings: define up to 20 KPIs ─────────
export async function kpiSetupDialog(projectId, onSaved) {
  const project = projectById(projectId);
  let rows = (await loadKpis(projectId, { all: true })).map((k) => ({ ...k }));
  const blank = () => ({ id: null, name: '', unit: '', target: null, direction: 'higher', warn: null, decimals: 1, active: true });
  const removed = [];
  const num = (v) => (v === '' || v === null || v === undefined ? '' : String(v));
  const rowHtml = (k, i) => `<div class="kpi-def${k.active ? '' : ' off'}" data-i="${i}">
      <span class="agenda-no num">${i + 1}</span>
      <label class="field k-name"><span class="lbl">${esc(t('name'))}</span><input class="input" data-f="name" value="${esc(k.name)}" placeholder="${esc(t('kpiNamePh'))}"></label>
      <label class="field k-unit"><span class="lbl">${esc(t('kpiUnit'))}</span><input class="input" data-f="unit" value="${esc(k.unit)}" placeholder="%, h, nb"></label>
      <label class="field k-dir"><span class="lbl">${esc(t('kpiBetter'))}</span><select class="input" data-f="direction"><option value="higher" ${k.direction === 'higher' ? 'selected' : ''}>${esc(t('kpiHigher'))}</option><option value="lower" ${k.direction === 'lower' ? 'selected' : ''}>${esc(t('kpiLower'))}</option></select></label>
      <label class="field k-num"><span class="lbl">${esc(t('kpiTarget'))}</span><input class="input num" type="number" step="any" data-f="target" value="${esc(num(k.target))}"></label>
      <label class="field k-num"><span class="lbl">${esc(t('kpiWarn'))}</span><input class="input num" type="number" step="any" data-f="warn" value="${esc(num(k.warn))}"></label>
      <label class="field k-dec"><span class="lbl">${esc(t('kpiDecimals'))}</span><select class="input" data-f="decimals">${[0, 1, 2, 3].map((d) => `<option value="${d}" ${Number(k.decimals) === d ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
      <div class="k-tools row">
        <label class="check small"><input type="checkbox" data-f="active" ${k.active ? 'checked' : ''}><span>${esc(t('active'))}</span></label>
        <button class="btn ghost icon-btn sm" type="button" data-up aria-label="${esc(t('moveUp'))}" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button>
        <button class="btn ghost icon-btn sm" type="button" data-down aria-label="${esc(t('moveDown'))}" ${i === rows.length - 1 ? 'disabled' : ''}>${icon('down')}</button>
        <button class="btn ghost icon-btn sm" type="button" data-del aria-label="${esc(t('delete'))}">${icon('trash')}</button>
      </div></div>`;
  openDialog(`<form method="dialog" novalidate class="stack">${dialogHead(t('kpiSetup'), `${esc(project?.code || '')} · ${esc(project?.name || '')}`)}
    <div class="info">${icon('info')}<p class="small">${esc(t('kpiSetupHelp', { n: MAX_KPIS }))}</p></div>
    <div id="kpiRows" class="kpi-defs"></div>
    <div class="row wrap"><button class="btn" type="button" id="addKpi">${icon('plus')}${esc(t('addKpi'))}</button><span class="small muted" id="kpiCount"></span></div>
    <div class="dialog-foot"><button class="btn" type="button" data-close>${esc(t('cancel'))}</button><button class="btn primary" type="submit">${esc(t('save'))}</button></div></form>`, (d) => {
    const box = d.querySelector('#kpiRows'), f = d.querySelector('form');
    const activeCount = () => rows.filter((k) => k.active).length;
    const read = () => box.querySelectorAll('.kpi-def').forEach((el) => {
      const k = rows[Number(el.dataset.i)];
      el.querySelectorAll('[data-f]').forEach((inp) => { k[inp.dataset.f] = inp.type === 'checkbox' ? inp.checked : inp.value; });
    });
    const draw = () => {
      box.innerHTML = rows.map(rowHtml).join('') || `<p class="muted">${esc(t('noKpis'))}</p>`;
      d.querySelector('#kpiCount').textContent = t('kpiCount', { n: activeCount(), max: MAX_KPIS });
      d.querySelector('#addKpi').disabled = activeCount() >= MAX_KPIS;
      box.querySelectorAll('.kpi-def').forEach((el) => {
        const i = Number(el.dataset.i);
        el.querySelector('[data-up]').onclick = () => { read(); [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; draw(); };
        el.querySelector('[data-down]').onclick = () => { read(); [rows[i + 1], rows[i]] = [rows[i], rows[i + 1]]; draw(); };
        el.querySelector('[data-del]').onclick = () => { read(); const [k] = rows.splice(i, 1); if (k.id) removed.push(k.id); draw(); };
        el.querySelector('[data-f=active]').onchange = (e) => { read(); if (e.target.checked && activeCount() > MAX_KPIS) { e.target.checked = false; rows[i].active = false; toast(t('KPI_LIMIT'), true); } draw(); };
      });
    };
    draw();
    d.querySelector('#addKpi').onclick = () => { read(); if (activeCount() >= MAX_KPIS) return toast(t('KPI_LIMIT'), true); rows.push(blank()); draw(); box.querySelector('.kpi-def:last-child [data-f=name]')?.focus(); };
    f.onsubmit = (e) => {
      e.preventDefault(); read();
      const bad = rows.findIndex((k) => !String(k.name).trim());
      if (bad >= 0) { toast(t('kpiNameRequired', { n: bad + 1 }), true); box.querySelectorAll('.kpi-def')[bad].querySelector('[data-f=name]').focus(); return; }
      busy(f.querySelector('[type=submit]'), async () => {
        const toNum = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
        // Every row carries the same fields (bulk upsert rule).
        const payload = rows.map((k, i) => ({
          project_id: projectId, position: i, name: String(k.name).trim(), unit: String(k.unit || '').trim(),
          target: toNum(k.target), direction: k.direction, warn: toNum(k.warn), decimals: Number(k.decimals) || 0, active: Boolean(k.active),
        }));
        if (removed.length) { const r = await sb.from('project_kpis').delete().in('id', removed); if (r.error) throw r.error; }
        // Deactivate first, then save, so re-ordering active ones never trips the 20 limit.
        const existing = rows.map((k, i) => (k.id ? { ...payload[i], id: k.id } : null)).filter(Boolean);
        for (const k of existing.filter((x) => !x.active)) await q(sb.from('project_kpis').update(k).eq('id', k.id).select('id'));
        for (const k of existing.filter((x) => x.active)) await q(sb.from('project_kpis').update(k).eq('id', k.id).select('id'));
        const fresh = payload.filter((_, i) => !rows[i].id);
        if (fresh.length) await q(sb.from('project_kpis').insert(fresh).select('id'));
        d.close(); toast(t('saved')); onSaved?.();
      });
    };
  }, 'xwide');
}

// ───────── Entry grid: one card per KPI for a day (meeting mode and KPI page) ─────────
// Several blocs: one titled grid per bloc.
export async function kpiGrids(box, opts) {
  const ids = opts.blocIds?.length ? opts.blocIds : blocsOf(opts.projectId).map((b) => b.id);
  if (ids.length <= 1) return kpiGrid(box, { ...opts, blocId: ids[0] });
  box.innerHTML = ids.map((b) => `<section class="bloc-kpis"><h3 class="bloc-h">${esc(blocName(b))}</h3><div data-bloc-grid="${b}"></div></section>`).join('');
  let res;
  for (const b of ids) res = await kpiGrid(box.querySelector(`[data-bloc-grid="${b}"]`), { ...opts, blocId: b });
  return res;
}
// opts: { projectId, blocId, day, meetingId, kpiIds, editable, big, onSaved }
export async function kpiGrid(box, opts) {
  const kpis = (await loadKpis(opts.projectId)).filter((k) => !opts.kpiIds || opts.kpiIds.includes(k.id)); // kpiIds: the meeting's choice
  if (!kpis.length) {
    box.innerHTML = `<div class="card flat empty">${icon('chart')}<p>${esc(t('noKpis'))}</p>${canDefineKpis(opts.projectId) ? `<button class="btn" type="button" data-setup>${icon('sliders')}${esc(t('kpiSetup'))}</button>` : ''}</div>`;
    box.querySelector('[data-setup]')?.addEventListener('click', () => kpiSetupDialog(opts.projectId, () => kpiGrid(box, opts)));
    return { kpis };
  }
  const prevDay = addDays(opts.day, -1);
  const blocId = opts.blocId || blocsOf(opts.projectId)[0]?.id;
  const vals = await loadValues(kpis.map((k) => k.id), addDays(opts.day, -7), opts.day, blocId);
  const valOf = (k, day) => vals.find((v) => v.kpi_id === k.id && v.day === day);
  const lastBefore = (k) => [...vals].reverse().find((v) => v.kpi_id === k.id && v.day < opts.day && v.value !== null);
  const card = (k) => {
    const v = valOf(k, opts.day), prev = lastBefore(k), st = kpiStatus(k, v?.value);
    const trend = v?.value !== null && v?.value !== undefined && prev ? Math.sign(Number(v.value) - Number(prev.value)) : 0;
    return `<article class="kpi-card kst-b-${st}${opts.big ? ' big' : ''}" data-kpi="${k.id}" data-bloc="${blocId}">
      <div class="kpi-card-top"><strong>${esc(k.name)}</strong>${kpiBadge(st)}</div>
      ${opts.editable ? `<label class="kpi-input"><span class="sr">${esc(k.name)}</span><input class="input num" type="number" step="any" inputmode="decimal" value="${v?.value ?? ''}" data-val aria-describedby="kt-${k.id}"><span class="kpi-unit">${esc(k.unit)}</span></label>`
        : `<div class="kpi-big num" data-count="${v?.value ?? ''}">${esc(fmtKpi(k, v?.value))}</div>`}
      <p class="small muted" id="kt-${k.id}">${k.target !== null ? `${esc(t('kpiTarget'))} ${esc(targetText(k))}` : esc(t('kpiNoTarget'))}${prev ? ` · ${esc(t('kpiPrev'))} ${esc(fmtKpi(k, prev.value))} ${trend > 0 ? '↑' : trend < 0 ? '↓' : ''}` : ''}</p>
      ${opts.editable ? `<label class="field kpi-comment"><span class="sr">${esc(t('comment'))}</span><input class="input" data-com value="${esc(v?.comment || '')}" placeholder="${esc(t('kpiCommentPh'))}"></label>` : (v?.comment ? `<p class="small">${icon('comment')} ${esc(v.comment)}</p>` : '')}
    </article>`;
  };
  box.innerHTML = `<div class="kpi-grid${opts.big ? ' big' : ''}">${kpis.map(card).join('')}</div>`;
  countUp(box);
  if (!opts.editable) return { kpis, vals };
  // Save on change (value or comment); status updates while typing.
  box.querySelectorAll('.kpi-card').forEach((el) => {
    const k = kpis.find((x) => x.id === el.dataset.kpi);
    const inp = el.querySelector('[data-val]'), com = el.querySelector('[data-com]');
    const paint = () => {
      const st = kpiStatus(k, inp.value);
      el.className = el.className.replace(/kst-b-\w+/, `kst-b-${st}`);
      const top = el.querySelector('.kpi-card-top'); top.querySelector('.badge')?.remove(); top.insertAdjacentHTML('beforeend', kpiBadge(st));
    };
    inp.addEventListener('input', paint);
    const save = async () => {
      const value = inp.value === '' ? null : Number(inp.value);
      const { error } = await sb.from('kpi_values').upsert({ kpi_id: k.id, bloc_id: blocId, day: opts.day, value, comment: com.value.trim(), meeting_id: opts.meetingId || null }, { onConflict: 'kpi_id,bloc_id,day' });
      if (error) { toast(t('error', { m: error.message }), true); return; }
      el.classList.add('saved-flash'); setTimeout(() => el.classList.remove('saved-flash'), 900);
      opts.onSaved?.();
    };
    inp.addEventListener('change', save); com.addEventListener('change', save);
  });
  return { kpis, vals };
}

// Numbers count up briefly when shown (skipped with reduced motion).
export function countUp(root) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || state.refreshing) return; // no replay on a live refresh
  root.querySelectorAll('[data-count]').forEach((el) => {
    const end = Number(el.dataset.count); const txt = el.textContent;
    if (el.dataset.count === '' || !Number.isFinite(end)) return;
    const dec = (txt.split(/[.,]/)[1] || '').replace(/\D.*/, '').length;
    const suffix = txt.replace(/^[\d\s.,  -]+/, '');
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / 1100), e = 1 - (1 - p) ** 3; // KPIs: slower on purpose
      el.textContent = `${(end * e).toLocaleString(locale(), { minimumFractionDigits: dec, maximumFractionDigits: dec })}${suffix ? suffix : ''}`;
      if (p < 1) requestAnimationFrame(step); else el.textContent = txt;
    };
    requestAnimationFrame(step);
  });
}

// ───────── Charts (Chart.js, loaded on demand) ─────────
export async function chartLib() {
  await loadScript(CHART_JS);
  const C = window.Chart;
  C.defaults.font.family = 'Inter, system-ui, sans-serif';
  C.defaults.font.size = 12;
  C.defaults.color = SERIES.text;
  C.defaults.borderColor = SERIES.grid;
  C.defaults.animation.duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1000; // KPI charts: slower, calm motion
  C.defaults.animation.easing = 'easeOutCubic';
  return C;
}
const charts = new Set();
export function destroyCharts() { charts.forEach((c) => c.destroy()); charts.clear(); }
export function track(c) { charts.add(c); return c; }
export function dropChart(c) { if (c) { c.destroy(); charts.delete(c); } }

const BLOC_COLORS = [SERIES.blue, SERIES.orange, SERIES.aqua, '#7c5cd6'];
function kpiChart(C, canvas, k, days, vals, blocs) {
  const stColor = { good: '#047857', warn: '#B45309', bad: SERIES.late, none: SERIES.blue };
  const lines = blocs.map((b, i) => {
    const data = days.map((d) => { const v = vals.find((x) => x.kpi_id === k.id && x.bloc_id === b.id && x.day === d); return v?.value === null || v?.value === undefined ? null : Number(v.value); });
    const col = BLOC_COLORS[i % BLOC_COLORS.length];
    return { label: blocs.length > 1 ? b.name : k.name, data, borderColor: col, backgroundColor: col, borderWidth: 2, tension: 0.25, spanGaps: true,
      pointRadius: 4, pointHoverRadius: 6, pointBorderColor: '#fff', pointBorderWidth: 2,
      pointBackgroundColor: blocs.length > 1 ? col : data.map((v) => stColor[kpiStatus(k, v)]) };
  });
  return track(new C(canvas, {
    type: 'line',
    data: {
      labels: days.map((d) => new Date(`${d}T12:00:00`).toLocaleDateString(locale(), { day: '2-digit', month: 'short' })),
      datasets: [
        ...lines,
        ...(k.target !== null ? [{ label: t('kpiTarget'), data: days.map(() => Number(k.target)), borderColor: SERIES.target, borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 0 }] : []),
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: blocs.length > 1, position: 'top', align: 'start', labels: { boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3, filter: (it) => it.datasetIndex < blocs.length } },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtKpi(k, c.parsed.y)}${c.datasetIndex < blocs.length && c.parsed.y !== null ? ` · ${t(`kst_${kpiStatus(k, c.parsed.y)}`)}` : ''}` } },
      },
      scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { grace: '10%', ticks: { maxTicksLimit: 5 } } },
    },
  }));
}

// ───────── KPI page: daily KPIs (per bloc) and SAP KPIs tabs ─────────
export async function renderKpis(params) {
  destroyCharts();
  const projects = activeProjects().filter((p) => kpiProjectIds().includes(p.id)); // the projects ticked for this person
  const want = Number(params.get('project')) || state.projectFilter;
  const pid = projects.some((p) => p.id === want) ? want : projects[0]?.id; // never a project that is not ticked
  const tab = params.get('tab') === 'sap' ? 'sap' : 'daily';
  const day = params.get('day') || today();
  const blocs = pid ? blocsOf(pid) : [];
  const blocId = blocs.some((b) => b.id === Number(params.get('bloc'))) ? Number(params.get('bloc')) : blocs[0]?.id;
  const manage = pid && canManage(pid);
  const url = (o) => { const u = new URLSearchParams({ project: pid, tab, day, ...(blocId ? { bloc: blocId } : {}), ...o }); return `#/kpis?${u}`; };
  const go = (o) => { history.replaceState(null, '', url(o)); renderKpis(new URLSearchParams(url(o).split('?')[1])); };
  render('kpis', `<div class="page-head"><div><h1>${esc(t('kpis'))}</h1><p class="muted">${esc(t(tab === 'sap' ? 'sapIntro' : 'kpisIntro'))}</p></div>
      <div class="row wrap" id="kpiActions">
        ${tab === 'daily' && canDefineKpis(pid) ? `<button class="btn" type="button" id="kpiSetup">${icon('sliders')}${esc(t('kpiSetup'))}</button>` : ''}
        ${tab === 'daily' ? `<button class="btn" type="button" id="kpiExport">${icon('download')}Excel</button>` : ''}
      </div></div>
    ${projects.length ? `<nav class="tabs">${[['daily', 'chart', t('kpiTabDaily')], ['sap', 'layers', t('kpiTabSap')]].map(([k, ic, l]) => `<a href="${url({ tab: k })}"${k === tab ? ' aria-current="page"' : ''}>${icon(ic)}${esc(l)}</a>`).join('')}</nav>
    <div class="row wrap kpi-filters">
      ${projects.length > 1 ? `<label class="field"><span class="lbl">${esc(t('project'))}</span><select class="input" id="kp">${projects.map((p) => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.code)} · ${esc(p.name)}</option>`).join('')}</select></label>` : ''}
      ${blocs.length > 1 ? `<label class="field"><span class="lbl">${esc(t('bloc'))}</span><select class="input" id="kb">${blocs.map((b) => `<option value="${b.id}" ${b.id === blocId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>` : ''}
      <label class="field"><span class="lbl">${esc(t('day'))}</span><input class="input" type="date" id="kd" value="${esc(day)}" max="${today()}"></label>
    </div>
    <div id="kpiBody"><section id="kpiToday" style="margin-top:var(--s4)">${skeleton(3)}</section>
    <h2 class="section-title">${esc(t('kpiTrends'))}</h2>
    <div class="row" style="justify-content:flex-end;margin-bottom:var(--s2)"><button class="btn ghost sm" type="button" id="asTable" aria-pressed="false">${icon('actions')}${esc(t('viewTable'))}</button></div>
    <section id="kpiCharts" class="kpi-charts"></section></div>` : `<div class="card empty">${icon('layers')}<p>${esc(t('noProjects'))}</p></div>`}`);
  if (!pid) return;
  document.getElementById('kp')?.addEventListener('change', (e) => go({ project: Number(e.target.value), bloc: '' }));
  document.getElementById('kb')?.addEventListener('change', (e) => go({ bloc: e.target.value }));
  document.getElementById('kd').addEventListener('change', (e) => e.target.value && go({ day: e.target.value }));
  if (tab === 'sap') {
    live(['sap_values', 'sap_kpis', 'blocs'], () => renderKpis(params));
    return renderSapTab(document.getElementById('kpiBody'), { projectId: pid, blocId, day, actions: document.getElementById('kpiActions') });
  }
  live(['kpi_values', 'project_kpis'], () => renderKpis(params));
  document.getElementById('kpiSetup')?.addEventListener('click', () => kpiSetupDialog(pid, () => renderKpis(params)));
  const { kpis } = await kpiGrid(document.getElementById('kpiToday'), { projectId: pid, blocId, day, editable: manage, onSaved: () => drawCharts() });
  if (!kpis.length) { document.getElementById('kpiCharts').innerHTML = ''; return; }
  const from = addDays(day, -29);
  const days = Array.from({ length: 30 }, (_, i) => addDays(from, i));
  let vals = [];
  const box = document.getElementById('kpiCharts');
  let tableMode = false;
  async function drawCharts() {
    vals = await loadValues(kpis.map((k) => k.id), from, day);
    if (!box.isConnected) return;
    destroyCharts();
    if (tableMode) {
      const mine = vals.filter((v) => v.bloc_id === blocId);
      box.innerHTML = `${blocs.length > 1 ? `<p class="small muted">${esc(blocName(blocId))}</p>` : ''}<div class="table-wrap"><table class="table kpi-table"><thead><tr><th>${esc(t('day'))}</th>${kpis.map((k) => `<th>${esc(k.name)}${k.unit ? ` (${esc(k.unit)})` : ''}</th>`).join('')}</tr></thead><tbody>
        ${[...days].reverse().map((d) => `<tr><td class="nowrap">${esc(fmtDate(d))}</td>${kpis.map((k) => { const v = mine.find((x) => x.kpi_id === k.id && x.day === d); const st = kpiStatus(k, v?.value); return `<td class="num kst-c-${st}">${v ? esc(fmtKpi(k, v.value)) : ''}</td>`; }).join('')}</tr>`).join('')}
      </tbody></table></div>`;
      return;
    }
    box.innerHTML = kpis.map((k) => `<figure class="card kpi-chart"><figcaption><strong>${esc(k.name)}</strong><span class="small muted">${k.target !== null ? `${esc(t('kpiTarget'))} ${esc(targetText(k))}` : (k.unit ? esc(k.unit) : '')}</span></figcaption><div class="chart-box"><canvas aria-label="${esc(t('kpiChartLabel', { k: k.name }))}" role="img"></canvas></div></figure>`).join('');
    const C = await chartLib();
    box.querySelectorAll('.kpi-chart canvas').forEach((cv, i) => kpiChart(C, cv, kpis[i], days, vals, blocs));
  }
  await drawCharts();
  const tb = document.getElementById('asTable');
  tb.onclick = () => { tableMode = !tableMode; tb.setAttribute('aria-pressed', String(tableMode)); tb.innerHTML = `${icon(tableMode ? 'chart' : 'actions')}${esc(t(tableMode ? 'viewCharts' : 'viewTable'))}`; drawCharts(); };
  document.getElementById('kpiExport').onclick = (e) => busy(e.currentTarget, async () => {
    await loadScript('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js');
    const wb = new window.ExcelJS.Workbook();
    const fills = { good: 'FFD1FAE5', warn: 'FFFEF3C7', bad: 'FFFFEDD5' };
    for (const b of blocs) {
      const ws = wb.addWorksheet(b.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'KPIs', { views: [{ state: 'frozen', ySplit: 1, xSplit: 1 }] });
      ws.columns = [{ header: t('day'), key: 'day', width: 12 }, ...kpis.map((k) => ({ header: `${k.name}${k.unit ? ` (${k.unit})` : ''}`, key: k.id, width: Math.max(12, k.name.length + 4) }))];
      ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF253C8D' } }; c.alignment = { wrapText: true, vertical: 'middle' }; });
      days.forEach((d) => {
        const row = ws.addRow({ day: new Date(`${d}T00:00:00Z`), ...Object.fromEntries(kpis.map((k) => { const v = vals.find((x) => x.kpi_id === k.id && x.bloc_id === b.id && x.day === d); return [k.id, v?.value === null || v?.value === undefined ? null : Number(v.value)]; })) });
        row.getCell(1).numFmt = 'dd/mm/yyyy';
        kpis.forEach((k, i) => { const c = row.getCell(i + 2); const st = kpiStatus(k, c.value); if (fills[st]) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fills[st] } }; });
      });
      const tr = ws.addRow({ day: t('kpiTarget'), ...Object.fromEntries(kpis.map((k) => [k.id, k.target === null ? null : Number(k.target)])) }); tr.font = { italic: true };
    }
    saveBlob(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `KPIs_${slug(projectById(pid)?.code)}_${fileStamp()}.xlsx`);
  }, t('preparing'));
}

// ───────── Dashboard tiles: latest daily KPIs per project and bloc ─────────
export async function dashboardKpis(box, projectIds) {
  if (!box) return;
  const all = projectIds.length ? await q(sb.from('project_kpis').select('*').in('project_id', projectIds).eq('active', true).order('position')) : [];
  if (!all.length) { box.innerHTML = ''; box.hidden = true; return; }
  box.hidden = false;
  const vals = await loadValues(all.map((k) => k.id), addDays(today(), -7), today());
  const latest = (k, b) => [...vals].reverse().find((v) => v.kpi_id === k.id && v.bloc_id === b && v.value !== null);
  const groups = projectIds.flatMap((pid) => {
    const kp = all.filter((k) => k.project_id === pid); if (!kp.length) return [];
    const bl = blocsOf(pid);
    return bl.map((b) => ({ p: projectById(pid), b, multi: bl.length > 1, kpis: kp }));
  });
  if (!box.isConnected) return;
  box.innerHTML = `<div class="row" style="justify-content:space-between"><h2 class="section-title">${esc(t('kpisToday'))}</h2><a class="small" href="#/kpis">${esc(t('seeAll'))}</a></div>
    <div class="kpi-groups">${groups.map((g) => `<div class="kpi-group">${groups.length > 1 ? `<h3 class="small-h">${esc(g.p?.code || '')}${g.multi ? ` · ${esc(g.b.name)}` : ` · ${esc(g.p?.name || '')}`}</h3>` : ''}
      <div class="kpi-tiles">${g.kpis.map((k) => { const v = latest(k, g.b.id); const st = kpiStatus(k, v?.value); const old = v && v.day !== today();
        return `<a class="kpi-tile kst-b-${st}" href="#/kpis?project=${k.project_id}&bloc=${g.b.id}"><span class="kt-name">${esc(k.name)}</span>
          <span class="kt-val num" data-count="${v?.value ?? ''}">${esc(fmtKpi(k, v?.value))}</span>
          <span class="kt-foot">${kpiBadge(st)}${old ? `<span class="small muted">${esc(fmtDate(v.day))}</span>` : ''}${!v ? `<span class="small muted">${esc(t('kpiNoValue'))}</span>` : ''}</span></a>`; }).join('')}</div></div>`).join('')}</div>`;
  countUp(box);
}

// ───────── Dashboard charts: actions per project, overdue by owner, opened vs closed per week ─────────
export async function dashboardCharts(box, projectIds) {
  if (!box) return;
  if (!projectIds.length) { box.innerHTML = ''; return; }
  const since = addDays(today(), -56);
  const rows = await q(sb.from('actions_view').select('id, project_id, project_code, status, overdue, owner_name, created_at, closed_at').in('project_id', projectIds).limit(5000));
  const monthAgo = addDays(today(), -30);
  const byProject = projectIds.map((pid) => {
    const r = rows.filter((a) => a.project_id === pid);
    return { code: projectById(pid)?.code || '?', late: r.filter((a) => a.overdue).length,
      open: r.filter((a) => ['open', 'in_progress', 'waiting'].includes(a.status) && !a.overdue).length,
      closed: r.filter((a) => a.status === 'done' && a.closed_at && a.closed_at.slice(0, 10) >= monthAgo).length };
  });
  const owners = Object.entries(rows.filter((a) => a.overdue).reduce((m, a) => { const k = a.owner_name || t('unassigned'); m[k] = (m[k] || 0) + 1; return m; }, {}))
    .sort((a, b) => b[1] - a[1]).slice(0, 10);
  // weeks: Monday-based buckets for the last 8 weeks
  const monday = (d) => { const x = new Date(`${d}T12:00:00`); const wd = (x.getDay() + 6) % 7; x.setDate(x.getDate() - wd); return x.toISOString().slice(0, 10); };
  const weeks = Array.from({ length: 8 }, (_, i) => monday(addDays(today(), -7 * (7 - i))));
  const opened = weeks.map((w) => rows.filter((a) => a.created_at && monday(a.created_at.slice(0, 10)) === w).length);
  const closed = weeks.map((w) => rows.filter((a) => a.status === 'done' && a.closed_at && monday(a.closed_at.slice(0, 10)) === w).length);
  const wLabel = (w) => new Date(`${w}T12:00:00`).toLocaleDateString(locale(), { day: '2-digit', month: 'short' });
  let tableMode = false;
  const draw = async () => {
    if (!box.isConnected) return; // the user already left the dashboard
    destroyCharts();
    box.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center"><h2 class="section-title">${esc(t('chartsTitle'))}</h2>
        <button class="btn ghost sm" type="button" id="dashTable" aria-pressed="${tableMode}">${icon(tableMode ? 'chart' : 'actions')}${esc(t(tableMode ? 'viewCharts' : 'viewTable'))}</button></div>
      <div class="dash-charts">
        <figure class="card kpi-chart"><figcaption><strong>${esc(t('chartByProject'))}</strong><span class="small muted">${esc(t('chartByProjectSub'))}</span></figcaption>
          ${tableMode ? `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('project'))}</th><th>${esc(t('overdue'))}</th><th>${esc(t('chartOpenOnTime'))}</th><th>${esc(t('chartClosed30'))}</th></tr></thead><tbody>${byProject.map((x) => `<tr><td>${esc(x.code)}</td><td class="num">${x.late}</td><td class="num">${x.open}</td><td class="num">${x.closed}</td></tr>`).join('')}</tbody></table></div>`
            : `<div class="chart-box" style="height:${Math.max(150, 46 * byProject.length + 70)}px"><canvas role="img" aria-label="${esc(t('chartByProject'))}"></canvas></div>`}</figure>
        <figure class="card kpi-chart"><figcaption><strong>${esc(t('chartOverdueOwner'))}</strong><span class="small muted">${esc(t('chartTop10'))}</span></figcaption>
          ${!owners.length ? `<p class="muted small">${esc(t('chartNoOverdue'))}</p>` : tableMode ? `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('owner'))}</th><th>${esc(t('overdue'))}</th></tr></thead><tbody>${owners.map(([o, n]) => `<tr><td>${esc(o)}</td><td class="num">${n}</td></tr>`).join('')}</tbody></table></div>`
            : `<div class="chart-box" style="height:${Math.max(150, 34 * owners.length + 50)}px"><canvas role="img" aria-label="${esc(t('chartOverdueOwner'))}"></canvas></div>`}</figure>
        <figure class="card kpi-chart wide"><figcaption><strong>${esc(t('chartFlow'))}</strong><span class="small muted">${esc(t('chartFlowSub'))}</span></figcaption>
          ${tableMode ? `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('chartWeekOf'))}</th><th>${esc(t('chartOpened'))}</th><th>${esc(t('chartClosedW'))}</th></tr></thead><tbody>${weeks.map((w, i) => `<tr><td>${esc(wLabel(w))}</td><td class="num">${opened[i]}</td><td class="num">${closed[i]}</td></tr>`).join('')}</tbody></table></div>`
            : `<div class="chart-box tall"><canvas role="img" aria-label="${esc(t('chartFlow'))}"></canvas></div>`}</figure>
      </div>`;
    box.querySelector('#dashTable').onclick = () => { tableMode = !tableMode; draw(); };
    if (tableMode) return;
    const C = await chartLib();
    if (C.defaults.animation.duration) C.defaults.animation.duration = 450; // action trends: normal speed (KPI charts are slower)
    const cv = box.querySelectorAll('canvas');
    const barOpts = (stacked, legend) => ({
      indexAxis: 'y', responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: legend, position: 'top', align: 'start', labels: { boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3 } }, tooltip: { mode: 'index', intersect: false } },
      scales: { x: { stacked, beginAtZero: true, ticks: { precision: 0 }, grid: { color: SERIES.grid } }, y: { stacked, grid: { display: false } } },
    });
    const bar = (label, data, color) => ({ label, data, backgroundColor: color, borderColor: '#fff', borderWidth: { right: 2 }, borderSkipped: false, borderRadius: 4, barThickness: 22 });
    track(new C(cv[0], { type: 'bar', options: barOpts(true, true), data: { labels: byProject.map((x) => x.code), datasets: [
      bar(t('overdue'), byProject.map((x) => x.late), SERIES.late), bar(t('chartOpenOnTime'), byProject.map((x) => x.open), SERIES.blue), bar(t('chartClosed30'), byProject.map((x) => x.closed), SERIES.aqua)] } }));
    if (owners.length) track(new C(cv[1], { type: 'bar', options: barOpts(false, false), data: { labels: owners.map(([o]) => o), datasets: [bar(t('overdue'), owners.map(([, n]) => n), SERIES.late)] } }));
    const line = (label, data, color) => ({ label, data, borderColor: color, backgroundColor: color, borderWidth: 2, tension: 0.25, pointRadius: 4, pointHoverRadius: 6, pointBorderColor: '#fff', pointBorderWidth: 2 });
    track(new C(cv[owners.length ? 2 : 1], { type: 'line', data: { labels: weeks.map(wLabel), datasets: [line(t('chartOpened'), opened, SERIES.blue), line(t('chartClosedW'), closed, SERIES.orange)] },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'top', align: 'start', labels: { boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3 } } },
        scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: SERIES.grid } } } } }));
  };
  await draw();
}
