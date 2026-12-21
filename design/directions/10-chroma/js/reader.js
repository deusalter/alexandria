// READER — the book's light. Sodium by day, indigo by night. Only the letters carry luminance;
// her marks are hue shifts at equal lightness; voices answer in the outer margin on plates of their own process.
import { state, onLight, navigate, foot, toggleNight, positionFor } from './app.js';
import { BAND, VOICES, voiceInk, voiceIso, AGENTS } from './tokens.js';
import { quantise, AGENT_PROCESS, sigil, BAYER8 } from './process.js';
import { diffusePalette, paintIdx, smooth, lerpLab, blur1 } from './field.js';
import { openPlate, makeGloss, travelTo, esc, md } from './summon.js';
import { mix, oklch } from './color.js';

const A = window.ALEXANDRIA;
const TEXTS = ['t-moby-dick-42', 't-phaedrus-274', 't-confessions-10', 't-urn-burial-5', 't-inferno-1', 't-circles'];
const Y0 = 2011, Y1 = 2026;
let R = null; // the live reader

export const sameFamily = (a, b) => (a === 'reader' || a === 'summon') && (b === 'reader' || b === 'summon');

export async function mount(el, ctx) {
  R = { el, ctx, offs: [], plates: [], glosses: [] };
  const textId = ctx.route === 'summon' ? 't-moby-dick-42' : (TEXTS.includes(ctx.sub) ? ctx.sub : 't-moby-dick-42');
  state.lastRef = textId;
  build(textId);
  if (ctx.route === 'summon') await summonDemo();
}
export async function update(ctx) {
  const textId = ctx.route === 'summon' ? 't-moby-dick-42' : (TEXTS.includes(ctx.sub) ? ctx.sub : 't-moby-dick-42');
  if (textId !== R.textId) { teardown(); R.el.innerHTML = ''; build(textId); }
  if (ctx.route === 'summon') await summonDemo();
}
export function unmount() { teardown(); R = null; }
function teardown() { if (!R) return; R.offs.forEach(f => f()); R.offs = []; R.plates.forEach(p => p.stop()); R.plates = []; }

