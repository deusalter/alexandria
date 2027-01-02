#!/usr/bin/env node
// Where the books stand on Mordant's shelf, for no books, a few, a row, a case and a case that scrolls.
import { plan, layGrid, linesIn, linesOf, beside, standAt } from '../ui/js/shelf-plan.js';
import { createRunner } from './ui-harness.mjs';

const runner = createRunner(), ok = (c, m) => { if (!c) throw new Error(m); };
const measure = (t, px) => t.length * px * .5;
const TITLES = ['Walden', 'On the Origin of Species', 'Moby-Dick', 'The Narrow Road to the Deep North', 'Ulysses', 'Species of Spaces and Other Pieces', 'Kunstformen der Natur', 'Nox'];
const shelf = (n) => Array.from({ length: n }, (_, i) => ({ id: 'w' + i, title: TITLES[i % TITLES.length], mm: 180 + (i * 37) % 90, thick: 10 + (i * 13) % 45, marks: (i * 7) % 90, times: i % 3, came: '2026-01-' + String(1 + i % 28).padStart(2, '0') }));
const lay = (n, o = {}) => { const books = shelf(n); return plan({ books, groups: o.groups || [{ name: '', ids: books.map((b) => b.id) }], W: 1176, H: 450, caseH: 560, u: 1, chosen: 'w0', measure, ...o }); };
const all = (p) => p.rows.flatMap((r) => r.books);

