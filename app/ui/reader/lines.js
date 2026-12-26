// A paragraph set as a whole. The browser fills one line after the other, and what is left over for a line gapes in it. A
// compositor looks ahead: a word sooner on the next line here, a word divided there, and all lines of the paragraph are
// evenly full. The lines are chosen here (after Knuth and Plass), and the browser is led to break them so: where it would
// put more on a line than is wanted, the space is made one that does not break, or the soft hyphen is taken out. No letter
// is touched, no place in the text moves, and a paragraph is given back as it was before it is set again.
import { SHY } from './hyphenate.js';
import { offsetAt, rangeOf, runs } from './offsets.js';
import { h } from './set.js';

const HELD = '\u00A0', DASH = /[\u2013\u2014]/, HARD = /[-\u2010\u2012\u2013\u2014/\u2026]/;   // after these the browser may end a line, and cannot be kept from it
const ODD = /[\0-\x1F\x7F-\x9F\u200B\u2028-\u202E\u2E80-\uFFFF]/;   // breaks of its own, and scripts that end a line anywhere
const STUB = /(?:^|[^\p{L}\p{M}\u00AD])\p{L}{1,2}$/u;   // two letters alone at the end of a line
const STRETCH = .17;                                     // in ems: how much a space between two words may grow and still be handsome

// The pieces of a paragraph with their widths, and the places between them where a line may end. x: how far its words reach
// there, after: where the next line would begin; and the spaces up to it. Null when there is more in it than words.
function placesIn(el, wide) {
  const out = [], chain = [el]; let x = 0, spaces = 0, fine = true, key = `${el.tagName}.${el.className.replace(/ (?:quoted|one|first|drop)\b/g, '')} ${el.lang}`, words = false;
  const place = (kind, node, at, more) => out.push({ kind, node, at, x, spaces, after: x, gone: spaces, ...more });
  function text(n) {
    if (ODD.test(n.data)) return void (fine = false); const s = n.data, whole = chain.find((e) => e.classList.contains('dash')); let from = 0, last = '', end = whole; while (end?.lastChild) end = end.lastChild;
    // Letters stand closer beside some than beside others, and to a space too: what two of them take away from each other.
    const w = (t) => t ? wide(key, chain, t) : 0, near = (a, by, b) => w(a + by + b) - w(a) - w(b), next = (i) => /[ \u00A0\u00AD]/.test(s[i] || ' ') ? '' : s[i];
    const piece = (to) => { if (to > from) { x += w(s.slice(from, to)) + (last ? near(last, '', s[from]) : 0); last = s[to - 1]; words = true; } from = to; };
    for (let i = 0; i < s.length; i++) {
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
      else if (n.matches('.fnref')) { const c = getComputedStyle(n); x += n.getBoundingClientRect().width + parseFloat(c.marginLeft) + parseFloat(c.marginRight); }
      else if (n.matches('[data-x], br, ruby, img, button')) fine = false;
      else { const was = key; chain.push(n); key += '>' + n.tagName + '.' + n.className; walk(n); chain.pop(); key = was; }
    }
  })(el);
  return fine && out.length ? [{ kind: '', x: 0, spaces: 0, after: 0, gone: 0 }, ...out, { kind: 'end', x, spaces, after: x, gone: spaces }] : null;
}

