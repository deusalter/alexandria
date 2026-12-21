// Lucubration — the Reader: one lamp on a desk, a still pool around the measure,
// her notes in her own flame, the agents' readings latent until the lamp is held to them.
import { A, h, $, $$, esc, md, fmt, seal, afterglow, rich, bus, clamp, sleep, AGENTS, wordsIn } from './core.js';
import { summon, composeAnswer } from './summon.js';

const TEXTS = ['t-moby-dick-42', 't-phaedrus-274', 't-confessions-10', 't-urn-burial-5', 't-inferno-1', 't-circles'];
const SHORT = { 't-moby-dick-42': 'Moby-Dick 42', 't-phaedrus-274': 'Phaedrus', 't-confessions-10': 'Confessions X', 't-urn-burial-5': 'Urn-Burial V', 't-inferno-1': 'Inferno I', 't-circles': 'Circles' };
const S = { text: null, focus: null, hyper: false, geo: null };
let R; // region element

function geometry(W, H) {
  const fs = W >= 2200 ? 23 : 21; // the measure keeps ~64 characters at every window size
  const colW = Math.round(fs * 33);
  const marginW = Math.round(clamp(W * .24, 300, 470));
  const gap = Math.round(clamp(W * .04, 48, 96));
  const total = colW + gap + marginW;
  const left = Math.round(Math.max(250, (W - total) / 2 + 50));
  return { fs, colW, marginW, gap, left, total, W, H };
}

const reader = {
  id: 'reader', pos: [0, 0], title: 'Reader · summons',
  build(el) {
    R = el;
    el.append(
      h('div', { class: 'rd-desk' },
        h('div', { class: 'sc rd-desk-h' }, 'on the desk'),
        h('ol', { class: 'rd-texts' }, TEXTS.map(id => { const t = A.get(id); return h('li', { 'data-t': id, onclick: () => reader.open(id) }, h('span', { class: 'rd-tt' }, SHORT[id])); }))),
      h('div', { class: 'rd-wick' }),
      h('div', { class: 'rd-scroll' }, h('div', { class: 'rd-sheet' })),
      h('div', { class: 'rd-legend' }));
    $('.rd-scroll', el).addEventListener('scroll', () => requestAnimationFrame(trackScroll), { passive: true });
    $('.rd-scroll', el).addEventListener('mouseup', onMouseUp);
    buildLegend();
    reader.open('t-moby-dick-42');
  },
  enter(opts) {
    if (opts.text && opts.text !== S.text) reader.open(opts.text);
    if (opts.route === 'summon') demoSummon();
    else if (opts.block) setTimeout(() => focusBlock(opts.block, true), 60);
  },
  leave() { closeStand(); },
  // what is being read right now (the graph opens on it)
  here() { const line = innerHeight * .38; let cur = null; for (const b of $$('.rd-col [data-block]', R)) { if (b.getBoundingClientRect().top <= line) cur = b; else break; } return cur?.dataset.block || S.text; },
  // her shadow on the page: one tall soft band over the measure and the margin; the words glow inside it
  umbra(W, H) { const g = geometry(W, H); return [[g.left - 46, -200, g.colW + 92, H + 400, 120]]; },
  lights(W, H) {
    const g = geometry(W, H);
    // the lamp stands behind her right shoulder; the page lies in her own shadow and the words glow in it
    const right = g.left + g.colW + g.gap + g.marginW;
    return [
      { x: Math.min(W - 60, right + 40), y: H * .06, rx: W * .62, ry: H * .95, i: 1.15, kind: 'lamp' },
      { x: g.left - 40, y: H * .98, rx: W * .32, ry: H * .35, i: .35, kind: 'lamp' },
    ];
  },
  resize() { layout(); },
  onKey(e, typing) {
    if (typing) return false;
    if ($('.rd-stand', R)?.classList.contains('on')) {
      const m = { n: 'note', c: 'claude', x: 'codex', a: 'antigravity' }[e.key];
      if (m) { pickStand(m); e.preventDefault(); return true; }
      if (e.key === 'Escape') { closeStand(); return true; }
    }
    const open = $('.answer.open', R);
    if (open) {
      if (e.key === 'Escape') { foldAnswer(open); return true; }
      if (e.key === 'k') { verdict(open, 'kept'); return true; }
      if (e.key === 'o') { verdict(open, 'contested'); return true; }
      if (e.key === 'g') { verdict(open, 'dismissed'); return true; }
    }
    if (e.key === 'j' || e.key === 'ArrowDown' && e.altKey) { step(1); return true; }
    if (e.key === 'k') { step(-1); return true; }
    if (e.key === 'f' || e.key === 'F') { S.hyper = !S.hyper; R.classList.toggle('hyper', S.hyper); if (!S.focus) step(0); return true; }
    if (e.key === 'Escape' && S.hyper) { S.hyper = false; R.classList.remove('hyper'); return true; }
    return false;
  },
  open(id) {
    S.text = id; S.focus = null;
    renderText(id);
    $$('.rd-texts li', R).forEach(li => li.classList.toggle('here', li.dataset.t === id));
    $('.rd-scroll', R).scrollTop = 0;
  }
};
export default reader;

