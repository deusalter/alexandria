// F · Discovery — a chord. An agent hears, on one date, things she wrote, marked and was told across years.
// Each source sits in its own part at the date she touched it; the agent's voice carries it down through time
// to the line on which it heard them together. Her answers: a fermata (kept), a divisi (contested), a struck chord (dismissed).
import { A, el, esc, md, fmt, sv, dayNum, TODAY, inkVar, inkText, PARTS, AGENTS, articulation, hash } from './app.js';

let section, svg, panel, hint, sel = 'd-01', filter = null, G = null;
const answers = new Map();                       // this sitting's answers: id -> {status, text, date}
const statusOf = (d) => answers.get(d.id)?.status ?? d.status;
const responseOf = (d) => answers.has(d.id) ? { ...answers.get(d.id), stance: answers.get(d.id).status, fresh: true } : d.response;
const TERM = { kept: ['fermata', 'kept — she held it'], contested: ['divisi', 'contested — she plays against it'], dismissed: ['struck', 'dismissed, with her one line'], new: ['unresolved', 'heard, not yet answered'] };
const FACE = { claude: 'face-claude', codex: 'face-codex', antigravity: 'face-antigravity' };

const PARTDEF = [
  { id: 'ms', name: 'her|manuscripts', ink: 'var(--ines)', w: 1 },
  { id: 'mem', name: 'her journal|& notebooks', ink: 'var(--ines)', w: 1 },
  { id: 'corr', name: 'letters|to her', ink: 'var(--corr)', w: .8 },
  { id: 'book', name: 'what she|marked', ink: 'var(--ink)', w: 1.9 },
  { id: 'gap', name: '', w: .35 },
  { id: 'claude', name: 'Claude Code', ink: 'var(--claude)', w: 1.05 },
  { id: 'codex', name: 'Codex', ink: 'var(--codex)', w: 1.05 },
  { id: 'antigravity', name: 'Antigravity', ink: 'var(--ag)', w: 1.05 },
];

function partOf(ref) {
  const t = A.typeOf(ref);
  if (t === 'chapter') return 'ms';
  if (t === 'memory') return A.get(ref).voice === 'correspondent' ? 'corr' : 'mem';
  return 'book';
}
function workOf(ref) {
  const o = A.get(ref) || {}; if (o.workId) return A.get(o.workId);
  const base = A.get(ref.split(':')[0]); if (base?.workId) return A.get(base.workId);
  if (A.typeOf(ref) === 'work') return o;
  return null;
}
// When did she touch it? A memory: its date. A marked passage: her first mark. Otherwise: the day the book came.
function nodeWhen(ref, dDate) {
  const t = A.typeOf(ref);
  if (t === 'chapter') return { date: dDate, how: 'as the chapter stood that day' };
  if (t === 'memory') return { date: A.get(ref).date, how: 'written' };
  const an = (A.annotationsOn(ref) || []).map((a) => a.date).filter(Boolean).sort();
  if (an.length && an[0] <= dDate) return { date: an[0], how: an.length > 1 ? `first marked (${an.length} marks)` : 'marked' };
  const w = workOf(ref);
  if (an.length) return { date: dDate, how: `marked only later, ${fmt(an[0])}` };
  if (w?.acquired) return { date: w.acquired, how: 'unmarked — on her shelf since' };
  return { date: dDate, how: '' };
}

export function mount(sec) {
  section = sec;
  sec.innerHTML = `<div class="dsc"><header class="dhead"></header><svg class="dscore"></svg><article class="dpanel"></article><div class="dhint label"></div></div>`;
  svg = sec.querySelector('.dscore'); panel = sec.querySelector('.dpanel'); hint = sec.querySelector('.dhint');
  new ResizeObserver(() => { if (sec.classList.contains('on')) draw(); }).observe(sec);
  svg.addEventListener('click', (e) => { const t = e.target.closest('[data-d]'); if (t) { sel = t.dataset.d; draw(); } });
  svg.addEventListener('mouseover', (e) => {
    const t = e.target.closest('[data-d]'); if (!t) return; const d = A.get(t.dataset.d);
    hint.innerHTML = `<b>${esc(d.id)}</b> · ${esc(PARTS[d.agent].name)} · ${fmt(d.date)} · <i>${esc(d.title)}</i> · ${TERM[statusOf(d)][0]}`;
  });
  svg.addEventListener('mouseleave', () => { hint.innerHTML = baseHint; });
}
const baseHint = 'each chord is one discovery: its notes are the things it joins, each in its own part at the date she touched it. Select a chord · J/K step by date.';

