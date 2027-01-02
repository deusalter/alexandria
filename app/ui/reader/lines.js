// A paragraph set as a whole. The browser fills one line after the other, and what is left over for a line gapes in it. A
// compositor looks ahead: a word sooner on the next line here, a word divided there, and all lines of the paragraph are
// evenly full. The lines are chosen here (after Knuth and Plass), and the browser is led to break them so: where it would
// put more on a line than is wanted, the space is made one that does not break, or the soft hyphen is taken out. No letter
// is touched, no place in the text moves, and a paragraph is given back as it was before it is set again.
import { SHY } from './hyphenate.js';
import { rangeOf, runs } from './offsets.js';
import { h } from './set.js';

const HELD = '\u00A0', DASH = /[\u2013\u2014]/, HARD = /[-\u2010\u2012\u2013\u2014/\u2026]/;   // after these the browser may end a line, and cannot be kept from it
const ODD = /[\0-\x1F\x7F-\x9F\u200B\u2028-\u202E\u2E80-\uFFFF]/;   // breaks of its own, and scripts that end a line anywhere
const STUB = /(?:^|[^\p{L}\p{M}\u00AD])\p{L}{1,2}$/u;   // two letters alone at the end of a line
const STRETCH = .17;                                     // in ems: how much a space between two words may grow and still be handsome

// The pieces of a paragraph with their widths, and the places between them where a line may end. x: how far its words reach
// there, after: where the next line would begin; and the spaces up to it. Null when there is more in it than words.
function placesIn(el, wide) {
  const out = [], chain = [el]; let skip = el.classList.contains('drop') ? 1 : 0, x = 0, spaces = 0, fine = true, key = `${el.tagName}.${el.className.replace(/ (?:quoted|one|first|drop)\b/g, '')} ${el.lang}`, words = false;
  const place = (kind, node, at, more) => out.push({ kind, node, at, x, spaces, after: x, gone: spaces, ...more });
  function text(n) {
    if (ODD.test(n.data)) return void (fine = false); const s = n.data, whole = chain.find((e) => e.classList.contains('dash')); let from = 0, last = '', end = whole; while (end?.lastChild) end = end.lastChild;
    // Letters stand closer beside some than beside others, and to a space too: what two of them take away from each other.
    const w = (t) => t ? wide(key, chain, t) : 0, near = (a, by, b) => w(a + by + b) - w(a) - w(b), next = (i) => /[ \u00A0\u00AD]/.test(s[i] || ' ') ? '' : s[i];
    const piece = (to) => { if (to > from) { x += w(s.slice(from, to)) + (last ? near(last, '', s[from]) : 0); last = s[to - 1]; words = true; } from = to; };
    from = skip; skip = 0;                                 // the large letter stands beside the lines, not in the first of them
    for (let i = from; i < s.length; i++) {
      const c = s[i];
      if (c === ' ' || c === HELD) { piece(i); const gap = near(last, ' ', next(i + 1)); if (c === ' ' && words && !whole) place(' ', n, i, { after: x + gap, gone: spaces + 1 }); x += gap; spaces++; last = ''; from = i + 1; }
      else if (c === SHY) { piece(i); if (!whole) place(SHY, n, i, { x: x + near(last, '-', ''), stub: STUB.test(s.slice(Math.max(0, i - 4), i)) }); from = i + 1; }
      else if (end === n && i === s.length - 1 && DASH.test(c)) { piece(i + 1); place('-', n, i + 1); }   // a dash that holds on to the word before it: behind it a line may end
      else if (HARD.test(c) && !whole) { if (DASH.test(c) && i > from) { piece(i); place('-', n, i); } piece(i + 1); place('-', n, i + 1, { drawn: c === '-' }); }
    }
    piece(s.length);
  }
  (function walk(p) {
    for (const n of p.childNodes) {
      if (n.nodeType === 3) text(n); else if (n.nodeType !== 1 || n.matches('.pn, .leaf-no, .attribution')) continue;
      else if (n.matches('.fnref, .mark-sign')) { const c = getComputedStyle(n); x += n.getBoundingClientRect().width + parseFloat(c.marginLeft) + parseFloat(c.marginRight); }
      else if (n.matches('[data-x], br, ruby, img, button')) fine = false;
      else { const was = key; chain.push(n); key += '>' + n.tagName + '.' + n.className; walk(n); chain.pop(); key = was; }
    }
  })(el);
  return fine && out.length ? [{ kind: '', x: 0, spaces: 0, after: 0, gone: 0 }, ...out, { kind: 'end', x, spaces, after: x, gone: spaces }] : null;
}

