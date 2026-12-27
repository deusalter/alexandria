import fs from 'node:fs';
import path from 'node:path';
import { syncNoteIndex } from '../../server/notes/index-db.mjs';

const MS = 'ms-the-salt-assize';
const OUTLINE = [
  '# Part I · Low Water', '',
  '## 1. White Ground', 'Ines measures the dry salt crust beside the slipway.',
  '### Beat One', 'Mist lifts over the flats.', '### Beat Two', 'Hale arrives at the parapet.', '',
  '## 2. The Low-Water Stake', 'Corviston pared the timber mark half a hand lower.',
  '### Beat Three', 'Sera rows across the channel.', '',
  '## 3. The Locked Press', 'Ines opens the oak press and finds two salt tallies.', '',
  '## 4. The Salt Tally', 'Before the commissioners gather at noon, Ines lays both hazel sticks across the ledger table.', '',
  '# Part II · The Salt Tax', '',
  '## 5. The Commissioners Barge', 'The black barge anchors off the stone stair.', '',
  '## 6. Rain on the Boards', 'Squalls wash the chalk boundaries off the drying pans.', '',
  '# Part III · Lanterns on the Weir', '',
  '## 7. Night Watch', 'Three lanterns burn along the sluice planks.', '',
  '## 8. The New Mark', 'Ines cuts the true high-water mark into the quay stone.', '',
].join('\n');

export async function prepare(dir) {
  const work = path.join(dir, 'manuscripts', MS);
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, '01-white-ground.md'), 'White ground stretched from the slipway to the outer stake where Ines knelt with her brass rule.');
  fs.writeFileSync(path.join(work, '02-the-low-water-stake.md'), 'At the stake, Corviston’s mark had been recut half a hand lower than the winter line.');
  fs.writeFileSync(path.join(work, 'manuscript.json'), JSON.stringify({
    id: MS, title: 'The Salt Assize', kind: 'novel', parts: [],
    chapters: [
      { id: `${MS}/01`, n: 1, title: 'White Ground', file: '01-white-ground.md', words: 17 },
      { id: `${MS}/02`, n: 2, title: 'The Low-Water Stake', file: '02-the-low-water-stake.md', words: 15 },
    ],
  }, null, 2));
  fs.writeFileSync(path.join(work, 'belongs.json'), JSON.stringify({ folders: ['The Salt Assize'], showFirst: false }));
  const put = (rel, body) => { const p = path.join(dir, 'memory/notes/The Salt Assize', rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
  put('Plot/Book Outline.md', OUTLINE);
  put('Plot/Scene List.md', '# Act I\n\n## 1. Dawn\nFog.\n## 2. Noon\nCourt.\n## 3. Dusk\nBell.\n');
  put('Characters/Ines.md', 'Ines keeps the salt register for the tidal commissioners.');
  put('Characters/Hale.md', 'Hale checks the weir lanterns after dark.');
  put('Places/The Slipway.md', 'Timber slipway south of the drying pans.');
  await syncNoteIndex(dir);
}

export default async function visit({ page, shot }) {
  await page.evaluate((id) => { location.hash = `#studio/${id}/home`; }, MS);
  await page.waitForSelector('.sh-from-btn');
  await page.evaluate(() => document.fonts.ready);
  await page.click('.sh-from-btn');
  await page.waitForSelector('.sh-from-item');
  await shot('list');
  await page.click('.sh-from-item:has-text("Book Outline")');
  await page.waitForSelector('.sh-outline-bar');
  await shot('preview');
  await page.click('.sh-outline-apply');
  await page.waitForSelector('.sh-chapter[data-n="4"]');
  await page.click('.sh-chapter[data-n="4"]');
  await page.waitForSelector('.sh-plan-source');
}
