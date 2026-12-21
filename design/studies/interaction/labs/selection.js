// E. Selection & annotation — three ways to make a mark (verbs in the margin, a drawn vocabulary,
// the keyboard alone) on the same leaf of Moby-Dick, sharing one mark store and one verb executor;
// and the anchoring problem on her own changing manuscript: offsets, quote + context, edit-tracking.
import { A, SPEED, esc, md, fmt, h, $, $$, lab, WHO, AGENTS, sigil, signed, segment, stack, relRect, stream, chapterNotes, LEAVES, leafBlocks, count, words as wordCount } from '../lab.js';

const { T, notes: CORPUS } = chapterNotes();
const BLOCKS = leafBlocks(T, LEAVES[2]); // ¶24–26
const textOfBlock = (id) => BLOCKS.find((b) => b.id === id).text;

/* ------------------------------------------------------------------ geometry of text */
function offsetIn(pEl, node, off) { const r = document.createRange(); r.setStart(pEl, 0); r.setEnd(node, off); return r.toString().length; }
function rangeFor(pEl, s, e) {
  const w = document.createTreeWalker(pEl, NodeFilter.SHOW_TEXT); const r = document.createRange();
  let o = 0, n, setS = false;
  while ((n = w.nextNode())) {
    const L = n.length;
    if (!setS && s <= o + L) { r.setStart(n, s - o); setS = true; }
    if (setS && e <= o + L) { r.setEnd(n, e - o); return r; }
    o += L;
  }
  return r;
}
/** expand [s,e) to whole words */
function snapWords(text, s, e) {
  while (s > 0 && /[\w’'\-]/.test(text[s - 1])) s--;
  while (e < text.length && /[\w’'\-]/.test(text[e])) e++;
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /[\s,;:—]/.test(text[e - 1])) e--;
  return [s, e];
}
function caretAt(x, y) {
  if (document.caretPositionFromPoint) { const c = document.caretPositionFromPoint(x, y); return c ? { node: c.offsetNode, off: c.offset } : null; }
  const r = document.caretRangeFromPoint && document.caretRangeFromPoint(x, y); return r ? { node: r.startContainer, off: r.startOffset } : null;
}
const HL = typeof CSS !== 'undefined' && CSS.highlights;
function setHL(name, ranges) { if (!HL) return; if (!ranges || !ranges.length) HL.delete(name); else HL.set(name, new Highlight(...ranges)); }

/* ------------------------------------------------------------------ what an agent says when asked about a range */
function answerFor(b, s, e, question) {
  const over = CORPUS.filter((n) => n.who !== 'human' && n.target === b && n.start < e && n.end > s);
  if (over.length) { const n = over[0]; return { who: n.who, paras: [n.full || n.short] }; }
  const t = textOfBlock(b).slice(s, e);
  const w = wordCount(t), whites = count(t, /\bwhit(e|es|er|est|eness)\b/gi), commas = count(t, /[,;:—]/g);
  const para = BLOCKS.find((x) => x.id === b);
  const first = A.get(b) ? textOfBlock(b).indexOf(t) : -1;
  return { who: 'codex', paras: [`${w} word${w === 1 ? '' : 's'}, ${commas} internal pause${commas === 1 ? '' : 's'} (commas, semicolons, dashes); “white” or a derivative ${whites ? whites + (whites === 1 ? ' time' : ' times') : 'does not occur'}. It begins at character ${first + 1} of ${para.label}. I have no reading of it to offer${question ? ' beyond that' : ''}; Claude might.`] };
}
function linkCandidates(b) {
  const back = A.backlinks(b).map((x) => A.get(x.from)).filter((x) => x && /^h-/.test(x.id));
  const extra = ['h-2019-03-17', 'h-2021-02-15', 'h-2019-04-07'].map((id) => A.get(id)).filter(Boolean);
  const seen = new Set(); return [...back, ...extra].filter((x) => (seen.has(x.id) ? false : seen.add(x.id))).slice(0, 3);
}

/* ------------------------------------------------------------------ the shared reader + mark store */
const KINDS = {
  underline: { label: 'underline', key: 'u', means: 'keep this' },
  note: { label: 'note', key: 'n', means: 'a note of hers in the margin' },
  ask: { label: 'ask', key: 'a', means: 'ask an agent about exactly this' },
  dispute: { label: 'dispute', key: 'd', means: 'I do not believe this' },
  bracket: { label: 'sideline', key: '[', means: 'this whole passage' },
  link: { label: 'link', key: 'l', means: 'this belongs with something of mine' },
};
function Reader(ctx, host, { cls = '' } = {}) {
  const wrap = h(`<div class="rd ${cls}"><div class="rd-col reading"></div><div class="rd-margin"></div><svg class="rd-over" aria-hidden="true"></svg><svg class="rd-ink" aria-hidden="true"></svg></div>`);
  host.appendChild(wrap);
  const col = $('.rd-col', wrap), margin = $('.rd-margin', wrap), over = $('.rd-over', wrap);
  const marks = []; let seq = 0;
  const api = { wrap, col, margin, marks, onChange: null, extraMargin: [] };
  const cost = { keys: 0, strokes: 0, clicks: 0 };
  api.cost = cost;
  api.pEl = (b) => $(`p[data-b="${b}"]`, col);
  api.domRange = (b, s, e) => rangeFor(api.pEl(b), s, e);
  api.fromRange = (r) => {
    const pS = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement).closest('p[data-b]');
    const pE = (r.endContainer.nodeType === 1 ? r.endContainer : r.endContainer.parentElement).closest('p[data-b]');
    if (!pS || !col.contains(pS)) return null;
    const b = pS.dataset.b, t = textOfBlock(b);
    let s = offsetIn(pS, r.startContainer, r.startOffset);
    let e = pE === pS ? offsetIn(pS, r.endContainer, r.endOffset) : t.length;
    if (e < s) [s, e] = [e, s];
    [s, e] = snapWords(t, s, e);
    return e > s ? { b, s, e } : null;
  };
  function deco(sg) {
    const ms = sg.ids.map((id) => marks.find((m) => m.id === id)).filter(Boolean);
    const cls = new Set();
    ms.forEach((m) => cls.add('mk-' + m.kind + (m.kind === 'ask' && m.who ? ' mk-ask-' + m.who : '')));
    return { cls: [...cls].join(' ') };
  }
  api.render = () => {
    col.innerHTML = BLOCKS.map((b) => {
      const rs = marks.filter((m) => m.b === b.id && m.kind !== 'bracket').map((m) => ({ start: m.s, end: m.e, id: m.id }));
      const segs = segment(b.text, rs, b.em);
      return `<p data-b="${b.id}" data-n="${b.label}">${segs.map((sg) => { let t = esc(sg.text); if (sg.em) t = `<em>${t}</em>`; if (!sg.ids.length) return t; const d = deco(sg); return `<span class="mk ${d.cls}" data-ids="${sg.ids.join(' ')}">${t}</span>`; }).join('')}</p>`;
    }).join('');
    layout();
  };
  function layout() {
    [...margin.children].forEach((c) => { if (!api.extraMargin.some((x) => x.el === c)) c.remove(); });
    over.innerHTML = '';
    const items = [];
    const W = wrap.getBoundingClientRect();
    for (const m of marks) {
      const r = api.domRange(m.b, m.s, m.e);
      const rects = [...r.getClientRects()]; if (!rects.length) continue;
      const top = rects[0].top - W.top, bottom = rects[rects.length - 1].bottom - W.top;
      if (m.kind === 'bracket') {
        const x = col.getBoundingClientRect().left - W.left - 16;
        over.insertAdjacentHTML('beforeend', `<path d="M${x + 6} ${top + 3} h-6 V${bottom - 3} h6" class="bracket"/>`);
      }
      const html = marginHTML(m);
      if (!html) continue;
      const el = h(`<div class="mn mn-${m.kind}" data-mid="${m.id}" tabindex="0">${html}</div>`);
      margin.appendChild(el); m.el = el;
      items.push({ el, want: top - 2 });
    }
    for (const x of api.extraMargin) { if (x.el.parentNode !== margin) margin.appendChild(x.el); items.push({ el: x.el, want: x.want() }); }
    stack(items, { gap: 10, top: 0 });
  }
  api.layout = layout;
  function marginHTML(m) {
    const mark = `<span class="mn-k sc">${KINDS[m.kind].label}</span>`;
    if (m.kind === 'note') return `${mark}<div class="mn-text ink-human">${esc(m.note)}</div>`;
    if (m.kind === 'ask') return `${mark}<div class="mn-q ink-human">${esc(m.q || 'What is this doing?')}</div><div class="mn-a ink-${m.who}" data-ans="${m.id}">${m.answered ? `${signed(m.who)} ${m.answer.map((p) => `<p>${md(p)}</p>`).join('')}` : ''}</div>`;
    if (m.kind === 'link') return `${mark}<div class="mn-text ink-human">→ ${esc(m.linkLabel)}</div>`;
    if (m.kind === 'dispute') return `${mark}<div class="mn-text ink-human faint">no</div>`;
    return '';
  }
  api.add = (kind, rng, extra = {}) => {
    const m = { id: 'm' + ++seq, kind, b: rng.b, s: rng.s, e: rng.e, cost: { ...cost }, ...extra };
    marks.push(m);
    cost.keys = 0; cost.strokes = 0; cost.clicks = 0;
    api.render();
    if (kind === 'ask') {
      const ans = answerFor(m.b, m.s, m.e, m.q); m.who = ans.who; m.answer = ans.paras; api.render();
      const slot = $(`[data-ans="${m.id}"]`, margin);
      slot.innerHTML = signed(m.who) + ' ';
      const st = stream(slot, ans.paras, { ctx, latency: 700, reading: 'reading the passage', onPara: () => layout() });
      st.done.then(() => { m.answered = true; layout(); });
      ctx.timeout(() => layout(), 400 / SPEED);
    }
    api.onChange && api.onChange(m);
    return m;
  };
  api.remove = (pred) => { for (let i = marks.length - 1; i >= 0; i--) if (pred(marks[i])) marks.splice(i, 1); api.render(); };
  ctx.observe(wrap, () => layout());
  ctx.listen(wrap, 'keydown', () => {}, true);
  ctx.listen(window, 'keydown', (e) => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) cost.keys++; }, true);
  ctx.listen(col, 'pointerdown', () => { if (!wrap.classList.contains('gestures') || wrap.classList.contains('selecting')) cost.clicks++; });
  api.render();
  return api;
}
const costText = (c) => [c.strokes ? `${c.strokes} stroke${c.strokes > 1 ? 's' : ''}` : '', c.clicks ? `${c.clicks} press${c.clicks > 1 ? 'es' : ''}` : '', `${c.keys} key${c.keys === 1 ? '' : 's'}`].filter(Boolean).join(' + ');

