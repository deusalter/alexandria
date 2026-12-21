// D · Human Memory — the long score of her own words, 2011 → today. Each entry is a note in the part of
// whoever it was with; its length is its words. Ties run down to what an entry later became.
import { A, el, esc, md, fmt, sv, yearFrac, TODAY, inkVar, PARTS } from './app.js';

const PARTDEF = [
  { id: 'journal', name: 'her journal', test: (m) => m.kind === 'journal' && !m.with },
  { id: 'notebooks', name: 'lists, logs, fragments', test: (m) => !m.with && ['list', 'fragment', 'reading-log', 'photo', 'voice-note', 'email', 'letter'].includes(m.kind) },
  { id: 'dreams', name: 'dreams', test: (m) => m.kind === 'dream' && !m.with },
  { id: 'marina', name: 'Mariña, her mother' },
  { id: 'gerald', name: 'Gerald, her father' },
  { id: 'lucia', name: 'Lucía, her sister' },
  { id: 'tobias', name: 'Tobias Reuss' },
  { id: 'kirsty', name: 'Kirsty Mowat' },
  { id: 'dervla', name: 'Dervla Quigg, editor' },
  { id: 'anselm', name: 'Anselm Okafor' },
  { id: 'agents', name: 'with the agents', test: (m) => ['claude', 'codex', 'antigravity'].includes(m.with) },
  { id: 'mss', name: 'her manuscripts' },
];
const partOf = (m) => (PARTDEF.find((p) => p.test && p.test(m)) || PARTDEF.find((p) => p.id === m.with) || PARTDEF[1]).id;

let section, svg, solo, sel = 'h-2019-03-17', G;

export function mount(sec) {
  section = sec;
  sec.innerHTML = `<div class="mem"><svg class="memscore"></svg><article class="solo"></article><div class="memhint label"></div></div>`;
  svg = sec.querySelector('.memscore'); solo = sec.querySelector('.solo');
  new ResizeObserver(() => { if (sec.classList.contains('on')) draw(); }).observe(sec);
  svg.addEventListener('click', (e) => { const t = e.target.closest('[data-id]'); if (t) select(t.dataset.id); });
  svg.addEventListener('mouseover', (e) => { const t = e.target.closest('[data-id]'); hint(t?.dataset.id); });
}

function hint(id) {
  const h = section.querySelector('.memhint');
  if (!id) { h.innerHTML = 'select a note to sing it · <b>J K</b> through time'; return; }
  const m = A.get(id); h.innerHTML = `<b>${fmt(m.date)}</b> · ${esc(m.kind)} · <i>${esc(m.title)}</i> · ${m.words} words`;
}

