// A sentence chosen by the keyboard. It is an ordinary selection, so whatever can be done with words can be done with it;
// it is washed as the pointer washes the line it is on, and a line stands beside it, as one draws with a pencil in the margin.
import { h } from './set.js';
import { blockAt, offsetAt, rangeOf, sentences } from './offsets.js';

// o: { root, scroller, foot, flow(), notes(), go(place), announce(words) }
export function makePassage(o) {
  let last = null, busy = false, on = false, dead = false, growing = false, anew = false, clear = true;   // last: what was chosen, paragraph by paragraph: the next is counted from it when its selection has gone; anew: the page has been set again, and nobody has moved since; clear: it could be read where it stood
  const drawn = [], flow = () => o.flow(), notes = () => o.notes();
  let word = null;   // one word of the sentence is chosen: the sentence as it was (whole), which word (i) and where it is (at)
  const pageAt = (el) => flow().pageOf(el.closest('.book').dataset.text), worded = (P) => [...P.blocks.values()].map((x) => x.el).filter((el) => el._text?.trim() && !el.matches('.shut'));   // not what an agent folded to a line

  const onPage = (el) => { const s = o.scroller.getBoundingClientRect(), c = flow().active.col.getBoundingClientRect(); return [...el.getClientRects()].some((q) => (flow().type.turned ? q.left >= c.left - 9 && q.left < c.right : q.bottom > s.top && q.top < s.bottom)); };
  function inView(range) {
    const rects = range ? [...range.getClientRects()].filter((q) => q.width) : [], a = rects[0], z = rects.at(-1); if (!a) return false;
    const s = o.scroller.getBoundingClientRect(), c = flow().active.col.getBoundingClientRect(), soft = flow().geo.line, floor = o.foot.getBoundingClientRect().top - soft;   // where the words end softly they are hard to read
    return flow().type.turned ? a.left >= c.left - 9 && a.left < c.right : a.top >= s.top + soft && a.bottom < floor && (z.bottom <= floor || a.top < s.top + s.height / 3);
  }
  // Whether any of these words are on the page before you: what you have left behind is not what a key is about.
  function shows(sel) {
    const s = o.scroller.getBoundingClientRect(), floor = o.foot.getBoundingClientRect().top;
    return sel.parts.some((p) => { const c = pageAt(p.el)?.col.getBoundingClientRect(); return !!c && [...rangeOf(p.el, p.start, p.end)?.getClientRects() || []].some((q) => q.width && (flow().type.turned ? q.left >= c.left - 9 && q.left < c.right : q.bottom > s.top && q.top < floor)); });
  }
  const here = () => { const sel = notes().current(); return sel && shows(sel) ? sel : null; }, elOf = (p) => flow().pageOf(p.textId)?.blocks.get(p.block)?.el;
  function was(d) {
    const sel = here(); if (sel) return d < 0 ? sel.parts[0] : sel.parts.at(-1);
    const p = last && (d < 0 ? last[0] : last.at(-1)), el = p && elOf(p); return el && inView(rangeOf(el, p.start, p.end)) ? { ...p, el } : null;
  }
  // d: 1 the next, -1 the one before. With nothing chosen, the first that begins on the page. more: with what is chosen.
  async function choose(d, more) {
    if (busy || !flow().active) return; leaveWord(); busy = true;
    try {
      const from = was(d), step = from ? d : 1; let P = from ? pageAt(from.el) : flow().active, all = worded(P), el, hit;
      const kept = more && from ? (here()?.parts.map((p) => ({ textId: pageAt(p.el).id, block: p.block, start: p.start, end: p.end })) || last.map((p) => ({ ...p }))) : null;
      if (from) { el = from.el; hit = d > 0 ? sentences(el._text).find((s) => s.start >= from.end) : sentences(el._text).findLast((s) => s.end <= from.start); }
      else {
        const p = flow().place(), ids = [...P.blocks.keys()], n = ids.indexOf(p.block); el = all.find((x) => ids.indexOf(x.dataset.block) >= n) || all.at(-1);
        for (let i = all.indexOf(el); i >= 0 && i < all.length && !hit; i++) {   // one that can be read where it stands, or the first there is
          const some = sentences(all[i]._text).filter((s) => s.start >= (all[i].dataset.block === p.block ? p.at - 2 : 0)); hit = some.find((s) => inView(rangeOf(all[i], s.start, s.end))); if (hit) el = all[i]; else if (some.length && !onPage(all[i])) break;
        }
        if (!hit && el) hit = sentences(el._text).find((s) => s.start >= (el.dataset.block === p.block ? p.at - 2 : 0));
      }
      for (let i = all.indexOf(el); !hit;) {
        el = all[i += step];
        if (!el) {                                     // on into the next chapter, or back into the one before
          if (kept) return;                            // what is chosen stays within its chapter
          const id = flow().near(P.id, step); if (!id || !await o.go({ textId: id }) || dead) return;
          P = flow().active; if (P.id !== id) return; all = worded(P); i = step > 0 ? 0 : all.length - 1; el = all[i]; if (!el) return;
        }
        hit = sentences(el._text).at(step > 0 ? 0 : -1);
      }
      if (!inView(rangeOf(el, hit.start, hit.end)) && (!await o.go({ textId: P.id, block: el.dataset.block, start: hit.start, end: hit.end }) || dead)) return;
      const added = { textId: P.id, block: el.dataset.block, start: hit.start, end: hit.end }, edge = kept?.at(d > 0 ? -1 : 0);
      if (edge?.block === added.block) edge[d > 0 ? 'end' : 'start'] = added[d > 0 ? 'end' : 'start']; else kept?.[d > 0 ? 'push' : 'unshift'](added);
      take(kept || [added]); const m = notes().marked(notes().current());
      const words = [...el.querySelectorAll('[data-as]')].reduce((t, k) => t.replace(k.textContent.replaceAll('\u00ad', ''), () => k.dataset.as), el._text.slice(hit.start, hit.end));   // a key in the guide is said as it is drawn
      o.announce?.(words + (m ? (m.note ? ' (your note)' : ' (marked)') : ''));
    } finally { busy = false; }
  }
  // The words of what is chosen. Words joined by a hyphen are one; a dash parts them. Languages without spaces have words too.
  function wordsOf(parts) {
    const out = [];
    for (const p of parts) {
      const el = elOf(p); if (!el) continue; const text = el._text.slice(p.start, p.end); let end = -1;
      for (const s of new Intl.Segmenter(el.closest('[lang]')?.lang || undefined, { granularity: 'word' }).segment(text)) {
        if (!s.isWordLike) continue;
        const to = s.index + s.segment.length;
        if (end >= 0 && /^\u00ad?[-\u2010\u2011]\u00ad?$/.test(text.slice(end, s.index))) out.at(-1).end = p.start + to; else out.push({ textId: p.textId, block: p.block, start: p.start + s.index, end: p.start + to });
        end = to;
      }
    }
    return out;
  }
  // d: 1 the next word, -1 the one before. The first press takes the first word, or the last.
  async function step(d) {
    const sel = on && !busy && here(); if (!sel) return;
    const from = word || { whole: sel.parts.map((p) => ({ textId: pageAt(p.el).id, block: p.block, start: p.start, end: p.end })), i: null };
    const list = wordsOf(from.whole); if (!list.length) return;
    const i = from.i == null ? (d > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, from.i + d)), at = list[i];
    busy = true;
    try {
      if (!inView(rangeOf(elOf(at), at.start, at.end)) && (!await o.go({ textId: at.textId, block: at.block, start: at.start, end: at.end }) || dead)) return;
      word = { whole: from.whole, i, at }; take([at]);
      o.announce?.(elOf(at)._text.slice(at.start, at.end).replaceAll('\u00ad', ''));
    } finally { busy = false; }
  }
  // Back to the whole sentence.
  function leaveWord() { if (!word) return false; const { whole } = word; word = null; if (whole.every(elOf)) take(whole); return true; }
  function take(parts) {
    const a = parts[0], z = parts.at(-1), range = rangeOf(elOf(a), a.start, a.end), to = rangeOf(elOf(z), z.start, z.end); range.setEnd(to.endContainer, to.endOffset);
    last = parts.map(({ textId, block, start, end }) => ({ textId, block, start, end })); on = true; growing = false; o.root.classList.add('passage');
    const s = getSelection(); s.removeAllRanges(); s.addRange(range); draw();
  }
  // Marks what is chosen, and takes that mark away again. With nothing chosen it chooses, and the next time it marks.
  function mark() {
    const s = here(); if (!s) return void choose(1);
    const old = s.parts.map((p) => [pageAt(p.el), notes().marked({ parts: [p] })]), stay = on && s.parts.map((p) => ({ ...p, textId: pageAt(p.el).id }));
    if (old.every(([, m]) => m)) { const free = old.filter(([, m]) => !m.note); if (!free.length) return o.announce?.('There is a note on it.'); for (const [P, m] of new Map(free.map((x) => [x[1], x])).values()) notes().unmark(P, m); }
    else { notes().mark(s); o.announce?.('Marked.'); }
    if (stay) take(stay);   // the paragraphs have been set again
  }

  // One line beside the passage on each page it stands on, from its first line to its last.
  const observed = new Set();
  let redrawFrame = 0, watchingFonts = false;
  const scheduleDraw = () => {
    if (dead || !on || redrawFrame) return;
    redrawFrame = requestAnimationFrame(() => { redrawFrame = 0; if (!dead && on) draw(); });
  };
  const ro = new ResizeObserver(scheduleDraw), mo = new MutationObserver(scheduleDraw);
  function watch(sel) {
    const next = new Set();
    for (const part of sel.parts) {
      if (!part.el.isConnected) continue;
      next.add(part.el);
      const P = pageAt(part.el);
      if (!P) continue;
      next.add(P.col);
      const head = P.col.querySelector(':scope > .text-head');
      if (head) next.add(head);
    }
    for (const el of observed) if (!next.has(el)) { ro.unobserve(el); observed.delete(el); }
    for (const el of next) if (!observed.has(el)) { ro.observe(el); observed.add(el); }
    mo.disconnect();
    const cols = new Set();
    for (const part of sel.parts) {
      const P = part.el.isConnected ? pageAt(part.el) : null;
      if (P && !cols.has(P.col)) {
        cols.add(P.col);
        const head = P.col.querySelector(':scope > .text-head');
        if (head) mo.observe(head, { attributes: true, attributeFilter: ['style', 'class'] });
        const drop = P.col.querySelector(':scope > .drop');
        if (drop) mo.observe(drop, { attributes: true, attributeFilter: ['class'] });
      }
    }
    if (!watchingFonts && document.fonts) {
      watchingFonts = true;
      document.fonts.addEventListener('loadingdone', scheduleDraw);
    }
  }
  function unwatch() {
    if (redrawFrame) { cancelAnimationFrame(redrawFrame); redrawFrame = 0; }
    ro.disconnect(); observed.clear();
    mo.disconnect();
    if (watchingFonts) { watchingFonts = false; document.fonts?.removeEventListener('loadingdone', scheduleDraw); }
  }
  function draw() {
    drawn.splice(0).forEach((x) => x.remove()); if (!on) { unwatch(); return; }
    const sel = notes().current(); if (!sel) { unwatch(); return; } const by = new Map(), g = flow().geo;
    watch(sel);
    for (const part of sel.parts) {
      if (!part.el.isConnected) continue;
      const P = pageAt(part.el); if (!P) continue;
      const c = P.col.getBoundingClientRect(), middle = c.left + g.measure + g.fold / 2, side = (q) => (g.spread && q.left > middle ? 1 : 0), here = (q) => !flow().type.turned || (q.left >= c.left - 9 && q.left < c.right - 1);
      const boxes = [...part.el.getClientRects()].filter(here);
      for (const q of rangeOf(part.el, part.start, part.end)?.getClientRects() || []) {
        if (!q.width || !here(q)) continue; const key = P.id + side(q), x = by.get(key) || { P, top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity };
        x.top = Math.min(x.top, q.top); x.bottom = Math.max(x.bottom, q.bottom); for (const b of boxes) if (side(b) === side(q)) { x.left = Math.min(x.left, b.left); x.right = Math.max(x.right, b.right); } by.set(key, x);
      }
    }
    for (const { P, top, bottom, left, right } of by.values()) {
      const b = P.body.getBoundingClientRect(), x = getComputedStyle(P.col).direction === 'rtl' ? right - b.left + 8 * g.scale : left - b.left - 10 * g.scale;
      const el = h('i', { class: 'passage-line', 'aria-hidden': 'true', style: `left:${x.toFixed(1)}px;top:${(top - b.top).toFixed(1)}px;height:${(bottom - top).toFixed(1)}px;border-left-width:${(2 * g.scale).toFixed(1)}px` }); P.body.append(el); drawn.push(el);
    }
  }
  function end() { word = null; unwatch(); if (!on) return; on = false; o.root.classList.remove('passage'); draw(); }
  // Shift with the arrows makes it longer or shorter, also down to nothing on the way to growing the other way; anything
  // else that lets go of the words ends it.
  const changed = () => {
    const grew = growing; growing = false; if (grew) follow(); if (!on) return; const sel = notes().current(); if (!sel) return grew ? draw() : end();
    const p = sel.parts[0]; if (word && (sel.parts.length > 1 || p.block !== word.at.block || Math.abs(p.start - word.at.start) > 1 || Math.abs(p.end - word.at.end) > 1)) word = null;   // chosen anew by other means
    last = sel.parts.map((p) => ({ textId: pageAt(p.el).id, block: p.block, start: p.start, end: p.end })); draw();
  }, pointed = () => { growing = false; end(); };
  document.addEventListener('selectionchange', changed); o.root.addEventListener('pointerdown', pointed, true);

  // The browser pushes a page that turns sideways to show where the words end now: it is put straight, and turned to there.
  function follow() {
    if (!flow().type.turned) return; flow().rejoin(); const s = getSelection(), el = s.rangeCount && blockAt(s.focusNode); if (!el?._text) return;
    const at = offsetAt(el, s.focusNode, s.focusOffset), first = s.getRangeAt(0).startContainer === s.focusNode && s.getRangeAt(0).startOffset === s.focusOffset, a = first ? at : at - 1; if (a < 0 || a >= el._text.length) return;   // the last letter that is chosen, or the first when it grows upwards
    const r = rangeOf(el, a, a + 1), q = r && [...r.getClientRects()].at(-1), P = pageAt(el), c = P.col.getBoundingClientRect(); if (q && (q.left < c.left - 9 || q.left >= c.right)) o.go({ textId: P.id, block: el.dataset.block, start: a, end: a + 1 });   // held there, whatever is set anew
  }
  // Up from the first line of a column into the one before it, inside a paragraph, the browser does not go: the words end one line higher then, as far along it.
  function higher(node, offset) {
    const s = getSelection(); if (dead || !flow().type.turned || !s.rangeCount || s.focusNode !== node || s.focusOffset !== offset) return;
    const el = blockAt(node); if (!el?._text) return; const at = offsetAt(el, node, offset), box = (i) => [...rangeOf(el, i, i + 1)?.getClientRects() || []].find((q) => q.width), was = at > 0 && at < el._text.length && box(at); if (!was) return;
    const side = (q) => q.left - [...el.getClientRects()].findLast((b) => b.left <= q.left + 1)?.left, along = side(was), other = (q, p) => Math.abs(q.top - p.top) > q.height / 2; let line = null, to = -1;
    for (let i = at - 1; i >= 0; i--) { const q = box(i); if (!q || (!line && !other(q, was))) continue; if (!line) line = q; else if (other(q, line)) break; to = i; if (side(q) <= along) break; }
    if (to < 0) return; const r = rangeOf(el, to, to + 1); growing = true; s.extend(r.startContainer, r.startOffset);
  }
  // Read on, or turned the page: what is out of sight is let go, and no key acts on it. Where it is the page that was set
  // otherwise, as in another theme or a smaller window, the words come back into sight.
  function moved(went) {
    const still = anew && !went, was = clear, sel = notes().current(), p = sel?.parts[0]; anew = false; if (!on) return; if (busy || !sel) return draw();
    clear = inView(rangeOf(p.el, p.start, p.end)); if (here() && (clear || !still || !was)) return draw();
    if (still) back(); else letGo();
  }
  async function back() { busy = clear = true; try { await o.go(last[0], undefined, { automatic: true }); } finally { busy = false; } if (!dead) draw(); }
  function set(gone) { anew = !gone; draw(); }
  function letGo() { if (!on) return false; getSelection().removeAllRanges(); end(); return true; }

  // Taken off the page and put on it again, as when the theme changes, the browser has let go of the words.
  function again() { if (on && last.every(elOf)) { take(last); anew = true; } else end(); }

  return { choose, word: step, leaveWord, mark, set, again, shows, moved, letGo, grow(up) { growing = true; const { focusNode, focusOffset } = getSelection(); if (up && focusNode) setTimeout(() => higher(focusNode, focusOffset)); }, get on() { return on; },
    destroy() { dead = true; end(); document.removeEventListener('selectionchange', changed); o.root.removeEventListener('pointerdown', pointed, true); } };
}
