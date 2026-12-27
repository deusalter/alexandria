// The run of a book: chapter after chapter, scrolled or turned. Holds a few chapters at a time and says where the
// reader is. Everything it shows is set by set.js; everything beside the text is placed by margin.js.
import { h, bookOn, setBlock, setOpening, theirs, setNote, cutVerse, markOpening, markPlay, opening, textOf, turn as turnBlock, wordsOf } from './set.js';
import { SHY, hyphenatorFor, hyphenatorHere, keyOf } from './hyphenate.js';
import { differing } from '../js/script.js';
import { fold, layoutMargins, move, shut } from './margin.js';
import { offsetAt, rangeOf, headOf, blockAt } from './offsets.js';
import { makeLeaf } from './leaf.js';

const SAMPLE = 'the whole of that afternoon was spent by the window, and when the light went nobody got up to find the lamp but they sat on ';
const SVG = 'http://www.w3.org/2000/svg';
const plain = (t) => t;                            // our words are broken by the rules of the page's language: another's are left whole
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// o: { chapters:[{id,title,label,chars}], load(id) -> {blocks, footnotes, marks, lang}, items(P, chapter), furniture(P), onPlace(place), asset }
export function makeFlow(scroller, o) {
  const pages = new Map();                         // chapter id -> page
  const order = o.chapters.map((c) => c.id), info = new Map(o.chapters.map((c) => [c.id, c]));
  const before = []; let total = 0; for (const c of o.chapters) { before.push(total); total += c.chars || 1; }
  let type = { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: false, numbers: false, ...o.type };
  let geo = null, active = null, paired = null, pairSide = null, settledSpread = '', sheet = 0, dead = false, moving = 0, came = 0;
  // Comes with the first chapter. Without it the browser fills the lines, one after the other.
  let lines = null, coming = null; const compositor = () => coming ||= import('./lines.js').then((m) => { lines = m.makeLines(); }, () => { lines = { set() {}, free() {} }; });

  // ---- geometry: the measure is counted in real characters of the face on the page ----
  const isFullBook = () => type.turned && !o.beside && !scroller.parentElement?.classList.contains('beside');
  function syncRootClasses(g) {
    if (o.beside) return;
    const full = isFullBook();
    document.documentElement.classList.toggle('book-pages', full);
    document.documentElement.classList.toggle('book-edge', !!(full && g?.edgeBook));
  }
  function geometry() {
    const full = isFullBook();
    if (!o.beside) document.documentElement.classList.toggle('book-pages', full);
    const W = scroller.clientWidth, H = scroller.clientHeight, scale = o.scale?.() || 1;
    let read = Math.round(type.size * scale * 2) / 2, line = Math.round(read * type.leading);
    const probe = h('span', { style: 'position:absolute;visibility:hidden;white-space:nowrap;left:0;top:0' }, SAMPLE);
    const box = h('div', { class: 'book even', style: `--read:${read}px;position:absolute` }, h('div', { class: 'column' }, probe));
    const wide = (s) => { probe.textContent = s; return probe.getBoundingClientRect().width; };
    scroller.append(box); let avg = wide(SAMPLE) / SAMPLE.length; const avgRatio = avg / Math.max(1, read), close = clamp(.195 - (wide('n n') - wide('nn')) / read, -.06, 0), face = getComputedStyle(probe).fontFamily; box.remove();   // close: words stand a little nearer than the face is made for, since a full line sets them apart again
    let gutter = Math.round((W < 1200 ? 30 : 46) * scale), measure = Math.round(avg * type.chars), chars = type.chars;
    const css = getComputedStyle(scroller), rail = Math.max(parseFloat(css.getPropertyValue('--rail-l')) || 0, parseFloat(css.getPropertyValue('--rail-r')) || 0) * scale;   // what the theme draws at the window's edge
    const least = 188 * scale, edge = 24 * scale + rail;
    let narrow = W - 2 * edge < measure + 2 * (gutter + least);
    let fold = Math.round(76 * scale), spread = false, padOut = 0, padTop = 0, padBot = 0, edgeBook = false, bookW = W, overlayMargin = 0;
    let open, margin, pageH, top;
    if (full) {
      // Full-window open book: fills edge-to-edge up to 2.2:1; wider screens keep a quiet desk at the sides.
      bookW = W / Math.max(1, H) > 2.2 ? Math.round(H * 2.2) : W;
      edgeBook = bookW >= W - 2;
      const leafW = bookW / 2;
      const minInner = Math.round(clamp(leafW * 0.075, 36 * scale, 72 * scale));
      const minOuter = Math.round(clamp(leafW * 0.135, 58 * scale, 130 * scale));
      const availCol = leafW - minInner - minOuter;
      if (availCol >= avg * 50) {
        spread = true;
        // Let default type grow into a large window while keeping 60-72 letters per line and generous margins.
        const manualSize = Boolean(type.ownSize) || type.size !== 20;
        const manualWidth = Boolean(type.ownChars) || type.chars !== 66;
        if (!manualSize) {
          const targetChars = manualWidth ? clamp(type.chars, 56, 72) : clamp(type.chars, 60, 62);
          const grown = clamp(Math.round(((leafW * 0.64) / (60 * avgRatio)) * 2) / 2, read, Math.round(28 * scale));
          if (grown > read + 0.25 && targetChars <= 72) {
            read = grown;
            line = Math.round(read * type.leading);
            avg = avgRatio * read;
          }
        }
        const cap = W >= 1500 && !manualWidth ? Math.round(leafW * 0.69) : availCol;
        const wantChars = manualWidth ? clamp(type.chars, 56, 72) : clamp(type.chars, 56, 60);
        measure = Math.round(Math.min(avg * wantChars, cap, availCol));
        const slack = Math.max(0, leafW - measure);
        const inner = Math.round(clamp(slack * 0.24, minInner, 84 * scale));
        fold = inner * 2;
        padOut = Math.round(leafW - measure - inner);
      } else {
        // One page that fills the window with classical margins.
        const minSide = Math.round(clamp(bookW * 0.09, 28 * scale, 120 * scale));
        measure = Math.max(120, Math.round(Math.min(avg * type.chars, bookW - 2 * minSide)));
        padOut = Math.round(Math.max(minSide, (bookW - measure) / 2));
        fold = Math.round(48 * scale);
      }
      open = spread ? measure * 2 + fold : measure;
      // Keep margin notes >= 32px from the text and >= 40px from the outer paper edge; tuck inline when narrower.
      const outerEdge = Math.round(36 * scale);
      const textGap = Math.round(30 * scale);
      const roomSide = padOut - outerEdge - textGap;
      narrow = roomSide < Math.round(120 * scale);
      overlayMargin = narrow ? 0 : Math.min(roomSide, Math.round(220 * scale));
      margin = overlayMargin;
      gutter = Math.round(14 * scale);
      // Classical vertical margins: deeper foot than head, clearing overlaid bars cleanly.
      const baseTop = Math.round(clamp(H * 0.082, 54 * scale, 92 * scale));
      const baseBot = Math.round(clamp(H * 0.118, 74 * scale, 132 * scale));
      pageH = Math.max(line * 8, Math.floor((H - baseTop - baseBot) / line) * line);
      const extra = Math.max(0, H - baseTop - baseBot - pageH);
      padTop = Math.round(baseTop + extra * 0.36);
      padBot = Math.round(baseBot + extra * 0.64);
      top = padTop;
    } else {
      if (narrow) measure = Math.max(120, Math.min(measure, W - 2 * edge - 60));
      fold = Math.round((type.turned ? 64 : 76) * scale);
      if (type.turned) {
        const spreadOut = Math.round(clamp(W * 0.032, 48 * scale, 62 * scale));
        const spreadGutter = Math.max(gutter, spreadOut + Math.round(12 * scale));
        const room = (W - 2 * edge - fold - 2 * (spreadGutter + least)) / 2;
        if (room >= avg * 42) {
          spread = true; padOut = spreadOut; gutter = spreadGutter; measure = Math.round(Math.min(measure, room));
        } else {
          padOut = narrow ? Math.round(clamp(W * 0.024, 16 * scale, 24 * scale)) : Math.round(clamp(W * 0.032, 32 * scale, 52 * scale));
          if (!narrow) gutter = Math.max(gutter, padOut + Math.round(12 * scale));
        }
      }
      open = spread ? measure * 2 + fold : measure;
      margin = Math.round(clamp((W - open) / 2 - gutter - edge, 0, 320 * scale));
      if (type.turned) {
        const bookGap = Math.round(clamp(H * 0.013, 10 * scale, 14 * scale));
        const baseTop = Math.round(clamp(H * 0.036, 26 * scale, 36 * scale));
        const baseBot = Math.round(clamp(H * 0.058, 42 * scale, 60 * scale));
        const over = bookGap + baseTop, foot = 52 * scale + baseBot;
        pageH = Math.max(line * 8, Math.floor((H - over - foot) / line) * line);
        const extra = Math.max(0, H - over - foot - pageH);
        padTop = Math.round(baseTop + extra * 0.32);
        padBot = Math.round(baseBot + extra * 0.68);
        top = bookGap + padTop;
      } else {
        const foot = 56 * scale;
        pageH = Math.max(line * 8, Math.floor((H - foot) / line) * line);
        top = 0;
      }
    }
    const shownChars = Math.round(clamp(Math.round(measure / Math.max(1, avg) / 2) * 2, 56, 72));
    const g = { W, H, scale, read, line, avg, gutter, measure, chars, shownChars, narrow, spread, open, margin, fold, top, pageH, padOut, padTop, padBot, bookW, edgeBook, fullBook: full, overlayMargin, close, letters: [face, read, avg, close, came].join() };
    syncRootClasses(g);
    return g;
  }
  // How the pages lie, for what stands on them: the ribbon hangs between the words and what is written beside them.
  function lie() { const s = scroller.parentElement; s.classList.toggle('turning', type.turned); s.classList.toggle('full-book', !!geo.fullBook); s.style.setProperty('--ribbon', Math.round(geo.fullBook ? (geo.W + geo.open) / 2 + 22 * geo.scale : (geo.W + geo.open + (geo.narrow ? 30 : geo.gutter)) / 2) + 'px'); }
  function dress(P) {
    const g = geo, s = P.page.style; s.removeProperty('--sink'); s.setProperty('--close', g.close + 'em');
    s.setProperty('--read', g.read + 'px'); s.setProperty('--line', g.line + 'px'); s.setProperty('--measure', g.measure + 'px');
    s.setProperty('--margin-w', g.margin + 'px'); s.setProperty('--gutter', g.gutter + 'px'); s.setProperty('--open-w', g.open + 'px');
    s.setProperty('--fold', g.fold + 'px'); s.setProperty('--page-h', g.pageH + 'px');
    s.setProperty('--book-top', g.top + 'px'); s.setProperty('--book-x', Math.round(Math.max(0, (g.W - g.bookW) / 2)) + 'px'); s.setProperty('--overlay-m', g.overlayMargin + 'px');
    const c = P.page.classList;
    c.toggle('turned', type.turned); c.toggle('scrolled', !type.turned); c.toggle('spread', g.spread); c.toggle('narrow', g.narrow);
    c.toggle('full-book', !!g.fullBook);
    c.toggle('ragged', type.edge === 'ragged'); c.toggle('numbered', !!type.numbers);
    P.body.style.paddingTop = g.top + 'px'; P.col.style.height = type.turned ? g.pageH + 'px' : ''; if (!type.turned) large(P); placeVerse(P); if (P.page.isConnected) compose(P);
    // The opening takes whole lines, so facing pages keep one set of baselines.
    evenHead(P);
  }
  function evenHead(P) {
    const g = geo, head = P.col.querySelector('.text-head'); head.style.marginBottom = ''; if (P.page.isConnected) { const below = parseFloat(getComputedStyle(head).marginBottom) || 0, r = (head.getBoundingClientRect().height + below) % g.line; if (r) head.style.marginBottom = below + (r < 1 ? -r : g.line - r) + 'px'; }   // to the hair: a quarter of a pixel too much, and the last line of the page goes over
  }

  // Every paragraph is set as a whole (lines.js): those that are new, or all when the setting has changed. What
  // keepWhole() took out comes back first, and what lines.js did lies over it. One that is folded to a line waits until it is opened.
  const folded = (el) => el.classList.contains('shut');
  function compose(P) {
    const all = [...P.blocks.values()].map((x) => x.el).filter((el) => el.matches('p.blk, .blk-quote')), split = new Set((P.kept || []).map((k) => k.el)); lines.free(split); divide(P);
    const setting = type.edge === 'ragged' || rtl(P) ? '' : geo.letters + geo.measure, other = P.setting !== setting, todo = all.filter((el) => (el._late = other || el._late || el._held === undefined || split.has(el)) && !folded(el)); P.setting = setting;
    if (setting) set(P, todo); else lines.free(all); for (const el of todo) el._late = false;
  }
  const set = (P, els) => lines.set(P.col, els.filter((el) => el._text && el.dataset.shy !== 'own' && el.dir !== 'rtl'), geo.letters);

  const normHead = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  function syncColophon(P) {
    const existing = P.col.querySelector(':scope > .book-colophon');
    const text = P.id === order.at(-1) ? o.colophon?.(P) : '';
    if (!text) { existing?.remove(); return; }
    if (existing) {
      if (existing.textContent !== text) existing.textContent = text;
      if (P.col.lastElementChild !== existing) P.col.append(existing);
    } else {
      P.col.append(h('footer', { class: 'book-colophon', 'data-x': '' }, text));
    }
  }

  // After the last words of the book: what the app offers to read next (o.end). It is no page of the chapter: P.tail says how many sheets it takes by itself.
  function syncEnd(P) { if (P.id !== o.endsAt) return; P.end ??= o.end?.() || null; if (P.end && P.col.lastElementChild !== P.end) P.col.append(P.end); }

  // When the books come after the page, as at a first start, they are put there without moving you.
  function ending() { const P = pages.get(o.endsAt); if (!P?.page || P.end) return; const put = () => { syncEnd(P); if (P.end && type.turned && P === active) P.sheets = count(P); }; if (P === active) stay(put); else put(); if (P.end && P.page.isConnected) settle(P); }

  // ---- a chapter as a page ----
  const ownOf = (chapter) => ({ lang: chapter.lang || 'en', dir: chapter.dir || 'ltr' });
  function makePage(chapter, soften) {
    const own = ownOf(chapter), page = h('section', { class: 'page reading reader book even', 'data-text': chapter.id, ...own });
    const furniture = h('div', { class: 'furniture', 'aria-hidden': 'true' }), left = h('div', { class: 'margin left' }), right = h('div', { class: 'margin right' }), col = h('article', { class: 'column', tabindex: '-1' });
    const tethers = document.createElementNS(SVG, 'svg'); tethers.setAttribute('class', 'tethers'); tethers.setAttribute('aria-hidden', 'true');
    const body = h('div', { class: 'reading-body' }, tethers, left, col, right);
    page.append(furniture, body);
    const P = { page, furniture, body, col, left, right, tethers, id: chapter.id, chapter, own, soften, items: { left: [], right: [] }, notes: new Map(), blocks: new Map(), pages: 1 }; P.seen = (el) => seen(P, el);
    const inf = info.get(chapter.id) || {}, title = chapter.title || inf.title || '';
    const head = setOpening({ label: chapter.label ?? inf.label, title, lang: chapter.lang, way: differing([title], own)[0], drawn: !theirs(chapter.blocks), book: chapter.id === order[0] && bookOn(o.book, chapter, title) }); P.title = title; if (!title && !chapter.label && !inf.label) col.setAttribute('aria-label', 'Chapter');
    // Where the keyboard comes back to: a passage, or the chapter's name. The whole chapter would do for the keys, but a screen reader is silent there.
    P.land = (block) => {
      const el = (block != null && P.blocks.get(block)?.el) || head.querySelector('.text-title'), at = el?.textContent.trim() ? el : col;
      at.tabIndex = -1; at.focus({ preventScroll: true });
    };
    col.append(head);
    const marks = Map.groupBy(chapter.marks || [], (m) => m.target || m.block);
    // Older imported PDFs kept the chapter title as block 0. Hide that duplicate without rewriting archive files,
    // unless a mark, note, or footnote is anchored to it.
    const titleNorm = normHead(title);
    const first = chapter.blocks.find((b) => !b.picture);   // a cover may stand before it
    const skipFirstHead = chapter.blocks.length > 1 && (first?.duplicateTitle || (first?.kind === 'h' && Boolean(titleNorm) && normHead(first.text) === titleNorm)) && !(marks.get(first.id)?.length) && !(first.refs?.length);
    let leaf = null; const newLeaf = (at, x) => { if (!x.page || x.page === leaf) return []; leaf = x.page; return [{ at, page: x.page, label: x.pageLabel || String(x.page) }]; };
    P.cut = cutVerse(chapter.blocks); const els = [], ways = differing(chapter.blocks.map(wordsOf), own);   // which way each runs, and in what language, where the page does not say it
    for (let i = 0; i < chapter.blocks.length; i++) {
      const b = chapter.blocks[i], bn = b.n ?? i + 1;
      if (b === first && skipFirstHead) continue;
      const leaves = b.kind === 'pdf-page' || b.kind === 'table' || chapter.scan ? [] : [...newLeaf(0, b), ...(b.pageBreaks || []).flatMap((x) => newLeaf(x.offset, x))];
      const el = setBlock(b, { soften: softenOf(P, b, ways[i]), way: ways[i], lang: chapter.lang, marks: marks.get(b.id), asset: o.asset, keys: o.keys, cut: P.cut, n: bn, leaves }); P.blocks.set(b.id, { el, b, n: bn, leaves, way: ways[i] }); els.push(el);
    }
    markPlay([...P.blocks.values()].map((x) => [x.b, x.el])); markOpening(els); col.append(...els);
    syncColophon(P);
    fillNotes(P); syncEnd(P); above.observe(page); return P;
  }

  // Words are broken by the rules of their own language: the paragraph's, where the book names it.
  const softenOf = (P, b, way) => b.lang && keyOf(b.lang) !== keyOf(P.own.lang) ? hyphenatorHere(b.lang).soften : way?.lang ? plain : P.soften;

  function sameBlock(old, b, leaves) {
    if (!old || old.b.kind !== b.kind || old.b.type !== b.type || old.b.page !== b.page) return false;
    if (textOf(old.b) !== textOf(b)) return false;
    if (Boolean(old.b.ocr?.uncertain) !== Boolean(b.ocr?.uncertain)) return false;
    const os = old.b.ocr?.uncertainSpans || null, ns = b.ocr?.uncertainSpans || null;
    if ((os?.length || 0) !== (ns?.length || 0)) return false;
    if (os && ns && JSON.stringify(os) !== JSON.stringify(ns)) return false;
    if ((old.leaves?.length || 0) !== leaves.length) return false;
    for (let i = 0; i < leaves.length; i++) if (old.leaves[i].at !== leaves[i].at || old.leaves[i].page !== leaves[i].page) return false;
    return true;
  }

  // Updates an open chapter's blocks in place (e.g. while OCR streams new pages) without disturbing blocks already read
  // or jumping the reader's position.
  function updateChapter(P, nextChapter, { fromScan = false } = {}) {
    if (!P || dead) return;
    const own = ownOf(nextChapter), mirrored = own.dir !== P.own.dir;   // a scan says which way its book runs only when its words are read
    if (mirrored && P === active) arrive();
    const apply = () => {
      lines.free([...P.blocks.values()].map((x) => x.el)); divide(P); P.setting = null;
      P.chapter = nextChapter; P.own = own; P.page.lang = own.lang; P.page.dir = own.dir;
      const marks = Map.groupBy(nextChapter.marks || [], (m) => m.target || m.block);
      const titleNorm = normHead(P.title);
      const first = nextChapter.blocks.find((b) => !b.picture);   // a cover may stand before it
      const skipFirstHead = nextChapter.blocks.length > 1 && (first?.duplicateTitle || (first?.kind === 'h' && Boolean(titleNorm) && normHead(first.text) === titleNorm)) && !(marks.get(first.id)?.length) && !(first.refs?.length);
      let leaf = null; const newLeaf = (at, x) => { if (!x.page || x.page === leaf) return []; leaf = x.page; return [{ at, page: x.page, label: x.pageLabel || String(x.page) }]; };
      const wanted = [], ways = differing(nextChapter.blocks.map(wordsOf), P.own);
      const wantedIds = new Set();
      for (let i = 0; i < nextChapter.blocks.length; i++) {
        const b = nextChapter.blocks[i], bn = b.n ?? i + 1;
        if (b === first && skipFirstHead) continue;
        const leaves = b.kind === 'pdf-page' || b.kind === 'table' || nextChapter.scan ? [] : [...newLeaf(0, b), ...(b.pageBreaks || []).flatMap((x) => newLeaf(x.offset, x))];
        wanted.push({ b, bn, leaves, way: ways[i] });
        wantedIds.add(b.id);
      }
      for (const [id, old] of P.blocks) {
        if (!wantedIds.has(id)) {
          old.el.remove();
          P.blocks.delete(id);
        }
      }
      const head = P.col.querySelector(':scope > .text-head'); if (head) turnBlock(head, {}, differing([P.title], own)[0]);
      let anchor = head;
      const nextMap = new Map();
      const els = [];
      for (const { b, bn, leaves, way } of wanted) {
        const old = P.blocks.get(b.id);
        let el;
        if (old && sameBlock(old, b, leaves)) {
          el = old.el; turnBlock(el, b, way);   // later paragraphs can tell more of its language; what stands beside it stays
          old.b = b;
          if (old.n !== bn) {
            old.n = bn;
            const pn = el.querySelector(':scope > .pn');
            if (pn) pn.textContent = String(bn);
          }
        } else {
          el = setBlock(b, { soften: softenOf(P, b, way), way, lang: P.chapter.lang, marks: marks.get(b.id), asset: o.asset, keys: o.keys, cut: P.cut, n: bn, leaves });
          if (old) old.el.replaceWith(el);
        }
        if (anchor && el.previousElementSibling !== anchor) {
          // Leave any inline .under margin notes attached right after anchor untouched
          let afterNode = anchor;
          while (afterNode.nextElementSibling?.classList.contains('under')) afterNode = afterNode.nextElementSibling;
          if (afterNode.nextElementSibling !== el) afterNode.after(el);
        } else if (!anchor && P.col.firstElementChild !== el) {
          P.col.prepend(el);
        }
        anchor = el;
        nextMap.set(b.id, { el, b, n: bn, leaves, way });
        els.push(el);
      }
      P.blocks = nextMap; tie(P);
      markPlay([...P.blocks.values()].map((x) => [x.b, x.el])); if (fromScan || !P.col.querySelector('.first')) markOpening(els);
      syncColophon(P); syncEnd(P); if (P.page.isConnected) compose(P);
      // Recompute chapter lengths so progress stays accurate
      const inf = info.get(P.id);
      if (inf) {
        const chars = nextChapter.blocks.reduce((n, b) => n + (b.kind === 'pdf-page' ? 0 : textOf(b).length), 0) || 1;
        inf.chars = chars;
        before.length = 0; total = 0;
        for (const c of o.chapters) { before.push(total); total += c.chars || 1; }
      }
      if (type.turned && P === active) { P.sheets = count(P); if (mirrored) { sheet = clamp(sheet, 0, P.sheets - 1); P.col.scrollLeft = to(P, sheet); } }   // the same sheet, on the other side
      settle(P);
    };
    if (fromScan) {
      apply();
      if (!type.turned && P === active) { scroller.scrollTop = P.page.offsetTop; know(); }
    } else {
      stay(apply); if (mirrored && type.turned && P === active) know();   // a page caught in its slide has arrived
    }
  }
  function fillNotes(P) {
    const refs = new Map(); for (const a of P.col.querySelectorAll('.fnref')) if (!refs.has(a.dataset.note)) refs.set(a.dataset.note, a);   // found once: a long chapter has hundreds
    for (const f of P.chapter.footnotes || []) {
      const ref = refs.get(String(f.id)), el = setNote(f, { soften: P.soften, lang: P.chapter.lang, page: P.own });
      P.notes.set(f.id, el); if (!ref) { P.col.append(h('div', { class: 'under' }, el)); continue; }
      add(P, 'right', { el, anchor: ref, kind: 'book', id: f.id, order: 1 });
    }
    o.items?.(P);
  }
  function add(P, side, it) {
    P[side].append(it.el); P.items[side].push(it); if (type.turned && P === active) leafBed.invalidate(); return foldable(P, it);
  }
  function foldable(P, it) {
    const unfold = (e) => { if (!it.el.classList.contains('folded') || (e.key && (e.target !== it.el || !['Enter', ' '].includes(e.key)))) return; it.open = true; e.stopPropagation(); if (e.key) e.preventDefault(); settle(P); if (e.key) o.said?.(it.el.innerText); };
    it.el.addEventListener('click', unfold); it.el.addEventListener('keydown', unfold);
    return it;
  }
  function drop(P, el) { for (const s of ['left', 'right']) P.items[s] = P.items[s].filter((i) => i.el !== el); P.recount ||= el.classList.contains('under'); el.remove(); if (type.turned && P === active) leafBed.invalidate(); }
  // The same thing says something else now: it stays where it stood.
  function swap(P, it, el) { const under = it.el.classList.contains('under'); P.recount ||= under; el.classList.toggle('under', under); it.el.replaceWith(el); it.el = el; if (type.turned && P === active) leafBed.invalidate(); foldable(P, it); }

  // What stood beside a block that was set again stands beside the new one.
  function tie(P) { for (const s of ['left', 'right']) for (const it of P.items[s]) if (!(it.anchor?.startContainer || it.anchor)?.isConnected) it.anchor = it.kind === 'book' ? P.col.querySelector(`.fnref[data-note="${CSS.escape(it.id)}"]`) : it.find?.() || P.blocks.get(it.block)?.el || null; }

  function replaceBlock(P, id) {                   // after a mark is made or removed: only this block is set again
    const x = P.blocks.get(id); if (!x || x.skipped) return;
    const el = setBlock(x.b, { soften: softenOf(P, x.b, x.way), way: x.way, lang: P.chapter.lang, marks: (P.chapter.marks || []).filter((m) => (m.target || m.block) === id), asset: o.asset, keys: o.keys, cut: P.cut, n: x.n, leaves: x.leaves });
    const is = ['first', 'drop', 'speech', 'stage', 'own-letter', 'on-colour'].filter((c) => x.el.classList.contains(c)); if (is.length) opening(el, ...is);
    const had = x.el === document.activeElement; x.el.replaceWith(el); const was = (P.kept || []).filter((k) => k.el === x.el); x.el = el; if (was.length) { P.kept = P.kept.filter((k) => !was.includes(k)); for (const off of new Set(was.map((k) => k.off))) whole(P, el, off); } if (had) P.land(id);
    if (P.setting && el.matches('p.blk, .blk-quote')) set(P, [el]);
    for (const s of ['left', 'right']) for (const it of P.items[s]) if (it.block === id) it.anchor = it.find?.() || el; else if (it.kind === 'book' && !it.anchor?.isConnected) it.anchor = P.col.querySelector(`.fnref[data-note="${CSS.escape(it.id)}"]`);
    if (type.turned && P === active) leafBed.invalidate();
  }

  // ---- placing ----
  function view(P) {
    if (!type.turned) return null;
    const r = P.col.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, spread: geo.spread, middle: r.left + geo.measure + geo.fold / 2 };
  }
  // Where a block stands on the open page: its box there and the left edge of that page. Null when it is on another.
  function seen(P, el) {
    if (!type.turned) { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width, pageLeft: P.col.getBoundingClientRect().left }; }
    const v = view(P), r = [...el.getClientRects()].find((q) => q.height > 1 && q.left >= v.left - 9 && q.left < v.right - 9); if (!r) return null;
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width, pageLeft: geo.spread && r.left > v.middle ? v.left + geo.measure + geo.fold : v.left };
  }
  // A chapter of verse is set in from the edge by half of what its lines leave free, and by less when a long one would run over.
  function placeVerse(P) {
    const lines = [...P.col.querySelectorAll('.stanza .line')]; const verse = lines.length > 5 && lines.length > P.blocks.size * .8 && P.col.querySelectorAll('.stanza').length > P.blocks.size * .6;
    P.page.classList.toggle('verse', verse); if (!verse) return;
    const wide = lines.slice(0, 400).map((l) => l._text?.length || l.textContent.length).sort((a, b) => a - b); const typical = wide[Math.floor(wide.length * .9)] * geo.measure / geo.chars + 2.4 * geo.read * .3;
    let set = Math.max(0, Math.round((geo.measure - typical) / 2)); if (set && P.page.isConnected) {
      const long = [...lines].sort((a, b) => b.textContent.length - a.textContent.length).slice(0, 24), r = document.createRange(); P.col.classList.add('unbroken');
      const most = Math.max(0, ...long.map((l) => { r.selectNodeContents(l); return r.getBoundingClientRect().width + (parseFloat(getComputedStyle(l).getPropertyValue('--in')) || 0) * geo.read; }).filter((w) => w <= geo.measure)); P.col.classList.remove('unbroken'); set = Math.max(0, Math.min(set, Math.floor(geo.measure - most) - 1));
    }
    P.page.style.setProperty('--verse', set + 'px');
  }
  // No room beside the text, or notes wanted under it: each thing stands after the paragraph it belongs to.
  function under(P) {
    let moved = P.recount; P.recount = false;
    for (const side of ['left', 'right']) {
      const below = (!geo.fullBook && geo.narrow) || (side === 'right' && o.notesUnder?.());
      for (const it of P.items[side]) {
        if (it.beside) continue;   // stands beside the text or not at all
        if (geo.fullBook && geo.narrow && it.kind === 'book') {
          if (it.el.classList.contains('under')) { it.el.classList.remove('under'); move(P[side], it.el); moved = true; }
          const gone = !it.open;
          if (it.el.hidden !== gone) it.el.hidden = gone;
          it._shown = !!it.open;
          if (it.open) { it.el.style.top = ''; fold(it, false); } else it._top = null;
          continue;
        }
        const at = it.anchor?.startContainer || it.anchor, blk = below && (at?.nodeType === 1 ? at : at?.parentElement)?.closest('[data-block], .text-head');
        if (blk) { const gone = shut(it); if (it.el.hidden !== gone) { it.el.hidden = gone; moved = true; } it._shown = false; it._top = null; if (it._fold) fold(it, false); let last = blk; while (last.nextElementSibling?.classList.contains('under') && last.nextElementSibling !== it.el) last = last.nextElementSibling; if (it.el.previousElementSibling !== last) { it.el.classList.add('under'); it.el.style.top = ''; move(last.parentNode, it.el, last.nextSibling); moved = true; } }
        else if (!below && it.el.classList.contains('under')) { it.el.classList.remove('under'); move(P[side], it.el); moved = true; }
      }
    }
    if (moved && type.turned && P === active) { P.sheets = count(P); leafBed.invalidate(); }
  }
  function settle(P = active) {
    if (!P || dead || !P.page.isConnected) return;
    if (P === paired) { settlePaired(P); return; }
    under(P); P.page.classList.toggle('folded-left', !!o.foldLeft?.());
    for (const it of P.items.right) if ((!geo.fullBook && geo.narrow) || it.el.classList.contains('under')) { delete it.el.dataset.no; const m = it.last?.(); if (m) delete m.dataset.no; }   // under its line it needs no number
    for (const it of P.items.left) if ((!geo.fullBook && geo.narrow) || it.el.classList.contains('under')) it.el.querySelector('.who-no')?.remove();
    if (!geo.narrow) layoutMargins(P, { view: view(P) });
    else if (geo.fullBook) {
      layoutMargins(P, { view: view(P), tethers: false, skipBook: true });
      // On narrow full-book pages, keep closed saved notes out of the text overlay until their mark is clicked (preserving _shown/_top for themes).
      for (const it of P.items.right) {
        if (it.kind !== 'yours' || it.el.classList.contains('under')) continue;
        if (!it._shown && !it.el.contains(document.activeElement)) it.open = false;
        if (!it.open && !it.el.contains(document.activeElement) && !it.el.querySelector('.note-conflict')) it.el.hidden = true;
      }
      P.tethers.replaceChildren();
    }
    else P.tethers.replaceChildren();
    P.furniture.replaceChildren(); P.progress = progress(P); o.furniture?.(P); outside(P); o.opens?.(P); P.end?.placed();
    // What a theme fixes to the window's edge is there for one chapter at a time: the one you read.
    for (const e of P.furniture.children) e.classList.toggle('at-edge', getComputedStyle(e).position === 'fixed');
    if (P === active) { syncPair(P); leafBed.sync(); }
  }
  // A turned page is cut at its edges, and the numbers of its paragraphs stand beyond them: those are drawn once more, on what lies under the page.
  function outside(P) {
    P.beyond?.replaceChildren(); if (!type.turned || !type.numbers || P !== active) return;
    const c = P.col.getBoundingClientRect(), b = P.body.getBoundingClientRect(), here = [];
    for (const { el } of P.blocks.values()) {
      const no = el.firstElementChild, on = no?.matches('.pn') && el.getClientRects()[0]; if (!on || on.left < c.left - 9 || on.left >= c.right - 9) continue;
      const r = no.getBoundingClientRect(); if (r.width && (r.left < c.left || r.right > c.right)) here.push([no, r]);
    }
    if (!here.length) return; if (!P.beyond) P.body.append(P.beyond = h('div', { class: 'beyond', 'aria-hidden': 'true' }));
    P.beyond.append(...here.map(([no, r]) => { const x = no.cloneNode(true); x.style.cssText = `left:${r.left - b.left}px;right:auto;top:${r.top - b.top}px`; return x; }));
  }
  const oneCol = () => geo.measure + geo.fold;
  const stride = () => geo.spread ? 2 * oneCol() : oneCol();
  const isVertical = (P) => Boolean(P?.col?.isConnected && getComputedStyle(P.col).writingMode !== 'horizontal-tb');
  const isPictureOnly = (P) => Boolean(P?.chapter?.scan || (P?.chapter?.blocks?.length && P.chapter.blocks.every((b) => b.picture || b.kind === 'pdf-page')));
  // Pages of a text written from right to left lie the other way, and the browser counts them below nothing.
  const rtl = (P) => getComputedStyle(P.col).direction === 'rtl', to = (P, n) => (rtl(P) ? -1 : 1) * n * stride();
  // No word is divided over the turn of a page, as in a well-printed book: the places where that word could be broken are taken out, and it goes over whole.
  // They are put back before anything is set again. A long piece stays where it is, or its line would gape; and so does a word of two facing pages.
  // A paragraph set as a whole is chosen anew instead, with a divided word at the end of a page costing more: all its lines make room for it.
  const PIECE = 9, TURN = 200, FACING = 40;
  function divide(P) { for (const { el, to } of P.kept || []) { el._turns = null; const r = to === undefined ? null : rangeOf(el, to, to + 1); if (r?.startContainer.nodeType === 3) r.startContainer.insertData(r.startOffset, SHY); } P.kept = []; }   // by its letter: words of it may have been marked since
  function whole(P, el, off) { if (Array.isArray(off)) { el._turns = off; P.kept.push({ el, off }); return; } const { startContainer: node, startOffset: at } = rangeOf(el, off, off + 1), word = /^\S+/.exec(node.data.slice(at))?.[0] || ''; for (let i = word.length - 1; i >= 0; i--) if (word[i] === SHY) { P.kept.push({ el, off, to: offsetAt(el, node, at + i) }); node.deleteData(at + i, 1); } }
  function keepWhole(P) {
    if (P.kept?.length) compose(P); if (rtl(P)) return;
    const all = [...P.blocks.values()].map((x) => x.el); let start = 0;   // what stands before the first change stays as it is
    for (let pass = 0; pass < 16; pass++) {
      const from = P.col.getBoundingClientRect().left - P.col.scrollLeft, leafOf = (r) => Math.floor((r.left - from + geo.fold / 2) / (geo.measure + geo.fold)), turns = (a, b) => !geo.spread || a >> 1 !== b >> 1, found = [];
      for (let i = start; i < all.length; i++) {
        const el = all[i], boxes = el._text && el.dataset.shy !== 'own' ? [...el.getClientRects()] : [], parts = boxes.map(leafOf), led = P.setting && el._held; if (parts.length < 2) continue;
        const high = led && parseFloat(getComputedStyle(el).lineHeight); let n = 0; const lies = (b) => Math.round(b.height / high), ends = led ? parts.slice(1).map((p, i) => [(n = i + 2 < parts.length ? n + lies(boxes[i]) : el._lines - lies(boxes[i + 1])) - 1, turns(parts[i], p) ? TURN : FACING]) : null;   // counted from the end: a page may be left a line short for the last two
        for (let i = 1; i < parts.length; i++) if (parts[i] > parts[i - 1] && (led || turns(parts[i - 1], parts[i]))) {
          let a = 0, b = el._text.length - 1; while (a < b) { const m = (a + b) >> 1, r = rangeOf(el, m, m + 1); if (leafOf(headOf(r)) >= parts[i]) b = m; else a = m + 1; }   // the first letter after the turn
          const r = rangeOf(el, a, a + 1), n = r.startContainer, at = r.startOffset; if (n.nodeType !== 3 || n.data[at - 1] !== SHY) continue;
          if (led && String(ends) !== String(el._turns)) { found.push([el, ends]); break; } if (!turns(parts[i - 1], parts[i])) continue;   // where no choice of lines keeps it whole, its places are taken out here too
          const start = n.data.slice(0, at).search(/\S+$/); if (n.data.slice(start, at).replaceAll(SHY, '').length <= PIECE) found.push([el, offsetAt(el, n, start)]);
        }
      }
      if (!found.length) return;
      start = all.indexOf(found[0][0]); const els = [...new Set(found.map(([el]) => el))]; lines.free(els); for (const [el, off] of found) whole(P, el, off); if (P.setting) set(P, els);
    }
  }
  // The first page of a chapter ends on the same line as the page that faces it: what is left under it goes over the title, and what
  // is too much is taken from there. A title may have any height, so it is seldom a whole line.
  function level(P) {
    P.page.style.removeProperty('--sink'); if (!geo.spread || rtl(P) || P.rectoStart) return;
    const from = P.col.getBoundingClientRect().left - P.col.scrollLeft + geo.measure + geo.fold / 2, r = document.createRange(), ends = [0, 0], over = from + geo.measure + geo.fold;
    const measure = () => { ends.fill(0); for (const el of P.col.children) { if (el === P.end || el.classList.contains('blank') || el.classList.contains('verso-blank')) continue; const l = el.getBoundingClientRect().left; if (l > over) break; r.selectNodeContents(el); for (const x of r.getClientRects()) if (x.width && x.left < over) { const i = x.left < from ? 0 : 1; ends[i] = Math.max(ends[i], x.bottom); } } return ends[0] ? (ends[1] - ends[0]) / geo.line : 0; };
    const free = measure(); if (Math.abs(free) < .04 || free > 3.5 || free < -1.4) return; P.page.style.setProperty('--sink', free - .01); if (Math.abs(measure()) > .1) P.page.style.removeProperty('--sink');   // not if anything went over the page for it
  }
  // A page with nothing on it but names, because the first words just do not fit under them: they stand closer. Where that does not bring the words
  // either, it stays as it was. And a stanza that would leave two fifths of a page empty begins on it, a list of persons already for less.
  function filled(P) {
    const c = P.page.classList, leafOf = (r) => Math.round((r.left - P.col.getBoundingClientRect().left + P.col.scrollLeft) / (geo.measure + geo.fold)); if (c.contains('close')) { c.remove('close'); compose(P); evenHead(P); }
    for (const el of P.col.querySelectorAll('.stanza.goes')) el.classList.remove('long', 'goes');
    if (!P.page.isConnected || !P.col.getClientRects().length) return;   // not in sight: it is counted again when it is
    const first = P.col.querySelector(':scope > .text-head ~ .blk:not(.blk-h, .plate)');
    if (!geo.spread && first?._text && first.getClientRects().length && leafOf(first.getClientRects()[0]) === 1) { c.add('close'); compose(P); evenHead(P); if (leafOf(first.getClientRects()[0]) && !first.matches('.stanza')) { c.remove('close'); compose(P); evenHead(P); } }
    for (const el of P.col.querySelectorAll(':scope > .stanza:not(.long)')) {
      if (el.childElementCount < 6) continue; const up = [...(el.previousElementSibling?.getClientRects() || [])].at(-1), at = el.getClientRects()[0]; if (!up || !at || leafOf(at) === leafOf(up)) continue;
      if (P.col.getBoundingClientRect().top + geo.pageH - up.bottom > geo.pageH * (c.contains('verse') ? .4 : .22)) el.classList.add('long', 'goes');
    }
  }
  // The browser may keep pages as they were laid for another size, with a first paragraph that went over whole: another height for a moment, and all are laid anew.
  function anew(P) { const y = P.col.style, was = y.height, x = P.col.scrollLeft; y.height = geo.pageH - geo.line + 'px'; P.col.getBoundingClientRect(); y.height = was; P.col.getBoundingClientRect(); P.col.scrollLeft = x; }
  // A picture that just does not fit under the words before it would leave them alone on their page, and go over to the next. It is drawn
  // smaller where it keeps more than half its size by that. And it takes whole lines, so that those beside and under it stay level.
  // Every one of them moves all that come after. So where they will stand is reckoned for all at once, in lines, and then seen: a chapter
  // with three hundred is laid as often as one with three.
  const HALF = .55, ROUNDS = 5, platesOf = (P) => [...P.col.querySelectorAll(':scope > .plate.sized:not(.leaf-plate)')];
  const large = (P) => { for (const el of platesOf(P)) { el.style.removeProperty('--pic-h'); el.style.paddingBlock = ''; delete el._full; } };
  function pictures(P, again = false) {
    const all = platesOf(P); if (!all.length) return; const L = geo.pageH / geo.line, even = (h) => { const r = h % geo.line; return r > .5 ? geo.line - r : 0; };
    if (!again) { large(P); for (const [el, high, own] of all.map((el) => [el, el.querySelector('img').getBoundingClientRect().height, el.getBoundingClientRect().height])) el._full = { high, more: own - high, to: null }; }
    const draw = (el) => { const { high, more, to } = el._full, pad = even((to ?? high) + more); if (to == null) el.style.removeProperty('--pic-h'); else el.style.setProperty('--pic-h', to + 'px'); el.style.paddingBlock = pad ? pad / 2 - .01 + 'px' : ''; };
    const lines = ({ high, more, to }) => Math.round(((to ?? high) + more + even((to ?? high) + more)) / geo.line);
    /** Where each stands, and where what is above it ends: so many lines from the first page's top. */
    const look = () => { const c = P.col.getBoundingClientRect(), x0 = Math.abs(P.col.scrollLeft), at = (r, y) => Math.round((rtl(P) ? c.right - r.right : r.left - c.left) / (geo.measure + geo.fold) + x0 / (geo.measure + geo.fold) - .2) * L + (y - c.top) / geo.line;
      return all.map((el) => { const up = [...(el.previousElementSibling?.getClientRects() || [])].at(-1), r = el.getBoundingClientRect(); return { above: up ? at(up, up.bottom) : 0, top: at(r, r.top), foot: at(r, r.bottom) }; }); };
    /** What becomes of one under so many lines of room: its size, or null where it is as large as it can be; false when it goes over. */
    const fit = (f, room) => { if (lines({ ...f, to: null }) <= room) return null; const to = Math.floor(room) * geo.line - f.more - .5; return to >= f.high * HALF && to >= geo.line * 5 ? to : false; };
    const roomAt = (above) => L - (((above - .05) % L + L) % L + .05) - 1;
    if (!again) all.forEach(draw);
    for (let round = 0; round < ROUNDS; round++) {
      const now = look(), i = now.findIndex((x, i) => { const f = all[i]._full, want = fit(f, roomAt(x.above) + .1), over = Math.floor(x.top / L + .01) > Math.floor((x.above - .05) / L); return want === false ? f.to != null : over || Math.abs((want ?? f.high) - (f.to ?? f.high)) > 1; }); if (i < 0) return;
      let foot = null; for (let n = i; n < all.length; n++) {   // those before it stand where they should
        const f = all[n]._full, above = foot == null ? now[n].above : foot + now[n].above - now[n - 1].foot, to = fit(f, roomAt(above) + .1); f.to = to || null;
        foot = (to === false ? Math.ceil((above - .05) / L) * L : above + 1) + lines(f); draw(all[n]);
      }
    }
    const now = look(); all.forEach((el, i) => { if (el._full.to != null && now[i].top % L < .1) { el._full.to = null; draw(el); } });   // smaller for nothing
  }
  function count(P) {
    P.col.querySelectorAll(':scope > .blank, :scope > .verso-blank').forEach((e) => e.remove());
    if (geo.spread && type.turned && P.rectoStart) P.col.prepend(h('div', { class: 'verso-blank' }));
    P.page.style.removeProperty('--sink'); P.end?.classList.remove('alone'); anew(P); large(P); filled(P); pictures(P); level(P); keepWhole(P); pictures(P, true);
    if (P.end) { const up = [...(P.end.previousElementSibling?.getClientRects() || [])].at(-1); P.end.classList.toggle('alone', !!up && Math.abs(up.left - P.end.getBoundingClientRect().left) >= geo.measure); }
    const one = oneCol(); let cols = Math.max(1, Math.round((P.col.scrollWidth + geo.fold) / one));
    if (geo.spread && !P.rectoStart && cols === 2) {
      const cRect = P.col.getBoundingClientRect();
      let maxFrom = -1;
      for (const el of P.col.children) {
        if (el.classList.contains('blank') || el.classList.contains('verso-blank')) continue;
        for (const r of el.getClientRects()) {
          if (!r.width && !r.height) continue;
          const from = rtl(P) ? cRect.right - r.right - P.col.scrollLeft : r.left - cRect.left + P.col.scrollLeft;
          if (from > maxFrom) maxFrom = from;
        }
      }
      if (maxFrom >= 0 && maxFrom < geo.measure + geo.fold / 2) cols = 1;
    }
    const lead = geo.spread && P.rectoStart ? 1 : 0;
    const ownPages = Math.max(1, cols - lead);
    P.endsLeft = Boolean(geo.spread && !o.beside && !P.end && cols % 2 === 1 && !isPictureOnly(P) && !isVertical(P));
    if (geo.spread && cols % 2) P.col.append(h('div', { class: 'blank' }));
    P.pages = ownPages; const sheets = geo.spread ? Math.ceil(cols / 2) : cols, last = P.end && [...(P.end.previousElementSibling?.getClientRects() || [])].at(-1); P.sheets = sheets; P.tail = last ? sheets - 1 - sheetOf(P, last) : 0; return sheets;
  }

  function measureChapter(X, rectoStart = false) {
    if (!X?.page || !geo) return null;
    const key = `${geo.letters}:${geo.measure}:${geo.pageH}:${geo.spread}:${rectoStart ? 1 : 0}`;
    if (X._rectoMeasureKey === key && X._rectoMeasure) return X._rectoMeasure;
    const wasConnected = X.page.isConnected, wasRecto = Boolean(X.rectoStart);
    if (!wasConnected) {
      X.page.classList.add('recto-measure');
      scroller.append(X.page);
    }
    X.rectoStart = rectoStart;
    dress(X);
    X.col.scrollLeft = 0;
    const sheets = count(X);
    const res = { pages: X.pages, sheets, endsLeft: X.endsLeft, vertical: isVertical(X) };
    if (!wasConnected) {
      X.rectoStart = wasRecto;
      X.page.classList.remove('recto-measure');
      X.page.remove();
    }
    X._rectoMeasureKey = key;
    X._rectoMeasure = res;
    return res;
  }

  function prevEndsLeftInfo(Q, Prev) {
    if (!type.turned || !geo?.spread || o.beside || !Q || !Prev?.page || Prev.end || Q.own.dir !== Prev.own.dir || isPictureOnly(Prev) || isPictureOnly(Q)) return null;
    const m = Prev === active ? { pages: Prev.pages, endsLeft: Prev.endsLeft, vertical: isVertical(Prev) } : measureChapter(Prev, Boolean(Prev.rectoStart));
    if (!m || m.vertical) return null;
    return m;
  }

  function unpair() {
    if (!paired) return;
    const Q = paired;
    paired = null;
    pairSide = null;
    Q.page.classList.remove('recto-pair', 'verso-pair');
    if (Q !== active && Q.page.isConnected) Q.page.remove();
  }

  function settlePaired(Q) {
    if (!Q || dead || !Q.page.isConnected) return;
    under(Q);
    if (!geo.narrow) {
      layoutMargins(Q, { view: view(Q), tethers: false });
      // Avoid overlapping right-margin notes/footnotes between the two paired chapters.
      if (active && active !== Q) {
        const floor = [...active.items.right].filter((i) => !i.el.hidden && !i.el.classList.contains('under')).reduce((m, i) => Math.max(m, (i._top || 0) + (i._h || 0) + 12), 0);
        if (floor > 0) {
          let cursor = floor;
          for (const it of Q.items.right) {
            if (it.el.hidden || it.el.classList.contains('under')) continue;
            const top = parseFloat(it.el.style.top) || 0;
            if (top < cursor) { it.el.style.top = cursor + 'px'; it._top = cursor; }
            cursor = (parseFloat(it.el.style.top) || cursor) + (it._h || it.el.getBoundingClientRect().height || 0) + 12;
          }
        }
      }
    } else if (geo.fullBook) {
      layoutMargins(Q, { view: view(Q), tethers: false, skipBook: true });
      for (const it of Q.items.right) {
        if (it.kind !== 'yours' || it.el.classList.contains('under')) continue;
        if (!it._shown && !it.el.contains(document.activeElement)) it.open = false;
        if (!it.open && !it.el.contains(document.activeElement) && !it.el.querySelector('.note-conflict')) it.el.hidden = true;
      }
      Q.tethers.replaceChildren();
    } else {
      Q.tethers.replaceChildren();
    }
    o.opens?.(Q);
  }

  // Mounts the real live facing chapter synchronously when already loaded; never waits or pops in while reading.
  function syncPair(P) {
    if (dead || !type.turned || !geo?.spread || o.beside || !P || P !== active || !P.page.isConnected) { unpair(); return; }
    const spreadKey = `${P.id}:${sheet}`;
    // Case 1: active chapter ends on the first (left in LTR / right in RTL) page of its last spread -> pair next chapter's opening on the facing page.
    if (sheet === P.sheets - 1 && P.endsLeft && !P.tail) {
      if (paired && pairSide === 'recto' && settledSpread === spreadKey) return;
      if (settledSpread === spreadKey && !paired) return;
      settledSpread = spreadKey;
      const Q = pages.get(near(P.id, 1));
      if (!Q?.page || Q === P || P.own.dir !== Q.own.dir || isPictureOnly(Q) || isVertical(P)) { unpair(); return; }
      if (paired !== Q || pairSide !== 'recto') {
        unpair();
        Q.furniture.replaceChildren();
        Q.col.querySelectorAll(':scope > .verso-blank, :scope > .blank').forEach((e) => e.remove());
        Q.page.classList.add('recto-pair');
        Q.page.classList.remove('verso-pair', 'reading-now');
        if (!Q.page.isConnected) P.page.after(Q.page);
        dress(Q);
        if (isVertical(Q)) { Q.page.classList.remove('recto-pair'); Q.page.remove(); return; }
        Q.page.style.removeProperty('--sink');
        Q.col.scrollLeft = 0;
        evenHead(Q);
        large(Q);
        pictures(Q);
        Q.pages = Math.max(1, Math.round((Q.col.scrollWidth + geo.fold) / oneCol()));
        paired = Q;
        pairSide = 'recto';
        settlePaired(Q);
      }
      return;
    }
    // Case 2: active chapter opens on the facing page (sheet 0 with verso-blank) -> pair previous chapter's final page beside it.
    if (sheet === 0 && P.rectoStart) {
      if (paired && pairSide === 'verso' && settledSpread === spreadKey) return;
      if (settledSpread === spreadKey && !paired) return;
      settledSpread = spreadKey;
      const Prev = pages.get(near(P.id, -1));
      if (!Prev?.page || Prev === P || P.own.dir !== Prev.own.dir || isPictureOnly(Prev) || isVertical(P)) { unpair(); return; }
      if (paired !== Prev || pairSide !== 'verso') {
        unpair();
        Prev.furniture.replaceChildren();
        Prev.col.querySelectorAll(':scope > .blank').forEach((e) => e.remove());
        if (Prev.rectoStart && !Prev.col.querySelector(':scope > .verso-blank')) Prev.col.prepend(h('div', { class: 'verso-blank' }));
        Prev.page.classList.add('verso-pair');
        Prev.page.classList.remove('recto-pair', 'reading-now');
        if (!Prev.page.isConnected) P.page.after(Prev.page);
        dress(Prev);
        if (isVertical(Prev)) { Prev.page.classList.remove('verso-pair'); Prev.page.remove(); return; }
        evenHead(Prev);
        large(Prev);
        pictures(Prev);
        const pCols = Math.max(1, Math.round((Prev.col.scrollWidth + geo.fold) / oneCol()));
        Prev.pages = Math.max(1, pCols - (Prev.rectoStart ? 1 : 0));
        P.prevLastPage = Prev.pages;
        Prev.col.scrollLeft = (rtl(Prev) ? -1 : 1) * (pCols - 1) * oneCol();
        paired = Prev;
        pairSide = 'verso';
        settlePaired(Prev);
      }
      return;
    }
    settledSpread = spreadKey;
    unpair();
  }
  const words = (P) => P.sheets - (P.tail || 0), high = (P) => P.page.offsetHeight - (P.end?.isConnected ? P.end.offsetHeight + geo.line * 3 : 0);   // what the chapter itself takes, in sheets or in pixels
  const progress = (P) => type.turned ? (words(P) > 1 ? Math.min(1, sheet / (words(P) - 1)) : sheet ? 1 : 0) : clamp((scroller.scrollTop - P.page.offsetTop) / Math.max(1, high(P) - geo.H), 0, 1);
  // Which page of the chapter, and of how many. While the text scrolls, a page is as far as Page Down goes.
  const pageStep = () => Math.max(geo.line, geo.H - geo.line * 3);
  function leaf() {
    if (type.turned) { const n = active.sheets ? words(active) : 1; return { sheet: Math.min(sheet + 1, n), sheets: n }; }
    const far = Math.max(0, high(active) - geo.H) / pageStep(); return { sheet: 1 + Math.round(progress(active) * far), sheets: 1 + Math.round(far) };
  }

  async function open(id) {
    if (pages.has(id)) return pages.get(id);
    const job = (async () => { const c = await o.load(id); const [hy] = await Promise.all([...[c.lang, ...(c.blocks || []).map((b) => b.lang).filter(Boolean)].map(hyphenatorFor), compositor()]); return makePage(c, hy.soften); })();
    pages.set(id, job); try { const P = await job; pages.set(id, P); return P; } catch (e) { pages.delete(id); throw e; }   // asked for again the next time
  }
  const near = (id, d) => order[order.indexOf(id) + d];

  // Scrolled: the chapter before and after stand ready, and the page under the reading line is the active one.
  let retry = 0; const surround = () => beside().catch(() => { clearTimeout(retry); if (!dead) retry = setTimeout(surround, 2500); });   // a neighbour that cannot be brought is tried again
  async function beside() {
    if (type.turned || !active) return;
    const id = active.id, next = near(id, 1), prev = near(id, -1);
    if (next) { const P = await open(next); if (dead || type.turned || active.id !== id) return; if (!P.page.isConnected) { active.page.after(P.page); dress(P); settle(P); if (held && short > 1) shift(short); short = 0; } }
    if (prev) { const P = await open(prev); if (dead || type.turned || active.id !== id) return; if (!P.page.isConnected) { steady(() => { active.page.before(P.page); dress(P); settle(P); }); settle(active); } }
    for (const [pid, P] of pages) if (P.page && Math.abs(order.indexOf(pid) - order.indexOf(id)) > 2) { const below = pages.get(near(pid, 1)); steady(() => P.page.remove()); pages.delete(pid); if (below?.page) settle(below); }
  }
  // Pages added or taken away above do not move the reader: the words are measured, for an opening is shorter when a chapter
  // stands above it. The notes of the page below are then laid out again.
  function steady(change) { const kept = !strayed(), a = active.col.querySelector('.blk, .stanza') || active.col, y = () => a.getBoundingClientRect().top + scroller.scrollTop, was = y(), top = scroller.scrollTop; change(); const d = y() - was; if (d) { scroller.scrollTop = top + d; still = kept ? scroller.scrollTop : still + d; } into = still - active.page.offsetTop; }   // set in one step, or the browser clamps it on the way
  // Marks that come or go by themselves do not move the reader either: the words at the top stay there, in the lines or on the sheet.
  function stay(change) {
    const p = active && place(), P = active; if (!p) { change(); return; }
    const words = () => { const el = P.blocks.get(p.block)?.el; return el && (el._text && rangeOf(el, p.at, p.at + 1) || el); };
    const box = () => { const x = words(); return x && (x.startContainer ? headOf(x) : x.getClientRects()[0] || x.getBoundingClientRect()); };
    const y = () => { const b = box(); return b ? b.top + scroller.scrollTop : 0; };
    const on = () => { const b = box(), c = P.col.getBoundingClientRect(); return b ? Math.floor(((rtl(P) ? c.right - b.right : b.left - c.left) + Math.abs(P.col.scrollLeft) + 2) / stride()) : 0; };
    if (type.turned) { const was = on(); change(); const d = on() - was; if (d) { sheet = clamp(sheet + d, 0, P.sheets - 1); P.col.scrollLeft = to(P, sheet); settle(P); } return; }
    const was = y(), top = scroller.scrollTop, moved = !carrying && strayed(); change(); const d = y() - was;
    if (carrying) { if (d) { still += d; scroller.scrollTop = still; into = still - active.page.offsetTop; } return; }
    if (d) scroller.scrollTop = top + d;
    if (!moved) { still = scroller.scrollTop; into = still - active.page.offsetTop; }
  }
  // Near the end of a chapter the page cannot go all the way until the next one stands below it: what is missing is made up then.
  let short = 0;
  function shift(d) { const kept = !strayed(), was = still; scroller.scrollTop += d; still = kept ? scroller.scrollTop : still + d; into += still - was; }
  // What stands above changes its height by itself too: a face arrives, a picture comes. The page has moved then and the
  // reader has not, so it is put back before anyone sees it, and never taken for scrolling.
  function pin() {
    if (type.turned || !active?.page.isConnected || strayed()) return; const d = active.page.offsetTop + into - scroller.scrollTop;
    if (Math.abs(d) > 2) { scroller.scrollTop += d; still = scroller.scrollTop; }
  }
  const above = new ResizeObserver(() => { if (!dead) pin(); });
  function setActive(P, again) {
    if (active === P) return; settledSpread = ''; unpair(); active = P; for (const Q of pages.values()) Q.page?.classList.toggle('reading-now', Q === P);
    if (type.turned) { for (const [id, Q] of pages) if (Q.page && Q !== P) { Q.page.remove(); if (Math.abs(order.indexOf(id) - order.indexOf(P.id)) > 2) pages.delete(id); } if (!P.page.isConnected) scroller.append(P.page); scroller.scrollTop = 0; dress(P); P.sheets = count(P); leafBed.invalidate(); [1, -1].forEach((d) => { const n = near(P.id, d); if (n) open(n).catch(() => {}); }); }
    else surround();
    if (!again) o.onChapter?.(P);
  }

  // ---- where the reader is, as a place in the text: survives any change of size, width or window ----
  // The exact words are held from the moment they are gone to until the reader moves, whatever is set in between.
  let held = null, still = 0, tall = 0, known = null, into = 0;  // tall: how high all of it was then; known, into: the last place told and how far into the chapter it was; a late face moves both before it says so
  const strayed = () => !type.turned && Math.abs(scroller.scrollTop - still) > 2;   // the reader has moved, though the browser may not have said so yet
  const hold = (p) => { held = p; still = scroller.scrollTop; tall = scroller.scrollHeight; into = still - active.page.offsetTop; };
  function place() {
    if (!active) return null;
    if (carrying && strayed()) scroller.scrollTop = still;
    if (strayed()) held = null;
    if (held && held.textId === active.id) return { ...held, ...leaf(), book: bookPlace(), title: active.title };
    const r = active.col.getBoundingClientRect(), s = scroller.getBoundingClientRect(), told = { textId: active.id, ...leaf(), book: bookPlace(), title: active.title, read: true };   // read: the reader went there, and was not put there
    const y = type.turned ? r.top + 2 : Math.max(r.top, s.top + 8), x = rtl(active) ? r.right - 4 : r.left + 4;
    let block = null, at = 0;
    // While the title is in view the reader is at the opening, whatever paragraph follows it.
    const t = active.col.querySelector('.text-title')?.getBoundingClientRect(); if (t && t.bottom > (type.turned ? r.top : s.top) && t.left >= r.left - 9 && t.left < r.right) return { ...told, block: null, at: 0 };
    const all = [...active.blocks.values()], under = (q) => type.turned ? q.right > r.left + 1 && q.left < r.right && q.bottom > r.top : q.bottom > y;
    let i = type.turned ? 0 : Math.max(0, Math.min(active.near || 0, all.length - 1));   // while you scroll it is close to where it was, however long the chapter
    for (let b; i > 0 && (!(b = [...all[i - 1].el.getClientRects()]).length || b.some(under)); i--);
    for (; i < all.length; i++) if ([...all[i].el.getClientRects()].some(under)) { block = all[i].el; active.near = i; break; }
    // Of a paragraph that is all but gone at the top the next one is told, or it would be told from its beginning.
    if (block) { const w = wordsAt(x, Math.max(y, 0) + geo.line * .6), el = w && active.blocks.get(w.block)?.el; if (el && (el === block || block.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) { block = el; at = w.at; } }
    if (!block && active.end) { const last = all.findLast((b) => b.el._text); if (last) return { ...told, block: last.el.dataset.block, at: Math.max(0, last.el._text.length - 1), behind: true }; }   // behind the last words you are still at them
    return { ...told, block: block?.dataset.block || null, at, ...(type.turned && block && { mid: wordsAt(x, r.top + r.height / 2) }) };   // mid: words in the middle of the page
  }
  const wordsAt = (x, y) => { const p = document.caretPositionFromPoint?.(x, y), el = p && active.col.contains(p.offsetNode) && blockAt(p.offsetNode); return el?._text ? { block: el.dataset.block, at: offsetAt(el, p.offsetNode, p.offset) } : null; };
  function bookPlace() { const i = order.indexOf(active.id); return (before[i] + (info.get(active.id).chars || 1) * progress(active)) / total; }
  // How far below the top the words of a place stand, in pixels, while the text scrolls: a face that arrives later puts them back there.
  let stood = null;
  const standing = (p) => { const x = !type.turned && p?.block && active.blocks.get(p.block); if (!x) return null; const w = x.el._text && rangeOf(x.el, p.at, p.at + 1), b = w ? headOf(w) : x.el.getClientRects()[0]; return b ? b.top - scroller.getBoundingClientRect().top : null; };
  const know = () => { pin(); known = place(); stood = standing(known); still = scroller.scrollTop; tall = scroller.scrollHeight; into = still - active.page.offsetTop; };
  // Taken off the page and put on it again, everything the browser had scrolled is back at its beginning: the reader is not.
  function rejoin() { if (!active) return; if (type.turned) active.col.scrollLeft = to(active, sheet); else if (strayed()) scroller.scrollTop = still; }
  let told = 0; const tell = () => { cancelAnimationFrame(told); told = requestAnimationFrame(() => { if (dead || !active || resized()) return; const went = strayed(); know(); o.onPlace?.(known, went); }); };   // went: by the reader's own hand since the page was set

  function sheetOf(P, r) { const c = P.col.getBoundingClientRect(), from = rtl(P) ? c.right - r.right - P.col.scrollLeft : r.left - c.left + P.col.scrollLeft; return clamp(Math.floor((from + 2) / stride()), 0, P.sheets - 1); }
  function reveal(P, range, { top = .28 } = {}) {
    arrive(); const el = range || P.col, r = el.getBoundingClientRect(), first = el.startContainer ? headOf(el) : el.getClientRects?.()[0] || r;
    if (type.turned) { sheet = sheetOf(P, first); P.col.scrollLeft = to(P, sheet); settle(P); }
    else { const y = scroller.scrollTop + first.top - scroller.getBoundingClientRect().top - geo.H * top; scroller.scrollTop = y; short = y - scroller.scrollTop; if (carrying) { still = scroller.scrollTop; into = still - active.page.offsetTop; } }   // set again while held: held where it is now
    if (P === active) know(); tell();
  }
  async function go(id, { block, at = 0, end = at, start = !block, top = .28, come = null } = {}) {   // come: the first and the last paragraph of what you came for
    const move = ++moving; arrive();
    const sameChapter = active?.id === id;
    const prevId = !sameChapter && type.turned && geo?.spread && !o.beside ? near(id, -1) : null;
    const [P, Prev] = await Promise.all([open(id), prevId ? open(prevId).catch(() => null) : null]);
    if (dead || move !== moving) return null; held = null;   // not before: when it cannot be brought, you are still at the same words
    if (come) P.come?.(...come);
    const momentum = wheeling || carrying; endCarry();
    const switched = !type.turned && !P.page.isConnected;
    if (switched) { for (const [, Q] of pages) Q.page?.remove(); scroller.append(P.page); dress(P); }
    if (!sameChapter) {
      const prevInfo = prevEndsLeftInfo(P, Prev);
      P.rectoStart = Boolean(prevInfo?.endsLeft);
      P.prevLastPage = prevInfo?.pages || 0;
      active = null; setActive(P);
    }
    if (start) { settledSpread = ''; sheet = 0; if (type.turned) P.col.scrollLeft = 0; else scroller.scrollTop = P.page.offsetTop; }
    settle(P);
    if (block && P.blocks.has(block)) { const el = P.blocks.get(block).el; reveal(P, el._text ? rangeOf(el, at, Math.max(at + 1, end)) || el : el, { top }); }
    hold({ textId: id, block: block && P.blocks.has(block) ? block : null, at, top });
    if (momentum && !type.turned) carry();   // also when the chapter was on the page already
    tell(); return P;
  }

  async function turn(d) {
    const P = active; if (!P) return; held = null; endCarry();
    if (!type.turned) { const still = calm(), rested = still ? undefined : atRest(); scroller.scrollBy({ top: d * pageStep(), behavior: still ? 'auto' : 'smooth' }); return still ? new Promise(requestAnimationFrame) : rested; }   // without motion the scroll is told of with the next frame
    arrive();
    const next = sheet + d;
    if (next < 0 || next >= P.sheets) {
      let id = near(P.id, d); if (!id) return;
      const fromRecto = Boolean(d > 0 && paired && pairSide === 'recto' && paired.id === id);
      const qPages = fromRecto ? (paired.pages || 1) : 0;
      const fromVerso = Boolean(d < 0 && P.rectoStart && sheet === 0);
      if (fromRecto && qPages <= 1) { const after = near(id, 1); if (!after) return; id = after; }
      if (fromVerso && paired && pairSide === 'verso' && paired.id === id) {
        const pCols = (paired.pages || 1) + (paired.rectoStart ? 1 : 0);
        if (pCols <= 2) { const beforeId = near(id, -1); if (!beforeId) return; id = beforeId; }
      }
      arrive(); let Q; try { Q = await open(id); } catch (e) { if (!dead) o.onTrouble?.(e, () => turn(d)); return; }
      if (dead || active !== P) return;
      if (d > 0) {
        Q.rectoStart = Boolean(fromRecto && qPages > 1);
        Q.prevLastPage = Q.rectoStart ? P.pages : 0;
      } else {
        const Prev = pages.get(near(Q.id, -1));
        const prevInfo = prevEndsLeftInfo(Q, Prev);
        Q.rectoStart = Boolean(prevInfo?.endsLeft);
        Q.prevLastPage = prevInfo?.pages || 0;
      }
      setActive(Q); under(Q);
      const skippedVerso = fromVerso && Q.id !== near(P.id, -1);
      sheet = d > 0 ? (Q.rectoStart ? Math.min(1, Q.sheets - 1) : 0) : (fromVerso && !skippedVerso ? Math.max(0, Q.sheets - 2) : Q.sheets - 1);
      Q.col.scrollLeft = to(Q, sheet); settle(Q); know(); tell(); return;
    }
    const from = sheet;
    leafBed.animate(P, from, next, d);
  }
  // A chapter on or back; the start or the end of this one.
  function edge(end) {
    const P = active; if (!P) return; held = null; endCarry();
    if (type.turned) { const from = sheet, next = end ? words(P) - 1 : 0; if (next === from) return; leafBed.animate(P, from, next, next > from ? 1 : -1); }
    else scroller.scrollTo({ top: P.page.offsetTop + (end ? P.page.offsetHeight - geo.H * .8 : 0) });
  }
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  // When a smooth scroll has ended. At the start or the end of a book nothing moves and nothing ends, so not for ever.
  const atRest = () => new Promise((done) => { const end = () => { clearTimeout(late); scroller.removeEventListener('scrollend', end); done(); }, late = setTimeout(end, 1200); scroller.addEventListener('scrollend', end); });
  // The place is told when the page has come to rest. Anything else that moves the page ends the turn where it was going.
  const leafBed = makeLeaf(scroller, {
    active: () => active,
    geo: () => geo,
    rtl: () => !!active && rtl(active),
    turned: () => type.turned,
    sheet: () => sheet,
    setSheet: (n) => { sheet = clamp(n, 0, Math.max(0, (active?.sheets || 1) - 1)); },
    to,
    calm,
    canTurn: (d) => Boolean(active && ((sheet + d >= 0 && sheet + d < active.sheets) || near(active.id, d))),
    bookProgress: () => (active ? bookPlace() : 0),
    onStart(P) {
      settledSpread = '';
      unpair();
      if (geo.fullBook && geo.narrow) for (const it of P.items.right) if (it.kind === 'book' || it.kind === 'yours') it.open = false;
      P.beyond?.replaceChildren();
      o.onTurn?.(P);
    },
    onFinish(P, committed = true) { if (committed) { held = null; endCarry(); } settle(P); know(); tell(); },
  });
  function arrive() { leafBed.arrive(); }

  /** A paragraph was opened that had been folded to a line: it is set like the others. */
  function unfold(P) { compose(P); settle(P); }
  // Anything that changes the setting keeps the reader on the same words.
  function reflow(given, gone = false) {   // gone: the reader has just gone on from what was chosen
    const prevId = active?.id, prevEmpty = !paired ? settledSpread : '', wasTurned = type.turned, wasSpread = Boolean(geo?.spread);
    arrive(); unpair(); const off = !given && active && strayed() ? into + scroller.scrollTop - still : into, at = given || (active && place()), kept = at?.top !== undefined || scroller.parentElement.classList.contains('turning') ? null : !given ? standing(at) : given === known ? stood : null;   // off: how far into the chapter, also when the reader has just moved and the browser has not said so
    scroller.parentElement.classList.toggle('turning', type.turned); if (type.turned) scroller.scrollTop = 0; geo = geometry(); size = scroller.clientWidth * 1e5 + scroller.clientHeight;   lie();   // measured as it will stand: turned pages are higher than the scrolled one
    leafBed.invalidate();
    for (const [, P] of pages) if (P.page) { P._rectoMeasureKey = ''; if (!type.turned || !geo.spread) P.rectoStart = false; dress(P); }
    o.onSet?.(gone); if (!at) return;
    const P = active; active = null;
    if (type.turned && geo.spread && !o.beside) {
      const Prev = pages.get(near(P.id, -1));
      const prevInfo = prevEndsLeftInfo(P, Prev);
      P.rectoStart = Boolean(prevInfo?.endsLeft);
      P.prevLastPage = prevInfo?.pages || 0;
    } else {
      P.rectoStart = false;
      P.prevLastPage = 0;
    }
    if (!type.turned && !P.page.isConnected) scroller.append(P.page);
    setActive(P, true);
    if (prevEmpty && P.id === prevId && wasTurned && type.turned && wasSpread && geo.spread) settledSpread = prevEmpty;
    for (const [, Q] of pages) if (Q.page && Q !== paired) settle(Q);
    if (type.turned && at.behind && P.tail) { sheet = P.sheets - 1; P.col.scrollLeft = to(P, sheet); settle(P); know(); tell(); return; }   // you stay on the page behind the last words
    const words = (p) => { const x = p?.block && P.blocks.get(p.block); return x && (x.el._text ? rangeOf(x.el, p.at, p.at + 1) || x.el : x.el); }, x = words(at), mid = type.turned && x && words(at.mid);
    // A line less above, and the first words of the page you turned to stand at the foot of the one before: it stays open all the same.
    if (mid) { const box = (e) => e.startContainer ? headOf(e) : e.getClientRects()[0] || e.getBoundingClientRect(), a = box(x), foot = P.col.getBoundingClientRect().bottom - a.top < geo.line * 3.5; if (foot && sheetOf(P, box(mid)) === sheetOf(P, a) + 1) { held = null; reveal(P, mid); return; } }
    if (x) reveal(P, x, { top: at.top ?? (kept === null ? .02 : kept / geo.H) });   // a passage you came to stays as far down the page as it was
    else if (type.turned) { sheet = 0; P.col.scrollLeft = 0; settle(P); tell(); } else { scroller.scrollTop = P.page.offsetTop + Math.max(0, off); tell(); }
    hold({ textId: P.id, block: at.block, at: at.at, top: at.top, mid: at.mid });
  }
  // The place is read before the setting changes: a turned page is measured differently from a scrolled one.
  function setType(next, given) { arrive(); const p = given || (active && place()); type = { ...type, ...next }; reflow(p); }

  // Words cut by the bar end softly. Where a chapter begins there is nothing to cut.
  const cut = () => { const y = scroller.scrollTop; scroller.classList.toggle('cut', !type.turned && y > 2 && ![...pages.values()].some((P) => P.page?.isConnected && Math.abs(P.page.offsetTop - y) < 40)); };
  // Wheel momentum started on a chapter you are leaving must not drag the chapter you jumped to off its passage. The browser
  // may say the jump's own scroll has ended before the last of it arrives, so only time or your own hand ends the holding.
  // The time is counted in frames: while the computer is busy setting the page, what the wheel left has not arrived either.
  let wheeling = false, wheelTimer = 0, carrying = false, carryFrame = 0;
  const endCarry = () => { carrying = false; cancelAnimationFrame(carryFrame); };
  function carry() {
    let left = 800, last = performance.now(); carrying = true;
    const on = (t) => { left -= clamp(t - last, 0, 50); last = t; if (left > 0) carryFrame = requestAnimationFrame(on); else { endCarry(); wheeling = false; clearTimeout(wheelTimer); } };
    cancelAnimationFrame(carryFrame); carryFrame = requestAnimationFrame(on);
  }
  const onWheel = () => { if (carrying) endCarry(); wheeling = true; clearTimeout(wheelTimer); wheelTimer = setTimeout(() => { wheeling = false; }, 3000); };
  const onScrollEnd = () => { clearTimeout(wheelTimer); wheelTimer = setTimeout(() => { wheeling = false; }, 250); };   // not at once: it may be the end of another scroll than the wheel's
  scroller.addEventListener('wheel', onWheel, { passive: true });
  scroller.addEventListener('scrollend', onScrollEnd, { passive: true });
  for (const ev of ['pointerdown', 'touchstart']) scroller.addEventListener(ev, endCarry, { passive: true });
  window.addEventListener('keydown', endCarry, { passive: true });

  const heldForActive = () => (held && active && held.textId === active.id ? held : null);
  // The window or the foot has another size: the page is set again on the words it held. The browser may have cut the way short
  // meanwhile, and then the page stands at its very end; anywhere else it is you who moved it, in the same moment, and that stands. In a low
  // window the name of a chapter is smaller: the end is then where the text or the window had one of its two heights, whichever came first.
  function resized() {
    const k = scroller.clientWidth * 1e5 + scroller.clientHeight; if (k === size || !geo) return false; const was = size % 1e5; size = k;
    const y = scroller.scrollTop, now = scroller.scrollHeight, high = scroller.clientHeight, cutShort = y < still && (y >= now - high - 2 || [now - was, tall - was, tall - high].some((end) => Math.abs(y - end) < 3));
    reflow(!carrying && strayed() && !cutShort ? null : heldForActive()); return true;
  }
  const onScroll = () => {
    cut(); if (type.turned) return;
    if (resized()) return;
    if (carrying) {
      if (strayed()) scroller.scrollTop = still;
      pin(); return;
    }
    const moved = strayed(); if (moved) held = null; else pin();
    const y = scroller.scrollTop + geo.H * .4;
    let hit = active; if (moved) for (const [, P] of pages) if (P.page?.isConnected && P.page.offsetTop <= y && P.page.offsetTop + P.page.offsetHeight > y) hit = P;
    if (hit && hit !== active) setActive(hit); tell(); active && active.onProgress?.(progress(active));
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });
  // Turned: what the keyboard reaches on another page, a footnote's mark for one, the browser brings into view by itself,
  // and the pages stand cut in two. The page it is on is opened instead.
  const onFocus = (e) => {
    const P = active, el = e.target; if (!type.turned || !P || el === P.col || !P.col.contains(el)) return;
    requestAnimationFrame(() => { if (dead || active !== P || document.activeElement !== el || (!leafBed.busy && Math.abs(P.col.scrollLeft - to(P, sheet)) < 2 && seen(P, el))) return; held = null; reveal(P, el); });
  };
  scroller.addEventListener('focusin', onFocus);
  // A face that arrives late changes every line: set the page again on the same words.
  const faces = (e) => {
    if (e?.fontfaces?.length && e.fontfaces.every((f) => /^g_d\d+_/.test(f.family))) return;
    came++; if (!dead && geo && !resized()) {   // also before the first page is there: its lines are counted already
      reflow(!active ? null : carrying ? heldForActive() : (strayed() ? null : held || (leafBed.busy || known?.textId !== active.id ? null : known)), Boolean(active) && !carrying && strayed());
    }
  }; document.fonts.addEventListener('loadingdone', faces);
  let size = 0; const ro = new ResizeObserver(() => { resized(); });
  scroller.parentElement.classList.toggle('turning', type.turned); geo = geometry(); size = scroller.clientWidth * 1e5 + scroller.clientHeight; lie(); ro.observe(scroller);

  return { go, turn, arrive, ending, edge, place, rejoin, settle, unfold, stay, setType, reflow, reveal, add, drop, swap, replaceBlock, updateChapter, poseLeaf: (u, d) => leafBed.pose(u, d), get active() { return active; }, get paired() { return paired; }, get pairSide() { return pairSide; }, get type() { return type; }, get geo() { return geo; }, get rtl() { return !!active && rtl(active); }, near, order, pageOf: (id) => { const P = pages.get(id); return P?.page ? P : null; },
    destroy() { dead = true; if (!o.beside) { document.documentElement.classList.remove('book-pages', 'book-edge'); } leafBed.destroy(); endCarry(); clearTimeout(wheelTimer); ro.disconnect(); above.disconnect(); document.fonts.removeEventListener('loadingdone', faces); scroller.removeEventListener('scroll', onScroll); scroller.removeEventListener('focusin', onFocus); scroller.removeEventListener('wheel', onWheel); scroller.removeEventListener('scrollend', onScrollEnd); for (const ev of ['pointerdown', 'touchstart']) scroller.removeEventListener(ev, endCarry); window.removeEventListener('keydown', endCarry); cancelAnimationFrame(told); pages.clear(); } };
}
