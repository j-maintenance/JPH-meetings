// SAP PM KPIs: settings per project, daily Excel upload (one file for every bloc), Performance / Quality figures,
// KPI page tab, dashboard tiles and the meeting panel. Score rules are shared with the minutes and e-mails (mom.js).
import { t, getLang, locale } from './i18n.js';
import { sapKpiStatus as kpiStatus, sapScore, sapName, sapFigures, sapFigStatus, SAP_GROUPS, SAP_MARGIN } from './mom.js';
import {
  sb, state, icon, esc, today, addDays, toast, busy, q, openDialog, dialogHead, canManage, isAdmin, activeProjects, projectById,
  loadScript, saveBlob, fileStamp, slug, fmtDate, blocsOf, blocName, errText, canDefineKpis,
} from './core.js';
import { chartLib, track, dropChart, SERIES, kpiBadge, countUp } from './kpis.js';
import { parseSapSheet as parseFile, csvIntoWorkbook, sapRows } from './sap-parse.js';

const EXCELJS = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
const fmtV = (k, v) => (v === null || v === undefined || v === '' ? '—' : `${Number(v).toLocaleString(locale(), { maximumFractionDigits: k.decimals ?? 0, minimumFractionDigits: k.decimals ?? 0 })}${k.unit === '%' ? ' %' : k.unit ? ` ${k.unit}` : ''}`);
const tgt = (k) => (k.target === null || k.target === undefined ? '—' : `${k.direction === 'lower' ? '≤' : '≥'} ${fmtV(k, k.target)}`);
const pctTxt = (p) => (p === null || p === undefined ? '—' : `${p} %`);
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '');

export async function loadSapKpis(projectIds) {
  if (!projectIds.length) return [];
  return q(sb.from('sap_kpis').select('*').in('project_id', projectIds).order('position'));
}
async function loadSapValues(kpiIds, blocIds, from, to) {
  if (!kpiIds.length || !blocIds.length) return [];
  return q(sb.from('sap_values').select('*').in('sap_kpi_id', kpiIds).in('bloc_id', blocIds).gte('day', from).lte('day', to).limit(20000));
}

// ───────── Settings: targets, direction, counted or not; global targets ─────────
export async function sapSetupDialog(projectId, onSaved) {
  const project = projectById(projectId);
  let rows = (await loadSapKpis([projectId])).map((k) => ({ ...k }));
  const num = (v) => (v === null || v === undefined ? '' : String(v));
  const row = (k, i) => `<tr data-i="${i}">
    <td class="num"><strong>${esc(k.code)}</strong></td>
    <td><input class="input" data-f="name_fr" value="${esc(k.name_fr)}" aria-label="${esc(t('nameFr'))} ${esc(k.code)}"><input class="input" data-f="name_en" value="${esc(k.name_en)}" aria-label="${esc(t('nameEn'))} ${esc(k.code)}" style="margin-top:4px"></td>
    <td><input class="input" data-f="unit" value="${esc(k.unit)}" style="width:64px" aria-label="${esc(t('kpiUnit'))}"></td>
    <td><select class="input" data-f="direction" aria-label="${esc(t('kpiBetter'))}"><option value="higher" ${k.direction === 'higher' ? 'selected' : ''}>${esc(t('kpiHigher'))}</option><option value="lower" ${k.direction === 'lower' ? 'selected' : ''}>${esc(t('kpiLower'))}</option></select></td>
    <td><input class="input num" type="number" step="any" data-f="target" value="${esc(num(k.target))}" style="width:90px" aria-label="${esc(t('kpiTarget'))}"></td>
    <td style="text-align:center"><input type="checkbox" data-f="counts" ${k.counts ? 'checked' : ''} aria-label="${esc(t('sapCounts'))}"></td>
    <td style="text-align:center"><input type="checkbox" data-f="active" ${k.active ? 'checked' : ''} aria-label="${esc(t('active'))}"></td></tr>`;
  const group = (g) => `<h3 class="sap-grp-h">${esc(t(`sap_${g}`))}</h3><div class="table-wrap"><table class="table sap-setup"><thead><tr><th>${esc(t('code'))}</th><th>${esc(t('name'))} (FR / EN)</th><th>${esc(t('kpiUnit'))}</th><th>${esc(t('kpiBetter'))}</th><th>${esc(t('kpiTarget'))}</th><th>${esc(t('sapCounts'))}</th><th>${esc(t('active'))}</th></tr></thead>
    <tbody>${rows.map((k, i) => (k.grp === g ? row(k, i) : '')).join('')}</tbody></table></div>`;
  const blocs = blocsOf(projectId, true);
  openDialog(`<form method="dialog" novalidate class="stack">${dialogHead(t('sapSetup'), `${esc(project?.code || '')} · ${esc(project?.name || '')}`)}
    <div class="info">${icon('info')}<p class="small">${esc(t('sapSetupHelp'))}</p></div>
    <div class="form-grid two">
      <label class="field"><span class="lbl">${esc(t('sapTargetPerf'))}</span><input class="input num" type="number" min="0" max="100" name="perf" value="${esc(num(project?.sap_target_perf ?? 90))}"></label>
      <label class="field"><span class="lbl">${esc(t('sapTargetQual'))}</span><input class="input num" type="number" min="0" max="100" name="qual" value="${esc(num(project?.sap_target_qual ?? 90))}"></label>
    </div>
    <div><h3 class="small-h">${esc(t('sapEntities'))}</h3><p class="small">${blocs.map((b) => `<span class="badge">${esc(b.name)} → ${b.sap_entity ? `<b>${esc(b.sap_entity)}</b>` : `<i>${esc(t('sapNoEntity'))}</i>`}</span>`).join(' ')}</p>
      <p class="small muted">${esc(t('sapEntitiesHint'))}</p></div>
    ${SAP_GROUPS.map(group).join('')}
    <div class="dialog-foot"><button class="btn" type="button" data-close>${esc(t('cancel'))}</button><button class="btn primary" type="submit">${esc(t('save'))}</button></div></form>`, (d) => {
    const f = d.querySelector('form');
    f.onsubmit = (e) => {
      e.preventDefault();
      d.querySelectorAll('tr[data-i]').forEach((tr) => {
        const k = rows[Number(tr.dataset.i)];
        tr.querySelectorAll('[data-f]').forEach((inp) => { k[inp.dataset.f] = inp.type === 'checkbox' ? inp.checked : inp.value; });
      });
      busy(f.querySelector('[type=submit]'), async () => {
        const toNum = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
        for (const k of rows) {
          await q(sb.from('sap_kpis').update({ name_fr: String(k.name_fr).trim(), name_en: String(k.name_en).trim(), unit: String(k.unit).trim(), direction: k.direction,
            target: toNum(k.target), counts: Boolean(k.counts), active: Boolean(k.active) }).eq('id', k.id).select('id'));
        }
        const { error } = await sb.rpc('set_sap_targets', { p_project: projectId, p_perf: toNum(f.elements.perf.value), p_qual: toNum(f.elements.qual.value) });
        if (error) throw error;
        Object.assign(project, { sap_target_perf: toNum(f.elements.perf.value) ?? 90, sap_target_qual: toNum(f.elements.qual.value) ?? 90 });
        d.close(); toast(t('saved')); onSaved?.();
      });
    };
  }, 'xwide');
}

