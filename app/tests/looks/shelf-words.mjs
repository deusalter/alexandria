import fs from 'node:fs';
import path from 'node:path';
import { prepare as shelf } from './first-shelf.mjs';

export async function prepare(dir) {
  await shelf(dir);
  const file = path.join(dir, 'books', 'w-moby-dick', 'meta.json');
  const title = 'Moby-Dick (Melville, Herman)';
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), title, short: title,
    author: 'Herman Melville', authorSort: 'Melville, Herman', sourceFilename: 'Moby-Dick (Herman Melville) (a collection).epub' }));
  const draft = path.join(dir, 'manuscripts', 'ms-the-salt-assize');
  fs.writeFileSync(path.join(draft, '01-the-assessors-barge.md'), '> *The gulls went first,\n> and then the **fishing boats**\n> slipped out of the harbour.*\n');
  fs.writeFileSync(path.join(draft, '12-the-second-sky.md'), '# The Second Sky\n\n_The last boat came in at dusk.\n[[The sea wall|The old wall]] had gone under,\nand the [lanterns](lanterns.md) were already burning._[^1]\n[^1]: margin\n');
}

export default async ({ page, shot }) => {
  await page.waitForSelector('#book-w-moby-dick');
  if (!await page.locator('#book-w-moby-dick[aria-selected=true]').count()) await page.keyboard.press('ArrowRight');
  await page.waitForSelector('.lib-passage[href^="#reader/"]');
  await page.waitForSelector('.lib-thread svg');
  await shot('book');
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('.lib-passage[href^="#studio/"]');
};