/** the small ledger under each variant: what each mark cost */
function Ledger(ctx, host, rd) {
  const el = h(`<aside class="ledger"><div class="sc faint">What each mark cost</div><ol></ol><p class="faint lg-empty">No marks yet.</p></aside>`);
  host.appendChild(el);
  rd.onChange = () => {
    $('.lg-empty', el).hidden = rd.marks.length > 0;
    $('ol', el).innerHTML = rd.marks.map((m) => `<li><span class="sc">${KINDS[m.kind].label}</span> <span class="lg-q">“${esc(words(textOfBlock(m.b).slice(m.s, m.e), 6))}”</span> <span class="fig faint">${costText(m.cost)}</span></li>`).join('');
  };
  return el;
}
const words = (s, n) => { const w = String(s).split(/\s+/); return w.length > n ? w.slice(0, n).join(' ') + '…' : s; };

/* ------------------------------------------------------------------ I. verbs in the margin */
function mountVerbs(ctx) {
  const stage = h(`<div class="sel-stage"></div>`); ctx.el.appendChild(stage);
  const rd = Reader(ctx, stage, { cls: 'verbs' });
  Ledger(ctx, stage, rd);
  let pending = null; // {b,s,e}
  let mode = null; // null | 'note' | 'ask' | 'link'
  const box = h(`<div class="verbbox" hidden></div>`);
  const slot = { el: box, want: () => (pending ? rd.domRange(pending.b, pending.s, pending.e).getClientRects()[0].top - rd.wrap.getBoundingClientRect().top - 4 : 0) };
  function show() {
    if (!pending) { box.hidden = true; rd.extraMargin = []; setHL('sel-pending', null); rd.layout(); return; }
    setHL('sel-pending', [rd.domRange(pending.b, pending.s, pending.e)]);
    box.hidden = false;
    if (!mode) {
      box.innerHTML = `<div class="vb-q faint">“${esc(words(textOfBlock(pending.b).slice(pending.s, pending.e), 8))}”</div>
        <div class="vb-verbs">${['underline', 'note', 'ask', 'dispute', 'bracket', 'link'].map((k) => `<button class="verb" data-k="${k}"><span class="vb-key">${esc(KINDS[k].key)}</span>${KINDS[k].label}</button>`).join('')}<button class="verb" data-k="cite"><span class="vb-key">c</span>cite</button></div>`;
    } else if (mode === 'note' || mode === 'ask') {
      box.innerHTML = `<div class="vb-q faint">${mode === 'ask' ? 'ask about' : 'note on'} “${esc(words(textOfBlock(pending.b).slice(pending.s, pending.e), 6))}”</div><textarea class="vb-in" rows="2" placeholder="${mode === 'ask' ? 'What is this doing?' : 'your note'}"></textarea><div class="faint vb-hint"><kbd>⏎</kbd> ${mode === 'ask' ? 'asks' : 'keeps it'} · <kbd>Esc</kbd> backs out</div>`;
      // focused below, once it is in the margin
    } else if (mode === 'link') {
      const c = linkCandidates(pending.b);
      box.innerHTML = `<div class="vb-q faint">link to one of hers</div><ol class="vb-links">${c.map((x, i) => `<li><button class="verb" data-link="${x.id}"><span class="vb-key">${i + 1}</span>${esc(x.title)}</button> <span class="faint">${fmt(x.date)}</span></li>`).join('')}</ol>`;
    }
    rd.extraMargin = [slot]; rd.layout(); const inp = $('.vb-in', box); if (inp && document.activeElement !== inp) inp.focus({ preventScroll: true }); box.scrollIntoView({ block: 'nearest' });
  }
  function act(k) {
    if (!pending) return;
    if (k === 'cite') {
      const b = BLOCKS.find((x) => x.id === pending.b);
      const cite = `Melville, Moby-Dick, ch. 42, ${b.label}: “${textOfBlock(pending.b).slice(pending.s, pending.e)}”`;
      try { navigator.clipboard && navigator.clipboard.writeText(cite).catch(() => {}); } catch {}
      ctx.status('Copied: ' + cite);
      pending = null; mode = null; show(); return;
    }
    if (k === 'note' || k === 'ask' || k === 'link') { mode = k; show(); return; }
    rd.add(k, pending); pending = null; mode = null; show();
    ctx.status('Marked. Select again for another.');
  }
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]'); if (b) act(b.dataset.k);
    const l = e.target.closest('[data-link]'); if (l) { const x = A.get(l.dataset.link); rd.add('link', pending, { linkTo: x.id, linkLabel: x.title }); pending = null; mode = null; show(); }
  });
  box.addEventListener('keydown', (e) => {
    if (!e.target.matches('.vb-in')) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = e.target.value.trim(); if (mode === 'note' && !v) return; rd.add(mode, pending, mode === 'note' ? { note: v } : { q: v || 'What is this doing?' }); pending = null; mode = null; show(); }
    if (e.key === 'Escape') { e.preventDefault(); mode = null; show(); }
    e.stopPropagation();
  });
  ctx.listen(document, 'mouseup', (e) => {
    if (box.contains(e.target)) return;
    ctx.timeout(() => {
      const s = getSelection(); if (!s.rangeCount || s.isCollapsed) return;
      const r = rd.fromRange(s.getRangeAt(0)); if (!r) return;
      pending = r; mode = null; s.removeAllRanges(); show();
      ctx.status('The verbs are in the margin beside the words: click one, or press its letter.');
    }, 0);
  });
  rd.margin.addEventListener('keydown', (e) => { const mn = e.target.closest('.mn'); if (mn && (e.key === 'Delete' || e.key === 'Backspace')) { rd.remove((m) => m.id === mn.dataset.mid); rd.onChange(); } });
  ctx.keys((e, ed) => {
    if (ed || !pending) return;
    if (mode === 'link' && /^[1-3]$/.test(e.key)) { const c = linkCandidates(pending.b)[+e.key - 1]; if (c) { e.preventDefault(); rd.add('link', pending, { linkTo: c.id, linkLabel: c.title }); pending = null; mode = null; show(); } return; }
    if (e.key === 'Escape') { e.preventDefault(); if (mode) mode = null; else pending = null; show(); return; }
    if (mode) return;
    const k = Object.keys(KINDS).find((x) => KINDS[x].key === e.key) || (e.key === 'c' ? 'cite' : null);
    if (k) { e.preventDefault(); act(k); }
  });
  window.__sel = { select: (b, phrase) => { const t = textOfBlock(b); const s = t.indexOf(phrase); pending = { b, s, e: s + phrase.length }; mode = null; show(); }, rd };
  ctx.status('Select words with the pointer. The verbs appear in the margin, level with the line, never over the text.');
}

