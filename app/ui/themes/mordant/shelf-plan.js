// Where every book stands on Mordant's shelf. Arithmetic only: shelf.js draws what this decides.
//
// Up to six books all face you. While one row holds everything, the chosen book faces you, then the ones being read,
// then the most used, for as long as there is room. After that the books stand in a case of two to four rows that fits
// the window, and past that in a case that scrolls.

const FACE = .66;                                   // a cover's width for its height
const tall = (mm) => (mm > 240 ? 240 + (mm - 240) * .4 : Math.max(165, mm)); // an atlas stands out, but dwarfs nobody

/** How many lines a title takes along a spine of this length. A word longer than the spine is broken. */
export function linesOf(title, px, length, measure) {
  const gap = measure(' ', px);
  let n = 1, x = 0;
  for (const word of title.split(/\s+/)) {
    const m = measure(word, px);
    if (m > length) { const parts = Math.ceil(m / (length * .92)); n += parts - (x ? 0 : 1); x = m - (parts - 1) * length * .92; continue; }
    if (x && x + gap + m > length) { n++; x = m; } else x += (x ? gap : 0) + m;
  }
  return n;
}

/** books: [{ id, title, mm, thick, reading, marks, times, came }]; groups: [{ name, ids }] in order.
    W, H: the room, and caseH: the room for a case, which leaves a smaller strip below it; u: one unit; chosen: an id; still: the chosen book does not change who faces you.
    measure(text, px): its width on a spine.
    Returns { mode: 'faces' | 'row' | 'case', rows: [{ books: [{ id, x, w, h, px, lines, face }], names: [{ x, name }] }],
    rowH, growth (room for plants), base (room under the line), width, scrolls }. */
export function plan({ books, groups, W, H, caseH = H, u, chosen, still, measure }) {
  const by = new Map(books.map((b) => [b.id, b]));
  const sets = groups.map((g) => ({ name: g.name, books: g.ids.map((id) => by.get(id)).filter(Boolean) })).filter((g) => g.books.length);

  function lay(mode, rowH, growth, base, facing = new Set()) {
    const top = Math.min(420 * u, rowH - growth - base), k = top / 250;
    let row = { books: [], names: [] }, x = 0, named = -Infinity;
    const rows = [row], wide = (mode === 'faces' ? 28 : 12) * u;
    for (const g of sets) {
      let first = true;
      for (const b of g.books) {
        const face = mode === 'faces' || facing.has(b.id);
        let h = Math.min(top, tall(b.mm || 200) * k), px = (mode === 'row' ? Math.max(15, Math.min(18, (b.thick || 20) * .34)) : Math.max(13, Math.min(17, 13 + (top / u - 150) * .04))) * u, lines = 1, w = h * FACE;
        if (!face) {
          const fit = () => { lines = linesOf(b.title, px, h - 18 * u, measure); };
          fit();
          if (lines > 2) { h = top; fit(); }                    // a long title makes a tall book
          if (lines > 3 && px > 13 * u) { px = 13 * u; fit(); }
          lines = Math.min(12, lines);
          w = Math.max((b.thick || 20) * k * 1.02, px * (.62 + 1.12 * lines) + 3 * u);
        }
        const last = row.books.at(-1);
        const gap = !last ? 0 : first && mode !== 'faces' ? 16 * u : face || last.face ? wide : 3 * u;
        if (mode !== 'row' && last && x + gap + w > W) { row = { books: [], names: [] }; rows.push(row); x = 0; named = -Infinity; first = true; } else x += gap;
        // A group that runs on is named again only in a row that would otherwise name nothing.
        const runsOn = first && b !== g.books[0];
        if (runsOn) row.later = g.name;
        if (first && !runsOn && g.name && x > named) { row.names.push({ x, name: g.name }); named = x + measure(g.name, 15 * u) + 14 * u; }
        first = false;
        row.books.push({ id: b.id, x, w, h, px, lines, face });
        x += w; row.end = x;
      }
    }
    for (const r of rows) { if (r.later && !r.names.length) r.names.push({ x: 0, name: r.later }); delete r.later; }
    return { mode, rows, rowH, growth, base, width: Math.max(0, ...rows.map((r) => r.end || 0)) };
  }

  if (books.length <= 6) { const p = lay('faces', H, 120 * u, 40 * u); if (p.rows.length === 1) return p; }
  const row = (facing) => lay('row', H, 130 * u, 40 * u, facing);
  let p = row();
  if (p.width <= W) {
    const use = (b) => (b.id === chosen && !still ? 1e9 : 0) + (b.reading ? 1e6 : 0) + (b.marks || 0) * 10 + (b.times || 0);
    const facing = new Set();
    for (const b of [...books].sort((a, c) => use(c) - use(a) || String(c.came || '').localeCompare(String(a.came || '')))) {
      const q = row(new Set([...facing, b.id]));
      if (q.width > W) break;
      facing.add(b.id); p = q;
    }
    return p;
  }
  const over = 20 * u; // the plants of the first row need air above them
  // Two to four rows fill the window: in as few as will do, with the books as tall as they can be. What is left over goes to the plants.
  for (const n of [2, 3, 4]) {
    const h = (caseH - over) / n, base = 30 * u, low = (n === 2 ? 150 : 112) * u, high = h - base - (n === 2 ? 58 : 30) * u;
    if (high < low) break;
    const at = (top) => lay('case', h, h - base - top, base);
    if (at(low).rows.length > n + 1) continue; // one row too many may still go: a little taller, a title takes fewer lines
    for (let top = high; top >= low; top -= 6 * u) { p = at(top); if (p.rows.length <= n) return { ...p, over }; }
  }
  return { ...lay('case', 176 * u, 26 * u, 30 * u), over, scrolls: true };
}

/** The book straight above (by = -1) or below (by = 1) this one, or null. */
export function beside(p, id, by) {
  const at = p.rows.findIndex((r) => r.books.some((b) => b.id === id)), to = p.rows[at + by];
  if (at < 0 || !to) return null;
  const b = p.rows[at].books.find((x) => x.id === id), mid = b.x + b.w / 2;
  return to.books.reduce((best, x) => (Math.abs(x.x + x.w / 2 - mid) < Math.abs(best.x + best.w / 2 - mid) ? x : best)).id;
}