function head() {
  const ds = A.discoveries; const c = { kept: 0, contested: 0, dismissed: 0, new: 0 };
  for (const d of ds) c[statusOf(d)]++;
  const h = section.querySelector('.dhead');
  h.innerHTML = `<span class="dt">${ds.length} chords heard since March 2025</span>` + ['kept', 'contested', 'dismissed', 'new'].map((s) =>
    `<button class="dfilt ${s}${filter === s ? ' on' : ''}" data-s="${s}"><svg width="16" height="18">${glyphMini(s)}</svg><b>${c[s]}</b> ${s === 'new' ? 'waiting' : s} <i>${TERM[s][0]}</i></button>`).join('');
  h.querySelectorAll('[data-s]').forEach((b) => b.addEventListener('click', () => { filter = filter === b.dataset.s ? null : b.dataset.s; draw(); }));
}
function glyphMini(s) {
  const n = `<ellipse cx="8" cy="12" rx="3.6" ry="2.6" transform="rotate(-20 8 12)" fill="${s === 'new' || s === 'dismissed' ? 'none' : 'currentColor'}" stroke="currentColor" stroke-width="1.1"/>`;
  if (s === 'kept') return n + `<path d="M3 7 A5 5 0 0 1 13 7" fill="none" stroke="var(--ines)" stroke-width="1.4"/><circle cx="8" cy="6" r="1.1" fill="var(--ines)"/>`;
  if (s === 'contested') return n + `<rect x="13" y="6" width="2.4" height="11" fill="var(--ines)"/>`;
  if (s === 'dismissed') return n + `<path d="M2 17 L14 6" stroke="var(--ines)" stroke-width="1.5"/>`;
  return n + `<path d="M8 15 V18" stroke="currentColor" stroke-dasharray="1 2"/>`;
}

