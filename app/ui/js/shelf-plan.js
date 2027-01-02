// Where every book stands on a shelf. Arithmetic only: Mordant's shelf.js and stand.js draw what this decides.
//
// Up to six books all face you. While one row holds everything, the chosen book faces you, then the ones being read,
// then the most used, for as long as there is room; a cover without a picture only where its words are whole. After that the books stand in a case of two to four rows that fits
// the window, and past that in a case that scrolls.

const FACE = .66;                                   // default cover width for its height when a book has no cover picture
const drawn = (px) => Math.floor(px * 64) / 64;     // as fine as the browser draws. Reckoned finer, the last of many rows is some pixels from where it stands
const tall = (mm) => (mm > 240 ? 240 + (mm - 240) * .4 : Math.max(165, mm)); // an atlas stands out, but dwarfs nobody

const NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const CJK_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const WORD_SEG = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
const GRAPH_SEG = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** Geometry of a bound pictured volume: spine strip, even board lip, and length-scaled fore-edge page block.
    Shared by shelf-plan.js (layout width) and stand.js (rendered .st-bound parts) so cover bands stay even on all four sides. */
export function boundMetrics(pages, h, u = 1) {
  const p = Math.max(40, pages || 220);
  const t = Math.max(0, Math.min(1, Math.log10(p / 40) / Math.log10(900 / 40)));
  const scaleF = Math.min(1, Math.max(.35, h / Math.max(1, 330 * u)));
  const spineW = Math.max(4, Math.round((5.5 + 5.5 * scaleF) * u));
  const blockW = Math.max(4, Math.round((3.5 + 19.5 * t) * (.48 + .52 * scaleF) * u));
  const boardY = Math.max(2, Math.round((2 + 1.5 * scaleF) * u));
  const pad = Math.max(2, Math.round((2 + 2.2 * scaleF) * u));
  return { pages: Math.round(p), t, spineW, blockW, boardY, pad };
}

/** Width of a bound pictured volume sized to its cover picture's aspect ratio plus spine and page block. */
export function boundWidth(b, h, u, maxW = Infinity) {
  const m = boundMetrics(b.pages, h, u);
  const ratio = b.aspect > 0 ? Math.max(.46, Math.min(1.12, b.aspect)) : FACE;
  const imgH = Math.max(16, h - 2 * m.pad);
  return Math.min(maxW, Math.round(imgH * ratio + m.spineW + m.blockW + 2 * m.pad));
}

/** Splits text into CSS-breakable pieces without losing hyphens or space-free script wrap points. */
export function breakableParts(title) {
  const out = [];
  const raw = String(title || '').split(/(\s+)/);
  let gap = false;
  for (const piece of raw) {
    if (!piece) continue;
    if (/^\s+$/.test(piece)) { gap = true; continue; }
    for (const part of piece.split(/(?<=[-\u2013\u2014])/)) {
      if (!part) continue;
      if (NO_SPACE_SCRIPT.test(part) && WORD_SEG) {
        for (const { segment } of WORD_SEG.segment(part)) {
          if (!segment) continue;
          out.push({ text: segment, gap });
          gap = false;
        }
      } else {
        out.push({ text: part, gap });
        gap = false;
      }
    }
  }
  return out;
}

