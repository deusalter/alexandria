// library empty do=tests/looks/last-line-seen.mjs
import { createSampleEpub } from '../ui-harness.mjs';

export const poem = () => createSampleEpub({ title: 'Salt Wind', author: 'Paul Reid', chapters: [
  { title: 'The Last Net', body: [
    'Under the pier<br/>the gulls have built a town<br/>of old umbrellas.',
    'At noon the masts<br/>are straight as pins.<br/>My mother lays a table for the wind.',
    'The nets are dry.<br/>The men have gone.<br/>What holds the sea together?',
  ] },
] });

export default async ({ page, shot }) => {
  await page.locator('.lib-picker').first().setInputFiles({ name: 'Salt Wind.epub', mimeType: 'application/epub+zip', buffer: poem() });
  await page.waitForFunction(() => window.ALEXANDRIA?.works?.some(w => w.title === 'Salt Wind'));
  const id = await page.evaluate(() => ALEXANDRIA.works.find(w => w.title === 'Salt Wind').id);
  await page.evaluate(id => AX.go('#reader/' + id), id);
  await page.waitForSelector('.book .blk');
  await page.evaluate(async id => {
    const { readThrough } = await import('/ui/js/read.js');
    readThrough(ALEXANDRIA.get(id));
    AX.go('#library/' + id);
  }, id);
  await page.waitForSelector('.lib-title-row .still-reading');
  await shot('shelf');
  await page.locator('.lib-about').first().click();
  await page.waitForSelector('.bs-facts .still-reading');
};