// ───────── Template: one row per bloc (SAP row name), one column per KPI code ─────────
export async function sapTemplate() {
  await loadScript(EXCELJS);
  const projects = activeProjects();
  const kpis = await loadSapKpis(projects.map((p) => p.id));
  const codes = [...new Map(kpis.filter((k) => k.active).map((k) => [k.code, k])).values()].sort((a, b) => a.position - b.position);
  const wb = new window.ExcelJS.Workbook();
  const ws = wb.addWorksheet('SAP KPI', { views: [{ state: 'frozen', ySplit: 1, xSplit: 1 }] });
  ws.columns = [{ header: t('sapEntityCol'), key: 'e', width: 28 }, ...codes.map((k) => ({ header: `${k.code} ${sapName(k)}`, key: k.code, width: 16 }))];
  ws.getRow(1).height = 60;
  ws.getRow(1).eachCell((c, i) => {
    const k = codes[i - 2];
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.alignment = { wrapText: true, vertical: 'middle' };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: !k ? 'FF253C8D' : k.grp === 'performance' ? 'FF1F6FB2' : 'FF0E7C66' } };
  });
  // Only blocs linked to a row name (Admin › Projects); the others could not be matched on upload.
  for (const p of projects) for (const b of blocsOf(p.id)) if (b.sap_entity) ws.addRow({ e: b.sap_entity });
  const guide = wb.addWorksheet(t('sapGuide'));
  guide.columns = [{ width: 110 }];
  t('sapGuideText').split('\n').forEach((l) => guide.addRow([l]));
  saveBlob(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `SAP_KPI_template_${fileStamp()}.xlsx`);
}