function ellipsizeSegment(tok, limit, px, measure) {
  const units = GRAPH_SEG ? [...GRAPH_SEG.segment(tok)].map((s) => s.segment) : [...tok];
  let lo = 1, hi = units.length - 1, best = 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (measure(units.slice(0, mid).join('') + '…', px) <= limit) { best = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return units.slice(0, Math.max(1, best)).join('').replace(/[-–—.,;:]+$/, '') + '…';
}

/** Shorten only an indivisible segment that still exceeds maxLen (even at the smallest spine/cover
    font size) with an ellipsis instead of letting CSS wrap a single orphan letter onto the next line.
    Space-free scripts (Japanese, Chinese, Thai, etc.) wrap via Intl.Segmenter, and hyphenated words
    break cleanly after the hyphen. */
export function safeTitleWords(title, maxLen, px, measure) {
  if (!title || !measure || !(maxLen > 0)) return title;
  const limit = maxLen * .94;
  return String(title).split(/(\s+|(?<=[-\u2013\u2014]))/).map((tok) => {
    if (!tok || /^\s+$/.test(tok) || measure(tok, px) <= limit) return tok;
    if (NO_SPACE_SCRIPT.test(tok)) {
      if (!WORD_SEG) return tok;
      return [...WORD_SEG.segment(tok)].map(({ segment }) => {
        if (!segment || measure(segment, px) <= limit) return segment;
        if (CJK_SCRIPT.test(segment)) {
          const gs = GRAPH_SEG ? [...GRAPH_SEG.segment(segment)].map((s) => s.segment) : [...segment];
          if (gs.length > 1 && gs.every((g) => measure(g, px) <= limit)) return segment;
        }
        return ellipsizeSegment(segment, limit, px, measure);
      }).join('');
    }
    return ellipsizeSegment(tok, limit, px, measure);
  }).join('');
}

/** Replace ASCII hyphens with non-breaking hyphens only inside short words that fit on one line,
    so short titles stay together while long hyphenated words still break after "-". */
export function keepShortHyphens(title, room, px, measure) {
  if (!title || !String(title).includes('-')) return title;
  if (!measure || !(room > 0)) return String(title).replace(/-/g, '\u2011');
  const limit = room * .94;
  return String(title).split(/(\s+)/).map((tok) => (
    tok.includes('-') && measure(tok, px) <= limit ? tok.replace(/-/g, '\u2011') : tok
  )).join('');
}

/** A title as it stands on a spine. One that would take more than four or five lines ends after the words that fit. */
export function spineTitle(title) {
  if (title.length <= 125) return title;
  const cut = title.slice(0, 110), at = cut.lastIndexOf(' ');
  return (at > 40 ? cut.slice(0, at) : cut).replace(/[\s,;:.–—-]+$/, '') + '…';
}

/** How many lines a title takes along a spine of this length. A word longer than the spine is broken. */
function linesOfWords(words, px, length, measure) {
  const gap = measure(' ', px);
  let n = 1, x = 0;
  for (const item of words) {
    const word = typeof item === 'string' ? item : item.text;
    const sep = typeof item === 'string' ? (x ? gap : 0) : (x && item.gap ? gap : 0);
    const m = measure(word, px);
    if (m > length) { const parts = Math.ceil(m / (length * .92)); n += parts - (x ? 0 : 1); x = m - (parts - 1) * length * .92; continue; }
    if (x && x + sep + m > length) { n++; x = m; } else x += sep + m;
  }
  return n;
}
export function linesOf(title, px, length, measure) {
  return linesOfWords(breakableParts(title), px, length, measure);
}

/** How many lines a name takes in so much room. parts: what of it stays together, each part its letters, each letter as
    [from, to] on one line. A part that is wider than the room is broken where the room ends. */
export function linesIn(parts, room) {
  let n = 1, from = 0;
  for (const part of parts) {
    if (part.at(-1)[1] - from <= room) continue;
    if (part[0][0] > from) { n++; from = part[0][0]; }
    for (const [a, b] of part) if (b - from > room && a > from) { n++; from = a; }
  }
  return n;
}

/** books: [{ id, title, mm, thick, reading, marks, times, came, least }], least: how wide its cover has to be to face you, for one without a picture; groups: [{ name, ids }] in order.
    W, H: the room, and caseH: the room for a case, which leaves a smaller strip below it; u: one unit; chosen: an id; still: the chosen book does not change who faces you;
    air: the room above the books, in units; apart: the room between two groups. With little air a case has as many rows as
    let the books be largest; with much, as few as will do.
    measure(text, px): its width on a spine; nameWide(name): the width of a group's name, where it is set in another face.
    Returns { mode: 'faces' | 'row' | 'case', rows: [{ books: [{ id, x, w, h, px, lines, face }], names: [{ x, name }], runs: [{ x, end }] }],
    rowH, growth (room for plants), base (room under the line), width, scrolls }. */
export function plan({ books, groups, W, H, caseH = H, u, chosen, still, room, journal, preview, air = 130, apart = 16, measure, nameWide = (t) => measure(t, 15 * u), preferRow = false, preferRowH = 0 }) {
  const by = new Map(books.map((b) => [b.id, b]));
  const sets = groups.map((g) => ({ name: g.name, books: g.ids.map((id) => by.get(id)).filter(Boolean) })).filter((g) => g.books.length);
  const wordsByBook = new Map();
  const wordsOf = (b) => { let ws = wordsByBook.get(b); if (!ws) { ws = breakableParts(b.title); wordsByBook.set(b, ws); } return ws; };

  function lay(mode, rowH, growth, base, facing = new Set(), big = 1, limit = (air < 100 ? 560 : 420) * u, stopRows = Infinity, stopWidth = Infinity) {
    const top = Math.min(limit, rowH - growth - base), k = top / 250;
    const metaByRow = new WeakMap();
    const newRow = () => {
      const r = { books: [], names: [], runs: [], group: '', groupRow: 0, continued: false };
      metaByRow.set(r, []);
      return r;
    };
    let row = newRow(), x = 0, named = -Infinity;
    const rows = [row], wide = (mode === 'faces' ? 28 : 12) * u;
    const measureSpine = (b) => {
      let label = false, h = Math.min(top, tall(b.mm || 200) * k);
      let px = (mode === 'row' ? Math.max(big < 1 ? 12.5 : 15, Math.min(21, (b.thick || 20) * Math.max(1, k) * .38) * big) : Math.max(13, Math.min(17, 13 + (top / u - 150) * .04)) * big) * u;
      let lines = 1;
      const words = wordsOf(b);
      const avail = () => h - Math.max(26 * u, h * .092);
      const fit = () => { lines = linesOfWords(words, px, avail() / (journal ? 1.11 : 1.06), measure); };
      let maxW = 0; for (const word of words) { const m = measure(word.text, px); if (m > maxW) maxW = m; }
      const long = maxW * 1.07;
      if (long > avail()) h = Math.min(top, Math.max(long + 26 * u, long / .908));
      if (long > avail()) px = Math.max(Math.min(px, 8.5 * u), px * avail() / long);
      fit();
      if (lines > 2) { h = top; fit(); }
      if (lines > 3 && px > 13 * u) { px = 13 * u; fit(); }
      if (journal && !b.id.startsWith('ms-') && (b.title.length + b.id.charCodeAt(b.id.length - 1)) % 4 === 0 && long < h * .34) {
        const inField = linesOfWords(words, px, h * .36, measure);
        if (inField <= 3) { label = true; lines = inField; }
      }
      lines = Math.min(12, lines);
      const minW = px * (.62 + 1.12 * lines) + (journal ? 5 : 3) * u;
      const w = Math.max((b.thick || 20) * k * 1.02 * big, minW);
      return { h, px, lines, label, w, minW };
    };
    // Re-lay a single row cleanly within W by using safe slack (tighter inter-book gaps, non-text spine thickness
    // padding, and optional non-Reading decorative face-out covers) while keeping every shelf name >= 14u apart.
    const tightenRow = (r, maxOverflow = Math.min(W * .14, 150 * u)) => {
      const ms = metaByRow.get(r);
      if (!ms || !r.books.length || (r.end || 0) <= W && (r.wide || 0) <= W) return true;
      const overBy = Math.max((r.end || 0) - W, (r.wide || 0) - W);
      if (overBy > maxOverflow) return false;
      const simulate = (widths, spineGap, faceGap, grpGap) => {
        const xs = [];
        const newNames = [];
        const newRuns = [];
        let cx = 0, cNamed = -Infinity, cWide = 0, prevIdx = -1, stackBase = 0;
        for (let idx = 0; idx < r.books.length; idx++) {
          const bk = r.books[idx], m = ms[idx], bw = widths[idx];
          if (bk.flat && m.stackOffset > 0) {
            xs.push(stackBase + m.stackOffset);
            continue;
          }
          const prev = prevIdx >= 0 ? r.books[prevIdx] : null;
          let g0 = 0;
          if (prev) {
            if (m.start) g0 = Math.max(mode === 'faces' ? faceGap : 0, m.lean ? Math.max(grpGap, bk.h * .055) : grpGap, cNamed + 1 - cx);
            else g0 = bk.face || prev.face ? faceGap : spineGap;
          }
          cx += g0;
          if (m.start && m.gName) {
            newNames.push({ x: cx, name: m.gName });
            cNamed = cx + m.wideName + 14 * u;
            cWide = Math.max(cWide, cx + m.wideName);
          }
          if (m.start || prevIdx < 0) newRuns.push({ x: cx, end: cx + bw });
          if (bk.flat) stackBase = cx;
          xs.push(cx);
          cx += bw;
          newRuns.at(-1).end = cx;
          prevIdx = idx;
        }
        return { xs, newNames, newRuns, end: cx, wide: cWide, named: cNamed };
      };
      const baseW = r.books.map((bk) => bk.w);
      const tryCommit = (widths, spineGap, faceGap, grpGap, demotions = null) => {
        const res = simulate(widths, spineGap, faceGap, grpGap);
        if (res.end > W + .01 || res.wide > W + .01) return false;
        // Verify no two shelf names on this row ever touch (< 14u clearance).
        for (let ni = 1; ni < res.newNames.length; ni++) {
          const prevN = res.newNames[ni - 1], curN = res.newNames[ni];
          const pw = groups.length > 1 ? nameWide(prevN.name) : 0;
          if (curN.x < prevN.x + pw + 13.5 * u) return false;
        }
        if (demotions) {
          for (const [idx, sp] of demotions) {
            const bk = r.books[idx];
            bk.face = false; bk.pocket = false; bk.h = sp.h; bk.px = sp.px; bk.lines = sp.lines; bk.label = sp.label;
            ms[idx].minW = sp.minW; ms[idx].decor = false;
          }
        }
        for (let idx = 0; idx < r.books.length; idx++) {
          r.books[idx].x = res.xs[idx];
          r.books[idx].w = widths[idx];
        }
        r.names = res.newNames;
        r.runs = res.newRuns;
        r.end = res.end;
        r.wide = res.wide;
        return res;
      };
      const sGap = 1.5 * u, fGap = Math.max(7 * u, wide * .65), gGap = Math.max(10 * u, apart * u * .75);
      // Pass 1: tighten inter-book gaps only (down to 1.5u, then 1u hairline between adjacent spines).
      let ok = tryCommit(baseW, sGap, fGap, gGap);
      if (ok) return ok;
      ok = tryCommit(baseW, 1 * u, fGap, gGap);
      if (ok) return ok;
      // Pass 2: trim non-text thickness padding on spines (never below lettering floor minW, never > 12%).
      const resGap = simulate(baseW, 1 * u, fGap, gGap);
      const need = Math.max(resGap.end - W, resGap.wide - W);
      const slacks = r.books.map((bk, idx) => (!bk.face && !bk.flat ? Math.max(0, bk.w - Math.max(ms[idx].minW, bk.w * .88)) : 0));
      const totalSlack = slacks.reduce((s, v) => s + v, 0);
      if (need > 0 && totalSlack >= need) {
        const frac = Math.min(1, (need + .5) / totalSlack);
        const trimmed = baseW.map((bw, idx) => bw - slacks[idx] * frac);
        ok = tryCommit(trimmed, 1 * u, fGap, gGap);
        if (ok) return ok;
      }
      // Pass 3: demote optional non-Reading decorative feature face-out cover(s) back to spines.
      const decors = [];
      for (let idx = r.books.length - 1; idx >= 0; idx--) if (ms[idx].decor) decors.push(idx);
      if (decors.length) {
        const demotedW = [...baseW], demotions = [];
        for (const idx of decors) {
          const sp = measureSpine(ms[idx].raw);
          demotedW[idx] = sp.w;
          demotions.push([idx, sp]);
          ok = tryCommit(demotedW, 3 * u, wide, apart * u, demotions);
          if (ok) return ok;
          ok = tryCommit(demotedW, sGap, fGap, gGap, demotions);
          if (ok) return ok;
          const r2 = simulate(demotedW, sGap, fGap, gGap);
          const n2 = Math.max(r2.end - W, r2.wide - W);
          const sl2 = r.books.map((bk, j) => {
            const isSp = (!bk.face && !bk.flat) || demotions.some(([di]) => di === j);
            const mw = demotions.find(([di]) => di === j)?.[1].minW ?? ms[j].minW;
            return isSp ? Math.max(0, demotedW[j] - Math.max(mw, demotedW[j] * .88)) : 0;
          });
          const tot2 = sl2.reduce((s, v) => s + v, 0);
          if (n2 > 0 && tot2 >= n2) {
            const f2 = Math.min(1, (n2 + .5) / tot2);
            ok = tryCommit(demotedW.map((bw, j) => bw - sl2[j] * f2), sGap, fGap, gGap, demotions);
            if (ok) return ok;
          }
        }
      }
      return false;
    };
    const layGroup = (g, noWrap = false) => {
      const wideName = groups.length > 1 && g.name ? nameWide(g.name) : 0; let first = true, headRow = 0;
      let stack;
      const firstFace = room && mode === 'case' ? g.books.findIndex(b => !b.least) : -1, feature = firstFace < 0 ? 3 : firstFace;
      const pile = room && mode === 'case' && g.name === 'Waiting' && g.books.length >= 3 ? g.books.slice(0, 3) : [];
      const span = Math.max(top, ...pile.map(b => Math.min(top * 1.4, measure(b.title, 15 * u) + 38 * u)));
      const fitsPile = pile.length && pile.every(b => b.title.length <= 52 && linesOfWords(wordsOf(b), 16 * u, (span - 14 * u) * .82, measure) <= 2);
      for (const [i, b] of g.books.entries()) {
        const caseBook = room && mode === 'case' && top >= 145 * u && W > 400 * u;
        const flat = caseBook && fitsPile && i < 3;
        const readingFace = caseBook && !flat && g.name === 'Reading' && i < 4;
        const decorFace = caseBook && !flat && !readingFace && i % 19 === feature && top * FACE >= b.least;
        const face = mode === 'faces' || facing.has(b.id) || readingFace || decorFace;
        let label = false, h = Math.min(top, tall(b.mm || 200) * k), px = (mode === 'row' ? Math.max(big < 1 ? 12.5 : 15, Math.min(21, (b.thick || 20) * Math.max(1, k) * .38) * big) : Math.max(13, Math.min(17, 13 + (top / u - 150) * .04)) * big) * u, lines = 1, w = face && !flat && b.pic ? boundWidth(b, h, u, W) : h * FACE, minW = w;
        if (flat) {
          h = Math.min(top / 3 - 4 * u, (39 + (b.thick || 20) / 3) * u);
          w = span - i * 7 * u;
          if (stack) {
            row.books.push({ id: b.id, x: stack.x + i * 4 * u, w, h, px, face, flat, rise: stack.rise });
            metaByRow.get(row).push({ start: false, gName: '', wideName: 0, minW: w, decor: false, lean: false, stackOffset: i * 4 * u, raw: b });
            stack.rise += h + 2 * u; continue;
          }
        } else if (caseBook && face) {
          h = top; w = b.pic ? boundWidth(b, h, u, W) : h * FACE; minW = w;
        } else if (!face) {
          const sp = measureSpine(b);
          h = sp.h; px = sp.px; lines = sp.lines; label = sp.label; w = sp.w; minW = sp.minW;
        }
        const last = row.books.at(-1); // and a group is at least as wide as its name, or a thin one would seem to belong to its neighbour
        const start = i === 0;
        const lean = caseBook && first && last && !flat && !face && start;
        const gap = !last ? 0 : first ? Math.max(mode === 'faces' ? wide : 0, lean ? Math.max(apart * u, h * .07) : apart * u, named + 1 - x) : face || last.face ? wide : 3 * u;
        if (!noWrap && mode !== 'row' && last && x + gap + Math.max(w, start ? wideName : 0) > W) {
          row = newRow(); rows.push(row); x = 0; named = -Infinity; first = true;
          if (rows.length > stopRows) return false;
        } else x += gap;
        // A group is named once, over its first row; a continuation row reads as one shelf.
        if (start && g.name) { headRow = rows.length - 1; row.names.push({ x, name: g.name }); named = x + wideName + 14 * u; row.wide = Math.max(row.wide || 0, x + wideName); }
        if (!row.books.length && g.name) { row.group = g.name; row.groupRow = headRow; row.continued = !start; }
        if (first) row.runs.push({ x });
        first = false;
        if (flat) stack = { x, rise: h + 2 * u };
        row.books.push({ id: b.id, x, w, h, px, lines, face, flat, label, lean: lean && x > 0, pocket: face && caseBook && w < b.least });
        metaByRow.get(row).push({ start, gName: start ? g.name : '', wideName: start ? wideName : 0, minW, decor: decorFace && !facing.has(b.id), lean: lean && x > 0, stackOffset: 0, raw: b });
        x += w; row.end = row.runs.at(-1).end = x;
        if (mode === 'row' && x > stopWidth) return false;
      }
      return true;
    };
    const restoreSnap = (snap) => {
      rows.length = snap.rowsLen;
      row = rows[snap.rowsLen - 1];
      row.books.length = snap.booksLen;
      metaByRow.get(row).length = snap.booksLen;
      row.names.length = snap.namesLen;
      row.runs.length = snap.runsLen;
      row.end = snap.end;
      row.wide = snap.wide;
      x = snap.x;
      named = snap.named;
    };
    const rescueSingleOrphan = () => {
      if (mode === 'row' || rows.length < 2) return;
      const tail = rows.at(-1), prev = rows.at(-2);
      if (!tail.continued || tail.names.length || tail.books.length !== 1) return;
      const bk = tail.books[0], bm = metaByRow.get(tail)[0];
      if (bk.face || bk.flat) return;
      const prevLen = prev.books.length, prevEnd = prev.end, prevWide = prev.wide;
      const prevNames = prev.names.map((n) => ({ ...n })), prevRuns = prev.runs.map((rn) => ({ ...rn }));
      const prevBooksSnap = prev.books.map((b) => ({ ...b })), prevMetaSnap = metaByRow.get(prev).map((m) => ({ ...m }));
      const gap = prev.books.at(-1)?.face ? wide : 3 * u;
      const nx = (prev.end || 0) + gap;
      prev.books.push({ ...bk, x: nx });
      metaByRow.get(prev).push({ ...bm });
      prev.end = prev.runs.at(-1).end = nx + bk.w;
      const fit = tightenRow(prev, Math.min(W * .14, 150 * u));
      if (fit) {
        rows.pop();
        row = prev;
        x = fit.end;
        named = fit.named;
      } else {
        prev.books.splice(0, prev.books.length, ...prevBooksSnap);
        metaByRow.get(prev).splice(0, metaByRow.get(prev).length, ...prevMetaSnap);
        prev.books.length = prevLen;
        metaByRow.get(prev).length = prevLen;
        prev.names = prevNames;
        prev.runs = prevRuns;
        prev.end = prevEnd;
        prev.wide = prevWide;
      }
    };
    for (const g of sets) {
      // If a named group starts mid-row and wraps onto a second row, first see if the short group fits cleanly
      // on the same row using safe slack (never touching another shelf name). Otherwise start it on its own row
      // so wrapped books never stand beneath another group's heading without a heading of their own.
      const midRow = mode !== 'row' && g.name && row.books.length > 0;
      const snap = midRow ? {
        rowsLen: rows.length,
        booksLen: row.books.length,
        namesLen: row.names.length,
        runsLen: row.runs.length,
        x,
        named,
        end: row.end,
        wide: row.wide,
      } : null;
      const ok = layGroup(g);
      if (snap && rows.length > snap.rowsLen) {
        restoreSnap(snap);
        const flatOk = layGroup(g, true);
        const fit = flatOk && tightenRow(row, Math.min(W * .14, 150 * u));
        if (fit) {
          x = fit.end;
          named = fit.named;
        } else {
          restoreSnap(snap);
          row = newRow();
          rows.push(row);
          x = 0;
          named = -Infinity;
          if (rows.length > stopRows) break;
          if (!layGroup(g)) break;
          rescueSingleOrphan();
        }
      } else if (!ok) {
        break;
      } else {
        rescueSingleOrphan();
      }
    }
    return { mode, rows, rowH, growth, base, width: Math.max(0, ...rows.map((r) => Math.max(r.end || 0, r.wide || 0))) }; // the last name may be wider than its books
  }

  const low = caseH > H && H - (air + 40) * u < 110 * u; // so low a window leaves the books no height in a row: a case has the smaller strip below it
  // A single row with generous spare height sits in the upper-middle of the page rather than pinned to the floor.
  // When a book's details flap opens beside the row, preferRowH holds the shelf line steady so nothing jumps vertically.
  const liftRow = (p, share = .24) => {
    if (!p || p.scrolls || p.rows.length !== 1 || !p.rows[0]?.books?.length) return p;
    const tallest = Math.max(0, ...p.rows[0].books.map((b) => b.h + (b.rise || 0)));
    const need = p.growth + tallest + p.base;
    if (preferRowH > 0) {
      p.rowH = drawn(Math.min(H, Math.max(need, preferRowH)));
      return p;
    }
    const slack = H - need;
    if (slack > 36 * u) p.rowH = drawn(need + slack * share);
    return p;
  };
  // With a handful of books the passage and the covers share a single shelf.
  if (preview != null && books.length <= 6 && !low && H >= 350 * u && W >= 820 * u) {
    const paired = preview && W >= 880 * u, room = W * (paired ? .49 : 1), growth = Math.min(air, 108) * u;
    const high = Math.min(650 * u, H - growth - 40 * u);
    const attempt = (height, mode = 'faces') => {
      const p = lay(mode, H, growth, 40 * u, new Set([chosen]), 1, height), r = p.rows[0];
      if (p.rows.length > 1 || p.width > room || r.books.some(b => b.face && b.w < by.get(b.id).least)) return;
      const shift = (room - r.end) / 2;
      for (const item of [...r.books, ...r.runs]) { item.x += shift; if (item.end) item.end += shift; }
      r.names = r.names.filter(n => [...n.name].length > 1);
      for (const name of r.names) name.x += shift;
      r.end += shift; p.width = W; p.paired = paired;
      return liftRow(p, paired ? .42 : .24);
    };
    for (let h = high; h >= Math.min(high, 278 * u); h -= 18 * u) { const p = attempt(h); if (p) return p; }
    if (books.length > 3) { const p = attempt(Math.min(high, room * .75), 'row'); if (p) return p; }
  }
  if (journal && books.length === 1 && !low) {
    const growth = Math.min(air, 70) * u, high = Math.min((air < 100 ? 620 : 560) * u, H - growth - 40 * u);
    const p = lay('faces', H, growth, 40 * u, undefined, 1, high), r = p.rows[0], b = r.books[0];
    if (b && b.w <= W && b.w >= (books[0].least || 0)) {
      b.x = (W - b.w) / 2; r.end = r.runs[0].end = p.width = W;
      return liftRow(p);
    }
  }
  const baseCap = (air < 100 ? 560 : 420) * u;
  if (books.length <= 6 && !low) {
    const growth = Math.min(air, 120) * u, base = 40 * u;
    const cap = Math.min((air < 100 ? 620 : 540) * u, H - growth - base);
    // Never shrink below baseCap just to force all covers onto one row (that makes small shelves smaller than base
    // and causes a height jump when details open); only grow taller than baseCap when all covers fit cleanly.
    const floor = Math.min(cap, baseCap);
    for (let lim = cap; lim >= floor - 1; lim -= 24 * u) {
      const p = lay('faces', H, growth, base, undefined, 1, Math.max(floor, lim));
      if (p.rows.length === 1 && p.width <= W && p.rows[0].books.every((b) => b.w >= (by.get(b.id).least || 0))) return liftRow(p);
    }
    if (books.some((b) => b.pic)) {
      const baseTop = Math.min(baseCap, H - growth - base);
      for (const f of [0.94, 0.88, 0.82, 0.76]) {
        const q = lay('faces', H, growth, base, undefined, 1, baseTop * f);
        if (q.rows.length === 1 && q.width <= W && q.rows[0].books.every((b) => b.w >= (by.get(b.id).least || 0))) return liftRow(q);
      }
    }
  } // a word in pieces: that book shows its spine
  /** In one row: the books that face you, the ones being read and the most used first, for as long as there is room. */
  const facing = (at, still) => {
    const use = (b) => (b.id === chosen && !still ? 1e9 : 0) + (b.reading ? 1e6 : 0) + (room && !b.least ? 1e4 : 0) + (b.marks || 0) * 10 + (b.times || 0), some = new Set(); let p = at();
    for (const b of [...books].sort((a, c) => use(c) - use(a) || String(c.came || '').localeCompare(String(a.came || '')))) {
      const q = at(new Set([...some, b.id]));
      if (b.least && q.rows.some((r) => r.books.some((x) => x.id === b.id && x.w < b.least))) continue; // a word of it would be in pieces: on its spine its title is whole
      if (q.width > W || q.rows.length > 1) break;
      some.add(b.id); p = q;
    }
    return p;
  };
  const countFaces = (res) => {
    let all = 0, reading = 0;
    for (const r of res.rows) for (const b of r.books) {
      if (!b.face) continue;
      all++;
      if (by.get(b.id)?.reading) reading++;
    }
    return { all, reading };
  };
  const rowCap = (air < 100 ? 580 : 520) * u;
  if (!low) {
    const baseRow = (some, stopWidth = Infinity) => lay('row', H, air * u, 40 * u, some, 1, baseCap, Infinity, stopWidth);
    if (baseRow(undefined, W).width <= W) {
      const baseRes = facing(baseRow, still);
      const baseCount = countFaces(baseRes);
      let bestRes = baseRes;
      // A row may only grow taller while every book being read (and at least as many covers as baseCap) still faces you.
      // When <= 6 books already fell back from all-faces (e.g. narrowed beside open details), keep baseCap so covers do not jump taller.
      if (rowCap > baseCap && books.length > 6) {
        for (let lim = rowCap; lim > baseCap + 12 * u; lim -= 20 * u) {
          const tallRow = (some, stopWidth = Infinity) => lay('row', H, air * u, 40 * u, some, 1, lim, Infinity, stopWidth);
          if (tallRow(undefined, W).width > W) continue;
          const tallRes = facing(tallRow, still);
          const tallCount = countFaces(tallRes);
          if (tallCount.reading >= baseCount.reading && tallCount.all >= baseCount.all) {
            bestRes = tallRes;
            break;
          }
        }
      }
      return liftRow(bestRes);
    }
  }
  if (preferRow && !low) {
    const baseTop = Math.min(baseCap, H - air * u - 40 * u);
    for (const f of [0.92, 0.85, 0.78, 0.72]) {
      const slim = (some, stopWidth = Infinity) => lay('row', H, air * u, 40 * u, some, f, baseTop * f, Infinity, stopWidth);
      const q = slim(undefined, W);
      if (q.width <= W) return liftRow(facing(slim, still));
    }
  }
  if (journal && caseH >= 250 * u && (room || books.length > 150)) {
    const shown = Math.max(1, Math.min(3, Math.floor(caseH / (250 * u)))), h = drawn(caseH / shown);
    const p = lay('case', h, Math.max(38 * u, h * .13), 37 * u);
    const lockShown = preferRowH > 0 && Math.abs(h - preferRowH) <= 24 * u;
    const lockMore = preferRowH > 0 && shown < 3 && Math.abs(drawn(caseH / (shown + 1)) - preferRowH) <= 24 * u;
    // Keep the streaming shelf with facing covers whenever it fills the window (e.g. 40 books By shelf).
    // When a smaller shelf sits in fewer rows than the window holds (leaving half the screen empty, e.g. 12 books beside open details),
    // let those rows grow taller while keeping their facing covers.
    if (!lockShown && !lockMore && books.length <= 150 && p.rows.length < shown) {
      const cap = (air < 100 ? 560 : 480) * u;
      const baseTop = h - Math.max(38 * u, h * .13) - 37 * u;
      for (let k = p.rows.length; k < shown; k++) {
        const hk = drawn(caseH / k), gk = Math.max(38 * u, hk * .13), bk = 37 * u;
        const maxTop = Math.min(cap, hk - gk - bk);
        for (let top = maxTop; top > baseTop + 12 * u; top -= 12 * u) {
          const q = lay('case', hk, hk - bk - top, bk, undefined, 1, top);
          if (q.rows.length <= k) {
            if (q.rows.length === 1) return { ...liftRow(q), over: 0, scrolls: false, shown: 1 };
            return { ...q, over: 0, scrolls: false, shown: k };
          }
        }
      }
    }
    // When a shelf overflows `shown` rows (e.g. 40+ books at 1280x800 where shown=2) and one more row still
    // keeps top >= 145u (preserving every Reading cover face-out) AND keeps every facing cover that shows its
    // whole title in two rows whole in three rows too, prefer the denser 3-row bookcase.
    // While details are open (lockShown / lockMore), keep the pre-flap row count so books never jump vertically.
    if (!lockShown && (lockMore || p.rows.length > shown) && shown < 3 && caseH / (shown + 1) >= 220 * u) {
      const more = shown + 1, hm = drawn(caseH / more), gm = Math.max(38 * u, hm * .13), bm = 37 * u;
      if (hm - gm - bm >= 145 * u) {
        const coverWhole = (bk) => {
          const item = by.get(bk.id);
          if (!item || item.pic) return true;
          if (item.least && bk.w < item.least) return false;
          const room = bk.w - 62 * u, high = bk.h - 110 * u;
          if (room <= 24 * u || high <= 24 * u) return false;
          const px = 16 * u; // strictly above onBoard's 14*u truncation threshold
          const words = wordsOf(item);
          if (words.some((wd) => measure(wd, px) > room * .94)) return false;
          return linesOfWords(words, px, room * .94, measure) * px * 1.15 <= high;
        };
        const wholeInP = new Set();
        for (const r of p.rows) for (const bk of r.books) if (bk.face && !bk.flat && coverWhole(bk)) wholeInP.add(bk.id);
        const pm = lay('case', hm, gm, bm);
        const keepsWhole = pm.rows.every((r) => r.books.every((bk) => {
          if (!bk.face || bk.flat) return true;
          if (coverWhole(bk)) return true;
          return !wholeInP.has(bk.id) && !(by.get(bk.id)?.least && bk.w < by.get(bk.id).least);
        }));
        const visP = p.rows.slice(0, shown).reduce((s, r) => s + r.books.length, 0);
        const visM = pm.rows.slice(0, more).reduce((s, r) => s + r.books.length, 0);
        if (lockMore || (keepsWhole && (pm.rows.length <= more || visM >= visP * 1.25))) {
          // If the books fit in fewer than `more` rows (e.g. 2 rows instead of 3), fill caseH across those rows
          // instead of leaving an empty bottom band on a non-scrolling shelf.
          if (pm.rows.length < more) {
            const k = Math.max(1, pm.rows.length), hk = drawn(caseH / k), bk = 37 * u;
            const minTop = hm - gm - bm, maxTop = Math.min((air < 100 ? 560 : 480) * u, hk - Math.max(38 * u, hk * .13) - bk);
            let filled = null;
            for (let top = maxTop; top >= minTop - 1; top -= 12 * u) {
              const t = Math.max(minTop, top);
              const q = lay('case', hk, hk - bk - t, bk, undefined, 1, t);
              if (q.rows.length <= k) { filled = q; break; }
            }
            if (filled) {
              if (filled.rows.length === 1) return { ...liftRow(filled), over: 0, scrolls: false, shown: 1 };
              return { ...filled, over: 0, scrolls: false, shown: k };
            }
          }
          return { ...pm, over: 0, scrolls: pm.rows.length > more, shown: more };
        }
      }
    }
    return { ...p, over: 0, scrolls: p.rows.length > shown, shown };
  }
  const over = 20 * u; // the plants of the first row need air above them
  // Two to four rows fill the window: in as few as will do, with the books as tall as they can be. What is left over goes to the plants.
  let best = null, p;
  for (const n of [2, 3, 4]) {
    const h = (caseH - over) / n, base = 30 * u, low = (n === 2 ? 150 : 112) * u;
    const padTop = air < 100 ? (n === 2 ? 36 : 24) : (n === 2 ? 58 : 30);
    const high = h - base - padTop * u;
    if (high < low) break;
    const at = (top, big, stopRows = Infinity) => lay('case', h, h - base - top, base, undefined, big, undefined, stopRows);
    if (at(low, 1, n + 2).rows.length > n + 2 && at(high, 1, n + 1).rows.length > n + 1) continue; // taller spines can wrap onto fewer lines and save shelf breaks
    for (let top = high; top >= low; top -= 6 * u) {
      p = at(top, 1, n); if (p.rows.length > n) continue;
      // Books that will not grow taller may be thicker, with larger titles.
      let big = 1; if (air < 100) for (const b of [1.1, 1.2, 1.3, 1.4, 1.5]) { const q = at(top, b, n); if (q.rows.length > n) break; p = q; big = b; }
      if (!best || top * big > best.size * 1.06) best = { size: top * big, p };
      break;
    }
    if (best && air >= 100) break;
  }
  if (!best) {
    // Before forcing a shelf that nearly fits to scroll, allow a gentle spine slimming on 3–4 rows.
    for (const n of [3, 4]) {
      const h = (caseH - over) / n, base = 30 * u, low = 112 * u;
      const padTop = air < 100 ? 24 : 30, high = h - base - padTop * u;
      if (high < low) break;
      for (const f of [0.94, 0.88]) {
        const q = lay('case', h, h - base - low, base, undefined, f, undefined, n);
        if (q.rows.length <= n) { best = { size: low * f, p: q }; break; }
      }
      if (best) break;
    }
  }
  if (best) {
    // If a flat stack compressed a small shelf onto a single case row, let that row grow tall instead of sitting in a thin top strip.
    if (best.p.rows.length === 1 && caseH > best.p.rowH + 80 * u) {
      const growH = caseH - over, padTop = (air < 100 ? 44 : 72) * u, base = 30 * u;
      const cap = Math.min((air < 100 ? 580 : 500) * u, growH - padTop - base);
      for (let top = cap; top > best.p.rowH - best.p.growth - best.p.base + 12 * u; top -= 18 * u) {
        const taller = lay('case', growH, growH - base - top, base, undefined, 1, top, 1);
        if (taller.rows.length === 1) return { ...liftRow(taller), over };
      }
    }
    return { ...best.p, over };
  }
  const base = 30 * u, shut = (n, some) => { const h = drawn(caseH / n); return lay('case', h, Math.max(16 * u, Math.min(26 * u + over / n, h - base - 120 * u)), base, some); }; // in a low window the air above the books gives way before the books do
  let whole = Math.max(1, Math.floor((caseH - over) / (158 * u))); p = shut(whole); // as many rows as go whole into the window, or as few as hold the books
  while (low && whole > 1 && p.rows.length < whole) { const q = shut(whole - 1); if (q.rows.length > whole - 1) break; p = q; whole--; }
  if (low && p.rows.length === 1) p = facing((some) => shut(1, some), true); // choosing one moves nothing in a case
  return { ...p, over: 0, scrolls: p.rows.length > whole, shown: whole };
}

/** Where a shelf that scrolls has to stand so that row i is seen, with every row in the window whole; null when it stands
    so already. s: where it stands, first: row i goes to the top. p.shown: how many rows go into the window. A window is
    whole pixels high and a row is not: at the end the browser stops up to two of them short of the last row's place. */
export function standAt(p, i, s, first) {
  const at = (m) => (m > 0 ? p.over + m * p.rowH : 0), top = at(i), low = at(i - p.shown + 1);
  return !first && s <= top + 1 && s >= low - 2 ? null : first || s > top ? top : low;
}

/** The width of the longest unbreakable unit of a title. */
export const longest = (title, width) => {
  const parts = breakableParts(title);
  return parts.length ? Math.max(...parts.map((p) => width(p.text))) : 0;
};

/** Whether a book is seen in a shelf that stands there. */
export const seenAt = (p, id, s) => { const i = p.rows.findIndex((r) => r.books.some((b) => b.id === id)); return !p.scrolls || i < 0 || standAt(p, i, s) == null; };

/** A shelf laid out anew, for a window of another size or for other books, stands on a whole row again: the one whose first book
    stood at the top before. was: the plan it had, s: where it stood in it. */
export function standAgain(p, was, s) {
  const id = was ? topOf(was, s) : left, i = p.scrolls && id ? p.rows.findIndex((r) => r.books.some((b) => b.id === id)) : 0;
  return i > 0 ? p.over + i * p.rowH : 0;
}
/** The first book of the row that stands at the top, in a shelf that scrolls and has been moved. */
const topOf = (p, s) => (p.scrolls && s >= 2 ? p.rows[Math.min(p.rows.length - 1, Math.max(0, Math.round((s - p.over) / p.rowH)))].books[0]?.id : null);
let left = null;
/** You leave this shelf: it stands the same when you come back. Without one that is forgotten, for books in another order; one that
    was not laid out yet has nothing newer to say. */
export const leaveShelf = (el) => {
  if (el) {
    if (el.dataset.mode) {
      const at = el._rows?.();
      left = at ? topOf(at.p, el.scrollTop) : null;
    }
    el._rest?.abort();
    el._rest = null;
    el._leave?.();
    el._leave = null;
    return;
  }
  left = null;
};
/** Whether you had moved a shelf on from the chosen book, so that it is not seen. */
export const movedOn = (el, id) => { const at = el._rows?.(); return !!at && !seenAt(at.p, id, el.scrollTop); };

/** Let go between two rows, a shelf that scrolls glides on to the next whole one, the way you were going. (The browser's own
    snapping pulls a single notch of the wheel back, and its own gliding swallows the next one.) plan(): how the books lie now.
    The page hears of a notch before the shelf has moved by it. Where the page is busy the glide went on in between, and wrote
    over that notch. So where the wheel asks it to go is reckoned here, and that is where it comes to rest. Returns what holds
    it still, for whoever has just moved the shelf otherwise. */
export function restOnRows(el, plan) {
  let was = el.scrollTop, down = true, wait = 0, frame = 0, goal = null, lay = null, glides = false, ended = -1e4, bound = 0; el._rest?.abort(); el._rest = new AbortController(); // goal: where the wheel asks it to go, until it rests; lay: how the books lay then; bound: where a glide is going
  const on = (kind, fn) => el.addEventListener(kind, fn, { passive: true, signal: el._rest.signal }), still = () => { clearTimeout(wait); cancelAnimationFrame(frame); glides = false; };
  el._rest.signal.addEventListener('abort', still, { once: true });
  const later = (ms, fn = rest) => { clearTimeout(wait); wait = setTimeout(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => fn()); }, ms); }; // by the next frame the shelf has moved by what the page has heard of
  const short = () => goal !== null && (down ? goal - el.scrollTop : el.scrollTop - goal) > 2; // short: it is not yet where the wheel asked it to go
  const hold = () => { still(); goal = null; was = el.scrollTop; };
  on('wheel', (e) => {
    if (!e.deltaY || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    // A notch that comes while it glides goes a row beyond where that glide was going: by its own 100 px it might not pass it.
    const broke = glides && Math.abs(e.deltaY) >= 50 && e.deltaY > 0 === down;
    still(); const p = plan(); if (goal === null || lay !== p) { goal = was; lay = p; }
    goal += e.deltaY; if (broke) goal = down ? Math.max(goal, bound + 4) : Math.min(goal, bound - 4); // 4: more than the pixel the browser rounds by
    goal = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, goal)); down = e.deltaY > 0; later(160); // if it does not move at all
  });
  on('pointerdown', hold); on('pointerup', () => later(80)); // held still under the hand, and on its way again when you let go
  on('scroll', () => {
    if (glides) return;
    if (goal === null) { const s = el.scrollTop; if (s !== was) down = s > was; was = s; }
    if (performance.now() - ended < 60) later(80); else if (goal !== null) later(160, () => { if (short()) rest(); }); else clearTimeout(wait); // after a key the browser says once more that it moves, when it has said that it stands
  });
  on('scrollend', () => { if (glides) return; ended = performance.now(); later(80); }); // a trackpad stops many times on its way
  function rest() {
    const p = plan(), s = el.scrollTop, end = el.scrollHeight - el.clientHeight, from = lay === p && short() ? goal : s; goal = null; was = s;
    if (!p?.scrolls || !el.isConnected) return;
    const at = (from - p.over) / p.rowH, near = Math.round(at), whole = near > 0 && Math.abs(at - near) * p.rowH < 2, m = whole ? near : down ? Math.max(1, Math.ceil(at)) : Math.floor(at); // the browser rounds: a pixel is no way
    const to = from < 2 || from > end - 2 ? from : Math.min(end, m > 0 ? p.over + m * p.rowH : 0), t0 = performance.now(), ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 240; if (Math.abs(to - s) < 2) return;
    bound = to;
    const step = () => { const k = ms ? Math.min(1, (performance.now() - t0) / ms) : 1; el.scrollTop = k < 1 ? s + (to - s) * (1 - (1 - k) ** 3) : to; was = el.scrollTop; glides = k < 1; if (glides) frame = requestAnimationFrame(step); };
    cancelAnimationFrame(frame); step();
  }
  return hold;
}

