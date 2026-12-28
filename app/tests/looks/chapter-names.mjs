// bring-in empty do=tests/looks/chapter-names.mjs
import AdmZip from 'adm-zip';

export default async ({ page, shot }) => {
  const book = new AdmZip();
  const chapters = [['Dawn', 'A bell sounded from somewhere on the far side of the water. The gulls stirred on the roof.'],
    ['The Ferry', 'We had been waiting for an hour when the boat came in.'], ['Light', 'The lamps were still burning in the empty house.']];
  chapters.forEach(([name, text], i) => book.addFile('0' + (i + 1) + ' ' + name + '.md', Buffer.from('## ' + name + '\n\n' + text)));
  await page.setInputFiles('.bringin input[type=file]', { name: 'The Sound.zip', mimeType: 'application/zip', buffer: book.toBuffer() });
  await page.waitForSelector('.bring-row');
  await page.evaluate(() => document.fonts.ready);
  await shot('preview');
  await page.click('.bring-do .primary');
  await page.waitForFunction(() => document.activeElement?.closest('.cm-content') && AX.state.page?.view);
  await page.keyboard.press('Alt+c');
  const rows = page.locator('.desk-panel[aria-label="Contents"] .pp-row.chapter');
  await rows.first().waitFor();
  await page.keyboard.press('Alt+ArrowDown');
  await rows.nth(1).filter({ hasText: 'Dawn' }).waitFor();
  if (await page.locator('.desk-panel[aria-label="Contents"] .pp-row').count() !== 3) throw Error('A chapter appeared twice');
  if (/01 Dawn/.test(await rows.nth(1).textContent())) throw Error('File number on moved chapter');
  await page.evaluate(() => document.fonts.ready);
};