function build(textId) {
  const t = A.get(textId), w = A.get(t.workId);
  R.textId = textId; R.t = t;
  const el = R.el;
  el.innerHTML = `<div class="reader"><div class="r-field"><canvas class="fl"></canvas><canvas class="fr"></canvas></div><div class="r-core">
    <div class="r-texts lab" style="grid-column:3">${TEXTS.map(id => { const x = A.get(id); return `<a href="#reader/${id}" class="${id === textId ? 'on' : ''}">${esc(A.get(x.workId).short)}</a>`; }).join('')}</div>
    <div class="r-inst lab" style="grid-column:5"><button data-k="night">N ${state.night ? 'day' : 'night'}</button><button data-k="luma">L luma</button></div>
    <div class="r-strip"><div class="strip-years"><span>’11</span><span>’26</span></div></div>
    <div class="r-text">
      <header class="r-head">
        <div class="r-kicker lab"><span>${esc(w.author)}</span><span>${esc(w.title)}</span><span>${esc(t.label)}</span><span>${esc(w.yearLabel)}</span></div>
        <h1 class="r-title">${esc(t.title)}</h1>
        <div class="r-sub">${esc(t.source.name)}${t.translator ? ', tr. ' + esc(t.translator) : ''} · ${t.words.toLocaleString('en-GB')} words · ${A.annotationsOn(textId).length} of her marks, ${yearsOf(textId)}</div>
      </header>
      <div class="prose body"></div>
    </div>
    <div class="r-margin"></div>
  </div></div>`;
  const prose = el.querySelector('.prose.body');
  const anns = A.annotationsOn(textId);
  R.anns = anns;
  let first = true;
  for (const b of t.blocks) {
    const node = renderBlock(b, anns, first); first = false; prose.appendChild(node);
  }
  if (t.footnotes && t.footnotes.length) {
    const notes = document.createElement('section'); notes.className = 'r-notes';
    notes.innerHTML = `<canvas class="r-rule px"></canvas><h3 class="lab" style="color:var(--ink-2)">Melville’s notes</h3><div class="prose"></div>`;
    const np = notes.querySelector('.prose');
    for (const fn of t.footnotes) {
      let base = 0;
      fn.paragraphs.forEach((para, i) => {
        const p = document.createElement('p'); p.className = 'fnp first' + (i === 0 ? '' : ''); p.dataset.ref = fn.id; p.dataset.base = base;
        if (i > 0) p.style.textIndent = '1.35em';
        const sub = anns.filter(a => a.target === fn.id).map(a => ({ ...a, start: a.start - base, end: a.end - base })).filter(a => a.end > 0 && a.start < para.length);
        p.innerHTML = (i === 0 ? `<span class="pn">${esc(fn.mark)} ¶${A.get(fn.block).n}</span>` : '') + `<span class="t" data-ref="${fn.id}" data-base="${base}">${segments(para, (fn.em && fn.em[i]) || [], sub)}</span>`;
        np.appendChild(p);
        base += para.length + 2;
      });
    }
    el.querySelector('.r-text').appendChild(notes);
  }
  // interactions
  const scroller = el.querySelector('.reader');
  R.scroller = scroller; R.margin = el.querySelector('.r-margin'); R.core = el.querySelector('.r-core');
  el.querySelector('.r-inst').addEventListener('click', e => {
    const k = e.target.dataset.k; if (k === 'night') toggleNight(); if (k === 'luma') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'L' }));
  });
  scroller.addEventListener('mouseover', hover); scroller.addEventListener('mouseout', hover);
  scroller.addEventListener('mouseup', onSelect);
  scroller.addEventListener('scroll', () => moveBracket(), { passive: true });
  const fore = document.createElement('div'); fore.className = 'fore'; fore.innerHTML = '<canvas class="px"></canvas><div class="bracket"></div><div class="fore-lab lab"></div>'; el.appendChild(fore);
  fore.addEventListener('click', e => { const r = fore.getBoundingClientRect(); const f = (e.clientY - r.top) / r.height; scroller.scrollTo({ top: f * scroller.scrollHeight - scroller.clientHeight / 2, behavior: 'smooth' }); });
  const keyH = onKey; addEventListener('keydown', keyH, true); R.offs.push(() => removeEventListener('keydown', keyH, true));
  R.offs.push(onLight(() => repaint()));
  const rz = () => { layout(); repaint(); }; addEventListener('resize', rz); R.offs.push(() => removeEventListener('resize', rz));
  foot(`${esc(A.get(t.workId).short)} · ${esc(t.label)} · select a phrase to mark it or call a voice · G the passage in the graph`);
  requestAnimationFrame(() => { layout(); repaint(); });
}

function yearsOf(id) {
  const ys = A.annotationsOn(id).map(a => +a.date.slice(0, 4)); if (!ys.length) return 'none yet';
  return `${Math.min(...ys)}–${Math.max(...ys)}`;
}

