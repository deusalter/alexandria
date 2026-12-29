/* What you look at stays where it is on the screen when a list is drawn anew, whatever has come or grown above it. So the place
   you are at is a row and how far down it stands, never the number of the scroll. At the very top there is nothing to hold: what
   comes is seen to come. */
const ROWS = '[data-id], a:is(.fp-row, .cs-one, .fp-file, .fp-print), .ns .sheet > .md-block', nameOf = x => x.dataset.id || x.getAttribute('href') || x.dataset.i; // a paragraph of a note: which one it is
const SOME = 12; // the first row may be the one that goes, so those after it are remembered too

/** What scrolls: the box, or in a narrow window the page round it. */
const scrolls = box => { for (let x = box; x; x = x.parentElement) if (/auto|scroll/.test(getComputedStyle(x).overflowY)) return x; return box; };

/** Where you are in a box that scrolls: { top, seen: [[name, how far down]] }. It can be kept as JSON. */
export function inSight(box, rows = ROWS, name = nameOf) {
  const list = box; box = scrolls(box);
  const at = { top: box.scrollTop, seen: [] };
  if (at.top <= 0) return at;
  const { top, bottom } = box.getBoundingClientRect();
  for (const x of list.querySelectorAll(rows)) {
    const r = x.getBoundingClientRect();
    if (r.bottom <= top || !r.height || !name(x)) continue;
    if (r.top >= bottom || at.seen.length === SOME) break;
    at.seen.push([name(x), r.top - top]);
  }
  return at;
}

/** Puts the box back there. at: what inSight gave, or a number. A box that holds only the rows round its place brings one by
    its name (box._bring), or null. */
export function putBack(box, at, rows = ROWS, name = nameOf) {
  const { top, seen } = typeof at === 'object' && at ? at : { top: at || 0, seen: [] };
  const list = box; box = scrolls(box);
  let row = null, y = 0;
  if (seen.length) {
    const all = list._bring ? null : new Map([...list.querySelectorAll(rows)].reverse().map(x => [name(x), x])); // reversed: the first of a name counts
    for (const [n, down] of seen) if ((row = all ? all.get(n) : list._bring(n))) { y = down; break; }
  }
  if (!row) { box.scrollTop = top; return; }
  const off = () => row.getBoundingClientRect().top - box.getBoundingClientRect().top - y;
  // Heights are only guessed as long as they are not seen, and what you read may be far down in its row. So it is laid out now, with
  // those that will be next above it: were they to grow a moment later, the browser would make up for it only by whole pixels.
  const near = [row];
  if (getComputedStyle(row).contentVisibility === 'auto')
    for (let x = row, high = 2.5 * box.clientHeight; high > 0 && (x = x.previousElementSibling);) { near.push(x); high -= x.offsetHeight; }
  for (const x of near) x.style.contentVisibility = 'visible';
  box.scrollTop += off();
  const put = box.scrollTop;
  // If you have moved by the second frame, you stay where you are.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (box.isConnected && row.isConnected && box.scrollTop === put && Math.abs(off()) > .5) box.scrollTop += off();
    for (const x of near) x.style.contentVisibility = '';
  }));
}

/* A place that is drawn again whole may have more boxes that scroll than its page, and some are filled only later. Those that say
   data-held="<a name>" are remembered before it goes, and each is put back by the place itself, once its rows are there. */
let held = new Map();
/** What belongs to the page: with the page itself also what stands in the left bar for it. */
const rootsOf = (root) => {
  const all = !root ? [] : Array.isArray(root) ? root : [root];
  const rail = all.some((r) => r.id === 'main') ? document.getElementById('rail-here') : null;
  return rail && !all.some((r) => r.contains(rail)) ? [...all, rail] : all;
};
export function remember(root) {
  if (!root) return void (held = new Map());
  for (const r of rootsOf(root)) for (const x of r.querySelectorAll('[data-held]')) {
    if (x.scrollTop > 0) held.set(x.dataset.held, inSight(x));
    else if (x.childElementCount) held.delete(x.dataset.held); // you are at its top. One without rows waits for them still: drawn twice at once
  }
}
/** Plain object of every [data-held] scroll position inside root, for history entries. */
export function captureHeld(root) {
  if (!root) return null;
  const out = {};
  let any = false;
  for (const r of rootsOf(root)) for (const x of r.querySelectorAll('[data-held]')) {
    if (x.scrollTop > 0) { out[x.dataset.held] = inSight(x); any = true; }
  }
  return any ? out : null;
}
/** Seeds recall() from a saved history entry's held scroll map before mounting a restored place. */
export function seedHeld(map) {
  held = new Map();
  if (!map || typeof map !== 'object') return;
  for (const [k, v] of Object.entries(map)) if (v) held.set(k, v);
}
/** Puts a box back, once. Whether it was remembered. */
export function recall(box) {
  const at = held.get(box.dataset.held);
  held.delete(box.dataset.held);
  if (at) putBack(box, at);
  return !!at;
}
