#!/usr/bin/env node
// Regressions for the Later points from #2284, #2506, and #2504:
// 1. Quick Ask with @name failure keeps failure + Retry across leave/return and retries the named agent.
// 2. Quick Ask Retry passes on the failed non-default agent even when default lastAgent changed.
// 3. When two agents fail on one question, Retry asks both again.
// 4. Server refsFollow moves ask.failed alongside ask.drafts when a note or folder is renamed.
// 5. Peeking left bar: Shift+Tab from #rail-fold dismisses peek without wrapping into #rail-resize.
// 6. Peeking left bar: closing without Escape (tabbing onto #main) clears openedFrom so a later edge-peek + Escape stays on #main.
// 7. Refused note/folder rename keeps focus on the original row rather than jumping to the colliding row.
// 8. Note sheet: Shift+Tab from .sheet-end does not skip an inline link, and .sheet-end:focus-visible has no box-shadow halo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { refsFollow } from '../server/notes/followed.mjs';
import { authenticateContext, createRunner, launchBrowser, seedStarterArchive, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-after-2284-'));
const errors = [];
let srv = null, browser = null;

try {
  // 4. Server unit check: refsFollow moves ask.failed for note and folder renames just like ask.drafts.
  await runner.check('server: refsFollow moves ask.failed alongside ask.drafts on note and folder renames', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-followed-failed-'));
    try {
      fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify({
        'ask.drafts': {
          'human-memory:note:Alder/OldNote.md': 'Draft on old note',
          'human-memory:note-folder:Alder': 'Draft on folder',
        },
        'ask.failed': {
          'human-memory:note:Alder/OldNote.md': { question: 'Draft on old note', agent: 'claude', error: 'Timed out' },
          'human-memory:note-folder:Alder': { question: 'Draft on folder', agent: 'codex', error: 'Timed out' },
        },
      }, null, 2));

      const wroteNote = await refsFollow(tmp, { from: 'Alder/OldNote.md', to: 'Alder/NewNote.md', isDir: false });
      assert.ok(wroteNote.includes('state.json'), 'expected state.json updated on note rename');
      const afterNote = JSON.parse(fs.readFileSync(path.join(tmp, 'state.json'), 'utf8'));
      assert.equal(afterNote['ask.drafts']['human-memory:note:Alder/NewNote.md'], 'Draft on old note');
      assert.equal(afterNote['ask.failed']['human-memory:note:Alder/NewNote.md']?.question, 'Draft on old note');
      assert.equal(afterNote['ask.failed']['human-memory:note:Alder/OldNote.md'], undefined);

      const wroteDir = await refsFollow(tmp, { from: 'Alder', to: 'Cedar', isDir: true });
      assert.ok(wroteDir.includes('state.json'), 'expected state.json updated on folder rename');
      const afterDir = JSON.parse(fs.readFileSync(path.join(tmp, 'state.json'), 'utf8'));
      assert.equal(afterDir['ask.failed']['human-memory:note:Cedar/NewNote.md']?.question, 'Draft on old note');
      assert.equal(afterDir['ask.failed']['human-memory:note-folder:Cedar']?.question, 'Draft on folder');
      assert.equal(afterDir['ask.failed']['human-memory:note-folder:Alder'], undefined);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  seedStarterArchive(dir);
  // Seed folders and notes for #2504 rename collision & inline link Shift+Tab checks.
  const notesRoot = path.join(dir, 'notes');
  fs.mkdirSync(path.join(notesRoot, 'Alder'), { recursive: true });
  fs.mkdirSync(path.join(notesRoot, 'Birch'), { recursive: true });
  fs.writeFileSync(path.join(notesRoot, 'Alder', 'First.md'), '# First\n\nInside Alder.\n');
  fs.writeFileSync(path.join(notesRoot, 'Birch', 'Second.md'), '# Second\n\nInside Birch.\n');
  fs.writeFileSync(path.join(notesRoot, 'WithLink.md'), 'First paragraph to edit.\n\nSecond paragraph links to [[TargetNote]] here.\n');
  fs.writeFileSync(path.join(notesRoot, 'TargetNote.md'), '# TargetNote\n\nLinked target.\n');
  fs.writeFileSync(path.join(notesRoot, 'PlainNote.md'), 'Only paragraph without links.\n');

  [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), launchBrowser()]);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));

  const goHash = async (hash) => {
    await page.evaluate(async h => { (await import('/ui/js/router.js')).go(h); }, hash);
  };

  // Stub agents list so both Claude and Codex are usable.
  await page.route('**/api/agents', r => r.fulfill({
    json: {
      agents: [
        { id: 'claude', name: 'Claude Code', available: true, enabled: true },
        { id: 'codex', name: 'Codex', available: true, enabled: true },
      ],
    },
  }));

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#library`, { waitUntil: 'load', timeout: 45000 });
  await page.waitForSelector('.page.library');
  const firstWorkId = await page.evaluate(() => {
    const w = ALEXANDRIA.works.find(x => !x.guide) || ALEXANDRIA.works[0];
    return w?.id || null;
  });
  assert.ok(firstWorkId, 'expected a seeded work');

  // 1 & 2. Quick Ask @name failure + Retry passes on failed agent.
  await runner.check('Quick Ask: @name failure keeps Retry across leave/return and retries the failed agent', async () => {
    const calls = [];
    let shouldFail = true;
    await page.route('**/api/summon', async r => {
      const body = JSON.parse(r.request().postData() || '{}');
      calls.push({ agent: body.agent, prompt: body.prompt });
      if (shouldFail) {
        await r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Connection timed out.' }) });
      } else {
        const text = 'Answered by ' + body.agent;
        await r.fulfill({
          status: 200,
          contentType: 'text/event-stream',
          body: `event: meta\ndata: ${JSON.stringify({ id: 's-qk-' + calls.length, turnId: 't2', agent: body.agent })}\n\nevent: delta\ndata: ${JSON.stringify({ text })}\n\nevent: done\ndata: ${JSON.stringify({ id: 's-qk-' + calls.length, turnId: 't2', text })}\n\n`,
        });
      }
    });

    await goHash('#reader/' + firstWorkId);
    await page.waitForSelector('.reader .column [data-block]');
    await page.locator('.reader .column').first().focus();
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-line');
    await page.fill('.qk-line', '@codex What is the sounding depth?');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.qk-err:not([hidden])');
    assert.equal(calls.at(-1)?.agent, 'codex');

    // Leave to Library and come back -> Quick Ask must still show failure + Retry.
    await page.keyboard.press('Escape');
    await goHash('#library');
    await page.waitForSelector('.page.library');
    await goHash('#reader/' + firstWorkId);
    await page.waitForSelector('.reader .column [data-block]');
    await page.locator('.reader .column').first().focus();
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-retry-draft');
    const errText = await page.locator('.qk-err').textContent();
    assert.ok(/timed out|failed/i.test(errText || ''), `expected failure message, got: ${errText}`);

    shouldFail = false;
    await page.locator('.qk-retry-draft').click();
    await page.waitForFunction(() => document.querySelector('.qk-ans')?.textContent.includes('Answered by codex'));
    assert.equal(calls.at(-1)?.agent, 'codex', 'Quick Ask Retry must resend to @codex');
    assert.equal(calls.at(-1)?.prompt, 'What is the sounding depth?');
    await page.keyboard.press('Escape');

    // Case 2: Non-default agent fails without @handle, default lastAgent switches to claude, Retry still resends to codex.
    shouldFail = true;
    await page.evaluate(async () => {
      const { store } = await import('/ui/js/store.js');
      store.set('lastAgent', 'codex', { immediate: true });
    });
    await page.locator('.reader .column').first().focus();
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-line');
    await page.fill('.qk-line', 'Check the ebb tide without handle?');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.qk-err:not([hidden])');
    assert.equal(calls.at(-1)?.agent, 'codex');
    await page.keyboard.press('Escape');

    await page.evaluate(async () => {
      const { store } = await import('/ui/js/store.js');
      store.set('lastAgent', 'claude', { immediate: true });
    });
    await goHash('#library');
    await page.waitForSelector('.page.library');
    await goHash('#reader/' + firstWorkId);
    await page.waitForSelector('.reader .column [data-block]');
    await page.locator('.reader .column').first().focus();
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-retry-draft');

    shouldFail = false;
    await page.locator('.qk-retry-draft').click();
    await page.waitForFunction(() => document.querySelector('.qk-ans')?.textContent.includes('Answered by codex'));
    assert.equal(calls.at(-1)?.agent, 'codex', 'Quick Ask Retry must preserve failed agent even after lastAgent changed');
    await page.keyboard.press('Escape');
    await page.unroute('**/api/summon');
  });

  // 3. Two agents fail on the same question -> leave -> return -> Retry asks both again.
  await runner.check('Ask: when both of two agents fail, Retry asks both again', async () => {
    const twoCalls = [];
    let failTwo = true;
    let twoSeq = 0;
    await page.route('**/api/summon', r => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Offline.' }) }));
    await page.route('**/api/two', async r => {
      const body = JSON.parse(r.request().postData() || '{}');
      twoCalls.push(body);
      if (failTwo) {
        await r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Both offline.' }) });
      } else {
        const id = 's-two-retry-' + (++twoSeq);
        await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversation: { id, two: body.agents, prompt: body.prompt } }) });
      }
    });
    await page.route('**/api/conversations/s-two-retry-*', r => {
      const id = r.request().url().split('/').pop().split('?')[0];
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id, two: ['claude', 'codex'], prompt: 'Retry check', turns: [] }) });
    });

    // Subcase A: "Both" fails /api/two -> leave -> return -> Retry calls /api/two with both agents.
    await goHash('#reader/' + firstWorkId);
    await page.waitForSelector('.reader .column [data-block]');
    await page.locator('.reader .column').first().focus();
    await page.keyboard.press('@');
    await page.waitForSelector('.dlg .dl-two');
    await page.locator('.dlg .dl-two').click();
    await page.fill('.dlg .dl-line', 'Compare the two shoal warnings.');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.dlg .dl-notice:not([hidden])');

    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'detached' });
    await goHash('#library');
    await page.waitForSelector('.page.library');
    await goHash('#reader/' + firstWorkId);
    await page.waitForSelector('.reader .column [data-block]');
    await page.locator('.reader .column').first().focus();
    await page.keyboard.press('@');
    await page.waitForSelector('.dl-retry-draft');
    failTwo = false;
    await page.locator('.dl-retry-draft').click();
    await page.waitForFunction(() => location.hash === '#two/s-two-retry-1');
    assert.equal(twoCalls.length, 2, 'expected initial failed /api/two plus retried /api/two');
    assert.deepEqual([...twoCalls[1].agents].sort(), ['claude', 'codex'], `expected both agents retried, got ${JSON.stringify(twoCalls[1])}`);
    assert.equal(twoCalls[1].prompt, 'Compare the two shoal warnings.');

    // Subcase B: Claude fails /api/summon, then "Ask Codex" also fails -> leave -> return -> Retry asks both via /api/two.
    await goHash('#reader/' + firstWorkId);
    await page.waitForSelector('.reader .column [data-block]');
    await page.locator('.reader .column').first().focus();
    await page.keyboard.press('@');
    await page.waitForSelector('.dlg .dl-line');
    await page.fill('.dlg .dl-line', 'Compare both tide tables.');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.dl-failed');
    await page.locator('.dl-again button[data-agent="codex"]').click();
    await page.waitForFunction(() => document.querySelectorAll('.dl-failed').length >= 2);

    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'detached' });
    await goHash('#library');
    await page.waitForSelector('.page.library');
    await goHash('#reader/' + firstWorkId);
    await page.waitForSelector('.reader .column [data-block]');
    await page.locator('.reader .column').first().focus();
    await page.keyboard.press('@');
    await page.waitForSelector('.dl-retry-draft');
    await page.locator('.dl-retry-draft').click();
    await page.waitForFunction(() => location.hash === '#two/s-two-retry-2');
    assert.equal(twoCalls.length, 3, 'expected /api/two call on Retry after two single-agent failures');
    assert.deepEqual([...twoCalls[2].agents].sort(), ['claude', 'codex'], `expected both agents retried, got ${JSON.stringify(twoCalls[2])}`);
    assert.equal(twoCalls[2].prompt, 'Compare both tide tables.');

    await page.unroute('**/api/summon');
    await page.unroute('**/api/two');
    await page.unroute('**/api/conversations/s-two-retry-*');
  });

  // 5 & 6. #2506 Later points: Shift+Tab from #rail-fold while peeking, and clearing openedFrom on non-Escape close.
  await runner.check('Left bar peeking: Shift+Tab from #rail-fold avoids #rail-resize and non-Escape close clears openedFrom', async () => {
    const pRail = await ctx.newPage();
    pRail.setDefaultTimeout(20000);
    pRail.on('pageerror', e => errors.push('rail: ' + e.message));
    await pRail.setViewportSize({ width: 760, height: 600 });
    await pRail.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#library`, { waitUntil: 'load', timeout: 45000 });
    await pRail.waitForSelector('#rail-fold:not([hidden])');

    // Open peeking bar via #rail-fold, focus #rail-fold, press Shift+Tab -> must close peek and NEVER focus #rail-resize.
    await pRail.focus('#rail-fold');
    await pRail.keyboard.press('Enter');
    await pRail.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
    await pRail.focus('#rail-fold');
    await pRail.keyboard.press('Shift+Tab');
    await pRail.waitForFunction(() => !document.documentElement.dataset.railPeek);
    const afterShiftTab = await pRail.evaluate(() => ({
      id: document.activeElement?.id || '',
      inHead: Boolean(document.activeElement?.closest?.('#head')),
    }));
    assert.equal(afterShiftTab.inHead, false, `Shift+Tab from #rail-fold wrapped into #head: ${JSON.stringify(afterShiftTab)}`);
    assert.notEqual(afterShiftTab.id, 'rail-resize', 'Shift+Tab from #rail-fold must not jump to #rail-resize');

    // Open via #rail-fold, Tab off the end onto #main (closing without Escape), then hover left edge to peek again and press Escape -> focus stays on #main.
    await pRail.focus('#rail-fold');
    await pRail.keyboard.press('Enter');
    await pRail.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
    await pRail.focus('#rail-fold');
    for (let i = 0; i < 60; i++) {
      await pRail.keyboard.press('Tab');
      const done = await pRail.evaluate(() => !document.documentElement.dataset.railPeek && Boolean(document.activeElement?.closest?.('#main')));
      if (done) break;
    }
    assert.equal(await pRail.evaluate(() => !document.documentElement.dataset.railPeek), true, 'Tabbing off the end must close peek');

    // Re-open by hovering left edge (not via #rail-fold) and press Escape.
    await pRail.mouse.move(400, 300);
    await pRail.mouse.move(2, 300, { steps: 6 });
    await pRail.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 5000 });
    await pRail.keyboard.press('Escape');
    await pRail.waitForFunction(() => !document.documentElement.dataset.railPeek);
    const afterEdgeEsc = await pRail.evaluate(() => document.activeElement?.id || '');
    assert.notEqual(afterEdgeEsc, 'rail-fold', 'Escape after edge-peek must not jump back to stale #rail-fold');
    assert.equal(afterEdgeEsc, 'main', `expected focus on #main after edge-peek Escape, got ${afterEdgeEsc}`);
    await pRail.close();
  });

  // 7. #2504 Later 1: Failed rename keeps focus on the original row, not the colliding row.
  await runner.check('Notes: refused folder and note renames keep focus on original row instead of colliding row', async () => {
    await goHash('#human-memory');
    await page.waitForSelector('.nc-tree a[data-id="Alder"]');
    const alder = page.locator('.nc-tree a[data-id="Alder"]');
    await alder.focus();
    await page.keyboard.press('F2');
    await page.waitForSelector('input.nc-name');
    await page.locator('input.nc-name').fill('Birch');
    await page.keyboard.press('Enter');
    await page.waitForSelector('input.nc-name', { state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.matches?.('.nc-tree a[role="treeitem"]'));
    const focusedDir = await page.evaluate(() => document.activeElement?.dataset?.id || '');
    assert.equal(focusedDir, 'Alder', `refused folder rename moved focus to ${focusedDir} instead of staying on Alder`);

    const noteRow = page.locator('.nc-tree a[data-id="WithLink.md"]');
    await noteRow.focus();
    await page.keyboard.press('F2');
    await page.waitForSelector('input.nc-name');
    await page.locator('input.nc-name').fill('PlainNote');
    await page.keyboard.press('Enter');
    await page.waitForSelector('input.nc-name', { state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.matches?.('.nc-tree a[role="treeitem"]'));
    const focusedNote = await page.evaluate(() => document.activeElement?.dataset?.id || '');
    assert.equal(focusedNote, 'WithLink.md', `refused note rename moved focus to ${focusedNote} instead of staying on WithLink.md`);
  });

  // 8. #2504 Later 2 & 3: Shift+Tab from .sheet-end does not skip inline links, and .sheet-end:focus-visible has no box-shadow halo.
  await runner.check('Notes sheet: Shift+Tab from .sheet-end visits inline link and .sheet-end:focus-visible clears box-shadow halo', async () => {
    await goHash('#human-memory/n/WithLink.md');
    await page.waitForSelector('.nt-leaf .sheet .md-block');
    await page.locator('.nt-leaf .sheet .md-block').first().click();
    await page.waitForSelector('.nt-leaf .sheet textarea.md-edit');

    // Tab moves to inline link [[TargetNote]], second Tab moves to .sheet-end.
    await page.keyboard.press('Tab');
    const onLink = await page.evaluate(() => document.activeElement?.tagName === 'A' && /TargetNote/i.test(document.activeElement?.textContent || ''));
    assert.equal(onLink, true, 'first Tab from paragraph 1 should focus inline wikilink');

    await page.keyboard.press('Tab');
    const endInfo = await page.evaluate(() => {
      const el = document.activeElement;
      const cs = el ? getComputedStyle(el) : null;
      return {
        isEnd: Boolean(el?.classList?.contains('sheet-end')),
        boxShadow: cs?.boxShadow || '',
      };
    });
    assert.equal(endInfo.isEnd, true, 'second Tab should land on .sheet-end');
    assert.equal(endInfo.boxShadow, 'none', `.sheet-end:focus-visible must not show a box-shadow halo, got: ${endInfo.boxShadow}`);

    // Shift+Tab from .sheet-end must land back on the inline link, NOT skip back into paragraph 1.
    await page.keyboard.press('Shift+Tab');
    const backOnLink = await page.evaluate(() => document.activeElement?.tagName === 'A' && /TargetNote/i.test(document.activeElement?.textContent || ''));
    assert.equal(backOnLink, true, 'Shift+Tab from .sheet-end must land on the inline link, not skip back to paragraph 1');

    // Sanity: when there is NO inline link between paragraph and .sheet-end, direct Tab -> Shift+Tab still re-enters editing.
    await goHash('#human-memory/n/PlainNote.md');
    await page.waitForSelector('.nt-leaf .sheet .md-block');
    await page.locator('.nt-leaf .sheet .md-block').first().click();
    await page.waitForSelector('.nt-leaf .sheet textarea.md-edit');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.activeElement?.classList?.contains('sheet-end'));
    await page.keyboard.press('Shift+Tab');
    await page.waitForSelector('.nt-leaf .sheet textarea.md-edit:focus');
  });

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