function renderBlock(b, anns, first) {
  const p = document.createElement(b.type === 'stanza' ? 'div' : 'p');
  p.dataset.ref = b.id;
  const mine = anns.filter(a => a.target === b.id);
  if (b.type === 'stanza') {
    p.className = 'stanza';
    let off = 0; const html = [];
    const joined = b.lines.map(l => l.text).join('\n');
    for (const l of b.lines) {
      const sub = mine.map(a => ({ ...a, start: a.start - off, end: a.end - off })).filter(a => a.end > 0 && a.start < l.text.length);
      html.push(`<span class="ln"><span class="pn">${l.n}</span><span class="t" data-ref="${b.id}" data-base="${off}">${segments(l.text, shiftEm(b.em, off, l.text.length), sub)}</span></span>`);
      off += l.text.length + 1;
    }
    p.innerHTML = html.join('');
    return p;
  }
  const text = b.text;
  p.className = (first ? 'first ' : '') + (/^[“‘"']/.test(text) ? 'hang' : '');
  const spk = b.type === 'speech' ? `<span class="spk lab">${esc(b.speaker)}</span>` : '';
  p.innerHTML = `<span class="pn">¶${b.n}</span>${spk}<span class="t" data-ref="${b.id}" data-base="0">${segments(text, b.em || [], mine)}</span>${(b.fn || []).length ? '' : ''}`;
  if (b.type === 'speech') p.classList.add('speech');
  return p;
}
function shiftEm(em, off, len) { return (em || []).map(([s, e]) => [s - off, e - off]).filter(([s, e]) => e > 0 && s < len); }

function segments(text, em, anns) {
  const cuts = new Set([0, text.length]);
  em.forEach(([s, e]) => { cuts.add(Math.max(0, s)); cuts.add(Math.min(text.length, e)); });
  anns.forEach(a => { cuts.add(Math.max(0, a.start)); cuts.add(Math.min(text.length, a.end)); });
  const cs = [...cuts].sort((a, b) => a - b); let out = '';
  for (let i = 0; i < cs.length - 1; i++) {
    const s = cs[i], e = cs[i + 1]; if (e <= s) continue;
    let seg = esc(text.slice(s, e));
    if (em.some(([a, b]) => a <= s && b >= e)) seg = `<em>${seg}</em>`;
    const on = anns.filter(a => a.start <= s && a.end >= e);
    if (on.length) {
      const kinds = on.map(a => 'k-' + a.kind).join(' ');
      seg = `<span class="hl ${kinds}" data-a="${on.map(a => a.id).join(' ')}">${seg}</span>`;
    }
    out += seg;
  }
  return out;
}

// ── layout of the margin and the attention strip ─────────────────
function relTop(node, host) { const c = (host || R.margin).getBoundingClientRect(), r = node.getBoundingClientRect(); return r.top - c.top; }
function layout() {
  if (!R) return;
  const margin = R.margin;
  margin.querySelectorAll('.note').forEach(n => n.remove());
  // her notes (highlights without a note are left to the strip and the tint)
  const items = [];
  for (const a of R.anns) {
    if (!a.note) continue;
    const span = R.core.querySelector(`.hl[data-a~="${a.id}"]`); if (!span) continue;
    const n = document.createElement('div');
    n.className = `note k-${a.kind}`; n.dataset.a = a.id;
    const links = (a.links || []).map(id => `<span class="x">→ ${esc(A.label(id) || id)}</span>`).join('<br>');
    const kindWord = { note: 'note', crossref: 'cross-reference', objection: 'objection', question: 'question', highlight: 'mark' }[a.kind];
    n.innerHTML = `<div class="who lab"><span class="sg"></span><span>Ines</span><span class="k">${A.formatDate(a.date)} · ${kindWord}</span></div><div class="body">${md(a.note)}${links ? '<div style="margin-top:3px">' + links + '</div>' : ''}</div>`;
    n.querySelector('.sg').appendChild(sigil('human', voiceInk('human', state.ground), null));
    margin.appendChild(n);
    items.push({ el: n, want: relTop(span) - 2 });
  }
  R.plates.forEach(p => items.push({ el: p.plate, want: p.want, fixed: true }));
  R.glosses.forEach(g => items.push({ el: g.el, want: g.want }));
  placeStack(items);
  drawStrip();
  queueField();
}
function placeStack(items) {
  items.sort((a, b) => a.want - b.want || (a.fixed ? -1 : 1));
  let y = -Infinity;
  for (const it of items) {
    const top = Math.max(it.want, y);
    it.el.style.top = top + 'px';
    y = top + it.el.offsetHeight + 18;
  }
}
R && 0;

// the attention strip: one column per year 2011–2026 beside every paragraph.
// Her marks are solid (she is continuous); an agent's are in its own process.
function drawStrip() {
  const strip = R.core.querySelector('.r-strip');
  strip.querySelectorAll('canvas').forEach(c => c.remove());
  const g = state.ground, inkH = voiceInk('human', g), base = mix(state.ink, g, 0.86);
  const blocks = R.core.querySelectorAll('.r-text [data-ref]');
  const seen = new Set();
  blocks.forEach(b => {
    if (b.tagName === 'SPAN') return;
    const ref = b.dataset.ref; if (seen.has(ref + b.dataset.base)) return; seen.add(ref + b.dataset.base);
    const top = relTop(b, strip), h = b.offsetHeight; if (!h) return;
    const cell = 4, W = 16, H = Math.max(1, Math.round(h / cell));
    const cv = document.createElement('canvas'); cv.className = 'strip-cv'; cv.width = W; cv.height = H;
    cv.style.top = top + 'px'; cv.style.height = H * cell + 'px';
    const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H);
    // faint year lattice: one dot per column per paragraph top row, the strip's own ruler
    const set = (x, y, c) => { const i = (y * W + x) * 4; img.data[i] = c.rgb[0]; img.data[i + 1] = c.rgb[1]; img.data[i + 2] = c.rgb[2]; img.data[i + 3] = 255; };
    const bRect = b.getBoundingClientRect();
    for (const a of R.anns.filter(a => a.target === ref)) {
      const x = +a.date.slice(0, 4) - Y0; if (x < 0 || x >= W) continue;
      const spans = b.querySelectorAll(`.hl[data-a~="${a.id}"]`);
      let y0 = H, y1 = 0;
      spans.forEach(s => { for (const r of s.getClientRects()) { y0 = Math.min(y0, Math.floor((r.top - bRect.top) / cell)); y1 = Math.max(y1, Math.ceil((r.bottom - bRect.top) / cell)); } });
      if (y0 >= y1) { y0 = 0; y1 = H; }
      for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) set(x, y, inkH);
    }
    // agents: glosses that live on this block
    for (const gl of R.glosses.filter(gl => gl.ref === ref)) {
      const x = W - 1 - AGENTS.indexOf(gl.agent) * 0; const col = voiceInk(gl.agent, g);
      const lv = quantise(AGENT_PROCESS[gl.agent], 1, H, () => 0.55, 2, { ox: 3 });
      for (let y = 0; y < H; y++) if (lv[y]) set(15, y, col);
    }
    ctx.putImageData(img, 0, 0);
    strip.appendChild(cv);
  });
}