function draw() {
  const W = section.clientWidth, H = section.clientHeight;
  const scoreW = Math.min(W * 0.56, W - 640);
  const x0 = 96, x1 = scoreW;
  const top = 150, bot = H - 60;
  const y = (iso) => top + (yearFrac(iso) - 2011) / (yearFrac(TODAY) - 2011) * (bot - top);
  const step = (x1 - x0) / PARTDEF.length;
  const px = (pid) => x0 + (PARTDEF.findIndex((p) => p.id === pid) + 0.5) * step;
  G = { y, px };
  svg.setAttribute('width', scoreW + 30); svg.setAttribute('height', H); svg.innerHTML = '';
  solo.style.left = scoreW + 60 + 'px';
  const g = sv('g', {}, svg);
  for (let yr = 2011; yr <= 2026; yr++) {
    const yy = y(`${yr}-01-01`);
    // years are rehearsal numbers in the margin, never lines across the parts
    const big = yr % 5 === 0 || yr === 2011;
    if (big) sv('rect', { x: x0 - 74, y: yy - 12, width: 52, height: 24, fill: 'none', stroke: 'var(--ink)', 'stroke-width': 2 }, g);
    const t = sv('text', { x: x0 - 48, y: yy + 5, 'text-anchor': 'middle', class: 'yr' + (big ? ' strong' : '') }, g); t.textContent = yr;
  }
  sv('rect', { x: x0 - 8, y: bot, width: x1 - x0 + 16, height: 2, fill: 'var(--ink)' }, g);
  sv('rect', { x: x0 - 8, y: bot + 6, width: x1 - x0 + 16, height: 6, fill: 'var(--ink)' }, g);
  const td = sv('text', { x: x0 - 48, y: bot + 10, 'text-anchor': 'middle', class: 'yr today' }, g); td.textContent = 'today';
  // agents arrive: a bar line across the score on 2 March 2025
  const ya = y(A.meta.alexandriaSince);
  // the agents' entry: from here down, three more instruments play; the score is coloured below this line
  sv('rect', { x: x0 - 8, y: ya, width: x1 - x0 + 16, height: bot - ya, fill: 'var(--claude)', 'fill-opacity': .07 }, g);
  sv('rect', { x: x0 - 8, y: ya - 1, width: x1 - x0 + 16, height: 2.5, fill: 'var(--ink)' }, g);
  const at = sv('text', { x: x0 - 8, y: ya - 8, 'text-anchor': 'start', class: 'fam' }, g); at.textContent = 'agents arrive';
  // parts
  for (const p of PARTDEF) {
    const x = px(p.id);
    // each voice is a band: hers vermilion, her correspondents umber, the agents in their three colours
    const fill = p.id === 'agents' ? 'var(--codex)' : ['journal', 'notebooks', 'dreams', 'mss'].includes(p.id) ? 'var(--ines)' : 'var(--corr)';
    sv('rect', { x: x - 6, y: top - 6, width: 12, height: bot - top + 6, fill, 'fill-opacity': .1 }, g);
    sv('rect', { x: x - 6, y: top - 8, width: 12, height: 3, fill }, g);
    const t = sv('text', { x: x + 4, y: top - 14, transform: `rotate(-90 ${x + 4} ${top - 14})`, class: 'pname' + (p.id === 'agents' ? ' ag' : '') }, g); t.textContent = p.name;
  }
  // ties first (under the notes)
  const tg = sv('g', { class: 'ties' }, svg);
  const marks = sv('g', { class: 'mmarks' }, svg);
  const pos = new Map();
  for (const m of A.memories) {
    const pid = partOf(m); const x = px(pid), yy = y(m.date);
    const len = Math.max(3, Math.min(30, m.words / 8));
    pos.set(m.id, { x, y: yy, len });
    const mg = sv('g', { 'data-id': m.id, class: 'mm' + (m.id === sel ? ' sel' : '') }, marks);
    if (m.voice === 'correspondent') {
      sv('rect', { x: x + 2, y: yy, width: 2.2, height: len, fill: 'var(--corr)' }, mg);
      sv('rect', { x: x - 1, y: yy, width: 8, height: 1.6, fill: 'var(--corr)' }, mg);
    } else {
      const off = pid === 'agents' ? -3 : (m.kind === 'letter' || m.kind === 'email') ? -4 : 0;
      sv('rect', { x: x - 1.6 + off, y: yy, width: 3.2, height: len, fill: 'var(--ines)' }, mg);
      if (pid === 'agents') sv('rect', { x: x + 2, y: yy + 2, width: 2.2, height: len - 2, fill: inkVar(m.with) }, mg);
    }
    sv('rect', { x: x - 7, y: yy - 3, width: 14, height: len + 6, fill: 'transparent' }, mg);
  }
  // her manuscripts: commits, as the hand writing
  const mx = px('mss');
  for (const ms of A.manuscripts) {
    const ys = y(ms.repo.firstCommit), ye = y(ms.repo.lastCommit);
    sv('line', { x1: mx + (ms.id === 'ms-unlit' ? -4 : ms.id === 'ms-datum' ? 0 : 4), x2: mx + (ms.id === 'ms-unlit' ? -4 : ms.id === 'ms-datum' ? 0 : 4), y1: ys, y2: ye, stroke: 'var(--ines)', 'stroke-width': 1.6, opacity: .55 }, marks);
    for (const c of ms.repo.recentCommits) sv('rect', { x: mx - 6, y: y(c.date) - 0.8, width: 12, height: 1.6, fill: 'var(--ines)' }, marks);
  }
  // ties: memory → memory (what it answered or became), memory → manuscript
  for (const m of A.memories) {
    const a = pos.get(m.id);
    for (const l of m.links) {
      let b = null, toMs = false;
      if (pos.has(l)) b = pos.get(l);
      else if (A.typeOf(l) === 'chapter' || A.typeOf(l) === 'manuscript') {
        const c = A.get(l); const d = c.lastEdited || c.repo?.lastCommit; if (d) { b = { x: mx, y: y(d), len: 0 }; toMs = true; }
      }
      if (!b) continue;
      const [p, q] = a.y <= b.y ? [a, b] : [b, a];
      const ys = p.y + p.len, ye = q.y;
      const bend = Math.min(60, 14 + Math.abs(q.x - p.x) * 0.15 + (ye - ys) * 0.08);
      const sideX = Math.max(p.x, q.x) + bend;
      const hot = m.id === sel || l === sel;
      sv('path', { d: `M${p.x + 3} ${ys} C ${sideX} ${ys + 6}, ${sideX} ${ye - 6}, ${q.x + 3} ${ye}`, class: 'tie' + (hot ? ' hot' : toMs ? ' ms' : ''), fill: 'none' }, tg);
    }
  }
  G.pos = pos;
  const sp = pos.get(sel); if (sp) sv('rect', { x: sp.x - 8, y: sp.y - 5, width: 16, height: sp.len + 10, class: 'selring' }, marks);
  hint(null);
}

