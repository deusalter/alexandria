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

  await runner.check('notes as large as the text, begun by a raised number that is called further up', async () => {
    const raised = (mark, words, y) => [[mark, LEFT, y - 4, 6], [words[0], LEFT + mark.length * 3.6, y], ...lines(words.slice(1), y + STEP)];
    const page = [...called([...PROSE, 'and the wall^1 was old, and the bridge was not.', 'The lamp^2 was out.'], 80), ...lines([...PROSE], 330), ...raised('1', ['Said by the keeper himself, in a letter which is', 'lost, and so is the answer.'], 510), ...raised('2', ['It was made in the town.'], 510 + STEP * 2)];
    const { texts: [text] } = await read(archive, typed([page, lines([...PROSE, ...PROSE, ...PROSE, ...PROSE], 80)]));
    assert.deepEqual(text.footnotes.map((n) => [n.mark, n.paragraphs[0]]), [['1', 'Said by the keeper himself, in a letter which is lost, and so is the answer.'], ['2', 'It was made in the town.']]);
    assert.deepEqual(at(text), [['1', 'wall'], ['2', 'lamp']]);
    assert.ok(!text.blocks.some((b) => b.text.includes('Said by')));
  });

  await runner.check('verses with raised numbers, which begin anew in each chapter, all stay in the text', async () => {
    const psalm = (name, y, from = 1) => [[name, LEFT, y, 16], ...Array.from({ length: 6 }, (_, i) => i).flatMap((i) => { const at = y + 30 + i * STEP, n = String(from + i); return [[n, LEFT, at - 4, 6], [`He leadeth me beside the waters${i}. `, LEFT + 3.6, at], [String(from + i + 7), LEFT + 3.6 + 33 * LETTER, at - 4, 6], ['And they went.', LEFT + 7.2 + 33 * LETTER, at]]; })];
    const page = [...psalm('Psalm 1', 60, 3), ...psalm('Psalm 23', 350)], { texts, blocks } = await read(archive, typed([page, page]));
    assert.equal(texts.flatMap((t) => t.footnotes).length, 0);
    assert.equal(blocks.map((b) => b.text).join(' ').match(/He leadeth me beside the waters/g).length, 24);
    // One number that hangs on a word by chance, and a verse that has it, with no room between it and the line above.
    const up = (n, x, y) => [n, x, y - 4, 6], two = [...lines(['Blessed is the man that walketh not in the counsel'], 300), up('2', LEFT + 51 * LETTER, 300), ...lines(['But his delight is in the law, day and night.'], 313), ['Psalm 23', LEFT, 350, 16], ...lines(['The LORD is my shepherd; I shall not want.'], 380), up('2', LEFT, 393), ['He maketh me to lie down in green pastures.', LEFT + 4, 393], ...lines(['He leadeth me beside the still waters.'], 406)];
    const chance = await read(archive, typed([lines(Array(30).fill('The boatman knew the river and the keeper knew it.'), 80), two]));
    assert.equal(chance.notes.length, 0); assert.ok(chance.blocks.some((b) => b.text.includes('green pastures')));
  });
  await runner.check('verses in paragraphs, one of which begins with a number at the foot of a page, all stay in the text', async () => {
    const up = (n, x, y) => [n, x, y - 4, 6], run = (from, n) => lines(Array(n).fill('And the waters returned from off the earth again,'), from);
    const verse = (y, before, n, after) => [[before, LEFT, y], up(n, LEFT + before.length * LETTER, y), [after, LEFT + before.length * LETTER + 10, y]];
    const one = [['Psalm 1', LEFT, 60, 16], up('1', LEFT, 90), ['Blessed is the man that walketh not in the way.', 64, 90], ...run(103, 6), ...verse(181, 'and it was so.', '5', 'Therefore the ungodly shall not stand'), ...run(194, 5), ['Psalm 23', LEFT, 290, 16], up('1', LEFT, 320), ['The LORD is my shepherd; I shall not want.', 64, 320], ...run(333, 12)];
    const two = [...run(80, 20), up('5', LEFT, 353), ['Thou preparest a table before me in the presence', 64, 353], ...lines(['of mine enemies: thou anointest my head with oil.'], 366), ...verse(379, 'My cup runneth over.', '6', 'Surely goodness and mercy'), ...lines(['shall follow me all the days of my life.'], 392)];
    const { notes, blocks } = await read(archive, typed([one, two])); assert.equal(notes.length, 0); assert.ok(blocks.some((b) => b.text.includes('Thou preparest a table')));
  });
  await runner.check('a list with raised numbers that is called in part stays whole', async () => {
    const list = Array.from({ length: 6 }, (_, i) => [[String(i + 1), LEFT, 400 + i * STEP - 4, 6], [`The keeper, his book of the year ${1900 + i}.`, LEFT + 3.6, 400 + i * STEP]]).flat();
    const { notes } = await read(archive, typed([[...called([...PROSE, 'the wall^5 was old, and the', 'lamp^6 was out.'], 80), ...list], lines(PROSE, 80)])); assert.equal(notes.length, 0);
  });

  await runner.check('a note that had no room on its page and stands at the foot of the next goes to its word', async () => {
    const raised = (mark, text, y) => [[mark, LEFT, y - 4, 6], [text, LEFT + mark.length * 3.6, y]];
    const one = [...lines([...PROSE, ...PROSE, ...PROSE, ...PROSE, ...PROSE, ...PROSE, ...PROSE, ...PROSE], 80), ...called(['The wall^3 was old.'], 80 + 32 * STEP)], two = [...called([...PROSE, 'The lamp^4 was out.'], 80), ...raised('3', 'Said by the keeper himself.', 500), ...raised('4', 'It was made in the town.', 500 + STEP)];
    const { texts: [text] } = await read(archive, typed([one, two]));
    assert.deepEqual(text.footnotes.map((n) => [n.mark, n.paragraphs[0]]), [['3', 'Said by the keeper himself.'], ['4', 'It was made in the town.']]);
    assert.deepEqual(at(text), [['3', 'wall'], ['4', 'lamp']]);
  });

  const ends = ['Said by the keeper.', 'the lamp was made in the town, and its maker wrote', 'So the children say.'];
  const chapter = (name, marks) => [[name, LEFT, 60, 16], ...called([...PROSE, `and the wall^${marks[0]} was old,`, `and the lamp^${marks[1]} was out, and the bell^${marks[2]} rang.`].flatMap((l) => { const at = l.indexOf(', and the bell'); return at < 0 ? [l] : [l.slice(0, at + 1), l.slice(at + 2)]; }), 90)];
  const row = (y, from = 1) => small([`${from}${ends[0]}`, `${from + 1}${ends[1]}`, 'down in a book of his own.', `${from + 2}. ${ends[2]}`], y);
  const whole = [ends[0], `${ends[1]} down in a book of his own.`, ends[2]], words = [['1', 'wall'], ['2', 'lamp'], ['3', 'bell']];

  await runner.check('notes at the end of the book stand at their words, and are gone from the text', async () => {
    const pages = [chapter('The River', [1, 2, 3]), chapter('The Bridge', [4, 5, 6]), [['Notes', LEFT, 60, 16], ...row(90), ...row(130, 4)]];
    const { texts, blocks } = await read(archive, typed(pages));
    assert.deepEqual(texts.map((t) => t.footnotes.map((n) => n.paragraphs[0])).flat(), [...whole, ...whole]);
    assert.deepEqual(texts.flatMap(({ blocks: b }) => at({ blocks: b })), [...words, ['4', 'wall'], ['5', 'lamp'], ['6', 'bell']]);
    assert.ok(blocks.every((b) => !b.text.includes('keeper.') && b.text !== 'Notes'), 'they are not in the text a second time');
    assert.ok(blocks.some((b) => b.text.includes('and the wall was old, and the lamp was out, and the bell rang.')), 'and no number sticks to a word');
  });

  await runner.check('where each chapter counts from 1, its notes go to it, at its own end or together at the end of the book', async () => {
    const own = [[...chapter('The River', [1, 2, 3]), ...row(250)], [...chapter('The Bridge', [1, 2, 3]), ...row(250)]];
    const together = [chapter('The River', [1, 2, 3]), chapter('The Bridge', [1, 2, 3]), [['Notes', LEFT, 60, 16], ...small(['The River'], 150), ...row(165), ...small(['The Bridge'], 225), ...row(240)]];
    const before = [['The Harbour', LEFT, 60, 16], ...lines([...PROSE, 'and thawed.'], 90)];
    for (const pages of [own, together]) {
      const { texts } = await read(archive, typed([before, ...pages]));
      for (const name of ['The River', 'The Bridge']) {
        const text = texts.find((t) => t.title === name || t.blocks.some((b) => b.text === name));
        assert.deepEqual([text.footnotes.map((n) => n.paragraphs[0]), at(text).slice(0, 3)], [whole, words], name);
      }
    }
  });

  await runner.check('a numbered list stays in the text, also where the text has raised numbers', async () => {
    const list = ['1. The rope is to be dry.', '2. The lamp is to be lit.', '3. The bell is to be heard.', '4. The door is to be shut.'];
    const { notes, blocks } = await read(archive, typed([[...called([...PROSE, 'and the wall^2 was old, and the room had 12 m^2 in all.'.replace('^2 in', ' in')], 80), ...lines(list, 180)]]));
    assert.deepEqual([notes.length, list.every((l) => blocks.some((b) => b.text === l))], [0, true]);
  });

  await runner.check('a numbered contents page and a list in a chapter are no notes, and take none from their chapters', async () => {
    const list = ['1. The rope is to be dry.', '2. The lamp is to be lit.', '3. The bell is to be heard.'];
    const contents = [['Contents', LEFT, 60, 16], ...lines(['1. The River', '2. The Bridge', '3. The Island'], 90)];
    const second = [...chapter('The Bridge', [1, 2, 3]), ...lines(list, 260), ...lines(['The rules were kept for a year.'], 330)];
    const notes = [['Notes', LEFT, 60, 16], ...small(['River'], 150), ...row(165), ...small(['Bridge'], 225), ...row(240), ...small(['Island'], 300), ...row(315)];
    const { texts, blocks } = await read(archive, typed([contents, chapter('The River', [1, 2, 3]), second, chapter('The Island', [1, 2, 3]), notes]));
    for (const name of ['The River', 'The Bridge', 'The Island']) {
      const text = texts.find((t) => t.title === name);
      assert.deepEqual([text.footnotes.map((n) => n.paragraphs[0]), at(text)], [whole, words], name);
    }
    for (const said of [...list, 'The rules were kept for a year.', 'Bridge', 'Island']) assert.ok(blocks.some((b) => b.text.includes(said)), said);
  });

  await runner.check('notes go on over a page that ends with a full stop in the middle of one', async () => {
    for (const size of [8, 9.1, 10]) {
      const list = (t, y) => t.map((l, i) => [l, LEFT, y + i * (size + 3), size]);
      const pages = [chapter('The River', [1, 2, 3]), [['Notes', LEFT, 60, 16], ...list([`1. ${ends[0]}`, '2. The lamp was made in the town.'], 90)], list(['It was sold there in the spring.', `3. ${ends[2]}`], 60)];
      const { texts } = await read(archive, typed([...pages.slice(0, 1), lines([...PROSE, ...PROSE, 'and thawed.'], 60), ...pages.slice(1)]));
      assert.deepEqual(texts.flatMap((t) => t.footnotes.map((n) => n.paragraphs[0])), [ends[0], 'The lamp was made in the town. It was sold there in the spring.', ends[2]], `in size ${size}`);
    }
  });

  await runner.check('the last note ends before the chapter that comes after it', async () => {
    for (const size of [8, 9.1, 10]) {
      const notes = lines([`1. ${ends[0]}`, `2. ${ends[1]}`, 'down in a book of his own.', `3. ${ends[2]}`], 300, { size });
      const pages = [chapter('The River', [1, 2, 3]), [['Notes', LEFT, 280, 12], ...notes], lines(['The Bridge', ...PROSE, 'and thawed.'], 60), lines([...PROSE, 'and thawed.'], 60)];
      const { notes: got, blocks } = await read(archive, typed(pages));
      assert.deepEqual(got.map((n) => n.paragraphs[0]), whole, `in size ${size}`);
      assert.ok(blocks.some((b) => b.text.includes('The Bridge')) && blocks.filter((b) => b.text.includes('and thawed.')).length > 0, `in size ${size}`);
    }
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
    for (const name of ['1984', 'Civil']) assert.equal((await read(archive, typed([[[name, LEFT, 80, 18], ...lines(PROSE, 120)]], { title: 'untitled' }), 'scan-7.pdf')).work.title, name);
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
