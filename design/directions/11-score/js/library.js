// A · Library — the full score of her reading life. Each book is a part: it enters when she acquired it,
// sounds while she reads it, and ends as its reading ended. Time runs down; today is the double bar.
import { A, el, esc, md, fmt, sv, yearFrac, TODAY, inkVar, go, attacca } from './app.js';

const FAMILIES = [
  { id: 'fiction', name: 'fiction', kinds: ['novel', 'drama'] },
  { id: 'verse', name: 'verse', kinds: ['poetry'] },
  { id: 'prose', name: 'essays, letters, journals', kinds: ['essays', 'letters', 'journal', 'criticism', 'art'] },
  { id: 'thought', name: 'philosophy & scripture', kinds: ['philosophy', 'theology', 'scripture'] },
  { id: 'nature', name: 'natural history & travel', kinds: ['natural history', 'travel', 'history of science'] },
  { id: 'memory', name: 'memory & maps', kinds: ['memory arts', 'cartography', 'reference', 'archive'] },
];
const famOf = (w) => FAMILIES.find((f) => f.kinds.includes(w.kind))?.id || 'prose';

let section, svg, info, sortBy = 'entry', sel = 'w-moby-dick', geom;

export function mount(sec) {
  section = sec;
  sec.innerHTML = `<div class="lib">
    <svg class="libscore"></svg>
    <aside class="libinfo"></aside>
    <div class="libctl"><span class="label">order the parts</span>
      <button data-s="entry">as they entered</button><button data-s="family">by family</button></div>
  </div>`;
  svg = sec.querySelector('.libscore'); info = sec.querySelector('.libinfo');
  sec.querySelectorAll('[data-s]').forEach((b) => b.addEventListener('click', () => { sortBy = b.dataset.s; draw(); }));
  new ResizeObserver(() => { if (sec.classList.contains('on')) draw(); }).observe(sec);
  svg.addEventListener('mousemove', (e) => { const p = pick(e); if (p && p.id !== hover) { hover = p.id; highlight(); showInfo(p.id); } });
  svg.addEventListener('mouseleave', () => { hover = null; highlight(); showInfo(sel); });
  svg.addEventListener('click', (e) => { const p = pick(e); if (p) { sel = p.id; open(p); } });
}
let hover = null;

function parts() {
  const works = A.works.map((w) => ({ id: w.id, w, kind: 'book', fam: famOf(w), start: w.acquired, end: w.lastOpened, status: w.status }));
  const mss = A.manuscripts.map((m) => ({ id: m.id, w: m, kind: 'ms', fam: 'her', start: m.repo.firstCommit, end: m.repo.lastCommit, status: 'reading' }));
  let list = works;
  if (sortBy === 'entry') list = [...works].sort((a, b) => a.start.localeCompare(b.start) || a.w.title.localeCompare(b.w.title));
  else list = FAMILIES.flatMap((f) => works.filter((p) => p.fam === f.id).sort((a, b) => a.start.localeCompare(b.start)));
  return [...list, ...mss];
}

// y: the years before the archive collapse into one multi-bar rest; 2011 → today at an even pace
function yMap(H) {
  const top = 300, restH = 54, y11 = top + restH + 22, bot = H - 64;
  const f0 = 2011, f1 = yearFrac(TODAY);
  return {
    top, y11, bot,
    y(iso) {
      if (!iso) return null;
      if (iso < '2011-01-01') { const f = yearFrac(iso); return top + 8 + (f - 1989) / (2011 - 1989) * (restH - 16); }
      return y11 + (yearFrac(iso) - f0) / (f1 - f0) * (bot - y11);
    },
  };
}

// a part's weight through time: a hairline when it merely sits on her shelf, swelling where she worked in it
function swell(dates, Y, ya, yb, sigma) {
  const pts = [];
  const ys = dates.map((d) => Y.y(d)).filter((y) => y != null);
  for (let y = ya; y <= yb + 0.1; y += 3) {
    let w = 0; for (const c of ys) { const d = (y - c) / sigma; w += Math.exp(-d * d / 2); }
    pts.push([y, w]);
  }
  return pts;
}
function polygon(pts, x, base, gain, cap) {
  const L = pts.map(([y, w]) => `${(x - base - Math.min(cap, w * gain)).toFixed(1)},${y.toFixed(1)}`);
  const R = pts.slice().reverse().map(([y, w]) => `${(x + base + Math.min(cap, w * gain)).toFixed(1)},${y.toFixed(1)}`);
  return [...L, ...R].join(' ');
}

