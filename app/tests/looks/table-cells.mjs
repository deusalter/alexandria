// Writing in one cell of a table. The words are invented.
import fs from 'node:fs';
import path from 'node:path';

const TEXT = `What stands where, and when it is out of the ground.

| Bed | Spring | Summer | Lifted |
| --- | --- | --- | ---: |
| Lower | broad beans | **squash**, two plants | 40 |
| Middle | onions from sets | late carrots under fleece | 12 |
| Upper | garlic | [[Leaf mould]] and nothing else | |

The lower bed rests next year.
`;
export async function prepare(dir) {
  const at = path.join(dir, 'memory', 'notes', 'Garden');
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'Beds.md'), TEXT);
  fs.writeFileSync(path.join(at, 'Leaf mould.md'), 'Two winters in the wire bin.\n');
}
export default async ({ page, shot }) => {
  await page.waitForSelector('.sheet td');
  await page.evaluate(() => document.fonts.ready);
  await shot('read');
  await page.locator('.sheet td', { hasText: 'onions' }).click();
  await page.keyboard.press('End');
  await shot('pressed');
  await page.keyboard.type(', the red ones');
  await shot('written');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  await shot('empty');
};
