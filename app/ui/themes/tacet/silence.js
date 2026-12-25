// The days between two days of your daybook, as an orchestra's part prints them: rests on a staff. They are as long as the
// silence, and a month of it fills the line. Up to eight days are counted out as in old parts, a block of two spaces for
// four days, one of one space for two, a hanging one for a single day; more are one long bar, and every month has its own.
const NS = 'http://www.w3.org/2000/svg', MONTH = 31, GAP = 8;
const px = (n) => `calc(${n} * var(--u))`;

/** A sheet as wide as its column. Everything on it is a rectangle, so that it is as sharp and as large as the letters beside it. */
function sheet(row, cls) {
  const el = document.createElementNS(NS, 'svg'); el.setAttribute('class', cls); el.setAttribute('aria-hidden', 'true'); row.append(el);
  return (kind, x, y, width, height) => { const r = document.createElementNS(NS, 'rect'); r.setAttribute('class', kind); Object.assign(r.style, { x, y, width, height }); el.append(r); };
}

/** Draws the rests of as many days as the row says, under it. */
export function silence(row) {
  if (row.querySelector(':scope > .t-silence')) return;
  const n = Number(row.dataset.silence), staff = sheet(row, 't-silence'), put = sheet(row, 't-silence of');
  for (let i = 0; i < 5; i++) staff('line', 0, px(i * GAP), '100%', px(1));
  staff('line', `calc(100% - ${px(1)})`, 0, px(1), px(4 * GAP + 1));
  if (n <= 8) {
    let x = 0; const sign = (wide, high) => { put('rest', px(x), px(GAP + .5), px(wide), px(high)); x += wide + 9; };
    for (let k = n >> 2; k > 0; k--) sign(7, 2 * GAP);
    if (n & 2) sign(7, GAP);
    if (n & 1) sign(13, GAP / 2 + .5);
    return;
  }
  const full = Math.max(n, MONTH);
  for (let from = 0; from < n; from += MONTH) {
    const a = from / full * 100, b = Math.min(n, from + MONTH) / full * 100, right = `calc(${b.toFixed(2)}% - ${px(from + MONTH < n ? 5 : 2)})`;
    put('rest', a.toFixed(2) + '%', px(1.5 * GAP), `calc(${(b - a).toFixed(2)}% - ${px(from + MONTH < n ? 5 : 2)})`, px(GAP + 1));
    for (const x of [a.toFixed(2) + '%', right]) put('rest', x, px(GAP), px(2), px(2 * GAP + 1));
  }
}