/* ------------------------------------------------------------------ II. a drawn vocabulary */
const GESTURES = [
  { id: 'underline', path: 'M4 22 C 20 24, 44 23, 70 22', means: 'underline: keep this' },
  { id: 'dispute', path: 'M4 14 C 22 13, 46 15, 70 14', means: 'strike through: I do not believe this', over: true },
  { id: 'bracket', path: 'M30 3 C 24 8, 24 26, 30 31', means: 'sideline in the margin: this whole passage' },
  { id: 'ask', path: 'M20 17 C 20 6, 56 5, 58 15 C 60 27, 22 30, 19 18', means: 'ring: ask an agent about this', over: true },
  { id: 'erase', path: 'M8 20 L 18 9 L 26 22 L 36 9 L 44 22 L 54 9 L 62 21', means: 'scribble: take my mark away', over: true },
];
function recognize(pts, colRect) {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const w = x1 - x0, hgt = y1 - y0;
  let rev = 0, dir = 0;
  for (let i = 1; i < pts.length; i++) { const dx = pts[i].x - pts[i - 1].x; if (Math.abs(dx) < 2) continue; const d = Math.sign(dx); if (dir && d !== dir) rev++; dir = d; }
  const close = Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y);
  if (w < 12 && hgt < 12) return null;
  if (rev >= 3 && w > 24) return { kind: 'erase', x0, x1, y0, y1 };
  if (pts.length > 8 && close < 0.35 * Math.max(w, hgt) && w > 18 && hgt > 10) return { kind: 'ask', x0, x1, y0, y1 };
  if (hgt < 0.4 * w) return { kind: 'line', x0, x1, y: ys.reduce((a, b) => a + b, 0) / ys.length, y0, y1 };
  if (w < 0.45 * hgt && x1 < colRect.left + 18) return { kind: 'bracket', y0, y1 };
  return null;
}
function mountGestures(ctx) {
  const stage = h(`<div class="sel-stage"></div>`); ctx.el.appendChild(stage);
  const rd = Reader(ctx, stage, { cls: 'gestures' });
  Ledger(ctx, stage, rd);
  stage.insertAdjacentHTML('beforeend', `<aside class="vocab"><div class="sc faint">The vocabulary</div>${GESTURES.map((g) => `<div class="vg"><svg viewBox="0 0 74 34" class="vg-svg">${g.over ? '<path d="M6 16h60" class="vg-text"/>' : '<path d="M6 16h60" class="vg-text"/>'}<path d="${g.path}" class="vg-ink"/></svg><span>${esc(g.means)}</span></div>`).join('')}
    <p class="faint vg-note">Draw over the words with the pointer. Hold <kbd>⇧</kbd> to select instead, then <kbd>_</kbd> <kbd>~</kbd> <kbd>[</kbd> <kbd>o</kbd> <kbd>x</kbd> make the same marks from the keyboard.</p></aside>`);
  const ink = $('.rd-ink', rd.wrap);
  let pts = null, path = null;
  const W = () => rd.wrap.getBoundingClientRect();
  function flash(x, y, label, ok = true) {
    const t = h(`<div class="g-flash ${ok ? '' : 'no'}" style="left:${x}px;top:${y}px">${esc(label)}</div>`);
    rd.wrap.appendChild(t); ctx.timeout(() => t.classList.add('gone'), 700); ctx.timeout(() => t.remove(), 1300);
  }
  function rangeBetween(xa, xb, y) {
    const a = caretAt(xa, y), b = caretAt(xb, y);
    if (!a || !b) return null;
    const r = document.createRange();
    try { r.setStart(a.node, a.off); r.setEnd(b.node, b.off); } catch { return null; }
    return rd.fromRange(r);
  }
  function lineAt(x, y) {
    // the text line nearest y: probe upward from the stroke so an underline drawn below the words finds them
    for (let dy = 0; dy <= 22; dy += 3) { const c = caretAt(x, y - dy); if (c && rd.col.contains(c.node)) { const r = document.createRange(); r.setStart(c.node, c.off); const rect = r.getClientRects()[0] || (c.node.parentElement && c.node.parentElement.getClientRects()[0]); if (rect) return rect; } }
    return null;
  }
  function apply(g) {
    const colR = rd.col.getBoundingClientRect();
    const w = W();
    if (!g) return flash(pts[pts.length - 1].x - w.left, pts[pts.length - 1].y - w.top, 'not a mark', false);
    if (g.kind === 'line') {
      const lr = lineAt((g.x0 + g.x1) / 2, g.y);
      if (!lr) return flash(g.x1 - w.left, g.y - w.top, 'not on the text', false);
      const rel = (g.y - lr.top) / (lr.bottom - lr.top);
      const kind = rel > 0.66 ? 'underline' : 'dispute';
      const r = rangeBetween(Math.max(g.x0, colR.left + 1), Math.min(g.x1, colR.right - 1), (lr.top + lr.bottom) / 2);
      if (!r) return flash(g.x1 - w.left, g.y - w.top, 'not on the text', false);
      rd.add(kind, r); flash(g.x1 - w.left + 6, g.y - w.top - 10, KINDS[kind].label);
    } else if (g.kind === 'bracket') {
      const a = caretAt(colR.left + 2, g.y0 + 8), b = caretAt(colR.right - 2, g.y1 - 8);
      if (!a || !b) return flash(colR.left - w.left - 60, g.y0 - w.top, 'not beside the text', false);
      const r = document.createRange(); r.setStart(a.node, a.off); r.setEnd(b.node, b.off);
      const x = rd.fromRange(r); if (!x) return;
      rd.add('bracket', x); flash(colR.left - w.left - 80, g.y0 - w.top - 18, 'sideline');
    } else if (g.kind === 'ask') {
      const lr = lineAt((g.x0 + g.x1) / 2, (g.y0 + g.y1) / 2 + 4);
      const r = lr && rangeBetween(g.x0 + 4, g.x1 - 4, (lr.top + lr.bottom) / 2);
      if (!r) return flash(g.x1 - w.left, g.y0 - w.top, 'not on the text', false);
      rd.add('ask', r, { q: 'What is this doing?' }); flash(g.x1 - w.left + 6, g.y0 - w.top - 12, 'ask');
    } else if (g.kind === 'erase') {
      const hit = rd.marks.filter((m) => { const rects = [...rd.domRange(m.b, m.s, m.e).getClientRects()]; return rects.some((rc) => rc.right > g.x0 && rc.left < g.x1 && rc.bottom > g.y0 - 6 && rc.top < g.y1 + 6); });
      if (!hit.length) return flash(g.x1 - w.left, g.y0 - w.top, 'nothing of mine here', false);
      rd.remove((m) => hit.includes(m)); rd.onChange(); flash(g.x1 - w.left + 6, g.y0 - w.top - 12, 'erased');
    }
  }
  ctx.listen(rd.wrap, 'pointerdown', (e) => {
    if (e.shiftKey || e.button !== 0 || e.target.closest('.rd-margin')) return;
    e.preventDefault();
    pts = [{ x: e.clientX, y: e.clientY }];
    const w = W();
    path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', 'stroke'); ink.appendChild(path);
    path.setAttribute('d', `M${e.clientX - w.left} ${e.clientY - w.top}`);
    try { rd.wrap.setPointerCapture(e.pointerId); } catch {}
  });
  ctx.listen(rd.wrap, 'pointermove', (e) => {
    if (!pts) return;
    pts.push({ x: e.clientX, y: e.clientY });
    const w = W();
    path.setAttribute('d', path.getAttribute('d') + ` L${e.clientX - w.left} ${e.clientY - w.top}`);
  });
  ctx.listen(rd.wrap, 'pointerup', () => {
    if (!pts) return;
    rd.cost.strokes++;
    const g = recognize(pts, rd.col.getBoundingClientRect());
    apply(g);
    const p = path; p.classList.add('done'); ctx.timeout(() => p.remove(), 900);
    pts = null; path = null;
  });
  // keyboard equivalents over a shift-selection
  ctx.keys((e, ed) => {
    if (ed) return;
    const map = { _: 'underline', '~': 'dispute', '[': 'bracket', o: 'ask', x: 'erase' };
    const k = map[e.key]; if (!k) return;
    const s = getSelection(); if (!s.rangeCount || s.isCollapsed) return;
    const r = rd.fromRange(s.getRangeAt(0)); if (!r) return;
    e.preventDefault(); s.removeAllRanges();
    if (k === 'erase') { rd.remove((m) => m.b === r.b && m.s < r.e && m.e > r.s); rd.onChange(); return; }
    rd.add(k, r, k === 'ask' ? { q: 'What is this doing?' } : {});
  });
  ctx.listen(document, 'keydown', (e) => { if (e.key === 'Shift') rd.wrap.classList.add('selecting'); });
  ctx.listen(document, 'keyup', (e) => { if (e.key === 'Shift') rd.wrap.classList.remove('selecting'); });
  window.__sel = { rd };
  ctx.status('Draw on the page: a line under words, a line through them, a ring, a sideline, a scribble.');
}

