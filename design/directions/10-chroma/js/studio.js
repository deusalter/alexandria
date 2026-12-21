// STUDIO — her own band at writing lightness: coral by day, astronomer's red by night.
// The manuscript is hers, so nothing in it is quantised. Agents are called by typing @name and a question.
import { state, onLight, foot, toggleNight } from './app.js';
import { VOICES, voiceInk, voiceIso, AGENTS, BAND } from './tokens.js';
import { quantise, sigil, AGENT_PROCESS } from './process.js';
import { mix, oklch } from './color.js';
import { openPlate, makeGloss, travelTo, esc, md } from './summon.js';

const A = window.ALEXANDRIA;
let S = null;
const MSS = ['ms-unlit', 'ms-datum', 'ms-doubtful'];

export async function mount(el, ctx) {
  S = { el, offs: [], plates: [], glosses: [] };
  build(ctx.sub && A.get(ctx.sub) ? ctx.sub : 'ms-unlit/07');
  state.lastRef = ctx.sub && A.get(ctx.sub) ? ctx.sub : 'ms-unlit/07';
}
export async function update(ctx) { teardown(); S.el.innerHTML = ''; build(ctx.sub && A.get(ctx.sub) ? ctx.sub : 'ms-unlit/07'); }
export function unmount() { teardown(); S = null; }
function teardown() { if (!S) return; S.offs.forEach(f => f()); S.offs = []; S.plates.forEach(p => p.stop()); S.plates = []; S.glosses = []; }

function paragraphsOf(ch) { return ch.text || ch.opening || []; }

function build(chId) {
  const ch = A.get(chId), ms = A.get(ch.manuscriptId);
  S.ch = ch; S.ms = ms;
  const paras = paragraphsOf(ch);
  const part = ms.parts ? ms.parts.find(p => p.n === ch.part) : null;
  const commits = (ms.repo.recentCommits || []).filter(c => new RegExp('ch0?' + ch.n + '\\b').test(c.message));
  S.el.innerHTML = `<canvas class="sfield"></canvas>
  <aside class="ms-spec"><div class="ms-head lab">${MSS.map(id => `<a href="#studio/${firstFull(id)}" class="${id === ms.id ? 'on' : ''}">${esc(A.get(id).title)}</a>`).join('')}</div><div class="ms-rows"></div><div class="ms-legend lab"></div></aside>
  <div class="reader studio"><div class="r-core">
    <div class="r-inst lab" style="grid-column:5"><button data-k="night">N ${state.night ? 'day' : 'night'}</button><button data-k="luma">L luma</button></div>
    <div class="r-strip"></div>
    <div class="r-text">
      <header class="r-head">
        <div class="r-kicker lab"><span>${esc(ms.title)}</span>${part ? `<span>Part ${['', 'One', 'Two', 'Three'][part.n] || part.n} · ${esc(part.title)}</span>` : ''}<span>Chapter ${ch.n}</span><span>${esc(ch.status)}</span></div>
        <h1 class="r-title">${esc(ch.title)}</h1>
        <div class="r-sub">${ch.formerTitle ? `formerly “${esc(ch.formerTitle)}” · ` : ''}<span class="wc">${ch.words.toLocaleString('en-GB')}</span> words · last edited ${ch.lastEdited ? A.formatDate(ch.lastEdited) : '—'} · ${esc(ms.repo.branch)} @ ${esc(ms.repo.head)}</div>
      </header>
      <div class="prose body ms" contenteditable="true" spellcheck="false">${paras.map((p, i) => `<p class="${i === 0 ? 'first' : ''}${/^[“‘—]/.test(p) ? ' hang' : ''}">${md(p)}</p>`).join('')}${ch.hasFullText ? '' : `<p class="tail lab" contenteditable="false">The rest of this chapter is in the repository and not yet ingested here (${ch.words.toLocaleString('en-GB')} words). ${esc(ch.summary)}</p>`}</div>
    </div>
    <div class="r-margin">
      <div class="commits">${commits.length ? `<div class="lab" style="color:var(--ink-2);margin-bottom:8px">the repository on this chapter</div>` + commits.map(c => `<div class="cm"><span class="lab h">${c.hash} · ${A.formatDate(c.date)}</span><span class="m">${esc(c.message)}</span></div>`).join('') : ''}</div>
    </div>
  </div></div>`;
  S.scroller = S.el.querySelector('.reader'); S.core = S.el.querySelector('.r-core'); S.margin = S.el.querySelector('.r-margin');
  S.ed = S.el.querySelector('.prose.ms');
  S.el.querySelector('.r-inst').addEventListener('click', e => { const k = e.target.dataset.k; if (k === 'night') toggleNight(); if (k === 'luma') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'L' })); });
  S.ed.addEventListener('input', onInput);
  S.ed.addEventListener('keydown', onEdKey);
  const kh = onKey; addEventListener('keydown', kh, true); S.offs.push(() => removeEventListener('keydown', kh, true));
  S.offs.push(onLight(() => repaint()));
  const rz = () => repaint(); addEventListener('resize', rz); S.offs.push(() => removeEventListener('resize', rz));
  foot(`${esc(ms.title)} · ch. ${ch.n} · type to write · @claude, @codex or @antigravity then a question, Enter`);
  requestAnimationFrame(() => { layoutMargin(); repaint(); });
}
function firstFull(msId) { const m = A.get(msId); const c = m.chapters.find(c => c.hasFullText) || m.chapters.find(c => c.opening); return c.id; }