/* ---------------- rendering ---------------- */
function blockMarks(blockId, offset = 0, len = Infinity) {
  return A.annotations.filter(a => a.target === blockId && a.start >= offset && a.end <= offset + len).map(a => ({
    start: a.start - offset, end: a.end - offset,
    cls: 'hl k-' + a.kind + (a.note ? ' has-note' : ''), attrs: { 'data-a': a.id }
  }));
}

function renderText(id) {
  const t = A.get(id), g = S.geo = geometry(innerWidth, innerHeight);
  const sheet = $('.rd-sheet', R);
  R.style.setProperty('--fs', g.fs + 'px');
  sheet.innerHTML = '';
  const col = h('article', { class: 'rd-col v-book', lang: 'en' });
  const margin = h('aside', { class: 'rd-margin' });
  const rays = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); rays.setAttribute('class', 'rd-rays');
  const work = A.get(t.workId);
  const ch = t.label || '';
  col.append(
    h('header', { class: 'rd-head' },
      h('div', { class: 'sc' }, `${t.author} · ${work ? work.short : ''} · ${work ? work.yearLabel : ''}`),
      h('div', { class: 'sc rd-label' }, ch.replace(/^.*?·\s*/, '') || t.label),
      h('h1', { class: 'title rd-title', html: md(t.title.replace(/^.*?“(.*)”.*$/, '$1').replace(/^Chapter \d+[.:]?\s*/, '')) }),
      h('div', { class: 'rd-src sc' }, `${t.translator ? 'tr. ' + t.translator + ' · ' : ''}${t.source?.name || ''}`)));
  const fnAfter = {};
  (t.footnotes || []).forEach(f => (fnAfter[f.block] ||= []).push(f));
  t.blocks.forEach((b, i) => {
    let el;
    if (b.type === 'para') {
      el = h('p', { class: 'para' + (i === 0 ? ' first' : ''), 'data-block': b.id, 'data-n': b.n, html: rich(b.text, b.em || [], blockMarks(b.id)) });
      if (b.fn) el.insertAdjacentHTML('beforeend', '');
    } else if (b.type === 'speech') {
      el = h('div', { class: 'speech', 'data-block': b.id, 'data-n': b.n }, h('span', { class: 'speaker sc' }, b.speaker), h('p', { class: 'para', html: rich(b.text, b.em || [], blockMarks(b.id)) }));
    } else if (b.type === 'stanza') {
      const joined = b.lines.map(l => l.text).join('\n');
      const html = rich(joined, b.em || [], blockMarks(b.id)).split('\n');
      el = h('div', { class: 'stanza', 'data-block': b.id, 'data-n': b.n }, b.lines.map((l, k) => h('div', { class: 'line' }, (l.n % 3 === 1 && t.form === 'verse') ? h('span', { class: 'ln num' }, l.n) : null, h('span', { html: html[k] }))));
    }
    col.append(el);
    (fnAfter[b.id] || []).forEach(f => {
      let off = 0;
      const fe = h('div', { class: 'fn', 'data-block': f.id, 'data-n': f.mark });
      f.paragraphs.forEach((p, k) => { fe.append(h('p', { html: (k === 0 ? `<span class="fn-mark">${esc(f.mark)}</span>` : '') + rich(p, (f.em && f.em[k]) || [], blockMarks(f.id, off, p.length)) })); off += p.length + 2; });
      col.append(fe);
    });
  });
  const words = t.words?.toLocaleString('en-GB');
  col.append(h('footer', { class: 'rd-colophon sc' }, h('span', { class: 'rd-measure' }), ` · ${words} words · ${t.source?.name || ''}`));
  sheet.append(col, margin, rays);
  buildMargin(id);
  buildWick(id);
  layout();
  requestAnimationFrame(() => { layout(); measure(); });
}

