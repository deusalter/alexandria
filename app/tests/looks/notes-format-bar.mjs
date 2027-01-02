// Chosen words in Notes (open block and resting paragraphs) and Daybook, with the shared format bar.
import fs from 'node:fs';
import path from 'node:path';

export function prepare(dir) {
  const notes = path.join(dir, 'memory', 'notes');
  fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(
    path.join(notes, 'Harbour.md'),
    [
      'The harbour bell rang twice before dawn and the watchmen turned their lanterns low.',
      '',
      'At the weighbridge the carts stood ready, *loaded with salt* and covered in canvas.',
      '',
      'Farther out beyond the pier a red light blinked across the water.',
    ].join('\n') + '\n',
  );
}

export default async ({ page, shot }) => {
  await page.waitForSelector('.sheet .md-block');
  await page.evaluate(() => document.fonts.ready);

  // 1. Resting selection across two paragraphs.
  await page.evaluate(() => {
    const blocks = document.querySelectorAll('.sheet .md-block');
    const first = document.createTreeWalker(blocks[0], NodeFilter.SHOW_TEXT).nextNode();
    const second = document.createTreeWalker(blocks[2], NodeFilter.SHOW_TEXT).nextNode();
    const r = document.createRange();
    r.setStart(first, first.data.indexOf('harbour bell'));
    r.setEnd(second, second.data.indexOf('pier') + 4);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
  });
  await page.waitForSelector('.selbar.fmt-bar:not([hidden])');
  await shot('resting');

  // 2. Open block with Italic already active.
  await page.keyboard.press('Escape');
  await page.evaluate(() => getSelection().removeAllRanges());
  await page.locator('.sheet .md-block').nth(1).click();
  await page.waitForSelector('.sheet .md-edit');
  await page.evaluate(() => {
    const el = document.querySelector('.sheet .md-edit');
    const i = el.value.indexOf('loaded with salt');
    el.focus();
    el.setSelectionRange(i, i + 'loaded with salt'.length);
    el.dispatchEvent(new Event('select', { bubbles: true }));
  });
  await page.waitForSelector('.selbar.fmt-bar:not([hidden])');
  await shot('open-block');

  // 3. Daybook Today box.
  await page.evaluate(() => { location.hash = '#human-memory/daybook'; });
  await page.waitForSelector('.today .db-write');
  await page.click('.today .db-write');
  await page.keyboard.type('Fresh wind off the bay before the first ferry.');
  await page.evaluate(() => {
    const el = document.querySelector('.today .db-write');
    const i = el.value.indexOf('wind off the bay');
    el.setSelectionRange(i, i + 'wind off the bay'.length);
    el.dispatchEvent(new Event('select', { bubbles: true }));
  });
  await page.waitForSelector('.selbar.fmt-bar:not([hidden])');
};