// ───────── Upload dialog: file + day → preview → save ─────────
export async function sapUploadDialog(onDone, day0 = today()) {
  let parsed = null, kpis = [];
  openDialog(`<form method="dialog" novalidate class="stack">${dialogHead(t('sapUpload'))}
    <div class="info">${icon('info')}<p class="small">${esc(t('sapUploadHelp'))}</p></div>
    <div class="form-grid two">
      <label class="field"><span class="lbl">${esc(t('sapDay'))}</span><input class="input" type="date" name="day" value="${esc(day0)}" max="${today()}"></label>
      <label class="field"><span class="lbl">${esc(t('sapFile'))}</span><input class="input" type="file" name="file" accept=".xlsx,.csv"></label>
    </div>
    <div id="sapPreview"></div>
    <div class="dialog-foot"><button class="btn ghost" type="button" id="tplBtn" style="margin-inline-end:auto">${icon('download')}${esc(t('sapTemplate'))}</button><button class="btn" type="button" data-close>${esc(t('cancel'))}</button><button class="btn primary" type="submit" disabled>${esc(t('sapSave'))}</button></div></form>`, (d) => {
    const f = d.querySelector('form'), box = d.querySelector('#sapPreview'), save = f.querySelector('[type=submit]');
    d.querySelector('#tplBtn').onclick = (e) => busy(e.currentTarget, sapTemplate, t('preparing'));
    f.elements.file.onchange = () => busy(save, async () => {
      const file = f.elements.file.files[0]; if (!file) return;
      await loadScript(EXCELJS);
      const wb = new window.ExcelJS.Workbook();
      try { if (/\.csv$/i.test(file.name)) csvIntoWorkbook(await file.text(), wb); else await wb.xlsx.load(await file.arrayBuffer()); }
      catch { box.innerHTML = `<p class="err-box">${esc(t('sapBadFile'))}</p>`; return; }
      kpis = await loadSapKpis([...new Set(state.blocs.map((b) => b.project_id))].filter((pid) => activeProjects().some((p) => p.id === pid)));
      parsed = parseFile(wb, kpis, state.blocs);
      if (parsed) parsed.matched.forEach((m) => { m.project = projectById(m.bloc.project_id); });
      if (!parsed) { box.innerHTML = `<p class="err-box">${esc(t('sapNoColumns'))}</p>`; save.disabled = true; return; }
      box.innerHTML = previewHtml(parsed, kpis);
      save.disabled = !parsed.matched.some((m) => canManage(m.project?.id));
    }, t('sapReading'));
    f.onsubmit = (e) => {
      e.preventDefault();
      if (!parsed) return;
      const day = f.elements.day.value || today();
      busy(save, async () => {
        const rows = [];
        for (const m of parsed.matched.filter((x) => canManage(x.project?.id))) {
          for (const k of kpis.filter((x) => x.project_id === m.bloc.project_id)) {
            if (!m.values.has(k.code)) continue;
            rows.push({ sap_kpi_id: k.id, bloc_id: m.bloc.id, day, value: m.values.get(k.code) });
          }
        }
        for (let i = 0; i < rows.length; i += 500) {
          const { error } = await sb.from('sap_values').upsert(rows.slice(i, i + 500), { onConflict: 'sap_kpi_id,bloc_id,day' });
          if (error) throw error;
        }
        d.close(); toast(t('sapSaved', { n: parsed.matched.filter((x) => canManage(x.project?.id)).length, d: fmtDate(day) })); onDone?.();
      }, t('saving'));
    };
  }, 'xwide');
}
function previewHtml(p, kpis) {
  const blocks = p.matched.map((m) => {
    const ks = kpis.filter((k) => k.project_id === m.bloc.project_id && k.active);
    const valueOf = (k) => (m.values.has(k.code) ? m.values.get(k.code) : null);
    const sc = sapScore(ks, valueOf);
    const allowed = canManage(m.project?.id);
    return `<section class="card flat sap-prev"><div class="row wrap" style="justify-content:space-between"><strong>${esc(m.project?.code || '')} · ${esc(m.bloc.name)}</strong><span class="small muted">${esc(m.bloc.sap_entity)}</span></div>
      ${allowed ? '' : `<p class="small" style="color:var(--danger)">${esc(t('sapNotAllowed'))}</p>`}
      <div class="row wrap" style="gap:var(--s2);margin:var(--s2) 0">${SAP_GROUPS.map((g) => `<span class="badge kst-${sapFigStatus(sc[g].pct, m.project?.[g === 'performance' ? 'sap_target_perf' : 'sap_target_qual'])}">${esc(t(`sap_${g}`))} ${esc(pctTxt(sc[g].pct))} <span class="muted">(${sc[g].good}/${sc[g].n})</span></span>`).join('')}</div>
      <div class="sap-chips">${ks.map((k) => { const v = valueOf(k); const st = kpiStatus(k, v); return `<span class="sap-chip kst-c-${st}" title="${esc(sapName(k))}"><b>${esc(k.code)}</b> ${esc(fmtV(k, v))}</span>`; }).join('')}</div></section>`;
  }).join('');
  return `<div class="stack-sm">
    <p class="small">${esc(t('sapFound', { n: p.matched.length, c: p.columns.size, s: p.sheet }))}</p>
    ${p.missingCodes.length ? `<p class="small muted">${esc(t('sapMissing', { c: p.missingCodes.join(', ') }))}</p>` : ''}
    ${p.unknownRows.length ? `<details class="small"><summary>${esc(t('sapIgnored', { n: p.unknownRows.length }))}</summary><p class="muted">${p.unknownRows.map(esc).join(' · ')}</p></details>` : ''}
    ${blocks || `<p class="err-box">${esc(t('sapNoBlocMatch'))}</p>`}</div>`;
}

