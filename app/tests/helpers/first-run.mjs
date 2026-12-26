// What the suites of an empty archive share (ui-first-run, -looks and -adding): a server, a browser, and the ten classics as they stand.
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
  try {
    await checks({ check: runner.check, srv, browser, pageErrors, open });
    await runner.check('no page errors', () => ok(!pageErrors.length, pageErrors.join('; ')));
  } finally { await browser.close(); await srv.stop(); }
  process.exit(runner.finish() ? 1 : 0);
}
