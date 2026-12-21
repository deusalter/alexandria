// G. Memory — how her memory and the agents' memory are each shown, and kept apart.
// Three human models (strata with a motif core, the calendar as a texture, "on this day" resonance)
// and three agent models (hypotheses as a re-surveyed chart, understanding notes with their
// revisions, and an audit she can put to them: what do you believe about me?).
// The rule across all six: her memory is a record (solid, dated, verbatim, in her ink);
// an agent's memory is an estimate (hollow, first person, with a confidence and a history).
import { A, esc, md, fmt, h, $, $$, lab, WHO, AGENTS, sigil, stream } from '../lab.js';

const TODAY = A.meta.today; // 2026-12-14
const MEM = [...A.memories].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
const BYID = Object.fromEntries(MEM.map((m) => [m.id, m]));
const Y0 = 2011, Y1 = 2026;
const YEARS = Array.from({ length: Y1 - Y0 + 1 }, (_, i) => Y0 + i);
const motifName = (id) => (A.get(id) || {}).name || id.replace(/^m-/, '');
const AG = Object.fromEntries(A.agents.map((a) => [a.id, a]));
const dayMs = 864e5;
const toDate = (iso) => new Date(iso + 'T12:00:00Z');
const doy = (iso) => { const d = toDate(iso); return Math.round((d - Date.UTC(d.getUTCFullYear(), 0, 1, 12)) / dayMs); };
const isoOf = (y, n) => new Date(Date.UTC(y, 0, 1, 12) + n * dayMs).toISOString().slice(0, 10);
const daysIn = (y) => ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365);
const KIND = {
  journal: 'journal', 'reading-log': 'reading log', 'letter-received': 'letter received', list: 'list', letter: 'letter sent', photo: 'photograph',
  email: 'email sent', fragment: 'fragment', 'voice-note': 'voice note', 'email-received': 'email received', dream: 'dream', postcard: 'postcard', messages: 'messages', conversation: 'conversation',
};
/** families decide the fill of a deposit or a stroke: what she wrote, what she kept from others, what she made of things */
const family = (m) => (m.voice === 'correspondent' ? 'recv' : /list|fragment/.test(m.kind) ? 'list' : /photo|voice-note/.test(m.kind) ? 'thing' : /reading-log/.test(m.kind) ? 'read' : /dream/.test(m.kind) ? 'dream' : 'own');
const FAMILY = { own: 'her own writing', read: 'reading logs', list: 'lists and fragments', thing: 'photographs and recordings', dream: 'dreams', recv: 'kept from others' };

/* ------------------------------------------------------------------ store */
const STORE = 'alx-mem-v1';
const store = () => { try { return Object.assign({ hyp: {}, hide: [], beliefs: {}, notes: {}, log: [] }, JSON.parse(sessionStorage.getItem(STORE) || '{}')); } catch { return { hyp: {}, hide: [], beliefs: {}, notes: {}, log: [] }; } };
const save = (s) => sessionStorage.setItem(STORE, JSON.stringify(s));
function remember(fn) { const s = store(); fn(s); save(s); return s; }

/* ------------------------------------------------------------------ her leaf: a record, shown as a record */
function leaf(m, { why = '' } = {}) {
  if (!m) return `<article class="hm-leaf empty"><p class="faint">Nothing chosen.</p></article>`;
  const recv = m.voice === 'correspondent';
  const mark = recv ? `<span class="hm-recv" title="kept from a correspondent"></span>` : `<span class="ink-human">${sigil('human')}</span>`;
  return `<article class="hm-leaf ${recv ? 'recv' : ''}">
    <div class="hm-meta">${mark} <span class="sc">${esc(KIND[m.kind] || m.kind)}</span>${m.place ? ` · ${esc(m.place)}` : ''}</div>
    <h3 class="hm-title">${md(m.title)}</h3>
    <div class="hm-date">${fmt(m.date)}</div>
    ${why ? `<div class="hm-why">${why}</div>` : ''}
    <div class="hm-text">${[].concat(m.text).map((p) => `<p>${md(p)}</p>`).join('')}</div>
    <div class="hm-src">${esc(m.source || '')}${recv ? ' · not her words; kept by her' : ''}</div>
    <div class="hm-mot">${(m.motifs || []).map((x) => `<span>${esc(motifName(x))}</span>`).join('')}</div>
  </article>`;
}
/** an agent's band: every agent surface says whose estimate it is, and that it is one */
const band = (who, what) => `<div class="am-band ink-${who}">${sigil(who)} <span>${esc(WHO[who].short)}</span><span class="am-what">· ${esc(what)}</span></div>`;
const agentTabs = (cur) => `<nav class="am-tabs">${AGENTS.map((a, i) => `<button class="verb ${a === cur ? 'on' : ''}" data-ag="${a}"><span class="fig faint">${i + 1}</span> <span class="ink-${a}">${sigil(a)}</span> ${esc(WHO[a].short)} <span class="faint">${esc(WHO[a].temper)}</span></button>`).join('')}</nav>`;
const pct = (c) => `${Math.round(c * 100)}`;

