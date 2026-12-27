#!/usr/bin/env node
// Works cited, set as they are printed: each at the edge, and what goes on further in. Each comes in whole, and prose whose
// paragraphs begin further in is read as before. All of it made up here.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { typed, lines, read, LEFT, STEP } from './helpers/typed-pdf.mjs';
import { createRunner } from './ui-harness.mjs';

const runner = createRunner(), archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-pdf-hang-'));
const PROSE = ['The boatman knew the river and the keeper knew the', 'bridge, and in the evening the two of them sat on ', 'the wall and spoke of the water and of the weather', 'and of the year in which the river had been frozen'];
/** Words set in lines of `wide` letters, the first at the edge and the rest `by` further in, or the other way about. */
const set = (texts, y, { wide = 50, by = 30, first = 0 } = {}) => {
  const out = []; let at = y;
  for (const text of texts) {
    let row = '', x = first ? LEFT + by : LEFT; const room = () => wide - Math.round((x - LEFT) / 6);
    const put = () => { out.push([row, x, at]); at += STEP; x = first ? LEFT : LEFT + by; row = ''; };
    for (const word of text.split(' ')) { if (row && row.length + 1 + word.length > room()) put(); row += (row ? ' ' : '') + word; }
    put();
  }
  return out;
};
const page = lines([...PROSE, ...PROSE, ...PROSE, ...PROSE, ...PROSE], 80), works = [
  'Wick, Ada. 1901. The Keeper of the Bridge and Other Accounts of the River. London: Harbour Press.',
  'Vela, Marta. 1911. “On the Keeping of Tide Tables.” Harbour Studies 4 (2): page 41.',
  'Orne, Jo. 1899. Salt.',
  'de Vries, Jan. 1905. The Lamp and Those Who Kept It Burning, Told by a Son of the House. London: Harbour Press.',
  'Quarrie, Tobit. 1920. A Dinner at the Weigh House, with an Account of the Scales. Edited by Ada Wick. London: Harbour Press.',
];
const said = async (rows) => (await read(archive, typed([page, [['Works Cited', LEFT, 60, 16], ...rows]]))).texts.at(-1).blocks.filter((b) => b.kind !== 'h' && b.page === 2).map((b) => b.text);

try {
  await runner.check('each work cited is one paragraph, however many lines it takes', async () => {
    assert.deepEqual(await said(set(works, 90)), works);
  });
  await runner.check('also with a number in brackets, and with a little room between them', async () => {
    const numbered = works.map((w, i) => `[${i + 1}] ${w}`); let y = 90;
    assert.deepEqual(await said(numbered.flatMap((w) => { const rows = set([w], y, { by: 12 }); y = rows.at(-1)[2] + STEP + 5; return rows; })), numbered);
  });
  await runner.check('prose whose paragraphs begin further in is read as it was', async () => {
    const paragraphs = [PROSE.join(' ').replace(/ +/g, ' ') + '.', 'Nobody asked the boatman why, and he said nothing of it until the spring had come and gone.', 'Then he told it to the keeper, who wrote it down in the book that lay under the lamp.'];
    assert.deepEqual(await said(set(paragraphs, 90, { first: 1, by: 18 })), paragraphs);
  });
} finally { await fs.rm(archive, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);