function buildMargin(id) {
  const margin = $('.rd-margin', R); margin.innerHTML = '';
  const anns = A.annotationsOn(id).filter(a => a.note);
  for (const a of anns) {
    const links = (a.links || []).map(l => A.label(l)).filter(Boolean);
    margin.append(h('div', { class: 'mn ines k-' + a.kind, 'data-for': a.id, 'data-target': a.target },
      h('div', { class: 'mn-h' }, h('span', { class: 'flame', html: seal('human', 1, 11) }), h('span', { class: 'sc num', glow: a.date }, fmt(a.date)), a.kind !== 'note' && a.kind !== 'highlight' ? h('span', { class: 'sc mn-kind' }, a.kind) : null),
      h('div', { class: 'mn-t v-ines', html: md(a.note) }),
      links.length ? h('div', { class: 'mn-l sc' }, '→ ', links.join(' · ')) : null));
  }
  // the agents' standing readings of this text: latent until the lamp is held to them
  for (const ag of A.agents) for (const it of ag.memory.interpretations) {
    if (!it.target.startsWith(id + ':') && it.target !== id) continue;
    if (it.target === id) continue;
    margin.append(glossEl(ag.id, it.confidence, it.title, it.text, it.date, it.target, it.id));
  }
  margin.querySelectorAll('.mn').forEach(n => {
    n.addEventListener('mouseenter', () => lampOn(n, true)); n.addEventListener('mouseleave', () => lampOn(n, false));
  });
}

export function glossEl(agent, conf, title, text, date, target, id) {
  const A2 = AGENTS[agent];
  return h('div', { class: `mn gl latent g-${A2.cls}`, 'data-target': target, 'data-id': id || '' },
    h('div', { class: 'mn-h' }, h('span', { class: 'c-' + A2.cls, html: seal(agent, conf, 13) }), h('span', { class: 'sc' }, A2.name), h('span', { class: 'sc num conf' }, conf.toFixed(2)), date ? h('span', { class: 'sc num', glow: date }, fmt(date)) : null),
    title ? h('div', { class: `mn-ti v-${A2.cls}` }, title) : null,
    h('div', { class: `mn-t v-${A2.cls}`, html: md(text) }));
}

function lampOn(n, on) {
  const tgt = n.dataset.for ? $(`[data-a="${n.dataset.for}"]`, R) : null;
  n.classList.toggle('lit', on);
  if (tgt) tgt.classList.toggle('lamp', on);
  const blk = $(`[data-block="${n.dataset.target}"]`, R); if (blk) blk.classList.toggle('lamp-blk', on);
}

/* place margin items at the height of their anchors, never overlapping */
function layout() {
  if (!R) return;
  const g = S.geo = geometry(innerWidth, innerHeight);
  const sheet = $('.rd-sheet', R);
  R.style.setProperty('--fs', g.fs + 'px');
  R.style.setProperty('--ml', (g.left + g.colW + g.gap) + 'px');
  Object.assign(sheet.style, { marginLeft: g.left + 'px', gridTemplateColumns: `${g.colW}px ${g.marginW}px`, columnGap: g.gap + 'px' });
  $('.rd-wick', R).style.left = Math.max(70, g.left - 118) + 'px';

  $('.rd-desk', R).style.left = g.left + 'px';
  const margin = $('.rd-margin', R), sTop = margin.getBoundingClientRect().top;
  const items = $$('.mn, .answer.folded', margin).filter(n => n.classList.contains('answer') || !n.closest('.answer')).map(n => {
    let anchor = n.classList.contains('answer') ? $(`[data-sum="${n.dataset.sum}"]`, R) : n.dataset.for ? $(`[data-a="${n.dataset.for}"]`, R) : $(`[data-block="${n.dataset.target}"]`, R);
    const y = anchor ? anchor.getBoundingClientRect().top - sTop - (n.classList.contains('answer') ? 12 : 0) : 0;
    return { n, y };
  }).sort((a, b) => a.y - b.y);
  let bottom = -1e9;
  for (const it of items) {
    const y = Math.max(it.y - 3, bottom + 16);
    it.n.style.top = y + 'px';
    bottom = y + it.n.offsetHeight;
  }
  margin.style.minHeight = bottom + 'px';
  drawRays();
}

