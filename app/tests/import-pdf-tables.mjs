#!/usr/bin/env node
// Tables of a PDF. Rows whose cells stand under one another are a table; what only looks so stays as it was, and no word is lost.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { typed, read, lines, rows, rule, LEFT, STEP, W } from './helpers/typed-pdf.mjs';
import { createRunner } from './ui-harness.mjs';

const runner = createRunner();
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-pdf-tables-'));
let n = 0;

const PARA = ['The boatman knew the river and the keeper knew the', 'bridge, and in the evening the two of them sat on', 'the wall and spoke of the water and of the winds.'];
const whole = PARA.join(' ');
const shown = async (...pages) => (await read(archive, typed(pages, { title: `Tables ${++n}` }))).blocks;
const tables = (blocks) => blocks.filter((b) => b.kind === 'table');
const words = (blocks) => blocks.map((b) => b.text.replaceAll(' | ', ' ')).join(' ').split(/\s+/).filter(Boolean);
const written = (...pages) => pages.flat().filter(Array.isArray).flatMap(([t]) => t.split(/\s+/)).filter(Boolean);
const same = (blocks, ...pages) => assert.deepEqual(words(blocks).sort(), written(...pages).sort(), 'every word once');
const HARBOURS = [['Harbour', 'Depth', 'Boats'], ['Aber', '12.5', '4'], ['Brill', '8.25', '31'], ['Corran Head', '102.0', '9'], ['Dunmore', '7.5', '12']];
const XS = [LEFT, 180, 270];
/** Numbers end under one another. */
const ended = (list, xs) => list.map((r) => r.map((c, k) => (k ? [c, xs[k] + 48 - c.length * 6] : [c, xs[0]]))).flatMap((r, i) => r.map(([t, x]) => [t, x, i]));
const numbers = (list, y) => ended(list, XS).map(([t, x, i]) => [t, x, y + i * STEP]);

const PEOPLE = [
  ['Name', 'Duty', 'Remarks'],
  ['Nora Lind', ['Keeps the lamps', 'of the pier and', 'counts the boats'], ['Was away in the', 'winter of the ice']],
  [['Owen Price of', 'the bridge'], 'Mends nets', ['Has sons', 'Sings', 'Lives there']],
  ['Ada Holm', 'Writes', ['Lends her boat to', 'nobody']],
];
const PLAIN = [
  ['Nora Lind', 'Keeps the lamps of the pier and counts the boats', 'Was away in the winter of the ice'],
  ['Owen Price of the bridge', 'Mends nets', 'Has sons\nSings\nLives there'],
  ['Ada Holm', 'Writes', 'Lends her boat to nobody'],
];
const PX = [LEFT, 150, 254];
/** Rows with a line ruled under each. */
function ruled(list, y, { each = true, uprights = false } = {}) {
  const out = [rule(y - 11)], from = y - 11;
  for (const [i, row] of list.entries()) {
    out.push(...rows([row], PX, y));
    y += Math.max(...row.map((c) => [c].flat().length)) * STEP + (each ? 7 : 0);
    if (each || i === 0 || i === list.length - 1) { out.push(rule(y - (each ? 13 : 9))); if (!each && !i) y += 5; }
  }
  if (uprights) for (const x of [LEFT, 146, 250, W - LEFT]) out.push({ draw: `${x} ${from} m ${x} ${y - 13} l S` });
  return out;
}

