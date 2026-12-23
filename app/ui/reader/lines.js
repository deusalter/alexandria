// A paragraph set as a whole. The browser fills one line after the other, and what is left over for a line gapes in it. A
// compositor looks ahead: a word sooner on the next line here, a word divided there, and all lines of the paragraph are
// evenly full. The lines are chosen here (after Knuth and Plass), and the browser is led to break them so: where it would
// put more on a line than is wanted, the space is made one that does not break, or the soft hyphen is taken out. No letter
// is touched, no place in the text moves, and a paragraph is given back as it was before it is set again.
import { SHY } from './hyphenate.js';
import { h } from './set.js';

const HELD = '\u00A0', DASH = /[\u2013\u2014]/, HARD = /[-\u2010\u2012\u2013\u2014/\u2026]/;   // after these the browser may end a line, and cannot be kept from it
const STUB = /(?:^|[^\p{L}\p{M}\u00AD])\p{L}{1,2}$/u;   // two letters alone at the end of a line
const STRETCH = .17;                                     // in ems: how much a space between two words may grow and still be handsome

// The pieces of a paragraph with their widths, and the places between them where a line may end. x: how far its words reach
// there, after: where the next line would begin; and the spaces up to it. Null when there is more in it than words.
function placesIn(el, wide) {
  const out = [], chain = [el]; let x = 0, spaces = 0, fine = true, key = `${el.tagName}.${el.className.replace(/ (?:quoted|one)\b/g, '')} ${el.lang}`, words = false;
  const place = (kind, node, at, more) => out.push({ kind, node, at, x, spaces, after: x, gone: spaces, ...more });
  function text(n) {
    const s = n.data, whole = chain.some((e) => e.classList.contains('dash')); let from = 0, last = '';
    // Letters stand closer beside some than beside others, and to a space too: what two of them take away from each other.
    const w = (t) => t ? wide(key, chain, t) : 0, near = (a, by, b) => w(a + by + b) - w(a) - w(b), next = (i) => /[ \u00A0\u00AD]/.test(s[i] || ' ') ? '' : s[i];
    const piece = (to) => { if (to > from) { x += w(s.slice(from, to)) + (last ? near(last, '', s[from]) : 0); last = s[to - 1]; words = true; } from = to; };
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === ' ' || c === HELD) { piece(i); const gap = near(last, ' ', next(i + 1)); if (c === ' ' && words && !whole) place(' ', n, i, { after: x + gap, gone: spaces + 1 }); x += gap; spaces++; last = ''; from = i + 1; }
      else if (c === SHY) { piece(i); if (!whole) place(SHY, n, i, { x: x + near(last, '-', ''), stub: STUB.test(s.slice(Math.max(0, i - 4), i)) }); from = i + 1; }
      else if (HARD.test(c) && !whole) { if (DASH.test(c) && i > from) { piece(i); place('-', n, i); } piece(i + 1); place('-', n, i + 1, { drawn: c === '-' }); }
      else if (c < ' ' || c > '\u2E7F') fine = false;
    }
    piece(s.length);
  }
  (function walk(p) {
    for (const n of p.childNodes) {
      if (n.nodeType === 3) text(n); else if (n.nodeType !== 1 || n.matches('.pn, .leaf-no')) continue;
      else if (n.matches('.fnref')) { const c = getComputedStyle(n); x += n.getBoundingClientRect().width + parseFloat(c.marginLeft) + parseFloat(c.marginRight); }
      else if (n.matches('[data-x], br, ruby, img, button')) fine = false;
      else { const was = key; chain.push(n); key += '>' + n.tagName + '.' + n.className; walk(n); chain.pop(); key = was; }
    }
  })(el);
  return fine && out.length ? [{ kind: '', x: 0, spaces: 0, after: 0, gone: 0 }, ...out, { kind: 'end', x, spaces, after: x, gone: spaces }] : null;
}

// The lines that leave the least to forgive: the places where they end, or null when there is no way.
function choose(P, W, first, em) {
  const best = [{ cost: 0, ties: 0 }], fits = (k, a, room) => P[k].x - P[a].after <= room + .02;
  for (let j = 1; j < P.length; j++) {
    const b = P[j]; let got = null;
    for (let i = j - 1; i >= 0; i--) {
      const room = W - (i ? 0 : first), left = room - (b.x - P[i].after); if (left < -.02) break; if (!best[i]) continue;
      // The browser takes what still fits: behind this place nothing may fit that cannot be taken from it.
      if (b.kind !== 'end') { let k = j + 1; while (k < P.length && P[k].after - P[i].after <= room && !((P[k].kind === '-' || P[k].kind === 'end') && fits(k, i, room))) k++; if (k < P.length && (P[k].kind === '-' || P[k].kind === 'end') && fits(k, i, room)) continue; }
      const gaps = b.spaces - P[i].gone, r = gaps ? left / gaps / (em * STRETCH) : left > .5 ? 9 : 0, ties = b.kind === SHY || b.drawn ? best[i].ties + 1 : 0;
      let cost = b.kind === 'end' ? (b.x - P[i].after < em * 2.2 ? 60 : 0) : 1 + 12 * Math.min(r, 9) ** 3; if (b.kind === SHY) cost += b.stub ? 30 : 14; if (ties > 1) cost += 40 * (ties - 1) ** 2;
      if (!got || best[i].cost + cost < got.cost) got = { cost: best[i].cost + cost, from: i, ties };
    }
    best[j] = got;
  }
  if (!best.at(-1)) return null; const out = []; for (let j = P.length - 1; j > 0; j = best[j].from) out.unshift(j); return out;
}