function repaint() {
  if (!R) return;
  queueField();
  drawFore();
  const rule = R.core.querySelector('.r-rule');
  if (rule) { const lv = quantise('continuous', 30, 1, () => 1, 2); rule.width = 30; rule.height = 1; const c = rule.getContext('2d'); c.fillStyle = voiceInk('human', state.ground).hex; c.fillRect(0, 0, 30, 1); }
  R.core.querySelectorAll('.note .sg, .gloss .sg').forEach(s => { const host = s.closest('[data-agent]'); const v = host ? host.dataset.agent : 'human'; s.innerHTML = ''; s.appendChild(sigil(v, voiceInk(v, state.ground), null)); });
  R.plates.forEach(p => p.redraw());
  drawStrip();
  R.el.querySelector('.r-inst [data-k="night"]').textContent = `N ${state.night ? 'day' : 'night'}`;
}

// ── the field: the chapter's attention, dispersed to the window's edges ─────────────────
// Each row of the field stands beside a row of the text. Where nobody has attended, the field is the book's own
// light deepening away from the leaf; where she or an agent attended, their light is added at that height.
// Where an agent is speaking, the ground itself turns its colour on both sides, with no edge.
// The leaf (text, strip, margin) is never touched: the letters keep a calm ground.
const FV = ['human', 'claude', 'codex', 'antigravity'];
let fieldRAF = 0;
export function queueField() { cancelAnimationFrame(fieldRAF); fieldRAF = requestAnimationFrame(paintField); }
function paintField() {
  if (!R) return;
  const host = R.el.querySelector('.r-field'); if (!host) return;
  const sc = R.scroller, core = R.core.getBoundingClientRect(), er = R.el.getBoundingClientRect();
  const cell = 4, Hpx = sc.scrollHeight, H = Math.ceil(Hpx / cell);
  host.style.height = Hpx + 'px';
  const base = sc.getBoundingClientRect().top - sc.scrollTop;
  const att = FV.map(() => new Float32Array(H)), spk = FV.map(() => new Float32Array(H));
  const add = (arr, node, w, pad = 0) => { for (const r of node.getClientRects()) { const a = Math.floor((r.top - base) / cell) - pad, b = Math.ceil((r.bottom - base) / cell) + pad; for (let y = Math.max(0, a); y < Math.min(H, b); y++) arr[y] += w; } };
  R.core.querySelectorAll('.r-text .hl').forEach(n => { const v = FV.findIndex(l => n.classList.contains('a-' + l)); add(att[v > 0 ? v : 0], n, 1); });
  R.core.querySelectorAll('.r-margin .note').forEach(n => add(att[0], n, 0.35));
  R.core.querySelectorAll('.r-margin .gloss').forEach(n => { const v = FV.findIndex(l => n.classList.contains('v-' + l)); if (v > 0) add(att[v], n, 0.8); });
  R.plates.forEach(p => { const v = FV.indexOf(p.agent); if (v > 0) add(spk[v], p.plate, 1, 4); });
  const sa = att.map(a => blur1(a, 9)), ss = spk.map(a => blur1(a, 5));
  const g = state.ground, dark = g.L < 0.5;
  const deep = dark ? oklch(g.L + 0.12, Math.min(0.2, g.C + 0.04), g.h + 16) : oklch(g.L - 0.2, g.C + 0.03, g.h - 30);
  const vc = FV.map(v => oklch(dark ? 0.6 : 0.64, 0.21, VOICES[v].hue));
  const iso = FV.map(v => v === 'human' ? g : voiceIso(v, g, 0.09));
  const pal = [g, mix(g, deep, 0.5), deep, ...vc, ...vc.map(c => mix(c, deep, 0.5)), ...vc.map(c => mix(c, g, 0.5)), ...iso.slice(1), ...iso.slice(1).map(c => mix(c, vc[1], 0.4))];
  // per row: the voice light, and how much of it
  const rowLab = new Array(H), rowAmt = new Float32Array(H), rowIso = new Array(H), rowIsoK = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    let tot = 0, L = 0, a = 0, b = 0, sp = 0, spv = -1;
    for (let v = 0; v < 4; v++) { const w = sa[v][y]; tot += w; L += vc[v].lab[0] * w; a += vc[v].lab[1] * w; b += vc[v].lab[2] * w; if (ss[v][y] > sp) { sp = ss[v][y]; spv = v; } }
    let lab = tot > 0 ? [L / tot, a / tot, b / tot] : deep.lab, amt = Math.min(1, tot * 1.25);
    if (sp > 0.02) { const k = Math.min(1, sp * 1.4); lab = lerpLab(lab, vc[spv].lab, tot > 0 ? k : 1); amt = Math.max(amt, k); }
    rowLab[y] = lab; rowAmt[y] = amt;
    // where an agent speaks, the field starts from the light under its words, so the two are one ground
    if (spv > 0 && sp > 0.02) { rowIso[y] = iso[spv].lab; rowIsoK[y] = Math.min(1, sp * 1.6); }
  }
  const paint = (cv, x0, x1, side) => {
    const W = Math.max(0, Math.ceil((x1 - x0) / cell));
    cv.style.left = x0 + 'px'; cv.style.width = W * cell + 'px'; cv.style.height = H * cell + 'px';
    if (!W) { cv.width = 0; return; }
    const idx = diffusePalette(W, H, (x, y) => {
      const d = side < 0 ? W - 1 - x : x, t = smooth(0, 24, d);
      const start = side > 0 && rowIsoK[y] ? lerpLab(g.lab, rowIso[y], rowIsoK[y]) : g.lab;
      return lerpLab(lerpLab(start, deep.lab, t * 0.8), rowLab[y], rowAmt[y] * t * 0.95);
    }, pal);
    paintIdx(cv, W, H, idx, pal);
  };
  paint(host.querySelector('.fl'), 0, core.left - er.left - 10, -1);
  paint(host.querySelector('.fr'), core.right - er.left + 14, er.width, 1);
}

