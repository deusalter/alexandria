#!/usr/bin/env node
// UI test: beside a thing in the shape of its book the graphs write its own name, not the book's once more.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const BOOK = 'The Northern Soundings';
let srv = null,
  browser = null;
try {
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: BOOK, author: 'Clara Fenwick', year: '1894' }), 'one.epub');
  const { graph } = await fetch(`${srv.baseUrl}/api/graph`, { headers: srv.headers })
    .then(r => r.json())
    .then(g => ({ graph: g.graph || g }));
  const chapters = graph.nodes
    .map(n => n.label)
    .filter(l => l.startsWith(`${BOOK} · `) && l.split(' · ').length === 2)
    .map(l => l.split(' · ')[1]);
  must(chapters.length > 1, `the book has ${chapters.length} chapters in the graph`);
  browser = await launchBrowser();
  let shown = null; // one graph at a time: five of them are too much for a slow computer
  for (const name of ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet'])
    await runner.check(name, async () => {
      await shown?.close();
      shown = await browser.newContext({ viewport: { width: 900, height: 600 }, reducedMotion: 'reduce' });
      await authenticateContext(shown, srv);
      const page = await shown.newPage();
      page.setDefaultTimeout(60000);
      // Three of them write on a canvas.
      await page.addInitScript(() => {
        window.written = new Set();
        for (const kind of [window.CanvasRenderingContext2D, window.OffscreenCanvasRenderingContext2D]) {
          const real = kind.prototype.fillText;
          kind.prototype.fillText = function (text, ...at) {
            window.written.add(String(text));
            return real.call(this, text, ...at);
          };
        }
      });
      await page.goto(`${srv.baseUrl}/ui/graphs/${name}/index.html?embed=1&hosted=1&calm=0&zoom=mid`, { waitUntil: 'commit' });
      const said = () => page.evaluate(() => [...window.written, ...document.body.innerText.split('\n')].map(s => s.trim()));
      await page.waitForFunction(() => window.graph?.resting?.());
      // From half way Planet names the summits only, and so small a book has one: it goes to a chapter, as from the app.
      if (name === 'planet')
        await page.evaluate(
          id => postMessage({ type: 'graph.control', op: 'go', id }, location.origin),
          graph.nodes.find(n => n.label === `${BOOK} · ${chapters[0]}`).id,
        );
      let all = [];
      for (const end = Date.now() + 30000; Date.now() < end && !all.some(s => chapters.includes(s)); await page.waitForTimeout(200))
        all = await said();
      must(
        all.some(s => chapters.includes(s)),
        `no chapter is named: ${all.join(' | ').slice(0, 400)}`,
      );
      const twice = all.filter(s => s.startsWith(`${BOOK} · `));
      must(!twice.length, `the book is named once more: ${twice.slice(0, 3).join(' | ')}`);
    });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