/** Words as the browser gives them, with the spaces they are written with. */
export const asWritten = (s) => s.replaceAll(SHY, '').replaceAll(HELD, ' ');

export function makeLines() {
  let known = new Map(), face = '';
  /** As the book has it, and as the browser would set it. */
  function free(els) { for (const el of els) { for (const g of el._held || []) if (g.shy) g.node.insertData(g.at, SHY); else g.node.replaceData(g.at, 1, ' '); el._held = null; } }

  /** Sets paragraphs of a column. letters: says when the face, its size or anything else that makes a word wider is another. */
  function set(col, els, letters) {
    free(els); if (letters !== face) { face = letters; known = new Map(); }
    const want = new Map(), ask = (key, chain, s) => { const w = known.get(key)?.get(s); if (w != null) return w; let m = want.get(key); if (!m) want.set(key, m = { chain: [...chain], all: new Set() }); m.all.add(s); return 0; };
    let all = els.map((el) => placesIn(el, ask));
    if (want.size) {                                       // what is not known yet is measured in one go
      const boxes = [], TALL = 80;                         // every piece a line of its own: a thousand of them are one text, set once and asked once
      for (const [key, { chain: [el, ...chain], all }] of want) {
        const box = el.cloneNode(false); box.removeAttribute('data-block'); box.setAttribute('data-x', ''); box.style.cssText = `position:absolute;visibility:hidden;contain:size;left:0;top:0;width:9999px;height:1px;margin:0;padding:0;white-space:pre;text-indent:0;text-align:start;line-height:${TALL}px`;
        let at = box; for (const e of chain) { const c = e.cloneNode(false); at.append(c); at = c; } const list = [...all], text = document.createTextNode(list.join('\n')); at.append(text); boxes.push([key, box, text, list]);
      }
      col.append(...boxes.map((b) => b[1]));
      for (const [key, box, text, list] of boxes) {
        let m = known.get(key); if (!m) known.set(key, m = new Map()); const top = box.getBoundingClientRect().top, r = document.createRange(), wide = new Float64Array(list.length); r.selectNodeContents(text);
        for (const x of r.getClientRects()) wide[Math.floor((x.top + x.height / 2 - top) / TALL)] += x.width; list.forEach((t, k) => m.set(t, wide[k]));
      }
      for (const b of boxes) b[1].remove(); all = els.map((el) => placesIn(el, ask));
    }
    const jobs = els.map((el, i) => { if (!all[i]) return null; const c = getComputedStyle(el); return { el, P: all[i], em: parseFloat(c.fontSize), W: el.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight), first: parseFloat(c.textIndent) || 0 }; }).filter((x) => x?.W > 0);
    const done = [];
    for (const { el, P, em, W, first } of jobs) {
      const ends = choose(P, W, first, em), take = []; if (!ends) continue; let a = 0;
      for (const j of ends) { const room = W - (a ? 0 : first) + 1; for (let k = j + 1; k < P.length - 1 && P[k].after - P[a].after <= room + em; k++) if (P[k].kind !== '-' && P[k].x - P[a].after <= room) take.push(P[k]); a = j; }
      el._held = take.map((p) => ({ node: p.node, at: p.at, shy: p.kind === SHY })); for (const p of take.reverse()) if (p.kind === SHY) p.node.deleteData(p.at, 1); else p.node.replaceData(p.at, 1, HELD);
      const z = P[ends.at(-2)]; if (z) done.push([el, z.node, z.at - take.filter((p) => p.kind === SHY && p.node === z.node && p.at < z.at).length, z.kind === '-' ? 0 : 1]);
    }
    // Did it come out as it was reckoned? The last line says so, since each begins where the one before it ends. If not, the browser's own are better than half of each.
    const r = document.createRange(), letter = (n, at) => { if (at < 0 || at >= n.length) return null; r.setStart(n, at); r.setEnd(n, at + 1); return [...r.getClientRects()].at(-1); };
    const odd = done.filter(([, n, at, skip]) => { const a = letter(n, at - 1), b = letter(n, at + skip); return a && b && b.left > a.left && Math.abs(b.top - a.top) < a.height / 2; }).map(([el]) => el); free(odd); return { set: done.length - odd.length, odd: odd.length };
  }
  return { set, free };
}