/** The book straight above (by = -1) or below (by = 1) this one, or null.
    Passing `atX` keeps the walker's column across rows of unequal widths or lengths. */
export function beside(p, id, by, atX = null) {
  const at = p.rows.findIndex((r) => r.books.some((b) => b.id === id)), to = p.rows[at + by];
  if (at < 0 || !to) return null;
  const b = p.rows[at].books.find((x) => x.id === id), mid = atX ?? (b.x + b.w / 2);
  return to.books.reduce((best, x) => (Math.abs(x.x + x.w / 2 - mid) < Math.abs(best.x + best.w / 2 - mid) ? x : best)).id;
}

/** Keeps a sticky horizontal column while stepping Up/Down across shelves of varying widths or lengths,
    so Down then Up returns to the book you came from. Any other selection or layout change resets it. */
export function verticalWalker(getPlan) {
  let col = null;
  const midOf = (p, id) => {
    for (const r of p.rows) {
      const b = r.books.find((x) => x.id === id);
      if (b) return b.x + b.w / 2;
    }
    return null;
  };
  return {
    step(id, by) {
      const p = getPlan();
      if (!p) return null;
      const x = col && col.plan === p && col.id === id ? col.x : midOf(p, id);
      if (x == null) return null;
      const next = beside(p, id, by, x);
      col = { id: next || id, x, plan: p };
      return next;
    },
    sync(selected) {
      if (col && (col.plan !== getPlan() || col.id !== selected)) col = null;
    },
    clear() { col = null; },
  };
}

