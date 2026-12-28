// export/ms-ferry empty do=tests/looks/press-line.mjs
import fs from 'node:fs';
import path from 'node:path';

export function prepare(dir) {
  const at = path.join(dir, 'manuscripts', 'ms-ferry');
  fs.mkdirSync(at, { recursive: true });
  const titles = ['The Stairs', 'A Late Ferry', 'Paper Birds', 'The Spare Room', 'Messages', 'A Door in the Garden Wall', 'Out of Season', 'The Crossing', 'Sunday Morning', 'Home'];
  const clues = ['Larkspur', 'Salt', 'Ink', 'Rain', 'Water', 'Light', 'Sand', 'Snow', 'Bread', 'Music'];
  const chapters = titles.map((title, i) => {
    const file = String(i + 1).padStart(2, '0') + '.md';
    fs.writeFileSync(path.join(at, file), [
      clues[i] + ' was the word written on the back of the ticket. I held it to the window. The lettering was so faint that in the light of the morning I could barely make it out.',
      '“Are you quite sure this is the one?”',
      'I nodded. Across the river somebody was lighting a fire, and the smoke hung in a level line from one end of the quay to the other. It would be a fine day to be out on the water.',
      'I folded the ticket along the old crease and slipped it into my coat. *Wait for the next boat*, the man in the office had said, without looking at me.',
      'In the house on the hill each of the curtains was drawn. A small dog came down the path between the bean poles and laid its head on its paws at the gate.',
      '“Come along,” said Nell. “We can walk.”',
    ].join('\n\n'));
    return { n: i + 1, file, title };
  });
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: 'ms-ferry', kind: 'novel', title: 'The Last Boat to Alderwick', byline: 'Mira Vale', chapters }));
}

export default async function walk({ page, shot, size, theme, light }) {
  const extra = size === '1920x1080' && theme === 'proof' && light === 'night';
  const ready = type => page.waitForFunction(f => document.querySelector('.press-frame:not(.coming)')?.src.includes('format=' + f) && !document.querySelector('.press-frame.coming') && AX.state.place.press.info, type);
  const chapter = async i => { await page.locator('.press-tick').nth(i - 1).click(); await page.mouse.move(1, 1); };
  await ready('pdf');
  await chapter(6);
  if (extra) await shot('Chapter six');
  await page.locator('.press-tick').nth(7).hover();
  await shot('The crossing');
  await page.click('.press-kinds [data-id=docx]'); await ready('docx');
  await page.locator('.press-tick[aria-label*="A Late Ferry"]').click();
  await page.mouse.move(1, 1);
  await shot('Two chapters');
  await page.click('.press-kinds [data-id=epub]'); await ready('epub');
  await chapter(6);
  await page.click('.press-ask:has-text("Cover") .menu-word > button');
  await page.waitForSelector('.press-cover');
  if (extra) await shot('Cloth');
  await page.keyboard.press('ArrowDown');
  if (extra) await shot('Paper');
  if (light === 'night') await page.keyboard.press('ArrowDown');
  await page.locator('.press-cover').evaluate(img => img.decode());
  if (extra) {
    await shot('Slate');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.press-frame:not(.coming)')?.src.includes('coverStyle=night'));
    await ready('epub');
  }
}
