// An open Search follows an import through the event stream, even when
// the first answer is empty and the person types nothing more.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { mock } from 'node:test';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { getActiveArchiveIndex } from '../server/index-db.mjs';
import { indexSingleFile } from '../server/notes/index-db.mjs';
import { launchBrowser } from './ui-harness.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reading-folder-'));
const archiveDir = path.join(root, 'archive'), vaultPath = path.join(root, 'incoming');
const browser = await launchBrowser();
let srv;
try {
  fs.mkdirSync(path.join(vaultPath, 'North'), { recursive: true });
  fs.mkdirSync(path.join(archiveDir, 'memory', 'notes'), { recursive: true });
  fs.writeFileSync(path.join(archiveDir, 'memory', 'notes', 'Shore.md'), 'The sea.');
  for (let i = 1; i <= 240; i++) {
    fs.writeFileSync(path.join(vaultPath, 'North', (i === 240 ? 'Whimbrel' : 'Field ' + i) + '.md'), i === 240 ? '[[Shore]]' : 'By the shore. [[Field 1]]');
  }
  srv = await startServer({ archiveDir, port: 0 });
  const url = 'http://127.0.0.1:' + srv.port;
  // A resting graph keeps a preview while a folder may be arriving. A full
  // scan here can finish indexing the folder before its first worker batch.
  const begin = mock.method(getActiveArchiveIndex(archiveDir), 'beginMutation');
  try {
    const picture = await fetch(url + '/api/graph/sight?graph=planet&theme=mordant&light=night', {
      method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-Alexandria-Token': srv.token },
      body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]),
    });
    assert.equal(picture.status, 201);
    assert.equal(begin.mock.callCount(), 0, 'keeping a graph preview must not reindex the archive');
  } finally {
    begin.mock.restore();
  }
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(url + '/?token=' + srv.token + '&theme=mordant&fresh=1&nohint#library');
  const note = await context.newPage(), graph = await context.newPage();
  await note.goto(url + '/?theme=mordant&fresh=1&nohint#human-memory/n/Shore.md');
  await note.waitForSelector('.nt-leaf .sheet .md-block');
  await graph.goto(url + '/?theme=mordant&fresh=1&nohint#graph');
  const ready = '#graph-host[data-state=ready]';
  await graph.waitForSelector(ready, { state: 'attached' });
  await graph.evaluate(() => { document.querySelector('.graph-frame').dataset.before = 'yes'; });
  await page.click('#to-search');
  const input = page.locator('#finder input');
  const asked = page.waitForResponse(r => r.url().includes('/api/notes/list') && /whimbrel/i.test(r.url()));
  await input.fill('whimbrel');
  assert.equal((await (await asked).json()).notes.length, 0);
  const index = getActiveArchiveIndex(archiveDir);
  // Start copying with a previous empty answer already on the screen.
  const none = page.locator('#finder .fi-none');
  await none.waitFor();
  const noOffer = async () => {
    assert.equal(await none.count(), 0, 'an unfinished search cannot say Nothing found');
    assert.equal(await page.locator('#finder .fi-make').isVisible(), false);
    assert.equal(await page.locator('#finder .fi-hit').count(), 0, 'no row to create a duplicate');
  };
  // The worker can be busy before the first progress count is known.
  const readingNote = page.locator('#finder .fi-reading');
  const cold = mock.method(index, 'isColdIndexing', () => true);
  try {
    index.emit('reading', null);
    await none.waitFor({ state: 'detached' });
    await readingNote.waitFor();
    assert.equal((await readingNote.textContent()).trim(), 'Still reading your notes');
    await noOffer();
  } finally { cold.mock.restore(); }
  index.emit('reading', null);
  await none.waitFor();
  assert.equal(await readingNote.count(), 0, 'notice clears when reading stops');
  index.importing(1, 240);
  await page.locator('#finder .reading-files').waitFor();
  await readingNote.waitFor();
  await noOffer();
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Enter');
  assert.equal(await input.inputValue(), 'whimbrel');
  assert.ok(await input.evaluate(el => el === document.activeElement));
  // Notes arriving mid-reading appear in an open Search before reading ends, while the notice stays visible.
  let preempted = 0;
  const origSyncNotes = index._syncLinkedNotes.bind(index);
  const mainNoteSync = mock.method(index, '_syncLinkedNotes', async (existingFiles, onlyNoteRels = null, progress = null) => {
    if (onlyNoteRels === null && !progress && index.readingNow()) preempted++;
    return origSyncNotes(existingFiles, onlyNoteRels, progress);
  });
  try {
    await input.fill('curlew');
    await page.locator('#hits[aria-busy=false]').waitFor({ state: 'attached' });
    await noOffer();
    fs.writeFileSync(path.join(archiveDir, 'memory', 'notes', 'Curlew.md'), '# Curlew\n\nCalling over the marsh.\n');
    await indexSingleFile(archiveDir, 'Curlew.md');
    index.importing(120, 240);
    await page.locator('#finder .fi-hit').filter({ hasText: 'Curlew' }).first().waitFor();
    assert.equal(await readingNote.isVisible(), true, 'notice stays while reading is still active');
    await input.fill('Shore');
    await page.locator('#finder .fi-hit').filter({ hasText: 'Shore' }).first().waitFor();
    await input.fill('whimbrel');
    await page.locator('#hits[aria-busy=false]').waitFor({ state: 'attached' });
    await noOffer();
    await new Promise(r => setTimeout(r, 120));
    assert.equal(preempted, 0, 'main-thread sync must not scan memory/notes while importing');
    assert.equal(fs.existsSync(path.join(archiveDir, 'memory', 'notes', 'whimbrel.md')), false);
    await page.evaluate(() => {
      window.counts = [];
      const at = document.querySelector('#finder .fi-field');
      new MutationObserver(() => {
        const progress = at.querySelector('[role=progressbar]');
        if (progress) window.counts.push([progress.getAttribute('aria-label'), Number(progress.getAttribute('aria-valuenow')), Number(progress.getAttribute('aria-valuemax')), progress.textContent]);
      }).observe(at, { childList: true, subtree: true, attributes: true });
    });
    const events = [];
    getActiveArchiveIndex(archiveDir).on('reading', count => events.push(count));
    const res = await fetch(url + '/api/notes/import/obsidian/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
      body: JSON.stringify({ vaultPath, folders: [{ path: 'North', action: 'notes' }] }),
    });
    assert.equal((await res.json()).report.copied, 240);
    assert.equal(preempted, 0, 'main-thread sync must not preempt the note-index worker during import');
    await page.locator('#finder .fi-hit').filter({ hasText: 'Whimbrel' }).first().waitFor();
    await page.waitForFunction(() => window.counts.length && document.getElementById('reading-files').hidden);
    const counts = await page.evaluate(() => window.counts);
    assert.ok(!counts.slice(counts.findIndex(([what]) => what === 'Reading notes')).some(([what]) => what === 'Reading files'), 'never returns to copying after indexing');
    for (const label of ['Reading files', 'Reading notes']) {
      const steps = counts.filter(([what]) => what === label);
      for (const [, n, total, text] of steps) assert.equal(text, n + ' of ' + total + (label === 'Reading files' ? ' files' : ' notes'));
      assert.ok(steps.some(([,n,total]) => n > 0 && n < total && total === (label === 'Reading files' ? 240 : 242)),
        label + ' ' + JSON.stringify({ last: steps.slice(-5), events: events.slice(-8) }));
    }
  } finally { mainNoteSync.mock.restore(); }
  assert.equal(getActiveArchiveIndex(archiveDir).readingNow(), null);
  assert.equal(await input.inputValue(), 'whimbrel');
  assert.equal(await page.locator('#finder .reading-files').count(), 0);
  assert.equal(await readingNote.count(), 0, 'notice clears when reading finishes');
  assert.equal(await page.locator('#reading-files').isVisible(), false);
  await page.keyboard.press('Escape');
  await note.locator('.mg-from .mg-by').filter({ hasText: 'Whimbrel' }).first().waitFor({ state: 'attached' });
  // The graph that was open takes the new notes in where it stands: the same frame, with them in it.
  const map = await (await graph.waitForSelector(ready + ' .graph-frame', { state: 'attached' })).contentFrame();
  await map.waitForFunction(() => window.graph?.atlas?.nodes.some((n) => /Whimbrel/.test(n.id)), null, { timeout: 30000 });
  assert.equal(await graph.locator('.graph-frame[data-before=yes]').count(), 1, 'the graph you had open was not drawn anew');
  assert.equal(getActiveArchiveIndex(archiveDir).db.prepare('SELECT count(*) AS n FROM linked_notes').get().n, 242);
  console.log('PASS Search fills in while you stay where you are');
} finally {
  await browser.close();
  await srv?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
console.log('failed: 0');
