#!/usr/bin/env node
// UI test: every graph gives a picture of itself (ui/graphs/picture.js). It is what stands in the window, names and all, in
// the size that was asked for; and without names it is the drawing alone, for an agent that is not to read them.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const SIZE = { width: 480, height: 300 };
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

async function pictures(name) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true)));
  try {
    await page.goto(`${srv.baseUrl}/ui/graphs/${name}/index.html?embed=1&hosted=1&calm=0&hour=12`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.isReady && window.graph?.picture && window.graph.resting());
    await page.waitForTimeout(300); // names that fade in
    const taken = how =>
      page.evaluate(async how => {
        const blob = await window.graph.picture(how),
          read = new FileReader();
        return new Promise(done => {
          read.onload = () => done(read.result.split(',')[1]);
          read.readAsDataURL(blob);
        });
      }, how);
    const named = await taken({ width: 480, quality: 0.95 }),
      bare = await taken({ width: 480, quality: 0.95, names: false }),
      large = await taken({ width: 960 });
    const seen = (await page.screenshot()).toString('base64');
    // A card or a page that lies open over it is yours alone.
    await page.evaluate(() =>
      document.body.append(
        Object.assign(document.createElement('div'), {
          textContent: 'My note',
          style: 'position:fixed;inset:20px;background:#fff;color:#000',
        }),
      ),
    );
    const covered = await taken({ width: 480, quality: 0.95 });
    const [apart, without, over, wide, high] = await page.evaluate(
      async list => {
        const read = async base64 => {
          const image = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))])),
            pen = new OffscreenCanvas(480, 300).getContext('2d');
          pen.drawImage(image, 0, 0, 480, 300);
          return [pen.getImageData(0, 0, 480, 300).data, image.width, image.height];
        };
        const [[seen], [named], [bare], [covered], [, w, h]] = await Promise.all(list.map(read)),
          far = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / (a.length * 0.75);
        return [far(seen, named), far(named, bare), far(named, covered), w, h];
      },
      [seen, named, bare, covered, large],
    );
    must(apart < 6, `it is not what stands in the window: ${apart}`);
    must(without > 0.2, `without names it is the same: ${without}`);
    must(over < 1, `what lies open over the graph is in its picture: ${over}`);
    must(wide === 960 && high === 600, `${wide} × ${high}`);
    must(!errors.length, errors.join(' | '));
  } finally {
    await context.close();
  }
}

try {
  srv = await startRealServer();
  await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }),
    'one.epub',
  );
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Harbour Datums', author: 'Arthur Venn', year: '1902' }), 'two.epub');
  browser = await launchBrowser();
  for (const name of ['planet', 'cloisonne', 'murmuration', 'celestial', 'pixelfield'])
    await runner.check(`${name}: the picture is what stands in the window, and has no names when it is not to`, () => pictures(name));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
