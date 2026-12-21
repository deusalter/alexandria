// E · Agent Memory — one agent's part, opened. Its hypotheses are written in dynamics: a hairpin whose width
// at each date is its confidence. Her countersign closes one; her cut ends one; an agent's own retreat is al niente.
import { A, el, esc, md, fmt, sv, dayNum, TODAY, inkVar, inkText, PARTS, AGENTS } from './app.js';

const STATUS = {
  open: ['sostenuto', 'open, still sounding'],
  supported: ['crescendo', 'supported by evidence'],
  weakened: ['diminuendo', 'weakened by evidence'],
  'confirmed-by-human': ['countersigned', 'confirmed by her'],
  'rejected-by-human': ['cut', 'rejected by her'],
  abandoned: ['al niente', 'abandoned by the agent itself'],
};
let section, svg, panel, agent = 'claude', sel = null, G;

export function mount(sec) {
  section = sec;
  sec.innerHTML = `<div class="agm"><header class="aghead"></header><svg class="agscore"></svg><article class="agpanel"></article><div class="aghint label"></div></div>`;
  svg = sec.querySelector('.agscore'); panel = sec.querySelector('.agpanel');
  new ResizeObserver(() => { if (sec.classList.contains('on')) draw(); }).observe(sec);
  svg.addEventListener('click', (e) => { const t = e.target.closest('[data-id]'); if (t) { sel = t.dataset.id; draw(); } });
  svg.addEventListener('mouseover', (e) => { const t = e.target.closest('[data-id]'); const h = sec.querySelector('.aghint'); if (!t) return; const it = A.get(t.dataset.id) || kept().find((k) => k.id === t.dataset.id); h.innerHTML = `<i>${esc(it.claim || it.title || it.question || it.gloss || '')}</i>`; });
}

const kept = () => (window.TACET_KEPT || []).filter((k) => k.agent === agent).map((k, i) => ({ id: `kept-${i}`, title: k.gloss, gloss: k.gloss, date: k.date, kept: k }));

function head() {
  const h = section.querySelector('.aghead');
  h.innerHTML = AGENTS.map((a) => { const ag = A.agent(a); return `<button data-a="${a}" class="agbtn ${a}${a === agent ? ' on' : ''}"><span class="nm">${ag.name}</span><span class="tm">${esc(ag.temperament || ag.short || '')}</span></button>`; }).join('')
    ;
  h.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => { agent = b.dataset.a; sel = null; draw(); }));
}

