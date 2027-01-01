#!/usr/bin/env node
// Asking on: the line is there while an answer comes and holds the next question, an unanswered question does not come back
// into it, code in an answer is all there, and the card in the margin reads question first. The agent is a stand-in.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setConversationRunner } from '../server/agents/cli.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-ask-next-')), errors = [];
const CODE = '```\nconst tide = readTheHarbourBell({ at: "slack water", before: "the ebb", after: "the flood", twice: true });\n```';
/** What was asked of the stand-in, and what it does with each: answers when `go` is called, or fails. */
const calls = [];
let fails = 0;
setConversationRunner(async (call) => {
  const asked = call.prompt.split('<reader-prompt>').at(-1).split('</reader-prompt>')[0].trim();
  const it = { asked };
  calls.push(it);
  if (fails) { fails--; throw new Error('Not signed in.'); }
  call.onDelta('The bell says so. ');
  await new Promise((done, stopped) => {
    it.go = done;
    call.signal?.addEventListener('abort', () => stopped(new Error('stopped')), { once: true });
  });
  call.onDelta(`\n\n${CODE}`);
  return `The bell says so. \n\n${CODE}`;
});

let srv, browser;
try {
  srv = await startServer({ archiveDir: root, port: 0 });
  const base = `http://${srv.host}:${srv.port}`, headers = { 'X-Alexandria-Token': srv.token };
  const body = Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1}: the harbour bell sounded twice before the morning tide turned across the stone breakwater.`);
  const { work } = await importEpubApi(base, createSampleEpub({ title: 'Slack Water', chapters: [{ title: 'One', body }] }), 'slack.epub', srv.token);
  const meta = await (await fetch(`${base}/api/works/${work.id}`, { headers })).json();
  const textId = meta.texts?.[0]?.id || meta.textIds?.[0] || meta.work?.textIds?.[0] || work.textIds?.[0] || work.id.replace(/^w-/, 't-') + '-1';
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true, signedIn: true, version: '2.1.4' }] }));
  const line = page.locator('.dlg .dl-line'), waiting = page.locator('.dlg .dl-next');
  const open = async () => {
    await page.goto(`${base}/#reader/${textId}`);
    await page.locator('.reader [data-block]').first().waitFor();
    await page.keyboard.press('Alt+a');
    await line.waitFor();
  };
  const say = async (words) => { await line.fill(words); await line.press('Enter'); };
  const called = (n) => waitForCondition(() => calls.length >= n, `the stand-in was not asked ${n} times`);
  const answering = async (n) => { await called(n); await waitForCondition(() => calls[n - 1].go, 'no answer is coming'); await page.locator('.dl-foot button', { hasText: 'Stop' }).waitFor(); };

  await runner.check('a question that got no answer stays to be tried again, and the line is free for the next', async () => {
    await open();
    fails = 1;
    await say('Why does it ring twice?');
    await page.locator('.dlg .dl-again button', { hasText: 'Try again' }).waitFor();
    assert.equal(await line.inputValue(), '');
    await page.keyboard.press('Escape');
    await page.locator('.dlg').waitFor({ state: 'detached' });
    await page.keyboard.press('Alt+a');
    await line.waitFor();
    assert.equal(await line.inputValue(), '', 'the old question is not put before the next one');
    await page.keyboard.press('Escape');
  });

  await runner.check('the next question waits while an answer comes, can be taken back, and is sent when it is done', async () => {
    calls.length = 0;
    await open();
    await say('First?');
    await answering(1);
    assert.ok(await line.isVisible() && await line.evaluate((el) => el === document.activeElement), 'the line is there, with the keyboard');
    await line.pressSequentially('And then?');
    await line.press('Enter');
    assert.equal(await waiting.locator('.dl-next-words').textContent(), 'And then?');
    assert.equal(await line.inputValue(), '');
    await waiting.getByRole('button', { name: 'Take back' }).click();
    assert.equal(await line.inputValue(), 'And then?');
    assert.ok(await waiting.isHidden());
    await line.press('Enter');
    await line.pressSequentially('A third, still being written');
    assert.equal(calls.length, 1, 'nothing is sent while the first answer comes');
    calls[0].go();
    await answering(2);
    assert.equal(calls[1].asked, 'And then?');
    assert.equal(await line.inputValue(), 'A third, still being written');
    assert.ok(await waiting.isHidden());
    // Stop stops only the running one.
    await line.fill('After a stop?');
    await line.press('Enter');
    await page.locator('.dl-foot button', { hasText: 'Stop' }).click();
    await answering(3);
    assert.equal(calls[2].asked, 'After a stop?');
    calls[2].go();
    await page.locator('.dl-foot button', { hasText: 'Stop' }).waitFor({ state: 'detached' });

    // A long line of code is all there.
    const pre = page.locator('.dlg .ans-pre').last();
    await pre.waitFor();
    assert.ok(await pre.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'code goes on below and not past the edge');

    // In the margin: what was asked, then what was answered.
    await page.keyboard.press('Escape');
    await page.locator('.gloss .gf .mk-asked').first().waitFor({ state: 'attached' });
    assert.ok(await page.locator('.gloss:has(.gf .mk-asked)').first().evaluate((el) => !!(el.querySelector('.gf').compareDocumentPosition(el.querySelector('.gx')) & Node.DOCUMENT_POSITION_FOLLOWING)));
  });

  await runner.check('closed while one waits, its words are kept and not sent', async () => {
    calls.length = 0;
    await open();
    await line.fill('');
    await say('Long one?');
    await answering(1);
    await say('Kept for later?');
    await page.keyboard.press('Escape');
    await page.locator('.dlg').waitFor({ state: 'detached' });
    calls[0].go();
    await page.keyboard.press('Alt+a');
    await line.waitFor();
    await waitForCondition(async () => (await line.inputValue()) === 'Kept for later?', 'the waiting words are not in the line');
    assert.equal(calls.length, 1);
    await line.fill('');
    await page.keyboard.press('Escape');
  });

  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await srv?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(runner.finish() ? 1 : 0);