function draw() {
  head();
  const W = section.clientWidth, H = section.clientHeight;
  const scoreW = Math.max(640, Math.min(W * 0.6, W - 600));
  svg.setAttribute('width', scoreW); svg.setAttribute('height', H); svg.innerHTML = '';
  panel.style.left = scoreW + 36 + 'px'; section.querySelector('.dhead').style.width = scoreW - 130 + 'px';
  const x0 = 118, x1 = scoreW - 24, top = 176, bot = H - 64;
  // the score is in two tempi: her life before the agents (2011 → 2 Mar 2025), and the agents' months after.
  const split = top + (bot - top) * 0.4, pre0 = '2011-01-01', since = A.meta.alexandriaSince;
  const a0 = dayNum(pre0), a1 = dayNum(since), b1 = dayNum(TODAY);
  const Y = (iso) => {
    if (iso < pre0) return top - 18 + (hash(iso) * 10);
    const t = dayNum(iso);
    return t < a1 ? top + (t - a0) / (a1 - a0) * (split - top) : split + (t - a1) / (b1 - a1) * (bot - split);
  };
  const ratio = ((bot - split) / (b1 - a1)) / ((split - top) / (a1 - a0));
  // parts
  const tw = PARTDEF.reduce((s, p) => s + p.w, 0); let x = x0;
  const P = {}; for (const p of PARTDEF) { const w = p.w / tw * (x1 - x0); P[p.id] = { ...p, x0: x, x1: x + w, x: x + w / 2, w }; x += w; }
  G = { Y, P, x0 };
  const g = sv('g', {}, svg);
  // rules: years above, months below
  for (let y = 2011; y <= 2025; y++) {
    const yy = Y(`${y}-01-01`);
    if (y % 2 === 1 && y < 2024) { const t = sv('text', { x: x0 - 14, y: yy + 4, 'text-anchor': 'end', class: 'yr' }, g); t.textContent = y; }
  }
  const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  for (let y = 2025; y <= 2026; y++) for (let m = 1; m <= 12; m++) {
    const iso = `${y}-${String(m).padStart(2, '0')}-01`; if (iso <= since || iso > TODAY) continue;
    const yy = Y(iso);
    if (m === 1) sv('rect', { x: x0 - 66, y: yy - 12, width: 52, height: 24, fill: 'none', stroke: 'var(--ink)', 'stroke-width': 2 }, g);
    if (yy > split + 34 && (m === 1 || m % 2 === 1)) { const t = sv('text', { x: m === 1 ? x0 - 40 : x0 - 14, y: yy + 5, 'text-anchor': m === 1 ? 'middle' : 'end', class: 'yr' + (m === 1 ? ' strong' : ' mo') }, g); t.textContent = m === 1 ? y : MN[m - 1]; }
  }
  const tb = sv('text', { x: x0 - 14, y: top - 22, 'text-anchor': 'end', class: 'yr mo' }, g); tb.textContent = 'earlier';
  // the tempo change: agents arrive
  sv('rect', { x: x0 - 70, y: split - 1, width: x1 - x0 + 70, height: 2, fill: 'var(--ink)' }, g);
  sv('rect', { x: x0 - 70, y: split + 4, width: x1 - x0 + 70, height: 2, fill: 'var(--ink)' }, g);
  const tm = sv('text', { x: x0 - 14, y: split - 20, 'text-anchor': 'end', class: 'tempo' }, g); tm.textContent = 'più mosso';
  const tm2 = sv('text', { x: x0 - 14, y: split + 18, 'text-anchor': 'end', class: 'yr mo' }, g); tm2.textContent = `2 Mar 2025`;
  const tm3 = sv('text', { x: x0 - 14, y: split - 7, 'text-anchor': 'end', class: 'yr mo small' }, g); tm3.textContent = `time ×${Math.round(ratio)}`;
  // today: the double bar
  sv('rect', { x: x0 - 6, y: bot, width: x1 - x0 + 6, height: 2, fill: 'var(--ink)' }, g);
  sv('rect', { x: x0 - 6, y: bot + 6, width: x1 - x0 + 6, height: 6, fill: 'var(--ink)' }, g);
  const td = sv('text', { x: x0 - 14, y: bot + 11, 'text-anchor': 'end', class: 'yr today' }, g); td.textContent = 'today';
  // staves and names
  for (const p of Object.values(P)) {
    if (p.id === 'gap') continue;
    const agentPart = AGENTS.includes(p.id);
    // every part is a band in its own colour; the agents' bands open only when the agents arrive
    if (!agentPart) { sv('rect', { x: p.x0 + 6, y: top - 22, width: p.w - 12, height: bot - top + 22, fill: p.ink, 'fill-opacity': .07 }, g); sv('rect', { x: p.x0 + 6, y: top - 24, width: p.w - 12, height: 3, fill: p.ink }, g); }
    const lines = p.name.split('|');
    lines.forEach((ln, i) => { const t = sv('text', { x: p.x, y: top - 40 - (lines.length - 1 - i) * 13, 'text-anchor': 'middle', class: 'pn' + (agentPart ? ' ag' : ''), fill: p.ink === 'var(--ink)' ? p.ink : p.ink.replace(')', '-t)') }, g); t.textContent = ln; });
    if (agentPart) { sv('rect', { x: p.x0 + 4, y: split + 6, width: p.w - 8, height: bot - split - 6, fill: p.ink, opacity: .1 }, g); sv('rect', { x: p.x0 + 4, y: split + 6, width: p.w - 8, height: 4, fill: p.ink }, g); }
  }
  // agent parts begin only when the agents arrive: before that, a multi-bar rest
  for (const a of AGENTS) {
    const p = P[a];
    // a multi-bar rest, drawn as engravers draw it: a thick bar between two stems, the count above
    const ry = (top + split) / 2;
    sv('rect', { x: p.x - 18, y: ry - 6, width: 36, height: 12, fill: p.ink }, g);
    sv('rect', { x: p.x - 19, y: ry - 14, width: 2, height: 28, fill: p.ink }, g); sv('rect', { x: p.x + 17, y: ry - 14, width: 2, height: 28, fill: p.ink }, g);
    const t = sv('text', { x: p.x, y: ry - 22, 'text-anchor': 'middle', class: 'rest' }, g); t.textContent = '14';
  }
  // --- layout chords: lanes inside each agent's part
  const ds = A.discoveries.slice().sort((a, b) => a.date.localeCompare(b.date));
  const lanes = {}; const L = {};
  for (const d of ds) {
    const y = Y(d.date); const ls = lanes[d.agent] ||= [-1e9, -1e9, -1e9];
    let k = ls.findIndex((ly) => y - ly > 30); if (k < 0) k = ls.indexOf(Math.min(...ls));
    ls[k] = y; const p = P[d.agent];
    L[d.id] = { x: p.x0 + p.w * (0.24 + k * 0.26), y };
  }
  G.L = L;
  const back = sv('g', { class: 'back' }, svg), fore = sv('g', { class: 'fore' }, svg), chords = sv('g', { class: 'chords' }, svg);
  // faint: every note of every chord, so the score has its texture
  for (const d of ds) {
    if (d.id === sel) continue;
    const dim = filter && statusOf(d) !== filter;
    for (const n of d.nodes) { const pos = nodePos(n.ref, d); sv('circle', { cx: pos.x, cy: pos.y, r: 2, fill: P[partOf(n.ref)].ink, opacity: dim ? .08 : .3 }, back); }
  }
  // unresolved chords keep ringing down to today's double bar
  for (const d of ds) if (statusOf(d) === 'new') {
    const c = L[d.id]; sv('line', { x1: c.x, x2: c.x, y1: c.y + 12, y2: bot, stroke: inkVar(d.agent), 'stroke-dasharray': '1 3', 'stroke-width': 1.2, class: 'ring' }, back);
    sv('circle', { cx: c.x, cy: bot + 4.5, r: 3, fill: 'var(--ground)', stroke: inkVar(d.agent), 'stroke-width': 1.2, class: 'ring' }, back);
  }
  // the selected chord, in full
  const d = A.get(sel);
  if (d) {
    const c = L[d.id]; const ink = inkVar(d.agent);
    const nodes = d.nodes.map((n, i) => ({ ...n, i, part: partOf(n.ref), ...nodePos(n.ref, d) }));
    const minX = Math.min(...nodes.map((n) => n.x), c.x);
    sv('line', { x1: minX - 10, x2: c.x, y1: c.y, y2: c.y, stroke: ink, 'stroke-width': 1.2 }, fore);
    for (const n of nodes) {
      if (c.y - n.y > 6) articulation(fore, d.agent, n.x, n.y + 5, c.y - 2, { sw: 1.4, r: 1.4 });
      sv('circle', { cx: n.x, cy: c.y, r: 2.2, fill: ink }, fore);
      const nh = sv('ellipse', { cx: n.x, cy: n.y, rx: 5.4, ry: 3.9, transform: `rotate(-20 ${n.x} ${n.y})`, fill: P[n.part].ink, stroke: 'var(--ground)', 'stroke-width': 1.4, class: 'nh' }, fore);
      nh.style.animationDelay = `${n.i * 90}ms`;
      const t = sv('text', { x: n.x + 9, y: n.y + 4, class: 'nn' }, fore); t.textContent = n.i + 1;
    }
    const ts = sv('text', { x: G.x0 - 14, y: c.y + 4, 'text-anchor': 'end', class: 'when', fill: inkText(d.agent) }, fore); ts.textContent = fmt(d.date);
  }
  for (const dd of ds) drawChord(chords, dd, L[dd.id], dd.id === sel, filter && statusOf(dd) !== filter);
  hint.innerHTML = baseHint;
  showPanel(d);
}

