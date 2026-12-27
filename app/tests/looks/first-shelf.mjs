export { prepare } from './team-against.mjs';
export default async ({ page, shot }) => {
  await page.evaluate(async () => {
    const { A } = await import('/ui/js/archive.js'), { store } = await import('/ui/js/store.js');
    A.works = A.works.filter(w => w.id === 'w-moby-dick');
    A.manuscripts = A.manuscripts.filter(w => w.id === 'ms-the-salt-assize');
    store.set('libSort', 'title');
    store.set('libSel', A.works[0].id);
    (await import('/ui/js/router.js')).redraw();
  });
  await page.locator('#book-ms-the-salt-assize').waitFor();
  await page.evaluate(() => document.fonts.ready);
};