/* ------------------------------------------------------------------ III. the keyboard alone */
function units(text) {
  const sent = [], clause = [], word = [];
  const re = /[^.?!]+[.?!]+["”’)]*\s*|[^.?!]+$/g; let m;
  while ((m = re.exec(text))) { const s = m.index, e = s + m[0].trimEnd().length; if (e > s) sent.push([s, e]); }
  const rc = /[^,;:—]+[,;:—]?/g;
  while ((m = rc.exec(text))) { let s = m.index, e = s + m[0].length; while (s < e && /\s/.test(text[s])) s++; while (e > s && /[\s,;:—]/.test(text[e - 1])) e--; if (e - s > 1) clause.push([s, e]); }
  const rw = /[A-Za-z’'\-]+/g;
  while ((m = rw.exec(text))) word.push([m.index, m.index + m[0].length]);
  return { sentence: sent, clause, word };
}
function mountKeys(ctx) {
  const stage = h(`<div class="sel-stage"></div>`); ctx.el.appendChild(stage);
  const rd = Reader(ctx, stage, { cls: 'keys' });
  Ledger(ctx, stage, rd);
  stage.insertAdjacentHTML('beforeend', `<aside class="vocab kb-legend"><div class="sc faint">The keys</div>
    <table class="kb-t"><tr><td><kbd>j</kbd> <kbd>k</kbd></td><td>next, previous sentence</td></tr>
    <tr><td><kbd>l</kbd> <kbd>h</kbd></td><td>next, previous clause</td></tr>
    <tr><td><kbd>w</kbd> <kbd>b</kbd></td><td>next, previous word</td></tr>
    <tr><td><kbd>⇧</kbd> + any</td><td>stretch instead of move</td></tr>
    <tr><td><kbd>,</kbd> <kbd>.</kbd></td><td>shrink to clause, grow to sentence</td></tr>
    <tr><td colspan="2" class="kb-sep"></td></tr>
    <tr><td><kbd>u</kbd></td><td>underline</td></tr><tr><td><kbd>n</kbd></td><td>note (type, <kbd>⏎</kbd>)</td></tr>
    <tr><td><kbd>a</kbd></td><td>ask (type, <kbd>⏎</kbd>)</td></tr><tr><td><kbd>d</kbd></td><td>dispute</td></tr>
    <tr><td><kbd>[</kbd></td><td>sideline</td></tr><tr><td><kbd>x</kbd></td><td>take my mark away</td></tr></table>
    <div class="kb-echo"><span class="sc faint">typed</span> <span class="kb-keys"></span></div></aside>`);
  const echo = $('.kb-keys', stage);
  const U = Object.fromEntries(BLOCKS.map((b) => [b.id, units(b.text)]));
  let cur = { b: BLOCKS[0].id, s: U[BLOCKS[0].id].sentence[0][0], e: U[BLOCKS[0].id].sentence[0][1], unit: 'sentence' };
  let typed = [];
  let inputEl = null;
  const bi = (b) => BLOCKS.findIndex((x) => x.id === b);
  function draw() {
    setHL('kb-cursor', [rd.domRange(cur.b, cur.s, cur.e)]);
    const r = rd.domRange(cur.b, cur.s, cur.e).getClientRects()[0];
    if (r) { const W = rd.wrap.getBoundingClientRect(); let tick = $('.kb-tick', rd.wrap); if (!tick) { tick = h('<div class="kb-tick"></div>'); rd.wrap.appendChild(tick); } tick.style.top = r.top - W.top + 'px'; tick.dataset.unit = cur.unit; tick.textContent = cur.unit; }
    echo.innerHTML = typed.map((k) => `<kbd>${esc(k)}</kbd>`).join(' ') + (typed.length ? ` <span class="faint">${typed.length} so far</span>` : '<span class="faint">nothing yet</span>');
  }
  function step(unit, dir, extend) {
    // find the unit after/before the current end/start, across paragraphs
    let i = bi(cur.b);
    const list = U[BLOCKS[i].id][unit];
    if (dir > 0) {
      const from = extend ? cur.e : (cur.unit === unit ? cur.s : cur.s - 1);
      let nx = list.find(([s]) => s > from);
      if (!nx) { if (i < BLOCKS.length - 1 && !extend) { i++; nx = U[BLOCKS[i].id][unit][0]; cur = { b: BLOCKS[i].id, s: nx[0], e: nx[1], unit }; return; } return; }
      if (extend) cur = { ...cur, e: nx[1], unit }; else cur = { b: BLOCKS[i].id, s: nx[0], e: nx[1], unit };
    } else {
      const from = extend ? cur.e : cur.s;
      const pv = [...list].reverse().find(([s, e]) => (extend ? e < from && e > cur.s : s < from));
      if (!pv) { if (!extend && i > 0) { i--; const l2 = U[BLOCKS[i].id][unit]; const last = l2[l2.length - 1]; cur = { b: BLOCKS[i].id, s: last[0], e: last[1], unit }; } return; }
      if (extend) cur = { ...cur, e: pv[1], unit }; else cur = { b: BLOCKS[i].id, s: pv[0], e: pv[1], unit };
    }
  }
  function shrink() { const c = U[cur.b].clause.find(([s, e]) => s >= cur.s && e <= cur.e) || U[cur.b].clause.find(([s, e]) => s <= cur.s && e >= cur.s); if (c) cur = { ...cur, s: c[0], e: c[1], unit: 'clause' }; }
  function grow() { const s = U[cur.b].sentence.find(([a, b]) => a <= cur.s && b >= cur.s); if (s) cur = { ...cur, s: s[0], e: Math.max(s[1], cur.e), unit: 'sentence' }; }
  function ask(kind) {
    const W = rd.wrap.getBoundingClientRect(); const r = rd.domRange(cur.b, cur.s, cur.e).getClientRects()[0];
    inputEl = h(`<div class="mn kb-input"><span class="mn-k sc">${kind === 'ask' ? 'ask' : 'note'}</span><textarea rows="2" placeholder="${kind === 'ask' ? 'What is this doing?' : 'your note'}"></textarea><div class="faint vb-hint"><kbd>⏎</kbd> ${kind === 'ask' ? 'asks' : 'keeps it'} · <kbd>Esc</kbd> backs out</div></div>`);
    rd.extraMargin = [{ el: inputEl, want: () => r.top - W.top - 2 }]; rd.layout();
    const ta = $('textarea', inputEl); ta.focus();
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = ta.value.trim(); if (kind === 'note' && !v) return; typed.push('⏎'); finish(); rd.add(kind, cur, kind === 'note' ? { note: v } : { q: v || 'What is this doing?' }); }
      if (e.key === 'Escape') { e.preventDefault(); finish(); }
    });
    function finish() { rd.extraMargin = []; inputEl = null; rd.layout(); typed = []; draw(); }
  }
  ctx.keys((e, ed) => {
    if (ed) return;
    const k = e.key, lk = k.toLowerCase(), ext = e.shiftKey;
    const moves = { j: ['sentence', 1], k: ['sentence', -1], l: ['clause', 1], h: ['clause', -1], w: ['word', 1], b: ['word', -1] };
    if (moves[lk]) { e.preventDefault(); typed.push(ext ? '⇧' + lk : lk); step(...moves[lk], ext); draw(); return; }
    if (k === ',') { e.preventDefault(); typed.push(','); shrink(); draw(); return; }
    if (k === '.') { e.preventDefault(); typed.push('.'); grow(); draw(); return; }
    const verb = { u: 'underline', d: 'dispute', '[': 'bracket' }[k];
    if (verb) { e.preventDefault(); typed.push(k); rd.add(verb, { b: cur.b, s: cur.s, e: cur.e }); typed = []; draw(); return; }
    if (k === 'n' || k === 'a') { e.preventDefault(); typed.push(k); draw(); ask(k === 'n' ? 'note' : 'ask'); return; }
    if (k === 'x') { e.preventDefault(); rd.remove((m) => m.b === cur.b && m.s < cur.e && m.e > cur.s); rd.onChange(); typed = []; draw(); }
  });
  const prevRender = rd.render; rd.render = () => { prevRender(); ctx.raf(draw); };
  draw();
  ctx.status('No pointer. The cursor is a sentence, a clause or a word, and the verbs are letters.');
}