function measure() {
  // report the real measure: characters per line, averaged over the first full paragraphs
  const ps = $$('.rd-col .para', R).slice(1, 6); let chars = 0, lines = 0;
  for (const p of ps) { const lh = parseFloat(getComputedStyle(p).lineHeight); const n = Math.round(p.getBoundingClientRect().height / lh); chars += p.textContent.length; lines += n; }
  const cpl = lines ? Math.round(chars / lines) : 0;
  const g = S.geo, el = $('.rd-measure', R);
  if (el) el.textContent = `set ${g.fs}/${Math.round(g.fs * 1.62)} px · ${cpl} characters a line · ink 11.5 : 1 on lamp-black`;
  R.dataset.cpl = cpl;
}

function buildWick(id) {
  const t = A.get(id), wick = $('.rd-wick', R); wick.innerHTML = '';
  const total = t.blocks.reduce((s, b) => s + (b.text ? b.text.length : b.lines.reduce((x, l) => x + l.text.length, 0)), 0);
  const H = 360; let y = 0;
  const svgParts = [`<line x1="30" x2="30" y1="0" y2="${H}" class="wk-line"/>`];
  const anns = A.annotationsOn(id);
  t.blocks.forEach(b => {
    const len = b.text ? b.text.length : b.lines.reduce((x, l) => x + l.text.length, 0);
    const hh = len / total * H;
    svgParts.push(`<g class="wk-b" data-b="${b.id}"><rect x="18" y="${y}" width="24" height="${Math.max(hh, 2)}" fill="transparent"/><line class="wk-t" x1="26" x2="34" y1="${y}" y2="${y}"/></g>`);
    anns.filter(a => a.target === b.id || (a.target.includes(':fn') && t.footnotes.find(f => f.id === a.target)?.block === b.id)).forEach((a, k) => {
      svgParts.push(`<circle cx="${40 + k * 5}" cy="${y + hh * .5}" r="1.9" data-glow-fill="${a.date}" fill="${afterglow(a.date)}"><title>${esc(fmt(a.date))} · ${esc(a.kind)}</title></circle>`);
    });
    y += hh;
  });
  wick.innerHTML = `<div class="sc wk-h">her lamp in this text</div><svg width="80" height="${H + 4}" viewBox="0 -2 80 ${H + 4}">${svgParts.join('')}<rect class="wk-here" x="27.5" y="0" width="5" height="10" rx="2.5"/></svg>
    <div class="sc wk-f">${anns.length} marks · ${anns.length ? anns[0].date.slice(0, 4) + '–' + anns[anns.length - 1].date.slice(0, 4) : ''}</div><div class="sc wk-f2">the colour of a mark is its age</div>`;
  $$('.wk-b', wick).forEach(g => g.addEventListener('click', () => focusBlock(g.dataset.b, true)));
  S.wickH = H;
}

function trackScroll() {
  const sc = $('.rd-scroll', R); if (!sc) return;
  const line = innerHeight * .38;
  let cur = null;
  for (const b of $$('.rd-col [data-block]', R)) { const r = b.getBoundingClientRect(); if (r.top <= line) cur = b; else break; }
  if (!cur) cur = $('.rd-col [data-block]', R);
  const id = cur?.dataset.block; if (!id) return;
  const t = A.get(S.text), wk = $(`.wk-b[data-b="${id.includes(':fn') ? t.footnotes.find(f => f.id === id)?.block : id}"] rect`, R);
  const here = $('.wk-here', R);
  if (wk && here) { here.setAttribute('y', wk.getAttribute('y')); here.setAttribute('height', Math.max(6, +wk.getAttribute('height'))); }
  if (S.hyper && !S.pinned) setFocus(cur);
}

