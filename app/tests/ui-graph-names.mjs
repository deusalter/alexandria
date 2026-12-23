#!/usr/bin/env node
// The titles in the pixel graph stand beside their shape, not on it: what lies under each is looked at in the picture itself.
import { createSampleEpub, importEpubApi, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
// Books of several sizes, so that there are large shapes and small ones.
const BOOKS = [
  ['The Northern Soundings', 60],
  ['Harbour Datums', 36],
  ['Notes on Fog', 14],
  ['A Pilot’s Book', 6],
];
const book = ([title, count]) =>
  createSampleEpub({
    title,
    chapters: Array.from({ length: count }, (_, c) => ({
      title: `Chapter ${c + 1}`,
      body: Array.from(
        { length: 10 },
        (_, p) => `Mark ${c * 10 + p + 1} of ${title} was cut above the highest tide, and read again in calm weather.`,
      ),
    })),
  });

try {
  srv = await startRealServer();
  for (const [i, b] of BOOKS.entries()) await importEpubApi(srv.baseUrl, book(b), `book-${i}.epub`);
  browser = await launchBrowser();

  for (const [width, height] of [
    [1280, 800],
    [1920, 1080],
  ]) {
    await runner.check(`at ${width}×${height} every shape is whole, with its title beside it`, async () => {
      const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      await page.goto(`${srv.baseUrl}/ui/graphs/pixelfield/index.html?embed=1&hosted=1`);
      await page.waitForFunction(n => window.graph?.resting?.() && window.__pf.titles().length >= n, BOOKS.length, { timeout: 60000 });
      const titles = await page.evaluate(() => window.__pf.titles());
      await page.addStyleTag({ content: '#ov { visibility: hidden }' });
      const picture = (await page.screenshot()).toString('base64');
      const under = await page.evaluate(
        async ([picture, titles]) => {
          const image = new Image();
          image.src = `data:image/png;base64,${picture}`;
          await image.decode();
          const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }),
            c = canvas.getContext('2d');
          c.drawImage(image, 0, 0);
          const paper = c.getImageData(2, 2, 1, 1).data;
          return titles.map(({ name, box: [x0, y0, x1, y1] }) => {
            const { data } = c.getImageData(x0, y0, x1 - x0, y1 - y0);
            let inked = 0;
            for (let i = 0; i < data.length; i += 4)
              if (Math.abs(data[i] - paper[0]) + Math.abs(data[i + 1] - paper[1]) + Math.abs(data[i + 2] - paper[2]) > 60) inked++;
            return [name, Math.round((inked / (data.length / 4)) * 1000) / 10];
          });
        },
        [picture, titles],
      );
      if (process.env.SHOW) console.log(JSON.stringify(under));
      const on = under.filter(([, share]) => share > 4);
      must(!on.length, `a title lies on what is drawn (share of its place that is inked): ${on.map(n => n.join(' ')).join(', ')}`);
      await ctx.close();
    });
  }
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