// ── hover linking ─────────────────
function hover(e) {
  const on = e.type === 'mouseover';
  const hl = e.target.closest('.hl'), note = e.target.closest('.note');
  const ids = hl ? hl.dataset.a.split(' ') : note ? [note.dataset.a] : null;
  if (!ids) return;
  ids.forEach(id => {
    R.core.querySelectorAll(`.hl[data-a~="${id}"]`).forEach(s => s.classList.toggle('hot', on));
    R.core.querySelectorAll(`.note[data-a="${id}"]`).forEach(s => s.classList.toggle('hot', on));
  });
}

// ── selection → the call ─────────────────
let callEl = null, callSel = null;
function closeCall() { if (callEl) callEl.remove(); callEl = null; }
function onSelect() {
  setTimeout(() => {
    const sel = getSelection(); if (!sel || sel.isCollapsed) { closeCall(); return; }
    const r = sel.getRangeAt(0);
    const t0 = r.startContainer.parentElement && r.startContainer.parentElement.closest('.t');
    const t1 = r.endContainer.parentElement && r.endContainer.parentElement.closest('.t');
    if (!t0 || t0 !== t1) { closeCall(); return; }
    const quote = sel.toString().trim(); if (quote.length < 2) return;
    const off = textOffset(t0, r.startContainer, r.startOffset) + (+t0.dataset.base || 0);
    callSel = { ref: t0.dataset.ref, quote, start: off, end: off + sel.toString().length, range: r.cloneRange(), t: t0 };
    showCall(r);
  }, 0);
}
function textOffset(root, node, offset) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n, acc = 0;
  while ((n = w.nextNode())) { if (n === node) return acc + offset; acc += n.data.length; }
  return acc;
}
function showCall(range) {
  closeCall();
  const rects = range.getClientRects(), last = rects[rects.length - 1], core = R.core.getBoundingClientRect();
  callEl = document.createElement('div'); callEl.className = 'call';
  const g = state.ground;
  const btn = (k, v, label) => `<button data-v="${v}"><span class="sg" data-v="${v}"></span>${label}<b>${k}</b></button>`;
  callEl.innerHTML = btn('M', 'human', 'mark') + '<span class="sep"></span>' + btn('C', 'claude', '@claude') + btn('X', 'codex', '@codex') + btn('A', 'antigravity', '@antigravity');
  callEl.querySelectorAll('.sg').forEach(s => s.appendChild(sigil(s.dataset.v, voiceIso(s.dataset.v, state.ink, 0.2), state.ink)));
  callEl.style.left = Math.max(0, last.right - core.left - 360) + 'px'; void 0;
  callEl.style.top = (last.bottom - core.top + 10) + 'px';
  R.core.appendChild(callEl);
  callEl.addEventListener('mousedown', e => e.preventDefault());
  callEl.addEventListener('click', e => { const b = e.target.closest('button'); if (b) choose(b.dataset.v); });
}
function choose(v) {
  if (!callSel) return;
  const sel = callSel; closeCall(); getSelection().removeAllRanges();
  const span = wrapRange(sel.range, v === 'human' ? 'hl k-highlight hot' : 'hl call-span a-' + v);
  if (v === 'human') { setTimeout(() => span.classList.remove('hot'), 600); return; }
  call(v, { ...sel, span });
}
function wrapRange(range, cls) {
  const span = document.createElement('span'); span.className = cls; span.dataset.a = 'new-' + Date.now();
  try { range.surroundContents(span); } catch { const frag = range.extractContents(); span.appendChild(frag); range.insertNode(span); }
  return span;
}

