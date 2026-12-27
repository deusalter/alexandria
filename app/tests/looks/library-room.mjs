// 'library?60' full mordant legenda day night 1920x1080 do=tests/looks/library-room.mjs
import { planSyntheticArchive } from '../../scripts/seed-generator.mjs';
import fs from 'node:fs';
import path from 'node:path';

export function prepare(dir) {
  const count = type => fs.readdirSync(path.join(dir, type), { withFileTypes: true }).filter(x => x.isDirectory()).length;
  const books = 60 - count('books') - count('manuscripts');
  const plan = planSyntheticArchive({ books, chapters: 1, notes: 0, memories: 0, manuscripts: 0 });
  for (const { workId, chapters, meta } of plan.bookPlans) {
    const folder = path.join(dir, 'books', workId);
    fs.mkdirSync(path.join(folder, 'text'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'meta.json'), JSON.stringify({ ...meta, status: 'unread', progress: 0, timesRead: 0 }));
    for (const ch of chapters) fs.writeFileSync(path.join(folder, 'text', ch.filename), JSON.stringify(ch.data));
  }
}
export default async ({ page, shot }) => {
  await page.evaluate(async () => {
    const { store } = await import('/ui/js/store.js'), { A } = await import('/ui/js/archive.js');
    for (const [id, book] of [['moby', .72], ['leaves', .22], ['frankenstein', 1], ['essays', 1], ['walden', .38]]) {
      const w = A.works.find(w => w.id.includes(id));
      if (!w) continue;
      const t = w.toc.find(c => c.chars > 2000);
      store.set('place.' + w.id, { book, textId: t.textId });
      if (id === 'walden') store.set('libSel', w.id);
    }
    store.set('libSort', 'room');
    (await import('/ui/js/router.js')).redraw();
  });
  await page.locator('.shelf [aria-selected=true]').first().waitFor({ timeout: 3000 }).catch(() => {});
  if (!await page.locator('.lib-find input').count()) throw Error((await page.locator('#main').innerText()).slice(0,140));
  await page.fill('.lib-find input', 'walden');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.lib-thread svg');
  await shot('room');
  await page.locator('.shelf').focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('.lib-down[open] .lib-thread svg');
  const cut = await page.locator('.lib-side').evaluate(side => [...side.querySelectorAll('.lib-mark:not([hidden])')].some(mark => mark.getBoundingClientRect().bottom > side.getBoundingClientRect().bottom + 1));
  if (cut) throw Error('Part of a mark is missing');
};
