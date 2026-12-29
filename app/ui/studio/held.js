// One page of a manuscript held up, so that it can be read: the lines of the small one, now with your words in them.
import { h } from '../reader/set.js';
import { bodyOf, LONG, nameOf, SUNK, unsaid } from './laid.js';
import { pictureIn } from './picture.js';
import { DEF, LEAD, pieces } from './setting.js';

const BITS = { em: 1, strong: 2, both: 3, u: 4, mark: 8, strike: 16, sc: 32 };
function wrap(text, mask) {
  let node = text;
  if (mask & 1) node = h('em', null, node);
  if (mask & 2) node = h('strong', null, node);
  if (mask & 4) node = h('u', null, node);
  if (mask & 8) node = h('mark', null, node);
  if (mask & 16) node = h('s', null, node);
  if (mask & 32) node = h('span', { class: 'sc' }, node);
  return node;
}
// Paragraph-level inline marks for the slice around position a, cached per sheet.
function paraInfo(text, a, cache) {
  let start = text.lastIndexOf('\n', a - 1) + 1;
  while (start > 0) {
    const prevEnd = start - 1, prevStart = text.lastIndexOf('\n', prevEnd - 1) + 1, prev = text.slice(prevStart, prevEnd);
    if (!prev.trim() || /^#{1,3}\s|^\s*(\*\s?\*\s?\*|#)\s*$/.test(prev) || DEF.test(prev) || pictureIn(prev)) break;
    start = prevStart;
  }
  if (cache.has(start)) return cache.get(start);
  let end = text.indexOf('\n', a); if (end < 0) end = text.length;
  while (end < text.length) {
    const nextStart = end + 1, nextEnd = text.indexOf('\n', nextStart), next = text.slice(nextStart, nextEnd < 0 ? text.length : nextEnd);
    if (!next.trim() || /^#{1,3}\s|^\s*(\*\s?\*\s?\*|#)\s*$/.test(next) || DEF.test(next) || pictureIn(next)) break;
    end = nextEnd < 0 ? text.length : nextEnd;
  }
  const ls = text.slice(start, end).split('\n'), leads = ls.map((l) => (LEAD.h.exec(l) || LEAD.q.exec(l) || LEAD.li.exec(l))?.[0].length || 0);
  const rows = ls.map((l, i) => l.slice(leads[i])), at = []; let offPos = start;
  for (let i = 0; i < ls.length; i++) { at.push(offPos + leads[i]); offPos += ls[i].length + 1; }
  const sum = []; let n = 0; for (const r of rows) { sum.push(n); n += r.length + 1; }
  const mapPos = (k) => { const idx = sum.findLastIndex((s) => s <= k); return at[idx] + k - sum[idx]; };
  const off = new Set(), masks = new Map(), isHead = /^#{1,3}\s/.test(ls[0]);
  for (const p of pieces(rows.join('\n'), 0, [], { open: !isHead })) {
    if (p.kind === 'esc') { off.add(mapPos(p.from)); continue; }
    if (p.kind === 'note' || p.kind === 'ref') { for (let k = p.from; k < p.to; k++) off.add(mapPos(k)); continue; }
    if (p.a) for (let k = p.from; k < p.from + p.a; k++) off.add(mapPos(k));
    if (p.b) for (let k = p.to - p.b; k < p.to; k++) off.add(mapPos(k));
    const bit = BITS[p.kind];
    if (bit) for (let k = p.from + p.a; k < p.to - p.b; k++) { const pos = mapPos(k); masks.set(pos, (masks.get(pos) || 0) | bit); }
  }
  const info = { off, masks }; cache.set(start, info); return info;
}
// The words from a to z as the page shows them: without signs, formatting set as it prints.
function runs(text, seen, a, z, cache) {
  const { off, masks } = paraInfo(text, a, cache);
  const out = []; let now = '', mask = 0;
  const shut = () => { if (now) out.push(mask ? wrap(now, mask) : now); now = ''; };
  for (let i = a; i < Math.min(z, text.length); i++) {
    if (seen[i] === '\0' || off.has(i)) continue;
    const m = masks.get(i) || 0;
    if (m !== mask) { shut(); mask = m; }
    now += text[i] === '|' ? ' ' : text[i];
  }
  shut(); return out;
}
/** c: a chapter, page: one of its leaves(), pictures: the name of a picture -> its address */
export function sheet(c, page, pictures) {
  const text = bodyOf(c), seen = unsaid(text), cache = new Map(), out = [], titled = page.lines[SUNK]?.title; let skip = 0;
  if (titled) out.push(h('p', { class: 'held-name', dir: 'auto' }, nameOf(c))); else if (nameOf(c)) out.push(h('p', { class: 'held-head', dir: 'auto' }, nameOf(c)));   // over the pages that follow, as in a book
  page.lines.slice(titled ? SUNK + 1 : 0, LONG).forEach((l) => {
    if (skip) { skip--; return; } if (!l) { out.push(h('p')); return; } if (l.stars) { out.push(h('p', { class: 'held-stars' }, '* * *')); return; }
    if (l.picture) { const p = pictureIn(text.slice(l.at).split('\n', 1)[0]), img = p && h('img', { src: pictures(p.name), alt: '' }); img?.addEventListener('error', () => img.remove()); out.push(h('p', { class: 'held-picture' }, img)); skip = l.picture - 1; return; }
    out.push(h('p', { class: (l.head ? 'head ' : '') + (l.item ? 'item ' : '') + (l.goes ? 'goes' : ''), dir: l.right ? 'rtl' : 'ltr', style: `padding-inline: ${(l.in / 58 * 100).toFixed(1)}% ${l.quote ? '8.6%' : '0'}` }, ...runs(text, seen, l.at, l.to, cache)));
  });
  return h('div', { class: 'held-page', 'aria-hidden': 'true' }, ...out);
}
