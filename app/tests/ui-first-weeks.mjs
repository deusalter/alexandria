#!/usr/bin/env node
// What people meet in their first weeks: words to an agent that could not be kept, steps pressed quickly one after the
// other, a long folder of notes you come back to, and a keyboard that stays where it was.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, nav, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, equal = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
let srv = await startRealServer();
const errors = [], put = (name, text) => { const file = path.join(srv.archiveDir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const { texts: [c1, c2] } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick' }), 'soundings.epub');
for (let i = 0; i < 430; i++) put(`memory/notes/Coast/Bay ${String(i).padStart(3, '0')}.md`, `Bay ${i} lies open.\n`);
srv = await srv.restart();

const browser = await launchBrowser();
try {
  const open = async (hash, sel) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(ctx, srv);
    const page = await ctx.newPage(); page.setDefaultTimeout(process.env.CI ? 30000 : 9000); page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex'].map((id) => ({ id, installed: true, version: '1' })) }));
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint${hash}`, { waitUntil: 'load' }); await page.waitForSelector(sel);
    const go = async (to, there) => { await page.evaluate((h) => window.AX.go(h), to); await page.waitForSelector(there); };
    return { page, go, on: () => page.evaluate(() => document.activeElement.textContent.trim() || document.activeElement.localName), button: (within, name) => page.locator(within + ' button', { hasText: name }).first(), close: () => ctx.close() };
  };

  await Promise.all([
    runner.check('A long folder of notes is as long as it was when you come back, and when something in it changes', async () => {
      const { page, close } = await open('#human-memory/f/Coast', '.fp-row'), rows = () => page.locator('.fp-row').count(); equal(await rows(), 200, 'at first');
      await page.locator('.fp button', { hasText: 'more' }).click(); await page.waitForFunction(() => document.querySelectorAll('.fp-row').length === 400); const name = await page.locator('.fp-row').nth(350).getAttribute('href');
      await page.evaluate(() => addEventListener('click', (e) => { const row = e.target.closest?.('.fp-row'); if (row) window.stood = row.getBoundingClientRect().top; }, true));
      await page.locator('.fp-row').nth(350).click(); await page.waitForFunction((h) => location.hash === h, name); await page.goBack(); await page.waitForFunction(() => document.querySelectorAll('.fp-row').length === 400);
      const stands = () => page.waitForFunction((h) => Math.abs(document.querySelector(`.fp-row[href="${h}"]`).getBoundingClientRect().top - window.stood) < 3, name); await stands();
      put('memory/notes/Coast/New bay.md', 'It is new.\n'); await page.waitForFunction(() => /New bay/.test(document.querySelector('.fp-row')?.textContent)); equal(await rows(), 400, 'after a change');
      await stands();
      // The rest is asked for, and before it comes another note is written and the folder drawn afresh.
      let come; const held = new Promise((done) => { come = done; }); await page.route('**/api/notes/list?*offset=400*', async (r) => { await held; await r.continue(); }, { times: 1 });
      await page.locator('.fp button', { hasText: '31 more' }).click(); put('memory/notes/Coast/Second bay.md', 'It is newer.\n'); await page.waitForFunction(() => /Second bay/.test(document.querySelector('.fp-row')?.textContent)); come();
      await page.waitForFunction(() => document.querySelectorAll('.fp-row').length === 432 && !document.querySelector('.fp button')); await close();
    }),
  ]);

  await runner.check('"More" in a long folder that comes too late says nothing, and the keyboard is on the first row it brought, whichever is drawn first', async () => {
    const rows = (page, n) => page.waitForFunction((n) => document.querySelectorAll('.fp-row').length === n, n), more = (page) => page.locator('.fp button', { hasText: 'more' }), held = async (page, at) => { let now; const said = new Promise((r) => { now = r; }); let asked; const came = new Promise((r) => { asked = r; }); await page.route(`**/api/notes/list?*offset=${at}*`, async (r) => { asked(); await said; await now.how(r); }, { times: 1 }); return { came, answer: (how) => { now.how = how; now(); } }; };
    for (let i = 0; i < 6; i++) put(`memory/notes/Coast/Chart ${i}.canvas`, '{"nodes":[],"edges":[]}');
    { const { page, close } = await open('#human-memory/f/Coast', '.fp-row'), first = await held(page, 200); await more(page).focus(); await page.keyboard.press('Enter'); await first.came; put('memory/notes/Coast/Third bay.md', 'Newer still.\n'); await page.waitForFunction(() => document.querySelectorAll('.fp-row').length > 380);
      first.answer((r) => r.fulfill({ status: 503, json: { error: 'The disk is asleep.' } })); await page.waitForTimeout(400); ok(!(await page.locator('#toast').textContent().catch(() => '')).includes('asleep'), 'a word about what is there'); await close(); }
    { const { page, close } = await open('#human-memory/f/Coast', '.fp-row'), was = await page.locator('.fp-row').count(); await more(page).focus(); const redraw = await held(page, 0); put('memory/notes/Coast/Fourth bay.md', 'The newest.\n'); await redraw.came;
      await page.keyboard.press('Enter'); await page.waitForFunction((n) => document.querySelectorAll('.fp-row').length > n && document.activeElement.matches('.fp-row'), was); const at = await page.evaluate(() => document.activeElement.getAttribute('href')); redraw.answer((r) => r.continue());
      await page.waitForFunction(() => /Fourth bay/.test(document.querySelector('.fp-row')?.textContent)); await page.waitForFunction((h) => document.activeElement?.getAttribute('href') === h, at); await close(); }
  });

  await runner.check('A choice made is not gone back to', async () => {
    const { page, close } = await open('#library', '.lib-lead'); await nav.hide(page); await page.waitForSelector('.lib-lead .menu-word button'); const order = page.locator('.menu-word button', { hasText: 'Order' }); await order.focus(); await page.keyboard.press('Enter'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await page.waitForFunction(() => /Order/.test(document.activeElement.textContent)); await page.waitForTimeout(300);
    await page.evaluate(() => { document.activeElement.blur(); window.AX.render(); }); await page.waitForTimeout(200); ok(!(await page.evaluate(() => document.activeElement.matches('.menu-word button'))), 'taken back to Order'); await close();
  });

  await runner.check('No errors in the page', async () => equal(errors, [], 'errors'));
} finally {
  await browser.close();
  await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
