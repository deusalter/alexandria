// bring-in empty do=tests/looks/draft-folder.mjs
import fs from 'node:fs';
import path from 'node:path';
import { word, p, says } from '../helpers/word-draft.mjs';

export default async ({ page, dir, shot }) => {
  const root = path.join(dir, 'The Sound');
  for (const part of ['Land', 'Sea']) fs.mkdirSync(path.join(root, part), { recursive: true });
  fs.writeFileSync(path.join(root, 'Land', 'Dawn.md'), 'The gulls came first, wheeling high over the sloping roofs. One by one the windows of the harbour lit up.');
  fs.writeFileSync(path.join(root, 'Land', 'Light.docx'), word(p(says('From the road the houses were invisible behind the trees. Only the light in the high window told us where to turn.'))));
  fs.writeFileSync(path.join(root, 'Sea', '2 Ferry.md'), 'We waited for the ferry on the broken steps below the quay.');
  fs.writeFileSync(path.join(root, 'Sea', '10 Bell.md'), 'Three bells. The night watch was over.');
  const button = page.getByRole('button', { name: 'Bring in a folder' });
  await button.waitFor();
  await shot('choose');
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), button.press('Enter')]);
  await picker.setFiles(root);
  await page.waitForSelector('.bring-row');
  if (await page.locator('.bring-row').count() !== 4 || await page.locator('.bring-part').count() !== 2) throw Error('Missing chapter or part');
  await page.evaluate(() => document.fonts.ready);
};