await runner.check('an empty shelf has one empty row', () => { const p = lay(0); ok(p.rows.length === 1 && !all(p).length && p.width === 0, JSON.stringify(p)); });
await runner.check('up to six books all face you', () => { for (const n of [1, 3, 5]) { const p = lay(n); ok(p.mode === 'faces' && all(p).every((b) => b.face), n + ' books: ' + p.mode); } });
await runner.check('one row while it holds everything, and the chosen book faces you', () => {
  for (const c of ['w0', 'w7', 'w9']) { const p = lay(10, { chosen: c }); ok(p.mode === 'row' && p.rows.length === 1, p.mode); ok(all(p).find((b) => b.id === c).face, c + ' shows its spine'); ok(all(p).some((b) => !b.face), 'some stand'); }
});
await runner.check('a book without a picture faces you only where its title has room', () => {
  const books = shelf(8).map((b, i) => ({ ...b, least: i === 0 || i === 3 ? 110 : 0 })), at = (H) => plan({ books, groups: [{ name: '', ids: books.map((b) => b.id) }], W: 1000, H, caseH: H + 60, u: 1, chosen: 'w0', measure });
  const low = all(at(300)), high = all(at(420)); ok(!low.some((b) => b.face && ['w0', 'w3'].includes(b.id)), 'its cover is too narrow'); ok(low.some((b) => b.face), 'no other takes its place'); ok(high.find((b) => b.id === 'w0').face, 'there is room, and it shows its spine');
  const few = (n, o) => { const some = shelf(n).map((b) => ({ ...b, least: 170 })); return plan({ books: some, groups: [{ name: '', ids: some.map((b) => b.id) }], W: 740, H: 330, caseH: 420, u: 1, chosen: 'w0', air: 60, measure, ...o }); };
  for (const n of [1, 4, 6]) { ok(!all(few(n)).some((b) => b.face), `${n} books: a title in pieces`); ok(all(few(n, { W: 1300, H: 520, caseH: 600 })).some((b) => b.face), `${n} books: there is room, and none faces you`); }
});
await runner.check('in a low window a few books stand as tall as many, and face you while they fit', () => {
  for (const n of [1, 3, 4, 6]) for (const [H, caseH] of [[164, 290], [200, 350]]) for (const air of [60, 130]) { const p = lay(n, { W: 540, H, caseH, air }), low = Math.min(...all(p).map((b) => b.h)); ok(p.mode === 'case' && !p.scrolls && p.rows.length === 1 && low > 140, `${n} books at ${H}: ${p.mode}, ${p.rows.length} rows, ${low.toFixed()} high`); ok(all(p).filter((b) => b.face).length >= Math.min(n, 2), n + ' books show their spines'); }
});
await runner.check('in a low window ten books stand as tall as they can, not in a row of small ones', () => {
  const tallest = (p) => Math.max(...all(p).map((b) => b.h)), p = lay(10, { W: 540, H: 200, caseH: 290, air: 60 }); ok(p.mode === 'case' && !p.scrolls, `${p.mode}, ${p.rows.length} rows`); ok(tallest(p) > 180, `only ${tallest(p).toFixed()} high`);
  const same = lay(10, { W: 1176, H: 200, caseH: 200, air: 60 }); ok(same.mode === 'row', 'a case would have no more room here');
});
await runner.check('on the first shelf, choosing a book moves nothing', () => { const a = lay(10, { chosen: 'w1', still: true }), b = lay(10, { chosen: 'w8', still: true }); ok(JSON.stringify(a) === JSON.stringify(b), 'the books moved'); });
await runner.check('a case fits the window while it can, then scrolls', () => {
  const mid = lay(70), many = lay(500); ok(mid.mode === 'case' && mid.rows.length <= 4 && mid.rows.length * mid.rowH + mid.over <= 560, `${mid.rows.length} rows of ${mid.rowH}`);
  for (const H of [390, 410, 458, 490, 590]) { const p = lay(500, { H, caseH: H + 90 }), tall = Math.max(...all(p).map((b) => b.h)); ok(tall >= 118, `books only ${tall.toFixed()} high in a window of ${H + 90}`); }
  ok(many.scrolls && many.rows.length > many.shown, `${many.rows.length} rows, ${many.shown} shown`);
});
await runner.check('a shelf or a grid that scrolls has whole rows in its window, wherever a book brings it', () => {
  const cells = (o) => layGrid({ least: 136, most: 720, across: 12, down: 8, tall: (w) => w * .62 + 66, ...o }), low = (o) => layGrid({ least: 260, most: 1184, across: 48, down: 2, tall: () => 70, middle: false, ...o });
  for (const make of [plan, cells, low]) for (const n of [150, 500]) for (const [W, H, u] of [[960, 370, 1], [1176, 450, 1], [1800, 640, 1.167], [2400, 900, 1.5]]) for (const sets of [1, 9]) {
    const books = shelf(n), caseH = H + 90 * u, groups = Array.from({ length: sets }, (_, g) => ({ name: sets > 1 ? 'G' + g : '', ids: books.filter((_, i) => i % sets === g).map((b) => b.id) }));
    const p = make({ books, groups, W, H, caseH, u, chosen: 'w0', measure }), at = `${make.name || 'grid'}, ${n} books at ${W}, ${sets} groups`; if (!p.scrolls) continue;
    ok(Math.abs(p.shown * p.rowH - caseH) < p.shown / 64 + .01 && Number.isInteger(p.rowH * 64), `${at}: ${p.shown} rows of ${p.rowH} in ${caseH}`); ok(p.over <= Math.max(0, p.rowH - p.growth - Math.max(...p.rows[0].books.map((b) => b.h))) + .01, `${at}: at the top the last row is cut`);
    let s = 0; for (const i of [0, p.shown, p.rows.length - 1, 3, p.rows.length >> 1, 1, 0]) {
      const to = standAt(p, i, s); if (to != null) s = to; const first = s ? (s - p.over) / p.rowH : 0;
      ok(Math.abs(first - Math.round(first)) < .001, `${at}: stands at row ${first}`); ok(i >= first - .001 && i < first + p.shown, `${at}: row ${i} is not in sight`); ok(standAt(p, i, s) === null, `${at}: moves again for the same book`);
    }
    const last = p.rows.length - 1; ok(standAt(p, last, standAt(p, last, 0) - 1.9) === null, `${at}: a window of whole pixels stops short of the last row, and that counts as out of sight`);
  }
});
await runner.check('the last of several rows does not stand on the line below it, while there is room', () => {
  const cells = { least: 136, most: 720, across: 12, down: 8, tall: (w) => w * .62 + 66 }, covers = { least: 162, most: 560, across: 22, down: 14, head: 7, tall: (w) => (w - 30) * 1.5 }; let seen = 0;
  for (const how of [cells, covers]) for (const [W, H, u] of [[960, 370, 1], [1176, 450, 1], [1800, 640, 1.167], [2400, 900, 1.5]]) for (let n = 2; n < 60; n++) {
    const books = shelf(n), at = (less) => layGrid({ ...how, books, groups: [{ name: '', ids: books.map((b) => b.id) }], W, H: H - less, caseH: H + 90 * u - less, u }), whole = (q) => !q.scrolls && q.rows[0].books[0].w >= how.least * u, p = at(0); if (p.scrolls || p.rows.length < 2) continue;
    const under = (p.roomy ? H : H + 90 * u) - (p.over + p.rows.length * p.rowH - p.base); seen++;
    ok(under > 14 * u - .01 || !whole(at(14 * u)), `${n} books at ${W}: ${under.toFixed(1)} under the last of ${p.rows.length} rows`);
  }
  ok(seen > 50, seen + ' looked at');
});
await runner.check('a shelf scrolls only when it is taller than its room', () => {
  for (const [W, H, u] of [[1176, 450, 1], [1800, 640, 1.167], [2400, 900, 1.5]]) for (let n = 12; n < 200; n += 4) { const p = lay(n, { W, H, caseH: H + 90 * u, u }); ok(!!p.scrolls === (p.mode === 'case' && p.rows.length * p.rowH + p.over > H + 90 * u + 1), `${n} books at ${W}: ${p.rows.length} rows of ${p.rowH.toFixed()}`); }
});
await runner.check('every book is there once, inside the shelf, touching nobody, at any size', () => {
  for (const n of [1, 4, 6, 7, 11, 25, 60, 130, 500, 2000]) for (const [W, H, u] of [[960, 370, 1], [1176, 450, 1], [1800, 640, 1.167], [2400, 900, 1.5]]) {
    const p = lay(n, { W, H, caseH: H + 90 * u, u }), seen = all(p); ok(new Set(seen.map((b) => b.id)).size === n && seen.length === n, `${n} books, ${seen.length} drawn`);
    for (const r of p.rows) r.books.forEach((b, i) => { ok(b.x >= 0 && b.x + b.w <= W + .5, `${n} at ${W}: ${b.id} ends at ${b.x + b.w}`); if (i) ok(b.x >= r.books[i - 1].x + r.books[i - 1].w, `${b.id} overlaps`); ok(b.h <= p.rowH - p.growth - p.base + .5, `${b.id} is too tall`); });
  }
});
await runner.check('a title gets the lines it needs, on a spine wide enough for them', () => {
  ok(linesOf('Nox', 13, 100, measure) === 1 && linesOf('Species of Spaces', 13, 60, measure) === 2 && linesOf('Antidisestablishmentarianism', 13, 60, measure) === 4, 'lines');
  for (const b of all(lay(200))) ok(b.face || b.w >= b.lines * b.px * 1.12, `${b.id}: ${b.lines} lines in ${b.w}`);
});
await runner.check('a very long title, or one endless word, has all the room it needs', () => {
  const books = shelf(200); books[5].title = 'An Account of the Voyages Undertaken by Order of His Majesty for Making Discoveries in the Southern Hemisphere'; books[6].title = 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerk';
  const p = plan({ books, groups: [{ name: '', ids: books.map((b) => b.id) }], W: 1176, H: 450, caseH: 560, u: 1, chosen: 'w0', measure }); for (const id of ['w5', 'w6']) { const b = all(p).find((x) => x.id === id), need = linesOf(books.find((x) => x.id === id).title, b.px, b.h - 18, measure); ok(need <= 12 && b.w >= need * b.px * 1.12, `${id}: ${need} lines in ${b.w}`); }
});
await runner.check('group names never run into each other', () => {
  const groups = Array.from({ length: 26 }, (_, i) => ({ name: 'A long name ' + i, ids: ['w' + i] })), p = lay(26, { groups });
  for (const r of p.rows) r.names.forEach((n, i) => { if (i) ok(n.x >= r.names[i - 1].x + measure(r.names[i - 1].name, 13), n.name); });
});
await runner.check('a name takes a new line only where it may break, and a part without such a place is broken at the edge', () => {
  const parts = (...long) => { let at = 0; return long.map((n) => { const part = Array.from({ length: n }, (_, i) => [at + i * 10, at + i * 10 + 10]); at += n * 10 + 5; return part; }); }; // letters of 10, and 5 between two parts
  for (const [long, room, want] of [[[3], 30, 1], [[3], 29, 2], [[3, 3], 65, 1], [[3, 3], 64, 2], [[3, 3, 3], 65, 2], [[3, 12], 40, 4], [[12, 1], 50, 3], [[1, 1, 1, 1], 10, 4], [[2], 5, 2]]) ok(linesIn(parts(...long), room) === want, `${long} in ${room}: ${linesIn(parts(...long), room)}, not ${want}`);
});
await runner.check('in a grid a long name stands over its own books: not over the edge, not in the next one, and no book moves for it', () => {
  const nameWide = (t) => measure(t, 15), long = 'Natural things, and weather', short = 'A', partsOf = (t) => { let i = 0; return t.split(' ').map((word) => { const part = [...word].map((_, k) => [nameWide(t.slice(0, i + k)), nameWide(t.slice(0, i + k + 1))]); i += word.length + 1; return part; }); };
  for (const [least, most] of [[136, 720], [260, 1184]]) for (const [W, H, u] of [[560, 300, 1], [836, 370, 1], [1176, 450, 1], [1800, 640, 1.167]]) for (const n of [4, 11, 40, 200]) for (const each of [1, 2, 5]) {
    const books = shelf(n), made = (name) => { const groups = Array.from({ length: Math.ceil(n / each) }, (_, g) => ({ name: name + g, ids: books.slice(g * each, g * each + each).map((b) => b.id) })); return layGrid({ books, groups, W, H, caseH: H + 90 * u, u, least, most, across: 12, down: 8, tall: (w) => w * .62 + 66, partsOf }); };
    const p = made(long), at = `${n} books, ${each} to a group, at ${W}`; ok(all(p).map((b) => b.id).join() === books.map((b) => b.id).join(), at + ': the books are not all there, in their order'); ok(p.rows.every((r, i) => i === p.rows.length - 1 || r.books.length === p.rows[0].books.length), at + ': an empty place in a row');
    ok(p.rows.flatMap((r) => r.names).length === Math.ceil(n / each), at + ': each group should be named once');
    ok(new Set(p.rows.flatMap((r) => r.names.map((x) => x.name))).size === Math.ceil(n / each), at + ': a name is missing'); ok(p.scrolls || p.rows.length * p.rowH + p.over <= H + 98 * u + .5, `${at}: ${p.rows.length} rows of ${p.rowH.toFixed()}, and it does not scroll`);
    for (const r of p.rows) r.names.forEach((x, i) => { const end = x.x + (x.w || nameWide(x.name)), next = r.names[i + 1]; ok(end <= W + 10 * u + .5 && (!next || end < next.x), `${at}: “${x.name}” ends at ${end.toFixed()}`); ok(!x.w || x.y + 40 * u <= p.growth, at + ': two lines have no room'); ok(x.name.split(' ').every((w) => nameWide(w) <= (x.w || Infinity)), `${at}: a word is wider than ${x.w}`); });
    ok(made(short).rows.every((r) => r.names.every((x) => !x.w && !x.y)), at + ': a short name moved');
  }
});
await runner.check('every group is named at its first book, also when it is one thin spine', () => {
  for (const n of [5, 10, 26]) { const groups = Array.from({ length: n }, (_, i) => ({ name: 'This month ' + i, ids: ['w' + i] })), p = lay(n, { groups, W: n === 10 ? 1800 : 1176 }), at = new Map(all(p).map((b) => [b.id, b.x]));
    const named = p.rows.flatMap((r) => r.names); ok(named.length === n && named.every((x, i) => x.name === groups[i].name && x.x === at.get('w' + i)), n + ': ' + JSON.stringify(named)); }
});
await runner.check('no name reaches past the end of the shelf, also when it is wider than its books', () => {
  for (const [n, W, long] of [[4, 700, 'Natural philosophy & observation '], [8, 1176, 'Natural philosophy & observation '], [12, 1176, 'Not opened yet, not even once '], [26, 960, 'Voyages and maritime narratives ']]) {
    const groups = Array.from({ length: n }, (_, i) => ({ name: long + i, ids: ['w' + i] })), p = lay(n, { groups, W });
    for (const x of p.rows.flatMap((r) => r.names)) ok(x.x + measure(x.name, 15) <= W, `${n} at ${W}: ${x.name} ends at ${x.x + measure(x.name, 15)}`);
  }
  // Nine opened today and one never opened: while the others turn to face you, the last name keeps its room.
  const p = lay(10, { W: 1000, groups: [{ name: 'Today', ids: shelf(9).map((b) => b.id) }, { name: 'Not opened yet, not even once', ids: ['w9'] }] }), last = p.rows.at(-1).names.at(-1);
  ok(last.x + measure(last.name, 15) <= 1000, last.name + ' ends at ' + (last.x + measure(last.name, 15)));
});
await runner.check('a group is named once, over its first row, and not repeated on wrapped rows', () => {
  const books = shelf(200), p = lay(200, { groups: [{ name: 'A', ids: books.slice(0, 150).map((b) => b.id) }, { name: 'B', ids: books.slice(150).map((b) => b.id) }] });
  const named = p.rows.flatMap((r) => r.names.map((n) => n.name));
  ok(named.join() === 'A,B', `expected each heading once, got ${JSON.stringify(named)}`);
  ok(p.rows[0].names.length === 1 && p.rows[0].names[0].name === 'A' && p.rows[0].names[0].x === 0, JSON.stringify(p.rows[0].names));
  ok(p.rows[1].names.length === 0, `continuation row should not repeat A: ${JSON.stringify(p.rows[1].names)}`);
  const shared = p.rows.find((r) => r.books.some((b) => Number(b.id.slice(1)) < 150) && r.books.some((b) => Number(b.id.slice(1)) >= 150));
  if (shared) {
    ok(shared.names.map((n) => n.name).join() === 'B', `shared row should only name the newly starting group B: ${JSON.stringify(shared.names)}`);
  }
});
await runner.check('up and down go to the nearest book in the next row', () => {
  const p = lay(70), a = p.rows[0].books[5], b = beside(p, a.id, 1); ok(p.rows[1].books.some((x) => x.id === b), 'not in the next row'); ok(beside(p, a.id, -1) === null, 'above the first row'); ok(beside(p, 'nobody', 1) === null, 'unknown');
});
await runner.check('a three-thousand-book shelf plans and lays out a grid cleanly without extra work', () => {
  let leastReads = 0;
  const books = shelf(3000).map((b) => ({ ...b, get least() { leastReads++; return 95; } }));
  const groups = Array.from({ length: 26 }, (_, g) => ({ name: String.fromCharCode(65 + g), ids: books.filter((_, i) => i % 26 === g).map((b) => b.id) }));
  const partsOf = (t) => [[[0, measure(t, 15)]]];
  const p = plan({ books, groups, W: 1580, H: 800, caseH: 900, u: 1.167, chosen: 'w0', room: false, journal: true, measure });
  const seen = all(p);
  ok(seen.length === 3000 && new Set(seen.map((b) => b.id)).size === 3000, `plan placed ${seen.length}`);
  ok(p.scrolls && leastReads === 0, `expected scrolls and 0 least reads in non-room case, got scrolls=${p.scrolls} leastReads=${leastReads}`);
  for (const r of p.rows) r.books.forEach((b, i) => { if (i) ok(b.x >= r.books[i - 1].x + r.books[i - 1].w, `${b.id} overlaps`); });

  let linesCalls = 0;
  const countedParts = (t) => { linesCalls++; return partsOf(t); };
  const g = layGrid({ books, groups, W: 1580, H: 800, caseH: 900, u: 1.167, least: 176, most: 560, across: 22, down: 14, head: 7, grow: 1.25, tall: (w) => (w - 90) * 1.2, partsOf: countedParts });
  const gSeen = all(g);
  ok(gSeen.length === 3000 && new Set(gSeen.map((b) => b.id)).size === 3000, `layGrid placed ${gSeen.length}`);
  ok(g.scrolls && linesCalls < 1500, `expected scrolls and bounded group probes, got scrolls=${g.scrolls} calls=${linesCalls}`);
});
process.exit(runner.finish() ? 1 : 0);
