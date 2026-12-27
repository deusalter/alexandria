export { prepare } from './team-against.mjs';
export default async ({ page, shot, place }) => {
  await page.evaluate(async six => {
    const { A, openChapter } = await import('/ui/js/archive.js'), { store } = await import('/ui/js/store.js');
    await openChapter('t-moby-dick-1');
    A.works = A.works.filter(w => w.id === 'w-moby-dick' || six && !w.guide).sort((a,b) => Number(b.id === 'w-moby-dick') - Number(a.id === 'w-moby-dick')).slice(0, six ? 5 : 1);
    A.manuscripts = A.manuscripts.filter(w => w.id === 'ms-the-salt-assize');
    store.set('libSort', 'title');
    store.set('libSel', 'w-moby-dick');
    (await import('/ui/js/router.js')).redraw();
  },place.includes('?six'));
  await page.waitForSelector('#book-w-moby-dick[aria-selected=true]');
  await page.waitForFunction(() => document.querySelector('.lib-passage')?.textContent);
  await shot('book');
  await page.locator('#book-ms-the-salt-assize').click();
  await page.waitForFunction(() => document.querySelector('.lib-passage')?.hash.startsWith('#studio/'));
};
