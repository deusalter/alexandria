/* Two texts of one page, drawn as one: what both have down the middle, and side by side where they part.
   For two computers' versions (places/versions.js) and for an earlier day of a page (places/days.js). */
import { h } from './dom.js';
import { iso, longDate, plain } from './mind/daybook.js';
import { blocksOf, draw } from './mind/markdown.js';
import { apartIn } from './two.js';

const FEW = 3; // paragraphs of what both have that stay in sight on each side of a fork
export const none = s => s === null || !s.trim();
const bare = s => s && s.replace(/^(\s*\n)+|(\n\s*)+$/g, ''); // empty lines at either end are kept, but not shown
export const clock = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
export const when = t => { if (!t) return ''; const day = iso(new Date(t)); return (day === iso() ? 'Today' : longDate(day)) + ', ' + clock(t); };

/** What both have, as the page itself is drawn, without the title that stands above it already.
    Only what stands near a fork is shown; the rest opens where you press it. whole: all of it is shown. */
export function same(text, { title, path, first, last, whole = false }) {
  const head = first && /^\s*# +(.+?)\s*(\n|$)/.exec(text), said = head && head[1] === title ? text.slice(head[0].length) : text;
  const all = /\.(md|markdown|txt)$/i.test(path) ? blocksOf(said).map(b => () => draw(b, said, plain)) : said.split('\n').filter(p => p.trim()).map(p => () => h('p', null, p));
  const el = h('div', { class: 'tw-same sheet' }), paras = list => list.map(f => f());
  const before = first ? 0 : FEW, after = last ? 0 : FEW;
  if (whole || all.length <= before + after + 1) el.append(...paras(all));
  else {
    const rest = all.slice(before, all.length - after);
    const more = h('button', { type: 'button', class: 'tw-more', 'aria-label': 'Show what is the same', onclick: () => {
      const got = paras(rest); more.replaceWith(...got); got[0].tabIndex = -1; got[0].focus({ preventScroll: true });
    } }, '…');
    el.append(...paras(all.slice(0, before)), more, ...paras(all.slice(all.length - after)));
  }
  return el;
}
/** One side of a fork: its words, with those the other has not marked. A dash where it has nothing. */
export const inside = (a, b, trim = true) => {
  const cut = trim ? bare : s => s;
  return h('span', null, none(a) ? h('i', { class: 'tw-none' }) : apartIn(cut(a), trim && none(b) ? null : cut(b)).map(([t, is]) => (is ? h('mark', null, t) : t)));
};
