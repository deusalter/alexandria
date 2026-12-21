// Alexandria — interaction laboratories: the shared frame and helpers.
// Every lab page calls lab({...}). The frame owns: the question, the switcher (deep-linked by hash),
// the two-line verdict, the comparative table, paper/night, ?solo=1, and a clean mount/unmount cycle
// so that a variant's timers, listeners and observers never leak into the next one.

export const A = window.ALEXANDRIA;
export const Q = new URLSearchParams(location.search);
export const SOLO = Q.get('solo') === '1';
export const SPEED = Math.max(0.25, parseFloat(Q.get('speed') || '1') || 1);

/* ------------------------------------------------------------------ text helpers */
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** light markdown used by the corpus: *italics* only */
export const md = (s) => esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');
export const fmt = (iso) => (iso ? A.formatDate(iso) : '');
export const year = (iso) => (iso || '').slice(0, 4);
export const words = (s) => (String(s).match(/[A-Za-z’'\-]+/g) || []).length;
export function firstSentence(s, max = 26) {
  const m = String(s).match(/^.*?[.!?](?=\s|$)/);
  let out = m ? m[0] : String(s);
  const w = out.split(/\s+/);
  if (w.length > max) out = w.slice(0, max).join(' ') + '…';
  return out;
}
export function count(text, re) { return (String(text).match(re) || []).length; }
export function seeded(seed = 7) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export const WHO = {
  book: { id: 'book', name: 'Herman Melville', short: 'Melville', label: 'the book' },
  human: { id: 'human', name: 'Ines Varley', short: 'Ines', label: 'Ines', initials: 'I.V.' },
  claude: { id: 'claude', name: 'Claude Code', short: 'Claude', label: 'Claude', handle: '@claude', temper: 'the close reader' },
  codex: { id: 'codex', name: 'Codex', short: 'Codex', label: 'Codex', handle: '@codex', temper: 'counts, cites, will not interpret' },
  antigravity: { id: 'antigravity', name: 'Antigravity', short: 'Antigravity', label: 'Antigravity', handle: '@antigravity', temper: 'goes sideways' },
  correspondent: { id: 'correspondent', name: 'a correspondent', short: 'Correspondent', label: 'a correspondent' },
};
export const AGENTS = ['claude', 'codex', 'antigravity'];
export const VOICES = ['book', 'human', 'claude', 'codex', 'antigravity'];

/** Drawn sigils, never stock icons. Human marks are solid; agent marks are hollow. */
export function sigil(who, size) {
  const st = size ? ` style="width:${size}px;height:${size}px"` : '';
  const c = `var(--${who === 'book' ? 'book' : who})`;
  const svg = (inner) => `<svg class="sigil sigil-${who}" viewBox="0 0 10 10"${st} aria-hidden="true">${inner}</svg>`;
  switch (who) {
    case 'human': return svg(`<path d="M5 .8 9.2 5 5 9.2.8 5Z" fill="${c}"/>`);
    case 'claude': return svg(`<circle cx="5" cy="5" r="3.9" fill="none" stroke="${c}" stroke-width="1.5"/><circle cx="5" cy="5" r="1.1" fill="${c}"/>`);
    case 'codex': return svg(`<rect x="1.2" y="1.2" width="7.6" height="7.6" fill="none" stroke="${c}" stroke-width="1.5"/><path d="M5 1.2v7.6" stroke="${c}" stroke-width="1"/>`);
    case 'antigravity': return svg(`<path d="M1.3 1.2 9 5 1.3 8.8Z" fill="none" stroke="${c}" stroke-width="1.5" stroke-linejoin="round"/>`);
    default: return svg(`<path d="M2 5h6" stroke="${c}" stroke-width="1.5"/>`);
  }
}
export const signed = (who, date) =>
  `<span class="sig ink-${who}">${sigil(who)} ${esc(WHO[who]?.short || who)}</span>${date ? ` <span class="date">${esc(fmt(date))}</span>` : ''}`;

/**
 * Split text into segments at every range boundary. ranges: [{start,end,id,...}], em: [[s,e]].
 * Returns [{text, ids:[...], em:bool, start, end}]
 */
export function segment(text, ranges = [], em = []) {
  const cuts = new Set([0, text.length]);
  for (const r of ranges) { cuts.add(Math.max(0, r.start)); cuts.add(Math.min(text.length, r.end)); }
  for (const [s, e] of em) { cuts.add(s); cuts.add(e); }
  const pts = [...cuts].sort((a, b) => a - b);
  const segs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const s = pts[i], e = pts[i + 1];
    if (e <= s) continue;
    segs.push({
      text: text.slice(s, e), start: s, end: e,
      ids: ranges.filter((r) => r.start <= s && r.end >= e).map((r) => r.id),
      em: em.some(([a, b]) => a <= s && b >= e),
    });
  }
  return segs;
}
/** Render segmented text; deco(seg) returns {cls, attrs} for anchored segments. */
export function renderSegments(segs, deco = () => null) {
  return segs.map((sg) => {
    let t = esc(sg.text);
    if (sg.em) t = `<em>${t}</em>`;
    if (!sg.ids.length) return t;
    const d = deco(sg) || {};
    return `<span class="anc ${d.cls || ''}" data-ids="${sg.ids.join(' ')}"${d.attrs || ''}>${t}</span>`;
  }).join('');
}

/* ------------------------------------------------------------------ Moby-Dick ch. 42: notes on it */
/**
 * The marginal population of chapter 42: her 21 annotations (verbatim from the corpus)
 * plus agent glosses. Glosses marked `lab:true` were written for these labs in the agents'
 * voices (the corpus has five agent interpretations on the chapter; the labs needed one more per leaf).
 */
export function chapterNotes() {
  const T = A.get('t-moby-dick-42');
  const textOf = (id) => A.textOf(id);
  const notes = A.annotationsOn('t-moby-dick-42').map((a) => ({
    id: a.id, who: 'human', date: a.date, kind: a.kind, target: a.target, start: a.start, end: a.end,
    quote: a.quote, full: a.note || '', short: a.note ? firstSentence(a.note, 22) : '', links: a.links || [],
  }));
  const p26 = textOf('t-moby-dick-42:26'), p18 = textOf('t-moby-dick-42:18'), p3 = textOf('t-moby-dick-42:3'), p15 = textOf('t-moby-dick-42:15');
  const whiteIn = (t) => count(t, /\bwhit(e|es|er|est|eness|ened|ening)\b/gi);
  const add = (who, id, target, quote, short, full, date, extra = {}) => {
    const t = textOf(target); const s = t.indexOf(quote);
    if (s < 0) { console.warn('anchor not found', id, quote); return; }
    notes.push({ id, who, date, kind: 'gloss', target, start: s, end: s + quote.length, quote, short, full: full || short, links: [], ...extra });
  };
  const I = (id) => A.get(id);
  add('claude', 'cl-i-02', 't-moby-dick-42:26', 'a dumb blankness, full of meaning',
    '“Dumb” is mute, not stupid: the blankness has something to say and no means of saying it.', I('cl-i-02').text, I('cl-i-02').date, { conf: I('cl-i-02').confidence });
  add('antigravity', 'ag-i-01', 't-moby-dick-42:26', 'subtile deceits, not actually inherent in substances',
    'Locke’s secondary qualities by way of Newton’s Opticks. He is frightened by a spectroscope that had not quite been invented.', I('ag-i-01').text, I('ag-i-01').date, { conf: I('ag-i-01').confidence });
  const q26 = count(p26, /\?/g), w26 = whiteIn(p26);
  add('codex', 'cx-g-26', 't-moby-dick-42:26', 'Wonder ye then at the fiery hunt?',
    `The paragraph is ${words(p26)} words, ${q26} questions, “white” or a derivative ${w26} times. It ends on the only question it does not answer.`,
    `The paragraph is ${words(p26)} words in five sentences; ${q26} of them are questions. “White” or a derivative occurs ${w26} times. Its last sentence is the only question in the paragraph that is not followed by an answer. I do not offer a reading of that.`, '2025-03-18', { lab: true, conf: 0.95 });
  add('antigravity', 'ag-i-02', 't-moby-dick-42:18', 'a midnight sea of milky whiteness',
    'Milky seas are real and bacterial; one was logged by the S.S. Lima in 1995 and found from orbit in 2005.', I('ag-i-02').text, I('ag-i-02').date, { conf: I('ag-i-02').confidence });
  add('codex', 'cx-g-18', 't-moby-dick-42:18', 'he is still off soundings',
    `“Off soundings”: beyond the hundred-fathom line, where the hand-lead finds no bottom. “White” or a derivative here: ${whiteIn(p18)}.`,
    `“Off soundings”: in water deeper than the lead can reach, conventionally the hundred-fathom line. The instrument’s report is correct and is overruled in the same clause. “White” or a derivative occurs ${whiteIn(p18)} times in this paragraph.`, '2025-03-23', { lab: true, conf: 0.9 });
  add('claude', 'cl-g-15', 't-moby-dick-42:15', 'does the name of the White Sea exert such a spectralness',
    'I agree with her 2013 note and would go one step further: the chapter is now frightened of its own vocabulary.',
    'I agree with her note of 2013 that the name does the work, and would go one step further. From here on the chapter is frightened of its own vocabulary: the White Sea, the White Tower, the White Friars. I am less sure the turn is deliberate. It may be momentum.', '2025-03-21', { lab: true, conf: 0.55 });
  add('codex', 'cx-i-01', 't-moby-dick-42:3', 'yet for all these accumulated associations',
    `One sentence of ${words(p3)} words; “though” ${count(p3, /\bthough\b/gi)} times; the main clause begins here, at word 426.`, I('cx-i-01').text, I('cx-i-01').date, { conf: I('cx-i-01').confidence });
  add('claude', 'cl-g-02', 't-moby-dick-42:2', 'explain myself I must, else all these chapters might be naught',
    'He stakes the whole book on a chapter he expects to fail at, and says so first. I read it as a bargain with the reader, not as doubt.',
    'He stakes the whole book on a chapter he expects to fail at, and says so before he starts. I read it as a bargain with the reader rather than as doubt: the confession buys him forty-two lines of licence. She read it in 2011 as “Good.” I think she meant the same thing.', '2025-03-19', { lab: true, conf: 0.6 });
  add('claude', 'cl-i-01', 't-moby-dick-42:fn1', 'But even assuming all this to be true; yet, were it not for the whiteness',
    'The note states the best objection to the chapter, concedes it, and overrules it without a reason: a concession made where it costs least.', I('cl-i-01').text, I('cl-i-01').date, { conf: I('cl-i-01').confidence, summons: 's-01' });
  add('antigravity', 'ag-g-fn2', 't-moby-dick-42:fn2', 'A goney, he replied.',
    '“Goney” (gooney): a sailors’ name for the albatross, from dialect gony, a simpleton, for the way it lands.',
    '“Goney”, later “gooney”: a sailors’ name for the albatross, from the dialect word gony, a simpleton, for the bird’s clumsiness on deck and on landing. Coleridge’s bird is shot with a crossbow; Melville’s is caught with a hook and line and sent off as a postman. I can find no evidence that Melville knew the word before the voyage, which is his claim.', '2025-03-24', { lab: true, conf: 0.7 });
  add('codex', 'cx-g-fn1', 't-moby-dick-42:fn1', 'the French call him Requin',
    'Requin: origin unknown (attested 16th c.). The derivation from requiem is folk etymology. Her note of 2012 is correct.',
    'Requin: first attested in French in the sixteenth century, origin unknown. The derivation from requiem is a folk etymology current in Melville’s time. Her note of 27 May 2012 is correct. Melville’s spelling “Requiem eternam” is also his own; the Mass has “aeternam”.', '2025-03-19', { lab: true, conf: 0.85 });
  notes.sort((a, b) => (a.target === b.target ? a.start - b.start : 0));
  return { T, notes };
}

export const LEAVES = [
  { id: 'I', title: 'The whiteness that appalled', blocks: [2, 3, 4, 5], note: '¶2–5 · the 467-word sentence' },
  { id: 'II', title: 'The White Sea and the lead', blocks: [15, 16, 17, 18, 19], note: '¶15–19' },
  { id: 'III', title: 'A dumb blankness', blocks: [24, 25, 26], note: '¶24–26 · the densest leaf' },
  { id: 'IV', title: 'The two footnotes', blocks: ['fn1', 'fn2'], note: 'the footnotes, where she objects' },
];
export function leafBlocks(T, leaf) {
  return leaf.blocks.map((b) => {
    if (typeof b === 'number') { const bl = T.blocks[b - 1]; return { id: bl.id, label: '¶' + b, n: b, text: bl.text, em: bl.em || [] }; }
    const fn = T.footnotes.find((f) => f.id.endsWith(':' + b));
    const text = fn.paragraphs.join('\n\n');
    // flatten per-paragraph em ranges into offsets of the joined text
    const em = []; let off = 0;
    fn.paragraphs.forEach((p, i) => { (fn.em?.[i] || []).forEach(([s, e]) => em.push([s + off, e + off])); off += p.length + 2; });
    return { id: fn.id, label: b === 'fn1' ? 'note to ¶4' : 'note to ¶5', n: b, text, em, footnote: true };
  });
}

/* ------------------------------------------------------------------ streaming */
/**
 * Stream paragraphs into el like a voice composing, not a typewriter: a pause to read, then
 * phrase-sized chunks, with rests at punctuation. Deterministic (seeded) so captures repeat.
 * Returns { done: Promise, finish() }.
 */
export function stream(el, paras, { ctx, speed = SPEED, latency = 900, cls = '', seed = 11, onPara, reading } = {}) {
  const rnd = seeded(seed);
  let finished = false, timer = null, resolve;
  const done = new Promise((r) => (resolve = r));
  const list = Array.isArray(paras) ? paras : [paras];
  const chunks = list.map((p) => String(p).split(/(\s+)/).filter(Boolean));
  let pi = 0, wi = 0, cur = null, buf = '';
  const state = reading ? Object.assign(document.createElement('p'), { className: 'reading-state', innerHTML: reading + '<span class="dots"></span>' }) : null;
  if (state) el.appendChild(state);
  const setTimer = (fn, ms) => { timer = ctx ? ctx.timeout(fn, ms) : setTimeout(fn, ms); };
  const flush = () => { if (cur) cur.innerHTML = md(buf); };
  const step = () => {
    if (finished) return;
    if (state && state.parentNode) state.remove();
    if (!cur) { cur = document.createElement('p'); if (cls) cur.className = cls; cur.classList.add('caret-stream'); el.appendChild(cur); buf = ''; }
    const words = chunks[pi];
    const n = 1 + Math.floor(rnd() * 3);
    let last = '';
    for (let k = 0; k < n * 2 && wi < words.length; k++, wi++) { buf += words[wi]; last = words[wi]; }
    flush();
    if (wi >= words.length) {
      cur.classList.remove('caret-stream'); onPara && onPara(pi, cur);
      pi++; wi = 0; cur = null;
      if (pi >= chunks.length) return end();
      return setTimer(step, (380 + rnd() * 380) / speed);
    }
    let d = 36 + rnd() * 52;
    if (/[.;:?!]["”’)]*$/.test(last)) d += 180 + rnd() * 220; else if (/[,—]$/.test(last)) d += 70 + rnd() * 90;
    setTimer(step, d / speed);
  };
  const end = () => { finished = true; resolve(); };
  const finish = () => {
    if (finished) return;
    if (timer) clearTimeout(timer);
    if (state && state.parentNode) state.remove();
    if (cur) { cur.innerHTML = md(chunks[pi].join('')); cur.classList.remove('caret-stream'); onPara && onPara(pi, cur); pi++; cur = null; }
    for (; pi < chunks.length; pi++) { const p = document.createElement('p'); if (cls) p.className = cls; p.innerHTML = md(chunks[pi].join('')); el.appendChild(p); onPara && onPara(pi, p); }
    end();
  };
  setTimer(step, latency / speed);
  return { done, finish, get finished() { return finished; } };
}

/* ------------------------------------------------------------------ layout */
/** Collision-free vertical stacking for margin notes. items: [{el, want}] (want = desired top). */
export function stack(items, { gap = 10, top = 0, bottom = Infinity } = {}) {
  const sorted = items.filter((it) => it.el && it.el.isConnected && it.el.style.display !== 'none').sort((a, b) => a.want - b.want);
  let y = top;
  for (const it of sorted) { it.h = it.el.offsetHeight; it.y = Math.max(it.want, y); y = it.y + it.h + gap; }
  // if we overflowed the bottom, push back upward
  if (y - gap > bottom) {
    let limit = bottom;
    for (let i = sorted.length - 1; i >= 0; i--) { const it = sorted[i]; if (it.y + it.h > limit) it.y = limit - it.h; limit = it.y - gap; }
  }
  for (const it of sorted) { it.el.style.top = Math.round(it.y) + 'px'; it.el.classList.toggle('displaced', Math.abs(it.y - it.want) > 2); }
  return sorted;
}
/** y of an element (or first matching anchor) relative to a container */
export function relTop(el, container) {
  const a = el.getBoundingClientRect(), b = container.getBoundingClientRect();
  return a.top - b.top + container.scrollTop;
}
export function relRect(el, container) {
  const a = el.getBoundingClientRect(), b = container.getBoundingClientRect();
  return { top: a.top - b.top + container.scrollTop, left: a.left - b.left + container.scrollLeft, width: a.width, height: a.height, bottom: a.bottom - b.top + container.scrollTop, right: a.right - b.left };
}
export const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const isEditable = (el) => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/* ------------------------------------------------------------------ the frame */
/**
 * lab({ letter, id, title, question, variants:[{id,title,good,bad,strengths,weaknesses,best,breaks, extra:{}, mount(ctx)}],
 *       extraCols:[{key,label}], bar(barEl, labCtx), state:{}, verdictNote })
 */
export function lab(cfg) {
  document.title = `${cfg.letter}. ${cfg.title} — Alexandria interaction laboratories`;
  const root = document.documentElement;
  if (SOLO) root.classList.add('solo');
  if (Q.get('night') === '1' || sessionStorage.getItem('alx-night') === '1') root.classList.add('night');
  const body = document.body;
  body.innerHTML = '';
  const listeners = new Set();
  const labState = Object.assign({}, cfg.state || {});
  const emitter = {
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(k) { for (const fn of [...listeners]) fn(k, labState); },
  };

  const head = h(`<header class="lab-head">
    <div class="lab-letter">${esc(cfg.letter)}</div>
    <div>
      <a class="lab-home" href="../index.html">Alexandria · interaction laboratories</a>
      <h1 class="lab-title">${esc(cfg.title)}</h1>
      <p class="lab-q">${esc(cfg.question)}</p>
      <nav class="lab-switch" aria-label="Competing models">${cfg.variants.map((v, i) =>
        `<a href="#${v.id}" data-v="${v.id}"><span class="n">${roman(i + 1)}</span>${esc(v.title)}</a>`).join('')}</nav>
    </div>
    <aside class="lab-aside"><span class="modes"><button class="verb" data-mode="paper">paper</button> · <button class="verb" data-mode="night">night</button></span>
      <div class="vt"></div><div class="good"></div><div class="bad"></div>
      <div class="keys">Alt 1–${cfg.variants.length} or Alt [ ] to switch model · Alt N for night · <i>?solo=1</i> hides this frame</div>
    </aside>
  </header>`);
  const stage = h(`<main class="lab-stage" id="stage"></main>`);
  const verdict = h(`<section class="lab-verdict" aria-label="Comparative verdict"></section>`);
  body.append(head, stage, verdict);

  let bar = null;
  if (cfg.bar) {
    bar = h(`<div class="stage-bar"></div>`);
    stage.appendChild(bar);
    stage.style.setProperty('--bar-h', '44px');
    cfg.bar(bar, { state: labState, set: (k, v) => { labState[k] = v; emitter.emit(k); }, on: emitter.on, status: (m) => status(m) });
  }
  const statusEl = bar ? h(`<span class="status"></span>`) : null;
  if (statusEl) bar.appendChild(statusEl);
  function status(msg) { if (statusEl) statusEl.textContent = msg || ''; }

  // verdict table
  const cols = [{ key: 'strengths', label: 'Strengths' }, { key: 'weaknesses', label: 'Weaknesses' }, { key: 'best', label: 'Best for' }, { key: 'breaks', label: 'Breaks when' }, ...(cfg.extraCols || [])];
  verdict.innerHTML = `<h2>Comparative verdict</h2>${cfg.verdictNote ? `<p class="note">${md(cfg.verdictNote)}</p>` : ''}
    <table class="verdict"><thead><tr><th>Model</th>${cols.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody>${cfg.variants.map((v) => `<tr data-v="${v.id}"><td><a href="#${v.id}">${esc(v.title)}</a></td>${cols.map((c) => `<td>${md(v[c.key] ?? v.extra?.[c.key] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

  const setHeadH = () => root.style.setProperty('--head-h', (SOLO ? 0 : head.offsetHeight) + 'px');
  setHeadH(); new ResizeObserver(setHeadH).observe(head);

  // paper / night
  head.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setNight(b.dataset.mode === 'night')));
  function setNight(on) {
    root.classList.toggle('night', on);
    sessionStorage.setItem('alx-night', on ? '1' : '0');
    head.querySelector('[data-mode=night]').setAttribute('aria-pressed', on);
    head.querySelector('[data-mode=paper]').setAttribute('aria-pressed', !on);
    emitter.emit('night');
  }
  setNight(root.classList.contains('night'));

  // mount cycle
  let current = null;
  function mount(id) {
    const v = cfg.variants.find((x) => x.id === id) || cfg.variants[0];
    if (current && current.v === v) return;
    if (current) current.ctx._destroy();
    const el = document.createElement('div');
    el.className = 'v-root v-' + v.id;
    stage.insertBefore(el, bar);
    const ctx = makeCtx(el, labState, emitter, status);
    current = { v, ctx };
    head.querySelectorAll('.lab-switch a').forEach((a) => a.setAttribute('aria-current', a.dataset.v === v.id));
    verdict.querySelectorAll('tbody tr').forEach((tr) => tr.classList.toggle('cur', tr.dataset.v === v.id));
    head.querySelector('.vt').textContent = v.title;
    head.querySelector('.good').textContent = v.good || '';
    head.querySelector('.bad').textContent = v.bad || '';
    status('');
    document.body.dataset.variant = v.id;
    try { v.mount(ctx); } catch (e) { console.error(e); throw e; }
    window.__lab = { lab: cfg.id, variant: v.id, ctx, state: labState };
  }
  const fromHash = () => mount(decodeURIComponent(location.hash.slice(1)) || cfg.variants[0].id);
  window.addEventListener('hashchange', fromHash);

  window.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const i = cfg.variants.findIndex((v) => v === current?.v);
    let next = null;
    if (/^Digit[1-9]$/.test(e.code)) next = cfg.variants[+e.code.slice(5) - 1];
    else if (e.code === 'BracketRight') next = cfg.variants[(i + 1) % cfg.variants.length];
    else if (e.code === 'BracketLeft') next = cfg.variants[(i - 1 + cfg.variants.length) % cfg.variants.length];
    else if (e.code === 'KeyN') { setNight(!root.classList.contains('night')); e.preventDefault(); return; }
    if (next) { e.preventDefault(); location.hash = next.id; }
  });

  const go = () => fromHash();
  document.fonts.load(`400 20px "Source Serif 4"`).then(() => document.fonts.load(`italic 400 20px "Source Serif 4"`)).then(go, go);
  return { state: labState, emitter, status };
}

function makeCtx(el, state, emitter, status) {
  const timers = new Set(), intervals = new Set(), rafs = new Set(), offs = [];
  const ctx = {
    el, state, status,
    timeout(fn, ms) { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; },
    interval(fn, ms) { const t = setInterval(fn, ms); intervals.add(t); return t; },
    raf(fn) { const r = requestAnimationFrame((ts) => { rafs.delete(r); fn(ts); }); rafs.add(r); return r; },
    listen(target, type, fn, opts) { target.addEventListener(type, fn, opts); offs.push(() => target.removeEventListener(type, fn, opts)); },
    /** keydown for this variant only; handler receives (e, editable) */
    keys(fn) { ctx.listen(window, 'keydown', (e) => { if (e.altKey && !e.ctrlKey) return; fn(e, isEditable(document.activeElement)); }); },
    observe(target, fn) { const ro = new ResizeObserver(() => fn()); ro.observe(target); offs.push(() => ro.disconnect()); },
    onState(fn) { offs.push(emitter.on(fn)); },
    cleanup(fn) { offs.push(fn); },
    _destroy() {
      timers.forEach(clearTimeout); intervals.forEach(clearInterval); rafs.forEach(cancelAnimationFrame);
      offs.forEach((f) => f()); el.remove();
    },
  };
  return ctx;
}

export function roman(n) {
  const m = [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]; let s = '';
  for (const [v, r] of m) while (n >= v) { s += r; n -= v; }
  return s;
}

/** A row of typeset options in the stage bar: returns setter */
export function choice(bar, label, options, value, onPick) {
  const g = h(`<span class="grp"><span class="lbl">${esc(label)}</span></span>`);
  const btns = options.map((o) => {
    const b = h(`<button class="verb" data-val="${esc(o.value)}">${o.html || esc(o.label)}</button>`);
    b.addEventListener('click', () => { set(o.value); onPick(o.value); });
    g.appendChild(b); return b;
  });
  function set(v) { btns.forEach((b) => b.setAttribute('aria-pressed', b.dataset.val === String(v))); }
  set(value); bar.appendChild(g);
  return set;
}