function draw() {
  const W = section.clientWidth, H = section.clientHeight;
  const ps = parts();
  const panelW = Math.min(400, Math.max(320, W * 0.24));
  const x0 = 132, x1 = W - panelW - 40;
  const step = (x1 - x0) / (ps.length + 1);
  const Y = yMap(H);
  geom = { ps, x0, step, Y };
  svg.setAttribute('width', W); svg.setAttribute('height', H); svg.innerHTML = '';
  info.style.left = x1 + 44 + 'px';
  section.querySelectorAll('[data-s]').forEach((b) => b.classList.toggle('on', b.dataset.s === sortBy));
  const g = sv('g', {}, svg);
  // years: rehearsal numbers in the left margin; no ruled lines across the score
  for (let y = 2011; y <= 2026; y++) {
    const yy = Y.y(`${y}-01-01`); const big = y === 2011 || y % 5 === 0;
    if (big) { sv('rect', { x: x0 - 92, y: yy - 13, width: 58, height: 26, fill: 'none', stroke: 'var(--ink)', 'stroke-width': 2 }, g); }
    const t = sv('text', { x: x0 - 63, y: yy + 5.5, 'text-anchor': 'middle', class: 'yr' + (big ? ' strong' : '') }, g); t.textContent = y;
  }
  // the multi-bar rest: twenty-two years before the archive
  const ry = Y.top + 26;
  sv('rect', { x: x0 - 86, y: ry - 7, width: 46, height: 14, fill: 'var(--ink)' }, g);
  sv('line', { x1: x0 - 86, x2: x0 - 86, y1: ry - 15, y2: ry + 15, stroke: 'var(--ink)', 'stroke-width': 2 }, g);
  sv('line', { x1: x0 - 40, x2: x0 - 40, y1: ry - 15, y2: ry + 15, stroke: 'var(--ink)', 'stroke-width': 2 }, g);
  const rt = sv('text', { x: x0 - 63, y: ry - 21, 'text-anchor': 'middle', class: 'restn' }, g); rt.textContent = '22';
  const rl = sv('text', { x: x0 - 63, y: ry + 34, 'text-anchor': 'middle', class: 'restl' }, g); rl.textContent = '1989–2010';
  // today: the final double bar, the only line that crosses the whole score
  sv('rect', { x: x0 - 10, y: Y.bot, width: x1 - x0 + 20, height: 2, fill: 'var(--ink)' }, g);
  sv('rect', { x: x0 - 10, y: Y.bot + 6, width: x1 - x0 + 20, height: 6, fill: 'var(--ink)' }, g);
  const td = sv('text', { x: x0 - 63, y: Y.bot + 10, 'text-anchor': 'middle', class: 'yr today' }, g); td.textContent = 'today';
  // family brackets (or her own) over the instrumentation
  const bracket = (i, n, name, ink) => {
    const a = x0 + (i + 0.5) * step - 4, b = x0 + (i + n - 0.5) * step + 4;
    sv('path', { d: `M${a} 54 L${a} 46 L${b} 46 L${b} 54`, stroke: ink, fill: 'none', 'stroke-width': 2 }, g);
    const ft = sv('text', { x: a, y: 38, class: 'fam', fill: ink }, g); ft.textContent = name;
  };
  if (sortBy === 'family') {
    let i = 0;
    for (const f of [...FAMILIES, { id: 'her', name: 'her own' }]) { const n = ps.filter((p) => p.fam === f.id).length; if (!n) continue; bracket(i, n, f.name, f.id === 'her' ? 'var(--ines)' : 'var(--ink)'); i += n; }
  } else { const n = ps.filter((p) => p.fam === 'her').length; bracket(ps.length - n, n, 'her own', 'var(--ines)'); }
  // the parts
  const marksBy = new Map();
  for (const a of A.annotations) { if (!a.workId) continue; (marksBy.get(a.workId) || marksBy.set(a.workId, []).get(a.workId)).push(a); }
  const agentBy = new Map();
  for (const ag of A.agents) for (const i of ag.memory.interpretations) {
    const t = i.target; const wid = A.get(t.split(':')[0])?.workId || A.get(t)?.workId || (t.startsWith('w-') ? t : null);
    if (wid) (agentBy.get(wid) || agentBy.set(wid, []).get(wid)).push({ ag: ag.id, date: i.date });
  }
  const logs = A.memories.filter((m) => m.kind === 'reading-log');
  const sigma = (Y.bot - Y.y11) / 15 * 0.28;
  ps.forEach((p, i) => {
    const x = x0 + (i + 0.5) * step;
    p.x = x;
    const pg = sv('g', { class: 'part' + (p.kind === 'ms' ? ' ms' : ''), 'data-id': p.id }, svg);
    p.g = pg;
    const ya = Y.y(p.start), live = p.status === 'reading' || p.status === 'rereading', yb = live ? Y.bot : Y.y(p.end);
    const base = p.kind === 'ms' ? 1.6 : Math.max(0.7, Math.min(2.2, (p.w.spineMm || 8) / 16));
    const ink = p.kind === 'ms' ? 'var(--ines)' : 'var(--ink)';
    // instrumentation: two tiers so every name is 13 px and none touches its neighbour
    const tier = i % 2, ty = tier ? 286 : 168;
    const nm = p.kind === 'ms' ? p.w.title : p.w.short;
    const tt = sv('text', { x: x + 4.5, y: ty, transform: `rotate(-90 ${x + 4.5} ${ty})`, class: 'ptitle' + (p.kind === 'ms' ? ' ms' : '') }, pg);
    tt.textContent = nm.length > 19 ? nm.slice(0, 18) + '…' : nm;
    sv('line', { x1: x, x2: x, y1: ty + 6, y2: ya - 6, stroke: 'var(--rule)', 'stroke-width': 1, 'stroke-dasharray': '1 4', class: 'lead' }, pg);
    // the entry: a short heavy stroke, like an instrument's first note
    sv('rect', { x: x - 5, y: ya - 1.5, width: 10, height: 3, fill: ink }, pg);
    if (p.status === 'reference') {
      for (let y = ya + 6; y < yb; y += 7) sv('circle', { cx: x, cy: y, r: 1.2, fill: ink }, pg);
    } else {
      const myMarks = (marksBy.get(p.id) || []).map((a) => a.date);
      const myLogs = logs.filter((m) => m.links.some((l) => l === p.id || (A.get(l.split(':')[0])?.workId === p.id))).map((m) => m.date);
      const commits = p.kind === 'ms' ? p.w.repo.recentCommits.map((c) => c.date) : [];
      // the body of the part: its spine weight, tapering al niente if she abandoned it
      const body = swell([], Y, ya, yb, sigma).map(([y]) => [y, 0]);
      if (p.status === 'abandoned') body.forEach((pt) => { pt[1] = -base * Math.pow((pt[0] - ya) / Math.max(1, yb - ya), 2) * 0.9; });
      sv('polygon', { points: polygon(body, x, base, 1, 0), fill: ink, opacity: p.status === 'abandoned' ? .7 : 1 }, pg);
      // her work in it: vermilion swells, as wide as the attention she paid
      const her = swell([...myMarks, ...myLogs, ...commits], Y, ya, yb, sigma);
      if (her.some(([, w]) => w > 0.05)) sv('polygon', { points: polygon(her, x, 0, 3.2, Math.max(4, step * 0.46)), fill: 'var(--ines)', 'fill-opacity': .88 }, pg);
      for (const d of myLogs) { const y = Y.y(d); sv('circle', { cx: x, cy: y, r: 3.4, fill: 'var(--ground)', stroke: 'var(--ines)', 'stroke-width': 1.8 }, pg); }
    }
    if (p.status === 'finished') { sv('rect', { x: x - 6, y: yb, width: 12, height: 1.6, fill: ink }, pg); sv('rect', { x: x - 6, y: yb + 4, width: 12, height: 4, fill: ink }, pg); }
    if (p.status === 'abandoned') sv('path', { d: `M${x - 6} ${yb + 6} L${x + 6} ${yb - 6}`, stroke: 'var(--ines)', 'stroke-width': 2.2 }, pg);
    // the agents' readings: small noteheads in their colours, beside the part
    for (const r of agentBy.get(p.id) || []) { const dx = r.ag === 'claude' ? -4 : r.ag === 'codex' ? 0 : 4; const yy = Y.y(r.date); sv('ellipse', { cx: x + dx, cy: yy, rx: 3.2, ry: 2.3, transform: `rotate(-20 ${x + dx} ${yy})`, fill: inkVar(r.ag), stroke: 'var(--ground)', 'stroke-width': .8 }, pg); }
    sv('rect', { x: x - step / 2, y: 40, width: step, height: H - 40, fill: 'transparent', class: 'hit' }, pg);
  });
  // legend
  section.querySelector('.liblegend')?.remove();
  const lg = el('div', 'liblegend');
  lg.innerHTML = `<span><svg width="16" height="18"><rect x="7" y="1" width="2" height="16" fill="currentColor"/><rect x="3" y="1" width="10" height="3" fill="currentColor"/></svg>a book enters when it came to her; its weight is its spine</span>
    <span class="p-ines"><svg width="16" height="18"><path d="M8 1 C 3 6, 3 12, 8 17 C 13 12, 13 6, 8 1Z" fill="var(--ines)"/></svg>swells where she marked and read it</span>
    <span><svg width="16" height="14"><rect x="2" y="3" width="12" height="2" fill="currentColor"/><rect x="2" y="8" width="12" height="4" fill="currentColor"/></svg>finished</span>
    <span><svg width="16" height="16"><path d="M3 14 L13 2" stroke="var(--ines)" stroke-width="2.2"/></svg>abandoned, al niente</span>
    <span><svg width="22" height="12"><ellipse cx="5" cy="6" rx="3.2" ry="2.3" fill="var(--claude)"/><ellipse cx="11" cy="6" rx="3.2" ry="2.3" fill="var(--codex)"/><ellipse cx="17" cy="6" rx="3.2" ry="2.3" fill="var(--ag)"/></svg>an agent read in it</span>`;
  section.querySelector('.lib').appendChild(lg);
  highlight(); showInfo(hover || sel);
}