// The lines that leave the least to forgive: the places where they end, or null when there is no way. less: by how much the
// first lines are shorter than the others, for an indent or beside a large letter. dear: what a divided word costs at the end of
// the n-th line, where a page ends there. hair: how far the widths may be off.
function choose(P, W, less, em, dear, hair) {
  const N = less.length, best = [[{ cost: 0, ties: 0 }]], fits = (k, a, room) => P[k].x - P[a].after <= room + hair;
  for (let j = 1; j < P.length; j++) {
    const b = P[j], got = [];
    for (let i = j - 1; i >= 0; i--) {
      const far = b.x - P[i].after; if (far > W + .02) break;
      for (let n = 0; n <= N; n++) {                       // the line that begins there is the n-th, or one of those that are all alike
        const from = best[i][n], room = W - (less[n] || 0), left = room - far; if (!from || left < hair - .04) continue;
        // The browser takes what still fits: behind this place nothing may fit that cannot be taken from it.
        if (b.kind !== 'end') { let k = j + 1; while (k < P.length && P[k].after - P[i].after <= room + hair && !((P[k].kind === '-' || P[k].kind === 'end') && fits(k, i, room))) k++; if (k < P.length && (P[k].kind === '-' || P[k].kind === 'end') && fits(k, i, room)) continue; }
        const gaps = b.spaces - P[i].gone, r = gaps ? left / gaps / (em * STRETCH) : left > .5 ? 9 : 0, ties = b.kind === SHY || b.drawn ? from.ties + 1 : 0;
        let cost = b.kind === 'end' ? (far < em * 2.2 ? 60 : 0) : 1 + 12 * Math.min(r, 9) ** 3; if (b.kind === SHY) cost += (b.stub ? 30 : 14) + (dear[n] || 0); if (ties > 1) cost += 40 * (ties - 1) ** 2;
        const m = Math.min(n + 1, N); if (!got[m] || from.cost + cost < got[m].cost) got[m] = { cost: from.cost + cost, from: i, n, ties };
      }
    }
    best[j] = got;
  }
  let x = best.at(-1).reduce((a, b) => a && a.cost <= b?.cost ? a : b || a, null); if (!x) return null; const out = []; for (let j = P.length - 1; j > 0; [j, x] = [x.from, best[x.from][x.n]]) out.unshift(j); return out;
}

// The opening paragraph: its first line has letters of its own, and the browser fills it. The rest begins where that line ends,
// and as many lines as the large letter is high stand beside it.
function behind(el, P) {
  const y = (at) => [...rangeOf(el, at, at + 1).getClientRects()].at(-1), one = el.getClientRects()[0], end = el._text.length - 1, under = (r) => r && (r.left > one.right || r.top > one.top + one.height || r.top + r.height / 2 > top); if (!one) return null;
  const line = parseFloat(getComputedStyle(el).lineHeight), top = one.top + line; let a = 1, b = end; if (!under(y(b))) return null; while (a < b) { const m = (a + b) >> 1, r = y(m); if (!r || under(r)) b = m; else a = m + 1; }
  while (a < end && (/\s/.test(el._text[a]) || !y(a))) a++;   // the space between the two lines is said to stand on the second
  const i = P.findIndex((p) => p.node && offsetAt(el, p.node, p.at) === (p.kind === ' ' ? a - 1 : a)); if (i < 0 || !y(a)) return null;
  const less = Math.max(0, y(a).left - [...el.getClientRects()].findLast((r) => r.left <= y(a).left + 1).left); return { P: P.slice(i), less: el.classList.contains('drop') && less > 1 ? [less, less] : [0] };
}

// The source of a quotation stands below it in lines of its own: they are no part of its words, but its boxes are higher by them.
const below = (el) => { const by = el.querySelector(':scope > .attribution'); return by ? Math.round([...by.getClientRects()].reduce((n, r) => n + r.height, 0) / parseFloat(getComputedStyle(by).lineHeight)) || 0 : 0; };

