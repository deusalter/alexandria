#!/usr/bin/env node
// A PDF from a thesis: its headings are as large as the text, and only in bold, or stand alone at the top of a page.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { typed, read, LEFT, STEP } from './helpers/typed-pdf.mjs';
import { createRunner } from './ui-harness.mjs';

const runner = createRunner();
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-pdf-headings-'));
let n = 0;

// Every full line is 50 letters. The last one of a paragraph ends near the margin too, so its length says nothing.
const PARA = [
  'The boatman knew the river and the keeper knew the',
  'bridge, and in the evening the two of them sat on ',
  'the wall and spoke of the water and of the winds. ',
];
const whole = PARA.map((l) => l.trim()).join(' ');
const IN = LEFT + 14;
const heavy = (text) => ({ text, bold: 'bold' });
/** Puts what is given under each other. A text is plain, and a number is room. */
function page(...rows) {
  let y = 80;
  const out = [];
  for (const row of rows.flat(2)) {
    if (typeof row === 'number') { y += row; continue; }
    const { text, bold } = typeof row === 'string' ? { text: row, bold: '' } : row;
    out.push([text, LEFT, y, 10, bold]);
    y += STEP;
  }
  return out;
}
const shown = async (...pages) => (await read(archive, typed(pages, { title: `Typed ${++n}` }))).blocks.map((b) => [b.kind, b.text]);

try {
  await runner.check('a heading in bold between two paragraphs is a heading, with no more room around it than a line has', async () => {
    assert.deepEqual(await shown(page(PARA, heavy('The State of Research'), PARA, heavy('What the Books Show'), PARA)),
      [['p', whole], ['h', 'The State of Research'], ['p', whole], ['h', 'What the Books Show'], ['p', whole]]);
  });

  await runner.check('it can take two lines', async () => {
    assert.deepEqual(await shown(page(PARA, heavy('How the Boats Were Brought Home in the Year of'), heavy('the Long Ice'), PARA, PARA)),
      [['p', whole], ['h', 'How the Boats Were Brought Home in the Year of the Long Ice'], ['p', `${whole} ${whole}`]]);
  });

  await runner.check('words in bold inside a paragraph stay in it, also when they fill a line', async () => {
    const page1 = page(PARA[0], PARA[1], heavy('the wall and nobody else was there'), PARA);
    const got = await shown(page1);
    assert.equal(got.length, 1);
    assert.match(got[0][1], /sat on the wall and nobody else was there The boatman/);
    // A sentence in bold is a sentence
    assert.ok((await shown(page(PARA, heavy('Nobody else was there.'), PARA))).every(([kind]) => kind === 'p'));
  });

  await runner.check('names in bold over short lines, and a book all in bold, have no headings', async () => {
    assert.ok((await shown(page(PARA, 20, heavy('Nora Lind'), 'Harbour School', heavy('Owen Price'), 'River School', 20, PARA, PARA))).every(([kind]) => kind !== 'h'));
    const bold = PARA.map(heavy);
    assert.ok((await shown(page(bold, heavy('The State of Research'), bold))).every(([kind]) => kind !== 'h'));
  });

  await runner.check('the questions of an interview, the names over what is said and the words of a glossary stand alone, and are no chapters', async () => {
    for (const heads of [['Where was the boat?', 'And who had seen it?'], ['Owen Price', 'Nora Lind', 'Owen Price', 'Nora Lind'], ['Anchor', 'Ballast', 'Capstan', 'Davit', 'Ebb']]) {
      assert.deepEqual(await shown(page(heads.flatMap((h) => [heavy(h), PARA]))), heads.flatMap((h) => [['p', h], ['p', whole]]));
    }
  });

  await runner.check('a heading with a number keeps its second line', async () => {
    assert.deepEqual(await shown(page(PARA, 8, heavy('1.2 What the Books Show About the Boats of a'), heavy('Very Long Winter'), PARA)),
      [['p', whole], ['h', '1.2 What the Books Show About the Boats of a Very Long Winter'], ['p', whole]]);
  });

  await runner.check('a line alone over a page does not run into the last paragraph of the page before', async () => {
    const got = await shown(page(PARA), page('The Winter Boats', 8, PARA));
    assert.deepEqual(got.map(([, text]) => text), [whole, 'The Winter Boats', whole]);
    const second = page('The Winter Boats', PARA); second[1][1] = IN;
    assert.equal((await shown(page(PARA), second))[1][1], 'The Winter Boats');
  });

  await runner.check('a paragraph that goes on over the page stays one', async () => {
    const got = await shown(page(PARA, PARA.slice(0, 2)), page('the wall in the dark', 'and spoke of the water and of all that it had seen', 'before the bridge was built.', 8, PARA));
    assert.equal(got.length, 2);
    assert.match(got[0][1], /sat on the wall in the dark and spoke/);
  });

  await runner.check('a dense bold numbered list and multi-line bold numbered paragraphs are not headings', async () => {
    const listPage = page(
      PARA,
      8, heavy('1. To check the lanterns along the bridge'), 'Done every dusk.',
      8, heavy('2. To mend the ropes beside the lower pier'), 'Done every week.',
      8, heavy('3. To watch the river gauge after heavy rain'), 'Done in autumn.',
      8, heavy('4. To record each cart crossing before noon'), 'Kept in a ledger.',
      8, heavy('5. To light the beacon when fog hides the bend'), 'Kept till dawn.',
      8, heavy('433. The keeper wrote down what the ferryman said of'),
      heavy('the winter crossing when the ice broke early along'),
      heavy('the northern bank and carried the posts downstream.'),
      8, PARA
    );
    const got = await shown(listPage);
    assert.ok(got.every(([kind]) => kind !== 'h'), `expected no headings, got: ${JSON.stringify(got.filter(([k]) => k === 'h'))}`);
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true });
}
runner.finish();
