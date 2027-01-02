#!/usr/bin/env node
// UI test: a question about words in one entry of the Daybook says which entry it is and which words, since a day can
// have several. No agent is called: the page's request is answered here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-ask-day-')), yours = path.join(dir, 'memory', 'yours'), errors = [];
fs.mkdirSync(yours, { recursive: true });
const FERRY = 'The ferry came late and nobody on the quay said why.', BREAD = 'I put too much salt in the rye loaf again.';
for (const [name, words] of [['bread', BREAD], ['ferry', FERRY]]) fs.writeFileSync(path.join(yours, `2025-03-04-${name}.md`), `---\ndate: 2025-03-04\ntitle: ${name}\n---\n\n${words}\n\nThen it rained.\n`);

let srv = null, browser = null;
try {
  srv = await startRealServer({ archiveDir: dir }); browser = await launchBrowser();
  const { memories } = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json(), ferry = memories.find((m) => m.title === 'ferry').id;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(ctx, srv);
  const asks = async (address, words, how) => {
    const page = await ctx.newPage(), asked = []; page.setDefaultTimeout(12000); page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true, signedIn: true, version: '2.1.4' }] }));
    await page.route('**/api/summon', (r) => { asked.push(r.request().postDataJSON()); return r.fulfill({ status: 500, json: { error: 'Stand-in.' } }); });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/${address}`, { waitUntil: 'domcontentloaded' });
    const row = page.locator(`.db-day[data-id="${ferry}"]`); await row.waitFor();
    if (words) await row.evaluate((el, words) => { const walk = document.createTreeWalker(el, 4); let n; while ((n = walk.nextNode())) { const at = n.data.indexOf(words); if (at >= 0) { getSelection().setBaseAndExtent(n, at, n, at + words.length); return; } } throw new Error('no such words'); }, words);
    await how(page); await page.locator('.dl-line, .thr-ask').first().fill('What was I ashamed of?'); await page.keyboard.press('Enter');
    for (let i = 0; i < 100 && !asked.length; i++) await page.waitForTimeout(50);
    await page.close(); return asked[0]?.anchor;
  };
  const press = (page) => page.getByText('Ask', { exact: true }).first().click();
  await runner.check('in the list of days, words you chose say which entry of the day is meant', async () => {
    assert.deepEqual(await asks('daybook', 'nobody on the quay said why', press), { ref: ferry, quote: 'nobody on the quay said why' });
  });
  await runner.check('at the address of one entry too', async () => {
    assert.deepEqual(await asks(ferry, 'The ferry came late', press), { ref: ferry, quote: 'The ferry came late' });
  });
  await runner.check('with nothing chosen it is about the entry in the address', async () => {
    assert.deepEqual(await asks(ferry, '', press), { ref: ferry });
  });
  await runner.check('no page threw an error', () => assert.deepEqual(errors, []));
} finally {
  await browser?.close(); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