function nodePos(ref, d) {
  const { Y, P, L } = G; const part = partOf(ref); const p = P[part];
  const w = nodeWhen(ref, d.date);
  let x = p.x;
  if (part === 'book') x = p.x + (Math.floor(hash(ref.split(':')[0]) * 3) - 1) * p.w * .3;
  if (part === 'ms') { const ms = d.nodes.filter((n) => partOf(n.ref) === 'ms'); const k = ms.findIndex((n) => n.ref === ref); x = ms.length > 1 ? p.x0 + p.w * (0.18 + 0.64 * k / (ms.length - 1)) : p.x; }
  return { x, y: Y(w.date), when: w };
}

function drawChord(parent, d, c, on, dim) {
  const ink = inkVar(d.agent), st = statusOf(d), n = d.nodes.length;
  const g = sv('g', { 'data-d': d.id, class: 'chord ' + st + (on ? ' on' : '') + (dim ? ' dim' : '') + (answers.get(d.id)?.fresh ? ' fresh' : '') }, parent);
  const gap = 4.2, h = (n - 1) * gap, y0 = c.y - h / 2;
  // the arpeggio: a wavy stroke to the left of the chord
  let p = `M${c.x - 9} ${y0 - 3}`; for (let y = y0 - 3; y <= y0 + h + 3; y += 1) p += ` L${(c.x - 9 + Math.sin((y - y0) / 2.2) * 1.6).toFixed(1)} ${y}`;
  sv('path', { d: p, stroke: ink, 'stroke-width': 1, fill: 'none' }, g);
  for (let i = 0; i < n; i++) {
    const yy = y0 + i * gap, xx = c.x + (i % 2 ? 3.6 : 0);
    sv('ellipse', { cx: xx, cy: yy, rx: 3.6, ry: 2.5, transform: `rotate(-20 ${xx} ${yy})`, fill: st === 'new' || st === 'dismissed' ? 'var(--ground)' : ink, stroke: ink, 'stroke-width': 1 }, g);
  }
  const r = responseOf(d);
  if (st === 'kept') {                                     // fermata: she held it
    sv('path', { d: `M${c.x - 6} ${y0 - 6} A7.5 7.5 0 0 1 ${c.x + 10} ${y0 - 6}`, fill: 'none', stroke: 'var(--ines)', 'stroke-width': 1.6, class: 'ferm' }, g);
    sv('circle', { cx: c.x + 2, cy: y0 - 8, r: 1.4, fill: 'var(--ines)' }, g);
  } else if (st === 'contested') {                         // divisi: her bar sounds against it
    sv('rect', { x: c.x + 10, y: y0 - 4, width: 3, height: h + 8, fill: 'var(--ines)' }, g);
    const t = sv('text', { x: c.x + 16, y: y0 + 2, class: 'div' }, g); t.textContent = 'div.';
  } else if (st === 'dismissed') {                         // struck, and a rest where it was
    sv('path', { d: `M${c.x - 7} ${y0 + h + 5} L${c.x + 11} ${y0 - 5}`, stroke: 'var(--ines)', 'stroke-width': 1.5 }, g);
  }
  if (on) sv('rect', { x: c.x - 16, y: y0 - 16, width: 36, height: h + 28, fill: 'none', stroke: 'var(--ink)', 'stroke-width': 1, rx: 1 }, g);
  sv('rect', { x: c.x - 14, y: y0 - 12, width: 32, height: h + 22, fill: 'transparent' }, g);
  return g;
}