export function makeLines() {
  let known = new Map(), face = '';
  /** As the book has it, and as the browser would set it. */
  function free(els) {
    for (const el of els) {
      if (el._held?.every((g) => g.long === g.node.length && el.contains(g.node))) for (const g of el._held) if (g.shy) g.node.insertData(g.at, SHY); else g.node.replaceData(g.at, 1, ' ');
      else if (el._held) again(el); el._held = null;
    }
  }
  // Words of it were marked meanwhile, or are no longer: its text lies in other pieces now, and each gets its part of what was there.
  function again(el) {
    const { list } = runs(el), had = el._had; let i = 0; if (list.reduce((n, x) => n + x.len, 0) !== had.replaceAll(SHY, '').length) return;
    for (const { node, len } of list) { const from = i; for (let n = 0; i < had.length && (n < len || had[i] === SHY); i++) if (had[i] !== SHY) n++; if (node.data !== had.slice(from, i)) node.data = had.slice(from, i); }
  }

  /** Sets paragraphs of a column. letters: says when the face, its size or anything else that makes a word wider is another. */
  function set(col, els, letters) {
    free(els); if (letters !== face) { face = letters; known = new Map(); }
    const want = new Map(), ask = (key, chain, s) => { const w = known.get(key)?.get(s); if (w != null) return w; let m = want.get(key); if (!m) want.set(key, m = { chain: [...chain], all: new Set() }); m.all.add(s); return 0; };
    let all = els.map((el) => placesIn(el, ask));
    if (want.size) {                                       // what is not known yet is measured in one go
      const boxes = [], TALL = 80;                         // every piece a line of its own: a thousand of them are one text, set once and asked once
      for (const [key, { chain: [el, ...chain], all }] of want) {
        const box = el.cloneNode(false); box.classList.remove('first', 'drop'); box.removeAttribute('data-block'); box.setAttribute('data-x', ''); box.style.cssText = `position:absolute;visibility:hidden;contain:size;left:0;top:0;width:9999px;height:1px;margin:0;padding:0;white-space:pre;text-indent:0;text-align:start;line-height:${TALL}px`;
        let at = box; for (const e of chain) { const c = e.cloneNode(false); c.style.whiteSpace = 'pre'; at.append(c); at = c; } const list = [...all], text = document.createTextNode(list.join('\n')); at.append(text); boxes.push([key, box, text, list]);
      }
      col.append(...boxes.map((b) => b[1]));
      for (const [key, box, text, list] of boxes) {
        let m = known.get(key); if (!m) known.set(key, m = new Map()); const top = box.getBoundingClientRect().top, r = document.createRange(), wide = new Float64Array(list.length); r.selectNodeContents(text);
        for (const x of r.getClientRects()) wide[Math.floor((x.top + x.height / 2 - top) / TALL)] += x.width; list.forEach((t, k) => m.set(t, wide[k]));
      }
      for (const b of boxes) b[1].remove(); all = els.map((el) => placesIn(el, ask));
    }
    const jobs = els.map((el, i) => { if (!all[i]) return null; const c = getComputedStyle(el); return { el, em: parseFloat(c.fontSize), W: el.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight), ...(el.classList.contains('first') ? behind(el, all[i]) : { P: all[i], less: [parseFloat(c.textIndent) || 0] }) }; }).filter((x) => x?.P && x.W > 0 && x.em > 0);
    const r = document.createRange(), letter = (n, at) => { if (at < 0 || at >= n.length) return null; r.setStart(n, at); r.setEnd(n, at + 1); return [...r.getClientRects()].at(-1); };
    const lead = (jobs, hair) => {
      const done = [];
      for (const job of jobs) {
        const { el, P, em, W, less } = job, dear = [], one = el.classList.contains('first') ? 1 : 0; for (const [n, cost] of el._turns || []) dear[n - one] = cost; while (less.length < dear.length) less.push(0);
        const ends = choose(P, W, less, em, dear, hair), take = []; if (!ends) continue; let a = 0, n = 0, last = 0;
        for (const j of ends) { const room = W - (less[n++] || 0) + 1 + hair; for (let k = Math.max(j, last) + 1; k < P.length - 1 && P[k].after - P[a].after <= room + em; last = k++) if (P[k].kind !== '-' && P[k].x - P[a].after <= room) take.push(P[k]); a = j; }
        el._had = runs(el).list.map((x) => x.node.data).join(''); el._held = take.map((p) => ({ node: p.node, at: p.at, shy: p.kind === SHY })); for (const p of take.reverse()) if (p.kind === SHY) p.node.deleteData(p.at, 1); else p.node.replaceData(p.at, 1, HELD);
        for (const g of el._held) g.long = g.node.length;
        el._lines = ends.length + one + below(el); el._ends = ends.slice(0, -1).map((j) => { const z = P[j]; return [z.node, z.at - take.filter((p) => p.kind === SHY && p.node === z.node && p.at < z.at).length, z.kind === '-' ? 0 : 1]; }); done.push(job);
      }
      // Did it come out as it was reckoned? Every line is asked: where one ends too soon, those after it may still be right.
      const odd = done.filter(({ el }) => el._ends.some(([n, at, skip]) => { const a = letter(n, at - 1), b = letter(n, at + skip); return a && b && Math.abs(b.top - a.top) < a.height / 2; })); free(odd.map((x) => x.el)); return odd;
    };
    // A word is a hair wider or narrower than its pieces where two letters join. Those are chosen once more, with nothing so close
    // that it matters; and what does not come out even then keeps the browser's own lines, which are better than half of each.
    const odd = lead(jobs, .02); if (odd.length) lead(odd, 1.5);
  }
  return { set, free };
}