function call(agent, sel, opts = {}) {
  const want = relTop(sel.span) - 16;
  const P = openPlate({
    agent, margin: R.margin, top: want, ref: sel.ref, quote: sel.quote, textId: R.textId,
    prompt: opts.prompt, recordedLabel: opts.recordedLabel, instant: opts.instant,
    layout: () => layout(),
    onAct: (a, P) => act(a, P),
  });
  P.want = want; P.sel = sel;
  R.plates.push(P); R.active = P;
  layout();
  return P;
}
function act(a, P) {
  if (!P) return;
  if (a === 'dismiss') {
    P.stop(); P.plate.remove(); R.plates = R.plates.filter(x => x !== P);
    const s = P.sel.span; if (s && s.classList.contains('call-span')) s.replaceWith(...s.childNodes);
    R.active = null; layout(); return;
  }
  // fold (and keep / contest) leave a gloss
  P.stop(); P.plate.remove(); R.plates = R.plates.filter(x => x !== P); R.active = null;
  const span = P.sel.span; if (span) span.classList.remove('call-span');
  const gl = makeGloss(P.agent, P.data.residue.gloss, P.want + 16, R.margin);
  const rec = { el: gl, want: P.want + 16, agent: P.agent, ref: P.sel.ref };
  R.glosses.push(rec); layout();
  const stamp = gl.querySelector('.stamp');
  if (a === 'keep') {
    stamp.textContent = `kept · travelling to ${VOICES[P.agent].label}’s memory`;
    travelTo(gl, P.agent).then(() => { stamp.textContent = `kept · in ${VOICES[P.agent].label}’s memory${(P.data.residue.memory || []).length ? ' · ' + P.data.residue.memory.join(', ') : ''}`; });
  } else if (a === 'contest') {
    gl.classList.add('contested'); stamp.innerHTML = `<span style="color:var(--v-human)">contested by Ines · ${A.formatDate(A.meta.today)}</span>`;
  } else stamp.textContent = `folded · ${A.formatDate(A.meta.today)} · K keep · X contest`;
  R.lastGloss = rec;
}
function onKey(e) {
  if (!R) return;
  if (callEl) {
    const m = { m: 'human', c: 'claude', x: 'codex', a: 'antigravity' }[e.key.toLowerCase()];
    if (m) { e.preventDefault(); e.stopPropagation(); choose(m); return; }
    if (e.key === 'Escape') { closeCall(); return; }
  }
  const P = R.active;
  if (P && P.done) {
    const m = { k: 'keep', x: 'contest', escape: 'fold', d: 'dismiss' }[e.key.toLowerCase()];
    if (m) { e.preventDefault(); e.stopPropagation(); act(m, P); return; }
  }
  if ((e.key === 'g' || e.key === 'G') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); toGraph(); }
}
// G: the passage at the reading line becomes one point of light in the archive (passage -> node)
function toGraph() {
  const mid = innerHeight * 0.42; let best = null, bd = 1e9;
  for (const t of R.core.querySelectorAll('.r-text .t[data-ref]')) { const r = t.getBoundingClientRect(); const d = r.top > mid ? r.top - mid : r.bottom < mid ? mid - r.bottom : 0; if (d < bd) { bd = d; best = t; } }
  if (!best) return;
  const ref = best.dataset.ref, r = (best.closest('p, .ln, .stanza') || best).getBoundingClientRect();
  const v = document.createElement('div'); v.className = 'to-node';
  v.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
  document.body.appendChild(v);
  const cx = innerWidth / 2 - 4, cy = innerHeight / 2 - 4;
  // octave steps, not a tween: the block halves its resolution until it is a single cell
  const frames = []; for (let k = 0; k <= 6; k++) { const f = k / 6, w = Math.max(8, r.width * Math.pow(0.42, k)), h = Math.max(8, r.height * Math.pow(0.42, k)); frames.push({ left: (r.left + (cx - r.left) * f) + 'px', top: (r.top + (cy - r.top) * f) + 'px', width: w + 'px', height: h + 'px', easing: 'steps(1, end)' }); }
  document.body.classList.add('leaving-for-graph');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const anim = v.animate(frames, { duration: reduce ? 1 : 560, fill: 'forwards' });
  const stop = e => { if (e.key === 'Escape') anim.cancel(); };
  addEventListener('keydown', stop);
  anim.finished.then(() => { removeEventListener('keydown', stop); location.hash = '#graph/' + ref; setTimeout(() => { v.remove(); document.body.classList.remove('leaving-for-graph'); }, 220); })
    .catch(() => { removeEventListener('keydown', stop); v.remove(); document.body.classList.remove('leaving-for-graph'); });
}

