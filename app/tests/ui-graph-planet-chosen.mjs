#!/usr/bin/env node
// Planet: while something is chosen, the names around it recede, but each that is there can still be read.
import { createSampleEpub, importEpubApi, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;
try {
  srv = await startRealServer();
  for (const title of ['The Northern Soundings', 'Harbour Datums', 'A Book of Tides']) await importEpubApi(srv.baseUrl, createSampleEpub({ title, author: 'A. Pilot', year: '1902' }), `${title}.epub`);
  await fetch(`${srv.baseUrl}/api/state`, {
    method: 'PUT',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'graph.of.habitus', value: 'planet' }),
  });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=habitus&light=day&nohint#graph`);
  await page.waitForSelector('#graph-host[data-state=ready][data-graph=planet]', { state: 'attached' });
  const graph = page.frames().find(f => f.url().includes('/graphs/planet/'));
  const rest = () => graph.waitForFunction(() => window.graph?.resting?.());
  await rest();
  await page.keyboard.press('/');
  await page.keyboard.type('Harbour');
  await page.locator('.gfoot-hits button').first().click();
  await page.waitForSelector('.gc');
  await rest();
  const names = await graph.evaluate(() => [...window.__planet.L.shown.values()].filter(r => r.item.kind !== 'pass').map(r => ({ name: r.el.textContent.trim(), kind: r.item.kind, seen: +r.op })));
  await runner.check('the chosen book is named', () => must(names.some(n => n.name.includes('Harbour Datums') && n.seen === 1), JSON.stringify(names)));
  await runner.check('no name is there that cannot be read', () => {
    const faint = names.filter(n => n.seen < 0.6);
    must(!faint.length, JSON.stringify(faint));
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