function nodeFace(ref) {
  const part = partOf(ref);
  return part === 'book' ? 'q-book' : part === 'corr' ? 'q-corr' : 'q-ines';
}
function refHref(ref) {
  const tp = A.typeOf(ref);
  if (tp === 'memory') return `#human-memory?id=${ref}`;
  if (tp === 'chapter') return `#studio?ch=${ref}`;
  if (/block|footnote/.test(tp || '')) return `#reader?text=${ref.split(':')[0]}&at=${ref}`;
  return '#library';
}

function showPanel(d) {
  if (!d) { panel.innerHTML = ''; return; }
  const st = statusOf(d), r = responseOf(d), f = FACE[d.agent];
  const nodes = d.nodes.map((n, i) => {
    const w = nodeWhen(n.ref, d.date); const part = partOf(n.ref);
    const pn = { ms: 'her manuscript', mem: 'her own', corr: 'to her', book: 'she marked' }[part];
    return `<li><span class="num">${i + 1}</span><div><div class="label"><a href="${refHref(n.ref)}">${esc(A.label(n.ref) || n.ref)}</a> · ${pn} · ${esc(w.how)}${w.how.startsWith('as the chapter') ? '' : ' ' + fmt(w.date)}</div>
      <p class="q ${nodeFace(n.ref)}">“${esc(n.quote)}”</p><p class="role ${f}">${md(n.role)}</p></div></li>`;
  }).join('');
  const [term, gloss] = TERM[st];
  panel.innerHTML = `<div class="label">${esc(d.id)} · ${esc(d.kind)} · heard by <span style="color:${inkText(d.agent)}">${esc(PARTS[d.agent].name)}</span> · ${fmt(d.date)}</div>
    <div class="dynrow"><span class="term">${term}</span><span class="label">${gloss}</span><span class="big" title="the agent's strength">${d.strength.toFixed(2).replace(/^0/, '')}</span></div>
    <h2 class="dtitle">${esc(d.title)}</h2>
    <p class="thesis ${f}">${md(d.thesis)}</p>
    <div class="sect label">the chord, ${d.nodes.length} notes, in the order the agent gives them</div>
    <ol class="notes">${nodes}</ol>
    <details class="expl"><summary class="label">the agent’s reasoning</summary><div class="${f}">${md(d.explanation)}</div></details>
    <div class="her${r ? '' : ' none'}">${r ? `<div class="label">her answer · ${fmt(r.date)} · ${esc(r.stance)}${r.fresh ? ' · this sitting' : ''}</div>${r.text ? `<p>${md(r.text)}</p>` : ''}${r.reason ? `<div class="label reason">recorded reason: ${esc(r.reason)}</div>` : ''}` : `<div class="label">she has not answered — the chord is still ringing on today’s double bar</div>`}</div>
    <div class="acts">${['kept', 'contested', 'dismissed'].map((s) => `<button data-act="${s}" class="act${st === s ? ' cur' : ''}">${{ kept: 'keep', contested: 'contest', dismissed: 'dismiss' }[s]} <i>${TERM[s][0]}</i></button>`).join('')}</div>
    <div class="oneline" hidden><input class="her-in" placeholder="her one line — Enter to sign it" maxlength="200"></div>`;
  const ol = panel.querySelector('.oneline'), inp = panel.querySelector('.her-in');
  let pending = null;
  panel.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
    pending = b.dataset.act;
    if (pending === 'kept') return answer(d, 'kept', '');
    ol.hidden = false; inp.placeholder = pending === 'dismissed' ? 'her one line, why not — Enter to strike it' : 'her line against it — Enter to sign it'; inp.focus();
  }));
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && inp.value.trim()) { answer(d, pending, inp.value.trim()); }
    if (e.key === 'Escape') { ol.hidden = true; inp.blur(); }
    e.stopPropagation();
  });
}
function answer(d, status, text) {
  answers.set(d.id, { status, text, date: TODAY });
  draw();
  setTimeout(() => answers.get(d.id) && (answers.get(d.id).fresh = false), 1200);
}

export function show(q) { if (q.id && A.get(q.id)) sel = q.id; if (q.filter) filter = q.filter; draw(); if (q.answer) { const d = A.get(sel); answer(d, q.answer, q.line || ''); } }
export function key(e) {
  if (e.key === 'j' || e.key === 'k') {
    const ds = A.discoveries.slice().sort((a, b) => a.date.localeCompare(b.date)).filter((d) => !filter || statusOf(d) === filter);
    const i = ds.findIndex((d) => d.id === sel);
    sel = ds[(i + (e.key === 'j' ? 1 : ds.length - 1) + ds.length) % ds.length].id; draw();
  }
}
