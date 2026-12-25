#!/usr/bin/env node
// A PDF knows only where letters stand. Its paragraphs, compound words, dashes, large first letters and lines of verse come
// in as they were written. All of it made up here.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { typed, lines, read, LEFT, STEP } from './helpers/typed-pdf.mjs';
import { createRunner } from './ui-harness.mjs';

const runner = createRunner();
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-pdf-words-'));
const texts = async (page) => (await read(archive, typed([page]))).blocks.map((b) => b.text);

// Every line is as long as its page lets it be: 50 letters.
const PROSE = [
  'The boatman knew the river and the keeper knew the',
  'bridge, and in the evening the two of them sat on ',
  'the wall and spoke of the water and of the weather',
];

try {
  await runner.check('a line that begins with a short word and a full stop goes on with its paragraph', async () => {
    const page = [...PROSE, 'him. The boatman said that he had seen it all in a', 'dream, and that the one who came to the door was a', 'man. He had a letter with him, and he asked for Mr.', 'H. Marsh, who had left the village in the year of ', '12. Nobody could say where he was.'];
    assert.deepEqual(await texts(lines(page)), [page.map((l) => l.trim()).join(' ')]);
  });

  await runner.check('the points of a list stay apart', async () => {
    const points = ['1. The oars are to be dry.', '2. The lamp is to be lit.', 'c) The rope is to be long.', '• The bell is to be heard.'];
    assert.deepEqual((await texts([...lines(PROSE), ['and of these:', LEFT, 80 + 3 * STEP], ...lines(points, 80 + 4 * STEP)])).slice(-4), points);
  });

  await runner.check('a compound word keeps its hyphen at the end of a line, and a word that was only cut there is whole again', async () => {
    const page = [...PROSE, 'in a year that was dark. The leaved wood was dark-', 'leaved to the last, and the snow lay on the moun-', 'tain. The rope was long and had lived with-', 'out a knot, and the keeper called it a long-', 'lived rope to the end of his days.'];
    const [text] = await texts(lines(page));
    for (const word of ['dark-leaved', 'long-lived', 'mountain', 'without']) assert.ok(text.includes(word), `${word}: ${text}`);
  });

  await runner.check('a dash that touches its words touches them across the end of a line, and one with room keeps it', async () => {
    const page = [...PROSE, 'as he had always known it to be when he was young—', 'the water was brown, and it was cold in the summer', '—nobody swam in it. The bridge was old — the wall —', 'and it stood.'];
    const [text] = await texts(lines(page));
    for (const words of ['young—the water', 'summer—nobody', 'the wall — and']) assert.ok(text.includes(words), `${words}: ${text}`);
  });

  await runner.check('a large first letter stands before the first of the lines beside it', async () => {
    const open = (letter, first) => [[letter, LEFT, 80 + STEP, 34], ...lines([first, 'bridge, and in the evening the two of them '], 80, { x: LEFT + 24 }), ...lines(['sat on the wall and spoke of the water. The rain I', 'saw was the rain I had seen before, and the light '], 80 + 2 * STEP)];
    assert.match((await texts(open('T', 'he boatman knew the river, the keeper the')))[0], /^The boatman knew the river, the keeper the bridge, and in the evening/);
    assert.match((await texts(open('I', 'saw the river from the wall and saw the')))[0], /^I saw the river from the wall and saw the bridge, and in/);
  });

  await runner.check('verse keeps its lines and how far each is set in; prose beside it does not', async () => {
    const poem = ['The river goes down,', 'and the reeds go along,', 'the heron stands', 'where the shadows are long'], second = ['The bridge has a lamp', 'and the lamp has a flame,', 'the keeper goes home'];
    const at = (list, y) => list.map((t, i) => [t, LEFT + (i % 2) * 20, y + i * STEP]);
    const { blocks } = await read(archive, typed([[...lines(PROSE), ['at noon.', LEFT, 80 + 3 * STEP], ...at(poem, 160), ...at(second, 240)]]));
    assert.deepEqual(blocks.map((b) => [b.kind, b.text]), [['p', [...PROSE.map((l) => l.trim()), 'at noon.'].join(' ')], ['verse', poem.join('\n')], ['verse', second.join('\n')]]);
    assert.deepEqual(blocks[1].lines.map((l) => l.indent || 0), [0, 2, 0, 2]);
  });

  await runner.check('a poem without stanzas keeps its lines, though all are about equally long', async () => {
    const poem = ['The river that goes down beside the wall', 'Has never told the keeper where it went,', 'And he who wrote of it when he was young', 'Remembers now the colour of the stones', 'Below the bridge, and how the winter came', 'With snow on every roof and on the lamp', 'That burned for him who came along the road', 'From Whitby in the evening, with a horse', 'As old as he was, and the letters lay', 'Unopened in the bag beneath his coat', 'Until the bell had rung, and all the town', 'Came out to hear the story he had brought.'];
    assert.deepEqual((await read(archive, typed([lines(poem)]))).blocks.map((b) => [b.kind, b.text]), [['verse', poem.join('\n')]]);
    // Over two pages, with two lines of it alone on the last.
    const long = Array.from({ length: 42 }, (_, i) => `${poem[i % 12].slice(0, 34).trim()} ${i + 1}`);
    const { blocks } = await read(archive, typed([lines(long.slice(0, 40), 50), lines(long.slice(40), 50)]));
    assert.deepEqual(blocks.map((b) => [b.kind, b.text]), [['verse', long.join('\n')]]);
  });

  await runner.check('prose in uneven lines, some of them longer than the others, is not verse', async () => {
    const words = PROSE.join(' ').split(/ +/), page = [], said = [];
    for (let p = 0, k = 0; p < 5; p++) {
      const own = Array.from({ length: 64 }, () => words[k++ % words.length]);
      own[0] = 'Then'; own[63] = 'home.';
      said.push(own.join(' '));
      let line = '';
      for (const w of [...own, null]) {
        // The first line is set in, and goes on just as much further to the right.
        if (w && `${line} ${w}`.trim().length <= 48) line = `${line} ${w}`.trim();
        else { page.push([line, LEFT, 60 + page.length * STEP]); line = w; }
      }
    }
    for (const l of page) if (l[0].startsWith('Then ')) l[1] = LEFT + 12;
    assert.deepEqual((await read(archive, typed([page]))).blocks.map((b) => [b.kind, b.text]), said.map((t) => ['p', t]));
  });

  await runner.check('prose beside a picture and in a quotation set in from both sides is prose, however short its lines', async () => {
    const words = PROSE.join(' ').split(/ +/), wrap = (n, wide) => {
      const out = ['Then'];
      for (let k = 0; k < n; k++) { const w = k === n - 1 ? 'home.' : words[k % words.length]; if (`${out.at(-1)} ${w}`.length <= wide(out.length - 1)) out[out.length - 1] += ` ${w}`; else out.push(w); }
      return out;
    };
    const full = wrap(50, () => 48), beside = wrap(70, (i) => (i < 8 ? 26 : 48)), narrow = wrap(40, () => 27), quoted = wrap(34, () => 34);
    let y = 60; const page = [];
    for (const [list, x] of [[full, LEFT], [narrow, LEFT], [beside, LEFT], [quoted, LEFT + 42], [full, LEFT]]) { page.push(...lines(list, y, { x })); y += list.length * STEP + 10; }
    assert.deepEqual((await read(archive, typed([page]))).blocks.map((b) => [b.kind, b.text]), [full, narrow, beside, quoted, full].map((l) => ['p', l.join(' ')]));
  });

  await runner.check('short speeches are paragraphs, not verse', async () => {
    const said = ['“Is it far?”', '“It is not.”', '“Then we will go.”', '“When the rain stops.”', '“It has stopped.”', '“So it has.”'];
    const { blocks } = await read(archive, typed([[...lines(PROSE), ...said.map((t, i) => [t, LEFT + 14, 80 + (3 + i) * STEP])]]));
    assert.deepEqual(blocks.slice(1).map((b) => [b.kind, b.text]), said.map((t) => ['p', t]));
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
