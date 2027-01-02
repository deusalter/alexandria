#!/usr/bin/env node
// What you typed and what you asked is never gone:
// 1. Quick ask: Escape while waiting puts the leaf away while the answer goes on; reopening Quick restores the
//    running question or an unseen answer; only Stop stops it (and puts the words back when nothing came yet).
// 2. A note: a running question stays visible on the note across ×, Escape, going to Library and back, and reload.
// 3. Escape puts the panel away like × and the question goes on; only Stop stops it (Reader, Note, Draft).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, nav, patient, waitForCondition } from './ui-harness.mjs';
import { held } from './helpers/team.mjs';
import { setConversationRunner } from '../server/agents/cli.mjs';
import { startServer } from '../server/index.mjs';

const runner = createRunner();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-waiting-never-lost-'));
const browser = await launchBrowser();
const errors = [];

const MS = 'ms-harbour';
const draftDir = path.join(root, 'manuscripts', MS);
const notesDir = path.join(root, 'memory', 'notes');
const TEXT = 'The keeper trimmed the wick before the fog rolled past the mole.\n\nNo lantern answered from the headland.\n';
for (const d of [draftDir, notesDir]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(draftDir, '01-c.md'), TEXT);
fs.writeFileSync(path.join(draftDir, 'manuscript.json'), JSON.stringify({
  id: MS,
  title: 'Harbour',
  kind: 'novel',
  chapters: [{ id: `${MS}/01`, n: 1, title: 'Chapter 1', file: '01-c.md' }],
}));
fs.writeFileSync(path.join(notesDir, 'Lamps.md'), TEXT);
fs.writeFileSync(path.join(notesDir, 'Other.md'), 'Another note entirely.\n');

const srv = await startServer({ archiveDir: root, port: 0 });
const base = `http://${srv.host}:${srv.port}`;
const headers = { 'X-Alexandria-Token': srv.token };
const imported = await importEpubApi(base, createSampleEpub({
  title: 'The Salt Lantern',
  author: 'M. Reed',
  chapters: [{
    title: 'Chapter 1',
    body: [
      'The keeper trimmed the wick before the fog rolled past the stone mole and hid the bell buoy.',
      'No lantern answered from the headland, though the tide had turned an hour before dusk.',
      'He stood at the doorway listening for oars in the channel and counting the long strokes of the bell.',
    ],
  }],
}), 'lantern.epub', srv.token);

let calls = [];
let hold = null;
let mode = 'silent'; // 'silent' | 'half' | 'fail'
const FIRST = 'The stone mole shields ';
const REST = 'the inner basin from the swell.';

setConversationRunner(async (call) => {
  calls.push(call);
  const mine = hold;
  const curMode = mode;
  const stopped = new Promise((_, no) => call.signal?.addEventListener('abort', () => no(new Error('Stopped.')), { once: true }));
  stopped.catch(() => {});
  if (curMode === 'half') call.onDelta(FIRST);
  await Promise.race([mine?.wait(), stopped]);
  if (curMode === 'fail') throw new Error('The agent dropped out.');
  if (curMode === 'silent') call.onDelta(FIRST + REST);
  else call.onDelta(REST);
});

const stubAgents = (p) => p.route('**/api/agents', (r) => r.fulfill({
  json: ['claude', 'codex'].map((id) => ({ id, installed: true })),
}));

async function newContext(viewport = { width: 1280, height: 800 }) {
  const c = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  await authenticateContext(c, { ...srv, baseUrl: base, headers });
  return c;
}

async function open(c, hash, waitSel, { theme = 'mordant', light = 'day' } = {}) {
  const p = await c.newPage();
  p.setDefaultTimeout(patient(10000));
  p.on('pageerror', (e) => errors.push(e.message));
  await stubAgents(p);
  await p.goto(`${base}/ui/index.html?theme=${theme}&light=${light}&nohint${hash}`);
  await p.waitForSelector(waitSel);
  return p;
}

