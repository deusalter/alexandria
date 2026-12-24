// Only for looking: two old pictures in the public domain, put into a book of the seed.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), BOOK = 'w-on-the-origin-of-species-by-means-of-natural-selection';
export async function prepare(dir) {
  const d = path.join(dir, 'books', BOOK), f = fs.readdirSync(path.join(d, 'text')).map((n) => path.join(d, 'text', n)).find((n) => /accompanying diagram/i.test(fs.readFileSync(n, 'utf8'))); fs.mkdirSync(path.join(d, 'assets'), { recursive: true });
  for (const n of ['tree.jpg', 'island.jpg']) fs.copyFileSync(path.join(here, n), path.join(d, 'assets', n));
  const t = JSON.parse(fs.readFileSync(f, 'utf8')), i = t.blocks.findIndex((b) => /accompanying diagram/i.test(b.text || ''));
  t.blocks.splice(i + 1, 0, { id: t.id + ':901', kind: 'image', src: 'assets/tree.jpg', alt: 'The diagram', width: 1400, height: 1000, caption: 'The divergence of character, and the descent of the species A and I.' }, { id: t.id + ':902', kind: 'image', src: 'assets/island.jpg', alt: 'A map', width: 640, height: 1038 }); fs.writeFileSync(f, JSON.stringify(t));
}
export default async ({ page, shot }) => {
  await page.waitForFunction(() => AX.state.page?.flow?.active); const id = await page.evaluate(() => AX.state.page.flow.active.id);
  const inView = () => page.evaluate(() => { const i = document.querySelector('.plate img[role=button]'), b = i?.getBoundingClientRect(); return { top: b && Math.round(b.top), tall: b && Math.round(b.height), chapter: AX.state.page?.flow?.active?.id, place: AX.state.page?.flow?.place()?.block, plates: document.querySelectorAll('.plate img[role=button]').length }; });
  const tell = [await inView()];
  const went = await page.evaluate((id) => AX.state.page.flow.go(id, { block: id + ':901', top: .1 }).then(() => 'went', (e) => e.message), id); tell.push(went, await inView());
  await page.waitForFunction(() => document.querySelectorAll('.plate img[role=button]').length > 1); tell.push(await inView());
  if (!(tell.at(-1).top > 0 && tell.at(-1).top < 700)) { await new Promise((r) => setTimeout(r, 1500)); tell.push(await inView()); await page.evaluate((id) => AX.state.page.flow.go(id, { block: id + ':901', top: .1 }), id); tell.push('again', await inView()); if (!(tell.at(-1).top > 0 && tell.at(-1).top < 700)) throw new Error(JSON.stringify(tell)); console.log('SECOND TIME', JSON.stringify(tell)); }
  const how = () => page.evaluate(() => [...document.querySelectorAll('.plate img')].map((i) => ({ src: i.getAttribute('src'), complete: i.complete, wide: i.naturalWidth, loading: i.loading, decoding: i.decoding, opacity: getComputedStyle(i).opacity, filter: getComputedStyle(i).filter, blend: getComputedStyle(i).mixBlendMode, up: getComputedStyle(i.closest('.plate')).opacity })));
  console.log('AT ONCE', JSON.stringify(await how())); await shot('page');
  await page.evaluate(() => Promise.all([...document.querySelectorAll('.plate img')].map((i) => i.decode()))); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); await shot('decoded');
  await new Promise((r) => setTimeout(r, 1200)); console.log('LATER', JSON.stringify(await how())); await shot('later'); const box = await page.locator('.plate img[role=button]').first().boundingBox(); await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const rest = () => page.waitForFunction(() => { const e = document.querySelector('.near-plate'); return !e.getAnimations({ subtree: true }).length; }); await rest(); await shot('whole');
  const b = await page.locator('.near-pic').boundingBox(); await page.mouse.click(b.x + b.width * .3, b.y + b.height * .3); await rest(); await shot('closer');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('.near-plate').hidden);
  await page.evaluate((id) => AX.state.page.flow.go(id, { block: id + ':902', top: .02 }), id); await page.keyboard.press('z'); await rest(); await shot('map');
};