// The lines that leave the least to forgive: the places where they end, or null when there is no way. less: by how much the
// first lines are shorter than the others, for an indent or beside a large letter. dear: what a divided word costs at the end of
// the n-th line, where a page ends there. hair: how far the widths may be off.
function choose(P, W, less, em, dear, hair, drop) {
  const N = less.length, len = P.length, best = [[{ cost: 0, ties: 0 }]], minN = [0], maxN = [0];
  // Next hard break ('-' or 'end') after each index: since those have after === x, O(1) replaces scanning forward.
  const nextHard = new Int32Array(len);
  let lastHard = len - 1;
  for (let k = len - 1; k >= 0; k--) {
    nextHard[k] = lastHard;
    if (P[k].kind === '-' || P[k].kind === 'end') lastHard = k;
  }
  for (let j = 1; j < len; j++) {
    const b = P[j], got = [], nhX = b.kind !== 'end' ? P[nextHard[j]].x : Infinity;
    let gMin = N + 1, gMax = -1;
    for (let i = j - 1; i >= 0; i--) {
      const iAfter = P[i].after, far = b.x - iAfter; if (far > W + .02) break;
      const hi = maxN[i];
      if (hi < 0) continue;
      const nhFar = nhX - iAfter;
      for (let n = minN[i]; n <= hi; n++) {                 // only line counts actually reachable at i
        const from = best[i][n]; if (!from) continue;
        const room = W - (less[n] || 0), left = room - far; if (left < hair - .04) continue;
        // The browser takes what still fits: behind this place nothing may fit that cannot be taken from it.
        if (nhFar <= room + hair) continue;
        const gaps = b.spaces - P[i].gone, r = gaps ? left / gaps / (em * STRETCH) : left > .5 ? 9 : 0, ties = b.kind === SHY || b.drawn ? from.ties + 1 : 0;
        const shy = drop && n === 0 ? 5 : 14;
        let cost = b.kind === 'end' ? (far < em * 2.2 ? 60 : 0) : 1 + 12 * Math.min(r, 9) ** 3; if (b.kind === SHY) cost += (b.stub ? 30 : shy) + (dear[n] || 0); if (ties > 1) cost += 40 * (ties - 1) ** 2;
        const m = Math.min(n + 1, N);
        if (!got[m] || from.cost + cost < got[m].cost) {
          got[m] = { cost: from.cost + cost, from: i, n, ties };
          if (m < gMin) gMin = m;
          if (m > gMax) gMax = m;
        }
      }
    }
    best[j] = got; minN[j] = gMin; maxN[j] = gMax;
  }
  let x = best.at(-1).reduce((a, b) => a && a.cost <= b?.cost ? a : b || a, null); if (!x) return null; const out = []; for (let j = len - 1; j > 0; [j, x] = [x.from, best[x.from][x.n]]) out.unshift(j); return out;
}

// By how much the first lines are shorter than the others: for an indent, or for the large letter they stand beside.
function shorter(el, indent) {
  if (!el.classList.contains('drop')) return [indent];
  const r = rangeOf(el, 1, 2).getClientRects()[0], by = r ? Math.max(0, r.left - el.getClientRects()[0].left) : 0; return Array(Math.round(parseFloat(getComputedStyle(el, '::first-letter').initialLetter)) || 1).fill(by);
}

// The source of a quotation stands below it in lines of its own: they are no part of its words, but its boxes are higher by them.
const below = (el) => { const by = el.querySelector(':scope > .attribution'); return by ? Math.round([...by.getClientRects()].reduce((n, r) => n + r.height, 0) / parseFloat(getComputedStyle(by).lineHeight)) || 0 : 0; };

const WIDTH_CACHE = new Map(), MAX_WIDTH_CACHES = 4;
function widthMapFor(letters) {
  let m = WIDTH_CACHE.get(letters);
  if (m) { WIDTH_CACHE.delete(letters); WIDTH_CACHE.set(letters, m); return m; }
  if (WIDTH_CACHE.size >= MAX_WIDTH_CACHES) WIDTH_CACHE.delete(WIDTH_CACHE.keys().next().value);
  m = new Map();
  WIDTH_CACHE.set(letters, m);
  return m;
}