try {
  await runner.check('cells of several lines stay whole, between lines ruled everywhere or only over, under and below the head', async () => {
    for (const o of [{ uprights: true }, { each: true }, { each: false }]) {
      const page = [...lines(PARA), ...ruled(PEOPLE, 150, o), ...lines(PARA, 420)], blocks = await shown(page);
      assert.deepEqual(blocks.map((b) => b.kind), ['p', 'table', 'p'], JSON.stringify(o));
      assert.deepEqual([blocks[1].headers, blocks[1].rows], [[PEOPLE[0]], PLAIN], JSON.stringify(o));
      assert.deepEqual([blocks[0].text, blocks[2].text], [whole, whole]);
      assert.equal(blocks[1].page, 1);
      same(blocks, page);
    }
  });

  await runner.check('numbers under one another are a table without any line, with the words above them as its head', async () => {
    const page = [...lines(PARA), ...numbers(HARBOURS, 140), ...lines(PARA, 230)], blocks = await shown(page);
    assert.deepEqual(blocks.map((b) => b.kind), ['p', 'table', 'p']);
    assert.deepEqual([blocks[1].headers, blocks[1].rows], [[HARBOURS[0]], HARBOURS.slice(1)]);
    same(blocks, page);
  });

  await runner.check('a head over two columns, and the name of a group over its rows, stand in their first column', async () => {
    const page = [...lines(PARA), rule(139), ['Winter', 206, 150], ...numbers(HARBOURS.slice(0, 1), 163), rule(168), ['The harbours of the eastern coast', LEFT, 180], ...numbers(HARBOURS.slice(1, 3), 193), ['The harbours of the western coast', LEFT, 219], ...numbers(HARBOURS.slice(3), 232), rule(250)];
    const [table] = tables(await shown(page));
    assert.deepEqual(table.headers, [['', 'Winter', ''], HARBOURS[0]]);
    assert.deepEqual(table.rows, [['The harbours of the eastern coast', '', ''], ...HARBOURS.slice(1, 3), ['The harbours of the western coast', '', ''], ...HARBOURS.slice(3)]);
  });

  await runner.check('a table goes on over the end of a page, its head printed again is there once, and a row alone on the next page is with it', async () => {
    const many = Array.from({ length: 30 }, (_, i) => [`Boat ${i + 1}`, String((i * 37) % 90 + 10), String((i * 53) % 80 + 10)]);
    const over = [...lines(PARA), ...numbers([HARBOURS[0], ...many.slice(0, 29)], 150)];
    for (const next of [numbers([HARBOURS[0], many[29]], 60), numbers([many[29]], 60)]) {
      const after = [...next, ...lines(PARA, 60 + next.length / 3 * STEP + 20)], blocks = await shown(over, after);
      assert.deepEqual(blocks.map((b) => b.kind), ['p', 'table', 'p']);
      assert.deepEqual([blocks[1].headers, blocks[1].rows], [[HARBOURS[0]], many]);
      assert.deepEqual([blocks[1].pages, blocks[1].pageBreaks.map((b) => blocks[1].text.slice(b.offset))], [[1, 2], [many[29].join(' | ')]]);
    }
    // The head alone at the foot of a page
    const foot = [...lines(Array.from({ length: 12 }, () => PARA).flat()), ...numbers(HARBOURS.slice(0, 1), 560)], blocks = await shown(foot, [...numbers(HARBOURS.slice(1), 60), ...lines(PARA, 130)]);
    assert.deepEqual(tables(blocks).map((b) => [b.headers, b.rows]), [[[HARBOURS[0]], HARBOURS.slice(1)]]);
  });

  await runner.check('a page that only holds the rest of a table is not shown again as a picture', async () => {
    const many = Array.from({ length: 70 }, (_, i) => [`Boat ${i + 1}`, String((i * 37) % 90 + 10), String((i * 53) % 80 + 10)]);
    const blocks = await shown([...lines(PARA), ...numbers(many.slice(0, 31), 140)], numbers(many.slice(31), 45));
    assert.deepEqual(blocks.map((b) => b.kind), ['p', 'table']);
    assert.deepEqual(blocks[1].rows, many);
  });

  const box = (xs, ys) => [...ys.map((y) => rule(y, xs[0], xs.at(-1))), ...xs.map((x) => ({ draw: `${x} ${ys[0]} m ${x} ${ys.at(-1)} l S` }))];
  const GRID = [LEFT, 180, 260];
  /** Rows of one line each, every one between two ruled lines. */
  const boxed = (list, y) => [...box([56, 176, 256, 320], list.map((_, i) => y - 12 + i * 18).concat(y - 12 + list.length * 18)), ...list.flatMap((r, i) => rows([r], GRID, y + i * 18))];

  await runner.check('two tables of one width with words between them, wide or few, are two', async () => {
    const few = HARBOURS.slice(0, 4);
    for (const between of [PARA, ['So it was.']]) {
      const page = [...lines(PARA, 60), ...boxed(few, 120), ...lines(between, 215), ...boxed(few, 280), ...lines(PARA, 380)], blocks = await shown(page);
      assert.deepEqual(blocks.map((b) => b.kind), ['p', 'table', 'p', 'table', 'p']);
      for (const b of tables(blocks)) assert.deepEqual([...b.headers, ...b.rows], few);
      same(blocks, page);
    }
  });

  await runner.check('a table between two others of another width is none of their rows', async () => {
    const few = HARBOURS.slice(0, 3), narrow = few.map((r) => r.slice(0, 2)), thin = (y) => [...box([56, 176, 240], few.map((_, i) => y - 12 + i * 18).concat(y - 12 + few.length * 18)), ...narrow.flatMap((r, i) => rows([r], GRID, y + i * 18))];
    const blocks = await shown([...boxed(few, 80), ['Then.', LEFT, 146], ...thin(170), ['Now.', LEFT, 236], ...boxed(few, 260), ...lines(PARA, 350)]);
    assert.deepEqual(tables(blocks).map((b) => [...b.headers, ...b.rows]), [few, narrow, few]);
  });

  await runner.check('a cell over several rows stands in the first of them, and the others keep theirs', async () => {
    const at = (y, x = 176) => rule(y, x, 320), page = [...lines(PARA, 60),
      ...box([56, 176, 256, 320], [108, 126, 180, 216]), at(144), at(162), at(198),
      ...rows([['Coast', 'Port', 'Keeper']], GRID, 120), ...rows([['', 'Aber', 'Ada Holm']], GRID, 138), ...rows([['East', 'Brill', 'Nora']], GRID, 156), ...rows([['', 'Corran', 'Owen']], GRID, 174),
      ['West', LEFT, 201], ...rows([['', 'Dunmore', 'Per']], GRID, 192), ...rows([['', 'Esk', 'Tom']], GRID, 210)];
    const [table] = tables(await shown(page));
    assert.deepEqual([...table.headers, ...table.rows], [['Coast', 'Port', 'Keeper'], ['East', 'Aber', 'Ada Holm'], ['', 'Brill', 'Nora'], ['', 'Corran', 'Owen'], ['West', 'Dunmore', 'Per'], ['', 'Esk', 'Tom']]);
  });

  await runner.check('the rows beside a merged cell stay rows where no line parts them, and where the page ends among them', async () => {
    const page = [...lines(PARA, 60), ...box([56, 176, 256, 320], [108, 126, 158, 216]), ...rows([['Coast', 'Port', 'Boats']], GRID, 120), ...rows([['', 'Aber', '12'], ['', 'Brill', '31']], GRID, 138, { step: 14 }), ['East', LEFT, 145], ...rows([['', 'Corran', '4'], ['', 'Dunmore', '9'], ['', 'Esk', '7'], ['', 'Fal', '2']], GRID, 170, { step: 14 }), ['West', LEFT, 191]];
    const [table] = tables(await shown(page));
    assert.deepEqual([table.headers, table.rows], [[['Coast', 'Port', 'Boats']], [['East', 'Aber', '12'], ['', 'Brill', '31'], ['West', 'Corran', '4'], ['', 'Dunmore', '9'], ['', 'Esk', '7'], ['', 'Fal', '2']]]);
    const sides = (a, b) => [56, 176, 256, 320].map((x) => ({ draw: `${x} ${a} m ${x} ${b} l S` })), cut = (y) => rule(y, 176, 320);
    const over = [...lines(Array.from({ length: 9 }, () => PARA).flat(), 60), rule(430, 56, 320), rule(448, 56, 320), cut(466), cut(484), rule(502, 56, 320), cut(520), ...sides(430, 552),
      ...rows([['Coast', 'Port', 'Boats'], ['East', 'Aber', '12'], ['', 'Brill', '31'], ['', 'Corran', '4'], ['West', 'Dunmore', '9'], ['', 'Esk', '7']], GRID, 442, { step: 18 })];
    const next = [...rows([['', 'Fal', '2'], ['North', 'Gair', '5']], GRID, 60, { step: 18 }), rule(66, 56, 320), rule(84, 56, 320), ...sides(48, 84), ...lines(PARA, 120)];
    const [joined] = tables(await shown(over, next));
    assert.deepEqual(joined.rows.slice(-3), [['', 'Esk', '7'], ['', 'Fal', '2'], ['North', 'Gair', '5']]);
  });

  await runner.check('so do they when a value is missing, when their names begin small, and beside two merged cells', async () => {
    const X = [LEFT, 130, 190, 270], page = [...lines(PARA, 60), ...box([56, 126, 186, 266, 330], [108, 126, 186, 216]), ...rows([['Coast', 'Age', 'Port', 'Boats']], X, 120),
      ...rows([['', '', 'Aber', '12'], ['', '', 'Brill', '8'], ['', '', 'Corran', ''], ['', '', 'Fane', '9']], X, 138, { step: 14 }), ['East', LEFT, 159], ['Old', 130, 159],
      ...rows([['', '', 'dev', '4'], ['', '', 'test', '6']], X, 198, { step: 14 }), ['West', LEFT, 205], ['New', 130, 205]];
    const [table] = tables(await shown(page));
    assert.deepEqual(table.rows, [['East', 'Old', 'Aber', '12'], ['', '', 'Brill', '8'], ['', '', 'Corran', ''], ['', '', 'Fane', '9'], ['West', 'New', 'dev', '4'], ['', '', 'test', '6']]);
  });

  await runner.check('the same words before a table and after it, on its last page, are both kept', async () => {
    const many = Array.from({ length: 36 }, (_, i) => [`Boat ${i + 1}`, String((i * 37) % 90 + 10), String((i * 53) % 80 + 10)]);
    const blocks = await shown([['So it was.', LEFT, 60], ...numbers([HARBOURS[0], ...many.slice(0, 34)], 90)], [...numbers(many.slice(34), 40), ['So it was.', LEFT, 90]]);
    assert.deepEqual(blocks.map((b) => b.kind), ['p', 'table', 'p']);
    assert.equal(blocks[2].text, 'So it was.');
  });

  await runner.check('a row that is broken over the end of a page stays in its place, whole', async () => {
    const xs = [56, 116, 364], list = Array.from({ length: 24 }, (_, i) => `Word ${i + 1}`), first = [], second = [];
    list.slice(0, 23).forEach((w, i) => first.push([w, LEFT, 60 + i * 22], [`said by the keeper number ${i + 1} at night`, 120, 60 + i * 22]));
    first.push(...box(xs, Array.from({ length: 23 }, (_, i) => 46 + i * 22)), ...xs.map((x) => ({ draw: `${x} 530 m ${x} 552 l S` })));
    second.push(['and by nobody else', 120, 55], ['Word 24', LEFT, 82], ['said by the boatman', 120, 82], ...xs.map((x) => ({ draw: `${x} 42 m ${x} 94 l S` })), rule(68, 56, 364), rule(94, 56, 364), ...lines(PARA, 130));
    const blocks = await shown(first, second);
    assert.deepEqual(blocks.map((b) => b.kind), ['table', 'p']);
    assert.deepEqual(blocks[0].rows.slice(-3), [['Word 22', 'said by the keeper number 22 at night'], ['Word 23', 'said by the keeper number 23 at night and by nobody else'], ['Word 24', 'said by the boatman']]);
    same(blocks, first, second);
  });

  await runner.check('in a page of two columns a table stands in its own column, and the text beside it is not drawn into it', async () => {
    const narrow = (k) => Array.from({ length: 36 }, (_, i) => `${k} ${String(i).padStart(2, '0')} went to the harbour`), xs = [30, 120, 160];
    const left = narrow('one'), right = narrow('two'), rowsIn = [['Aber', '12', '4'], ['Brill', '8', '31'], ['Corran', '102', '9'], ['Dunmore', '7', '12']];
    const page = [...lines(left.slice(0, 12), 60, { x: 30 }), ...rows(rowsIn, xs, 60 + 13 * STEP), ...lines(left.slice(18), 60 + 18 * STEP, { x: 30 }), ...lines(right, 60, { x: 225 })];
    const blocks = await shown(page);
    assert.deepEqual(tables(blocks).map((b) => b.rows), [rowsIn]);
    assert.deepEqual(blocks.map((b) => b.kind), ['p', 'table', 'p']);
    assert.match(blocks[2].text, /one 35 went to the harbour two 00 went to the harbour two 01/);
    same(blocks, page);
  });

  const LIST = {
    'a list of contents': [['Arrival', '1'], ['The Bridge', '14'], ['The Lamps', '29'], ['Ice', '51'], ['Thaw', '77']].map((r) => [r, [LEFT, 330]]),
    'a play': [['NORA', 'Who is there?'], ['OWEN', 'Nobody.'], ['NORA', ['Then who speaks to me', 'in the dark?']], ['ADA', 'The wind.'], ['NORA', 'Be quiet.']].map((r) => [r, [LEFT, 130]]),
    'a poem with a number at each line': ['The lamp is out upon the pier', 'The boats are gone, night is here', 'And no one counts them any more', 'Who sail away along the shore'].map((t, i) => [[t, String(i + 1)], [LEFT, 330]]),
    'a poem in half lines': [['Low lay the harbour', 'long in its shadow'], ['Bright burned the lamp', 'over black water'], ['Cold came the keeper', 'counting the vessels'], ['Still stood the bridge', 'stone upon silence']].map((r) => [r, [LEFT, 230]]),
    'an index': [['Aber, 2', 'harbour, 53, 91', 'Price, 104'], ['anchors, 5', 'Holm, 56', 'quay, 107'], ['boats, 11', 'ice, 59, 97', 'river, 110'], ['Brill, 14', 'iron, 62', 'rope, 113'], ['coal, 23', 'keeper, 71', 'storm, 122']].map((r) => [r, [LEFT, 170, 290]]),
    'names in columns': [['Ada Holm', 'Tom Reed', 'Sam Tarn'], ['Nora Lind', 'Ivy Marsh', 'Una Vale'], ['Owen Price', 'Jon Pike', 'Kit Wren'], ['Per Dahl', 'Eva Roth', 'Max Lund']].map((r) => [r, [LEFT, 170, 280]]),
    'a list with numbers': [['1.', 'The first of the boats'], ['2.', 'The second one'], ['3.', 'The third'], ['4.', 'The last']].map((r) => [r, [LEFT, 90]]),
  };
  for (const [name, list] of Object.entries(LIST)) {
    await runner.check(`${name} is no table`, async () => {
      let y = 140;
      const own = list.flatMap(([row, xs]) => { const at = y; y += Math.max(...row.map((c) => [c].flat().length)) * STEP; return rows([row], xs, at); });
      const page = [...lines(PARA), ...own, ...lines(PARA, y + 30)], blocks = await shown(page);
      assert.equal(tables(blocks).length, 0);
      same(blocks, page);
    });
  }

  await runner.check('the steps of a program between ruled lines are no table', async () => {
    const page = [...lines(PARA), rule(139), ['Algorithm 1 Count the boats', LEFT, 150], rule(155), ...rows([['1:', 'n = 0'], ['2:', 'for each boat do'], ['3:', 'n = n + 1'], ['4:', 'return n']], [LEFT, 90], 167), rule(212)];
    assert.equal(tables(await shown(page)).length, 0);
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true });
}
runner.finish();
