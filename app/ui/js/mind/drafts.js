/* Beside a note on somebody in a draft of yours: their line through it, as People draws it, and the chapters they come in. */
import { h, shape } from '../dom.js';
import { coming, slot } from '../themes.js';
import { ask } from './folders.js';

const FEW = 8; // chapters that are named; more than these are numbers

/** → [{ el }], for the margin; none when nobody in a draft goes by the name of this note. */
export async function draftsOf(path) {
  const { drafts } = await ask('/api/notes/chapters', { path }).catch(() => ({ drafts: [] }));
  if (!drafts.length) return [];
  const [drawing] = await Promise.all([import('../../studio/strand.js'), coming('strand')?.catch(() => {})]); // then the plain one
  return drafts.flatMap(d => [{ el: h('h3', null, d.title) }, { el: h('div', { class: 'mg-draft' }, strand(d, drawing), chapters(d)) }]);
}
const LONG = 244; // units: as wide as the margin
function strand({ name, chapters }, { thickness, yarn }) {
  const all = chapters.reduce((n, c) => n + Math.max(1, c.size), 0),
    hits = [];
  let from = 0;
  for (const c of chapters) {
    for (const at of c.at) hits.push(((from + Math.min(at, c.size)) / all) * LONG);
    from += Math.max(1, c.size);
  }
  const dens = thickness(hits, chapters.length > 6 ? 2.6 : 4),
    most = Math.max(...hits.map(dens)),
    gain = Math.max(1.25, Math.min(3.1, 6.2 / most ** 0.62)),
    g = shape('g');
  slot('strand', g, { from: hits[0], to: Math.max(hits.at(-1), hits[0] + 1), hits, half: x => Math.min(6.4, gain * dens(x) ** 0.62), seed: [...name].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 997, 7), unit: 1, kind: 'people', scale: 1 }, yarn);
  const svg = shape('svg', { class: 'mg-strand', viewBox: `-8 -9 ${LONG + 16} 18`, 'aria-hidden': 'true' });
  svg.append(g);
  return svg;
}
/** The words they are named with there bring you to the place. */
const toPlace = (d, c) => `#studio/${d.id}/${c.chapter}?` + new URLSearchParams({ at: c.words });
function chapters(d) {
  const there = d.chapters.filter(c => c.at.length),
    named = there.length <= FEW,
    own = c => c.title && c.title !== 'Chapter ' + c.n,
    said = c => (own(c) ? c.title : 'Chapter ' + c.n);
  if (named) return h('ol', null, there.map(c => h('li', null, h('a', { href: toPlace(d, c) }, own(c) ? h('i', null, c.n) : null, said(c)))));
  // One after the other they are a run: 1, 4–9, 12.
  const runs = [];
  for (const c of there) if (runs.at(-1)?.at(-1).n === c.n - 1) runs.at(-1).push(c);
    else runs.push([c]);
  const one = c => h('a', { href: toPlace(d, c), title: said(c), 'aria-label': own(c) ? `${c.n}, ${c.title}` : 'Chapter ' + c.n }, c.n);
  return h('p', null, runs.flatMap((r, i) => [i ? ', ' : '', one(r[0]), ...(r.length > 1 ? [r.length > 2 ? '–' : ', ', one(r.at(-1))] : [])]));
}