/* ================================================================== I. strata and core */
function mountStrata(ctx) {
  const root = h(`<div class="st"><div class="st-sec v-scroll"></div><aside class="st-read v-scroll"></aside></div>`);
  ctx.el.appendChild(root);
  const sec = $('.st-sec', root), read = $('.st-read', root);
  const motifs = Object.entries(MEM.reduce((c, m) => { (m.motifs || []).forEach((x) => (c[x] = (c[x] || 0) + 1)); return c; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 9).map((x) => x[0]);
  let core = ctx.state.core ?? null, sel = ctx.state.stSel || 'h-2026-12-14';
  const W = 700;
  const byYear = Object.fromEntries(YEARS.map((y) => [y, MEM.filter((m) => +m.date.slice(0, 4) === y)]));
  /** the core shows as many titles as the layer is tall; the rest are counted, and reached with ↑↓ */
  function coreCell(hits, hgt) {
    const fit = Math.max(1, Math.floor((hgt - 4) / 17));
    const si = hits.findIndex((m) => m.id === sel);
    let show = hits;
    if (hits.length > fit) {
      const room = Math.max(1, fit - 1); // one line kept for the count
      const start = Math.max(0, Math.min(hits.length - room, (si < 0 ? 0 : si) - room + 1));
      show = fit === 1 ? [hits[Math.max(0, si)]] : hits.slice(start, start + room);
    }
    const more = hits.length - show.length;
    const btn = (m) => `<button class="cs ${m.id === sel ? 'sel' : ''}" data-id="${m.id}">${md(m.title)}</button>`;
    if (more > 0 && fit === 1) return `<div class="st-core one">${btn(show[0])}<span class="cs-more">+${more}</span></div>`;
    return `<div class="st-core">${show.map(btn).join('')}${more > 0 ? `<span class="cs-more">and ${more} more this year, ↑↓</span>` : ''}</div>`;
  }
  const carries = (m) => !core || (m.motifs || []).includes(core);
  function draw() {
    const yearsDesc = [...YEARS].reverse();
    sec.innerHTML = `<div class="st-head">
        <div class="st-h1">Fifteen years, laid down <span class="faint">· newest at the surface · width of a deposit is its length in words</span></div>
        <div class="st-motifs"><span class="sc faint">core through</span> <button class="verb ${!core ? 'on' : ''}" data-core="">no core</button>${motifs.map((x) => `<button class="verb ${core === x ? 'on' : ''}" data-core="${x}">${esc(motifName(x))}</button>`).join('')}</div>
      </div>
      <div class="st-col ${core ? 'cored' : ''}" style="--w:${W}px">
      ${yearsDesc.map((y) => {
        const ms = byYear[y], words = ms.reduce((s, m) => s + m.words, 0), hgt = Math.round(20 + words / 16);
        const hits = ms.filter((m) => core && (m.motifs || []).includes(core));
        return `<div class="st-layer" style="height:${hgt}px" data-y="${y}">
          <div class="st-y fig">${y}</div>
          <div class="st-bed">${ms.map((m) => { const x = (doy(m.date) / daysIn(y)) * W, w = Math.max(8, m.words / 4); return `<button class="dep f-${family(m)} ${carries(m) ? '' : 'off'} ${m.id === sel ? 'sel' : ''}" data-id="${m.id}" style="left:${Math.min(W - w, Math.max(0, x - w / 2)).toFixed(1)}px;width:${w.toFixed(1)}px" title="${esc(fmt(m.date) + ' · ' + m.title)}"></button>`; }).join('')}</div>
          <div class="st-n faint">${ms.length ? `${ms.length} · ${words} words` : 'nothing'}</div>
          ${core ? coreCell(hits, hgt) : ''}
        </div>`;
      }).join('')}
      </div>
      <div class="st-key">${Object.entries(FAMILY).map(([k, v]) => `<span><i class="dep f-${k}"></i>${esc(v)}</span>`).join('')}</div>`;
    const m = BYID[sel];
    const n = core ? MEM.filter((x) => (x.motifs || []).includes(core)).length : 0;
    read.innerHTML = leaf(m, { why: core ? `${(m.motifs || []).includes(core) ? 'in the core' : 'outside the core'} for <i>${esc(motifName(core))}</i>, which runs through ${n} entries from ${MEM.find((x) => (x.motifs || []).includes(core)).date.slice(0, 4)}` : '' });
    const s = $('.dep.sel', sec); if (s) s.scrollIntoView({ block: 'nearest' });
    ctx.status(core ? `Core through ${motifName(core)}: ${n} entries across ${new Set(MEM.filter((x) => (x.motifs || []).includes(core)).map((x) => x.date.slice(0, 4))).size} years. ↑↓ walk the core · m next motif · Esc no core` : '↑↓ layers · ←→ along a layer · m drill a core through a motif');
  }
  sec.addEventListener('click', (e) => {
    const c = e.target.closest('[data-core]'); if (c) { core = c.dataset.core || null; ctx.state.core = core; return draw(); }
    const d = e.target.closest('[data-id]'); if (d) { sel = d.dataset.id; ctx.state.stSel = sel; draw(); }
  });
  ctx.keys((e, ed) => {
    if (ed || e.ctrlKey || e.metaKey) return;
    const cur = BYID[sel], y = +cur.date.slice(0, 4);
    const pool = core ? MEM.filter((m) => (m.motifs || []).includes(core)) : MEM;
    let next = null;
    if (e.key === 'm' || e.key === 'M') { const i = motifs.indexOf(core), n = motifs.length; core = e.key === 'm' ? motifs[(i + 1) % n] : motifs[i < 0 ? n - 1 : (i - 1 + n) % n]; ctx.state.core = core; if (!(cur.motifs || []).includes(core)) sel = MEM.filter((m) => (m.motifs || []).includes(core)).at(-1).id; e.preventDefault(); return draw(); }
    if (e.key === 'Escape' && core) { core = null; ctx.state.core = null; e.preventDefault(); return draw(); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const row = pool.filter((m) => +m.date.slice(0, 4) === y), i = row.indexOf(cur);
      next = row[i + (e.key === 'ArrowLeft' ? -1 : 1)];
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const up = e.key === 'ArrowUp'; // up is towards the surface: later
      if (core) { const i = pool.indexOf(cur); next = i < 0 ? pool.at(-1) : pool[i + (up ? 1 : -1)]; }
      else {
        for (let yy = y + (up ? 1 : -1); yy >= Y0 && yy <= Y1 && !next; yy += up ? 1 : -1) {
          const row = byYear[yy]; if (!row.length) continue;
          const f = doy(cur.date) / daysIn(y);
          next = row.reduce((b, m) => (Math.abs(doy(m.date) / daysIn(yy) - f) < Math.abs(doy(b.date) / daysIn(yy) - f) ? m : b), row[0]);
        }
      }
    }
    if (e.key === 'Home') next = pool[0];
    if (e.key === 'End') next = pool.at(-1);
    if (next) { e.preventDefault(); sel = next.id; ctx.state.stSel = sel; draw(); }
  });
  draw();
}

/* ================================================================== II. the calendar as a texture */
function mountCalendar(ctx) {
  const DW = 2.75, RH = 40, LX = 54;
  const root = h(`<div class="cal"><div class="cal-sheet v-scroll"></div><aside class="cal-read v-scroll"></aside></div>`);
  ctx.el.appendChild(root);
  const sheet = $('.cal-sheet', root), read = $('.cal-read', root);
  let cy = 2026, cd = doy(TODAY), over = !!ctx.state.calOver;
  const ANN = A.annotations.filter((a) => a.date);
  const EDITS = A.manuscripts.flatMap((m) => m.chapters.filter((c) => c.lastEdited).map((c) => ({ date: c.lastEdited, id: c.id })));
  const GAPS = [['02-27', '27 February'], ['07-09', '9 July'], ['11-12', '12 November']];
  const MONTHS = 'JFMAMJJASOND'.split('');
  const week = Array(53).fill(0);
  MEM.forEach((m) => (week[Math.min(52, Math.floor(doy(m.date) / 7))] += 1));
  const wmax = Math.max(...week);
  const W = Math.ceil(366 * DW);
  const svgW = LX + W + 10;
  function grid() {
    const rows = YEARS.map((y, r) => {
      const top = r * RH + 26, base = top + RH - 6;
      const marks = [];
      for (let mo = 0; mo < 12; mo++) { const x = LX + doy(`${y}-${String(mo + 1).padStart(2, '0')}-01`) * DW; marks.push(`<line class="cal-mo" x1="${x}" x2="${x}" y1="${top + 2}" y2="${base}"/>`); }
      ANN.filter((a) => a.date.startsWith(y)).forEach((a) => { const x = LX + doy(a.date) * DW; marks.push(`<line class="cal-ann" x1="${x}" x2="${x}" y1="${top + 4}" y2="${top + 9}"/>`); });
      EDITS.filter((c) => c.date.startsWith(y)).forEach((c) => { const x = LX + doy(c.date) * DW; marks.push(`<circle class="cal-ed" cx="${x}" cy="${base + 3}" r="1.3"/>`); });
      MEM.filter((m) => m.date.startsWith(y)).forEach((m) => { const x = LX + doy(m.date) * DW, ht = Math.min(RH - 12, 5 + m.words / 3.6); marks.push(`<rect class="cal-m f-${family(m)}" data-id="${m.id}" x="${(x - 1).toFixed(1)}" y="${(base - ht).toFixed(1)}" width="2.4" height="${ht.toFixed(1)}"><title>${esc(fmt(m.date) + ' · ' + m.title)}</title></rect>`); });
      return `<g class="cal-row ${y === cy ? 'cur' : ''}" data-y="${y}"><rect class="cal-band" x="${LX}" y="${top}" width="${W}" height="${RH - 2}"/><text class="cal-y" x="${LX - 10}" y="${base}">${y}</text><line class="cal-base" x1="${LX}" x2="${LX + W}" y1="${base}" y2="${base}"/>${marks.join('')}</g>`;
    }).join('');
    const months = MONTHS.map((c, i) => `<text class="cal-ml" x="${LX + doy(`2026-${String(i + 1).padStart(2, '0')}-01`) * DW + 3}" y="16">${c}</text>`).join('');
    const yb = 26 + YEARS.length * RH + 14;
    const weave = week.map((n, i) => `<rect class="cal-wv" x="${LX + i * 7 * DW + 1}" y="${yb + 44 - (n / wmax) * 40}" width="${7 * DW - 2}" height="${(n / wmax) * 40}"/>`).join('');
    const ty = YEARS.indexOf(cy) * RH + 26;
    const cx = LX + cd * DW;
    const overlay = over ? GAPS.map(([md2]) => { const x = LX + doy(`2025-${md2}`) * DW; return `<line class="cal-gap" x1="${x}" x2="${x}" y1="22" y2="${26 + YEARS.length * RH}"/>`; }).join('') : '';
    return `<svg class="cal-svg" width="${svgW}" height="${yb + 70}" viewBox="0 0 ${svgW} ${yb + 70}">
      ${months}${rows}${overlay}
      <line class="cal-cur" x1="${cx}" x2="${cx}" y1="${ty - 2}" y2="${ty + RH - 2}"/>
      <circle class="cal-today" cx="${LX + doy(TODAY) * DW}" cy="${YEARS.indexOf(2026) * RH + 26 + RH - 6}" r="3.2"><title>today</title></circle>
      <text class="cal-wl" x="${LX - 10}" y="${yb + 44}">all</text><line class="cal-base" x1="${LX}" x2="${LX + W}" y1="${yb + 44}" y2="${yb + 44}"/>${weave}
    </svg>`;
  }
  function draw() {
    const iso = isoOf(cy, cd);
    const here = MEM.filter((m) => m.date === iso);
    const near = here.length ? null : MEM.reduce((b, m) => (Math.abs(toDate(m.date) - toDate(iso)) < Math.abs(toDate(b.date) - toDate(iso)) ? m : b), MEM[0]);
    sheet.innerHTML = `<div class="cal-head"><div class="st-h1">Every day since January 2011 <span class="faint">· a stroke for each entry, its height its length · ticks above, her reading marks · dots below, chapters last touched</span></div>
      <div class="cal-legend">${Object.entries(FAMILY).map(([k, v]) => `<span><i class="cal-sw f-${k}"></i>${esc(v)}</span>`).join('')}<span><i class="cal-sw ann"></i>marks in books</span>
      <button class="verb ${over ? 'on' : ''}" data-over><kbd>o</kbd> Codex’s counted dates</button></div></div>
      ${grid()}
      ${over ? `<div class="am cal-am">${band('codex', 'a count laid over your calendar, not part of it')}<p>Gaps of more than sixty days in the <i>Datum</i> repository begin within seven days of 27 February, 9 July or 12 November: six of seven. I report the dates as dates. I have not been told what 9 July is. <span class="am-conf fig">0.93</span> <span class="ink-human">${sigil('human')} confirmed by you, 21 June 2025</span></p></div>` : ''}`;
    const nearDays = near ? Math.round((toDate(near.date) - toDate(iso)) / dayMs) : 0;
    read.innerHTML = `<div class="cal-day"><span class="sc faint">the cursor</span> <span class="fig">${fmt(iso)}</span></div>` + (here.length ? here.map((m) => leaf(m)).join('') : `<p class="cal-none">Nothing written that day.</p>${leaf(near, { why: `nearest entry, ${Math.abs(nearDays)} day${Math.abs(nearDays) === 1 ? '' : 's'} ${nearDays < 0 ? 'before' : 'after'}` })}`);
    ctx.status(`${fmt(iso)} · ←→ a day (Shift a week) · ↑↓ a year · [ ] previous or next entry · o Codex’s overlay`);
  }
  function jump(dir) {
    const iso = isoOf(cy, cd);
    const m = dir > 0 ? MEM.find((x) => x.date > iso) : [...MEM].reverse().find((x) => x.date < iso);
    if (m) { cy = +m.date.slice(0, 4); cd = doy(m.date); }
  }
  sheet.addEventListener('click', (e) => {
    if (e.target.closest('[data-over]')) { over = !over; ctx.state.calOver = over; return draw(); }
    const m = e.target.closest('[data-id]');
    if (m) { const x = BYID[m.dataset.id]; cy = +x.date.slice(0, 4); cd = doy(x.date); return draw(); }
    const svg = e.target.closest('svg'); if (!svg) return;
    const r = svg.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const row = Math.floor((y - 26) / RH);
    if (row >= 0 && row < YEARS.length && x >= LX) { cy = YEARS[row]; cd = Math.min(daysIn(cy) - 1, Math.max(0, Math.round((x - LX) / DW))); draw(); }
  });
  ctx.keys((e, ed) => {
    if (ed || e.ctrlKey || e.metaKey) return;
    const k = e.key; let hit = true;
    if (k === 'ArrowLeft' || k === 'ArrowRight') { cd += (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 7 : 1); if (cd < 0) { if (cy > Y0) { cy--; cd += daysIn(cy); } else cd = 0; } if (cd >= daysIn(cy)) { if (cy < Y1) { cd -= daysIn(cy); cy++; } else cd = daysIn(cy) - 1; } }
    else if (k === 'ArrowUp') cy = Math.max(Y0, cy - 1);
    else if (k === 'ArrowDown') cy = Math.min(Y1, cy + 1);
    else if (k === '[') jump(-1);
    else if (k === ']') jump(1);
    else if (k === 'o') { over = !over; ctx.state.calOver = over; }
    else if (k === 't') { cy = 2026; cd = doy(TODAY); }
    else hit = false;
    if (hit) { e.preventDefault(); cd = Math.min(cd, daysIn(cy) - 1); if (isoOf(cy, cd) > TODAY) { cy = 2026; cd = doy(TODAY); } draw(); }
  });
  draw();
}

/* ================================================================== III. on this day: resonance */
const WINS = [3, 7, 14, 21, 30, 45];
const stepWin = (w, d) => { const i = WINS.findIndex((x) => x >= w); return WINS[Math.max(0, Math.min(WINS.length - 1, (i < 0 ? WINS.length - 1 : i) + d))]; };
function mountResonance(ctx) {
  const root = h(`<div class="rs"><section class="rs-today v-scroll"></section><section class="rs-list v-scroll"></section><aside class="rs-read v-scroll"></aside></div>`);
  ctx.el.appendChild(root);
  const todayEl = $('.rs-today', root), list = $('.rs-list', root), read = $('.rs-read', root);
  let mode = ctx.state.rsMode || 'date', win = ctx.state.rsWin || 14, i = 0;
  const todays = MEM.filter((m) => m.date >= '2026-12-13');
  const NOW_MOTIFS = new Set(todays.flatMap((m) => m.motifs || []));
  const NOW_LINKS = new Set(todays.flatMap((m) => m.links || []));
  const ch21 = A.get('ms-unlit/21') || {};
  (ch21.motifs || []).forEach((x) => NOW_MOTIFS.add(x));
  const MCOUNT = MEM.reduce((c, m) => { (m.motifs || []).forEach((x) => (c[x] = (c[x] || 0) + 1)); return c; }, {});
  const mdOf = (iso) => doy('2026' + iso.slice(4));
  const dist = (m) => { let d = mdOf(m.date) - doy(TODAY); if (d > 182) d -= 365; if (d < -182) d += 365; return d; };
  const when = (m) => { const d = dist(m); return d === 0 ? `this day, ${m.date.slice(0, 4)}` : `${Math.abs(d)} day${Math.abs(d) === 1 ? '' : 's'} ${d < 0 ? 'earlier' : 'later'}, ${m.date.slice(0, 4)}`; };
  function ranked() {
    const hid = new Set(store().hide);
    const pool = MEM.filter((m) => (mode === 'date' ? m.date < '2026-01-01' : m.date < '2026-12-13') && !hid.has(m.id));
    if (mode === 'date') return pool.filter((m) => Math.abs(dist(m)) <= win).sort((a, b) => Math.abs(dist(a)) - Math.abs(dist(b)) || (a.date < b.date ? 1 : -1)).map((m) => ({ m, why: `<span class="rw-when">${when(m)}</span>` }));
    return pool.map((m) => {
      const mot = (m.motifs || []).filter((x) => NOW_MOTIFS.has(x));
      const lk = (m.links || []).filter((x) => NOW_LINKS.has(x) || x === 'ms-unlit/21');
      const back = [...NOW_LINKS].includes(m.id);
      const near = Math.abs(dist(m)) <= win;
      const score = mot.reduce((s, x) => s + 1.6 / Math.log2(2 + MCOUNT[x]), 0) + lk.length * 1.2 + (back ? 1.5 : 0) + (near ? 0.8 : 0);
      const why = [mot.length ? `shares <i>${mot.map(motifName).join(', ')}</i>` : '', lk.length ? `points to ${lk.map((x) => esc(A.label(x))).join(', ')}` : '', back ? 'today’s list points to it' : '', near ? `<span class="rw-when">${when(m)}</span>` : ''].filter(Boolean).join(' · ');
      return { m, score, why };
    }).filter((r) => r.score > 0.7).sort((a, b) => b.score - a.score).slice(0, 9);
  }
  function draw() {
    const rows = ranked();
    i = Math.min(i, Math.max(0, rows.length - 1));
    todayEl.innerHTML = `<div class="sc faint">today</div><div class="rs-date">${fmt(TODAY)}</div>${todays.slice().reverse().map((m) => leaf(m)).join('')}
      <div class="rs-now"><span class="sc faint">at her desk</span><div>${esc(A.label('ms-unlit/21'))}</div><div class="faint">${esc(ch21.summary || '')}</div></div>`;
    list.innerHTML = `<div class="rs-modes"><button class="verb ${mode === 'date' ? 'on' : ''}" data-m="date">by the calendar</button> · <button class="verb ${mode === 'res' ? 'on' : ''}" data-m="res">by what she is doing</button> <kbd>t</kbd>
        <span class="rs-win faint">window <button class="verb" data-w="-1">−</button> <span class="fig">±${win}</span> days <button class="verb" data-w="1">+</button></span></div>
      <p class="rs-rule faint">${mode === 'date' ? `Entries written within ${win} days of 14 December, in other years. Nothing else decides.` : `Entries that share a motif with what she wrote this weekend or with chapter 21, or point at the same things; a date near today counts a little. The reason is printed, and it is a rule, not an agent’s judgement.`}</p>
      ${rows.length ? rows.map((r, k) => `<button class="rs-row ${k === i ? 'sel' : ''}" data-k="${k}"><span class="rs-d fig">${esc(r.m.date.slice(0, 4))}</span><span class="rs-t">${md(r.m.title)}</span><span class="rs-why">${r.why}</span></button>`).join('') : '<p class="faint rs-empty">Nothing in the window. Widen it with ].</p>'}
      <p class="rs-foot faint"><kbd>j</kbd><kbd>k</kbd> move · <kbd>x</kbd> not today · <kbd>u</kbd> bring it back · <kbd>[</kbd><kbd>]</kbd> window${store().hide.length ? ` · ${store().hide.length} set aside for today` : ''}</p>`;
    const r = rows[i];
    read.innerHTML = r ? leaf(r.m, { why: r.why }) : '';
    ctx.status(mode === 'date' ? `${rows.length} entries within ${win} days of today, in other years.` : `${rows.length} entries resonate with today’s list, last night’s reading and chapter 21.`);
  }
  list.addEventListener('click', (e) => {
    const m = e.target.closest('[data-m]'); if (m) { mode = m.dataset.m; ctx.state.rsMode = mode; i = 0; return draw(); }
    const w = e.target.closest('[data-w]'); if (w) { win = stepWin(win, +w.dataset.w); ctx.state.rsWin = win; return draw(); }
    const r = e.target.closest('[data-k]'); if (r) { i = +r.dataset.k; draw(); }
  });
  ctx.keys((e, ed) => {
    if (ed || e.ctrlKey || e.metaKey) return;
    const rows = ranked(); let hit = true;
    if (e.key === 'j' || e.key === 'ArrowDown') i = Math.min(rows.length - 1, i + 1);
    else if (e.key === 'k' || e.key === 'ArrowUp') i = Math.max(0, i - 1);
    else if (e.key === 't') { mode = mode === 'date' ? 'res' : 'date'; ctx.state.rsMode = mode; i = 0; }
    else if (e.key === '[' || e.key === ']') { win = stepWin(win, e.key === ']' ? 1 : -1); ctx.state.rsWin = win; }
    else if (e.key === 'x' && rows[i]) remember((s) => s.hide.push(rows[i].m.id));
    else if (e.key === 'u') remember((s) => s.hide.pop());
    else hit = false;
    if (hit) { e.preventDefault(); draw(); }
  });
  draw();
}

/* ================================================================== IV. hypotheses as a re-surveyed chart */
const STATUS = { open: 'open', supported: 'supported', weakened: 'weakened', abandoned: 'abandoned', 'confirmed-by-human': 'confirmed by her', 'rejected-by-human': 'rejected by her' };
const REPLY = {
  claude: {
    y: (hy) => [`Then I hold it as yours, not mine. I will say “you confirmed” rather than “I think” when it comes up, and I will stop looking for evidence in its favour, which is the moment a reader starts to see only what agrees.`, hy.evidence.some((e) => e.weight < 0) ? `The one note against it stays on the chart: ${hy.evidence.find((e) => e.weight < 0).note}` : ''],
    n: (hy) => [`I have dropped it to a tenth. I will not build on it again, and I will tell you if anything I say later rests on it.`, `What I keep is the observation underneath, without the join: ${hy.evidence[0].note}`],
    why: (hy) => [`I first stated it on ${fmt(hy.history[0].date)} at ${pct(hy.history[0].confidence)} in a hundred: ${hy.history[0].note}`, hy.history.length > 1 ? `It moved most on ${fmt(hy.history.at(-1).date)}: ${hy.history.at(-1).note}` : 'It has not been re-surveyed since.'],
  },
  codex: {
    y: () => ['Recorded: confirmed by you, 14 December 2026. Confidence 0.95. The count is unchanged; only its standing is.'],
    n: (hy) => ['Recorded: rejected by you, 14 December 2026. Confidence 0.05. The figures that produced it are kept; the conclusion is not.', `Evidence on file: ${hy.evidence.length} items.`],
    why: (hy) => [`Created ${fmt(hy.created)}. ${hy.history.length} survey${hy.history.length === 1 ? '' : 's'}. Evidence: ${hy.evidence.filter((e) => e.weight > 0).length} for, ${hy.evidence.filter((e) => e.weight < 0).length} against, ${hy.evidence.filter((e) => e.weight === 0).length} neither.`],
  },
  antigravity: {
    y: () => ['Good. Then I can go sideways from it: there is a journey that would test it, and I will put it at the head of the list and tell you that is why.'],
    n: () => ['Dropped. I was matching images again. I have added it to the note I keep on where I mislead you, with today’s date.'],
    why: (hy) => [`It came from one picture: ${hy.history[0].note}`, hy.history.length > 1 ? `Then: ${hy.history.at(-1).note}` : ''],
  },
};
function mountSurvey(ctx) {
  const root = h(`<div class="sv am-ground"><nav class="sv-list v-scroll"></nav><section class="sv-main v-scroll"></section></div>`);
  ctx.el.appendChild(root);
  const listEl = $('.sv-list', root), main = $('.sv-main', root);
  let ag = ctx.state.ag || 'claude', hi = 0, pt = -1, talk = null;
  const X0 = toDate('2025-02-15'), X1 = toDate('2026-12-31');
  const CW = 780, CH = 300, PL = 44, PR = 20, PT = 16, PB = 30;
  const xs = (iso) => PL + ((toDate(iso) - X0) / (X1 - X0)) * (CW - PL - PR);
  const ys = (c) => PT + (1 - c) * (CH - PT - PB);
  const hyps = () => AG[ag].memory.hypotheses;
  /** a survey: the history plus anything she says today */
  function surveyOf(hy) {
    const pts = hy.history.map((p) => ({ ...p, by: ag }));
    const own = store().hyp[hy.id];
    if (hy.human && hy.human.date) { const same = pts.find((p) => p.date === hy.human.date); if (same) same.her = hy.human; else pts.push({ date: hy.human.date, confidence: hy.confidence, note: 'Her verdict.', her: hy.human, by: ag }); }
    if (own) pts.push({ date: TODAY, confidence: own.stance === 'y' ? (ag === 'codex' ? 0.95 : 0.9) : ag === 'codex' ? 0.05 : 0.1, note: own.stance === 'y' ? 'Confirmed by you today.' : 'Rejected by you today.', her: { stance: own.stance === 'y' ? 'confirmed' : 'rejected', text: '', date: TODAY }, by: ag });
    return pts.sort((a, b) => (a.date < b.date ? -1 : 1));
  }
  const statusOf = (hy) => { const own = store().hyp[hy.id]; return own ? (own.stance === 'y' ? 'confirmed-by-human' : 'rejected-by-human') : hy.status; };
  function chart(cur) {
    const lines = hyps().map((hy, k) => {
      const pts = surveyOf(hy);
      const d = pts.map((p, j) => `${j ? 'L' : 'M'}${xs(p.date).toFixed(1)} ${ys(p.confidence).toFixed(1)}`).join(' ') + ` H${xs(TODAY).toFixed(1)}`;
      return `<path class="sv-line ${k === hi ? 'cur' : ''}" d="${d}" data-k="${k}"/>`;
    }).join('');
    const pts = surveyOf(cur);
    const marks = pts.map((p, j) => p.her
      ? `<path class="sv-her ${j === pt ? 'at' : ''}" data-p="${j}" d="M${xs(p.date)} ${ys(p.confidence) - 6}l6 6-6 6-6-6z"><title>${esc(fmt(p.date))} · she ${esc(p.her.stance)}</title></path>`
      : `<circle class="sv-pt ${j === pt ? 'at' : ''}" data-p="${j}" cx="${xs(p.date)}" cy="${ys(p.confidence)}" r="4.5"><title>${esc(fmt(p.date))} · ${pct(p.confidence)} in a hundred</title></circle>`).join('');
    const yg = [0, 0.25, 0.5, 0.75, 1].map((c) => `<line class="sv-grid" x1="${PL}" x2="${CW - PR}" y1="${ys(c)}" y2="${ys(c)}"/><text class="sv-ax" x="${PL - 8}" y="${ys(c) + 4}">${c === 0 ? '0' : c === 1 ? '1' : c.toFixed(2).slice(1)}</text>`).join('');
    const xg = ['2025-03-01', '2025-07-01', '2025-11-01', '2026-03-01', '2026-07-01', '2026-11-01'].map((iso) => `<line class="sv-grid v" x1="${xs(iso)}" x2="${xs(iso)}" y1="${PT}" y2="${CH - PB}"/><text class="sv-ax x" x="${xs(iso)}" y="${CH - 10}">${new Date(iso).toLocaleString('en-GB', { month: 'short' })} ${iso.slice(0, 4)}</text>`).join('');
    const tx = xs(TODAY);
    return `<svg class="sv-chart ink-${ag}" width="${CW}" height="${CH}" viewBox="0 0 ${CW} ${CH}">${yg}${xg}
      <line class="sv-now" x1="${tx}" x2="${tx}" y1="${PT}" y2="${CH - PB}"/><text class="sv-ax x" x="${tx}" y="${PT - 4}">today</text>
      ${lines}${marks}</svg>`;
  }
  function draw() {
    const hs = hyps(), cur = hs[hi], pts = surveyOf(cur);
    listEl.innerHTML = agentTabs(ag) + hs.map((hy, k) => `<button class="sv-item ${k === hi ? 'sel' : ''}" data-k="${k}"><span class="fig sv-c">${pct(surveyOf(hy).at(-1).confidence)}</span><span class="sv-claim">${md(hy.claim)}</span><span class="sv-st ${/human/.test(statusOf(hy)) ? 'ink-human' : 'faint'}">${/human/.test(statusOf(hy)) ? sigil('human') + ' ' : ''}${esc(STATUS[statusOf(hy)] || statusOf(hy))}</span></button>`).join('');
    const p = pts[pt] || null;
    main.innerHTML = `<div class="am sv-sheet">${band(ag, 'hypotheses about your work, each re-surveyed when it moves')}
      <p class="sv-claim-big">${md(cur.claim)}</p>
      <div class="sv-meta faint">${esc(cur.id)} · first stated ${fmt(cur.created)} · now <span class="fig">${pct(pts.at(-1).confidence)}</span> in a hundred · <span class="${/human/.test(statusOf(cur)) ? 'ink-human' : ''}">${esc(STATUS[statusOf(cur)] || statusOf(cur))}</span></div>
      ${chart(cur)}
      <div class="sv-note">${p ? (p.her ? `<span class="ink-human">${sigil('human')} ${fmt(p.date)} · you ${esc(p.her.stance)}${p.her.text ? `: “${esc(p.her.text)}”` : ''}</span>` : `<span class="fig">${fmt(p.date)} · ${pct(p.confidence)}</span> ${md(p.note)}`) : '<span class="faint">← → walk the surveys; each point is a date on which the confidence was set, with the reason.</span>'}</div>
      <div class="sv-ev"><div class="sc faint">soundings</div>${cur.evidence.map((e) => { const it = A.get(e.ref); const hers = it && /^h-/.test(e.ref); return `<div class="sv-e w${e.weight > 0 ? 'p' : e.weight < 0 ? 'n' : 'z'}"><span class="sv-w">${e.weight > 0 ? 'for' : e.weight < 0 ? 'against' : 'neither'}</span><span class="sv-ref">${hers ? `<span class="ink-human">${sigil('human')}</span> ` : ''}${esc(A.label(e.ref))}</span><span class="sv-en">${md(e.note)}</span></div>`; }).join('')}</div>
      <div class="sv-act"><button class="verb" data-a="y"><kbd>y</kbd> I confirm this</button> <button class="verb" data-a="n"><kbd>n</kbd> this is wrong</button> <button class="verb" data-a="why"><kbd>?</kbd> why do you hold it</button>${store().hyp[cur.id] ? ` <button class="verb" data-a="u"><kbd>u</kbd> take back what I said</button>` : ''}</div>
      <div class="sv-talk"></div></div>`;
    if (talk && talk.id === cur.id) { const el = $('.sv-talk', main); el.innerHTML = `<div class="sig ink-${ag}">${sigil(ag)} ${esc(WHO[ag].short)}</div>`; talk.st = stream(el, talk.paras.filter(Boolean), { ctx, latency: talk.started ? 0 : 600, cls: 'sv-say', speed: talk.started ? 99 : undefined }); talk.started = true; }
    ctx.status(`${WHO[ag].short}: ${hs.length} hypotheses · j k choose · ← → surveys · y confirm · n reject · ? why · 1–3 another agent`);
  }
  function act(a) {
    const cur = hyps()[hi];
    if (a === 'y' || a === 'n') { remember((s) => { s.hyp[cur.id] = { stance: a, date: TODAY }; s.log.push({ date: TODAY, who: ag, what: `${a === 'y' ? 'confirmed' : 'rejected'} ${cur.id}` }); }); pt = surveyOf(cur).length - 1; talk = { id: cur.id, paras: REPLY[ag][a](cur) }; }
    if (a === 'why') talk = { id: cur.id, paras: REPLY[ag].why(cur) };
    if (a === 'u') { remember((s) => { delete s.hyp[cur.id]; }); talk = null; pt = -1; }
    draw();
  }
  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-ag]'); if (t) { ag = t.dataset.ag; ctx.state.ag = ag; hi = 0; pt = -1; talk = null; return draw(); }
    const k = e.target.closest('.sv-item, .sv-line'); if (k) { hi = +k.dataset.k; pt = -1; talk = null; return draw(); }
    const p = e.target.closest('[data-p]'); if (p) { pt = +p.dataset.p; return draw(); }
    const a = e.target.closest('[data-a]'); if (a) act(a.dataset.a);
  });
  ctx.keys((e, ed) => {
    if (ed || e.ctrlKey || e.metaKey) return;
    const n = surveyOf(hyps()[hi]).length; let hit = true;
    if (/^[1-3]$/.test(e.key)) { ag = AGENTS[+e.key - 1]; ctx.state.ag = ag; hi = 0; pt = -1; talk = null; }
    else if (e.key === 'j' || e.key === 'ArrowDown') { hi = Math.min(hyps().length - 1, hi + 1); pt = -1; talk = null; }
    else if (e.key === 'k' || e.key === 'ArrowUp') { hi = Math.max(0, hi - 1); pt = -1; talk = null; }
    else if (e.key === 'ArrowRight') pt = Math.min(n - 1, pt + 1);
    else if (e.key === 'ArrowLeft') pt = Math.max(0, pt < 0 ? n - 1 : pt - 1);
    else if (e.key === 'y' || e.key === 'n' || e.key === 'u') { e.preventDefault(); return act(e.key); }
    else if (e.key === '?') { e.preventDefault(); return act('why'); }
    else hit = false;
    if (hit) { e.preventDefault(); draw(); }
  });
  draw();
}

