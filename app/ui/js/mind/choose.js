/* Choosing on the page of a note as in one text: from the paragraph you write in on into the next, by keyboard or with
   the mouse, or all of it. The page stays drawn; what you take out, cut, copy or write over is its Markdown, to the letter. */
import { isMac } from '../commands.js';
import { carry, endsOf, plain, withEnds } from './line-ends.js';
import { linksByName } from './markdown.js';
import { mergeText } from './merge.js';
import { lettersIn, lettersOf } from './places.js';

const LEAD = /^\s*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[.\]\s+)?|#{1,6}\s+|(?:>\s?)+)?/,
  HIDDEN_COMMENT = /(?:%%[\s\S]*?%%|<!--[\s\S]*?-->)/,
  STEPS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'backward', ArrowDown: 'forward', Home: 'backward', End: 'forward', PageUp: 'backward', PageDown: 'forward' };

/**
 * Restores a removed piece back into `nowRaw` using a three-way merge (`after` -> `now` + `after` -> `before`),
 * keeping any edits made since (whether typed here or written on disk). If the merge cannot place it cleanly,
 * places the removed piece beside its old neighbour paragraph — never returning nothing and never discarding later edits.
 */
export function restoreRemoval(rec, nowRaw) {
  if (nowRaw === rec.after) return rec.before;
  const merged = mergeText(rec.after, nowRaw, rec.before, { wordLevel: true });
  if (merged && merged.text != null) return merged.text;

  const sign = nowRaw.startsWith('\uFEFF') ? '\uFEFF' : rec.before.startsWith('\uFEFF') ? '\uFEFF' : '';
  const nowPlain = plain(nowRaw).replace(/^\uFEFF/, '');
  const piece = plain(rec.removed || '').replace(/^\uFEFF/, '');
  if (!piece) return nowRaw;
  const blockLike = Boolean(rec.whole || piece.includes('\n'));
  let nextPlain;

  const beforeIdx = rec.anchorBefore ? nowPlain.indexOf(rec.anchorBefore) : -1;
  const afterIdx = beforeIdx < 0 && rec.anchorAfter ? nowPlain.indexOf(rec.anchorAfter) : -1;
  if (beforeIdx >= 0) {
    let end = nowPlain.indexOf('\n\n', beforeIdx + rec.anchorBefore.length);
    if (end < 0) end = nowPlain.length;
    const head = nowPlain.slice(0, end), tail = nowPlain.slice(end);
    const sep = blockLike ? '\n\n' : head && !/\s$/.test(head) && !/^\s/.test(piece) ? ' ' : '';
    nextPlain = head + sep + piece + tail;
  } else if (afterIdx >= 0) {
    let start = nowPlain.lastIndexOf('\n\n', afterIdx);
    start = start < 0 ? 0 : start + 2;
    const head = nowPlain.slice(0, start), tail = nowPlain.slice(start);
    const sep = blockLike ? '\n\n' : tail && !/\s$/.test(piece) && !/^\s/.test(tail) ? ' ' : '';
    nextPlain = head + piece + sep + tail;
  } else if (!nowPlain.trim()) {
    nextPlain = piece;
  } else {
    const trimmed = nowPlain.replace(/\n+$/, '');
    const trailing = nowPlain.slice(trimmed.length);
    nextPlain = trimmed + '\n\n' + piece + trailing;
  }
  const fullPlain = sign + nextPlain;
  return withEnds(fullPlain, carry(endsOf(nowRaw), plain(nowRaw), fullPlain));
}

