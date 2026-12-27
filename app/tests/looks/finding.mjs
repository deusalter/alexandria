// library mordant legenda day night 1280x800 1920x1080 do=tests/looks/finding.mjs
export { prepare } from './team-against.mjs';

export default async ({ page, shot }) => {
  await shot('shelf');
  await page.evaluate(async () => {
    const { store } = await import('/ui/js/store.js'), { A } = await import('/ui/js/archive.js');
    const w = A.works.find(x => x.id.includes('moby-dick')), id = w.toc.filter(t => t.chars > 2000)[3].textId;
    await A.loadText(id);
    store.set('last.reader', id);
    store.set('last.studio', 'ms-the-salt-assize/07');
    store.set('lately', ['#reader/' + id, '#studio/ms-the-salt-assize/07']);
  });
  await page.keyboard.press('Control+k');
  await page.waitForSelector('#finder input');
  await shot('open');
  const type = async word => {
    await page.locator('#finder input').fill(word);
    await page.waitForSelector('#hits[aria-busy=false] .fi-hit');
  };
  await type('wh');
  await shot('wh');
  await type('whale');
};
