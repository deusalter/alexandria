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
  await shot('book');
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('.lib-passage[href^="#studio/"]');
};
