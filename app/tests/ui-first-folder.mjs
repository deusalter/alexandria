// An open Search follows an import through the event stream, even when
// the first answer is empty and the person types nothing more.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { getActiveArchiveIndex } from '../server/index-db.mjs';
import { launchBrowser } from './ui-harness.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reading-folder-'));
const archiveDir = path.join(root, 'archive'), vaultPath = path.join(root, 'incoming');
const browser = await launchBrowser();
let srv;
try {
  fs.mkdirSync(path.join(vaultPath, 'North'), { recursive: true });
  for (let i = 1; i <= 240; i++) {
    fs.writeFileSync(path.join(vaultPath, 'North', (i === 240 ? 'Whimbrel' : 'Field ' + i) + '.md'), 'By the shore. [[Field 1]]');
  }
  srv = await startServer({ archiveDir, port: 0 });
  const url = 'http://127.0.0.1:' + srv.port;
  const page = await browser.newPage();
  await page.goto(url + '/?token=' + srv.token + '&theme=mordant&fresh=1&nohint#library');
  await page.click('#to-search');
  const input = page.locator('#finder input');
  const asked = page.waitForResponse(r => r.url().includes('/api/notes/list') && /whimbrel/i.test(r.url()));
  await input.fill('whimbrel');
  assert.equal((await (await asked).json()).notes.length, 0);
  await page.evaluate(() => {
    window.counts = [];
    const at = document.querySelector('#finder .fi-field');
    new MutationObserver(() => {
      const progress = at.querySelector('[role=progressbar]');
      if (progress) window.counts.push([progress.getAttribute('aria-label'), Number(progress.getAttribute('aria-valuenow')), Number(progress.getAttribute('aria-valuemax'))]);
    }).observe(at, { childList: true, subtree: true, attributes: true });
  });
  const res = await fetch(url + '/api/notes/import/obsidian/run', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
    body: JSON.stringify({ vaultPath, folders: [{ path: 'North', action: 'notes' }] }),
  });
  assert.equal((await res.json()).report.copied, 240);
  await page.locator('#finder .fi-hit').filter({ hasText: 'Whimbrel' }).first().waitFor();
  const counts = await page.evaluate(() => window.counts);
  for (const label of ['Reading files', 'Reading notes']) {
    const steps = counts.filter(([what]) => what === label);
    assert.ok(steps.some(([,n,total]) => n > 0 && n < total && total === 240), label);
  }
  assert.equal(getActiveArchiveIndex(archiveDir).readingNow(), null);
  assert.equal(await input.inputValue(), 'whimbrel');
  assert.equal(await page.locator('#finder .reading-files').count(), 0);
  assert.equal(await page.locator('#reading-files').isVisible(), false);
  await page.keyboard.press('Escape');
  assert.equal(getActiveArchiveIndex(archiveDir).db.prepare('SELECT count(*) AS n FROM linked_notes').get().n, 240);
  console.log('PASS Search fills in while you stay where you are');
} finally {
  await browser.close();
  await srv?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
console.log('failed: 0');