/** Books in equal cells, for a theme that shows each as a plate rather than on a shelf: as large as the room allows, and
    in a grid that scrolls when they would be smaller than they can be read. In units: least and most, a cell's width; tall(w),
    its height, which may grow so many times when there is room; good(w, h), how good a cell is when wider is not simply
    better; across and down, the gaps; head, the room above a row; middle, whether a single row that is not full stands in the middle. The same shape as plan() returns, and roomy when the cells are so large
    that the chosen book may have its full strip below. partsOf(name) says what of a name stays together (see linesIn): one that
    would run over the next name, or over the edge, stands in two lines or three, and what is longer still is cut. */
export function layGrid({ books, groups, W, H, caseH = H, u, least, most, tall, grow = 1, good, across = 20, down = 20, head = 0, middle = true, partsOf = () => [], preferCols = 0, preferRowH = 0, preferCellW = 0, preferCellH = 0 }) {
  const known = new Set(books.map((b) => b.id)), sets = groups.map((g) => ({ name: g.name, ids: g.ids.filter((id) => known.has(id)) })).filter((g) => g.ids.length);
  let n = 0; for (const g of sets) n += g.ids.length;
  const gy = down * u, over = 10 * u, gx = across * u, named = sets.length > 1, line = 20 * u;
  // A named group that starts mid-row and would wrap onto the next row starts on its own new row instead,
  // so books from one shelf (e.g. Waiting) never stand straight under another shelf's heading (e.g. Reading).
  const slotCache = new Map();
  const slotsOf = (c) => {
    let res = slotCache.get(c);
    if (res) return res;
    const starts = [];
    const rowLens = [];
    const rowCont = [];
    let i = 0;
    for (const g of sets) {
      const col = i % c;
      if (named && col > 0 && g.name && col + g.ids.length > c) i += c - col;
      starts.push(i);
      for (let k = 0; k < g.ids.length; k++) {
        const r = Math.floor(i / c);
        if (rowLens[r] == null) { rowLens[r] = 0; rowCont[r] = k > 0; }
        rowLens[r]++;
        i++;
      }
    }
    let orphans = 0;
    for (let r = 0; r < rowLens.length; r++) {
      if (rowCont[r] && rowLens[r] === 1) orphans++;
    }
    res = { starts, total: i, count: Math.max(1, Math.ceil(i / c)), rowLens, orphans };
    slotCache.set(c, res);
    return res;
  };
  // What is left over goes between the columns, up to a limit.
  const pitch = (c, w) => w + (slotsOf(c).count > 1 && c > 1 ? Math.max(gx, Math.min(w * .7, (W - c * w) / (c - 1))) : gx);
  // A name has the width up to the next one in its row, or up to the edge and a little of the margin.
  const wide = (j, c, w) => { const starts = slotsOf(c).starts, s = starts[j], next = starts[j + 1]; return next < s - s % c + c ? (next - s) * pitch(c, w) - 12 * u : W - (s % c) * pitch(c, w) + 10 * u; };
  const lines = (name, room) => (name ? linesIn(partsOf(name), room - .5) : 1); // half a pixel: letters stand a hair apart on another line
  const linesOver = (c, w) => Math.min(3, Math.max(1, ...sets.map((g, j) => lines(g.name, wide(j, c, w)))));
  const topMin = head * u + (named ? 4 * u + line : 0);
  const top = (c, w) => head * u + (named ? 4 * u + line * linesOver(c, w) : 0);
  let foot = 0; const under = (c) => (slotsOf(c).count <= 1 ? 14 * u : foot); // a row alone does not stand on the line below it
  const fits = (c, w, room) => {
    const count = slotsOf(c).count, th = tall(w / u) * u, avail = room - under(c);
    if (count * (topMin + th + gy) - gy > avail) return false;
    return count * (top(c, w) + th + gy) - gy <= avail;
  };
  const high = (c, w, room) => Math.min(tall(w / u) * grow * u, (room - under(c) + gy) / slotsOf(c).count - gy - top(c, w));
  const tallLeast = tall(least) * u;
  function best(room, minScale = 1) {
    let at = { w: 0, c: 1, worth: 0, orphans: Infinity, count: Infinity };
    const minW = least * minScale * u, tallMin = tall(least * minScale) * u;
    for (let c = 1; c <= Math.max(1, n); c++) {
      let w = Math.min(most * u, (W - gx * (c - 1)) / c);
      if (w < minW && c > 1) break;
      const sl = slotsOf(c);
      if (sl.count * (topMin + Math.min(tallLeast, tallMin, tall(w / u) * u) + gy) - gy > room - under(c)) continue;
      while (w >= minW && !fits(c, w, room)) w -= 2 * u;
      if (w < minW) continue;
      const worth = good ? good(w / u, high(c, w, room) / u) * u : w;
      const better = worth > at.worth * 1.05
        || (worth >= at.worth * .99 && sl.count < at.count)
        || (named && sl.orphans < at.orphans && worth >= at.worth * .94);
      if (better) at = { w, c, worth, orphans: sl.orphans, count: sl.count }; // a column more when it makes them larger, takes fewer rows, or removes an orphan row
    }
    return at;
  }
  let room = H - over, at = best(room); const roomy = at.w >= least * 1.3 * u;
  if (!roomy) at = best(room = caseH - over);
  if (!at.w) at = best(room, .90);
  if (at.w && slotsOf(at.c).count > 1) { foot = 14 * u; const clear = best(room, at.w < least * u ? .90 : 1); if (clear.w) at = clear; else foot = 0; } // nor does the last of several, while there is room
  const worthOf = (w, h) => (good ? good(w / u, h / u) * u : w);
  let lockedCols = false, keptH = 0, keptWhole = 0, keptScrolls = false;
  if (preferCellW > 0 && preferCellH > 0 && n > 0) {
    const targetWorth = worthOf(preferCellW, preferCellH);
    const minWorth = targetWorth * 0.85;
    const targetRoom = caseH - over;

    // Keep the same column count only when covers still stay >= 85% of their pre-flap size (never growing past preferCellW/H).
    if (preferCols > 0 && preferCols <= n) {
      const minLocked = least * .92 * u;
      let pw = Math.min(most * u, preferCellW, (W - gx * (preferCols - 1)) / preferCols);
      if (pw >= minLocked) {
        const savedFoot = foot;
        foot = slotsOf(preferCols).count > 1 ? 14 * u : 0;
        let fitsLocked = false;
        while (pw >= minLocked) {
          if (fits(preferCols, pw, targetRoom)) { fitsLocked = true; break; }
          pw -= 2 * u;
        }
        if (!fitsLocked && foot) {
          foot = 0;
          pw = Math.min(most * u, preferCellW, (W - gx * (preferCols - 1)) / preferCols);
          while (pw >= minLocked) {
            if (fits(preferCols, pw, targetRoom)) { fitsLocked = true; break; }
            pw -= 2 * u;
          }
        }
        if (fitsLocked) {
          const ph = Math.min(preferCellH, grow === 1 ? tall(pw / u) * u : high(preferCols, pw, targetRoom));
          if (worthOf(pw, ph) >= minWorth) {
            at = { w: pw, c: preferCols, worth: worthOf(pw, ph) };
            room = targetRoom;
            keptH = ph;
            lockedCols = true;
          } else {
            foot = savedFoot;
          }
        } else {
          foot = savedFoot;
        }
      }
    }

    // Otherwise prefer fewer columns over changing cover size (never shrinking below 85% or growing past pre-flap size);
    // never fall to a single column where there were two or more as long as two columns keep covers >= 60%.
    const curH = at.w ? (grow === 1 ? tall(at.w / u) * u : high(at.c, at.w, room)) : 0;
    const curWorth = at.w ? worthOf(at.w, curH) : 0;
    const drifted = !at.w || curWorth < minWorth || at.w > preferCellW * 1.02 || curH > preferCellH * 1.02;
    if (!lockedCols && (drifted || (preferCols >= 2 && at.c < 2))) {
      const maxCols = Math.min(n, preferCols > 0 ? preferCols : n);
      const tryPick = (minCols, ratio, minCellFactor = 1) => {
        const floorWorth = targetWorth * ratio;
        for (let c = maxCols; c >= minCols; c--) {
          const w = Math.min(most * u, preferCellW, (W - gx * (c - 1)) / c);
          if (w < least * minCellFactor * u && c > 1) continue;
          const airC = top(c, w);
          const hMax = Math.min(tall(w / u) * grow * u, preferCellH);
          if (worthOf(w, hMax) < floorWorth && c > 1) continue;
          const countC = slotsOf(c).count;
          const needRow = airC + hMax + gy;
          const availNoScroll = targetRoom - (countC > 1 ? 14 * u : 0);
          if (countC * needRow - gy <= availNoScroll) {
            return { c, w, h: hMax, whole: 0, scrolls: false, worth: worthOf(w, hMax) };
          }
          const kFloor = Math.max(1, Math.floor(caseH / needRow));
          let bestK = 0, bestH = 0, bestSlack = Infinity;
          for (const k of [kFloor + 1, kFloor]) {
            if (k < 1 || k > countC) continue;
            const slotH = caseH / k;
            const hForK = Math.min(hMax, slotH - airC - gy);
            if (hForK <= 0) continue;
            if (worthOf(w, hForK) < floorWorth && (bestK > 0 || c > 1)) continue;
            const slack = slotH - (airC + hForK + gy);
            if (slack < bestSlack) { bestSlack = slack; bestK = k; bestH = hForK; }
          }
          if (bestK > 0 && (worthOf(w, bestH) >= floorWorth || c === 1)) {
            return { c, w, h: bestH, whole: bestK, scrolls: countC > bestK, worth: worthOf(w, bestH) };
          }
        }
        return null;
      };
      const picked = tryPick(preferCols >= 2 ? 2 : 1, 0.85, 1)
        || (preferCols >= 2 ? tryPick(2, 0.60, 0.84) : null)
        || tryPick(1, 0, 1);
      if (picked) {
        at = { c: picked.c, w: picked.w, worth: picked.worth };
        room = targetRoom;
        keptH = picked.h;
        keptWhole = picked.whole;
        keptScrolls = picked.scrolls;
      }
    }
  }
  const tight = !at.w;
  let whole = keptWhole; // how many rows go into the window when not all do
  if (tight) {
    // As many columns as can be read, or a few less with larger cells, whichever lets the rows in the window be whole with the
    // least between them. When shelves are grouped, also reward filling the first screen and avoiding single-book orphan rows.
    const c0 = Math.max(1, Math.floor((W + gx) / (least * u + gx))), cell = (c) => (W - gx * (c - 1)) / c; let found = Infinity;
    at = { c: c0, w: cell(c0) };
    const hiC = Math.min(Math.max(1, n), Math.max(c0 + 1, Math.ceil(c0 * 1.15)));
    const loC = Math.max(1, Math.floor(c0 * .7));
    for (let c = hiC; c >= loC; c--) {
      if (cell(c) < least * .94 * u && c > c0) continue;
      if (cell(c) > least * 1.18 * u && c < c0) continue;
      const row = top(c, cell(c)) + tall(cell(c) / u) * u, k = Math.floor(caseH / (row + Math.max(gy * .5, over))); if (!k) continue; // the gap under a row holds the room above the first
      let cost;
      if (named) {
        const sl = slotsOf(c);
        const vis = sl.rowLens.slice(0, k).reduce((s, v) => s + v, 0);
        const fill = n / Math.max(1, sl.count * c);
        cost = Math.abs(caseH / k - row - gy) / u * .6 - vis * 4.5 - fill * 35 + sl.orphans * 12 + Math.max(0, c0 - c) * 8 + Math.max(0, 1 - cell(c) / (least * u)) * 220;
      } else {
        cost = Math.abs(caseH / k - row - gy) / u + Math.max(0, c0 - c) * 5 + Math.max(0, 1 - cell(c) / (least * u)) * 500;
      }
      if (cost < found) { found = cost; at = { c, w: cell(c) }; whole = k; }
    }
  }
  const slots = slotsOf(at.c);
  const count = slots.count, rows = [], air = top(at.c, at.w), deep = named ? linesOver(at.c, at.w) : 1;
  const baseH = tall(at.w / u) * u;
  const rowAvailH = whole ? Math.max(0, caseH / whole - air - gy) : 0;
  const h = keptH || (
    tight
      ? (grow > 1 && rowAvailH > baseH ? Math.min(baseH * grow, rowAvailH) : baseH)
      : (grow === 1 ? baseH : high(at.c, at.w, room))
  );
  const maxRowH = (room - (count > 1 ? foot : 0) + gy) / count;
  const rowH = drawn(
    whole ? (keptH ? Math.min(caseH / whole, air + h * 1.25 + gy) : caseH / whole)
    : tight ? air + h + gy
    : lockedCols && preferRowH > 0 ? Math.min(maxRowH, Math.min(air + h * 1.14 + gy, Math.max(air + h + gy, preferRowH)))
    : Math.min(air + h * 1.14 + gy, maxRowH)
  );
  sets.forEach((g, j) => {
    let headRow = 0;
    let i = slots.starts[j];
    g.ids.forEach((id, k) => {
      const x = (i % at.c) * pitch(at.c, at.w);
      if (i % at.c === 0) rows.push({ books: [], names: [], runs: [], end: 0, group: '', groupRow: 0, continued: false });
      const r = rows.at(-1);
      if (k === 0 && g.name) { headRow = rows.length - 1; const w = wide(j, at.c, at.w), all = lines(g.name, w), own = Math.min(3, all); r.names.push({ x, name: g.name, y: (deep - own) * line, w: own > 1 ? w - .5 : 0, cut: all > 3 }); } // all of them end just above their books
      if (i % at.c === 0 && g.name) { r.group = g.name; r.groupRow = headRow; r.continued = k > 0; }
      if (k === 0 || i % at.c === 0) r.runs.push({ x });
      r.books.push({ id, x, w: at.w, h, px: 0, lines: 1, face: false });
      r.end = r.runs.at(-1).end = x + at.w; i++;
    });
  });
  if (middle && rows.length === 1 && sets.length < 2) { const by = (W - rows[0].end) / 2; for (const list of [rows[0].books, rows[0].runs]) for (const o of list) { o.x += by; if (o.end) o.end += by; } rows[0].end += by; }
  const base = rowH - air - h;
  const shown = whole ? Math.max(1, Math.floor((caseH + 2) / rowH)) : 1;
  const scrolls = (tight || keptScrolls) && (rows.length > shown || rows.length * rowH + over > caseH + 1);
  return { mode: 'case', rows, rowH, growth: air, base, nameY: 0, width: W, over, roomy, scrolls, shown };
}