/* page: { el, src, blocks, open, close, replace, write, paint, moved, onEdgeLine } of sheet.js */
export function chooser(page) {
  const { el } = page,
    known = new WeakMap(); // the letters of a block, while it reads the same
  /* What stands above the page (its properties) is not chosen with the words. */
  const first = () => (page.blocks[0]?.kind === 'front' ? 1 : 0),
    top = () => Math.min(first(), page.blocks.length - 1); // a note can be nothing but properties
  let writing = false; // you came here from writing, so letters are written and are not keys

  function maps(i) {
    const d = el.children[i],
      b = page.blocks[i];
    if (!known.get(d)?.D.runs.every(r => d.contains(r.node))) {
      // or a diagram, an embedded note has been drawn in it since
      const src = page.src.slice(page.moved(b.start), page.moved(b.start) + b.end - b.start),
        L = lettersOf({ ...b, start: 0, end: src.length }, src, linksByName(page.src)),
        D = lettersIn(d);
      known.set(d, { L: L && L.text === D.text ? L : null, D });
    }
    return known.get(d);
  }

  // ---------- from the page to the source ----------
  /** How many letters of a block stand before a place on the page, how many spaces are between, and past which line end. */
  function count(D, node, offset) {
    const here = document.createRange();
    here.setStart(node, offset);
    here.collapse(true);
    let n = 0;
    for (const r of D.runs) {
      if (r.node.nodeType === 1 && r.node.contains(node)) {
        // a formula, an embedded note: before it, after it, or in the middle of it
        const all = document.createRange(),
          upTo = document.createRange();
        all.selectNodeContents(r.node);
        upTo.setStart(r.node, 0);
        upTo.setEnd(node, offset);
        const [a, z] = [upTo, all].map(x => x.toString().trim().length);
        if (a && a < z) return { n: r.n, within: true };
        n = r.n + (a || (node === r.node && offset) ? 1 : 0);
        break;
      }
      if (r.node === node) {
        n = r.n + r.at.filter(x => x < offset).length;
        break;
      }
      const text = r.node.nodeType === 3,
        up = text ? r.node : r.node.parentNode,
        after = text ? r.node.length : [...up.childNodes].indexOf(r.node) + 1;
      if (here.comparePoint(up, after) > 0) break;
      n = r.n + r.at.length;
    }
    const run = k => D.runs.findLast(r => r.n <= k),
      p = n ? run(n - 1) : null,
      q = n < D.text.length ? run(n) : null;
    let spaces = 0;
    if (p && p.node.nodeType === 3) {
      const gap = document.createRange();
      gap.setStart(p.node, p.at[n - 1 - p.n] + 1);
      gap.setEnd(node, offset);
      spaces = gap.toString().length;
    }
    return { n, spaces, next: !!q && q !== p && (q.node === node || (node.nodeType === 1 && node.contains(q.node) && !(p && node.contains(p.node)))) };
  }
  /** A place on the page → { i: its block, L, first: before its first letter, next: at the beginning of a line, from, to: in the source }. */
  function placeOf(node, offset, asEnd) {
    const last = page.blocks.length - 1;
    let past = asEnd && node === el && offset > 0; // up to a block and all of it
    if (node === el) (node = el.children[Math.min(past ? offset - 1 : offset, el.children.length - 1)]), (offset = 0);
    let d = node;
    while (d.parentNode !== el) d = d.parentNode;
    let i = [...el.children].indexOf(d);
    if (i > last) (past = true), (i = last);
    const b = page.blocks[i],
      at = page.moved(b.start),
      { L, D } = maps(i);
    if (past) return { i, L, from: at + b.end - b.start, to: at + b.end - b.start, last: true, at };
    const { n, spaces, next, within } = count(D, node, offset);
    if (!L) return { i, L, first: n === 0 && !within, from: at, to: at, at };
    if (within) return { i, L, from: at + L.from[n], to: at + L.to[n], at };
    if (!n) return { i, L, first: true, from: at + L.from[0], to: at + L.from[0], at };
    if (n === L.text.length) {
      const end = L.to[n - 1],
        rest = /^[^\S\n]*/.exec(page.src.slice(at + end, at + b.end - b.start))[0].length;
      return { i, L, last: true, from: at + end + Math.min(spaces, rest), to: at + end + Math.min(spaces, rest), at };
    }
    if (L.from[n] === L.from[n - 1] && L.to[n] === L.to[n - 1]) return { i, L, from: at + L.from[n], to: at + L.to[n], at }; // inside something that goes whole
    const a = L.to[n - 1],
      gap = page.src.slice(at + a, at + L.from[n]);
    if (next && gap.includes('\n')) return { i, L, next: true, from: at + L.from[n], to: at + L.from[n], at };
    const k = at + a + Math.min(spaces, /^[^\S\n]*/.exec(gap)[0].length);
    return { i, L, from: k, to: k, at };
  }

  // ---------- what is chosen ----------
  const inside = () => {
    const s = getSelection();
    return !page.open && s.rangeCount && !s.isCollapsed && page.blocks.length && el.contains(s.anchorNode) && el.contains(s.focusNode) ? s.getRangeAt(0) : null;
  };
  /** → { from, to: the stretch of the source, words: its beginning without the sign of its line, a, z: its first and last block,
      shut, begin: the signs to close where it begins and to begin again where it ends }, or null. */
  function ends(r) {
    let a = placeOf(r.startContainer, r.startOffset);
    let z = placeOf(r.endContainer, r.endOffset, true);
    if (z.i > a.i && a.i < first()) a = { ...placeOf(el, first()), moved: true };
    if (z.i > a.i && z.first && (a.first || a.next || !a.L)) z = placeOf(el, z.i, true); // up to the beginning of the next one
    const across = z.i > a.i;
    return { a, z, across, whole: p => !p.L || (p.L.shut && across) };
  }
  /** Whether a choice takes in every letter of a block. */
  function holds(r, d) {
    const [before, after] = [document.createRange(), document.createRange()];
    before.selectNodeContents(d);
    after.selectNodeContents(d);
    if (r.comparePoint(d, 0) < 0) before.setEnd(r.startContainer, r.startOffset);
    else before.collapse(true);
    if (r.comparePoint(d, d.childNodes.length) > 0) after.setStart(r.endContainer, r.endOffset);
    else after.collapse(false);
    return !(before.toString() + after.toString()).trim();
  }
  function chosen() {
    const r = inside();
    if (!r) return null;
    const { a, z, across, whole } = ends(r),
      start = p => page.moved(page.blocks[p.i].start),
      end = p => start(p) + page.blocks[p.i].end - page.blocks[p.i].start;
    if (!across && !a.L) {
      if (a.i < first() || !holds(r, el.children[a.i])) return null; // part of a table, a formula: the browser's own
      return { from: start(a), to: end(a), words: start(a), bare: end(a), a: a.i, z: a.i, all: true, cut: [], into: [], next: [] };
    }
    const hasHiddenTail = !whole(z) && HIDDEN_COMMENT.test(page.src.slice(z.to, end(z)));
    let from = whole(a) ? start(a) : a.from,
      to = whole(z) || (z.last && (across || !a.last) && !hasHiddenTail) ? end(z) : z.to; // behind the last word stands only space, and what is not seen stays
    // What is left of a heading keeps the line under it.
    const under = z.last && !(a.last && !across) && z.L?.under;
    if (under && z.L.to.at(-1) <= under.to && from > start(z) + z.L.from.find(x => x >= under.from)) to = start(z) + under.to;
    if (!across && a.L.shut) {
      // Words of a program: all of it goes with its fence, a part of it stays between.
      if (a.first && z.last) from = start(a);
      else to = Math.min(to, a.at + a.L.to.at(-1));
    }
    const marks = [a, ...(across ? [z] : [])].flatMap(p => (whole(p) ? [] : p.L.marks.map(m => ({ ...m, from: m.from + p.at, to: m.to + p.at, a: m.a + p.at, b: m.b + p.at }))));
    for (let again = true; again;) {
      again = false;
      for (const m of marks) {
        const f = from >= m.b && from < m.to ? m.to : from > m.from && from <= m.a && to >= m.b ? m.from : from,
          t = to > m.from && to <= m.a ? m.from : to < m.to && to >= m.b && f <= m.from ? m.to : to;
        if (f !== from || t !== to) (from = f), (to = t), (again = true);
      }
    }
    // All of a heading takes the line under it along, also when more of its quotation follows.
    const gone = z.L?.heads.find(k => from <= z.at + k.from && to >= z.at + k.last && to < z.at + k.end);
    if (gone) to = z.at + gone.end;
    if (from >= to) return null;
    const words = from,
      line = Math.max(start(a), page.src.lastIndexOf('\n', from - 1) + 1),
      before = whole(a) ? -1 : a.at + (a.L.to.findLast(x => a.at + x <= from) ?? -1 - a.at);
    if (page.src.slice(from, to).includes('\n') && before <= line) {
      from = line;
      if (z.next) to = page.src.lastIndexOf('\n', to - 1) + 1;
    }
    const pair = marks.findLast(m => m.a <= from && to <= m.b),
      next = marks.filter(m => m.from === to),
      cut = marks.filter(m => m.from < from && from < m.to && to >= m.to),
      into = marks.filter(m => m.from < to && to < m.to && from <= m.from);
    // A heading of which words are left keeps what stands behind them: a remark, its name, and the line under it.
    const head = whole(a) ? null : a.L.heads.find(k => a.at + a.L.to[a.L.from.indexOf(k.from)] <= from && from <= a.at + k.end && to > a.at + k.end),
      behind = head && Math.max(...marks.filter(m => m.from < a.at + head.last && m.to > a.at + head.last).map(m => m.to), a.at + head.last),
      keeps = head ? page.src.slice(Math.max(behind, from), a.at + head.end).replace(/^[^\S\n]+(?=\n)/, '') : '',
      below = z.L?.heads.find(k => to >= z.at + k.from && to < z.at + k.end);
    return { from, to, words, bare: z.first || z.next ? Math.max(from, page.src.lastIndexOf('\n', to - 1) + 1) : to, a: a.i, z: z.i, all: from === start(a) && to === end(z), skip: head && (from >= behind || page.blocks[a.i].kind === 'quote') ? [Math.max(from, behind), a.at + head.end] : null, keeps, under: below && from <= page.src.lastIndexOf('\n', z.at + below.from - 1) ? z.at + below.end : 0, cut, into, next, pair };
  }
  /** A stretch of the source as it stands on the page: a range in each block it runs through, but for the one you write in. What is
      not told letter by letter, a table or a formula, is there whole. */
  function shown(from, to) {
    return page.blocks.flatMap((b, i) => {
      const d = el.children[i], at = page.moved(b.start), end = at + b.end - b.start, r = document.createRange();
      if (!d || +d.dataset.i !== i || end <= from || at >= to || (page.open && (d === page.open.box || d.contains(page.open.box)))) return [];
      const { L, D } = maps(i);
      r.selectNodeContents(d);
      if (!L) return [r];
      const a = L.from.findIndex(x => at + x >= from), z = L.to.findLastIndex(x => at + x <= to), run = n => D.runs.findLast(x => x.n <= n);
      if (a < 0 || z < a) return [];
      const [p, q] = [run(a), run(z)];
      if (p.node.nodeType === 3) r.setStart(p.node, p.at[a - p.n]);
      else r.setStartBefore(p.node);
      if (q.node.nodeType === 3) r.setEnd(q.node, q.at[z - q.n] + 1);
      else r.setEndAfter(q.node);
      return [r];
    });
  }
  /** What stands around the place where a stretch went: the signs that were cut are closed, or go on on the other side.
      → [the words before it again from `a`, the words after it again up to `b`, a, b] */
  function mended(c, words) {
    const { src, blocks } = page,
      cut = [...c.cut],
      into = [...c.into],
      spaced = i => /[^\S\n]/.test(src[i] || '');
    while (cut.length && into.length && cut[0].open === into[0].open && cut[0].close === cut[0].open) cut.shift(), into.shift(); // the same on both sides goes on
    const again = into.map(m => m.open).join(''),
      shut = cut.toReversed().map(m => m.close).join('');
    let a = words ? c.words : c.from,
      b = c.to;
    // The first or the last word of a pair of signs: the space beside it goes out of them.
    const pair = !words && c.pair;
    if (pair && a === pair.a && spaced(b)) {
      while (spaced(b)) b++;
      return [src.slice(c.to, b) + pair.open + again, '', pair.from, b];
    }
    if (pair && b === pair.b && spaced(a - 1)) {
      while (spaced(a - 1)) a--;
      return ['', shut + pair.close + src.slice(a, c.from), a, pair.to];
    }
    if (cut.length && !words) while (spaced(a - 1)) a--; // no sign closes after a space, or opens before one
    if (into.length) while (spaced(b)) b++;
    const begun = [...into, ...c.next],
      left = (words || src.slice(Math.max(0, a - 300), a)) + shut,
      lost = begun.length && b === c.to && begun.every(m => m.open !== '[' && m.open[0] !== '<') && (left.at(-1) === begun[0].open[0] || /https?:\/\/\S+$/.test(left)) ? begun : [], // two signs in a row would be read as another, and an address would take them in
      end = Math.max(b, ...lost.map(m => m.to));
    let after = '';
    for (let i = b; i < end; i++) if (!lost.some(m => (i >= m.b && i < m.to) || (i >= m.from && i < m.a))) after += src[i];
    // The other lines of a quotation stay one, and do not go on in what they are joined to.
    const [x, y] = [blocks[c.a], blocks[c.z]],
      line = (src.indexOf('\n', end) + 1 || src.length + 1) - 1,
      kept = words.includes('\n') ? '' : c.keeps, // else it went behind the first line of them
      name = /\s+\^[\w-]+$/,
      behind = s => {
        const own = name.exec(s.trimEnd())?.[0]; // the name of a paragraph stands last, and it has one: of two, the later stays, as elsewhere
        if (!own || !kept) return s + kept;
        const [remark, ...under] = kept.split('\n');
        return [s.trimEnd().slice(0, -own.length) + remark.trimEnd().replace(name, '') + own, ...under].join('\n');
      };
    const part = x !== y && (x.kind === 'quote') !== (y.kind === 'quote') && line < y.end;
    // The last words of a heading go on in what they are joined to, without the line that stood under them.
    const first = c.keeps && words.includes('\n') ? shut : '', // its signs close with the first line, which is the heading
      before = (first ? '' : shut) + (words ? '' : src.slice(a, c.from)),
      rest = src.slice(c.to, b) + (lost.length ? '' : again) + after;
    if (x !== y && y.kind === 'head' && line < y.end) return [before, behind(rest + src.slice(end, line)), a, y.end, first];
    if (c.keeps || c.under) {
      const z = Math.max(line, c.under);
      return [before, behind(rest + src.slice(end, line)) + (part && z < y.end ? '\n' : ''), a, z, first];
    }
    return [before, rest + (part ? src.slice(end, line) + '\n' : ''), a, part ? line : end];
  }

  // ---------- what you do with it ----------
  function copy(c) {
    const [p, q] = c.skip || [c.from, c.from], // from behind a heading on, the line under it stays with it, and one of a quotation is none without its sign
      all = page.src.slice(c.from, p).trimEnd() + page.src.slice(q, c.bare),
      [, up, words, down] = /^([^\S\n]*)([\s\S]*?)([^\S\n]*)$/.exec(all);
    return (c.cut.length ? up : '') + c.cut.map(m => m.open).join('') + (c.cut.length ? '' : up) + words + (c.into.length ? '' : down) + c.into.toReversed().map(m => m.close).join('') + (c.into.length ? down : '');
  }
  function over(c, words) {
    if (c.all) return page.replace(c.from, c.to, words, c.from + words.length);
    const [before, after, a, b, first] = mended(c, words);
    if (c.keeps) words = words.replace('\n', () => first + c.keeps + '\n');
    page.replace(a, b, words + before + after, a + words.length);
  }
  function take(c, msg = '') {
    const { src, blocks } = page,
      { from, to } = c;
    const beforeRaw = msg && page.onRemove && page.raw ? page.raw() : null;
    const bodyStart = blocks.length ? blocks[top()].start : 0;
    const lineBefore = beforeRaw != null ? src.slice(bodyStart, from).split('\n').map(l => l.trim()).findLast(Boolean) || '' : '';
    const lineAfter = beforeRaw != null ? src.slice(to).split('\n').map(l => l.trim()).find(Boolean) || '' : '';
    const removedPiece = beforeRaw != null ? src.slice(from, to) : '';
    const offerBack = () => {
      if (beforeRaw != null && page.onRemove && (c.z > c.a || c.all)) {
        page.onRemove({
          msg,
          before: beforeRaw,
          after: page.raw(),
          removed: removedPiece,
          anchorBefore: lineBefore,
          anchorAfter: lineAfter,
          whole: Boolean(c.all || c.z > c.a),
        });
      }
    };
    if (c.all) {
      // Whole paragraphs leave their place, for others or for none.
      const sign = src.startsWith('\uFEFF') ? '\uFEFF' : '', // it stands before the first words, and is none of them
        [above, below] = [src.slice(sign.length, from), src.slice(to)],
        [up, down] = [/\n*$/.exec(above)[0], /^\n*/.exec(below)[0]],
        [a, b] = [above.slice(0, above.length - up.length), below.slice(down.length)];
      page.replace(from, to, '', from, sign + (a && b ? a + (up.length > down.length ? up : down) + b : a ? a + (b ? '' : down) : /^---\s*$/m.test(b.split('\n', 1)[0]) ? '\n' + b : b)); // a line across the page, now the first, begins no properties
      offerBack();
      return;
    }
    const first = blocks[c.a].start,
      last = blocks[c.z].end,
      lines = src[from - 1] === '\n' || from === first,
      ends = to === last || src[to] === '\n',
      apart = blocks[c.a].kind === blocks[c.z].kind || to === last ? '' : '\n'; // what is left of a quotation does not go on in a list
    if (lines && ends && from > first) { page.replace(from - 1, to, apart, from - 1); offerBack(); return; } // lines of a list, a quotation, a paragraph
    if (lines && from === first && (src[to] === '\n' || src[to - 1] === '\n')) { page.replace(from, src[to - 1] === '\n' ? to : to + 1, '', from + LEAD.exec(src.slice(src[to - 1] === '\n' ? to : to + 1))[0].length); offerBack(); return; }
    if (lines && src[to - 1] === '\n') { page.replace(from, to, apart, from + apart.length + LEAD.exec(src.slice(to))[0].length); offerBack(); return; }
    const [before, after, a, b] = mended(c, ''),
      two = (src.slice(0, a) + before).endsWith('$') && (after + src.slice(b)).startsWith('$') ? ' ' : ''; // two formulas stay two
    page.replace(a, b, before + two + after, a + before.length);
    offerBack();
  }

  // ---------- by keyboard ----------
  /** Where a place in the source is on the page. */
  function spot(pos, asEnd = false) {
    const i = Math.max(
        0,
        page.blocks.findLastIndex(b => page.moved(b.start) <= pos),
      ),
      b = page.blocks[i],
      start = page.moved(b.start),
      { L, D } = maps(i);
    if (!L) return [el, (pos - start) * 2 > b.end - b.start ? i + 1 : i];
    const p = pos - start,
      m = asEnd ? L.from.findIndex(x => x >= p) : L.to.findIndex(x => x > p),
      n = m < 0 ? L.text.length : m,
      run = k => D.runs.findLast(r => r.n <= k),
      gap = n ? page.src.slice(start + L.to[n - 1], pos) : '';
    if (!n || (n < L.text.length && gap.includes('\n'))) {
      const r = run(n);
      return r.node.nodeType === 3 ? [r.node, r.at[n - r.n]] : [r.node.parentNode, [...r.node.parentNode.childNodes].indexOf(r.node)];
    }
    const r = run(n - 1);
    if (r.node.nodeType !== 3) return [r.node.parentNode, [...r.node.parentNode.childNodes].indexOf(r.node) + 1];
    const at = r.at[n - 1 - r.n] + 1;
    return [r.node, at + Math.min(/^\s*/.exec(r.node.data.slice(at))[0].length, /^\s*/.exec(gap)[0].length)];
  }
  /** What can only go whole is chosen whole, and seen so. back: the far end goes up. */
  function snap(back) {
    const r = inside();
    if (!r) return;
    const s = getSelection(),
      { a, z, across, whole } = ends(r),
      down = r.endContainer === s.focusNode && r.endOffset === s.focusOffset;
    if (!across && !a.L) return;
    const at = (p, up, was) => (p.moved || (across && whole(p)) ? [el, p.i + (up ? 0 : 1)] : p.from !== p.to ? spot(up ? p.from : p.to) : was), // a table, a formula, a link
      [near, far] = down ? [a, z] : [z, a];
    s.setBaseAndExtent(...at(near, down, [s.anchorNode, s.anchorOffset]), ...at(far, back ?? !down, [s.focusNode, s.focusOffset]));
  }
  function show() {
    const s = getSelection(),
      box = el.closest('.scroller'),
      r = document.createRange();
    if (!box || !s.focusNode) return;
    r.setStart(s.focusNode, s.focusOffset);
    const at = r.getClientRects()[0] || (s.focusNode.nodeType === 1 ? s.focusNode.children[s.focusOffset] : s.focusNode.parentElement)?.getBoundingClientRect(),
      v = box.getBoundingClientRect();
    if (!at) return;
    if (at.bottom > v.bottom - 40) box.scrollTop += at.bottom - v.bottom + 60;
    else if (at.top < v.top + 60) box.scrollTop -= v.top + 80 - at.top;
  }
  function choose(from, to) {
    el.focus({ preventScroll: true });
    getSelection().setBaseAndExtent(...spot(from, false), ...spot(to, true));
    writing = true;
  }
  function all() {
    if (first() >= page.blocks.length) return;
    el.focus({ preventScroll: true });
    getSelection().setBaseAndExtent(el, first(), el, page.blocks.length);
    writing = true;
  }
  /** Moves the far end of what is chosen as a key asks for. */
  function further(e) {
    const s = getSelection(),
      whole = e.ctrlKey || e.metaKey || e.altKey,
      [node, offset] = [s.focusNode, s.focusOffset];
    if ((/^(Home|End)$/.test(e.key) && whole) || (isMac && e.metaKey && !e.altKey && !e.ctrlKey && /^Arrow(Up|Down)$/.test(e.key))) {
      s.extend(el, /^(Home|ArrowUp)$/.test(e.key) ? top() : page.blocks.length);
      return show();
    }
    const lineEdge = isMac && e.metaKey && !e.altKey && !e.ctrlKey && /^Arrow(Left|Right)$/.test(e.key);
    const by = /^Page/.test(e.key) ? 'line' : /^(Home|End)$/.test(e.key) || lineEdge ? 'lineboundary' : /^Arrow(Up|Down)$/.test(e.key) ? (whole ? 'paragraph' : 'line') : whole ? 'word' : 'character';
    for (let k = /^Page/.test(e.key) ? 15 : 1; k; k--) s.modify('extend', STEPS[e.key], by);
    const end = el.children[page.blocks.length];
    if (!el.contains(s.focusNode) || (end && end.contains(s.focusNode))) {
      const back = STEPS[e.key] === 'backward' || (s.focusNode && el.compareDocumentPosition(s.focusNode) & 2);
      s.extend(...(back ? spot(page.blocks[top()].start) : spot(page.blocks.at(-1).end)));
    }
    if (first() && top() && el.children[0].contains(s.focusNode)) s.extend(el, 1);
    if (s.focusNode === node && s.focusOffset === offset && /^Arrow(Up|Down)$/.test(e.key)) s.extend(...(e.key === 'ArrowUp' ? spot(page.blocks[top()].start) : spot(page.blocks.at(-1).end)));
    snap(STEPS[e.key] === 'backward' || STEPS[e.key] === 'left');
    show();
  }
  /** A key in the paragraph you write in that goes on beyond it. → whether it did. */
  function beyond(e) {
    const { box, start, end, cell } = page.open,
      ctrl = e.ctrlKey || e.metaKey,
      some = cell && box.selectionEnd - box.selectionStart < box.value.length; // in a table first the cell
    if (ctrl && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a' && !some && page.blocks.filter(b => b.kind !== 'front').length > (cell ? 0 : 1)) {
      e.preventDefault();
      e.stopPropagation(); // the page would hear it too, and do it again
      page.close();
      all();
      return true;
    }
    if (!e.shiftKey || !STEPS[e.key]) return false;
    const back = box.selectionDirection === 'backward',
      from = back ? box.selectionEnd : box.selectionStart,
      to = back ? box.selectionStart : box.selectionEnd,
      down = /^Arrow(Left|Right)$/.test(e.key) ? (e.key === 'ArrowRight') !== (box.dir === 'rtl') : STEPS[e.key] === 'forward',
      v = box.value,
      edge = /^Arrow(Up|Down)$|^Page/.test(e.key) ? (down ? !v.slice(to).includes('\n') : !v.slice(0, to).includes('\n')) && (/^Page/.test(e.key) || page.onEdgeLine(box, to, down ? 1 : -1)) : /^(Home|End)$/.test(e.key) ? ctrl : to === (down ? v.length : 0);
    if (cell) {
      // out of a cell: the table, whole
      if (!edge || (/^(Arrow(Left|Right)|Home|End)$/.test(e.key) && !(ctrl && /^(Home|End)$/.test(e.key)))) return false;
      e.preventDefault();
      e.stopPropagation();
      page.close();
      choose(down ? start : end, down ? end : start);
      if (!/^Arrow/.test(e.key)) further(e);
      return true;
    }
    if (!edge || !(down ? page.blocks.some(b => page.moved(b.start) > page.open.end) : page.blocks.some(b => b.kind !== 'front' && b.end < start))) return false;
    e.preventDefault();
    e.stopPropagation();
    page.close();
    choose(start + from, start + to);
    further(e);
    return true;
  }
  /** A key while something is chosen on the page. → whether it was for it. */
  function key(e) {
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a' && page.blocks.length) {
      e.preventDefault();
      const was = writing;
      all();
      writing = was;
      return true;
    }
    if (!inside()) return (writing = false);
    if (e.shiftKey && STEPS[e.key]) {
      e.preventDefault();
      further(e);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      getSelection().removeAllRanges();
      return !(writing = false);
    }
    const c = chosen(),
      letter = !ctrl && !e.altKey && [...e.key].length === 1,
      composed = /^(Process|Dead)$/.test(e.key); // the letter comes by itself, into the place made for it
    if (!c) return false;
    if (/^(Delete|Backspace)$/.test(e.key)) take(c, 'Removed.');
    else if (/^Arrow/.test(e.key) && !ctrl && !e.altKey) page.write(/Left|Up/.test(e.key) ? c.words : c.to);
    else if (letter) over(c, e.key);
    else if (composed) over(c, '');
    else if (e.key === 'Enter' && !ctrl && !e.altKey) over(c, '\n');
    else return false;
    writing = false;
    if (!composed) e.preventDefault();
    e.stopPropagation();
    return true;
  }

  // ---------- the clipboard ----------
  const clip = e => {
    const c = chosen();
    if (!c || !e.clipboardData) return;
    if (e.type === 'paste') {
      const words = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
      if (!words) return;
      e.preventDefault();
      return over(c, words);
    }
    const drawn = document.createElement('div');
    drawn.append(getSelection().getRangeAt(0).cloneContents());
    for (const x of drawn.querySelectorAll('button.md-box, .sheet-end')) x.remove();
    e.clipboardData.setData('text/plain', copy(c));
    e.clipboardData.setData('text/html', drawn.innerHTML);
    e.preventDefault();
    if (e.type === 'cut') take(c, 'Cut.');
  };
  for (const name of ['copy', 'cut', 'paste']) el.addEventListener(name, clip);

  // ---------- with the mouse ----------
  let dragged = null, // where a press in the paragraph you write in began, until it leaves it
    pageDrag = null,
    dragX = 0,
    dragY = 0;
  const under = e => {
    const p = document.caretPositionFromPoint?.(e.clientX, e.clientY);
    return p && el.contains(p.offsetNode) && !p.offsetNode.closest?.('.sheet-end') ? [p.offsetNode, p.offset] : null;
  };
  /** Clamps a pointer position outside `.sheet` to the nearest line/edge at height `y`, never jumping across untouched blocks. */
  function pointAt(x, y) {
    const f = top(),
      l = page.blocks.length - 1;
    if (l < f) return null;
    const firstEl = el.children[f],
      lastEl = el.children[l];
    if (!firstEl || !lastEl) return null;
    const fr = firstEl.getBoundingClientRect(),
      lr = lastEl.getBoundingClientRect(),
      box = el.getBoundingClientRect();
    if (y < fr.top) return [el, f];
    if (y > lr.bottom) return [el, page.blocks.length];
    const side = x < box.left ? 'left' : x > box.right ? 'right' : 'in';
    const cx = Math.min(box.right - 2, Math.max(box.left + 2, x));
    const direct = under({ clientX: cx, clientY: y });
    if (direct && !(first() && el.children[0].contains(direct[0])) && direct[0] !== el) return direct;
    for (let i = f; i <= l; i++) {
      const child = el.children[i];
      if (!child || child.hidden) continue;
      const r = child.getBoundingClientRect();
      if (y >= r.top && y <= r.bottom) {
        const probeX = side === 'left' ? r.left + 2 : side === 'right' ? r.right - 2 : Math.min(r.right - 2, Math.max(r.left + 2, x));
        const probeY = Math.min(r.bottom - 1, Math.max(r.top + 1, y));
        const hit = under({ clientX: probeX, clientY: probeY });
        if (hit && child.contains(hit[0])) return hit;
        const b = page.blocks[i],
          at = page.moved(b.start);
        return spot(side === 'left' ? at : at + b.end - b.start);
      }
      if (y < r.top) return [el, i];
    }
    return [el, page.blocks.length];
  }
  /** Where the other end of the choice stays; from a cell the whole table goes along. */
  const start = down => (page.open.cell ? page.open[down ? 'start' : 'end'] : (page.open.box.selectionDirection === 'backward' ? page.open.box.selectionEnd : page.open.box.selectionStart) + page.open.start);
  function down(e) {
    if (e.button) return;
    writing = false;
    dragX = e.clientX;
    dragY = e.clientY;
    pageDrag = !page.open && !e.target.closest?.('a, button, input, .md-front') ? { anchor: under(e), x: e.clientX, y: e.clientY } : null;
    dragged = page.open && e.target === page.open.box && !e.shiftKey ? { box: page.open.box, x: e.clientX, y: e.clientY } : null;
    if (!e.shiftKey || !page.open || e.target === page.open.box) return;
    const to = under(e);
    if (!to) return;
    const p = placeOf(...to),
      from = start(p.from > page.open.start);
    if (page.open.cell && p.from === page.open.start) return; // another cell of the same table
    e.preventDefault(); // from the caret to where you press
    page.close();
    choose(from, p.to);
  }
  function move(e) {
    if (!(e.buttons & 1)) { dragged = null; pageDrag = null; return; }
    dragX = e.clientX;
    dragY = e.clientY;
    if (!dragged) {
      if (!getSelection().isCollapsed && el.contains(getSelection().anchorNode)) page.paint();
      return;
    }
    if (dragged.box) {
      const r = dragged.box.getBoundingClientRect();
      if (page.open?.box !== dragged.box || (e.clientY >= r.top - 2 && e.clientY <= r.bottom + 2)) return;
      const from = start(e.clientY > r.bottom),
        cell = page.open.cell;
      page.close();
      choose(from, from);
      const p = cell && under({ clientX: dragged.x, clientY: dragged.y });
      if (p) getSelection().setBaseAndExtent(...p, ...p); // within the table from where you pressed
      dragged = {};
    }
    const to = under(e),
      box = el.closest('.scroller'),
      v = box?.getBoundingClientRect();
    if (to && !(first() && el.children[0].contains(to[0]))) getSelection().extend(...to);
    else {
      const pt = pointAt(e.clientX, e.clientY);
      if (pt) getSelection().extend(...pt);
    }
    if (v && e.clientY > v.bottom - 30) box.scrollTop += 24;
    else if (v && e.clientY < v.top + 30) box.scrollTop -= 24;
  }
  const finishDrag = (e, fromMouseUp) => {
    if (e?.button) return;
    const s = getSelection();
    const wasPage = pageDrag;
    const wasDragged = dragged && !dragged.box;
    const x = e?.clientX ?? dragX,
      y = e?.clientY ?? dragY;
    if (fromMouseUp) {
      pageDrag = null;
      dragged = null;
    }
    if (wasPage && (fromMouseUp || e?.pointerType !== 'mouse')) {
      const box = el.getBoundingClientRect();
      const moved = Math.hypot(x - wasPage.x, y - wasPage.y) > 2;
      const outside = !el.contains(s.focusNode) || !el.contains(s.anchorNode) || Boolean(s.focusNode?.closest?.('.sheet-end')) || x < box.left || x > box.right || y < box.top || y > box.bottom;
      if (moved && outside) {
        const anchor = el.contains(s.anchorNode) && !s.anchorNode?.closest?.('.sheet-end') ? [s.anchorNode, s.anchorOffset] : wasPage.anchor;
        const pt = pointAt(x, y);
        if (anchor && pt) s.setBaseAndExtent(...anchor, ...pt);
      }
    } else if (wasDragged && s.anchorNode && s.focusNode) {
      const box = el.getBoundingClientRect();
      const outside = !el.contains(s.focusNode) || Boolean(s.focusNode.closest?.('.sheet-end')) || x < box.left || x > box.right || y < box.top || y > box.bottom;
      if (el.contains(s.anchorNode) && outside) {
        const pt = pointAt(x, y);
        if (pt) s.extend(...pt);
      }
    } else if (!wasPage && !wasDragged && s.anchorNode && s.focusNode && !el.contains(s.anchorNode) && el.contains(s.focusNode) && !s.isCollapsed) {
      const above = el.compareDocumentPosition(s.anchorNode) & 2;
      s.setBaseAndExtent(el, above ? first() : page.blocks.length, s.focusNode, s.focusOffset);
    }
    if (!fromMouseUp && e?.pointerType !== 'mouse') {
      pageDrag = null;
      dragged = null;
    }
    if (!page.open) {
      snap();
      if ((wasPage || wasDragged || (e?.target instanceof Node && el.contains(e.target))) && inside() && document.activeElement !== el) {
        el.focus({ preventScroll: true });
      }
    }
  };
  const up = e => finishDrag(e, false);
  const mouseUp = e => finishDrag(e, true);
  el.addEventListener('mousedown', down);
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('mouseup', mouseUp);

  return {
    key,
    beyond,
    now: chosen,
    select: choose,
    shown,
    destroy() {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('mouseup', mouseUp);
    },
  };
}