async function selectWords(page, word) {
  await page.evaluate(async (w) => {
    const { rangeOf } = await import('/ui/reader/offsets.js');
    const blk = [...document.querySelectorAll('.book [data-block]')].find((b) => (b._text || '').replace(/\u00ad/g, '').includes(w));
    const clean = blk._text.replace(/\u00ad/g, '');
    const cleanStart = clean.indexOf(w);
    let start = 0, end = 0, seen = 0;
    for (let i = 0; i < blk._text.length; i++) {
      if (blk._text[i] === '\u00ad') continue;
      if (seen === cleanStart) start = i;
      seen++;
      if (seen === cleanStart + w.length) { end = i + 1; break; }
    }
    const r = rangeOf(blk, start, end);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }, word);
}

try {
  const textId = imported.work.anchorTexts?.[0] || imported.work.id.replace(/^w-/, 't-') + '-1';
  const readerHash = `#reader/${textId}`;

  await runner.check('Quick ask: Escape while waiting keeps the question running; reopening shows it waiting or answered; Stop stops it', async () => {
    const c = await newContext({ width: 1280, height: 800 });
    try {
      const p = await open(c, readerHash, '.book [data-block]');
      await selectWords(p, 'mole');
      hold = held();
      mode = 'silent';
      calls = [];

      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .qk-line:focus');
      await p.locator('.qk-leaf .qk-line').fill('What is a stone mole?');
      await p.locator('.qk-leaf .qk-line').press('Enter');
      await p.waitForSelector('.qk-leaf .qk-q:has-text("What is a stone mole?")');
      await p.waitForSelector('.qk-leaf .qk-foot button:has-text("Stop")');
      await waitForCondition(() => calls.length === 1, 'quick ask did not call agent');

      // Escape puts the leaf away without stopping the question.
      await p.keyboard.press('Escape');
      await p.waitForSelector('.qk-leaf', { state: 'detached' });
      assert.equal(calls[0].signal.aborted, false, 'Escape must not abort a running Quick ask');

      // Reopen Quick while still waiting: the question is still there, waiting, with Stop.
      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .qk-q:has-text("What is a stone mole?")');
      await p.waitForSelector('.qk-leaf .qk-foot button:has-text("Stop")');

      // Escape again, let the answer finish in the background while Quick is closed.
      await p.keyboard.press('Escape');
      await p.waitForSelector('.qk-leaf', { state: 'detached' });
      hold.go();
      await p.waitForFunction(() => /answered/i.test(document.querySelector('#toast')?.innerText || ''));

      // Reopening Quick shows the unseen answer instead of an empty box.
      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .qk-q:has-text("What is a stone mole?")');
      await p.waitForSelector('.qk-leaf .qk-ans:has-text("shields the inner basin")');
      assert.equal(calls.length, 1, 'agent was only asked once');

      // Now that the answer has been seen, closing and reopening Quick gives a fresh empty box.
      await p.keyboard.press('Escape');
      await p.waitForSelector('.qk-leaf', { state: 'detached' });
      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .qk-line:focus');
      assert.equal(await p.locator('.qk-leaf .qk-line').inputValue(), '');

      // Pressing Stop while waiting stops the run and gives the typed question back in the box.
      hold = held();
      mode = 'silent';
      calls = [];
      await p.locator('.qk-leaf .qk-line').fill('Stoppable quick question');
      await p.locator('.qk-leaf .qk-line').press('Enter');
      await p.waitForSelector('.qk-leaf .qk-foot button:has-text("Stop")');
      await waitForCondition(() => calls.length === 1, 'second quick ask did not start');
      await p.locator('.qk-leaf .qk-foot button', { hasText: 'Stop' }).click();
      await waitForCondition(() => calls[0].signal.aborted, 'Stop must abort the Quick ask');
      await p.waitForSelector('.qk-leaf .qk-line:focus');
      assert.equal(await p.locator('.qk-leaf .qk-line').inputValue(), 'Stoppable quick question', 'Stop before any words must restore the question in the box');
      await p.close();
    } finally {
      await c.close();
    }
  });

  await runner.check('Note: a running question stays visible across ×, Escape, Library and back, and reload', async () => {
    const c = await newContext({ width: 1280, height: 800 });
    try {
      const p = await open(c, '#human-memory/n/Lamps.md', '.ns-body');
      hold = held();
      mode = 'half';
      calls = [];

      await nav.clickHead(p, '#ask');
      await p.locator('.dlg .dl-line').waitFor();
      await p.locator('.dlg .dl-line').fill('What does the wick mean here?');
      await p.locator('.dlg .dl-line').press('Enter');
      await p.waitForFunction(() => (document.querySelector('.dlg .dl-a .ans-body')?.innerText || '').includes('shields'));

      // Close with ×: a compact running indicator stays visible on the note.
      await p.locator('.dlg > .dl-close').click();
      await p.waitForSelector('.dlg', { state: 'detached' });
      await p.waitForSelector('.dl-coming .gloss');
      assert.match(await p.locator('.dl-coming .gloss .who').innerText(), /answering/i);
      assert.equal(calls[0].signal.aborted, false, '× must not abort the note question');

      // Go to Library: indicator hides there. Go to another note: hidden there too.
      await nav.place(p, '#library');
      await p.waitForSelector('.page.library');
      assert.equal(await p.locator('.dl-coming').count(), 0, 'Library must not show the note running indicator');

      await p.evaluate(() => { location.hash = '#human-memory/n/Other.md'; });
      await p.waitForFunction(() => (document.querySelector('.ns-body')?.innerText || '').includes('Another note'));
      assert.equal(await p.locator('.dl-coming').count(), 0, 'Another note must not show Lamps.md running indicator');

      // Come back to Lamps.md: the running question is still shown on the note.
      await p.evaluate(() => { location.hash = '#human-memory/n/Lamps.md'; });
      await p.waitForSelector('.dl-coming .gloss');

      // Pressing Ask reopens the running question instead of an empty box.
      await nav.clickHead(p, '#ask');
      await p.waitForSelector('.dlg .dl-foot button:has-text("Stop")');
      assert.ok((await p.locator('.dlg .dl-a .ans-body').innerText()).includes('shields'));
      assert.equal(await p.locator('.dl-coming').count(), 0);

      // Escape puts it away without stopping it, back into the running indicator.
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });
      await p.waitForSelector('.dl-coming .gloss');
      assert.equal(calls[0].signal.aborted, false, 'Escape on a note must not stop the running question');

      // Clicking Open on the running indicator restores it, and releasing the answer finishes cleanly.
      await p.locator('.dl-coming .gloss-toggle').click();
      await p.waitForSelector('.dlg .dl-foot button:has-text("Stop")');
      hold.go();
      await p.waitForFunction(() => (document.querySelector('.dlg .dl-a .ans-body')?.innerText || '').includes('swell'));
      assert.equal(calls.length, 1, 'agent was asked once');

      // Reload after closing with × while a second question is still running: restored on reload.
      hold = held();
      mode = 'half';
      calls = [];
      await p.locator('.dlg .dl-line').fill('Second note question before reload');
      await p.locator('.dlg .dl-line').press('Enter');
      await p.waitForSelector('.dlg .dl-foot button:has-text("Stop")');
      await p.locator('.dlg > .dl-close').click();
      await p.waitForSelector('.dl-coming .gloss');
      await p.reload();
      await p.waitForSelector('.dlg .dl-foot button:has-text("Stop")');
      hold.go();
      await p.waitForFunction(() => (document.querySelector('.dlg .dl-a .ans-body')?.innerText || '').includes('swell'));
      assert.equal(calls.length, 1, 'reload picks up the running note question without asking twice');
      await p.close();
    } finally {
      await c.close();
    }
  });

  await runner.check('Escape puts the panel away while running; only Stop stops it (Reader scrolled, Reader facing, Note, Draft)', async () => {
    const c = await newContext({ width: 1920, height: 1080 });
    try {
      // 1. Reader facing pages (narrow leaf)
      let p = await open(c, readerHash, '.book [data-block]', { theme: 'proof', light: 'night' });
      if (!(await p.locator('.reading-host.turning').count())) {
        await p.keyboard.press('p');
        await p.waitForSelector('.reading-host.turning');
      }
      hold = held();
      mode = 'half';
      calls = [];
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dl-leaf .dlg .dl-line:focus');
      await p.locator('.dl-leaf .dlg .dl-line').fill('Facing page question');
      await p.locator('.dl-leaf .dlg .dl-line').press('Enter');
      await p.waitForSelector('.dl-leaf .dl-foot button:has-text("Stop")');
      await waitForCondition(() => calls.length === 1, 'facing-page Ask did not reach agent');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dl-leaf', { state: 'detached' });
      assert.equal(calls[0].signal.aborted, false, 'Escape in facing-page Ask leaf must not abort');
      await p.locator('.margin .gloss .gloss-toggle').first().click();
      await p.waitForSelector('.dl-leaf .dl-foot button:has-text("Stop")');
      await p.locator('.dl-leaf .dl-foot button', { hasText: 'Stop' }).click();
      await waitForCondition(() => calls[0].signal.aborted, 'Stop in facing-page Ask leaf must abort');
      await p.close();

      // 2. Draft (Studio margin dialogue via Alt+A)
      p = await open(c, `#studio/${MS}/01`, '.cm-content', { theme: 'mordant', light: 'day' });
      hold = held();
      mode = 'half';
      calls = [];
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      await p.locator('.dlg .dl-line').fill('Draft dialogue question');
      await p.locator('.dlg .dl-line').press('Enter');
      await p.waitForSelector('.dlg .dl-foot button:has-text("Stop")');
      await waitForCondition(() => calls.length === 1, 'draft Ask did not reach agent');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });
      assert.equal(calls[0].signal.aborted, false, 'Escape in Draft Ask must not abort');
      await p.waitForSelector('.margin.left .gloss .gloss-toggle');
      await p.locator('.margin.left .gloss .gloss-toggle').first().click();
      await p.waitForSelector('.dlg .dl-foot button:has-text("Stop")');
      await p.locator('.dlg .dl-foot button', { hasText: 'Stop' }).click();
      await waitForCondition(() => calls[0].signal.aborted, 'Stop in Draft Ask must abort');
      await p.close();
    } finally {
      await c.close();
    }
  });

  await runner.check('Running Quick ask never loses Ask draft across Quick button, failure, arrival, Stop, and switching both ways', async () => {
    const c = await newContext({ width: 1280, height: 800 });
    try {
      const p = await open(c, readerHash, '.book [data-block]');

      // Helper to start a running Quick ask and close it with Escape.
      const startRunningQuick = async (q, nextMode) => {
        await selectWords(p, 'mole');
        hold = held();
        mode = nextMode;
        calls = [];
        await p.keyboard.press('Shift+A');
        await p.waitForSelector('.qk-leaf .qk-line:focus');
        await p.locator('.qk-leaf .qk-line').fill(q);
        await p.locator('.qk-leaf .qk-line').press('Enter');
        await p.waitForSelector(`.qk-leaf .qk-q:has-text("${q}")`);
        await waitForCondition(() => calls.length === 1, 'quick ask did not call agent');
        await p.keyboard.press('Escape');
        await p.waitForSelector('.qk-leaf', { state: 'detached' });
      };

      // Case 1: Pressing Quick in Ask while a Quick run is pending keeps what you typed in Ask.
      await startRunningQuick('First quick question', 'silent');
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      await p.locator('.dlg .dl-line').fill('MY LONG TYPED QUESTION about the bell');
      await p.locator('.dlg .dl-quick').click();
      await p.waitForSelector('.qk-leaf .qk-q:has-text("First quick question")');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.qk-leaf', { state: 'detached' });
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await p.locator('.dlg .dl-line').inputValue(), 'MY LONG TYPED QUESTION about the bell', 'Quick button in Ask must not discard typed words when a Quick run is pending');
      // Clear draft by hand and settle the running Quick ask.
      await p.locator('.dlg .dl-line').fill('');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });
      hold.go();
      await p.waitForFunction(() => /answered/i.test(document.querySelector('#toast')?.innerText || ''));
      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .qk-ans:has-text("shields")');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.qk-leaf', { state: 'detached' });

      // Case 2: A failed Quick ask offers its question back BESIDE the Ask draft, never instead of it.
      await startRunningQuick('Doomed quick question', 'fail');
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      await p.locator('.dlg .dl-line').fill('DRAFT B typed meanwhile');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });
      hold.go();
      await p.waitForTimeout(250);
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      const afterFail = await p.locator('.dlg .dl-line').inputValue();
      assert.ok(afterFail.includes('DRAFT B typed meanwhile'), `Failed Quick must keep DRAFT B: ${JSON.stringify(afterFail)}`);
      assert.ok(afterFail.includes('Doomed quick question'), `Failed Quick must offer failed question beside draft: ${JSON.stringify(afterFail)}`);
      await p.locator('.dlg .dl-line').fill('');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });
      // Dismiss the unseen failed quick session.
      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .qk-err');
      await p.locator('.qk-leaf .qk-remove').click();
      await p.waitForSelector('.qk-leaf', { state: 'detached' });
      // Clear any re-offered text before Case 3.
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      await p.locator('.dlg .dl-line').fill('');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });

      // Case 3: An answer arriving in a reopened Quick ask never erases a newer Ask draft.
      await startRunningQuick('Slow arriving quick question', 'silent');
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      await p.locator('.dlg .dl-line').fill('DRAFT C typed meanwhile');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });
      await p.keyboard.press('Shift+A');
      await p.waitForSelector('.qk-leaf .qk-q:has-text("Slow arriving quick question")');
      hold.go();
      await p.waitForSelector('.qk-leaf .qk-ans:has-text("shields")');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.qk-leaf', { state: 'detached' });
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await p.locator('.dlg .dl-line').inputValue(), 'DRAFT C typed meanwhile', 'Answer arriving in reopened Quick must not erase Ask draft');

      // Case 4: Switching Ask <-> Quick carries what stands in the box both ways (no pending run).
      await p.locator('.dlg .dl-line').fill('Carried Ask to Quick');
      await p.locator('.dlg .dl-quick').click();
      await p.waitForSelector('.qk-leaf .qk-line:focus');
      assert.equal(await p.locator('.qk-leaf .qk-line').inputValue(), 'Carried Ask to Quick', 'Ask -> Quick carries draft');
      await p.locator('.qk-leaf .qk-line').fill('Carried Quick back to Ask');
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      assert.equal(await p.locator('.dlg .dl-line').inputValue(), 'Carried Quick back to Ask', 'Quick -> Ask carries draft');
      await p.locator('.dlg .dl-line').fill('');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.dlg', { state: 'detached' });

      // Case 5: Seeded mixed-order sequence (type, send, close, reopen, switch, arrive, fail):
      // whatever was typed and not sent or cleared by hand is always still there.
      let seed = 4219;
      const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      let expectedDraft = '';
      let activeRun = null; // { hold, fail, q }
      let step = 0;

      const closeAny = async () => {
        if (await p.locator('.qk-leaf').count()) {
          await p.keyboard.press('Escape');
          await p.waitForSelector('.qk-leaf', { state: 'detached' });
        }
        if (await p.locator('.dlg').count()) {
          await p.keyboard.press('Escape');
          await p.waitForSelector('.dlg', { state: 'detached' });
        }
      };

      for (let i = 0; i < 14; i++) {
        const pick = Math.floor(rand() * 6);
        if (pick === 0) {
          // Type a fresh unsent draft in Ask and close.
          await closeAny();
          await p.keyboard.press('Alt+a');
          await p.waitForSelector('.dlg .dl-line:focus');
          expectedDraft = `Unsent draft #${++step}`;
          await p.locator('.dlg .dl-line').fill(expectedDraft);
          await p.keyboard.press('Escape');
          await p.waitForSelector('.dlg', { state: 'detached' });
        } else if (pick === 1 && !activeRun) {
          // Start a Quick run (succeeding or failing) without touching any current unsent draft.
          await closeAny();
          const failRun = rand() < 0.5;
          const q = `Run #${++step}`;
          hold = held();
          mode = failRun ? 'fail' : 'silent';
          calls = [];
          await p.keyboard.press('Shift+A');
          if (await p.locator('.qk-leaf .qk-remove').count()) {
            await p.locator('.qk-leaf .qk-remove').click();
            await p.waitForSelector('.qk-leaf', { state: 'detached' });
            await p.keyboard.press('Shift+A');
          }
          await p.waitForSelector('.qk-leaf .qk-line:focus');
          // Save back any draft that was in the box before sending a fresh Quick question only if empty, else send the draft itself.
          const inBox = await p.locator('.qk-leaf .qk-line').inputValue();
          if (inBox.trim()) {
            // Sending what was in the box consumes it (unless it fails).
            const sentText = inBox.trim();
            await p.locator('.qk-leaf .qk-line').press('Enter');
            await waitForCondition(() => calls.length === 1, 'random quick run did not start');
            activeRun = { hold, fail: failRun, q: sentText };
            expectedDraft = '';
          } else {
            await p.locator('.qk-leaf .qk-line').fill(q);
            await p.locator('.qk-leaf .qk-line').press('Enter');
            await waitForCondition(() => calls.length === 1, 'random quick run did not start');
            activeRun = { hold, fail: failRun, q };
          }
          await p.keyboard.press('Escape');
          await p.waitForSelector('.qk-leaf', { state: 'detached' });
        } else if (pick === 2 && activeRun) {
          // Let the active run finish (arrive or fail) either while closed or while reopened.
          const reopenFirst = rand() < 0.5;
          if (reopenFirst) {
            await closeAny();
            await p.keyboard.press('Shift+A');
            await p.waitForSelector('.qk-leaf');
          }
          const finished = activeRun;
          activeRun = null;
          finished.hold.go();
          await p.waitForTimeout(220);
          await closeAny();
          if (finished.fail) {
            // Failed question is kept beside expectedDraft (or alone if expectedDraft was empty).
            if (!expectedDraft) expectedDraft = finished.q;
          }
        } else if (pick === 3) {
          // Switch Ask -> Quick via the Quick button.
          await closeAny();
          await p.keyboard.press('Alt+a');
          await p.waitForSelector('.dlg .dl-line:focus');
          if (await p.locator('.dlg .dl-quick').count()) {
            await p.locator('.dlg .dl-quick').click();
            await p.waitForSelector('.qk-leaf');
            await closeAny();
          } else {
            await closeAny();
          }
        } else if (pick === 4) {
          // Reopen Quick and close.
          await closeAny();
          await p.keyboard.press('Shift+A');
          await p.waitForSelector('.qk-leaf');
          await closeAny();
        } else {
          // Verify in Ask that expectedDraft is intact!
          await closeAny();
          await p.keyboard.press('Alt+a');
          await p.waitForSelector('.dlg .dl-line:focus');
          const actual = await p.locator('.dlg .dl-line').inputValue();
          if (expectedDraft) {
            assert.ok(actual.includes(expectedDraft), `Step ${i}: lost unsent draft ${JSON.stringify(expectedDraft)}, got ${JSON.stringify(actual)}`);
          }
          await closeAny();
        }
      }
      if (activeRun) { activeRun.hold.go(); activeRun = null; await p.waitForTimeout(200); }
      await closeAny();
      await p.keyboard.press('Alt+a');
      await p.waitForSelector('.dlg .dl-line:focus');
      const finalVal = await p.locator('.dlg .dl-line').inputValue();
      if (expectedDraft) {
        assert.ok(finalVal.includes(expectedDraft), `Final check: lost unsent draft ${JSON.stringify(expectedDraft)}, got ${JSON.stringify(finalVal)}`);
      }
      await p.close();
    } finally {
      await c.close();
    }
  });

  await runner.check('No page errors occurred', () => {
    assert.deepEqual(errors, []);
  });
} finally {
  await browser.close();
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
