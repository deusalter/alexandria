// One page of a manuscript held up, so that it can be read: the lines of the small one, now with your words in them.
import { h } from '../reader/set.js';
import { bodyOf, LONG, nameOf, quiet, SUNK, unsaid } from './laid.js';
import { pictureIn } from './picture.js';
import { pieces } from './setting.js';

// The words from a to z as the page shows them: without signs, italics as italics.
function runs(text, seen, a, z) {
  const from = text.lastIndexOf('\n', a - 1) + 1, end = text.indexOf('\n', a), line = text.slice(from, end < 0 ? undefined : end), still = quiet(seen.slice(from, from + line.length)), off = new Set(), as = new Map();
  for (const p of pieces(line)) if (p.a) { for (let i = 0; i < p.a; i++) off.add(p.from + i).add(p.to - 1 - i); for (let i = p.from; i < p.to; i++) as.set(i, p.kind); }
  const out = []; let now = '', kind = ''; const shut = () => { if (now) out.push(kind ? h(kind === 'em' ? 'em' : 'strong', null, kind === 'both' ? h('em', null, now) : now) : now); now = ''; };
  for (let i = a - from; i < Math.min(z - from, line.length); i++) { if (still[i] === '\0' || still[i] === '\u0001' || off.has(i)) continue; const k = as.get(i) || ''; if (k !== kind) { shut(); kind = k; } now += line[i] === '|' ? ' ' : line[i]; }
  shut(); return out;
}
/** c: a chapter, page: one of its leaves(), pictures: the name of a picture -> its address */
export function sheet(c, page, pictures) {
  const text = bodyOf(c), seen = unsaid(text), out = [], titled = page.lines[SUNK]?.title; let skip = 0;
  if (titled) out.push(h('p', { class: 'held-name', dir: 'auto' }, nameOf(c))); else if (nameOf(c)) out.push(h('p', { class: 'held-head', dir: 'auto' }, nameOf(c)));   // over the pages that follow, as in a book
  page.lines.slice(titled ? SUNK + 1 : 0, LONG).forEach((l) => {
    if (skip) { skip--; return; } if (!l) { out.push(h('p')); return; } if (l.stars) { out.push(h('p', { class: 'held-stars' }, '* * *')); return; }
    if (l.picture) { const p = pictureIn(text.slice(l.at).split('\n', 1)[0]), img = p && h('img', { src: pictures(p.name), alt: '' }); img?.addEventListener('error', () => img.remove()); out.push(h('p', { class: 'held-picture' }, img)); skip = l.picture - 1; return; }
    out.push(h('p', { class: (l.head ? 'head ' : '') + (l.item ? 'item ' : '') + (l.goes ? 'goes' : ''), dir: l.right ? 'rtl' : 'ltr', style: `padding-inline: ${(l.in / 58 * 100).toFixed(1)}% ${l.quote ? '8.6%' : '0'}` }, ...runs(text, seen, l.at, l.to)));
  });
  return h('div', { class: 'held-page', 'aria-hidden': 'true' }, ...out);
}