function pick(e) {
  if (!geom) return null;
  const r = svg.getBoundingClientRect(); const x = e.clientX - r.left;
  const i = Math.floor((x - geom.x0) / geom.step);
  return geom.ps[i] || null;
}
function highlight() {
  if (!geom) return;
  for (const p of geom.ps) p.g.classList.toggle('lit', p.id === (hover || sel));
  svg.classList.toggle('hovering', !!hover);
}

function showInfo(id) {
  const p = geom?.ps.find((x) => x.id === id); if (!p) return;
  const w = p.w;
  if (p.kind === 'ms') {
    info.innerHTML = `<div class="label">her own · a manuscript</div><h2 class="ines-t">${esc(w.title)}</h2>
      <div class="by">${esc(w.kind)} · ${esc(w.status)} · ${w.words.toLocaleString('en-GB')} of ${w.targetWords?.toLocaleString('en-GB') || '—'} words</div>
      <p class="hnote">${md(w.premise)}</p>
      <dl><dt>first commit</dt><dd>${fmt(w.repo.firstCommit)}</dd><dt>last</dt><dd>${fmt(w.repo.lastCommit)} · ${esc(w.repo.head)}</dd><dt>commits</dt><dd>${w.repo.commits}</dd></dl>
      <div class="commits">${w.repo.recentCommits.slice(0, 4).map((c) => `<div><span>${fmt(c.date)}</span>${md(c.message)}</div>`).join('')}</div>
      <a class="openit" data-id="${p.id}" href="#studio?ch=${(w.chapters.find((c) => c.text) || w.chapters[0]).id}">open her part <i>attacca</i> →</a>`;
    return;
  }
  const marks = A.annotations.filter((a) => a.workId === id);
  info.innerHTML = `<div class="label">${esc(w.kind)} · ${esc(w.yearLabel)}${w.translator ? ` · tr. ${esc(w.translator)}` : ''}</div>
    <h2>${esc(w.title)}</h2><div class="by">${esc(w.author)}</div>
    <p class="hnote">${md(w.note)}</p>
    <dl><dt>entered</dt><dd>${fmt(w.acquired)}</dd><dt>last opened</dt><dd>${fmt(w.lastOpened)}</dd>
      <dt>status</dt><dd>${esc(w.status)}${w.timesRead ? ` · read ${w.timesRead}×` : ''} · ${Math.round(w.progress * 100)}%</dd>
      <dt>her marks</dt><dd>${w.annotationCount} in the copy · ${marks.length} dated here</dd>
      <dt>edition</dt><dd>${esc(w.edition || w.format)}</dd></dl>
    ${w.passages?.[0] ? `<blockquote>${md(w.passages[0].text.length > 260 ? w.passages[0].text.slice(0, 258) + '…' : w.passages[0].text).replace(/\n/g, '<br>')}<cite>${esc(w.passages[0].loc)}</cite></blockquote>` : `<p class="nocopy">No text of this book is held; her notes and the metadata only.</p>`}
    ${w.anchorTexts?.length ? `<a class="openit" data-id="${p.id}" href="#reader?text=${w.anchorTexts[0]}">open ${esc(A.get(w.anchorTexts[0]).label.replace(/^.*?·\s*/, ''))} <i>attacca</i> →</a>` : ''}`;
}

// the link in the panel goes the same way as a click on the part: attacca
document.addEventListener('click', (e) => {
  const a = e.target.closest('.libinfo .openit'); if (!a) return;
  const p = geom?.ps.find((x) => x.id === a.dataset.id); if (!p) return;
  e.preventDefault(); sel = p.id; open(p);
});
function open(p) {
  const target = p.kind === 'ms' ? `studio?ch=${(p.w.chapters.find((c) => c.text) || p.w.chapters[0]).id}` : p.w.anchorTexts?.length ? `reader?text=${p.w.anchorTexts[0]}` : null;
  if (!target) { showInfo(p.id); highlight(); return; }
  // the part steps forward: its line widens into the reading column
  const r = svg.getBoundingClientRect();
  attacca({ left: r.left + p.x - 2, top: r.top + geom.Y.top, width: 4, height: geom.Y.bot - geom.Y.top }, p.kind === 'ms' ? 'var(--ines)' : 'var(--ink-2)', () => { location.hash = target; });
}

export function show() { draw(); }
export function key(e) { if (e.key === 's' || e.key === 'S') { sortBy = sortBy === 'entry' ? 'family' : 'entry'; draw(); } }