// ───────── Figures of a project's blocs for a day ─────────
async function figuresFor(projectId, blocIds, day, back = 0) {
  const kpis = (await loadSapKpis([projectId])).filter((k) => k.active);
  const values = await loadSapValues(kpis.map((k) => k.id), blocIds, addDays(day, -7 - back), day);
  return { kpis, values };
}
function figCard(label, pct, target, delta, big) {
  const st = sapFigStatus(pct, target);
  return `<div class="sap-fig kst-b-${st}${big ? ' big' : ''}"><span class="sf-lbl">${esc(label)}</span>
    <span class="sf-val num" data-count="${pct ?? ''}">${esc(pctTxt(pct))}</span>
    <span class="sf-bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, pct ?? 0))}%"></i><b style="left:${Math.min(100, Number(target))}%"></b></span>
    <span class="sf-foot small">${esc(t('kpiTarget'))} ${esc(target)} %${delta ? ` · ${delta}` : ''}</span></div>`;
}
const deltaTxt = (now, before, lbl) => (now === null || before === null || before === undefined ? '' : `${now - before > 0 ? '↑' : now - before < 0 ? '↓' : '='} ${now - before > 0 ? '+' : ''}${now - before} ${lbl}`);

// Meeting (KPIs of the day item) and minutes: one block per bloc. dataOnly → [{ bloc, day, perf, qual, off }] for documents.
export async function sapPanel(box, { projectId, blocIds, day, big = false, dataOnly = false }) {
  const project = projectById(projectId);
  const blocs = blocIds.map((id) => state.blocs.find((b) => b.id === id)).filter(Boolean);
  const { kpis, values } = await figuresFor(projectId, blocs.map((b) => b.id), day);
  const lang = getLang();
  const data = blocs.map((b) => {
    const fig = sapFigures(kpis, values, b.id, day);
    return { bloc: b, day: fig.day, perf: fig.score.performance, qual: fig.score.quality, off: [...fig.score.performance.off, ...fig.score.quality.off].map((k) => ({ k, code: k.code, name: sapName(k, lang), value: fmtV(k, fig.valueOf(k)), target: tgt(k) })) };
  }).filter((x) => x.day);
  if (dataOnly) return data.map((x) => ({ ...x, targets: { performance: project?.sap_target_perf ?? 90, quality: project?.sap_target_qual ?? 90 } }));
  if (!box) return data;
  if (!data.length) { box.innerHTML = blocs.some((b) => b.sap_entity) ? `<p class="small muted sap-none">${icon('info')} ${esc(t('sapNoData'))}</p>` : ''; return data; }
  box.innerHTML = `<section class="sap-panel"><h3 class="small-h">${esc(t('sapTitle'))}</h3><div class="sap-panel-grid">${data.map((x) => `<article class="card flat sap-bloc">
    <div class="row wrap" style="justify-content:space-between"><strong>${esc(x.bloc.name)}</strong><span class="small muted">${esc(fmtDate(x.day))}</span></div>
    <div class="sap-figs">${figCard(t('sap_performance'), x.perf.pct, project?.sap_target_perf ?? 90, '', big)}${figCard(t('sap_quality'), x.qual.pct, project?.sap_target_qual ?? 90, '', big)}</div>
    ${x.off.length ? `<details ${big ? '' : 'open'}><summary class="small">${esc(t('sapOffList', { n: x.off.length }))}</summary><ul class="sap-off small">${x.off.map((o) => `<li><b>${esc(o.code)}</b> ${esc(o.name)} · ${esc(o.value)} <span class="muted">(${esc(o.target)})</span></li>`).join('')}</ul></details>` : `<p class="small">${icon('done')} ${esc(t('sapAllOk'))}</p>`}
  </article>`).join('')}</div></section>`;
  countUp(box);
  return data;
}

// ───────── Dashboard: Performance and Quality per bloc ─────────
export async function dashboardSap(box, projectIds) {
  if (!box) return;
  const blocs = state.blocs.filter((b) => b.active && b.sap_entity && projectIds.includes(b.project_id));
  if (!blocs.length) { box.hidden = true; box.innerHTML = ''; return; }
  const kpis = (await loadSapKpis([...new Set(blocs.map((b) => b.project_id))])).filter((k) => k.active);
  const values = await loadSapValues(kpis.map((k) => k.id), blocs.map((b) => b.id), addDays(today(), -14), today());
  const tiles = blocs.map((b) => {
    const ks = kpis.filter((k) => k.project_id === b.project_id);
    const now = sapFigures(ks, values, b.id, today());
    const prev = now.day ? sapFigures(ks, values, b.id, addDays(now.day, -1)) : null;
    const p = projectById(b.project_id);
    return { b, p, now, prev };
  }).filter((x) => x.now.day);
  if (!box.isConnected) return;
  if (!tiles.length) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `<div class="row" style="justify-content:space-between"><h2 class="section-title">${esc(t('sapTitle'))}</h2><a class="small" href="#/kpis?tab=sap">${esc(t('seeAll'))}</a></div>
    <div class="sap-dash">${tiles.map(({ b, p, now, prev }) => `<a class="card sap-dash-card" href="#/kpis?tab=sap&project=${b.project_id}&bloc=${b.id}">
      <div class="row wrap" style="justify-content:space-between"><strong>${esc(p?.code || '')}${blocsOf(b.project_id).length > 1 ? ` · ${esc(b.name)}` : ''}</strong><span class="small muted">${esc(fmtDate(now.day))}</span></div>
      <div class="sap-figs">${figCard(t('sap_performance'), now.score.performance.pct, p?.sap_target_perf ?? 90, prev?.day ? deltaTxt(now.score.performance.pct, prev.score.performance.pct, t('sapVsPrev')) : '')}
        ${figCard(t('sap_quality'), now.score.quality.pct, p?.sap_target_qual ?? 90, prev?.day ? deltaTxt(now.score.quality.pct, prev.score.quality.pct, t('sapVsPrev')) : '')}</div></a>`).join('')}</div>`;
  countUp(box);
}

