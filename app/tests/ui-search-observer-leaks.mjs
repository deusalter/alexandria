#!/usr/bin/env node
// Opening and closing Search (Ctrl+K) disconnects its ResizeObservers and releases
// detached whole-line / hand-line elements so repeated searches do not leak DOM or listeners.
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];

try {
  await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  await page.addInitScript(() => {
    const targetsByRO = new Map();
    const OrigRO = window.ResizeObserver;
    window.ResizeObserver = class extends OrigRO {
      constructor(...a) { super(...a); targetsByRO.set(this, new Set()); }
      observe(t, ...rest) { targetsByRO.get(this)?.add(t); return super.observe(t, ...rest); }
      unobserve(t) { targetsByRO.get(this)?.delete(t); return super.unobserve(t); }
      disconnect() { targetsByRO.delete(this); return super.disconnect(); }
    };
    window.__roAudit = () => {
      let searchRO = 0, detached = 0;
      for (const set of targetsByRO.values()) {
        for (const el of set) {
          if (el?.matches?.('.fi-list, .whole-book')) searchRO++;
          if (el && !el.isConnected) detached++;
        }
      }
      return { searchRO, detached };
    };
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

  await runner.check('Closing Search disconnects list/whole ResizeObservers and keeps listeners flat across 6 rounds', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint#nowhere`, { waitUntil: 'load' });
    await page.waitForTimeout(150);

    const openAndClose = async () => {
      await page.keyboard.press('Control+k');
      await page.waitForFunction(() => !!document.querySelector('#finder:not([hidden]) .fi-field input'));
      await page.locator('#finder .fi-field input').fill('soundings');
      await page.waitForFunction(() => document.querySelector('#finder .fi-list')?.getAttribute('aria-busy') === 'false' && document.querySelectorAll('#finder .fi-hit').length > 0);
      await page.waitForTimeout(80);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !!document.querySelector('#finder[hidden]'));
    };

    // Warm two cycles so lazy modules and one-time listeners settle before baseline.
    await openAndClose();
    await openAndClose();
    const base = await snap();

    for (let i = 0; i < 6; i++) await openAndClose();

    const audit = await page.evaluate(() => window.__roAudit());
    ok(audit.searchRO === 0, `leaked ${audit.searchRO} Search/whole-book ResizeObserver targets after close`);
    ok(audit.detached === 0, `still observing ${audit.detached} detached elements in ResizeObservers after close`);

    const after = await snap();
    const dNodes = after.nodes - base.nodes;
    const dListeners = after.listeners - base.listeners;
    ok(dNodes < 80, `DOM nodes grew by ${dNodes} across 6 Search rounds (${base.nodes} -> ${after.nodes})`);
    ok(dListeners < 35, `listeners grew by ${dListeners} across 6 Search rounds (${base.listeners} -> ${after.listeners})`);
  });

  await runner.check('No uncaught page errors', () => ok(!pageErrors.length, pageErrors.join('; ')));
  await context.close();
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