/* ------------------------------------------------------------------ IV. anchoring through revision */
const MS = A.get('ms-unlit/07').text.map((p) => p.replace(/\*/g, ''));
const ANCHORS = [
  { id: 'X1', who: 'codex', quote: 'Double elephant, forty inches by twenty-seven.', note: 'Double elephant is 40 × 26¾ in. in the paper-makers’ table; twenty-seven is the rounded figure a surveyor would say.', lab: true },
  { id: 'H2', who: 'human', quote: '—I saw it, sir. I did not measure it.', note: 'The whole book in one line?', lab: true },
  { id: 'H1', who: 'human', quote: 'three whites on a chart', note: 'This is the spine. Make the three whites come back in ch. 21.', lab: true },
  { id: 'A1', who: 'antigravity', quote: 'the colour of a mussel shell', note: 'The skylight is the one white in the cabin nobody drew. Mussel shell: blue-black outside, the white inside.', lab: true },
  { id: 'C1', who: 'claude', quote: 'It made things worse. He saw that as soon as the ink took.', note: A.get('s-07').residue.gloss.replace(/ — Claude$/, ''), summons: 's-07' },
];
const find = (doc, q) => { for (let p = 0; p < doc.length; p++) { const i = doc[p].indexOf(q); if (i >= 0) return { p, i }; } return null; };
const EDITS = [
  { title: 'She adds a first sentence to ¶1.', make: (d) => ({ type: 'insertText', p: 0, at: 0, text: 'Garrow was given the sheet at Tobermory, with his instructions folded inside it. ' }) },
  { title: 'She adds a short paragraph before Wybrow comes down.', make: (d) => ({ type: 'insertPara', at: find(d, 'He was grinding ink when Wybrow').p, text: 'There was a rule aboard that the chart was not spoken of at meals, and like all the rules it was kept by everyone but Wybrow.' }) },
  { title: 'She rewrites “three whites on a chart” as “three kinds of white on a chart”.', make: (d) => { const f = find(d, 'three whites on a chart'); return { type: 'replace', p: f.p, from: f.i + 6, to: f.i + 12, text: 'kinds of white' }; } },
  { title: 'She cuts the line “—I saw it, sir. I did not measure it.”', make: (d) => ({ type: 'deletePara', p: find(d, '—I saw it, sir.').p }) },
  { title: 'She moves the mussel-shell paragraph after the ruled border.', make: (d) => { const from = find(d, 'The skylight had gone the colour').p; const after = find(d, 'It made things worse.').p; return { type: 'movePara', from, to: after }; } },
  { title: 'The chapter comes back from her laptop (a git pull): “Double elephant” is now “Double-elephant”, and a sentence of ¶1 is gone. No edit history came with it.', make: (d) => { const n = d.slice(); const f = find(n, 'Double elephant'); n[f.p] = n[f.p].replace('Double elephant, forty', 'Double-elephant, forty').replace(' Nobody aboard the Kittiwake was allowed to put a mug down on the chart table after that.', ''); return { type: 'external', doc: n }; } },
];
function applyOp(doc, op) {
  const d = doc.slice();
  if (op.type === 'insertText') d[op.p] = d[op.p].slice(0, op.at) + op.text + d[op.p].slice(op.at);
  else if (op.type === 'insertPara') d.splice(op.at, 0, op.text);
  else if (op.type === 'replace') d[op.p] = d[op.p].slice(0, op.from) + op.text + d[op.p].slice(op.to);
  else if (op.type === 'deletePara') d.splice(op.p, 1);
  else if (op.type === 'movePara') { const [x] = d.splice(op.from, 1); d.splice(op.to, 0, x); }
  else if (op.type === 'external') return op.doc.slice();
  return d;
}
// versions and ops
const VERS = [MS]; const OPS = [];
for (const e of EDITS) { const op = e.make(VERS[VERS.length - 1]); OPS.push(op); VERS.push(applyOp(VERS[VERS.length - 1], op)); }
const ORIG = ANCHORS.map((a) => { const f = find(MS, a.quote); const t = MS[f.p]; return { ...a, p: f.p, start: f.i, end: f.i + a.quote.length, prefix: t.slice(Math.max(0, f.i - 32), f.i), suffix: t.slice(f.i + a.quote.length, f.i + a.quote.length + 32) }; });

