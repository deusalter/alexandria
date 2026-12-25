// A folder of notes, as a line of music that runs down the margin: a note that leads to another on this page is tied to it,
// and one that leads elsewhere has the short open tie of a note that is left to ring. Every row draws its own piece of the
// ties that pass it, stretched to its height: so nothing is measured, and nothing is done while you scroll.
import { api } from '../../js/archive.js';

const NS = 'http://www.w3.org/2000/svg', WIDE = 48, HEAD = .3; // about where in a row its title stands
const svg = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent?.append(e); return e; };
const pathOf = (row) => decodeURIComponent(row.getAttribute('href').replace(/^#human-memory\/n\//, '').split('?')[0]);

/** Which rows are tied, as [from, to] with from above to, and which lead elsewhere: from the notes that each leads to. */
export function tiesOf(paths, leads) {
  const at = new Map(paths.map((p, i) => [p, i])), pairs = new Map(), open = new Set();
  leads.forEach((all, i) => { for (const to of all) { const j = at.get(to); if (j == null) open.add(i); else if (j !== i) pairs.set(Math.min(i, j) + ' ' + Math.max(i, j), [Math.min(i, j), Math.max(i, j)]); } });
  return { pairs: [...pairs.values()], open };
}

/** How far out each tie runs: outside the shorter ones it passes, four at most beside each other. Where that is not enough
    room the longer ones are broken, as at the end of a line: an open tie at each end, and nothing between. */
export function laneOf(pairs) {
  const lanes = new Map();
  for (const p of pairs.toSorted((a, b) => a[1] - a[0] - (b[1] - b[0]) || a[0] - b[0])) {
    let lane = 0; for (const [q, l] of lanes) if (q[0] < p[1] && q[1] > p[0]) lane = Math.max(lane, l + 1);
    if (lane < 4) lanes.set(p, lane);
  }
  return lanes;
}

/** The piece of a tie from row a to row b that lies between two heights, counted in rows: thin at its ends, as engraved. */
function piece([a, b], lane, from, to) {
  const deep = 9 + 8 * lane, left = [], right = [];
  for (let k = 0; k <= 12; k++) {
    const s = k / 12, soft = from === a ? s * s : to === b ? 1 - (1 - s) ** 2 : s, t = (from + (to - from) * soft - a) / (b - a), bow = Math.max(0, 4 * t * (1 - t)), x = 10 + deep * bow ** .5, w = .8 + 2.6 * bow ** .8;
    left.push(`${(x - w / 2).toFixed(2)} ${soft.toFixed(4)}`); right.push(`${(x + w / 2).toFixed(2)} ${soft.toFixed(4)}`);
  }
  return `M${left.join('L')}L${right.reverse().join('L')}Z`;
}

function draw(rows, { pairs, open }) {
  const lanes = laneOf(pairs), whole = [...lanes.keys()], tied = new Set(whole.flat()), broken = new Set(pairs.filter((p) => !lanes.has(p)).flat());
  rows.forEach((row, i) => {
    row.querySelectorAll(':scope > :is(.t-tie, .t-tied)').forEach((e) => e.remove());
    for (const [cls, from, to] of [['up', i - HEAD, i], ['down', i, i + 1 - HEAD]]) {
      const here = whole.filter(([a, b]) => a < to && b > from); if (!here.length) continue;
      const el = svg('svg', { class: 't-tie ' + cls, viewBox: `0 0 ${WIDE} 1`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
      for (const p of here) svg('path', { d: piece(p, lanes.get(p), from, to), 'data-tie': p.join(' ') }, el);
      row.append(el);
    }
    if (!tied.has(i) && !open.has(i) && !broken.has(i)) return;
    const el = svg('svg', { class: 't-tied', viewBox: `0 0 ${WIDE} 26`, 'aria-hidden': 'true' }); svg('ellipse', { cx: 7, cy: 13, rx: 6.6, ry: 4.4, transform: 'rotate(-22 7 13)', 'data-head': i }, el);
    // The open tie keeps to the side where no other leaves the note.
    if (open.has(i) || broken.has(i)) { const up = whole.some(([a]) => a === i) && !whole.some(([, b]) => b === i) ? -1 : 1, y = (d) => 13 + up * d; svg('path', { class: 'open', 'data-open': i, d: `M12 ${y(5.5)}C17 ${y(11.6)} 27 ${y(11.6)} 32 ${y(5.5)}C27 ${y(8.8)} 17 ${y(8.8)} 12 ${y(5.5)}Z` }, el); }
    row.append(el);
  });
}

/** The leaf of a folder: ties its notes once they are there, and again when others come. */
export function ties(leaf) {
  let turn = 0, asked = '', said = [], drawn = [];
  const known = new Map(), leadsOf = async (path) => { try { const { links } = await api('GET', '/api/notes/links?path=' + encodeURIComponent(path)); return new Set(links.map((l) => l.resolvedPath).filter((p) => p && /\.(md|markdown|txt)$/i.test(p))); } catch { return new Set(); } };
  const look = async () => {
    const rows = [...([...leaf.querySelectorAll(':scope > .fp')].at(-1)?.querySelectorAll(':scope > a.fp-row') || [])], /* a page that is drawn again stands beside the old one for a moment */ first = rows[0], paths = rows.map(pathOf), mine = ++turn; if (!first) return;
    if (first !== said[0]) known.clear(); // the page was drawn again: something in the folder has changed
    said = rows; const wait = paths.filter((p) => !known.has(p));
    await Promise.all([0, 1, 2, 3].map(async () => { for (let p; mine === turn && leaf.isConnected && (p = wait.shift());) known.set(p, await leadsOf(p)); }));
    if (mine !== turn || !leaf.isConnected) return;
    const all = tiesOf(paths, paths.map((p) => known.get(p) || new Set())); drawn = all.pairs; draw(rows, all);
  };
  // What the row under your hand, or with the keyboard, is tied to.
  const show = (e) => {
    const row = e.type === 'pointerleave' || e.type === 'focusout' ? null : e.target.closest?.('a.fp-row'), i = row ? String(said.indexOf(row)) : ''; if (i === asked) return; asked = i;
    if (!i) return void leaf.querySelectorAll(':is(.t-tie, .t-tied) .on').forEach((x) => x.classList.remove('on'));
    const mine = drawn.filter((p) => p.includes(+i)), ends = new Set([+i, ...mine.flat()]);
    for (const x of leaf.querySelectorAll('[data-tie], [data-head], [data-open]')) x.classList.toggle('on', x.dataset.tie ? x.dataset.tie.split(' ').includes(i) : x.dataset.head ? ends.has(+x.dataset.head) : x.dataset.open === i);
  };
  for (const kind of ['pointerover', 'pointerleave', 'focusin', 'focusout']) leaf.addEventListener(kind, show, { passive: true });
  new MutationObserver((all) => { if (all.some((m) => [...m.addedNodes].some((n) => n.matches?.('.fp, a.fp-row')))) look(); }).observe(leaf, { childList: true, subtree: true });
  look();
}
