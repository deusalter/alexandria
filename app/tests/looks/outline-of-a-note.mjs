// A heading of a note under way in the column. The words are invented.
import fs from 'node:fs';
import path from 'node:path';

const TEXT = `Four beds, each a little over a metre wide, so that both sides can be reached from the path.

## Soil

Heavy at the lower end. After rain it holds a boot.

### Lime

One sack for all four, in the autumn and not again before the third year.

### Sand

None. The first bed had some and is no better for it.

## Water

The butt holds two weeks in June. In August it does not hold one.

## Paths

Bark first, then slabs where the barrow goes.

## What grows where

| Bed | Spring | Summer |
| --- | --- | --- |
| Lower | broad beans | squash |
| Middle | onions | late carrots |

### Along the wall

Two pears and the currants.

## Next year

Move the compost to the shade.
`;
export async function prepare(dir) {
  const at = path.join(dir, 'memory', 'notes', 'Garden');
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'Beds.md'), TEXT);
  fs.writeFileSync(path.join(at, 'Comfrey.md'), 'Cut it three times a year.\n');
  fs.writeFileSync(path.join(at, 'Leaf mould.md'), 'Two winters in the wire bin.\n');
}
export default async ({ page, shot }) => {
  await page.waitForSelector('.nc-heads button');
  await page.evaluate(() => document.fonts.ready);
  const at = (name) => page.locator('.nc-heads button', { hasText: name }).first().boundingBox();
  const a = await at('Water'), b = await at('Soil');
  await page.mouse.move(a.x + 60, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 62, a.y - 6, { steps: 3 });
  await page.mouse.move(b.x + 60, b.y + 3, { steps: 4 });
  await shot('carried');
  await page.mouse.up();
  await page.waitForTimeout(500);
  await shot('landed');
};