function sing(m) {
  const who = m.with && A.meta.correspondents.find((c) => c.id === m.with);
  const ties = [...m.links.map((l) => ({ id: l, dir: 'to' })), ...(A.backlinks(m.id) || []).filter((b) => A.typeOf(b.from) === 'memory').map((b) => ({ id: b.from, dir: 'from' }))];
  const body = m.turns
    ? m.turns.map((t) => t.who === 'ines' ? `<p class="turn ines">${md(t.text)}</p>` : PARTS[t.who] ? `<p class="turn agent ${t.who}"><span class="who p-${t.who}">${PARTS[t.who].name}</span>${md(t.text)}</p>` : `<p class="turn corr"><span class="who">${esc(t.who)}</span>${md(t.text)}</p>`).join('')
    : m.text.map((p) => `<p>${md(p)}</p>`).join('');
  solo.innerHTML = `
    <div class="shead"><span class="box">${m.date.slice(0, 4)}</span><span class="label">${esc(m.kind)}${m.place ? ' · ' + esc(m.place) : ''}</span></div>
    <div class="sdate">${fmt(m.date)}</div>
    <h2 class="${m.voice === 'correspondent' ? 'corr' : ''}">${esc(m.title)}</h2>
    <div class="ssrc label">${esc(m.source)}${who ? ` · with ${esc(who.name)}, ${esc(who.relation)}` : m.with && PARTS[m.with] ? ` · with ${PARTS[m.with].name}` : ''} · ${m.words} words · <i>verbatim, never rewritten</i></div>
    <div class="stext ${m.voice === 'correspondent' ? 'corr' : ''}">${body}</div>
    ${ties.length ? `<div class="sties"><div class="label">tied to</div>${ties.map((t) => `<a href="${A.typeOf(t.id) === 'memory' ? `#human-memory?id=${t.id}` : A.typeOf(t.id) === 'chapter' ? `#studio?ch=${t.id}` : A.typeOf(t.id) === 'discovery' ? `#discovery?id=${t.id}` : (A.typeOf(t.id) || '').match(/block|text|footnote/) ? `#reader?text=${t.id.split(':')[0]}&at=${t.id}` : '#library'}"><span>${t.dir === 'from' ? '← ' : '→ '}</span>${esc(A.label(t.id) || t.id)}</a>`).join('')}</div>` : ''}`;
  solo.scrollTop = 0;
}

function select(id) {
  sel = id;
  svg.querySelectorAll('.mm').forEach((e) => e.classList.toggle('sel', e.dataset.id === id));
  draw();
  sing(A.get(id));
  solo.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
}

export function show(q) {
  if (q.id && A.get(q.id)) sel = q.id;
  draw(); sing(A.get(sel));
}
export function key(e) {
  if (e.key === 'j' || e.key === 'k' || e.key === 'J' || e.key === 'K') {
    const i = A.memories.findIndex((m) => m.id === sel);
    const n = A.memories[Math.max(0, Math.min(A.memories.length - 1, i + (e.key.toLowerCase() === 'j' ? 1 : -1)))];
    select(n.id);
  }
}
