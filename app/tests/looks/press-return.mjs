// library empty do=tests/looks/press-return.mjs
import fs from 'node:fs';
import path from 'node:path';

const id = 'ms-coast';
export async function prepare(dir) {
  const at = path.join(dir, 'manuscripts', id);
  fs.mkdirSync(at, { recursive: true });
  const chapters = ['At Low Water', 'The Last Ferry', 'Windward'].map((title, i) => {
    const file = '0' + (i + 1) + '.md';
    fs.writeFileSync(path.join(at, file), 'There was a light at the end of the quay. The sea was dark beyond it.\n');
    return { n: i + 1, title, file };
  });
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id, chapters, title: 'The Sound', byline: 'Robin Lake', kind: 'novel' }));
}
export default async ({ page }) => {
  await page.evaluate(id => { location.hash = '#studio/' + id + '/02'; }, id);
  await page.waitForSelector('.cm-content:focus'); await page.keyboard.press('Control+e');
  await page.evaluate(() => {
    window.alexandriaDesktop = {
      onExportFinished(url, done) { window.complete = done; return () => {}; },
      async revealExport() { return true; },
    };
  });
  await page.waitForSelector('.press-return:visible');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('.press-do .primary')]);
  await file.path();
  await page.evaluate(name => window.complete(name), file.suggestedFilename());
  await page.waitForSelector('.press-say button');
  await page.mouse.move(0, 0);
};
