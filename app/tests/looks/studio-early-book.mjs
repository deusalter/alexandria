import fs from 'node:fs';
import path from 'node:path';
import { syncNoteIndex } from '../../server/notes/index-db.mjs';

const MS = 'ms-salt-early';
const CH1 = [
  'White ground stretched from the timber slipway to the outer stake where Ines knelt with her brass rule. The ebb had left a skin of salt over the shingle, bright enough to sting the eyes even before the sun cleared the weir.',
  'She checked the notch Corviston had cut at Candlemas. Half a hand lower than the winter register, and pared clean with a plane so the grain looked weathered by frost rather than iron.',
  'Down by the drying pans, Hale lifted the shutter on the third sluice. Water ran thin and dark over the boards, carrying chaff and weed toward the channel where the commissioners’ barge would anchor at noon.',
  '“Leave the ledger open,” she called across the flats. “Let them read the old measure before they see the new one.”',
  'Hale glanced up from the sluice iron, squinting against the white glare off the salt crust. Beyond the reed beds a gull swung low over the outer marker, and the bell at the causeway chapel rang the half-hour across the flats.',
  'By the time the barge cleared the bend, three parish bailiffs were already waiting on the stone apron with their wax boxes slung over their coats. None of them looked toward the new notch; all three watched Ines fold the brass rule and slip it into her apron pocket.',
].join('\n\n');

export async function prepare(dir) {
  const work = path.join(dir, 'manuscripts', MS);
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, '01-white-ground.md'), CH1);
  fs.writeFileSync(path.join(work, '02-the-salt-tally.md'), '');
  fs.writeFileSync(path.join(work, 'manuscript.json'), JSON.stringify({
    id: MS,
    title: 'The Salt Assize',
    kind: 'novel',
    parts: [],
    chapters: [
      { id: `${MS}/01`, n: 1, title: 'White Ground', file: '01-white-ground.md', words: 229 },
      { id: `${MS}/02`, n: 2, title: 'The Salt Tally', file: '02-the-salt-tally.md', words: 0 },
    ],
  }, null, 2));
  fs.writeFileSync(path.join(work, 'belongs.json'), JSON.stringify({ folders: ['The Salt Assize'], showFirst: false }));
  const put = (rel, body) => {
    const p = path.join(dir, 'memory/notes/The Salt Assize', rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  };
  put('Characters/Ines.md', 'Ines keeps the salt register for the tidal commissioners.');
  put('Characters/Hale.md', 'Hale watches the weir sluices at ebb tide.');
  put('Places/The Slipway.md', 'Timber slipway south of the drying pans.');
  put('Plot/Salt Register.md', 'The winter mark was cut half a hand too low.');
  await syncNoteIndex(dir);
}

export default async function visit({ page, shot }) {
  await page.evaluate((id) => { location.hash = `#studio/${id}/home`; }, MS);
  await page.waitForSelector('.sh-chapter.is-early-lead');
  await page.waitForSelector('.sh-folder-line:has-text("Characters")');
  await page.evaluate(() => document.fonts.ready);
  // Put keyboard focus on the open chapter to verify ONE single mark (never two nested frames)
  await page.keyboard.press('Tab');
  await page.locator('.sh-chapter[data-n="1"]').focus();
  await shot('two-chapters-focused');
  // Click the empty companion chapter: Chapter 1 keeps the large leaf and only the mark moves
  await page.click('.sh-chapter[data-n="2"]');
  await page.waitForFunction(() =>
    document.querySelector('.sh-chapter[data-n="2"]')?.classList.contains('is-selected') &&
    document.querySelector('.sh-chapter[data-n="1"]')?.classList.contains('is-early-lead')
  );
}
