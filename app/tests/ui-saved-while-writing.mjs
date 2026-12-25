#!/usr/bin/env node
// UI test: who writes on without a pause is saved all the same: a note, a new note, today, an older day and a template.
// When the file changes elsewhere meanwhile, the page stays under your hands until you pause.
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
  put('memory/notes/Quay.md', 'The quay was empty.\n');
  put('memory/notes/Slow.md', 'The tide was out.\n');
  put('memory/yours/h-2025-03-06.md', '---\nid: h-2025-03-06\ndate: 2025-03-06\n---\n\nNo wind.\n');
  put('templates/note/Shore.md', 'Shells.\n');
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
      must(all.length > 8 && said.includes(all.trim()), `the last words did not follow: ${JSON.stringify([all, said])}`);
      await page.close();
    });
  const end = async (page, box) => {
    await page.locator(box).first().click();
    await page.waitForSelector('.md-edit:focus');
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

  /** Another program writes the file two seconds after you began. You write on for eight, and then pause. */
  const meets = (what, place, box, file, theirs, versions) =>
    runner.check(`${what} that changes elsewhere stays under your hands while you write on, and your words come whole beside it`, async () => {
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
      page.on('pageerror', e => errors.push(e.message));
      let refused = 0;
      page.on('response', r => r.request().method() === 'PUT' && [404, 409].includes(r.status()) && refused++);
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory${place}`);
      await end(page, box);
      const address = page.url(),
        from = Date.now();
      let wrote = '',
        last = from,
        gap = 0;
      for (let k = 0; k < 40 || Date.now() - from < 8000; k++) {
        if (theirs && k >= 14) put(file, theirs), (theirs = '');
        const letter = 'lantern '[k % 8];
        await page.keyboard.press(letter.replace(' ', 'Space'));
        wrote += letter;
        await page.waitForTimeout(Math.max(0, last + 150 - Date.now()));
        gap = Math.max(gap, Date.now() - last);
        last = Date.now();
        if (gap < 600) must(page.url() === address && (await page.evaluate(() => !!document.activeElement.closest('.sheet'))), `after ${last - from} ms the page went away, ${wrote.length} letters in`);
      }
      must(gap >= 600 || refused, 'no save met the other text while you wrote');
      const all = wrote.trim();
      let now = [];
      for (let i = 0; i < 100; i++) {
        now = await versions();
        if (now.some(x => x.includes(all))) break;
        await page.waitForTimeout(100);
      }
      await page.waitForTimeout(1000); // nothing more comes after it
      now = await versions();
      must(now.length === 2 && now.filter(x => x.includes('From elsewhere.')).length === 1 && now.filter(x => x.includes(all)).length === 1, `${all} in ${JSON.stringify(now)}`);
      await page.close();
    });
  const files = (folder, name) => () =>
    fs.readdirSync(path.join(srv.archiveDir, folder)).filter(f => f.startsWith(name)).map(f => fs.readFileSync(path.join(srv.archiveDir, folder, f), 'utf8'));
  await Promise.all([
    meets('a note', '/n/Quay.md', '.ns-body .sheet p', 'memory/notes/Quay.md', 'From elsewhere.\n', files('memory/notes', 'Quay')),
    meets('a template', '/templates/note/Shore.md', '.sheet p', 'templates/note/Shore.md', 'From elsewhere.\n', files('templates/note', 'Shore')),
    meets('an older day', '', '.db-day[data-id="h-2025-03-06"] .sheet p', 'memory/yours/h-2025-03-06.md', '---\nid: h-2025-03-06\ndate: 2025-03-06\n---\n\nFrom elsewhere.\n', async () =>
      files('memory/yours', '')().filter(x => /^date: "?2025-03-06/m.test(x))),
    runner.check('while a save takes long, not every letter asks for another', async () => {
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
      const sent = [];
      let held = null;
      await page.route('**/api/notes/file', async route => {
        if (route.request().method() !== 'PUT') return route.continue();
        sent.push(Date.now());
        await (held ||= new Promise(done => setTimeout(done, 7000)));
        return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no"}' });
      });
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Slow.md`);
      await end(page, '.ns-body .sheet p');
      const from = Date.now();
      while (Date.now() - from < 13500) await page.keyboard.press('a'), await page.waitForTimeout(140);
      must(sent.length && sent.length <= 4, `${sent.length} saves in 13 seconds: ${sent.map(t => t - from).join(' ')}`);
      await page.unroute('**/api/notes/file');
      await page.close({ runBeforeUnload: false });
    }),
  ]);
  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