export function makeLines() {
  /** As the book has it, and as the browser would set it. */
  function free(els) {
    for (const el of els) {
      if (el._rag) { const [rag, a, b, wbr, shy] = el._rag; rag.remove(); wbr?.remove(); if (shy && b?.isConnected) b.insertData(0, SHY); if (a?.isConnected && a.nextSibling === b) { a.data += b.data; b.remove(); } el._rag = null; }
      if (el._held?.every((g) => g.long === g.node.length && el.contains(g.node))) for (const g of el._held) if (g.shy) g.node.insertData(g.at, SHY); else g.node.replaceData(g.at, 1, ' ');
      else if (el._held) again(el); el._held = null;
    }
  }
  // Words of it were marked meanwhile, or are no longer: its text lies in other pieces now, and each gets its part of what was there.
  function again(el) {
    const { list } = runs(el), had = el._had; let i = 0; if (list.reduce((n, x) => n + x.len, 0) !== had.replaceAll(SHY, '').length) return;
    for (const { node, len } of list) { const from = i; for (let n = 0; i < had.length && (n < len || had[i] === SHY); i++) if (had[i] !== SHY) n++; if (node.data !== had.slice(from, i)) node.data = had.slice(from, i); }
  }

  /** Sets paragraphs of a column. letters: says when the face, its size or anything else that makes a word wider is another.
      opts.widths: optional private Map owned by one measuring job so concurrent jobs and live pages never share a width table. */
  function* steps(col, els, letters, opts = null) {
    free(els);
    const known = opts?.widths || widthMapFor(letters);
    const isIdleMeasure = Boolean(col.closest?.('.idle-measure'));
    const SLICE = isIdleMeasure ? 7 : 12, LEAD_SLICE = isIdleMeasure ? 7 : 10;
    let finished = false;
    try {
      const want = new Map();
      let cacheKey = '', cacheMap = null, missed = false;
      const ask = (key, chain, s) => {
        if (key !== cacheKey) { cacheKey = key; cacheMap = known.get(key) || null; }
        const w = cacheMap?.get(s); if (w != null) return w;
        missed = true;
        let m = want.get(key); if (!m) want.set(key, m = { chain: [...chain], all: new Set() }); m.all.add(s); return 0;
      };
      const needRedo = [];
      let all = new Array(els.length), since = performance.now();
      for (let idx = 0; idx < els.length; idx++) {
        if (performance.now() - since > SLICE) { yield; since = performance.now(); }
        missed = false;
        all[idx] = placesIn(els[idx], ask);
        if (missed) needRedo.push(idx);
      }
      if (want.size) {                                       // what is not known yet is measured in one go
        const useShadow = Boolean(col.closest?.('.long-scroll') && document.body);
        const boxes = [], TALL = 80, CHUNK = 350;            // every piece a line of its own: chunked so cold chapters never stall
        for (const [key, { chain: [el, ...chain], all }] of want) {
          const list = [...all];
          const chainStyles = useShadow && chain.length ? chain.map((e) => {
            const ec = getComputedStyle(e);
            return `white-space:pre;font-family:${ec.fontFamily};font-size:${ec.fontSize};font-weight:${ec.fontWeight};font-style:${ec.fontStyle};font-variant-caps:${ec.fontVariantCaps};letter-spacing:${ec.letterSpacing}`;
          }) : null;
          for (let off = 0; off < list.length; off += CHUNK) {
            const slice = list.length > CHUNK ? list.slice(off, off + CHUNK) : list;
            const box = el.cloneNode(false); box.classList.remove('first', 'drop'); box.removeAttribute('data-block'); box.setAttribute('data-x', ''); box.style.cssText = `position:absolute;visibility:hidden;contain:layout style size;left:0;top:0;width:9999px;height:1px;margin:0;padding:0;white-space:pre;text-indent:0;text-align:start;line-height:${TALL}px`;
            let at = box; for (let ci = 0; ci < chain.length; ci++) { const c = chain[ci].cloneNode(false); if (chainStyles) c.style.cssText = chainStyles[ci]; else c.style.whiteSpace = 'pre'; at.append(c); at = c; } const text = document.createTextNode(slice.join('\n')); at.append(text); boxes.push([key, box, text, slice]);
          }
        }
        yield;
        // On banded content-visibility:auto scrolled chapters, measure inside a ShadowRoot on document.body
        // so measuring boxes never mutate the light DOM or trigger document-level :has() invalidations.
        let target = col;
        if (useShadow) {
          let measureHost = document.body._lineMeasureHost;
          if (!measureHost || !measureHost.isConnected) {
            measureHost = document.createElement('div');
            measureHost.className = 'line-measure';
            measureHost.setAttribute('data-x', '');
            measureHost.setAttribute('aria-hidden', 'true');
            const sr = measureHost.attachShadow({ mode: 'open' });
            const inner = document.createElement('div');
            inner.style.cssText = 'position:relative;width:9999px;height:1px;';
            sr.append(inner);
            measureHost._inner = inner;
            document.body.append(measureHost);
            document.body._lineMeasureHost = measureHost;
          }
          if (measureHost._letters !== letters || measureHost._col !== col) {
            const cs = getComputedStyle(col);
            const st = measureHost._inner.style;
            st.fontFamily = cs.fontFamily;
            st.fontSize = cs.fontSize;
            st.fontWeight = cs.fontWeight;
            st.fontStyle = cs.fontStyle;
            st.fontOpticalSizing = cs.fontOpticalSizing;
            st.fontVariantNumeric = cs.fontVariantNumeric;
            st.fontFeatureSettings = cs.fontFeatureSettings;
            st.fontKerning = cs.fontKerning;
            st.fontVariantLigatures = cs.fontVariantLigatures;
            st.textRendering = cs.textRendering;
            st.letterSpacing = cs.letterSpacing;
            st.wordSpacing = cs.wordSpacing;
            st.direction = cs.direction;
            measureHost._letters = letters;
            measureHost._col = col;
          }
          target = measureHost._inner;
        }
        target.append(...boxes.map((b) => b[1]));
        try {
          since = performance.now();
          for (const [key, box, text, list] of boxes) {
            if (performance.now() - since > LEAD_SLICE) { yield; since = performance.now(); }
            let m = known.get(key); if (!m) known.set(key, m = new Map()); const top = box.getBoundingClientRect().top, r = document.createRange(), wide = new Float64Array(list.length); r.selectNodeContents(text);
            for (const x of r.getClientRects()) wide[Math.floor((x.top + x.height / 2 - top) / TALL)] += x.width; list.forEach((t, k) => m.set(t, wide[k]));
          }
        } finally {
          for (const b of boxes) b[1].remove();
        }
        cacheKey = ''; cacheMap = null;
        since = performance.now();
        for (const idx of needRedo) {
          if (performance.now() - since > SLICE) { yield; since = performance.now(); }
          all[idx] = placesIn(els[idx], ask);
        }
      }
      yield;
      const jobs = [];
      since = performance.now();
      for (let i = 0; i < els.length; i++) {
        if (performance.now() - since > SLICE) { yield; since = performance.now(); }
        if (!all[i]) continue;
        const el = els[i], c = getComputedStyle(el);
        const em = parseFloat(c.fontSize), W = el.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight);
        if (W > 0 && em > 0) jobs.push({ el, em, W, P: all[i], less: shorter(el, parseFloat(c.textIndent) || 0) });
      }
      const r = document.createRange(), letter = (el, n, at) => {
        if (at < 0 || at >= n.length) {                      // beside words that are set apart it is in another piece
          const on = at >= n.length, walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (x) => x.length && !x.parentElement.closest('[data-x]') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP); walk.currentNode = n; if (!(on ? walk.nextNode() : walk.previousNode())) return null;
          n = walk.currentNode; at = on ? 0 : n.length - 1; if (n.data[at] === SHY || n.data[at] === ' ') return null;
        }
        r.setStart(n, at); r.setEnd(n, at + 1); return [...r.getClientRects()].at(-1);
      };
      function* lead(jobs, hair) {
        // Did it come out as it was reckoned? Every line is asked: where one ends too soon, those after it may still be right.
        const sameLine = (el, n, at, skip) => {
          if (at > 0 && at + skip < n.length) {
            r.setStart(n, at - 1); r.setEnd(n, at + skip + 1);
            const rects = r.getClientRects();
            if (rects.length === 1) return true;
            if (rects.length >= 2) {
              const a = rects[0], b = rects[rects.length - 1];
              return Math.abs(b.top - a.top) < a.height / 2;
            }
            return false;
          }
          const a = letter(el, n, at - 1), b = letter(el, n, at + skip);
          return Boolean(a && b && Math.abs(b.top - a.top) < a.height / 2);
        };
        const multiCol = Boolean(col.parentElement?.parentElement?.classList.contains('turned') && col.style.columnWidth !== 'auto');
        const done = [], odd = [], BATCH = (multiCol || isIdleMeasure) ? Math.max(jobs.length, 1) : 24;
        for (let off = 0; off < jobs.length; off += BATCH) {
          const chunk = jobs.length > BATCH ? jobs.slice(off, off + BATCH) : jobs;
          const batchDone = [];
          let since = performance.now();
          for (const job of chunk) {
            if (performance.now() - since > LEAD_SLICE) { yield; since = performance.now(); }
            const { el, P, em, W, less } = job, dear = []; for (const [n, cost] of el._turns || []) dear[n] = cost; while (less.length < dear.length) less.push(0);
            const drop = el.classList.contains('drop');
            const ends = choose(P, W, less, em, dear, hair + (drop ? 1.5 : 0), drop), take = []; if (!ends) continue; let a = 0, n = 0, last = 0;
            for (const j of ends) { const room = W - (less[n++] || 0) + 1 + hair; for (let k = Math.max(j, last) + 1; k < P.length - 1 && P[k].after - P[a].after <= room + em; last = k++) if (P[k].kind !== '-' && P[k].x - P[a].after <= room) take.push(P[k]); a = j; }
            if (!el.isConnected || take.some((p) => !el.contains(p.node) || p.at < 0 || p.at >= p.node.length || p.node.data[p.at] !== (p.kind === SHY ? SHY : ' '))) { el._late = true; continue; }
            el._had = runs(el).list.map((x) => x.node.data).join(''); el._held = take.map((p) => ({ node: p.node, at: p.at, shy: p.kind === SHY })); for (const p of take.reverse()) if (p.kind === SHY) p.node.deleteData(p.at, 1); else p.node.replaceData(p.at, 1, HELD);
            for (const g of el._held) g.long = g.node.length;
            el._lines = ends.length + below(el); el._ends = ends.slice(0, -1).map((j) => { const z = P[j]; return [z.node, z.at - take.filter((p) => p.kind === SHY && p.node === z.node && p.at < z.at).length, z.kind === '-' ? 0 : 1]; });
            const z0 = ends.length > 1 ? P[ends[0]] : null, sp = P.find((p) => p.kind === ' ');
            job.first = drop && z0 && (z0.kind === ' ' || z0.kind === SHY || z0.kind === '-') ? { kind: z0.kind, room: W - (less[0] || 0), far: z0.x, gaps: z0.spaces, sp: sp ? sp.after - sp.x : em * .25 } : null;
            done.push(job);
            batchDone.push(job);
          }
          yield;
          since = performance.now();
          for (const job of batchDone) {
            if (performance.now() - since > LEAD_SLICE) { yield; since = performance.now(); }
            if (!job.el.isConnected || !job.el._ends || job.el._ends.some(([n, at, skip]) => !job.el.contains(n) || at < 0 || at + skip > n.length)) { free([job.el]); job.el._late = true; continue; }
            if (job.el._ends.some(([n, at, skip]) => sameLine(job.el, n, at, skip))) odd.push(job);
          }
          if (off + BATCH < jobs.length) yield;
        }
        free(odd.map((x) => x.el));
        // Beside a large initial, if the first line still stretches its spaces past one and a half normal spaces, leave that line ragged.
        for (const job of done) {
          if (odd.includes(job) || !job.first || !job.el.isConnected) continue;
          const { el, first: { kind, room, far, gaps, sp } } = job, left = room - far;
          if (gaps > 0 && left > gaps * sp * .5 && el._ends?.[0]) {
            const [n, at] = el._ends[0];
            if (n?.isConnected && el.contains(n) && at >= 0 && at <= n.length) {
              const was = letter(el, n, at - 1), w = Math.max(0, Math.floor(left - Math.max(2, hair + 1)));
              const after = n.splitText(at), shy = kind === SHY && after.data[0] === SHY;
              if (shy) after.deleteData(0, 1);
              const rag = h('span', { class: shy ? 'drop-rag shy' : 'drop-rag', 'data-x': '', 'aria-hidden': 'true', style: shy ? `padding-inline-end:${w}px` : `width:${w}px` });
              const wbr = kind === ' ' ? null : h('wbr', { 'data-x': '' });
              n.after(...(wbr ? [rag, wbr] : [rag]));
              const now = was ? letter(el, n, at - 1) : null;
              if (was && now && now.top > was.top + was.height / 2) {
                rag.remove(); wbr?.remove();
                if (shy) after.insertData(0, SHY);
                if (n.nextSibling === after) { n.data += after.data; after.remove(); }
              } else el._rag = [rag, n, after, wbr, shy];
            }
          }
        }
        return odd;
      };
      // A word is a hair wider or narrower than its pieces where two letters join. Those are chosen once more, with nothing so close
      // that it matters; and what does not come out even then keeps the browser's own lines, which are better than half of each.
      const odd = yield* lead(jobs, .02); if (odd.length) yield* lead(odd, 1.5);
      finished = true;
    } finally {
      if (!finished) free(els);
    }
  }
  function set(col, els, letters, opts = null) { for (const _ of steps(col, els, letters, opts)) { /* called on an open page */ } }
  return { steps, set, free };
}