function draw() {
  head();
  const W = section.clientWidth, H = section.clientHeight;
  const mem = A.agent(agent).memory;
  const scoreW = Math.min(W * 0.58, W - 600);
  const x0 = 110, top = 230, bot = H - 78;
  const d0 = dayNum(A.meta.alexandriaSince), d1 = dayNum(TODAY);
  const Y = (iso) => top + (dayNum(iso) - d0) / (d1 - d0) * (bot - top);
  svg.setAttribute('width', scoreW + 20); svg.setAttribute('height', H); svg.innerHTML = '';
  panel.style.left = scoreW + 50 + 'px';
  const ink = inkVar(agent);
  const staves = [{ id: 'u', name: 'understanding', w: 46 }, { id: 'i', name: 'readings', w: 46 }, ...mem.hypotheses.map((h, i) => ({ id: h.id, name: `H${i + 1}`, w: (scoreW - x0 - 46 * 3 - 20) / mem.hypotheses.length, h })), { id: 'r', name: 'research', w: 46 }];
  let x = x0; for (const s of staves) { s.x = x + s.w / 2; x += s.w; }
  G = { Y, staves };
  const g = sv('g', {}, svg);
  // months
  for (let y = 2025; y <= 2026; y++) for (let m = 1; m <= 12; m++) {
    const iso = `${y}-${String(m).padStart(2, '0')}-01`; if (iso < '2025-03-01' || iso > TODAY) continue;
    const yy = Y(iso);
    if (m === 1) sv('rect', { x: x0 - 66, y: yy - 12, width: 50, height: 24, fill: 'none', stroke: 'var(--ink)', 'stroke-width': 2 }, g);
    if (m % 3 === 1 && iso !== '2025-03-01') { const t = sv('text', { x: m === 1 ? x0 - 41 : x0 - 16, y: yy + 5, 'text-anchor': m === 1 ? 'middle' : 'end', class: 'mo' + (m === 1 ? ' strong' : '') }, g); t.textContent = m === 1 ? String(y) : ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m - 1]; }
  }
  sv('rect', { x: x0 - 8, y: bot, width: x - x0 + 2, height: 2, fill: 'var(--ink)' }, g);
  sv('rect', { x: x0 - 8, y: bot + 6, width: x - x0 + 2, height: 6, fill: 'var(--ink)' }, g);
  const td = sv('text', { x: x0 - 16, y: bot + 6, 'text-anchor': 'end', class: 'mo today' }, g); td.textContent = 'today';
  const tt = sv('text', { x: x0 - 16, y: top - 4, 'text-anchor': 'end', class: 'mo today' }, g); tt.textContent = '2 Mar 2025';
  for (const s of staves) {
    if (!s.h) sv('rect', { x: s.x - 5, y: top - 10, width: 10, height: bot - top + 10, fill: ink, 'fill-opacity': .1 }, g);
    else sv('rect', { x: s.x - .75, y: top - 10, width: 1.5, height: bot - top + 10, fill: ink, 'fill-opacity': .35 }, g);
    if (s.h) {
      const b = sv('g', { 'data-id': s.h.id, class: 'hhead' + (sel === s.h.id ? ' on' : '') }, g);
      sv('rect', { x: s.x - 12, y: top - 44, width: 24, height: 20, fill: sel === s.h.id ? 'var(--ink)' : 'none', stroke: 'var(--ink-2)', 'stroke-width': 1.1 }, b);
      const t = sv('text', { x: s.x, y: top - 29, 'text-anchor': 'middle', class: 'hn', fill: sel === s.h.id ? 'var(--ground)' : 'var(--ink-2)' }, b); t.textContent = s.name;
    } else {
      const t = sv('text', { x: s.x + 4, y: top - 18, transform: `rotate(-90 ${s.x + 4} ${top - 18})`, class: 'sn' }, g); t.textContent = s.name;
    }
  }
  const marks = sv('g', {}, svg);
  const S = (id) => staves.find((s) => s.id === id);
  // understanding: every revision is a tick; the line joining them is one belief changing its mind
  mem.understanding.forEach((u, k) => {
    const s = S('u'); const xs = s.x - 16 + (k % 10) * 3.4;
    const dates = [...(u.revisions || []).map((r) => r.date), u.updated].filter(Boolean).sort();
    const mg = sv('g', { 'data-id': u.id, class: 'am' + (sel === u.id ? ' on' : '') }, marks);
    if (dates.length > 1) sv('line', { x1: xs, x2: xs, y1: Y(dates[0]), y2: Y(dates[dates.length - 1]), stroke: ink, 'stroke-width': 1, opacity: .45 }, mg);
    for (const d of dates) sv('rect', { x: xs - 2.5, y: Y(d) - .8, width: 5, height: 1.8, fill: ink }, mg);
    sv('rect', { x: xs - 2, y: Y(dates[0]) - 3, width: 4, height: Y(dates[dates.length - 1]) - Y(dates[0]) + 6, fill: 'transparent' }, mg);
  });
  // readings: the agent's own articulation, length by words
  for (const it of [...mem.interpretations, ...kept()]) {
    const s = S('i'); const y0 = Y(it.date); const len = it.text ? Math.max(6, it.text.split(/\s+/).length / 7) : 10;
    const mg = sv('g', { 'data-id': it.id, class: 'am' + (sel === it.id ? ' on' : '') + (it.kept ? ' kept' : '') }, marks);
    const xs = s.x + ((hashI(it.id) % 5) - 2) * 6;
    drawArt(mg, xs, y0, y0 + len);
    if (it.kept) { sv('circle', { cx: xs, cy: y0 + len / 2, r: 9, fill: 'none', stroke: 'var(--ines)', 'stroke-width': 1 }, mg); }
    sv('rect', { x: xs - 6, y: y0 - 2, width: 12, height: len + 4, fill: 'transparent' }, mg);
  }
  for (const r of mem.research) {
    const s = S('r'); const y0 = Y(r.date); const len = 6 + r.findings.length * 4;
    const mg = sv('g', { 'data-id': r.id, class: 'am' + (sel === r.id ? ' on' : '') }, marks);
    drawArt(mg, s.x, y0, y0 + len);
    sv('rect', { x: s.x - 6, y: y0 - 2, width: 12, height: len + 4, fill: 'transparent' }, mg);
  }
  // hypotheses: hairpins
  for (const s of staves.filter((s) => s.h)) hairpin(marks, s, Y, bot, ink);
  if (!sel) sel = mem.hypotheses.find((h) => h.status === 'rejected-by-human')?.id || mem.hypotheses[0].id;
  svg.querySelectorAll('[data-id]').forEach((e) => e.classList.toggle('on', e.dataset.id === sel));
  showPanel(sel);
  section.querySelector('.aghint').innerHTML = 'a hairpin is a hypothesis: its width at each date is the agent’s confidence. Select any mark.';
}
const hashI = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
function drawArt(g, x, y0, y1) {
  const ink = inkVar(agent);
  if (agent === 'claude') sv('path', { d: `M${x - 1} ${y0} C ${x + 6} ${y0 + 2}, ${x + 6} ${y1 - 2}, ${x - 1} ${y1}`, stroke: ink, 'stroke-width': 1.5, fill: 'none' }, g);
  else if (agent === 'codex') for (let y = y0; y <= y1; y += 4) sv('circle', { cx: x, cy: y, r: 1.3, fill: ink }, g);
  else { let d = `M${x} ${y0}`; for (let y = y0; y <= y1; y += 1.5) d += ` L${(x + Math.sin((y - y0) / 6 * Math.PI) * 2.5).toFixed(1)} ${y.toFixed(1)}`; sv('path', { d, stroke: ink, 'stroke-width': 1.3, fill: 'none' }, g); }
}

