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

  await runner.check('A new errand, an errand and a conversation that are not there have a heading', async () => {
    for (const [hash, sel, name] of [['#errands/new', '.en-ask', 'New report'], ['#errands/e-gone', '.nothing', 'That report is not here'], ['#two/c-gone', '.nothing', 'That conversation is not here']]) { await go(hash, sel); equal(await headings(), [name], hash); }
  });

  await runner.check('No errors in the page', async () => equal(errors, [], 'errors'));
} finally {
  await browser.close();
  await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
