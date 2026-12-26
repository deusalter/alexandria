// The days of a manuscript as an open book: where its leaves, its covers and the names around it go. The drawing itself is
// looked at in ui-writing-days.
import assert from 'node:assert/strict';
import { around, bind, dayAt, leafAt } from '../ui/studio/book.js';

let failed = 0; const { equal, deepEqual, ok } = assert;
const check = (name, fn) => { try { fn(); console.log(`PASS: ${name}`); } catch (e) { failed++; console.log(`FAIL: ${name} — ${String(e?.message || e).replace(/\s+/g, ' ')}`); } };
const iso = (n) => new Date(n * 864e5).toISOString().slice(0, 10), num = (d) => Date.parse(d) / 864e5, day = (d, written, more = {}) => ({ day: d, written, out: 0, ...more });
const every = (from, count, by, words, more) => Array.from({ length: count }, (_, i) => day(iso(num(from) + i * by), words, more?.(i)));
const place = { x: 640, y: 600, R: 500, k: 1 }, how = { wide: (t) => t.length * 8, high: 21, gap: 40, W: 1280 };
const inside = (b) => { let last = b.from; for (const l of b.leaves) { ok(l.a <= last + 1e-9 && l.a > b.to, `${l.kind} at ${l.a}`); last = l.a; } };

check('before the first day there are two covers; the first day is one leaf between them', () => {
  const none = bind({ days: [] }); deepEqual([none.leaves, none.days, none.marks], [[], [], []]); ok(none.from > 90 && none.to < 90);
  const one = bind({ days: [day('2026-12-22', 230, { out: 18 })] }); deepEqual(one.leaves.map((l) => l.kind), ['first']); inside(one); deepEqual(one.marks.map((m) => m.text), ['December']); ok(one.from - one.to < 60, 'a thin book stands half closed');
});
check('a book opens as it grows, lies flat at the most, and keeps every leaf between its covers in the order of the days', () => {
  let wide = 0; for (const n of [3, 20, 400, 1500]) { const b = bind({ days: every('2022-02-11', n, 1, 600, (i) => ({ out: i % 5 ? 0 : 900, came: i === 2 ? { pasted: 3000 } : undefined })) }); inside(b); ok(b.from - b.to >= wide && b.from - b.to < 180); wide = b.from - b.to; equal(b.days.length, n); }
});
check('a length you want moves only the covers', () => {
  const days = every('2026-01-05', 40, 3, 700), a = bind({ days }), b = bind({ days, target: { words: 90000, left: 62000 } }), done = bind({ days, target: { words: 20000, left: 0 } });
  equal(a.leaves.length, b.leaves.length); ok(b.leaves.at(-1).a - b.to > 60, 'the rest is open'); ok(a.leaves.at(-1).a - a.to < 5); deepEqual(done, a);
  const first = [day('2026-12-22', 500)], thin = bind({ days: first }), far = bind({ days: first, target: { words: 90000, left: 89500 } }); equal(far.from, thin.from, 'the left-hand cover stays'); ok(thin.from < 120 && far.to < 10); inside(far);
});
check('a year of only cuts leaves stubs, words from elsewhere are told apart, and a few words mended are no leaf cut', () => {
  const b = bind({ before: 120000, days: every('2026-01-05', 50, 7, 0, () => ({ out: 400 })) }); equal(b.leaves.filter((l) => l.kind === 'before').length, 600); equal(b.leaves.filter((l) => l.kind === 'cut').length, 150); inside(b);
  deepEqual(bind({ days: [day('2026-01-05', 0, { out: 9 })] }).leaves.map((l) => l.kind), ['cut']); deepEqual(bind({ days: [day('2026-01-05', 0, { elsewhere: 300, untold: { added: 200, out: 30 } })] }).leaves.map((l) => l.kind), ['first', 'came', 'came']);
});
check('months stand around a year and years around several; no two names touch, and none leaves the page', () => {
  const year = bind({ days: every('2026-01-05', 120, 3, 500) }); equal(year.marks.length, 12); const five = bind({ days: every('2022-02-11', 590, 3, 500) }); deepEqual(five.marks.map((m) => m.text), ['2022', '2023', '2024', '2025', '2026']);
  deepEqual(bind({ days: every('2025-12-01', 130, 3, 500) }).marks.filter((m) => /Dec|Jan/.test(m.text)).map((m) => m.text), ['December 2025', 'January', 'December 2026']);
  for (const [b, least] of [[year, 12], [five, 5], [bind({ before: 130000, days: every('2026-01-05', 50, 7, 90) }), 10], [bind({ days: every('2026-01-05', 12, 30, 90) }), 4]]) {
    const l = around(b.marks, place, how); ok(l.length >= least, `${l.length} names`); for (const m of l) { ok(m.x >= 4 && m.x + how.wide(m.text) <= 1280 - 4, m.text); for (const o of l) if (o !== m) ok(o.x > m.x + how.wide(m.text) || m.x > o.x + how.wide(o.text) || Math.abs(o.y - m.y) >= how.high - 1, `${m.text} and ${o.text}`); }
  }
});
check('the pointer finds the day whose leaf it is on, and none beside the book', () => {
  const b = bind({ days: every('2026-01-05', 60, 4, 700) }); for (const i of [0, 17, 31, 59]) for (const t of [.4, .7, .98]) { const [x, y] = leafAt(place, b.days[i].at).at(t); equal(dayAt(b, place, x, y), i, `day ${i} at ${t}`); }
  equal(dayAt(b, place, 640, 20), -1); equal(dayAt(b, place, 640, 595), -1); equal(dayAt(bind({ days: [] }), place, 640, 300), -1);
});
console.log('failed: ' + failed); process.exit(failed ? 1 : 0);
