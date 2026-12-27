import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { authenticateContext, launchBrowser } from './ui-harness.mjs';
import { prepare } from './looks/chapter-notes.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-chapter-notes-'));
await ensureArchiveLayout(dir);
prepare(dir);
const sentence = 'Inside was the brass key to the ferry office.', words = 'The ferry office has no lock.';
setConversationRunner(async ({ prompt }) => {
  const note = Number(/\[Note (\d+)\] The crossing/.exec(prompt)?.[1]);
  return [{ sentence, note, words }, { note, sentence, words: 'Made up.' }, { end: true }].map(o => JSON.stringify(o)).join('\n');
});
const srv = await startServer({ archiveDir: dir, port: 0 });
const browser = await launchBrowser();
try {
  const baseUrl = 'http://' + srv.host + ':' + srv.port;
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await authenticateContext(page.context(), { token: srv.token, baseUrl });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
  await page.goto(baseUrl + '/ui/index.html?nohint&fresh&theme=mordant#studio/ms-the-winter-post/01');
  await page.waitForFunction(() => window.AX?.state.page?.view?.state.doc.toString().includes('Inside was'));
  await page.evaluate(() => {
    const v = AX.state.page.view;
    v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('Alma had') + 5 } }); v.focus();
  });
  await page.keyboard.press('Alt+k');
  await page.waitForSelector('.thr-who .mk-name');
  await page.click('.thr-check-notes');
  const pair = page.locator('.thr-pair-open');
  await pair.waitFor({ timeout: 14000 });
  assert.equal(await page.innerText('.thr[data-work] .thr-name'), 'Does this chapter contradict my notes?');
  assert.equal(await page.locator('.thr[data-work] .thr-said').isVisible(), false);
  assert.deepEqual(await pair.locator('q, i').allTextContents(), [sentence, 'The crossing', words]);
  assert.deepEqual(await page.locator('.thr-pair .thr-acts button').allTextContents(), ['Change the chapter', 'Change the note', 'It is meant']);
  await page.click('.thr-read-notes summary');
  assert.match(await page.innerText('.thr-read-notes'), /Read 3 notes/);
  await page.click('.thr-read-notes summary');
  await pair.focus();
  await page.waitForSelector('.ed-seen');
  assert.equal((await page.locator('.ed-seen').allTextContents()).join(''), sentence);
  await page.keyboard.press('Enter');
  await page.waitForSelector('.note-beside .sheet');
  assert.ok((await page.innerText('.note-beside')).includes(words));
  await page.click('.beside-shut');
  await pair.waitFor();
  await page.getByRole('button', { name: 'It is meant', exact: true }).click();
  await page.getByText('Nothing found', { exact: true }).waitFor();
  assert.equal(await pair.count(), 0);
  assert.equal(await page.innerText('.thr-read-notes summary'), 'Read 3 notes');
  await page.locator('.thr-read-notes summary').focus();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.thr[data-work] .thr-close')).opacity === '1');
  await page.keyboard.press('Escape');
  await page.locator('.thr-read-notes').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
} finally {
  await browser.close(); await srv.close(); resetConversationRunner();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('failed: 0');