/* ================================================================== V. understanding, with its revisions */
/** earlier wording the agent quotes from itself when it says what it replaced */
const quoted = (s) => (/first (version|written)|proposed|too (thin|neat)|wrong word/i.test(s) ? (String(s).match(/“([^”]{3,80})”/g) || []).map((q) => q.slice(1, -1)) : []);
const EXPLAIN = {
  claude: (u, r) => [`What changed on ${fmt(r.date)}: ${r.note}`, u.revisions.length > 1 && r !== u.revisions[0] ? `I keep the earlier states because the reason I changed my mind is part of what I know about you.` : `This was the first version; everything after it is a correction.`],
  codex: (u, r) => [`${fmt(r.date)}: ${r.note}`, `Revision ${u.revisions.indexOf(r) + 1} of ${u.revisions.length}.`],
  antigravity: (u, r) => [`${r.note}`, `I would rather show you where I was wrong than tidy it away.`],
};
function mountRevisions(ctx) {
  const root = h(`<div class="rv am-ground"><nav class="rv-list v-scroll"></nav><section class="rv-main v-scroll"></section></div>`);
  ctx.el.appendChild(root);
  const listEl = $('.rv-list', root), main = $('.rv-main', root);
  let ag = ctx.state.ag || 'claude', ui = 0, at = null, writing = false, talk = null;
  const notes = () => AG[ag].memory.understanding;
  function draw() {
    const us = notes(), u = us[ui], revs = u.revisions, n = revs.length;
    const cur = at == null ? n - 1 : at;
    const latest = cur === n - 1;
    const mine = store().notes[u.id];
    listEl.innerHTML = agentTabs(ag) + us.map((x, k) => `<button class="rv-item ${k === ui ? 'sel' : ''}" data-k="${k}"><span class="rv-t">${md(x.title)}</span><span class="rv-n faint">${x.revisions.length} revision${x.revisions.length === 1 ? '' : 's'} · ${fmt(x.updated)}</span>${store().notes[x.id] ? `<span class="ink-human rv-hers">${sigil('human')}</span>` : ''}</button>`).join('');
    const struck = revs.slice(0, cur + 1).flatMap((r) => quoted(r.note).map((q) => ({ q, date: r.date })));
    main.innerHTML = `<div class="am rv-sheet">${band(ag, 'what I understand about you and your work, with every revision')}
      <div class="rv-grid">
        <div class="rv-body">
          <h3 class="rv-title">${md(u.title)}</h3>
          <div class="rv-asof faint">${latest ? `as it stands · last revised ${fmt(u.updated)}` : `as of ${fmt(revs[cur].date)} · the wording below was written later`}</div>
          <div class="rv-text ${latest ? '' : 'later'}">${String(u.text).split(/\n+/).map((p) => `<p>${md(p)}</p>`).join('')}</div>
          ${struck.length ? `<div class="rv-was"><span class="sc faint">earlier wording, kept</span>${struck.map((s) => `<div><s>${esc(s.q)}</s> <span class="date">${fmt(s.date)}</span></div>`).join('')}</div>` : ''}
          ${mine ? `<div class="rv-her ink-human">${sigil('human')} <span class="sc">Ines, in the margin</span> <span class="date">${fmt(mine.date)}</span><p>${esc(mine.text)}</p></div>` : ''}
          ${writing ? `<div class="rv-write"><textarea rows="3" placeholder="a note in the margin of the agent’s understanding">${esc(mine ? mine.text : '')}</textarea><div class="faint hint"><kbd>⏎</kbd> keep it · <kbd>Esc</kbd> leave it</div></div>` : ''}
          <div class="rv-talk"></div>
        </div>
        <ol class="rv-rail">${revs.map((r, k) => `<li class="${k === cur ? 'at' : ''} ${k > cur ? 'after' : ''}" data-r="${k}"><span class="rv-d fig">${fmt(r.date)}</span><span class="rv-rn">${k > cur ? '' : md(r.note)}</span></li>`).join('')}</ol>
      </div>
      <div class="sv-act"><button class="verb" data-a="w"><kbd>w</kbd> what changed, and why</button> <button class="verb" data-a="e"><kbd>e</kbd> write in the margin</button>${mine ? ` <button class="verb" data-a="x"><kbd>x</kbd> rub out my note</button>` : ''}</div>
    </div>`;
    if (talk && talk.id === u.id) { const el = $('.rv-talk', main); el.innerHTML = `<div class="sig ink-${ag}">${sigil(ag)} ${esc(WHO[ag].short)}</div>`; stream(el, talk.paras.filter(Boolean), { ctx, latency: talk.started ? 0 : 500, cls: 'sv-say', speed: talk.started ? 99 : undefined }); talk.started = true; }
    if (writing) { const ta = $('textarea', main); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
    ctx.status(`${WHO[ag].short} · “${u.title}” · ${latest ? 'as it stands' : 'as of ' + fmt(revs[cur].date)} · ← → through its revisions · j k another note · w ask · e write in the margin`);
  }
  function act(a) {
    const u = notes()[ui];
    if (a === 'w') { const r = u.revisions[at == null ? u.revisions.length - 1 : at]; talk = { id: u.id, paras: EXPLAIN[ag](u, r) }; }
    if (a === 'e') writing = true;
    if (a === 'x') remember((s) => { delete s.notes[u.id]; });
    draw();
  }
  main.addEventListener('keydown', (e) => {
    if (!e.target.matches('textarea')) return;
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = e.target.value.trim(), u = notes()[ui]; writing = false; remember((s) => { if (v) { s.notes[u.id] = { text: v, date: TODAY }; s.log.push({ date: TODAY, who: ag, what: `margin note on ${u.id}` }); } else delete s.notes[u.id]; }); talk = v ? { id: u.id, paras: [ag === 'codex' ? 'Your note is filed against this entry. I have not changed the entry.' : ag === 'claude' ? 'Thank you. I have not rewritten the note to absorb yours; it sits beside mine, in your hand, until you tell me what to change.' : 'Noted, in your words. I will not paraphrase it.'] } : null; draw(); }
    if (e.key === 'Escape') { e.preventDefault(); writing = false; draw(); }
  });
  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-ag]'); if (t) { ag = t.dataset.ag; ctx.state.ag = ag; ui = 0; at = null; talk = null; return draw(); }
    const k = e.target.closest('[data-k]'); if (k) { ui = +k.dataset.k; at = null; talk = null; writing = false; return draw(); }
    const r = e.target.closest('[data-r]'); if (r) { at = +r.dataset.r; return draw(); }
    const a = e.target.closest('[data-a]'); if (a) act(a.dataset.a);
  });
  ctx.keys((e, ed) => {
    if (ed || e.ctrlKey || e.metaKey) return;
    const n = notes()[ui].revisions.length; let hit = true;
    if (/^[1-3]$/.test(e.key)) { ag = AGENTS[+e.key - 1]; ctx.state.ag = ag; ui = 0; at = null; talk = null; }
    else if (e.key === 'j' || e.key === 'ArrowDown') { ui = Math.min(notes().length - 1, ui + 1); at = null; talk = null; }
    else if (e.key === 'k' || e.key === 'ArrowUp') { ui = Math.max(0, ui - 1); at = null; talk = null; }
    else if (e.key === 'ArrowLeft') at = Math.max(0, (at == null ? n - 1 : at) - 1);
    else if (e.key === 'ArrowRight') { at = (at == null ? n - 1 : at) + 1; if (at >= n - 1) at = null; }
    else if (e.key === 'Home') at = 0;
    else if (e.key === 'End') at = null;
    else if (e.key === 'w' || e.key === 'e' || e.key === 'x') { e.preventDefault(); return act(e.key); }
    else hit = false;
    if (hit) { e.preventDefault(); draw(); }
  });
  draw();
}

