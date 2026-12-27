import fs from 'node:fs';
import path from 'node:path';

export async function prepare(dir) {
  const metaPath = path.join(dir, 'manuscripts', 'ms-the-pond-in-winter', 'manuscript.json');
  if (fs.existsSync(metaPath)) {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    if (meta.chapters?.[0]) meta.chapters[0].summary = 'Measuring the winter ice and sounding the depth of the pond.';
    if (meta.chapters?.[1]) meta.chapters[1].summary = 'Who lived along the shore before the woods grew back.';
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n');
  }
}

export default async ({ page, shot }) => {
  await page.waitForSelector('.cm-content');
  await page.waitForSelector('.read-foot button');
  await page.locator('.read-foot button', { hasText: 'Contents' }).click();
  await page.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
  await page.mouse.move(10, 10);
  await shot('contents');

  await page.locator('.pp-row[aria-selected="true"] .pp-more').click();
  await page.waitForSelector('.pp-edit:not([hidden])');
  await page.mouse.move(10, 10);
};
