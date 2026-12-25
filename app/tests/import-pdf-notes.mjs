#!/usr/bin/env node
// The notes at the foot of a PDF's pages come in as notes, each at the word that calls for it, and every page under the
// number printed on it. All of it made up here.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { typed, lines, read, LEFT, STEP, LETTER, W } from './helpers/typed-pdf.mjs';
import { createRunner } from './ui-harness.mjs';

const runner = createRunner();
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-pdf-notes-'));

const PROSE = [
  'The boatman knew the river and the keeper knew the',
  'bridge, and in the evening the two of them sat on ',
  'the wall and spoke of the water and of the weather',
  'and of the year in which the river had been frozen',
];
/** Lines with a small raised number after a word: 'the wall^3 and'. */
const called = (list, y, x = LEFT) => list.flatMap((t, i) => {
  const [before, mark, after] = t.split(/\^(\d+)/), end = x + before.length * LETTER;
  return mark ? [[before, x, y + i * STEP], [mark, end, y + i * STEP - 4, 6], [after, end + mark.length * 3.6, y + i * STEP]] : [[t, x, y + i * STEP]];
});
const small = (list, y, x = LEFT) => list.map((t, i) => [t, x, y + i * 10, 8]);
const at = (text) => text.blocks.flatMap((b) => (b.refs || []).map((r) => [r.mark, b.text.slice(0, r.at).split(/\s/).at(-1)]));

try {
  await runner.check('a note whose number touches its first word, and one that begins high on the page', async () => {
    const page = [...called([...PROSE, 'and the wall^7 was under snow till the spring came.'], 80), ...small(['7Said by the keeper himself, in a letter that is', 'lost.'], 540)];
    const long = [...called([...PROSE, 'and the lamp^8 was out.'], 80), ...small(['8The lamp was made in the town, and this is what', ...Array.from({ length: 24 }, (_, i) => `the maker wrote about the ${i + 3} parts of it in turn,`), 'as they were.'], 290)];
    const { texts: [text] } = await read(archive, typed([page, long, lines([...PROSE, ...PROSE, ...PROSE, ...PROSE, ...PROSE, ...PROSE], 80)]));
    assert.deepEqual(text.footnotes.map((n) => [n.mark, n.page]), [['7', 1], ['8', 2]]);
    assert.equal(text.footnotes[0].paragraphs[0], 'Said by the keeper himself, in a letter that is lost.');
    assert.match(text.footnotes[1].paragraphs[0], /^The lamp was made .* as they were\.$/);
    assert.deepEqual(at(text), [['7', 'wall'], ['8', 'lamp']]);
  });

  await runner.check('a small numbered list within the page stays in the text, and a note may have a line that begins with "2nd"', async () => {
    const page = [...called([...PROSE, 'and the wall^1 was old.'], 80), ...small(['1. The rope is to be dry.', '2. The lamp is to be lit.'], 200), ...lines([...PROSE, ...PROSE, ...PROSE], 260), ...small(['1Said by the keeper himself, in a letter of the', '2nd of May.'], 540)];
    const { texts: [text] } = await read(archive, typed([page, lines([...PROSE, ...PROSE], 80)]));
    assert.deepEqual(text.footnotes.map((n) => n.paragraphs[0]), ['Said by the keeper himself, in a letter of the 2nd of May.']);
    assert.ok(text.blocks.some((b) => b.text.includes('The rope is to be dry')) && text.blocks.some((b) => b.text.includes('The lamp is to be lit')));
    assert.deepEqual(at(text), [['1', 'wall']]);
  });

  await runner.check('a note goes to the part that calls for it, where two parts share the page', async () => {
    const head = (t, y) => [[t, LEFT, y, 16]];
    const pages = [
      [...head('The River', 80), ...lines([...PROSE, 'and thawed.'], 110)],
      [...lines([...PROSE, 'and it was cold.'], 80), ...head('The Bridge', 190), ...called([...PROSE, 'and the stones^1 were old.'], 220), ...small(['1They were cut upstream.'], 540)],
      [...head('The Lamp', 80), ...lines([...PROSE, 'and dark.'], 110)],
    ];
    const { texts } = await read(archive, typed(pages));
    const bridge = texts.find((t) => t.title === 'The Bridge');
    assert.deepEqual(bridge.footnotes.map((n) => n.paragraphs[0]), ['They were cut upstream.']);
    assert.deepEqual(at(bridge), [['1', 'stones']]);
  });

  const numbered = async (foot, count = 9) => {
    const pages = Array.from({ length: count }, (_, i) => [...lines([...PROSE, `on the ${i + 40}th night of that winter.`], 80), foot(i)]);
    return (await read(archive, typed(pages))).blocks.map((b) => b.pageLabel);
  };
  const centred = (t) => [t, (W - t.length * LETTER) / 2, 570];
  const all = (n) => Array.from({ length: 9 }, (_, i) => String(i + n));

  await runner.check('"Page 3 of 9" is page 3, and so is "3 of 9" after a title', async () => {
    assert.deepEqual(await numbered((i) => centred(`Page ${i + 1} of 9`)), all(1));
    assert.deepEqual(await numbered((i) => centred(`The River Report ${i + 1} of 9`)), all(1));
  });

  await runner.check('a number that is the same on every page is not the page\'s', async () => {
    assert.deepEqual(await numbered(() => centred('The River, Draft 2')), all(1));
    assert.deepEqual(await numbered((i) => centred(`2 The River ${i + 31}`)), all(31));
  });

  await runner.check('a document without a title of its own is called by its file, not by its first part', async () => {
    const { work } = await read(archive, typed([[['Chapter One', LEFT, 80, 18], ...lines(PROSE, 120)]], { title: 'untitled', author: '\\(anonymous\\)' }), 'The River.pdf');
    assert.deepEqual([work.title, work.author], ['The River', 'Unknown']);
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