const stem = (w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
const toks = (s) => (s.toLowerCase().match(/[a-z0-9’']+/g) || []).map(stem);
function lcs(a, b) { const m = Array(b.length + 1).fill(0); for (let i = 1; i <= a.length; i++) { let prev = 0; for (let j = 1; j <= b.length; j++) { const tmp = m[j]; m[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(m[j], m[j - 1]); prev = tmp; } } return m[b.length]; }
function quoteFind(doc, a) {
  let best = null;
  doc.forEach((t, p) => { let i = t.indexOf(a.quote); while (i >= 0) { const sc = (t.slice(Math.max(0, i - 32), i) === a.prefix ? 1 : 0) + (t.slice(i + a.quote.length, i + a.quote.length + 32) === a.suffix ? 1 : 0); if (!best || sc > best.sc) best = { p, start: i, end: i + a.quote.length, sc, conf: 1 }; i = t.indexOf(a.quote, i + 1); } });
  if (best) return best;
  const qw = toks(a.quote);
  doc.forEach((t, p) => {
    const ws = []; const re = /[A-Za-z0-9’']+/g; let m; while ((m = re.exec(t))) ws.push({ w: stem(m[0].toLowerCase()), s: m.index, e: m.index + m[0].length });
    for (let i = 0; i < ws.length; i++) for (let L = Math.max(1, qw.length - 3); L <= qw.length + 3 && i + L <= ws.length; L++) {
      const cand = ws.slice(i, i + L).map((x) => x.w); const sim = (2 * lcs(qw, cand)) / (qw.length + cand.length);
      const c2 = Math.min(0.99, sim); if (sim >= 0.6 && (!best || c2 > best.conf)) best = { p, start: ws[i].s, end: ws[i + L - 1].e, conf: c2 };
    }
  });
  return best;
}
function trackOp(a, op, prevDoc, newDoc) {
  if (a.dead) return a;
  const x = { ...a };
  if (op.type === 'insertText') { if (op.p === x.p) { const L = op.text.length; if (op.at <= x.start) { x.start += L; x.end += L; } else if (op.at < x.end) x.end += L; } }
  else if (op.type === 'insertPara') { if (op.at <= x.p) x.p++; }
  else if (op.type === 'replace') {
    if (op.p === x.p) { const d = op.text.length - (op.to - op.from);
      if (op.to <= x.start) { x.start += d; x.end += d; } else if (op.from >= x.end) { /* after */ } else if (op.from <= x.start && op.to >= x.end) { x.dead = { before: prevDoc[x.p - 1], after: prevDoc[x.p + 1], quote: prevDoc[x.p].slice(x.start, x.end) }; } else { x.end = Math.max(op.from + op.text.length, x.end + d); x.start = Math.min(x.start, op.from); } }
  } else if (op.type === 'deletePara') {
    if (op.p === x.p) x.dead = { before: prevDoc[x.p - 1], after: prevDoc[x.p + 1], quote: prevDoc[x.p].slice(x.start, x.end) }; else if (op.p < x.p) x.p--;
  } else if (op.type === 'movePara') {
    if (x.p === op.from) x.p = op.to; else { let q = x.p; if (q > op.from) q--; if (q >= op.to) q++; x.p = q; }
  } else if (op.type === 'external') {
    // no history: fall back to quote + context, with what the anchor last covered as the quote
    const last = prevDoc[x.p].slice(x.start, x.end);
    const t = prevDoc[x.p];
    const r = quoteFind(newDoc, { quote: last, prefix: t.slice(Math.max(0, x.start - 32), x.start), suffix: t.slice(x.end, x.end + 32) });
    if (r) { x.p = r.p; x.start = r.start; x.end = r.end; x.fallback = r.conf; } else x.dead = { before: prevDoc[x.p - 1], after: prevDoc[x.p + 1], quote: last, fallback: true };
  }
  return x;
}
/** resolve all anchors at version v under each strategy */
function resolveAll(v) {
  const doc = VERS[v];
  const out = { offsets: {}, quote: {}, track: {} };
  for (const a of ORIG) {
    // 1. offsets: paragraph index + character offsets, frozen at the moment of marking
    const t = doc[a.p];
    if (t == null || a.start >= t.length) out.offsets[a.id] = { state: 'orphan', why: 'the paragraph it pointed into no longer exists' };
    else { const got = t.slice(a.start, a.end); out.offsets[a.id] = { state: got === a.quote ? 'holds' : 'drift', p: a.p, start: a.start, end: Math.min(a.end, t.length), got }; }
    // 2. quote + context
    const q = quoteFind(doc, a);
    out.quote[a.id] = q ? { state: q.conf === 1 ? 'holds' : 'moved', conf: q.conf, p: q.p, start: q.start, end: q.end, got: doc[q.p].slice(q.start, q.end) } : { state: 'orphan', why: 'the words are gone and nothing near enough remains' };
    // 3. edit-tracking (falls back to quote + context when an edit arrives without history)
    let x = { ...a };
    for (let k = 0; k < v; k++) x = trackOp(x, OPS[k], VERS[k], VERS[k + 1]);
    out.track[a.id] = x.dead ? { state: 'orphan', why: 'its words were deleted', dead: x.dead } : { state: x.fallback ? (x.fallback === 1 ? 'holds' : 'moved') : 'holds', conf: x.fallback || 1, p: x.p, start: x.start, end: x.end, got: doc[x.p].slice(x.start, x.end), fellBack: !!x.fallback };
  }
  return out;
}
const STRATS = [
  { id: 'offsets', title: 'Offsets', sub: 'paragraph and character position, frozen when marked', the: 'the problem' },
  { id: 'quote', title: 'Quote + context', sub: 'the marked words and 32 characters either side, found again by fuzzy match', the: 'solution one' },
  { id: 'track', title: 'Edit-tracking', sub: 'the anchor rides every edit she makes; quote + context when an edit comes without history', the: 'solution two' },
];
function mountAnchors(ctx) {
  const el = h(`<div class="anc-stage"><div class="anc-text v-scroll"><div class="anc-inner"></div></div><aside class="anc-side v-scroll"></aside></div>`);
  ctx.el.appendChild(el);
  const textEl = $('.anc-inner', el), side = $('.anc-side', el);
  let v = 0, view = 'track', focus = null;
  const reattach = { offsets: {}, quote: {}, track: {} };
  function cell(r, sid) {
    const R = reattach[sid];
    if (r.state === 'holds') return `<span class="st st-holds">holds</span>${r.fellBack ? '<div class="st-got">found again by quote: the edit came without history</div>' : ''}`;
    if (r.state === 'reattached') return `<span class="st st-reattached">re-attached by hand</span><div class="st-got">“${esc(words(r.got, 6))}”</div>`;
    if (r.state === 'moved') return `<span class="st st-moved">found again</span> <span class="fig faint">${Math.round(r.conf * 100)}%</span><div class="st-got">“${esc(words(r.got, 7))}”</div>`;
    if (r.state === 'drift') return `<span class="st st-drift">silently wrong</span><div class="st-got">now on “${esc(words(r.got, 6))}”</div>`;
    return `<span class="st st-orphan">orphaned</span><div class="st-got faint">${esc(r.why)}</div>`;
  }
  function draw() {
    const res = resolveAll(v);
    // apply manual re-attachments
    for (const s of STRATS) for (const id in reattach[s.id]) if (res[s.id][id].state === 'orphan' || res[s.id][id].state === 'drift') res[s.id][id] = { ...reattach[s.id][id], state: 'reattached' };
    const doc = VERS[v];
    const R = res[view];
    // text with the chosen strategy's anchors
    const byP = {};
    for (const a of ORIG) { const r = R[a.id]; if (r.state === 'orphan') continue; (byP[r.p] = byP[r.p] || []).push({ start: r.start, end: r.end, id: a.id }); }
    const changed = new Set();
    if (v > 0) { const op = OPS[v - 1]; if (op.type === 'insertText' || op.type === 'replace') changed.add(op.p); if (op.type === 'insertPara') changed.add(op.at); if (op.type === 'movePara') changed.add(op.to); if (op.type === 'external') doc.forEach((t, i) => { if (t !== VERS[v - 1][i]) changed.add(i); }); }
    textEl.innerHTML = `<div class="folio">The Unlit Coast · 7 · The White on the Sheet · <span class="faint">as ${esc(STRATS.find((s) => s.id === view).title.toLowerCase())} sees it, after ${v} of ${EDITS.length} revisions</span></div>` +
      doc.map((t, i) => {
        const rs = byP[i] || [];
        const segs = segment(t, rs);
        return `<p class="${changed.has(i) ? 'chg' : ''}" data-p="${i}" data-n="${i + 1}">${segs.map((sg) => { if (!sg.ids.length) return esc(sg.text); const who = ORIG.find((a) => a.id === sg.ids[0]).who; const st = R[sg.ids[0]].state; return `<span class="anc-hl hl-${who} st-${st} ${sg.ids.includes(focus) ? 'focus' : ''}" data-ids="${sg.ids.join(' ')}">${esc(sg.text)}</span>`; }).join('')}${rs.length ? `<span class="anc-tags">${[...new Set(rs.map((r) => r.id))].map((id) => `<span class="anc-tag ink-${ORIG.find((a) => a.id === id).who}">${id}</span>`).join('')}</span>` : ''}</p>`;
      }).join('');
    // side: step, table, shelf
    const orphans = ORIG.filter((a) => res[view][a.id].state === 'orphan');
    side.innerHTML = `<div class="anc-step"><span class="sc faint">revision</span> <span class="fig anc-v">${v}</span><span class="faint fig">/${EDITS.length}</span>
        <button class="verb" data-step="-1" ${v === 0 ? 'disabled' : ''}>← back</button> <button class="verb" data-step="1" ${v === EDITS.length ? 'disabled' : ''}>revise →</button>
        <p class="anc-edit">${v === 0 ? 'Five marks on her chapter as she left it on 2 June. Press <kbd>→</kbd> to revise it.' : esc(EDITS[v - 1].title)}</p></div>
      <table class="anc-t"><thead><tr><th></th>${STRATS.map((s, i) => `<th class="${s.id === view ? 'on' : ''}" data-view="${s.id}"><span class="fig faint">${i + 1}</span> ${esc(s.title)}<div class="faint anc-the">${esc(s.the)}</div></th>`).join('')}</tr></thead>
      <tbody>${ORIG.map((a) => `<tr data-a="${a.id}" class="${focus === a.id ? 'focus' : ''}"><td class="anc-who"><span class="ink-${a.who}">${sigil(a.who)} ${a.id}</span><div class="anc-q">“${esc(words(a.quote, 6))}”</div></td>${STRATS.map((s) => `<td class="${s.id === view ? 'on' : ''}">${cell(res[s.id][a.id], s.id)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <div class="shelf"><div class="sc faint">The orphan shelf · ${esc(STRATS.find((s) => s.id === view).title.toLowerCase())}</div>
        ${orphans.length ? orphans.map((a) => { const r = res[view][a.id]; const d = r.dead; return `<div class="orph ${focus === a.id ? 'focus' : ''}" data-a="${a.id}" tabindex="0"><div><span class="ink-${a.who}">${sigil(a.who)} ${WHO[a.who].short}</span> <span class="faint">on “${esc(words(a.quote, 8))}”</span></div><div class="orph-note">${md(a.note)}</div>${d ? `<div class="orph-ctx faint">last seen between “${esc(words((d.before || '').split(/(?<=[.?!])\s+/).pop() || '', 7))}” and “${esc(words(d.after || '', 7))}”</div>` : `<div class="orph-ctx faint">${esc(r.why)}; no record of where it was</div>`}<div class="orph-act"><button class="verb" data-reattach="${a.id}">re-attach</button> <span class="faint">select new words, then <kbd>R</kbd></span></div></div>`; }).join('') : '<p class="faint">Nothing has lost its place.</p>'}
      </div>
      <p class="anc-legend faint"><kbd>←</kbd> <kbd>→</kbd> revise · <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> show the text as each strategy sees it · <kbd>Tab</kbd> to an orphan, select words, <kbd>R</kbd> re-attaches</p>`;
    ctx.status(v === 0 ? 'The marks as made.' : `After revision ${v}: ${EDITS[v - 1].title}`);
  }
  function doReattach(id) {
    const s = getSelection(); if (!s.rangeCount || s.isCollapsed) { ctx.status('Select the words in the chapter that the note now belongs to, then press R.'); return; }
    const r = s.getRangeAt(0); const pEl = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement).closest('p[data-p]'); if (!pEl) return;
    const p = +pEl.dataset.p; const t = VERS[v][p]; let a0 = offsetIn(pEl, r.startContainer, r.startOffset), a1 = offsetIn(pEl, r.endContainer, r.endOffset);
    // offsets in p exclude the tag text appended at the end
    [a0, a1] = snapWords(t, Math.min(a0, t.length), Math.min(a1, t.length));
    reattach[view][id] = { p, start: a0, end: a1, got: t.slice(a0, a1) };
    s.removeAllRanges(); focus = id; draw();
    ctx.status(`Re-attached ${id} by hand. The old context is kept in its history.`);
  }
  side.addEventListener('click', (e) => {
    const st = e.target.closest('[data-step]'); if (st) { v = Math.max(0, Math.min(EDITS.length, v + +st.dataset.step)); draw(); }
    const th = e.target.closest('[data-view]'); if (th) { view = th.dataset.view; draw(); }
    const tr = e.target.closest('tr[data-a], .orph'); if (tr && !e.target.closest('[data-reattach]')) { focus = tr.dataset.a; draw(); scrollTo(focus); }
    const ra = e.target.closest('[data-reattach]'); if (ra) doReattach(ra.dataset.reattach);
  });
  side.addEventListener('focusin', (e) => { const o = e.target.closest('.orph'); if (o) focus = o.dataset.a; });
  function scrollTo(id) { const hl = $(`.anc-hl[data-ids~="${id}"]`, textEl); if (hl) hl.scrollIntoView({ block: 'center', behavior: 'instant' }); }
  ctx.keys((e, ed) => {
    if (ed) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); if (v < EDITS.length) { v++; draw(); } }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (v > 0) { v--; draw(); } }
    else if (/^[1-3]$/.test(e.key)) { e.preventDefault(); view = STRATS[+e.key - 1].id; draw(); }
    else if (e.key === 'r' || e.key === 'R') { const id = focus && resolveAll(v)[view][focus]?.state === 'orphan' ? focus : ORIG.find((a) => resolveAll(v)[view][a.id].state === 'orphan')?.id; if (id) { e.preventDefault(); doReattach(id); } }
  });
  window.__anc = { set: (n, s) => { v = n; if (s) view = s; draw(); }, resolveAll, VERS };
  draw();
}

/* ------------------------------------------------------------------ the lab */
lab({
  letter: 'E', id: 'selection', title: 'Selection & annotation',
  question: 'What does it cost her to put a mark on a sentence, how does she say which kind of mark, and what happens to the mark when the sentence changes underneath it?',
  verdictNote: 'Variants I–III mark the same leaf of *Moby-Dick* (¶24–26) and keep a ledger of what each mark cost in keys, presses and strokes. Variant IV is her own chapter, revised six times; the five marks on it include the real one Claude left there in May (s-07). The other four are written for the lab.',
  extraCols: [{ key: 'cost', label: 'One underline costs' }, { key: 'misfire', label: 'Misfires' }],
  variants: [
    { id: 'verbs', title: 'Verbs in the margin', mount: mountVerbs,
      good: 'Selection stays native; the verbs are words, level with the line, and never cover the text.',
      bad: 'Every mark is two acts, select then choose; nothing for the hand that wants to mark while reading.',
      strengths: 'Discoverable without a manual: the verbs are written out. Letters make them fast once known. The text is never occluded by a floating toolbar, and the verbs’ position tells you which line they act on. Snaps to whole words.',
      weaknesses: 'Two-step for even the commonest mark. The margin is busy with the verb box while she decides. Selection across paragraphs is clamped to one.',
      best: 'Notes and questions, where she is going to type anyway.', breaks: 'In fast reading, when she wants to mark twenty things a page.',
      extra: { cost: '1 drag + 1 key', misfire: 'Rare: selection is explicit; snapping to words fixes sloppy drags.' } },
    { id: 'gestures', title: 'A drawn vocabulary', mount: mountGestures,
      good: 'One stroke is one mark: underline, strike, ring, sideline, scribble. It is how she marks paper.',
      bad: 'Ambiguous strokes misfire, and a vocabulary has to be learned (five marks is about the limit).',
      strengths: 'The fastest underline of the four, and the only one that keeps the gesture’s meaning in the hand: a line *under* is keep, a line *through* is doubt. Recognition is shown, then the stroke becomes a typeset mark. The same marks exist on the keyboard over a ⇧-selection.',
      weaknesses: 'The underline/strike distinction depends on where in the line-height the stroke falls, which fails for a careless hand and at small sizes. Nothing tells you the vocabulary exists except the legend.',
      best: 'Pen or touch; reading-heavy sessions with many light marks.', breaks: 'With a mouse on a trackpad, or for marks that need words (notes).',
      extra: { cost: '1 stroke', misfire: 'Real: a hurried underline can read as a strike. “Not a mark” is said aloud rather than guessed.' } },
    { id: 'keys', title: 'The keyboard alone', mount: mountKeys,
      good: 'Moves by the text’s own units (sentence, clause, word), so a mark is three or four keys.',
      bad: 'Needs learning; the cursor is one more thing on the page to track.',
      strengths: 'The units are the right ones: nobody wants to underline half a word, and the clause is the unit of Melville’s thought. Stretching by ⇧ is uniform across units. Every mark is reproducible and countable; the echo line teaches the grammar.',
      weaknesses: 'Sentence detection is fragile around “Mr.” and quoted questions. A modal vocabulary on a reading surface collides with type-to-search (lab D, V).',
      best: 'Writers at a keyboard; anyone who never wants to reach for the pointer.', breaks: 'For a mark that starts mid-clause and ends mid-clause in another paragraph.',
      extra: { cost: '2–4 keys (j , u)', misfire: 'Almost none; the cursor shows exactly what will be marked.' } },
    { id: 'anchors', title: 'Anchors through revision', mount: mountAnchors,
      good: 'Shows the orphan problem plainly, and that the two solutions fail differently.',
      bad: 'No strategy survives a deletion; the only honest answer there is a shelf.',
      strengths: 'Edit-tracking is exact for every edit made in the studio, including the rewrite inside the anchor; quote + context recovers from edits made elsewhere (the git pull) and from moves. Together they lose only what was actually deleted.',
      weaknesses: 'Offsets fail *silently*: the note sits on the wrong words and nothing says so. Quote + context re-attaches confidently but partially: after the rewrite it found “white on a chart” (89%) and dropped “three kinds of”. Edit-tracking needs every edit to pass through the editor.',
      best: 'Any manuscript she revises: track edits, re-anchor by quote when history is missing, shelve what is deleted.', breaks: 'Offsets break on the first edit above the mark. Quote + context breaks on heavy rewording (below about 60% of words shared).',
      extra: { cost: 'nothing until it fails', misfire: 'Offsets: two silent misplacements by revision 2.' } },
  ],
  bar(bar) {
    bar.insertAdjacentHTML('beforeend', `<span class="grp hint">Variants I–III: select or draw, then mark · IV: <kbd>←</kbd> <kbd>→</kbd> revise, <kbd>1</kbd>–<kbd>3</kbd> change strategy</span>`);
  },
});