function hairpin(parent, s, Y, bot, ink) {
  const h = s.h; const maxHalf = Math.min(s.w / 2 - 4, 22);
  const pts = [{ y: Y(h.created), c: h.history[0]?.confidence ?? h.confidence }];
  for (const p of h.history) pts.push({ y: Y(p.date), c: p.confidence });
  const herDate = h.human?.date;
  let end = bot, endC = h.confidence;
  if (h.status === 'abandoned') { end = Math.min(bot, pts[pts.length - 1].y + 26); endC = 0; }
  else if (h.status === 'rejected-by-human') end = Math.max(pts[pts.length - 1].y, herDate ? Y(herDate) : 0) + 6;
  else if (h.status === 'confirmed-by-human') end = Math.max(pts[pts.length - 1].y, herDate ? Y(herDate) : 0);
  pts.push({ y: end, c: endC });
  pts.sort((a, b) => a.y - b.y);
  const half = (c) => 1 + c * maxHalf;
  const L = pts.map((p) => `${(s.x - half(p.c)).toFixed(1)},${p.y.toFixed(1)}`), R = pts.slice().reverse().map((p) => `${(s.x + half(p.c)).toFixed(1)},${p.y.toFixed(1)}`);
  const mg = sv('g', { 'data-id': h.id, class: 'hp' }, parent);
  // the hairpin is solid: a voice swelling and fading, its width at every date the agent's confidence
  sv('polygon', { points: [...L, ...R].join(' '), fill: ink, 'fill-opacity': h.status === 'abandoned' || h.status === 'rejected-by-human' ? .55 : .9, stroke: 'none' }, mg);
  for (const p of h.history) { const y = Y(p.date); sv('rect', { x: s.x - half(p.confidence) - 5, y: y - 1.5, width: half(p.confidence) * 2 + 10, height: 3, fill: 'var(--ink)' }, mg); }
  if (h.status === 'confirmed-by-human') {        // her countersign: a solid bar from her date to today
    sv('rect', { x: s.x - 2, y: end, width: 4, height: bot - end, fill: 'var(--ines)' }, mg);
    sv('rect', { x: s.x - 9, y: end - 1, width: 18, height: 3, fill: 'var(--ines)' }, mg);
  } else if (h.status === 'rejected-by-human') {  // her cut: a double bar
    sv('rect', { x: s.x - 12, y: end, width: 24, height: 1.4, fill: 'var(--ines)' }, mg);
    sv('rect', { x: s.x - 12, y: end + 4, width: 24, height: 3.2, fill: 'var(--ines)' }, mg);
  } else if (h.status === 'abandoned') {
    const t = sv('text', { x: s.x + 4, y: end + 12, class: 'niente', fill: ink }, mg); t.textContent = 'n';
  }
  const lab = sv('text', { x: s.x, y: (h.status === 'confirmed-by-human' || h.status === 'rejected-by-human' || h.status === 'abandoned') ? end + 22 : bot - 8, 'text-anchor': 'middle', class: 'conf' }, mg);
  lab.textContent = h.confidence.toFixed(2).replace(/^0/, '');
  if (h.status === 'open' || h.status === 'supported' || h.status === 'weakened') lab.setAttribute('y', bot + 30);
  sv('rect', { x: s.x - s.w / 2 + 2, y: pts[0].y - 4, width: s.w - 4, height: end - pts[0].y + 8, fill: 'transparent' }, mg);
}

function refLink(ref) {
  const tp = A.typeOf(ref);
  const href = tp === 'memory' ? `#human-memory?id=${ref}` : tp === 'chapter' ? `#studio?ch=${ref}` : tp === 'discovery' ? `#discovery?id=${ref}` : (tp || '').match(/block|text|footnote/) ? `#reader?text=${ref.split(':')[0]}&at=${ref}` : '#library';
  return `<a href="${href}">${esc(A.label(ref) || ref)}</a>`;
}