function relTop(node) { const c = S.margin.getBoundingClientRect(), r = node.getBoundingClientRect(); return r.top - c.top; }
function layoutMargin() {
  const items = [];
  const cm = S.margin.querySelector('.commits'); const cmH = cm ? cm.offsetHeight : 0;
  S.plates.forEach(p => items.push({ el: p.plate, want: relTop(p.anchor) - 16 }));
  S.glosses.forEach(g => items.push({ el: g.el, want: relTop(g.anchor) }));
  items.sort((a, b) => a.want - b.want);
  let y = cmH + 24;
  for (const it of items) { const t = Math.max(it.want, y); it.el.style.top = t + 'px'; y = t + it.el.offsetHeight + 18; }
}
// The studio's field is hers, so it is continuous light: no dither anywhere in it.
// Left: the whole manuscript as a spectrum of chapters, one band per chapter down the full height of the window.
// Each band is her light emitted from the window's edge; its reach is the chapter's length in words, its chroma is
// how recently she worked on it, and its form is its state (solid revised, open drafted, a thread when stalled,
// nothing but a hairline when unwritten). Right: her coral turning towards the reader's sodium, the next place on the band.
function repaint() {
  if (!S) return;
  const cv = S.el.querySelector('canvas.sfield'), W = S.el.clientWidth, H = S.el.clientHeight; if (!W || !H) return;
  cv.width = W; cv.height = H; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const ctx = cv.getContext('2d'), g = state.ground, core = S.core.getBoundingClientRect(), er = S.el.getBoundingClientRect();
  const fw = Math.max(200, core.left - er.left - 28), today = new Date(A.meta.today);
  const chs = S.ms.chapters, top = 150, rowH = (H - top - 28) / chs.length, max = Math.max(...chs.map(c => c.words));
  const dark = g.L < 0.5;
  const rows = S.el.querySelector('.ms-rows'); rows.innerHTML = '';
  rows.style.width = fw + 'px';
  chs.forEach((c, i) => {
    const y = top + i * rowH, h = Math.max(3, rowH - 3);
    const age = c.lastEdited ? (today - new Date(c.lastEdited)) / 864e5 : 9999, attn = Math.max(0, 1 - age / 540);
    const on = c.id === S.ch.id;
    const light = oklch(dark ? 0.42 : 0.72, 0.04 + 0.15 * attn + (on ? 0.03 : 0), 33); // light enough that ink on it stays above 6:1
    const reach = c.status === 'unwritten' ? 0 : Math.max(24, (c.words / max) * fw);
    const grad = ctx.createLinearGradient(0, 0, reach, 0);
    grad.addColorStop(0, light.hex); grad.addColorStop(0.7, mix(light, g, 0.25).hex); grad.addColorStop(1, g.hex);
    ctx.fillStyle = grad;
    if (c.status === 'stalled') ctx.fillRect(0, y + h / 2 - 1.5, reach, 3);
    else if (c.status === 'drafted') { ctx.fillRect(0, y, reach, 3); ctx.fillRect(0, y + h - 3, reach, 3); ctx.globalAlpha = 0.35; ctx.fillRect(0, y, reach, h); ctx.globalAlpha = 1; }
    else if (c.status !== 'unwritten') ctx.fillRect(0, y, reach, h);
    else { ctx.fillStyle = mix(state.ink, g, 0.7).hex; ctx.fillRect(0, y + h / 2, 40, 1); }
    if (on) { ctx.fillStyle = state.ink.hex; ctx.fillRect(fw - 6, y, 4, h); }
    const a = document.createElement('a'); a.href = '#studio/' + c.id; a.className = 'ms-row s-' + c.status + (on ? ' on' : '') + (c.text || c.opening ? '' : ' closed');
    a.style.top = y + 'px'; a.style.height = h + 'px';
    a.innerHTML = `<span class="t">${esc(c.title)}</span><span class="n lab">${String(c.n).padStart(2, '0')}</span>`;
    rows.appendChild(a);
  });
  // right: towards the reader's light
  const nx = core.right - er.left + 30, next = BAND.find(p => p.id === 'reader'), nl = ((state.night && next.night) ? next.night : next.day).ground;
  const rg = ctx.createLinearGradient(nx, 0, W, 0); rg.addColorStop(0, g.hex); rg.addColorStop(1, mix(g, nl, 0.85).hex);
  ctx.fillStyle = rg; ctx.fillRect(nx, 0, W - nx, H);
  S.el.querySelector('.ms-legend').innerHTML = `${S.ms.chapters.length} chapters · reach = words · colour = how recently · solid revised, open drafted, a thread stalled`;
  S.el.querySelectorAll('.gloss .sg').forEach(s => { const v = s.closest('[data-agent]').dataset.agent; s.innerHTML = ''; s.appendChild(sigil(v, voiceInk(v, state.ground), null)); });
  S.plates.forEach(p => p.redraw());
  S.el.querySelector('.r-inst [data-k="night"]').textContent = `N ${state.night ? 'day' : 'night'}`;
}

