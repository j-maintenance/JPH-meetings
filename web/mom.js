// Meeting minutes in the JESA "Meeting Minutes" template (MOM_Monthly_Meeting_JPH_B78).
// Shared by the browser (download) and the e-mail job (Node, jobs/run.mjs), so both produce the same PDF.
// No browser APIs here: pass people, time zone, a jsPDF document (with autotable) and the logo as a data URL.
import { t, getLang } from './i18n.js';
// (sapName / sapFigStatus are defined below and used by minutesModel)

export const MOM_NAVY = '1F4E79', MOM_GREY = 'E7E7E7', MOM_LINE = '8C8C8C';
const pad2 = (n) => String(n).padStart(2, '0');
// Dates and times in the site's time zone (the e-mail job runs in UTC on GitHub).
function parts(iso, tz) {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: iso.length === 10 ? 'UTC' : tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
}
export const dmy = (iso, tz) => { if (!iso) return ''; const p = parts(iso, tz); return `${p.day}/${p.month}/${p.year}`; };
export const hm = (iso, lang, tz) => {
  if (!iso) return '';
  const p = parts(iso, tz), h = Number(p.hour);
  if (lang !== 'en') return `${p.hour}:${p.minute}`;
  return `${pad2(h % 12 || 12)}:${p.minute} ${h < 12 ? 'AM' : 'PM'}`;
};
// KPI status — shared by the app (kpis.js), the minutes and the e-mail job.
// higher-is-better: ≥ target good, ≥ warn watch, else off; lower-is-better: mirror. No target → 'none'.
export function kpiStatus(k, v) {
  if (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) || k.target === null || k.target === undefined) return 'none';
  const x = Number(v), tg = Number(k.target), w = k.warn === null || k.warn === undefined ? null : Number(k.warn);
  if (k.direction === 'lower') { if (x <= tg) return 'good'; if (w !== null && x <= w) return 'warn'; return 'bad'; }
  if (x >= tg) return 'good'; if (w !== null && x >= w) return 'warn'; return 'bad';
}
// SAP PM KPIs: each group's global figure = KPIs in the target (conforme + à surveiller) ÷ KPIs that count, have a target and a value
// (a KPI with no value that day, "NA", is left out, as in the weekly SAP report).
export const SAP_GROUPS = ['performance', 'quality'];
export const sapName = (k, lang = getLang()) => (lang === 'en' ? k.name_en || k.name_fr : k.name_fr || k.name_en) || k.code;
// Status of one SAP KPI: fixed 5-point margin around the target (the KPI's own "yellow limit" is not used).
// Target min X: ≥ X conforme, X-5 to <X à surveiller, < X-5 hors objectif. Target max X: ≤ X conforme, >X to X+5 à surveiller, > X+5 hors objectif.
export const SAP_MARGIN = 5;
export function sapKpiStatus(k, v) {
  if (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) || k.target === null || k.target === undefined) return 'none';
  const x = Number(v), tg = Number(k.target);
  if (k.direction === 'lower') return x <= tg ? 'good' : x <= tg + SAP_MARGIN ? 'warn' : 'bad';
  return x >= tg ? 'good' : x >= tg - SAP_MARGIN ? 'warn' : 'bad';
}
// "Dans la cible" = conforme + à surveiller; only hors objectif is left out (and listed as off target).
export function sapScore(kpis, valueOf) {
  const out = {};
  for (const g of SAP_GROUPS) {
    const list = kpis.filter((k) => k.active !== false && k.grp === g);
    const judged = list.filter((k) => k.counts !== false && sapKpiStatus(k, valueOf(k)) !== 'none');
    const good = judged.filter((k) => ['good', 'warn'].includes(sapKpiStatus(k, valueOf(k))));
    out[g] = { pct: judged.length ? Math.round((good.length / judged.length) * 100) : null, good: good.length, n: judged.length,
      off: list.filter((k) => sapKpiStatus(k, valueOf(k)) === 'bad') };
  }
  return out;
}
// Colour of a global figure: on target, watch from 70 %, else off target (the report's 70 % / 90 % lines).
export const sapFigStatus = (pct, target = 90) => (pct === null || pct === undefined ? 'none' : pct >= Number(target) ? 'good' : pct >= 70 ? 'warn' : 'bad');
// Figures of one bloc for a day: the latest upload on or before that day (up to 7 days back).
export function sapFigures(kpis, values, blocId, day) {
  const mine = values.filter((v) => v.bloc_id === blocId && v.day <= day && v.day >= shiftDay(day, -7));
  const used = mine.reduce((m, v) => (v.day > m ? v.day : m), '');
  if (!used) return { day: null, score: sapScore(kpis, () => null), valueOf: () => null };
  const valueOf = (k) => { const v = mine.find((x) => x.sap_kpi_id === k.id && x.day === used); return v ? v.value : null; };
  return { day: used, score: sapScore(kpis, valueOf), valueOf };
}
const shiftDay = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export function kpiNum(k, v, lang = 'fr') {
  if (v === null || v === undefined || v === '') return '—';
  return `${Number(v).toLocaleString(lang === 'en' ? 'en-GB' : 'fr-FR', { minimumFractionDigits: k.decimals ?? 0, maximumFractionDigits: k.decimals ?? 0 })}${k.unit ? ` ${k.unit}` : ''}`;
}
// Words, not ≥ / ≤: the PDF's built-in font cannot draw those signs.
export const kpiTarget = (k, lang) => (k.target === null || k.target === undefined ? '—' : `${k.direction === 'lower' ? 'max' : 'min'} ${kpiNum(k, k.target, lang)}`);
export const KPI_FILL = { good: ['D1FAE5', '065F46'], warn: ['FEF3C7', '92400E'], bad: ['FFEDD5', '9A3412'] };
export const fmtDur = (sec) => { const s = Math.max(0, Math.round(sec)), h = Math.floor(s / 3600); return `${h ? `${h}:` : ''}${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`; };
const hex = (h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
// Notes typed as lines (with or without "-", "•", "*") become bullets.
const bullets = (txt) => String(txt || '').split('\n').map((l) => l.replace(/^\s*[-•*–]\s*/, '').trim()).filter(Boolean);

export function minutesModel(data, { people = {}, tz } = {}) {
  const { m, agenda, attendance, decisions, raised, reviews, followup, project, guests = [], series } = data;
  const lang = series?.language || getLang();
  const tt = (k, v) => t(k, v, lang);
  const person = (id) => people[id] || {};
  const personName = (id) => (id ? person(id).full_name || person(id).username || '—' : '—');
  const ddmmyyyy = (iso) => dmy(iso, tz);
  const clock = (iso, l) => hm(iso, l, tz);
  const present = attendance.filter((a) => a.status === 'present').map((a) => person(a.user_id));
  const byStatus = (s) => attendance.filter((a) => a.status === s).map((a) => personName(a.user_id));
  const lastReview = (id) => [...reviews].reverse().find((r) => r.action_id === id);
  const reviewed = followup.filter((a) => reviews.some((r) => r.action_id === a.id));
  const outcome = (a) => {
    const r = lastReview(a.id);
    let o = tt(`st_${a.status}`);
    if (r?.new_due && r.new_due !== r.old_due) o += ` · ${tt('newDue')} ${ddmmyyyy(r.new_due)}`;
    if (r?.comment) o += ` · ${r.comment}`;
    return o;
  };
  // Discussion: one block per agenda item that has something to report.
  const topics = agenda.map((it) => {
    const lines = [...bullets(it.notes)];
    if (it.is_followup) reviewed.forEach((a) => lines.push(`${a.ref} – ${a.description}: ${outcome(a)}`));
    decisions.filter((d) => d.agenda_item_id === it.id).forEach((d) => lines.push(tt('decisionBullet', { t: d.text })));
    return { title: it.title, timing: it.actual_seconds ? (it.duration_min ? tt('plannedActual', { p: it.duration_min, a: fmtDur(it.actual_seconds) }) : tt('actualShort', { t: fmtDur(it.actual_seconds) })) : '', lines };
  }).filter((x) => x.lines.length);
  const loose = decisions.filter((d) => !d.agenda_item_id).map((d) => tt('decisionBullet', { t: d.text }));
  if (m.notes || loose.length) topics.push({ title: tt('generalNotes'), timing: '', lines: [...bullets(m.notes), ...loose] });
  const preparedBy = personName(m.prepared_by || m.chair_id);
  return {
    lang, tt,
    title: m.title,
    info: { project: [m.title, project?.name, data.blocLabel].filter(Boolean).join(' — '), date: ddmmyyyy(m.starts_at), time: clock(m.starts_at, lang), preparedBy, location: m.location || '' },
    objective: m.objective || '',
    attendees: [
      ...present.map((p) => [p.full_name || p.username || '', p.company || '', p.email || '', p.phone || '']),
      ...guests.map((g) => [g.name, g.company, g.email, g.phone]),
    ],
    excused: byStatus('excused'), absent: byStatus('absent'),
    topics,
    kpis: (data.kpis || []).map((k) => {
      const v = (data.kpiValues || []).find((x) => x.kpi_id === k.id);
      const st = kpiStatus(k, v?.value);
      return { cells: [k.name, kpiNum(k, v?.value, lang), kpiTarget(k, lang), st === 'none' ? '' : tt(`kst_${st}`), v?.comment || ''], st };
    }),
    // SAP PM figures per bloc (latest upload on or before the meeting day)
    sap: (data.sap || []).map((x) => ({
      cells: [x.bloc.name, ddmmyyyy(x.day), x.perf.pct === null ? '—' : `${x.perf.pct} %`, x.qual.pct === null ? '—' : `${x.qual.pct} %`,
        x.off.map((o) => `${o.code} ${o.k ? sapName(o.k, lang) : o.name}`).join(', ') || tt('sapAllOk')],
      st: [sapFigStatus(x.perf.pct, x.targets?.performance), sapFigStatus(x.qual.pct, x.targets?.quality)],
    })),
    actions: raised.map((a) => [`${a.ref} · ${a.description}${a.bloc_names && (data.blocs || []).length > 1 ? ` (${a.bloc_names})` : ''}`, a.owner_name || '—', a.due_date ? ddmmyyyy(a.due_date) : tt('tbd')]),
    next: { date: ddmmyyyy(m.next_meeting_at), time: clock(m.next_meeting_at, lang), location: m.next_location || '', objective: m.next_objective || '' },
    draft: m.status !== 'closed',
  };
}

export function drawMinutesPdf(doc, M, logo) {
  const { tt } = M;
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const X = 15, CW = W - 30, TOP = 58, BOTTOM = 20;
  const dark = [30, 30, 30];

  // Header + info block, drawn on every page at the end.
  function header() {
    if (logo) doc.addImage(logo, 'PNG', X, 9, 34, 8);
    doc.setTextColor(...dark); doc.setFont('helvetica', 'normal'); doc.setFontSize(14);
    doc.text(M.title, W / 2 + 18, 13, { align: 'center', maxWidth: 120 });
    doc.setFont('helvetica', 'bold'); doc.text(`${tt('momTitle')}${M.draft ? ` (${tt('draft')})` : ''}`, W / 2 + 18, 20, { align: 'center' });
    doc.setDrawColor(...dark); doc.setLineWidth(0.4); doc.line(X + 5, 24, W - X - 5, 24);
    doc.autoTable({
      startY: 27, margin: { left: X, right: X }, theme: 'grid', tableWidth: CW,
      styles: { font: 'helvetica', fontStyle: 'italic', fontSize: 8.5, cellPadding: 1.4, lineColor: [0, 0, 0], lineWidth: 0.25, textColor: dark, valign: 'top' },
      columnStyles: { 0: { cellWidth: 70, fillColor: hex(MOM_GREY) }, 1: { cellWidth: 25 }, 2: { cellWidth: 35, fillColor: hex(MOM_GREY) }, 3: { cellWidth: CW - 130 } },
      body: [
        [tt('momProject'), { content: M.info.project, colSpan: 3, styles: { halign: 'center' } }],
        [tt('momDate'), M.info.date, tt('momTime'), M.info.time],
        [tt('momPrepared'), M.info.preparedBy, tt('momLocation'), M.info.location],
      ],
    });
  }
  function footer(i, n) {
    doc.setDrawColor(...dark); doc.setLineWidth(0.3); doc.line(X + 5, H - 13, W - X - 5, H - 13);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120, 120, 120);
    doc.text(tt('submittedBy', { n: M.info.preparedBy || '—' }), X + 6, H - 9);
    doc.text(`${i} / ${n}`, W - X - 6, H - 9, { align: 'right' });
  }
  let y = TOP;
  const room = (h) => { if (y + h > H - BOTTOM) { doc.addPage(); y = TOP; } };
  const bar = (txt) => {
    room(16);
    doc.setFillColor(...hex(MOM_NAVY)); doc.rect(X, y, CW, 7.5, 'F');
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5); doc.text(txt, X + 2.5, y + 5.4);
    y += 9.5;
  };
  const para = (txt, { bold = false, size = 9.5, indent = 0, bullet = false } = {}) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...dark);
    const lines = doc.splitTextToSize(txt, CW - 5 - indent - (bullet ? 6 : 0));
    room(lines.length * 4.4 + 1.5);
    if (bullet) doc.text('•', X + 2.5 + indent, y + 3.4);
    doc.text(lines, X + 2.5 + indent + (bullet ? 6 : 0), y + 3.4);
    y += lines.length * 4.4 + 1.5;
  };
  const grid = (head, body, columnStyles, extra = {}) => {
    doc.autoTable({
      startY: y, margin: { left: X, right: X, top: TOP, bottom: BOTTOM }, tableWidth: CW, theme: 'grid',
      head: head ? [head] : undefined, body,
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.6, lineColor: hex(MOM_LINE), lineWidth: 0.15, textColor: dark, valign: 'middle' },
      headStyles: { fillColor: hex(MOM_GREY), textColor: dark, fontStyle: 'italic', fontSize: 9.5 },
      columnStyles, ...extra,
    });
    y = doc.lastAutoTable.finalY + 4;
  };

  bar(tt('sec1'));
  para(M.objective || '—'); y += 2;

  bar(tt('sec2'));
  grid([tt('colName'), tt('colPosition'), tt('colEmail'), tt('colPhone')], M.attendees.length ? M.attendees : [['—', '', '', '']],
    { 0: { cellWidth: 60 }, 1: { cellWidth: 28, halign: 'center' }, 2: { cellWidth: 62 }, 3: { cellWidth: CW - 150 } });
  if (M.excused.length) para(`${tt('att_excused')}: ${M.excused.join(', ')}`, { size: 8.5 });
  if (M.absent.length) para(`${tt('att_absent')}: ${M.absent.join(', ')}`, { size: 8.5 });

  bar(tt('sec3'));
  doc.setFillColor(...hex(MOM_GREY)); room(8); doc.rect(X, y, CW, 6, 'F');
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...dark); doc.text(tt('summary'), X + 2.5, y + 4.2); y += 8;
  if (!M.topics.length) para('—');
  M.topics.forEach((tp) => {
    room(14);
    para(`${tp.title}${tp.timing ? `  (${tp.timing})` : ''}`, { bold: true });
    tp.lines.forEach((l) => para(l, { bullet: true, indent: 6 }));
    y += 1;
  });
  if (M.kpis.length) {
    room(20); para(tt('kpiItem'), { bold: true });
    grid([tt('kpis'), tt('kpiValue'), tt('kpiTarget'), tt('status'), tt('comment')], M.kpis.map((k) => k.cells),
      { 0: { cellWidth: 52 }, 1: { cellWidth: 26, halign: 'right' }, 2: { cellWidth: 26, halign: 'right' }, 3: { cellWidth: 28, halign: 'center' }, 4: { cellWidth: CW - 132 } },
      { didParseCell: (h) => { if (h.section === 'body' && h.column.index === 3) { const f = KPI_FILL[M.kpis[h.row.index].st]; if (f) { h.cell.styles.fillColor = hex(f[0]); h.cell.styles.textColor = hex(f[1]); h.cell.styles.fontStyle = 'bold'; } } } });
  }
  if (M.sap.length) {
    room(20); para(tt('sapTitle'), { bold: true });
    grid([tt('bloc'), tt('day'), tt('sap_performance'), tt('sap_quality'), tt('sapOffTarget')], M.sap.map((x) => x.cells),
      { 0: { cellWidth: 30 }, 1: { cellWidth: 22, halign: 'center' }, 2: { cellWidth: 26, halign: 'center' }, 3: { cellWidth: 22, halign: 'center' }, 4: { cellWidth: CW - 100, fontSize: 7.5 } },
      { didParseCell: (h) => { if (h.section === 'body' && (h.column.index === 2 || h.column.index === 3)) { const f = KPI_FILL[M.sap[h.row.index].st[h.column.index - 2]]; if (f) { h.cell.styles.fillColor = hex(f[0]); h.cell.styles.textColor = hex(f[1]); h.cell.styles.fontStyle = 'bold'; } } } });
  }
  y += 2;

  bar(tt('sec4'));
  grid([tt('colAction'), tt('colOwner'), tt('colDue')], M.actions.length ? M.actions : [['—', '', '']],
    { 0: { cellWidth: CW - 60 }, 1: { cellWidth: 32, halign: 'center' }, 2: { cellWidth: 28, halign: 'center' } }, { styles: { font: 'helvetica', fontSize: 8, cellPadding: 1.4, lineColor: hex(MOM_LINE), lineWidth: 0.15, textColor: dark, valign: 'middle' } });
  y -= 3;
  room(16);
  grid(null, [
    [{ content: tt('nextMeetingLbl'), styles: { fillColor: hex(MOM_GREY) } }, M.next.date, { content: tt('momTime'), styles: { fillColor: hex(MOM_GREY) } }, M.next.time, { content: tt('momLocation'), styles: { fillColor: hex(MOM_GREY) } }, M.next.location],
    [{ content: tt('objectiveLbl'), styles: { fontStyle: 'bold', fillColor: hex(MOM_GREY) } }, { content: M.next.objective, colSpan: 5 }],
  ], { 0: { cellWidth: 30 }, 1: { cellWidth: 30 }, 2: { cellWidth: 22 }, 3: { cellWidth: 30 }, 4: { cellWidth: 22 }, 5: { cellWidth: CW - 134 } }, { styles: { font: 'helvetica', fontSize: 9, cellPadding: 1.8, lineColor: [0, 0, 0], lineWidth: 0.25, textColor: dark } });

  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) { doc.setPage(i); header(); footer(i, n); }
  return doc;
}