function setFocus(el) {
  $$('.rd-col .focus', R).forEach(x => x.classList.remove('focus'));
  $$('.rd-margin .mn.lit-f', R).forEach(x => x.classList.remove('lit-f'));
  if (!el) return; S.focus = el; el.classList.add('focus');
  $$(`.rd-margin .mn[data-target="${el.dataset.block}"]`, R).forEach(x => x.classList.add('lit-f'));
}
function step(d) {
  const bs = $$('.rd-col [data-block]', R);
  let i = S.focus ? bs.indexOf(S.focus) : -1;
  if (i < 0) { const line = innerHeight * .38; i = bs.findIndex(b => b.getBoundingClientRect().bottom > line); d = Math.max(d, 0); }
  i = clamp(i + d, 0, bs.length - 1);
  S.pinned = true; setFocus(bs[i]);
  scrollToEl(bs[i], .3);
  setTimeout(() => S.pinned = false, 700);
}
function scrollToEl(el, at = .3, smooth = true) {
  const sc = $('.rd-scroll', R);
  const y = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - innerHeight * at;
  sc.scrollTo({ top: y, behavior: smooth ? 'smooth' : 'auto' });
}
export function focusBlock(id, smooth) { const el = $(`[data-block="${id}"]`, R); if (el) { setFocus(el); scrollToEl(el, .3, smooth); } }

function buildLegend() {
  $('.rd-legend', R).innerHTML = [
    ['book', 'the book · lamplight on print', 'c-book'], ['human', 'Ines · her own flame', 'c-ines'],
    ['claude', 'Claude Code · reflected', 'c-claude', .75], ['codex', 'Codex · through a slit', 'c-codex', .8], ['antigravity', 'Antigravity · phosphor', 'c-anti', .67]
  ].map(([w, l, c, k]) => `<span class="${c}">${seal(w, k ?? 1, 12)}<span class="sc">${l}</span></span>`).join('') +
    `<span class="sc lg-k">select a passage to summon<br><span class="k">j</span><span class="k">k</span> carry the lamp<br><span class="k">F</span> hyperfocus</span>`;
}

function drawRays() {
  const svg = $('.rd-rays', R), sheet = $('.rd-sheet', R); if (!svg) return;
  const sr = sheet.getBoundingClientRect();
  svg.setAttribute('width', sr.width + 200); svg.setAttribute('height', sheet.scrollHeight);
  let out = '';
  for (const ans of $$('.answer', R)) {
    const span = $(`[data-sum="${ans.dataset.sum}"]`, R); if (!span) continue;
    const rs = span.getClientRects(); if (!rs.length) continue;
    const last = rs[rs.length - 1];
    const col = $('.rd-col', R).getBoundingClientRect(); const first = rs[0]; const x1 = col.right - sr.left + 10, y1 = first.top - sr.top + first.height * .55;
    const ar = ans.getBoundingClientRect();
    const x2 = ar.left - sr.left - 10, y2 = ar.top - sr.top + 14;
    const c = `var(--${AGENTS[ans.dataset.agent].cls})`;
    const mx = (x1 + x2) / 2;
    const dash = ans.dataset.agent === 'antigravity' ? 'stroke-dasharray="1 4" stroke-linecap="round"' : ans.dataset.agent === 'codex' ? '' : '';
    const d = ans.dataset.agent === 'codex' ? `M${x1} ${y1} L${x2 - 30} ${y1} L${x2} ${y2}` : `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`;
    out += `<path d="${d}" fill="none" stroke="${c}" stroke-opacity="${ans.classList.contains('folded') ? .3 : .7}" stroke-width="1.2" ${dash}/>`;
  }
  svg.innerHTML = out;
}

