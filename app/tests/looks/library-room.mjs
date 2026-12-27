// 'library?60' full mordant legenda day night 1920x1080 do=tests/looks/library-room.mjs
import { planSyntheticArchive } from '../../scripts/seed-generator.mjs';
export default async ({ page, place, shot, base, headers }) => {
  await page.waitForSelector('.lib-journal');
  const size = Number(place.split('?')[1]) || 12;
  const extra = planSyntheticArchive({ books: Math.max(1, size), chapters: 1, notes: 0, memories: 0, manuscripts: 0 }).bookPlans.map(x => ({ ...x.meta, status: 'unread', progress: 0, timesRead: 0 }));
  const corpus = await (await fetch(base + '/api/corpus.js', { headers })).text();
  await page.route('**/api/corpus.js*', async route => {
    const code = `;(() => {
      const a = ALEXANDRIA, more = new Map(${JSON.stringify(extra)}.slice(0, Math.max(0, ${size} - a.works.length - a.manuscripts.length)).map(w => [w.id,w])), get = a.get;
      a.works.push(...more.values()); a.get = id => more.get(id) || get(id);
    })();`;
    await route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: corpus + code });
  });
  await page.reload(); await page.waitForSelector('.lib-journal');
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
  await page.waitForSelector('.shelf [aria-selected=true]');
  await page.fill('.lib-find input', 'walden');
  await page.keyboard.press('Escape');
  await shot('room');
  await page.locator('.shelf').focus();
  await page.keyboard.press('Enter');
};
