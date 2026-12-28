#!/usr/bin/env node
// UI test: beside a thing in the shape of its book the graphs write its own name, not the book's once more. Where only some
// things are lit, and no book has its name there, each says which book it is of.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const BOOK = 'The Northern Soundings',
  OTHER = 'The Southern Bearings'; // with chapters of the same names
let srv = null,
  browser = null;
try {
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: BOOK, author: 'Clara Fenwick', year: '1894' }), 'one.epub');
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: OTHER, author: 'Arthur Venn', year: '1902' }), 'two.epub');
  const { graph } = await fetch(`${srv.baseUrl}/api/graph`, { headers: srv.headers })
    .then(r => r.json())
    .then(g => ({ graph: g.graph || g }));
  const chapters = graph.nodes
    .map(n => n.label)
    .filter(l => l.startsWith(`${BOOK} · `) && l.split(' · ').length === 2)
    .map(l => l.split(' · ')[1]);
  must(chapters.length > 1, `the book has ${chapters.length} chapters in the graph`);
  const between = graph.edges.findIndex(e => {
    const [a, b] = [e.source, e.target].map(i => graph.nodes[i].label);
    return a.includes(' · ') && b.includes(' · ') && a.startsWith(BOOK) !== b.startsWith(BOOK);
  });
  must(between >= 0, 'nothing ties a chapter of one book to one of the other');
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
      await page.goto(`${srv.baseUrl}/ui/graphs/${name}/index.html?embed=1&hosted=1&calm=0&zoom=mid&hour=12`, { waitUntil: 'commit' });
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
      // Only some are lit.
      const control = (op, more) => page.evaluate(m => postMessage(m, location.origin), { type: 'graph.control', op, ...more });
      const both = async (how, names, one = false) => {
        let all = [];
        const missing = () => names.filter(n => !all.some(s => s.replace(/\d+$/, '') === n)); // Planet counts what a summit holds
        for (const end = Date.now() + 30000; Date.now() < end && (!all.length || missing().length > one); await page.waitForTimeout(200))
          all = await said();
        must(missing().length <= one, `${how}, ${missing()} is not named: ${all.join(' | ').slice(0, 400)}`);
      };
      await control('clear');
      await control('whole');
      await control('find', { text: chapters[0] });
      await both(
        'found',
        [BOOK, OTHER].map(b => `${b} · ${chapters[0]}`),
        name === 'planet', // the other may lie behind it
      );
      await control('link', { id: between });
      await both(
        'tied',
        ['source', 'target'].map(end => graph.nodes[graph.edges[between][end]].label),
      );
    });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
