import fs from 'node:fs';
import path from 'node:path';

export const id = 't-stairs-1', workId = 'w-stairs';
export const ending = [
  'At dusk the river rose another inch. The boatman took the lantern down from its nail and stood it on the step below the one where I sat.',
  'There were six steps under water now. I could still see the pale stone of the seventh, with the names of the ferrymen cut into its edge.',
  'It was the first time I had seen my father’s name there.',
];
export function prepare(dir, figures = false) {
  const d = path.join(dir, 'books', workId);
  fs.mkdirSync(path.join(d, 'text'), { recursive: true });
  fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify({ id: workId, title: 'The River Stairs', author: 'Ada Marsh', language: 'English' }));
  const rows = [
    'The ferry was still on the far bank when I came down to the river. A man in a black coat sat in the stern, the oars drawn up beside him like a pair of folded wings.',
    'I had walked all the way from the station with my bag in my hand, expecting to find the old bridge where the train had left it twenty years before. There was a space between two houses where the road ran out, and beyond it a flight of stone steps.',
    'From the bottom of the steps a bell rope ran up to a little wooden shelter. I pulled once. The sound came back from the other bank as clear as if somebody there had rung in answer.',
    'The man stood up, put the oars into the water and came across. He did not ask where I was going. He knew the house by the orchard, and the short path from the landing through the reeds.',
    'We waited for the turn of the tide.',
    ...figures ? [{ kind: 'h', text: 'The reckoning' }, { kind: 'table', rows: [['Tuesday', 'Four feet'], ['Friday', 'Seven feet']], text: 'Tuesday | Four feet\nFriday | Seven feet' },
      { kind: 'image', src: 'assets/tide.png', caption: 'The old landing', width: 1, height: 1 }] : [],
    ...ending.map((text, i) => i ? text : { text, em: [[3, 7]] }),
  ];
  if (figures) {
    fs.mkdirSync(path.join(d, 'assets'));
    fs.writeFileSync(path.join(d, 'assets', 'tide.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQYV2NgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==', 'base64'));
  }
  const blocks = rows.map((row, i) => ({ kind: 'p', id: id + ':' + (i + 1), n: i + 1, ...(typeof row === 'string' ? { text: row } : row) }));
  fs.writeFileSync(path.join(d, 'text', '001.json'), JSON.stringify({ id, workId, title: 'The Ferryman', n: 1, blocks, footnotes: [] }));
}

export async function chooseEnd(page) {
  await page.evaluate(async () => {
    const { rangeOf } = await import('/ui/reader/offsets.js'), P = AX.state.page;
    const [a, , z] = [...P.col.querySelectorAll('p.blk')].slice(-3);
    const r = rangeOf(a, 0, 1), end = rangeOf(z, 0, z._text.length);
    P.flow.reveal(P, r);
    r.setEnd(end.endContainer, end.endOffset);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await page.waitForSelector('.selbar:not([hidden])');
}

export default async ({ page, shot }) => {
  await page.waitForSelector('.book .column p.blk');
  await page.keyboard.press('p');
  await page.waitForSelector('.book.turned');
  await chooseEnd(page);
  await shot('chosen');
  await page.click('.selbar button:text-is("Note")');
  await page.keyboard.insertText('The river is a calendar here. The names appear as the water falls.');
  // On a narrow spread Escape folds a saved note out of sight.
  if (!await page.locator('.book.narrow').count()) await page.keyboard.press('Escape');
  await page.waitForSelector('.note[data-a^="a-"]');
  await page.mouse.move(15, 200);
  if (!await page.locator('.book.narrow').count()) {
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForFunction(() => [...document.querySelectorAll('.blk:has(mark.hl)')].every(b => getComputedStyle(b).boxShadow === 'none' && !b.querySelector('mark.lit')));
  }
};
