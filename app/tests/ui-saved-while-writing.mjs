#!/usr/bin/env node
// UI test: who writes on without a pause is saved all the same: a note, a new note, today, an older day and a template.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

try {
  srv = await startRealServer();
  const put = (at, text) => (fs.mkdirSync(path.dirname(path.join(srv.archiveDir, at)), { recursive: true }), fs.writeFileSync(path.join(srv.archiveDir, at), text));
  put('memory/notes/Harbour.md', 'The boats lay still.\n');
  put('memory/yours/h-2025-03-05.md', '---\nid: h-2025-03-05\ndate: 2025-03-05\n---\n\nThe ferry was late.\n');
  put('templates/note/Walk.md', 'Seen today.\n');
  must((await fetch(`${srv.baseUrl}/api/notes/tree`, { headers: srv.headers })).ok, 'the folders cannot be read');
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);

  /** Writes a letter every 150 ms, without a pause, until the archive has some of the words. */
  const writesOn = (what, place, begin) =>
    runner.check(`${what} is saved while you write on`, async () => {
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
      page.on('pageerror', e => errors.push(e.message));
      let saves = 0,
        said = '';
      page.on('response', r => {
        const asked = r.request();
        if (!['POST', 'PUT'].includes(asked.method()) || !r.ok() || !/\/api\/(notes\/file|memory|templates)/.test(r.url())) return;
        const { content, body, page: template } = asked.postDataJSON() || {};
        const words = content ?? body ?? template ?? '';
        if (/lantern/.test(words)) saves++, (said = words);
      });
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory${place}`);
      await begin(page);
      const from = Date.now();
      let gap = 0, // the longest wait between two letters: on a slow computer it is a pause
        last = from,
        k = 0;
      while (!saves && Date.now() - from < 15000) {
        await page.keyboard.press(('lantern '[k++ % 8]).replace(' ', 'Space'));
        await page.waitForTimeout(Math.max(0, last + 150 - Date.now()));
        gap = Math.max(gap, Date.now() - last);
        last = Date.now();
      }
      const took = Date.now() - from;
      must(saves, `not saved in ${took} ms of writing; the longest gap was ${gap} ms`);
      must(gap > 650 || (took > 3500 && saves === 1), `saved after ${took} ms already, ${saves} times: ${said}`);
      // What came after it follows.
      const words = () => page.evaluate(() => document.activeElement.value ?? '');
      const all = await words();
      for (let i = 0; i < 100 && !said.includes(all.trim()); i++) await page.waitForTimeout(50);
      must(all.length > 20 && said.includes(all.trim()), `the last words did not follow: ${JSON.stringify([all, said])}`);
      await page.close();
    });
  const end = async (page, box) => {
    await page.locator(box).first().click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' ');
  };
  await Promise.all([
    writesOn('a note', '/n/Harbour.md', page => end(page, '.ns-body .sheet p')),
    writesOn('a new note', '/new', async page => {
      await page.waitForSelector('.ns-title:focus');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.md-edit:focus');
    }),
    writesOn('a template', '/templates/note/Walk.md', page => end(page, '.sheet p')),
  ]);
  await Promise.all([
    writesOn('today', '', page => page.locator('.today .db-write').click()),
    writesOn('an older day', '', page => end(page, '.db-day[data-id="h-2025-03-05"] .sheet p')),
  ]);
  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
