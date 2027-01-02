import fs from 'node:fs';
import path from 'node:path';
import { prepare as manuscript } from './team-against.mjs';

export async function prepare(dir) {
  await manuscript(dir);
  // Each picture gets its own temporary copy of the ten classics.
  const books = path.join(dir, 'books');
  for (const file of fs.readdirSync(books)) if (file !== 'w-moby-dick') fs.renameSync(path.join(books, file), path.join(dir, file));
}
export default async ({ page, shot }) => {
  await page.waitForSelector('#book-w-moby-dick');
  if (!await page.locator('#book-w-moby-dick[aria-selected=true]').count()) await page.keyboard.press('ArrowRight');
  await page.waitForSelector('.lib-passage[href^="#reader/"]');
  await page.waitForSelector('.lib-thread svg');
  await shot('book');
  await page.evaluate(async () => {
    const { store } = await import('/ui/js/store.js');
    const t = await window.ALEXANDRIA.loadText('t-moby-dick-1');
    const b = t.blocks.find(b => b.text?.includes('Some years ago'));
    store.set('place.' + t.workId, { textId: t.id, block: b.id, at: b.text.indexOf('Some years ago') + 1, book: .01 });
    (await import('/ui/js/router.js')).redraw();
  });
  await page.waitForSelector('.lib-passage[href^="#reader/"]');
  await page.waitForSelector('.lib-thread svg');
  await shot('resume');
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('.lib-passage[href^="#studio/"]');
};
