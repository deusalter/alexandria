#!/usr/bin/env node
// Your days are drawn again when something comes from elsewhere. You stay where you are in them: also when they are drawn
// twice before the window has been, and when you scroll on in that very moment. On a slow computer it lasts long enough for both.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-redrawn-')), yours = path.join(dir, 'memory', 'yours');
const equal = (is, should, what) => { if (JSON.stringify(is) !== JSON.stringify(should)) throw new Error(`${what}: ${JSON.stringify(is)}, not ${JSON.stringify(should)}`); };
fs.mkdirSync(yours, { recursive: true });
for (let n = 10; n < 28; n++) fs.writeFileSync(path.join(yours, `2025-05-${n}-entry.md`), `---\nid: h-2025-05-${n}\ndate: 2025-05-${n}\ntitle: 2025-05-${n}\nkind: journal\n---\n\n${'The tide went out. '.repeat(40)}\n`);
let srv, browser;
try {
  [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), launchBrowser()]);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 640 }, reducedMotion: 'reduce' }), errors = [];
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(); page.setDefaultTimeout(patient(15000)); page.on('pageerror', (e) => errors.push(e.message));
  /** Scrolled to 400; then the page is drawn again so many times, and scrolled on by so much, all before the window is drawn. Where you are then. */
  const place = (times, on) => page.evaluate(async ([times, on]) => {
    const { redraw } = await import('/ui/js/router.js'), days = () => document.querySelector('.db.scroller'), frame = () => new Promise(requestAnimationFrame), was = days();
    was.scrollTop = 400; await frame(); await frame();
    for (let i = 0; i < times; i++) redraw();
    if (days() === was) return 'it was not drawn again';
    if (on) days().scrollTop += on;
    await frame(); await frame(); await frame();
    return days().scrollTop;
  }, [times, on]);
  for (const theme of ['fairsheet', 'mordant']) {
    await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}#human-memory`);
    await page.waitForFunction(() => { const d = document.querySelector('.db.scroller'); return d && d.scrollHeight > d.clientHeight + 800; });
    await runner.check(`${theme}: drawn again, your days stand where you were in them`, async () => equal(await place(1, 0), 400, 'you are at'));
    await runner.check(`${theme}: drawn again twice at once, too`, async () => equal(await place(2, 0), 400, 'you are at'));
    await runner.check(`${theme}: what you scroll in that moment goes on from there`, async () => equal(await place(1, 30), 430, 'you are at'));
  }
  await runner.check('no errors in the page', async () => equal(errors, [], 'errors'));
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