// ───────── KPI page, SAP tab ─────────
export async function renderSapTab(body, { projectId, blocId, day, actions }) {
  const project = projectById(projectId);
  const bloc = state.blocs.find((b) => b.id === blocId);
  const manage = canManage(projectId);
  actions.innerHTML = `${manage ? `<button class="btn primary" type="button" id="sapUp">${icon('download')}${esc(t('sapUpload'))}</button>` : ''}
    <button class="btn" type="button" id="sapTpl">${icon('file')}${esc(t('sapTemplate'))}</button>
    ${canDefineKpis(projectId) ? `<button class="btn" type="button" id="sapSet">${icon('sliders')}${esc(t('sapSetup'))}</button>` : ''}
    <button class="btn" type="button" id="sapXls">${icon('download')}Excel</button>`;
  const reload = () => { location.hash = `#/kpis?tab=sap&project=${projectId}&bloc=${blocId}&day=${day}&r=${Date.now()}`; };
  document.getElementById('sapUp')?.addEventListener('click', () => sapUploadDialog(reload, day));
  document.getElementById('sapTpl').onclick = (e) => busy(e.currentTarget, sapTemplate, t('preparing'));
  document.getElementById('sapSet')?.addEventListener('click', () => sapSetupDialog(projectId, reload));
  if (!bloc) { body.innerHTML = `<div class="card empty"><p>${esc(t('noResults'))}</p></div>`; return; }
  const kpis = (await loadSapKpis([projectId])).filter((k) => k.active);
  const from = addDays(day, -29);
  const values = await loadSapValues(kpis.map((k) => k.id), [blocId], addDays(from, -7), day);
  const fig = sapFigures(kpis, values, blocId, day);
  const prev = fig.day ? sapFigures(kpis, values, blocId, addDays(fig.day, -1)) : null;
  const week = fig.day ? sapFigures(kpis, values, blocId, addDays(fig.day, -7)) : null;
  const targets = { performance: project?.sap_target_perf ?? 90, quality: project?.sap_target_qual ?? 90 };
  const delta = (g) => [prev?.day && prev.day !== fig.day ? deltaTxt(fig.score[g].pct, prev.score[g].pct, t('sapVsPrev')) : '', week?.day && week.day !== fig.day ? deltaTxt(fig.score[g].pct, week.score[g].pct, t('sapVsWeek')) : ''].filter(Boolean).join(' · ');
  const days = Array.from({ length: 30 }, (_, i) => addDays(from, i));
  const series = days.map((d) => { const f = sapFigures(kpis, values.filter((v) => v.day === d), blocId, d); return { d, perf: f.day ? f.score.performance.pct : null, qual: f.day ? f.score.quality.pct : null }; });
  if (!body.isConnected) return;
  body.innerHTML = `${!bloc.sap_entity ? `<div class="info" style="margin-top:var(--s4)">${icon('info')}<p class="small">${esc(t('sapNoEntityInfo'))}</p></div>` : ''}
    ${fig.day ? `<p class="small muted" style="margin-top:var(--s4)">${esc(t('sapFiguresOf', { d: fmtDate(fig.day) }))}${fig.day !== day ? ` · ${esc(t('sapLatest'))}` : ''}</p>
    <div class="sap-figs sap-figs-top">${SAP_GROUPS.map((g) => figCard(t(`sap_${g}`), fig.score[g].pct, targets[g], delta(g), true)).join('')}</div>
    <div class="sap-tables">${SAP_GROUPS.map((g) => `<section class="sap-tbl-box"><div class="sec-head"><h2 class="section-title">${esc(t(`sap_${g}`))}</h2><span class="small muted">${esc(t('sapOnTarget', { n: fig.score[g].good, total: fig.score[g].n }))}</span></div>
      <div class="table-wrap"><table class="table sap-table"><thead><tr><th>${esc(t('code'))}</th><th>${esc(t('kpis'))}</th><th class="r">${esc(t('kpiValue'))}</th><th class="r">${esc(t('kpiTarget'))}</th><th>${esc(t('status'))}</th></tr></thead><tbody>
      ${kpis.filter((k) => k.grp === g).map((k) => { const v = fig.valueOf(k); const st = kpiStatus(k, v); return `<tr class="kst-row-${st} kt-row" data-kt="${k.id}" tabindex="0" title="${esc(t('ktRowHint'))}"><td class="num code">${esc(k.code)}</td><td>${esc(sapName(k))}${k.counts ? '' : ` <span class="small muted">· ${esc(t('sapNotCounted'))}</span>`}</td>
        <td class="num r val">${esc(fmtV(k, v))}</td><td class="num r muted">${esc(tgt(k))}</td><td>${kpiBadge(st)}</td></tr>`; }).join('')}</tbody></table></div></section>`).join('')}</div>
    <p class="small muted kt-hint">${icon('chart')} ${esc(t('ktRowHint'))}</p>`
    : `<div class="card empty" style="margin-top:var(--s4)">${icon('chart')}<p>${esc(t('sapNoData'))}</p>${manage ? `<button class="btn primary" type="button" id="sapUp2">${esc(t('sapUpload'))}</button>` : ''}</div>`}
    ${kpis.length ? `<section class="sap-kt" id="sapKt" aria-labelledby="ktH"><h2 class="section-title" id="ktH">${esc(t('sapKpiTrend'))}</h2>
      <div class="sap-kt-tools">
        <label class="field kt-kpi"><span class="lbl">${esc(t('ktKpi'))}</span><select class="input" id="ktKpi">${SAP_GROUPS.map((g) => `<optgroup label="${esc(t(`sap_${g}`))}">${kpis.filter((k) => k.grp === g).map((k) => `<option value="${k.id}">${esc(k.code)} · ${esc(sapName(k))}</option>`).join('')}</optgroup>`).join('')}</select></label>
        <label class="field kt-days"><span class="lbl">${esc(t('ktPeriod'))}</span><select class="input" id="ktDays">${[30, 90, 180, 365].map((n) => `<option value="${n}">${esc(t('ktDaysN', { n }))}</option>`).join('')}</select></label>
        <button class="btn ghost sm" type="button" id="ktTable" aria-pressed="false">${icon('actions')}${esc(t('viewTable'))}</button>
      </div>
      <div id="ktBody"></div></section>` : ''}
    <h2 class="section-title">${esc(t('sapTrend'))}</h2>
    <div class="row" style="justify-content:flex-end;margin-bottom:var(--s2)"><button class="btn ghost sm" type="button" id="sapTable" aria-pressed="false">${icon('actions')}${esc(t('viewTable'))}</button></div>
    <div id="sapTrend"></div>`;
  document.getElementById('sapUp2')?.addEventListener('click', () => sapUploadDialog(reload, day));
  countUp(body);
  const trend = document.getElementById('sapTrend');
  let tableMode = false, mainChart = null;
  const draw = async () => {
    dropChart(mainChart); mainChart = null;
    if (tableMode) {
      trend.innerHTML = `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('day'))}</th><th>${esc(t('sap_performance'))}</th><th>${esc(t('sap_quality'))}</th></tr></thead><tbody>
        ${[...series].reverse().filter((x) => x.perf !== null || x.qual !== null).map((x) => `<tr><td>${esc(fmtDate(x.d))}</td><td class="num kst-c-${sapFigStatus(x.perf, targets.performance)}">${esc(pctTxt(x.perf))}</td><td class="num kst-c-${sapFigStatus(x.qual, targets.quality)}">${esc(pctTxt(x.qual))}</td></tr>`).join('') || `<tr><td colspan="3" class="muted">—</td></tr>`}</tbody></table></div>`;
      return;
    }
    trend.innerHTML = `<figure class="card kpi-chart wide"><figcaption><strong>${esc(t('sapTrend'))}</strong><span class="small muted">${esc(bloc.name)}</span></figcaption><div class="chart-box tall"><canvas role="img" aria-label="${esc(t('sapTrend'))}"></canvas></div></figure>`;
    const C = await chartLib();
    const line = (label, data, color) => ({ label, data, borderColor: color, backgroundColor: color, borderWidth: 2, tension: 0.25, spanGaps: true, pointRadius: 4, pointHoverRadius: 6, pointBorderColor: '#fff', pointBorderWidth: 2 });
    mainChart = track(new C(trend.querySelector('canvas'), { type: 'line', data: { labels: days.map((d) => new Date(`${d}T12:00:00`).toLocaleDateString(locale(), { day: '2-digit', month: 'short' })), datasets: [
      line(t('sap_performance'), series.map((x) => x.perf), SERIES.blue), line(t('sap_quality'), series.map((x) => x.qual), SERIES.orange),
      { label: t('kpiTarget'), data: days.map(() => Number(targets.performance)), borderColor: SERIES.target, borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 0 }] },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'top', align: 'start', labels: { boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3 } }, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${pctTxt(c.parsed.y)}` } } },
        scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { min: 0, max: 100, ticks: { callback: (v) => `${v} %` }, grid: { color: SERIES.grid } } } } }));
  };
  await draw();
  if (kpis.length) kpiTrend({ kpis, blocId, bloc, day, fig });
  const tb = document.getElementById('sapTable');
  tb.onclick = () => { tableMode = !tableMode; tb.setAttribute('aria-pressed', String(tableMode)); tb.innerHTML = `${icon(tableMode ? 'chart' : 'actions')}${esc(t(tableMode ? 'viewCharts' : 'viewTable'))}`; draw(); };
  document.getElementById('sapXls').onclick = (e) => busy(e.currentTarget, async () => {
    await loadScript(EXCELJS);
    const wb = new window.ExcelJS.Workbook(); const ws = wb.addWorksheet('SAP KPI', { views: [{ state: 'frozen', ySplit: 1, xSplit: 1 }] });
    ws.columns = [{ header: t('day'), key: 'day', width: 12 }, { header: t('sap_performance'), key: 'perf', width: 14 }, { header: t('sap_quality'), key: 'qual', width: 14 },
      ...kpis.map((k) => ({ header: `${k.code} ${sapName(k)}`, key: k.id, width: 16 }))];
    ws.getRow(1).height = 48;
    ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF253C8D' } }; c.alignment = { wrapText: true, vertical: 'middle' }; });
    const fills = { good: 'FFD1FAE5', warn: 'FFFEF3C7', bad: 'FFFFEDD5' };
    for (const x of series) {
      const dv = values.filter((v) => v.day === x.d); if (!dv.length) continue;
      const row = ws.addRow({ day: new Date(`${x.d}T00:00:00Z`), perf: x.perf, qual: x.qual, ...Object.fromEntries(kpis.map((k) => [k.id, dv.find((v) => v.sap_kpi_id === k.id)?.value ?? null])) });
      row.getCell(1).numFmt = 'dd/mm/yyyy';
      kpis.forEach((k, i) => { const c = row.getCell(i + 4); const st = kpiStatus(k, c.value); if (fills[st]) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fills[st] } }; });
      [[2, x.perf, targets.performance], [3, x.qual, targets.quality]].forEach(([ci, v, tg]) => { const st = sapFigStatus(v, tg); if (fills[st]) row.getCell(ci).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fills[st] } }; });
    }
    saveBlob(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `SAP_KPI_${slug(project?.code)}_${slug(bloc.name)}_${fileStamp()}.xlsx`);
  }, t('preparing'));
}

// ───────── KPI page, SAP tab: trend of one KPI ─────────
// Pick a code (or click a row of the tables) and a period. Points are coloured by status (on target / watch / off target);
// dashed line = target, dotted line = watch limit (target ∓ SAP_MARGIN). The choice is kept in the address (&kpi=CODE&kdays=N).
function kpiTrend({ kpis, blocId, bloc, day, fig }) {
  const sel = document.getElementById('ktKpi'), per = document.getElementById('ktDays'), body = document.getElementById('ktBody'), tb = document.getElementById('ktTable');
  if (!sel || !body) return;
  const qs = new URLSearchParams(location.hash.split('?')[1] || '');
  const byCode = kpis.find((k) => k.code === qs.get('kpi'));
  const firstOff = kpis.find((k) => kpiStatus(k, fig.valueOf?.(k)) === 'bad');
  sel.value = String((byCode || firstOff || kpis[0]).id);
  if ([30, 90, 180, 365].includes(Number(qs.get('kdays')))) per.value = qs.get('kdays');
  let chart = null, tableMode = false, token = 0;
  const stColor = { good: '#047857', warn: '#B45309', bad: SERIES.late, none: SERIES.blue };
  const remember = (k) => {
    const [path, raw = ''] = location.hash.split('?'); const p = new URLSearchParams(raw);
    p.set('kpi', k.code); p.set('kdays', per.value); p.delete('r');
    history.replaceState(null, '', `${path}?${p.toString()}`);
    document.querySelectorAll('.kt-row').forEach((r) => r.classList.toggle('kt-on', r.dataset.kt === String(k.id)));
  };
  const show = async () => {
    const my = ++token;
    const k = kpis.find((x) => String(x.id) === sel.value); if (!k) return;
    remember(k);
    const n = Number(per.value), from = addDays(day, -(n - 1));
    const rows = await q(sb.from('sap_values').select('day, value').eq('sap_kpi_id', k.id).eq('bloc_id', blocId).gte('day', from).lte('day', day).order('day').limit(1000));
    if (my !== token || !body.isConnected) return;
    dropChart(chart); chart = null;
    const pts = rows.filter((r) => r.value !== null && r.value !== '' && !Number.isNaN(Number(r.value))).map((r) => ({ d: r.day, v: Number(r.value), st: kpiStatus(k, r.value) }));
    const lower = k.direction === 'lower', hasT = k.target !== null && k.target !== undefined;
    const last = pts[pts.length - 1];
    const vals = pts.map((p) => p.v);
    const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    const best = vals.length ? (lower ? Math.min(...vals) : Math.max(...vals)) : null, worst = vals.length ? (lower ? Math.max(...vals) : Math.min(...vals)) : null;
    const good = pts.filter((p) => p.st === 'good').length;
    const stat = (lbl, html) => `<div class="kt-stat"><span class="small muted">${esc(lbl)}</span><strong class="num">${html}</strong></div>`;
    const summary = `<div class="kt-head"><div><span class="kt-code">${esc(k.code)}</span> <strong>${esc(sapName(k))}</strong><span class="small muted" style="display:block">${esc(bloc.name)} · ${esc(t('kpiTarget'))} ${esc(tgt(k))}${k.counts === false ? ` · ${esc(t('sapNotCounted'))}` : ''}</span></div>${last ? kpiBadge(last.st) : ''}</div>
      <div class="kt-stats">${stat(t('ktLatest'), `${esc(fmtV(k, last?.v))}${last ? ` <span class="small muted">${esc(fmtDate(last.d))}</span>` : ''}`)}${stat(t('ktAvg'), esc(fmtV(k, avg === null ? null : Math.round(avg * 10 ** (k.decimals ?? 0)) / 10 ** (k.decimals ?? 0))))}
        ${stat(t('ktBest'), esc(fmtV(k, best)))}${stat(t('ktWorst'), esc(fmtV(k, worst)))}${hasT ? stat(t('ktOnTarget'), `${good} / ${pts.length}`) : ''}</div>`;
    if (!pts.length) { body.innerHTML = `${summary}<div class="card flat empty small">${icon('chart')}<p>${esc(t('ktNoData'))}</p></div>`; return; }
    if (tableMode) {
      body.innerHTML = `${summary}<div class="table-wrap"><table class="table"><thead><tr><th>${esc(t('day'))}</th><th class="r">${esc(t('kpiValue'))}</th><th>${esc(t('status'))}</th></tr></thead><tbody>
        ${[...pts].reverse().map((p) => `<tr><td>${esc(fmtDate(p.d))}</td><td class="num r kst-c-${p.st}">${esc(fmtV(k, p.v))}</td><td>${kpiBadge(p.st)}</td></tr>`).join('')}</tbody></table></div>`;
      return;
    }
    body.innerHTML = `${summary}<figure class="card kpi-chart wide"><figcaption><strong>${esc(k.code)} · ${esc(sapName(k))}</strong><span class="small muted">${esc(pts[0].d > from ? t('ktSince', { d: fmtDate(pts[0].d) }) : t('ktDaysN', { n }))}</span></figcaption><div class="chart-box tall"><canvas role="img" aria-label="${esc(`${k.code} ${sapName(k)}`)}"></canvas></div></figure>`;
    const C = await chartLib();
    if (my !== token || !body.isConnected) return;
    // Start at the first upload when it is later than the period start (no long empty stretch).
    const start = pts[0].d > from ? pts[0].d : from;
    const days = []; for (let d = start; d <= day; d = addDays(d, 1)) days.push(d);
    const at = Object.fromEntries(pts.map((p) => [p.d, p]));
    const data = days.map((d) => at[d]?.v ?? null);
    const pct = k.unit === '%';
    const flat = (v) => days.map(() => v);
    const watch = hasT ? Number(k.target) + (lower ? SAP_MARGIN : -SAP_MARGIN) : null;
    chart = track(new C(body.querySelector('canvas'), { type: 'line', data: { labels: days.map((d) => new Date(`${d}T12:00:00`).toLocaleDateString(locale(), { day: '2-digit', month: 'short' })), datasets: [
      { label: k.code, data, borderColor: SERIES.blue, backgroundColor: SERIES.blue, borderWidth: 2, cubicInterpolationMode: 'monotone', spanGaps: true, pointRadius: n > 120 ? 3 : 4, pointHoverRadius: 6,
        pointBorderColor: '#fff', pointBorderWidth: 2, pointBackgroundColor: data.map((v) => stColor[kpiStatus(k, v)]) },
      ...(hasT ? [{ label: t('kpiTarget'), data: flat(Number(k.target)), borderColor: SERIES.target, borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 0 },
        { label: t('ktWatchLine'), data: flat(watch), borderColor: '#D97706', borderDash: [2, 3], borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 0 }] : []),
    ] }, options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      plugins: { legend: { position: 'top', align: 'start', labels: { boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3 } },
        tooltip: { filter: (c) => c.parsed.y !== null, callbacks: { label: (c) => `${c.dataset.label}: ${fmtV(k, c.parsed.y)}${c.datasetIndex === 0 ? ` · ${t(`kst_${kpiStatus(k, c.parsed.y)}`)}` : ''}` } } },
      scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } },
        y: pct ? { suggestedMin: 0, suggestedMax: 100, ticks: { callback: (v) => `${v} %` }, grid: { color: SERIES.grid } } : { beginAtZero: true, grace: '10%', grid: { color: SERIES.grid } } } } }));
  };
  sel.onchange = show; per.onchange = show;
  tb.onclick = () => { tableMode = !tableMode; tb.setAttribute('aria-pressed', String(tableMode)); tb.innerHTML = `${icon(tableMode ? 'chart' : 'actions')}${esc(t(tableMode ? 'viewCharts' : 'viewTable'))}`; show(); };
  const pick = (id) => { sel.value = String(id); show(); document.getElementById('sapKt')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); };
  document.querySelectorAll('.kt-row').forEach((r) => {
    r.onclick = () => pick(r.dataset.kt);
    r.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(r.dataset.kt); } };
  });
  show();
}