// ── #summon: Claude called to Melville's first footnote, as recorded (s-01) ─────
async function summonDemo() {
  const s = A.get('s-01');
  const t = R.core.querySelector(`.t[data-ref="${s.anchor.ref}"]`);
  if (!t) return;
  // select the anchored quote in the DOM
  const full = t.textContent, i = full.indexOf(s.anchor.quote);
  const range = rangeFor(t, i, i + s.anchor.quote.length);
  const span = wrapRange(range, 'hl call-span a-claude');
  // scroll so the footnote sits in the upper third
  const y = relTop(span) - 220;
  R.scroller.scrollTop = y;
  await new Promise(r => setTimeout(r, 80));
  // an earlier answer from another voice is still on the page: Codex, counted, two paragraphs up
  const t26 = R.core.querySelector(`.t[data-ref="t-moby-dick-42:4"]`);
  if (t26 && !R.glosses.length) {
    const q = 'an abhorrent mildness';
    const j = t26.textContent.indexOf(q);
    if (j >= 0) {
      const sp = R.core.querySelector('.hl[data-a~="a-004"]') || wrapRange(rangeFor(t26, j, j + q.length), 'hl a-codex');
      sp.classList.add('a-codex');
      const P0 = call('codex', { ref: 't-moby-dick-42:4', quote: q, span: sp }, { instant: true, recordedLabel: 'called · 11 Dec 2026' });
      act('fold', P0);
      R.lastGloss.el.querySelector('.stamp').textContent = 'folded · 11 Dec 2026';
    }
  }
  call('claude', { ref: s.anchor.ref, quote: s.anchor.quote, span }, { prompt: s.prompt, recordedLabel: 'called · ' + A.formatDate(A.meta.today) });
}
function rangeFor(root, a, b) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n, acc = 0; const r = document.createRange(); let set = false;
  while ((n = w.nextNode())) {
    const len = n.data.length;
    if (!set && a <= acc + len) { r.setStart(n, a - acc); set = true; }
    if (set && b <= acc + len) { r.setEnd(n, b - acc); break; }
    acc += len;
  }
  return r;
}

