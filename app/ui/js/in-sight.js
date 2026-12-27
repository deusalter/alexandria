/* What you look at stays where it is on the screen when a list is drawn anew, whatever has come or grown above it. So the place
   you are at is a row and how far down it stands, never the number of the scroll. At the very top there is nothing to hold: what
   comes is seen to come. */
const ROWS = '[data-id], a:is(.fp-row, .cs-one, .fp-file, .fp-print)', nameOf = x => x.dataset.id || x.getAttribute('href');
const SOME = 12; // the first row may be the one that goes, so those after it are remembered too

/** Where you are in a box that scrolls: { top, seen: [[name, how far down]] }. It can be kept as JSON. */
export function inSight(box, rows = ROWS, name = nameOf) {
  const at = { top: box.scrollTop, seen: [] };
  if (at.top <= 0) return at;
  const { top, bottom } = box.getBoundingClientRect();
  for (const x of box.querySelectorAll(rows)) {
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
  let row = null, y = 0;
  if (seen.length) {
    const all = box._bring ? null : new Map([...box.querySelectorAll(rows)].reverse().map(x => [name(x), x])); // reversed: the first of a name counts
    for (const [n, down] of seen) if ((row = all ? all.get(n) : box._bring(n))) { y = down; break; }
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