function showPanel(id) {
  const it = A.get(id) || kept().find((k) => k.id === id);
  if (!it) return;
  const f = `face-${agent}`;
  const selfP = `<p class="self ${agent}">${md(A.agent(agent).self)}</p>`;
  if (it.kind === 'hypothesis') {
    const [term, gloss] = STATUS[it.status];
    panel.innerHTML = selfP + `<div class="label">${PARTS[agent].name} · hypothesis · since ${fmt(it.created)}</div>
      <div class="dynrow"><span class="term" style="color:${inkText(agent)}">${term}</span><span class="label">${gloss}</span><span class="big">${it.confidence.toFixed(2).replace(/^0/, '')}</span></div>
      <h2 class="${f}">${md(it.claim)}</h2>
      <div class="sect label">its history</div>
      <ol class="hist ${f}">${it.history.map((h) => `<li><span class="d">${fmt(h.date)}</span><span class="c">${h.confidence.toFixed(2).replace(/^0/, '')}</span>${md(h.note)}</li>`).join('')}</ol>
      <div class="sect label">evidence, kept by the agent on both sides</div>
      <ul class="ev ${f}">${it.evidence.map((e) => `<li class="${e.weight > 0 ? 'for' : 'against'}"><span class="w">${e.weight > 0 ? '+' : '−'}</span><span>${md(e.note)} <span class="ref">${refLink(e.ref)}</span></span></li>`).join('')}</ul>
      ${it.human ? `<div class="her"><div class="label">her answer · ${fmt(it.human.date)} · ${esc(it.human.stance)}</div><p>${md(it.human.text)}</p></div>` : `<div class="her none"><div class="label">she has not answered</div></div>`}`;
  } else if (it.kind === 'understanding') {
    panel.innerHTML = selfP + `<div class="label">${PARTS[agent].name} · understanding · updated ${fmt(it.updated)}</div><h2 class="${f}">${esc(it.title)}</h2><div class="prose-a ${f}">${md(it.text)}</div>
      ${it.revisions?.length ? `<div class="sect label">it changed its mind</div><ol class="hist ${f}">${it.revisions.map((r) => `<li><span class="d">${fmt(r.date)}</span>${md(r.note)}</li>`).join('')}</ol>` : ''}`;
  } else if (it.kind === 'interpretation') {
    panel.innerHTML = selfP + `<div class="label">${PARTS[agent].name} · a reading · ${fmt(it.date)} · confidence ${it.confidence.toFixed(2)}</div><h2 class="${f}">${esc(it.title)}</h2><div class="prose-a ${f}">${md(it.text)}</div><div class="sect label">of</div><div class="refs">${refLink(it.target)}</div>`;
  } else if (it.kind === 'research') {
    panel.innerHTML = selfP + `<div class="label">${PARTS[agent].name} · research · ${fmt(it.date)}</div><h2 class="${f}">${esc(it.question)}</h2><div class="prose-a ${f}">${md(it.summary)}</div>
      <ul class="ev ${f}">${it.findings.map((x) => `<li><span class="w">·</span><span>${md(x)}</span></li>`).join('')}</ul>
      <div class="sect label">sources</div><div class="refs">${it.sources.map((s) => `<div>${esc(s.author || '')}${s.author ? ', ' : ''}<i>${esc(s.title)}</i>${s.year ? ' (' + s.year + ')' : ''}${s.ref ? ' · ' + refLink(s.ref) : ''}</div>`).join('')}</div>`;
  } else if (it.kept) {
    panel.innerHTML = selfP + `<div class="label">${PARTS[agent].name} · a cue she kept · ${fmt(it.date)}</div><h2 class="${f}">${md(it.gloss)}</h2><div class="sect label">asked</div><p class="her-q">${esc(it.kept.prompt)}</p><div class="sect label">on</div><p class="prose-a">“${esc(it.kept.quote)}”</p>`;
  }
}

export function show(q) { if (q.agent && AGENTS.includes(q.agent)) { agent = q.agent; sel = null; } if (q.id) sel = q.id; draw(); }
export function key(e) {
  if (e.key === '[' || e.key === ']') { const i = AGENTS.indexOf(agent); agent = AGENTS[(i + (e.key === ']' ? 1 : 2)) % 3]; sel = null; draw(); }
  if (e.key === 'j' || e.key === 'k') {
    const hs = A.agent(agent).memory.hypotheses; const i = hs.findIndex((h) => h.id === sel);
    sel = hs[(i + (e.key === 'j' ? 1 : hs.length - 1)) % hs.length].id; draw();
  }
}
