#!/usr/bin/env node
// What people meet in their first weeks: words to an agent that could not be kept, steps pressed quickly one after the
// other, a long folder of notes you come back to, and a keyboard that stays where it was.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, equal = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
let srv = await startRealServer();
const errors = [], put = (name, text) => { const file = path.join(srv.archiveDir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const { texts: [c1, c2] } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick' }), 'soundings.epub');
const nodes = [{ ref: c1 + ':1', quote: 'mark cut into stone' }, { ref: c2 + ':1', quote: 'an empty bay' }];
const found = (n) => put(`discoveries/d-00${n}.json`, JSON.stringify({ id: 'd-00' + n, agent: 'claude', status: 'new', date: '2026-12-1' + n, title: 'Mark ' + n, thesis: `Mark ${n} is older than the map.`, explanation: 'The stone says so.', wrongIf: 'The stone was moved.', strength: .5, nodes }));
[1, 2, 3, 4, 5].forEach(found);
const claims = (more = []) => put('memory/agents/claude/claims.jsonl', ['You read by night.', 'You trust old maps.', ...more].map((claim, i) => JSON.stringify({ id: 'am-' + (i + 1), kind: 'understanding', agent: 'claude', title: claim, claim, text: claim, confidence: .9 - i / 10, status: 'active', updated: '2026-12-20', evidence: [{ ref: c1 + ':1', quote: 'mark cut into stone', for: true }] })).join('\n') + '\n');
claims();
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
  /** The archive refuses it, once you say so. */
  const refuse = async (page, url) => { let now; const wait = new Promise((done) => { now = done; }); await page.route(url, async (r) => { if (r.request().method() === 'GET') return r.continue(); await wait; await r.fulfill({ status: 503, json: { error: 'The disk is full.' } }); }); return now; };

  await Promise.all([
    runner.check('Why you contest a discovery is not lost when it cannot be kept, nor by the trouble of another one', async () => {
      const { page, go, on, button, close } = await open('#discovery/d-001', '.thought .th-acts'), why = page.locator('.th-slip textarea');
      let now = await refuse(page, '**/verdict'); await button('.thought', 'Contest').click(); await page.keyboard.type('The stone was moved.'); await page.keyboard.press('Enter'); await page.waitForSelector('.th-reply'); now();
      await why.waitFor(); equal(await why.inputValue(), 'The stone was moved.', 'the words'); equal(await on(), 'Contest', 'the keyboard');
      await page.unroute('**/verdict'); now = await refuse(page, '**/d-002/verdict'); await go('#discovery/d-002', '.thought'); await page.waitForTimeout(700); await button('.thought', 'Keep').click(); await go('#discovery/d-003', '.thought'); await page.waitForTimeout(700); await button('.thought', 'Contest').click(); await page.keyboard.type('Half a'); now();
      await page.waitForFunction(() => /Could not save/.test(document.getElementById('toast')?.textContent)); await page.keyboard.type(' word'); equal(await why.inputValue(), 'Half a word', 'what you are writing');
      await go('#discovery/d-001', '.th-slip:not([hidden])'); await page.locator('.th-slip button', { hasText: 'Cancel' }).click(); await go('#discovery/d-004', '.thought'); await go('#discovery/d-001', '.thought .th-acts:not([hidden]) .main'); await page.waitForTimeout(300); ok(await page.isHidden('.th-slip'), 'what you cancelled stays closed');
      await button('.thought', 'Contest').click(); equal(await why.inputValue(), 'The stone was moved.', 'the words, still'); await button('.th-slip', 'Contest').click(); await page.waitForFunction(() => document.querySelector('.th-reply')?.textContent === 'The stone was moved.');
      now = await refuse(page, '**/d-005/verdict'); await go('#discovery/d-005', '.thought'); await page.waitForTimeout(300); await button('.thought', 'Contest').click(); await page.keyboard.type('Not so.'); await page.keyboard.press('Enter'); await page.waitForSelector('.th-reply'); await page.unroute('**/d-005/verdict'); await button('.thought', 'Undo').click(); await button('.thought', 'Keep').waitFor(); now(); await page.waitForTimeout(400); ok(await page.isHidden('.th-slip'), 'undone meanwhile, it does not open');
      await close();
    }),

    runner.check('[ and ] pressed quickly go as many steps, and a word typed into nothing still does nothing', async () => {
      const { page, close } = await open('#discovery/d-005', '.thought'), at = () => page.evaluate(() => location.hash); await page.waitForTimeout(800);
      const all = [await at()]; for (let i = 0; i < 3; i++) { await page.keyboard.press(']'); await page.waitForTimeout(60); all.push(await at()); }
      equal(new Set(all).size, 4, 'three steps ' + all); await page.keyboard.press('['); await page.waitForFunction((h) => location.hash === h, all[2]);
      await page.waitForTimeout(800); await page.keyboard.type('sx', { delay: 90 }); await page.waitForTimeout(500); equal(await at(), all[2], 'typed'); ok(await page.$('.thought .th-acts .main'), 'x did not dismiss it'); await close();
    }),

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

  await runner.check('The keyboard stays on a link whose number has changed, and a choice made is not gone back to', async () => {
    const { page, go, on, close } = await open('#discovery/d-004', '.fd-kinds a'), link = page.locator('.fd-kinds a', { hasText: 'New' }), was = (await link.textContent()).trim(); await link.focus();
    found(6); claims(['You came back.']); await page.waitForFunction((w) => ![...document.querySelectorAll('.fd-kinds a')].some((a) => a.textContent.trim() === w), was); await page.waitForTimeout(100); ok(/^New/.test(await on()), 'on ' + await on());
    await go('#library', '.lib-lead .menu-word button'); const order = page.locator('.menu-word button', { hasText: 'Order' }); await order.focus(); await page.keyboard.press('Enter'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await page.waitForFunction(() => /Order/.test(document.activeElement.textContent)); await page.waitForTimeout(300);
    await page.evaluate(() => { document.activeElement.blur(); window.AX.render(); }); await page.waitForTimeout(200); ok(!(await page.evaluate(() => document.activeElement.matches('.menu-word button'))), 'taken back to Order'); await close();
  });

  await runner.check('No errors in the page', async () => equal(errors, [], 'errors'));
} finally {
  await browser.close();
  await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