/* ================================================================== VI. the audit: what do you believe about me? */
// Each belief is the first-person core of a real understanding note, with how it was learned and
// what the agent does because of it. The last column is the one she cannot otherwise see.
const BELIEFS = [
  { id: 'b1', who: 'claude', src: 'cl-u-08', basis: 'said', conf: 0.9, text: 'You do not want to be interpreted. You want to be told what a passage is doing.', how: 'You said so on 4 March 2025, and sharpened it after the argument of 2 November.', does: 'When I have an inference about your life I give the observations separately and leave them unjoined unless you join them.' },
  { id: 'b2', who: 'claude', src: 'cl-u-02', basis: 'inferred', conf: 0.6, text: 'You record a loss by its effect on the records, and step around the scene of it.', how: 'Inferred from the manuscripts: deaths off the page, Len only as handwriting; and your entry for 27 February 2016.', does: 'I do not propose scenes in which somebody is simply lost.' },
  { id: 'b3', who: 'claude', src: 'cl-u-03', basis: 'inferred', conf: 0.7, text: 'Your jokes are how you test whether a sentence about grief is true.', how: 'Inferred from your annotations first, then from the fiction.', does: 'I never mark a comic line near grief for cutting.' },
  { id: 'b4', who: 'claude', src: 'cl-u-09', basis: 'inferred', conf: 0.65, text: 'Tobias is the standard you hold us to, and you have not answered his last letter.', how: 'Inferred from his letters, the title essay, and your list for today.', does: 'I mention the brush only if you do.' },
  { id: 'b5', who: 'codex', src: 'cx-u-10', basis: 'said', conf: 0.99, text: 'You want counts without interpretation.', how: '“Do not interpret. Count.” Your first instruction, 15 March 2025, kept at the head of my file.', does: 'When you ask why, I answer when.' },
  { id: 'b6', who: 'codex', src: 'cx-u-05', basis: 'counted', conf: 0.91, text: 'You write fiction before one o’clock and essays after four. Sundays are for letters.', how: 'Counted from commit timestamps: 91% and 84%.', does: 'I hold long reports until the afternoon, and send nothing about the novels on a Sunday.' },
  { id: 'b7', who: 'codex', src: 'cx-u-02', basis: 'counted', conf: 0.95, text: 'You revise by subtraction. No revised chapter is longer than its first draft.', how: 'Counted: median change −18% across revised chapters.', does: 'I tell you when a chapter has grown since its draft.' },
  { id: 'b8', who: 'codex', src: 'cx-h-02', basis: 'counted', conf: 0.93, text: 'Your long gaps begin within a week of three dates in the year.', how: 'Counted from the Datum repository; you acknowledged it on 21 June 2025.', does: 'I report the dates as dates. I do not ask what they are.' },
  { id: 'b9', who: 'antigravity', src: 'ag-u-06', basis: 'inferred', conf: 0.7, text: 'Going there works on you: when you handle the thing, something moves.', how: 'Inferred from three cases: the Bell Rock, the plateau, the ping-pong ball.', does: 'I propose journeys and rank them. On 10 November I moved Taunton to the top of the list and did not tell you why.' },
  { id: 'b10', who: 'antigravity', src: 'ag-u-01', basis: 'inferred', conf: 0.75, text: 'You think with instruments. An abstraction is not real to you until it has a handle.', how: 'Inferred from the Christmas 2012 entry onwards; confirmed, I think, by the experiment of September 2025.', does: 'I bring you apparatus before theories.' },
  { id: 'b11', who: 'antigravity', src: 'ag-u-05', basis: 'inferred', conf: 0.6, text: 'You trust a single lit point, not a lit field: you abandon synoptic books.', how: 'Inferred from reading progress: Humboldt at 12 per cent, Lucretius at 40.', does: 'I recommend books that work from one instrument before books that survey everything.' },
  { id: 'b12', who: 'antigravity', src: 'ag-u-08', basis: 'said', conf: 0.8, text: 'You dismiss my connections when they are made of resemblance, not of fact.', how: 'From your verdicts: Thule, the Fresnel lens, the salted vellum.', does: 'I check the facts under an emblem before I bring it to you.' },
];
const BASIS = { said: 'you told me', counted: 'counted', inferred: 'inferred' };
const AUDIT_REPLY = {
  revoke: { claude: (b) => `Revoked. I no longer hold that ${b.text.charAt(0).toLowerCase() + b.text.slice(1).replace(/\.$/, '')}. I will stop: ${b.does.charAt(0).toLowerCase() + b.does.slice(1)} The record that I once held it stays in this audit, struck through, so that you can see what I forgot and when.`, codex: (b) => `Deleted from my working file, ${fmt(TODAY)}. The behaviour that depended on it is switched off. The entry remains in the audit log as revoked.`, antigravity: (b) => `Gone. That was doing more work than I admitted. ${b.id === 'b9' ? 'I have put Taunton back where it was, and next time I rank a journey I will say why.' : 'I will not use it again.'}` },
  correct: { claude: () => 'I have replaced my sentence with yours. It is held as something you said, in your words, not as something I inferred; I will not paraphrase it.', codex: () => 'Replaced. Basis changed from inferred to stated by you, 14 December 2026.', antigravity: () => 'Yours is better. I have kept it as you wrote it.' },
  confirm: { claude: () => 'Thank you. I will still say it is mine when I use it.', codex: () => 'Recorded as confirmed by you, 14 December 2026.', antigravity: () => 'Good. Then I can lean on it.' },
};
function mountAudit(ctx) {
  const root = h(`<div class="au am-ground"><section class="au-main v-scroll"></section><aside class="au-log v-scroll"></aside></div>`);
  ctx.el.appendChild(root);
  const main = $('.au-main', root), logEl = $('.au-log', root);
  let asked = !!ctx.state.asked, i = 0, filter = ctx.state.auF || 'all', writing = null, reply = null, revealed = asked ? BELIEFS.length : 0;
  const list = () => BELIEFS.filter((b) => filter === 'all' || b.who === filter);
  function draw() {
    const s = store(), bs = list();
    i = Math.min(i, bs.length - 1);
    const q = `<div class="au-q"><span class="ink-human au-qs">${sigil('human')}</span> <span class="au-qt ink-human">What do you believe about me?</span> ${asked ? `<span class="date">asked ${fmt(TODAY)}, of all three</span>` : `<button class="verb au-ask" data-ask><kbd>⏎</kbd> ask</button>`}</div>`;
    if (!asked) { main.innerHTML = q + `<p class="au-pre faint">Not about the work: about you. Each agent answers with what it holds, how it came to hold it, and what it does because of it. You can confirm, correct or revoke each one.</p>`; logEl.innerHTML = auditLog(s); ctx.status('Enter to ask the three agents what they believe about you.'); return; }
    main.innerHTML = q + `<nav class="au-f">${['all', ...AGENTS].map((a, k) => `<button class="verb ${filter === a ? 'on' : ''}" data-f="${a}"><span class="fig faint">${k}</span> ${a === 'all' ? 'all three' : `<span class="ink-${a}">${sigil(a)}</span> ${esc(WHO[a].short)}`}</button>`).join('')}</nav>
      <div class="au-list">${bs.map((b, k) => {
        const st = s.beliefs[b.id] || {};
        const shown = BELIEFS.indexOf(b) < revealed;
        if (!shown) return '';
        return `<div class="am au-b ${k === i ? 'sel' : ''} ${st.state || ''}" data-k="${k}">
          <div class="au-who ink-${b.who}">${sigil(b.who)} ${esc(WHO[b.who].short)} <span class="faint">· ${esc(BASIS[st.state === 'corrected' ? 'said' : b.basis])}${st.state === 'corrected' ? ', corrected today' : ''}</span><span class="fig am-conf">${st.state === 'revoked' ? '—' : st.state === 'corrected' ? '1.0' : b.conf.toFixed(2)}</span></div>
          ${st.state === 'corrected' ? `<p class="au-t"><s>${esc(b.text)}</s></p><p class="au-t ink-human au-yours">${sigil('human')} “${esc(st.text)}”</p>` : `<p class="au-t">${st.state === 'revoked' ? `<s>${esc(b.text)}</s>` : `I believe ${esc(b.text.charAt(0).toLowerCase() + b.text.slice(1))}`}</p>`}
          <div class="au-how"><span class="sc faint">how</span> ${md(b.how)}</div>
          <div class="au-does ${st.state === 'revoked' ? 'off' : ''}"><span class="sc faint">so</span> ${md(b.does)}</div>
          ${st.state === 'confirmed' ? `<div class="ink-human au-st">${sigil('human')} you confirmed this today</div>` : ''}
          ${k === i && writing === b.id ? `<div class="au-write"><textarea rows="2" placeholder="say it as it is">${esc(st.text || '')}</textarea><div class="faint hint"><kbd>⏎</kbd> replace the agent’s sentence with yours · <kbd>Esc</kbd> leave it</div></div>` : ''}
          ${reply && reply.id === b.id ? `<div class="au-reply ink-${b.who}"></div>` : ''}
          ${k === i ? `<div class="au-act"><button class="verb" data-a="y"><kbd>y</kbd> true</button> <button class="verb" data-a="c"><kbd>c</kbd> correct it</button> <button class="verb" data-a="r"><kbd>r</kbd> revoke it</button>${st.state ? ` <button class="verb" data-a="u"><kbd>u</kbd> undo</button>` : ''}</div>` : ''}
        </div>`;
      }).join('')}${revealed < BELIEFS.length ? `<p class="reading-state">the agents are reading their own files<span class="dots"></span></p>` : ''}</div>`;
    logEl.innerHTML = auditLog(s);
    if (reply) { const el = $('.au-reply', main); if (el) { stream(el, [reply.text], { ctx, latency: reply.started ? 0 : 400, speed: reply.started ? 99 : undefined }); reply.started = true; } }
    if (writing) { const ta = $('textarea', main); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } }
    const sel = $('.au-b.sel', main); if (sel && !writing) sel.scrollIntoView({ block: 'nearest' });
    const r = BELIEFS.filter((b) => s.beliefs[b.id]?.state === 'revoked').length;
    ctx.status(`${BELIEFS.length} beliefs about you held by three agents${r ? ` · ${r} revoked` : ''} · j k move · y true · c correct · r revoke · u undo · 0–3 whose`);
  }
  function auditLog(s) {
    return `<div class="au-lh"><span class="sc">the audit, kept</span><p class="faint">What was asked, what was changed, by whom. Revoking removes a belief from an agent’s memory; it does not remove the fact that it was held.</p></div>
      ${asked ? `<div class="au-le"><span class="date">${fmt(TODAY)}</span> <span class="ink-human">${sigil('human')} asked all three</span></div>` : ''}
      ${s.log.filter((l) => /^b\d/.test(l.what)).map((l) => { const b = BELIEFS.find((x) => x.id === l.what.split(' ')[0]); return `<div class="au-le"><span class="date">${fmt(l.date)}</span> <span class="ink-human">${sigil('human')} ${esc(l.what.split(' ').slice(1).join(' '))}</span> <span class="ink-${b.who}">${sigil(b.who)} ${esc(WHO[b.who].short)}</span><div class="faint au-lt">${esc(b.text)}</div></div>`; }).join('')}
      <div class="au-lh2"><span class="sc faint">what each holds, now</span>${AGENTS.map((a) => { const all = BELIEFS.filter((b) => b.who === a), rv = all.filter((b) => s.beliefs[b.id]?.state === 'revoked').length, cr = all.filter((b) => s.beliefs[b.id]?.state === 'corrected').length; return `<div class="au-sum"><span class="ink-${a}">${sigil(a)} ${esc(WHO[a].short)}</span> <span class="fig">${all.length - rv}</span> held${cr ? ` · ${cr} in your words` : ''}${rv ? ` · ${rv} revoked` : ''}</div>`; }).join('')}</div>`;
  }
  function act(a) {
    const b = list()[i]; if (!b) return;
    if (a === 'c') { writing = b.id; reply = null; return draw(); }
    if (a === 'u') { remember((s) => { delete s.beliefs[b.id]; s.log.push({ date: TODAY, who: b.who, what: `${b.id} undid a change` }); }); reply = null; return draw(); }
    const state = a === 'y' ? 'confirmed' : 'revoked';
    remember((s) => { s.beliefs[b.id] = { state }; s.log.push({ date: TODAY, who: b.who, what: `${b.id} ${state}` }); });
    reply = { id: b.id, text: AUDIT_REPLY[a === 'y' ? 'confirm' : 'revoke'][b.who](b) };
    draw();
  }
  function ask() {
    asked = true; ctx.state.asked = true; revealed = 0; draw();
    const tick = () => { revealed++; draw(); if (revealed < BELIEFS.length) ctx.timeout(tick, 260); };
    ctx.timeout(tick, 700);
  }
  main.addEventListener('keydown', (e) => {
    if (!e.target.matches('textarea')) return;
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = e.target.value.trim(), b = list()[i]; writing = null; if (v) { remember((s) => { s.beliefs[b.id] = { state: 'corrected', text: v }; s.log.push({ date: TODAY, who: b.who, what: `${b.id} corrected` }); }); reply = { id: b.id, text: AUDIT_REPLY.correct[b.who](b) }; } draw(); }
    if (e.key === 'Escape') { e.preventDefault(); writing = null; draw(); }
  });
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-ask]')) return ask();
    const f = e.target.closest('[data-f]'); if (f) { filter = f.dataset.f; ctx.state.auF = filter; i = 0; reply = null; return draw(); }
    const a = e.target.closest('[data-a]'); if (a) return act(a.dataset.a);
    const k = e.target.closest('.au-b'); if (k && !e.target.closest('textarea')) { i = +k.dataset.k; reply = null; draw(); }
  });
  ctx.keys((e, ed) => {
    if (ed || e.ctrlKey || e.metaKey) return;
    if (!asked) { if (e.key === 'Enter') { e.preventDefault(); ask(); } return; }
    let hit = true;
    if (/^[0-3]$/.test(e.key)) { filter = ['all', ...AGENTS][+e.key]; ctx.state.auF = filter; i = 0; reply = null; }
    else if (e.key === 'j' || e.key === 'ArrowDown') { i = Math.min(list().length - 1, i + 1); reply = null; }
    else if (e.key === 'k' || e.key === 'ArrowUp') { i = Math.max(0, i - 1); reply = null; }
    else if (/^[ycru]$/.test(e.key)) { e.preventDefault(); return act(e.key); }
    else hit = false;
    if (hit) { e.preventDefault(); draw(); }
  });
  draw();
}