// ── writing ─────────
function onInput() {
  const words = (S.ed.innerText.match(/[\p{L}’'-]+/gu) || []).length;
  if (S.ch.hasFullText) S.el.querySelector('.wc').textContent = words.toLocaleString('en-GB');
  // the @ hint: after typing @, offer the three voices
  const sel = getSelection(); if (!sel.rangeCount) return;
  const p = sel.anchorNode && (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode).closest('p');
  if (!p) return hint(null);
  const m = p.textContent.match(/@(\w*)([^@]*)$/);
  hint(m && !/\s/.test(m[1].slice(-1) || 'x') && m[2] === '' ? { p, frag: m[1] } : null);
}
let hintEl = null;
function hint(h) {
  if (hintEl) { hintEl.remove(); hintEl = null; }
  if (!h) return;
  const r = getSelection().getRangeAt(0).getBoundingClientRect(), c = S.core.getBoundingClientRect();
  hintEl = document.createElement('div'); hintEl.className = 'call';
  hintEl.innerHTML = AGENTS.filter(a => a.startsWith(h.frag.toLowerCase())).map(a => `<button data-v="${a}"><span class="sg" data-v="${a}"></span>@${a}</button>`).join('') || '<button>no such voice</button>';
  hintEl.querySelectorAll('.sg').forEach(s => s.appendChild(sigil(s.dataset.v, voiceIso(s.dataset.v, state.ink, 0.2), state.ink)));
  hintEl.style.left = (r.left - c.left) + 'px'; hintEl.style.top = (r.bottom - c.top + 8) + 'px';
  hintEl.addEventListener('mousedown', e => { e.preventDefault(); const b = e.target.closest('button[data-v]'); if (b) complete(h.p, b.dataset.v); });
  S.core.appendChild(hintEl);
}
function complete(p, agent) {
  // replace the trailing @frag with @agent␠
  const t = p.lastChild && p.lastChild.nodeType === 3 ? p.lastChild : null;
  if (t) { t.data = t.data.replace(/@\w*$/, '@' + agent + '\u00a0'); const r = document.createRange(); r.setStart(t, t.data.length); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  hint(null);
}
function onEdKey(e) {
  if (e.key === 'Tab' && hintEl) { e.preventDefault(); const b = hintEl.querySelector('button[data-v]'); if (b) complete(getSelection().anchorNode.parentElement.closest('p'), b.dataset.v); return; }
  if (e.key !== 'Enter') return;
  const sel = getSelection(); const node = sel.anchorNode; if (!node) return;
  const p = (node.nodeType === 3 ? node.parentElement : node).closest('p'); if (!p) return;
  const m = p.textContent.match(/\s*@(claude|codex|antigravity)\s*([^@]*)$/);
  if (!m) return;
  e.preventDefault(); hint(null);
  // the call leaves the prose: her question becomes the plate's prompt, the paragraph its anchor
  const t = p.lastChild; if (t && t.nodeType === 3) t.data = t.data.slice(0, t.data.length - m[0].length);
  callFrom(p, m[1], `@${m[1]} ${m[2].trim()}`);
}
export function callFrom(p, agent, prompt, opts = {}) {
  const paras = [...S.ed.querySelectorAll('p:not(.tail)')].map(x => x.textContent);
  const n = [...S.ed.querySelectorAll('p:not(.tail)')].indexOf(p) + 1;
  p.classList.add('called', 'a-' + agent);
  const P = openPlate({ agent, margin: S.margin, top: 0, ref: S.ch.id, quote: p.textContent.slice(0, 60), textId: S.ch.id, prompt,
    studio: { chapter: S.ch, paras, n }, recordedLabel: opts.recordedLabel, instant: opts.instant,
    layout: () => layoutMargin(), onAct: (a, P) => act(a, P) });
  P.anchor = p; S.plates.push(P); S.active = P; layoutMargin();
  return P;
}
function act(a, P) {
  P.stop(); P.plate.remove(); S.plates = S.plates.filter(x => x !== P); S.active = null;
  if (a === 'dismiss') { P.anchor.classList.remove('called', 'a-' + P.agent); layoutMargin(); return; }
  const gl = makeGloss(P.agent, P.data.residue.gloss, 0, S.margin);
  S.glosses.push({ el: gl, anchor: P.anchor, agent: P.agent }); layoutMargin();
  const st = gl.querySelector('.stamp');
  if (a === 'keep') { st.textContent = 'kept · travelling'; travelTo(gl, P.agent).then(() => st.textContent = `kept · in ${VOICES[P.agent].label}’s memory${(P.data.residue.memory || []).length ? ' · ' + P.data.residue.memory.join(', ') : ''}`); }
  else if (a === 'contest') { gl.classList.add('contested'); st.innerHTML = `<span style="color:var(--v-human)">contested by Ines</span>`; }
  else st.textContent = 'folded · K keep · X contest';
}
function onKey(e) {
  if (!S) return; const P = S.active;
  if (P && P.done && !e.target.closest('[contenteditable="true"]')) {
    const m = { k: 'keep', x: 'contest', escape: 'fold', d: 'dismiss' }[e.key.toLowerCase()];
    if (m) { e.preventDefault(); e.stopPropagation(); act(m, P); }
  } else if (P && e.key === 'Escape') { e.preventDefault(); act('fold', P); } // Esc folds even mid-stream: she can always send a voice away
}
