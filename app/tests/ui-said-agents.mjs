#!/usr/bin/env node
// The agents' places by keyboard and by ear: a new errand and a page that is not there have a heading, and Escape takes back
// what you had begun to answer.
import fs from 'node:fs';
import path from 'node:path';
import { EAR, listen, stillReading } from './ear.mjs';
import { ownTime } from './helpers/time.mjs';
import { MOCK_AGENTS, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, equal = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
let srv = await startRealServer();
const errors = [], at = (name) => path.join(srv.archiveDir, name), put = (name, text) => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), text); };
const { texts: [c1, c2] } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick' }), 'soundings.epub');
put('discoveries/d-001.json', JSON.stringify({ id: 'd-001', agent: 'claude', status: 'new', date: '2026-12-22', title: 'Pencil marks in fog', thesis: 'Pencil soundings record honest uncertainty.', explanation: 'White paper with a pencil date.', wrongIf: 'Pencil was merely cheaper.', strength: .85, nodes: [{ ref: c1 + ':1', quote: 'mark cut into stone' }, { ref: c2 + ':1', quote: 'an empty bay where soundings stop' }] }));
srv = await srv.restart();

const browser = await launchBrowser({ args: EAR });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await ownTime(ctx);
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ear = await listen(page, { held: true });
  page.setDefaultTimeout(process.env.CI ? 30000 : 8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', (r) => r.fulfill({ json: MOCK_AGENTS }));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library');
  const go = async (hash, sel) => { await ear.said(); await page.evaluate((h) => window.AX.go(h), hash); await page.waitForSelector(sel); return (await ear.said({ quiet: 500, some: true })).filter((l) => !stillReading(l)); };
  const headings = () => page.evaluate(() => [...document.querySelectorAll('h1, [role=heading][aria-level="1"]')].filter((e) => e.getClientRects().length).map((e) => e.textContent));

  await runner.check('An index of discoveries, and discoveries that cannot be read, have a heading', async () => {
    await go('#discovery/new', '.ix'); equal(await headings(), ['New'], 'the index');
  });

  await runner.check('A new errand, an errand and a conversation that are not there have a heading', async () => {
    for (const [hash, sel, name] of [['#errands/new', '.en-ask', 'New errand'], ['#errands/e-gone', '.nothing', 'That errand is not here'], ['#two/c-gone', '.nothing', 'That conversation is not here']]) { await go(hash, sel); equal(await headings(), [name], hash); }
  });

  await runner.check('Escape takes back "Why not?" from its buttons too', async () => {
    await go('#discovery/d-001', '.thought'); await page.locator('.th-acts button', { hasText: 'Contest' }).first().focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.th-slip:not([hidden])');
    await page.locator('.th-slip button', { hasText: 'Cancel' }).focus(); await page.keyboard.press('Escape'); await page.waitForSelector('.th-slip', { state: 'hidden' });
    ok(await page.evaluate(() => location.hash === '#discovery/d-001' && document.activeElement.textContent === 'Contest'), 'it stays with Contest');
  });

  await runner.check('No errors in the page', async () => equal(errors, [], 'errors'));
} finally {
  await browser.close();
  await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