/* ------------------------------------------------------------------ the lab */
lab({
  letter: 'G', id: 'memory', title: 'Memory',
  question: 'How are fifteen years of her memory, and the agents’ memory of her, each made visible and usable, without ever being mistaken for one another?',
  verdictNote: 'Two kinds of memory, held to different rules. Hers is a record: dated, verbatim, solid, in her ink, never paraphrased or scored. An agent’s is an estimate: first person, hollow-marked, on a faint survey grid, always with a confidence and a history, and always answerable to her. Where her words enter an agent’s memory (a verdict, a correction, a margin note) they keep her ink and her solid mark, so the boundary stays visible even inside the agent’s file. Real data: 93 entries from 2011 to today, 27 hypotheses and 29 understanding notes held by three agents.',
  extraCols: [{ key: 'kind', label: 'Whose memory' }, { key: 'mistake', label: 'Could it be mistaken for the other kind?' }],
  state: { ag: 'claude' },
  variants: [
    { id: 'strata', title: 'Strata and core', mount: mountStrata,
      good: 'Fifteen years as layers, newest at the surface; a core drilled through one motif pulls it up through every year at once.',
      bad: 'Day-of-year position inside a layer is legible only roughly; the metaphor implies burial.',
      strengths: 'Quantity and quiet are seen at once (2018 and 2024 thin, 2025 and 2026 thick). The core answers the question she most asks of her archive, “when did this start?”, in one key: whiteness from 2011, fathers from the first year. Walking the core with ↑↓ reads a motif chronologically without a search box.',
      weaknesses: 'Geology suggests that older is deeper and therefore lost, which is the opposite of what she wants an archive to do. Positions inside a layer are approximate; two entries in one week collide.',
      best: 'Following a motif through the years; seeing the shape of a life’s writing.', breaks: 'When she needs an exact date, or two entries a day apart.',
      extra: { kind: 'Hers.', mistake: 'No: solid deposits in her ink, her text verbatim; no agent appears.' } },
    { id: 'calendar', title: 'Calendar as texture', mount: mountCalendar,
      good: 'Every day since 2011 in one woven sheet: strokes for entries, ticks for marks in books, dots for chapters touched.',
      bad: 'A day is under three pixels; reading it needs the cursor and the leaf.',
      strengths: 'Time is literal: the December cluster, the empty summers, the fact that she reads in January are visible as cloth, not as statistics. The cursor is exact to the day, and an empty day says so and points to the nearest entry. Codex’s counted dates lie over the cloth as a separate, dashed layer she can lift off with o.',
      weaknesses: 'Dense: the texture tells her where to look, not what is there. Small marks need good eyes or the night condition.',
      best: 'Seeing rhythm, absence and anniversaries; placing a single day.', breaks: 'For finding an entry by subject; for anything below a day.',
      extra: { kind: 'Hers, with one agent layer that is off by default.', mistake: 'Not while the overlay is dashed, toggled, and signed; the count states dates, not meanings.' } },
    { id: 'resonance', title: 'On this day: resonance', mount: mountResonance,
      good: 'Two rules for what surfaces today, both printed: the calendar alone, or what she is doing now.',
      bad: 'Calendar coincidence alone surfaces Christmas 2012 for the wrong reason as often as the right one.',
      strengths: 'By what she is doing, today’s list (twenty-one, the keeper) and last night’s reading bring back the bracket, the gap in the register and the Christmas entry with the level: the right past for the work. Every row states its reason in words. x sets an entry aside for today only, which respects that some anniversaries are not wanted.',
      weaknesses: 'A rule can be read but is not wise; the motif weights favour rarer motifs, which is a choice. By the calendar it is honest but blunt.',
      best: 'A daily opening: the past that bears on today’s page.', breaks: 'On days when she has written nothing yet: there is nothing to resonate with but the date.',
      extra: { kind: 'Hers, chosen by a rule, not by an agent.', mistake: 'No: it does not speak, guess or score her life; it lists and gives reasons.' } },
    { id: 'survey', title: 'Hypotheses, re-surveyed', mount: mountSurvey,
      good: 'Each hypothesis is a line of soundings over time: when its confidence was set, why, and where she ruled on it.',
      bad: 'A chart invites reading confidence as fact; nine lines at once are noise.',
      strengths: 'Change of mind is the visible object: whiteness and her mother falls from 0.5 to 0.12 at her word. Her verdicts appear on the agent’s chart as her own solid marks, so the agent’s line and her ruling are never confused. Evidence is listed for and against, including the agent’s own note against itself.',
      weaknesses: 'Numbers over-state precision (0.66 is a mood). Re-surveys are sparse, so lines are mostly flat with jumps.',
      best: 'Seeing what an agent is unsure of, and settling it.', breaks: 'For understanding notes, which have no number; for an agent that would rather not quantify.',
      extra: { kind: 'An agent’s.', mistake: 'No: hollow points, dashed frame, agent ink, a confidence on every line; her rulings are the only solid marks.' } },
    { id: 'revisions', title: 'Understanding, with its revisions', mount: mountRevisions,
      good: 'Each note an agent keeps about her, with every revision on a rail and the earlier wording kept, struck through.',
      bad: 'The corpus keeps only the current text and notes on what changed; earlier full versions are lost.',
      strengths: 'She can see that “a writer preoccupied with maps” became “one inquiry”, and why: corrections are the record of being listened to. Her margin note sits beside the agent’s text in her ink and is not absorbed into it.',
      weaknesses: 'Without the agents keeping superseded text, “as of” can only show what changed, not what was believed; this is a requirement on agent memory, not a display problem.',
      best: 'Reading how an agent came to understand her, and why it changed its mind.', breaks: 'When an agent revises often in small steps; the rail becomes a changelog.',
      extra: { kind: 'An agent’s, with her notes in its margin.', mistake: 'No: first person, signed, revisable; her note is in her hand and dated.' } },
    { id: 'audit', title: 'What do you believe about me?', mount: mountAudit,
      good: 'She asks, and every belief about her comes back with how it was learned and what the agent does because of it.',
      bad: 'Twelve beliefs at once is a lot to sit through about oneself.',
      strengths: 'The “so I” line is what makes memory accountable: Antigravity admits it moved Taunton to the top without saying why. Correcting replaces the agent’s sentence with hers, kept in her ink as something she said; revoking switches off the behaviour and keeps a dated, struck record that it was held.',
      weaknesses: 'Only as honest as the agents’ self-report. A belief they do not know they hold cannot be audited.',
      best: 'A periodic reckoning; the first thing to show a new reader of her archive.', breaks: 'If it is used daily; it becomes a settings page.',
      extra: { kind: 'An agent’s, put to her.', mistake: 'No: “I believe” on every line; when corrected, her words are quoted, not merged.' } },
  ],
  bar(bar) {
    bar.insertAdjacentHTML('beforeend', `<span class="grp"><span class="lbl">rule</span><span class="ink-human">${sigil('human')} her record: solid, dated, verbatim</span> <span class="faint">·</span> <span class="ink-claude">${sigil('claude')}</span><span class="ink-codex">${sigil('codex')}</span><span class="ink-antigravity">${sigil('antigravity')}</span> <span>an agent’s estimate: hollow, first person, revisable</span></span>`);
  },
});
window.__mem = { MEM, BELIEFS, store };