// ── the fore-edge: the whole chapter mapped to the window's height, one lane per voice.
// Her marks are solid; each agent's are in its own process. A bracket shows where you are.
const LANES = ['human', 'claude', 'codex', 'antigravity'];
function drawFore() {
  if (!R) return;
  const fore = R.el.querySelector('.fore'); if (!fore) return;
  const cv = fore.querySelector('canvas'), cell = 4, laneW = 3, gapW = 1;
  const H = Math.floor(fore.clientHeight / cell), W = LANES.length * (laneW + gapW) - gapW;
  if (!W || !H) return;
  cv.width = W; cv.height = H; cv.style.width = W * cell + 'px'; cv.style.height = H * cell + 'px';
  const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H);
  const sh = R.scroller.scrollHeight, base = R.scroller.getBoundingClientRect().top - R.scroller.scrollTop;
  const dens = LANES.map(() => new Float32Array(H));
  const add = (v, node) => { for (const r of node.getClientRects()) { const a = Math.floor((r.top - base) / sh * H), b = Math.ceil((r.bottom - base) / sh * H); for (let y = Math.max(0, a); y < Math.min(H, Math.max(a + 1, b)); y++) dens[v][y] += 1; } };
  R.core.querySelectorAll('.r-text .hl').forEach(s => add(0, s));
  R.core.querySelectorAll('.hl.a-claude, .hl.a-codex, .hl.a-antigravity').forEach(s => { const v = LANES.findIndex(l => s.classList.contains('a-' + l)); if (v > 0) add(v, s); });
  const g = state.ground;
  LANES.forEach((v, li) => {
    const lane = voiceIso(v, g, 0.1), mark = voiceInk(v, g);
    const lv = quantise(AGENT_PROCESS[v], laneW, H, (x, y) => Math.min(1, dens[li][y] * (v === 'human' ? 1 : 0.6)), 2, { ox: li * 7 });
    for (let y = 0; y < H; y++) for (let x = 0; x < laneW; x++) {
      const c = lv[y * laneW + x] ? mark : lane, i = (y * W + li * (laneW + gapW) + x) * 4;
      img.data[i] = c.rgb[0]; img.data[i + 1] = c.rgb[1]; img.data[i + 2] = c.rgb[2]; img.data[i + 3] = 255;
    }
  });
  ctx.putImageData(img, 0, 0);
  fore.querySelector('.fore-lab').innerHTML = LANES.map(v => '<span></span>').join('');
  fore.querySelectorAll('.fore-lab span').forEach((s, i) => s.appendChild(sigil(LANES[i], voiceInk(LANES[i], g), null)));
  moveBracket();
}
function moveBracket() {
  if (!R) return; const fore = R.el.querySelector('.fore'); if (!fore) return;
  const s = R.scroller, h = fore.clientHeight, b = fore.querySelector('.bracket');
  b.style.top = (s.scrollTop / s.scrollHeight * h) + 'px'; b.style.height = Math.max(8, s.clientHeight / s.scrollHeight * h) + 'px';
}
