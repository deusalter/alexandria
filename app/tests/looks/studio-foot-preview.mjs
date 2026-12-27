import fs from 'node:fs';
import path from 'node:path';

export async function prepare(dir) {
  const metaPath = path.join(dir, 'manuscripts', 'ms-the-pond-in-winter', 'manuscript.json');
  if (fs.existsSync(metaPath)) {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    if (meta.chapters?.[0]) meta.chapters[0].summary = 'Measuring the winter ice and sounding the depth of the pond.';
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n');
  }
  const notePath = path.join(dir, 'memory', 'notes', 'Fieldnotes', 'Notes on The Sounding.md');
  fs.mkdirSync(path.dirname(notePath), { recursive: true });
  fs.writeFileSync(notePath, '---\ntitle: Notes on The Sounding\n---\n\nFor The Sounding: keep the line of the shore clear before the ice breaks.\n');
}

export default async ({ page, shot }) => {
  await page.waitForSelector('.cm-content');
  await page.waitForSelector('.read-foot button');
  await page.locator('.read-foot button', { hasText: 'Contents' }).click();
  await page.waitForSelector('.desk-panel[aria-label="Contents"]:not([hidden])');
  await page.mouse.move(10, 10);
  await shot('contents');

  await page.locator('.read-foot button', { hasText: 'Notes' }).click();
  await page.waitForSelector('.desk-beside:not([hidden])');
  await page.waitForSelector('.beside-book');
  await page.mouse.move(10, 10);
  await page.waitForTimeout(300);
};
