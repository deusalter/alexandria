// What the suites of an empty archive share (ui-first-run, -looks, -adding and -stopping): a server, a browser, and the ten classics as they stand.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner } from '../ui-harness.mjs';

export const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
export const ten = async (page) => { await page.waitForSelector('.shelf [role=option][aria-selected=true]'); return page.locator('.shelf [role=option]'); };
/** What changes softly has done so: no colour, no opacity is still on its way. What goes on for ever is not waited for. */
export const settled = (page) => page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }))
  .then(() => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity)));
export const act = (page) => page.locator('.lib-act');

/** checks(t) does the checks. */
export async function firstRunSuite(checks) {
  const runner = createRunner(), srv = await startRealServer(), browser = await launchBrowser(), pageErrors = [];
  const open = async (theme, size, hash = '') => {
    const page = await browser.newPage({ viewport: { width: size[0], height: size[1] } }); await authenticateContext(page.context(), srv);
    page.setDefaultTimeout(8000); page.on('pageerror', (e) => pageErrors.push(`${theme}: ${e.message}`));
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint${hash}`, { waitUntil: 'load' });
    return page;
  };
  // An archive with windows of its own, one after the other, as after closing the app: nothing is kept in the browser.
  const closing = async (what) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-the-rest-')); let one = null, asked = 0;
    // answers: how many of the ten the server is let answer, then what becomes of the next.
    const start = async (answers, then, hash = '#library') => {
      one = await startRealServer({ archiveDir: dir }); asked = 0;
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }), window = await context.newPage(); await authenticateContext(context, one); window.on('pageerror', (e) => pageErrors.push(e.message));
      await window.route('**/api/starters/*', (r) => (asked++ < answers ? r.continue() : then(r)));
      await window.goto(`${one.baseUrl}/ui/index.html?theme=mordant&nohint${hash}`); return window;
    };
    const close = async (window) => { await window.context().close(); await one.stop(); one = null; }, there = async () => (await fs.readdir(path.join(dir, 'books'))).length;
    try { await what({ start, close, there, asked: () => asked, line: (window) => window.locator('.adding').innerText(), toCome: (window) => window.evaluate(async () => (await import('/ui/js/store.js')).store.get('ten.coming', []).length) }); }
    finally { if (one) await one.stop(); await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }); }
  };
  try {
    await checks({ check: runner.check, srv, browser, pageErrors, open, closing });
    await runner.check('no page errors', () => ok(!pageErrors.length, pageErrors.join('; ')));
  } finally { await browser.close(); await srv.stop(); }
  process.exit(runner.finish() ? 1 : 0);
}