/* ---------------- selection → the lamp-stand ---------------- */
let pending = null;
function onMouseUp(e) {
  if (e.target.closest('.rd-stand, .answer, .rd-margin')) return;
  setTimeout(() => {
    const sel = getSelection(); if (!sel || sel.isCollapsed) return;
    const txt = sel.toString().trim(); if (txt.length < 3) return;
    const r = sel.getRangeAt(0);
    // snap to whole words: a lamp is never held to half a word
    const sc = r.startContainer, ec = r.endContainer;
    if (sc.nodeType === 3) { let i = r.startOffset; while (i > 0 && /[\w’'-]/.test(sc.textContent[i - 1])) i--; r.setStart(sc, i); }
    if (ec.nodeType === 3) { let i = r.endOffset; while (i < ec.textContent.length && /[\w’'-]/.test(ec.textContent[i])) i++; r.setEnd(ec, i); }
    const blk = r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer.closest('[data-block]') : r.commonAncestorContainer.parentElement.closest('[data-block]');
    if (!blk) return;
    pending = { range: r.cloneRange(), quote: r.toString().trim(), block: blk.dataset.block };
    openStand(r.getBoundingClientRect());
  }, 10);
}
function openStand(rect) {
  let st = $('.rd-stand', R);
  if (!st) {
    st = h('div', { class: 'rd-stand' }); R.append(st);
  }
  st.innerHTML = '';
  st.append(
    h('button', { class: 'st-b c-ines', onclick: () => pickStand('note') }, h('span', { html: seal('human', 1, 13) }), h('span', { class: 'sc' }, 'my note'), h('span', { class: 'k' }, 'n')),
    ...Object.entries(AGENTS).map(([id, a]) => h('button', { class: 'st-b c-' + a.cls, onclick: () => pickStand(id) }, h('span', { html: seal(id, .75, 13) }), h('span', { class: 'sc' }, a.handle), h('span', { class: 'k' }, a.key))));
  st.style.left = clamp(rect.left + rect.width / 2 - 230, 20, innerWidth - 500) + 'px';
  st.style.top = (rect.bottom + 14) + 'px';
  st.classList.add('on');
}
function closeStand() { const st = $('.rd-stand', R); if (st) st.classList.remove('on'); }
function pickStand(kind) {
  const st = $('.rd-stand', R); if (!pending) return;
  st.innerHTML = '';
  const isNote = kind === 'note';
  const input = h('input', { class: 'st-in v-ines', value: isNote ? '' : AGENTS[kind].handle + ' ', placeholder: isNote ? 'in your own hand…' : '', spellcheck: 'false' });
  st.append(h('span', { class: isNote ? 'c-ines' : 'c-' + AGENTS[kind].cls, html: seal(isNote ? 'human' : kind, .75, 14) }), input, h('span', { class: 'sc st-hint' }, isNote ? 'enter to write it in the margin' : 'enter: show it to ' + AGENTS[kind].name));
  input.focus(); input.setSelectionRange(input.value.length, input.value.length);
  input.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') { closeStand(); ev.stopPropagation(); }
    if (ev.key === 'Enter') {
      ev.preventDefault(); const val = input.value.trim(); closeStand();
      if (isNote) addNote(pending, val); else ask(kind, pending, val);
      getSelection().removeAllRanges();
    }
  });
}

function wrapRange(range, cls, attrs = {}) {
  const span = document.createElement('span'); span.className = cls;
  for (const [k, v] of Object.entries(attrs)) span.setAttribute(k, v);
  try { range.surroundContents(span); } catch (e) { const frag = range.extractContents(); span.append(frag); range.insertNode(span); }
  return span;
}
function addNote(p, text) {
  const id = 'a-new-' + Date.now();
  wrapRange(p.range, 'hl k-note has-note fresh', { 'data-a': id });
  const n = h('div', { class: 'mn ines fresh', 'data-for': id, 'data-target': p.block },
    h('div', { class: 'mn-h' }, h('span', { class: 'flame', html: seal('human', 1, 11) }), h('span', { class: 'sc num', glow: A.meta.today }, fmt(A.meta.today))),
    h('div', { class: 'mn-t v-ines', html: md(text || '…') }));
  n.addEventListener('mouseenter', () => lampOn(n, true)); n.addEventListener('mouseleave', () => lampOn(n, false));
  $('.rd-margin', R).append(n); layout();
}

/* ---------------- the summons ---------------- */
function ask(agent, p, prompt) {
  const sid = 'sum-' + Date.now();
  const span = wrapRange(p.range, 'held h-' + AGENTS[agent].cls, { 'data-sum': sid });
  const ans = composeAnswer(agent, p.block, p.quote, prompt);
  openAnswer({ sid, agent, prompt, ans, span, stream: true });
}

function openAnswer({ sid, agent, prompt, ans, span, stream, instant }) {
  const margin = $('.rd-margin', R), sheet = $('.rd-sheet', R);
  margin.classList.add('quiet');
  const field = h('div', { class: `answer open a-${AGENTS[agent].cls}`, 'data-sum': sid, 'data-agent': agent });
  const top = span.getBoundingClientRect().top - margin.getBoundingClientRect().top - 12;
  field.style.top = Math.max(0, top) + 'px';
  margin.append(field);
  const st = summon(field, { agent, prompt, ans, instant, onRelayout: () => drawRays(), onAct: (v) => verdict(field, v), onFold: () => foldAnswer(field) });
  drawRays();
  scrollToEl(span, .22);
  return st;
}

function verdict(field, v) {
  field.dataset.verdict = v;
  field.classList.remove('v-kept', 'v-contested', 'v-dismissed'); field.classList.add('v-' + v);
  const vd = $('.ans-verdict', field);
  if (vd) vd.innerHTML = v === 'kept' ? `${seal('human', 1, 11)}<span class="sc">kindled · kept by Ines · ${fmt(A.meta.today)}</span>`
    : v === 'contested' ? `<span class="occ"></span><span class="sc">occulted · contested by Ines · ${fmt(A.meta.today)}</span>`
      : `<span class="sc">let go dark · ${fmt(A.meta.today)} · the words are kept, unlit</span>`;
  if (v === 'kept') bus.emit('carry', { from: 'reader', to: 'agents', who: field.dataset.agent });
  setTimeout(() => foldAnswer(field), v === 'dismissed' ? 900 : 1400);
}

function foldAnswer(field) {
  field.classList.remove('open'); field.classList.add('folded');
  $('.rd-margin', R).classList.toggle('quiet', !!$('.answer.open', R));
  if (field.dataset.verdict !== 'dismissed' && field.dataset.verdict !== 'contested') bus.emit('carry', { from: 'reader', to: 'agents', who: field.dataset.agent });
  layout();
  field.addEventListener('click', () => { if (field.classList.contains('folded')) { field.classList.remove('folded'); field.classList.add('open'); $('.rd-margin', R).classList.add('quiet'); drawRays(); } }, { once: true });
  drawRays();
}

/* the #summon state: s-01 (Claude, on the polar-bear footnote) just answered; Codex is being asked to count. */
let demoDone = false;
async function demoSummon() {
  if (S.text !== 't-moby-dick-42') reader.open('t-moby-dick-42');
  if (demoDone) { const f = $('.answer[data-sum="s-01"]', R); if (f) { f.classList.remove('folded'); f.classList.add('open'); $('.rd-margin', R).classList.add('quiet'); scrollToEl($('[data-sum="s-01"].held', R), .22, false); drawRays(); } return; }
  demoDone = true;
  await sleep(30);
  const s = A.get('s-01');
  const fn = $('[data-block="t-moby-dick-42:fn1"] p', R);
  const r = document.createRange();
  const tn = [...fn.childNodes].find(n => n.nodeType === 3 && n.textContent.includes('With reference')) || fn.childNodes[1];
  const start = tn.textContent.indexOf(s.anchor.quote);
  r.setStart(tn, start); r.setEnd(tn, start + s.anchor.quote.length);
  const span = wrapRange(r, 'held h-claude', { 'data-sum': 's-01' });
  scrollToEl(span, .22, false);
  const ans = composeAnswer('claude', 't-moby-dick-42:fn1', s.anchor.quote, s.prompt);
  const st = openAnswer({ sid: 's-01', agent: 'claude', prompt: s.prompt, ans, span, instant: true });
  scrollToEl(span, .2, false);
  await sleep(1100);
  // her next turn goes to a different agent, in the same field: the two answers stand side by side
  st.turn('codex', '@codex how many times does he actually say it? In the chapter, and in mine.');
}
export { layout as readerLayout };
