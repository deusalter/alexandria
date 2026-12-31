#!/usr/bin/env node
// Leaving the Library disconnects every shelf IntersectionObserver and ResizeObserver
// so repeated visits to a large shelf do not retain detached rows or listeners.
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];

try {
  await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
  const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
  const shelve = (n) => corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get;
    const more = Array.from({ length: ${n} - 1 }, (_, i) => ({ ...one, id: 'w' + i, title: 'Volume ' + i, short: '', author: 'Author ' + (i % 26), authorSort: 'Author ' + (i % 26), year: 1800 + (i % 200), spineMm: 14 + (i % 30), heightMm: 180 + (i % 70) }));
    A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;

  for (const theme of ['proof', 'mordant']) {
    await runner.check(`Leaving a 300-book Library releases shelf observers and detached nodes (${theme})`, async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(context, srv);
      const page = await context.newPage();
      page.on('pageerror', e => pageErrors.push(`${theme}: ${e.message}`));
      await page.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: shelve(300) }));
      await page.addInitScript(() => {
        const liveIO = new Set(), liveRO = new Set();
        const OrigIO = window.IntersectionObserver;
        window.IntersectionObserver = class extends OrigIO {
          constructor(...a) { super(...a); }
          observe(t) { if (t?.matches?.('.st-row, .m-row')) liveIO.add(this); return super.observe(t); }
          disconnect() { liveIO.delete(this); return super.disconnect(); }
        };
        const OrigRO = window.ResizeObserver;
        window.ResizeObserver = class extends OrigRO {
          constructor(...a) { super(...a); }
          observe(t) { if (t?.matches?.('.shelf')) liveRO.add(this); return super.observe(t); }
          disconnect() { liveRO.delete(this); return super.disconnect(); }
        };
        window.__shelfObservers = () => ({ io: liveIO.size, ro: liveRO.size });
      });

      const cdp = await context.newCDPSession(page);
      await cdp.send('Performance.enable');
      await cdp.send('HeapProfiler.enable');
      const snap = async () => {
        for (let i = 0; i < 3; i++) {
          await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
          await new Promise(r => setTimeout(r, 40));
        }
        const { metrics } = await cdp.send('Performance.getMetrics');
        const map = Object.fromEntries(metrics.map(m => [m.name, m.value]));
        return { nodes: map.Nodes || 0, listeners: map.JSEventListeners || 0 };
      };

      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=night&nav=left&nohint#nowhere`, { waitUntil: 'load' });
      await page.waitForTimeout(150);

      // Warm one visit so one-time caches/fonts settle before baseline.
      await page.evaluate(() => { location.hash = '#library'; });
      await page.waitForFunction(() => !!document.querySelector('.page.library .shelf [id^="book-"]'));
      await page.evaluate(() => { location.hash = '#nowhere'; });
      await page.waitForFunction(() => !document.querySelector('.page.library'));
      const base = await snap();

      for (let i = 0; i < 6; i++) {
        await page.evaluate(() => { location.hash = '#library'; });
        await page.waitForFunction(() => !!document.querySelector('.page.library .shelf [id^="book-"]'));
        await page.evaluate(() => { location.hash = '#nowhere'; });
        await page.waitForFunction(() => !document.querySelector('.page.library'));
      }

      const obs = await page.evaluate(() => window.__shelfObservers());
      ok(obs.io === 0, `${theme}: leaked ${obs.io} shelf IntersectionObservers after leaving Library`);
      ok(obs.ro === 0, `${theme}: leaked ${obs.ro} shelf ResizeObservers after leaving Library`);

      const after = await snap();
      const dNodes = after.nodes - base.nodes;
      const dListeners = after.listeners - base.listeners;
      ok(dNodes < 120, `${theme}: DOM nodes grew by ${dNodes} across 6 visits (${base.nodes} -> ${after.nodes})`);
      ok(dListeners < 40, `${theme}: listeners grew by ${dListeners} across 6 visits (${base.listeners} -> ${after.listeners})`);

      await context.close();
    });
  }

  await runner.check('No uncaught page errors', () => ok(!pageErrors.length, pageErrors.join('; ')));
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
