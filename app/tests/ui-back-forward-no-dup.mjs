#!/usr/bin/env node
// Every press on Back or Forward shows a different view, and each view seen is in history once:
// - Reader -> Studio dashboard -> chapter (even after writing sets writtenDay):
//   Back -> dashboard -> Back -> Reader -> Forward -> dashboard -> Forward -> chapter (Forward disabled).
// - Same for Alt+Left/Right and mouse side buttons (buttons 3/4), and Back directly from dashboard.
// - Same check across every place that self-corrects its address: Notes (front + last note),
//   Settings (bare #settings + sections), Library (#library/<id> unname + About), and Graph -> chapter.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-bf-nodup-'));
const errors = [];
let srv = null;
let browser = null;

async function snap(page) {
  return page.evaluate(async () => {
    const r = window.__axRouter ||= await import('/ui/js/router.js');
    const b = document.getElementById('back');
    const f = document.getElementById('forward');
    return {
      hash: location.hash,
      at: r.trail.at,
      len: r.trail.entries.length,
      hashes: r.trail.entries.map((e) => e.hash),
      backDisabled: Boolean(b?.disabled),
      fwdDisabled: Boolean(f?.disabled),
      hasTable: Boolean(document.querySelector('.studio-table')),
      hasWrite: Boolean(document.querySelector('.writing-page:not(.blank-sheet)')),
      hasReader: Boolean(document.querySelector('.page.reader, .reader-place .book')),
      hasNotesFront: Boolean(document.querySelector('.page.nts') && !document.querySelector('.nt-leaf .ns-title, .nt-leaf .cm-content')),
      hasNoteOpen: Boolean(document.querySelector('.page.nts .nt-leaf .cm-content')),
      hasSettings: Boolean(document.querySelector('.page.settings')),
      hasGraph: Boolean(document.querySelector('.page.graph')),
      hasLibrary: Boolean(document.querySelector('.page.library .shelf')),
      hasDetails: Boolean(document.querySelector('.page.details')),
    };
  });
}

async function nav(page, dirKind, via = 'click') {
  const before = (await snap(page)).at;
  if (via === 'click') {
    await page.locator(dirKind === 'back' ? '#back' : '#forward').click();
  } else if (via === 'key') {
    await page.keyboard.press(dirKind === 'back' ? 'Alt+ArrowLeft' : 'Alt+ArrowRight');
  } else if (via === 'mouse') {
    const btn = dirKind === 'back' ? 3 : 4;
    await page.evaluate((button) => window.dispatchEvent(new MouseEvent('mouseup', { button, bubbles: true, cancelable: true })), btn);
  }
  const want = dirKind === 'back' ? before - 1 : before + 1;
  await page.waitForFunction((idx) => window.__axRouter?.trail?.at === idx, want, { timeout: 12000 });
}

try {
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr);
  await filled.files(dir, app);

  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  assert.deepEqual(await filled.sent(dir, { base: srv.baseUrl, headers: srv.headers }), []);
  browser = await launchBrowser();

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('Reader -> Studio dashboard -> Write chapter: Back/Forward visits each view once (click, Alt+Arrows, mouse side buttons)', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=top&case=1#reader`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    const readerHash = (await snap(page)).hash;
    assert.ok(readerHash.startsWith('#reader/'), readerHash);

    // Pressing Reader again while in Reader must not push a duplicate entry.
    await page.locator('#places a[href="#reader"]').click();
    await page.waitForTimeout(150);
    assert.equal((await snap(page)).len, 1, 'pressing Reader in Reader must not add a duplicate');

    // Reader -> Studio dashboard (#studio canonicalizes to #studio/<ms>/home).
    await page.locator('#places a[href="#studio"]').click();
    await page.waitForSelector('.studio-table');
    const dash = await snap(page);
    assert.equal(dash.hasTable, true);
    assert.ok(dash.hash.endsWith('/home'), 'dashboard hash must canonicalize: ' + dash.hash);
    assert.equal(dash.len, 2, 'trail should have [Reader, Dashboard]: ' + JSON.stringify(dash.hashes));
    assert.equal(dash.backDisabled, false);
    assert.equal(dash.fwdDisabled, true);

    // Pressing Studio again on the dashboard must not add a duplicate; Back goes straight to Reader.
    await page.locator('#places a[href="#studio"]').click();
    await page.waitForTimeout(120);
    assert.equal((await snap(page)).len, 2);
    await nav(page, 'back', 'click');
    await page.waitForSelector('.book .blk');
    assert.equal((await snap(page)).hash, readerHash, 'Back from Studio dashboard must return to Reader');
    await nav(page, 'forward', 'click');
    await page.waitForSelector('.studio-table');
    assert.equal((await snap(page)).hash, dash.hash);

    // Dashboard -> Write chapter, and type a character so writtenDay is set to today.
    await page.locator('.studio-table button, .studio-table a').filter({ hasText: /^Write$/ }).first().click();
    await page.waitForSelector('.writing-page .cm-content');
    await page.locator('.cm-content').click();
    await page.keyboard.type(' ');
    await page.waitForTimeout(350);
    const chap = await snap(page);
    assert.equal(chap.hasWrite, true);
    assert.ok(/^#studio\/ms-[^/]+\/\d+/.test(chap.hash), chap.hash);
    assert.equal(chap.len, 3, 'trail should have [Reader, Dashboard, Chapter]: ' + JSON.stringify(chap.hashes));
    assert.equal(chap.fwdDisabled, true);

    // Walk Back -> Dashboard -> Back -> Reader -> Forward -> Dashboard -> Forward -> Chapter with all three inputs.
    for (const via of ['click', 'key', 'mouse']) {
      await nav(page, 'back', via);
      await page.waitForSelector('.studio-table');
      let s = await snap(page);
      assert.equal(s.hash, dash.hash, `${via}: first Back must return to Studio dashboard`);
      assert.equal(s.hasTable, true, `${via}: dashboard must be visible`);
      assert.equal(s.fwdDisabled, false);

      await nav(page, 'back', via);
      await page.waitForSelector('.book .blk');
      s = await snap(page);
      assert.equal(s.hash, readerHash, `${via}: second Back must return to Reader`);
      assert.equal(s.backDisabled, true);
      assert.equal(s.fwdDisabled, false);

      await nav(page, 'forward', via);
      await page.waitForSelector('.studio-table');
      s = await snap(page);
      assert.equal(s.hash, dash.hash, `${via}: first Forward must return to Studio dashboard`);
      assert.equal(s.hasTable, true);
      assert.equal(s.fwdDisabled, false);

      await nav(page, 'forward', via);
      await page.waitForSelector('.writing-page .cm-content');
      s = await snap(page);
      assert.equal(s.hash, chap.hash, `${via}: second Forward must return to chapter`);
      assert.equal(s.hasWrite, true);
      assert.equal(s.fwdDisabled, true, `${via}: Forward must be disabled at the end`);
    }
  });

  await runner.check('Notes self-correction: Notes front -> open note -> Back returns to front; bare #human-memory -> last note has no double entry', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=top&case=2a#reader`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    const readerHash = (await snap(page)).hash;

    // Clear last-opened note so Notes opens on its front page.
    await page.evaluate(async () => { (await import('/ui/js/store.js')).store.set('last.notes', null); });
    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForSelector('.page.nts a[href^="#human-memory/n/"]');
    await page.waitForFunction(() => window.__axRouter?.trail?.entries[1]?.state?.front === true);

    // Open a note from the front list or tree.
    await page.locator('.page.nts a[href^="#human-memory/n/"]').first().click();
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/n/'));
    await page.waitForSelector('.nt-leaf .cm-content, .nt-leaf .ns-title');
    const noteHash = (await snap(page)).hash;
    assert.equal((await snap(page)).len, 3);

    // Back 1 -> Notes front (must NOT redirect back onto the note!), Back 2 -> Reader.
    await nav(page, 'back', 'click');
    await page.waitForTimeout(250);
    let s = await snap(page);
    assert.equal(s.hash, '#human-memory', 'Back 1 must land on Notes front');
    assert.equal(s.hasNoteOpen, false, 'Notes front must stay on front, not redirect to the note');

    await nav(page, 'back', 'click');
    await page.waitForSelector('.book .blk');
    assert.equal((await snap(page)).hash, readerHash);

    // Forward 1 -> Notes front, Forward 2 -> note, Forward disabled.
    await nav(page, 'forward', 'click');
    await page.waitForTimeout(200);
    assert.equal((await snap(page)).hash, '#human-memory');
    await nav(page, 'forward', 'click');
    await page.waitForFunction((h) => location.hash === h, noteHash);
    assert.equal((await snap(page)).fwdDisabled, true);

    // Now with last.notes kept in store (reset only session trail): Reader -> bare #human-memory redirects to noteHash with NO duplicate entry.
    await page.evaluate(() => sessionStorage.removeItem('alexandria.trail'));
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=top&case=2b#reader`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForFunction((h) => location.hash === h, noteHash);
    s = await snap(page);
    assert.equal(s.len, 2, 'bare #human-memory -> note must be one entry: ' + JSON.stringify(s.hashes));

    // Navigating again to bare #human-memory (self-correcting to the SAME note) collapses the duplicate.
    await page.evaluate(async () => { (await import('/ui/js/router.js')).go('#human-memory'); });
    await page.waitForFunction((h) => location.hash === h && window.__axRouter?.trail?.entries?.length === 2, noteHash);
    // Native browser Back across a collapsed duplicate skips the superseded slot in one step, and native Forward returns cleanly.
    const waitState = async (wantHash, wantAt, label) => {
      try {
        await page.waitForFunction(([h, a]) => location.hash === h && window.__axRouter?.trail?.at === a, [wantHash, wantAt], { timeout: 6000 });
      } catch {
        const cur = await page.evaluate(async () => {
          const r = window.__axRouter ||= await import('/ui/js/router.js');
          return { hash: location.hash, st: history.state, at: r.trail.at, entries: r.trail.entries };
        });
        throw new Error(`${label}: expected ${wantHash}@${wantAt}, got ${JSON.stringify(cur)}`);
      }
    };
    await page.evaluate(() => history.back());
    await waitState(readerHash, 0, 'native history.back');
    await page.evaluate(() => history.forward());
    await waitState(noteHash, 1, 'native history.forward');
    // Reloading after a collapsed duplicate keeps Back history intact and returns directly to Reader.
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.nts');
    await snap(page);
    await waitState(noteHash, 1, 'after settled reload');
    // App Back still goes directly back to Reader.
    await nav(page, 'back', 'click');
    await page.waitForSelector('.book .blk');
    assert.equal((await snap(page)).hash, readerHash);
    // Reloading immediately while bare #human-memory self-corrects must never abort with net::ERR_ABORTED.
    await nav(page, 'forward', 'click');
    await waitState(noteHash, 1, 'forward back to note');
    await page.evaluate(async () => { (await import('/ui/js/router.js')).go('#human-memory'); });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.nts');
  });

  await runner.check('Settings, Library, and Graph self-corrections leave no duplicate entries', async () => {
    // Settings: Reader -> #settings (canonicalizes to #settings/look) -> Agents -> click Settings (no dup) -> Back = Reader.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=top&case=3a#reader`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    const readerHash = (await snap(page)).hash;

    await page.locator('#to-settings').click();
    await page.waitForSelector('.page.settings');
    assert.equal((await snap(page)).hash, '#settings/look');
    assert.equal((await snap(page)).len, 2);

    await page.locator('.set-nav a[href="#settings/agents"]').click();
    await page.waitForFunction(() => location.hash === '#settings/agents');
    await page.locator('#to-settings').click();
    await page.waitForTimeout(120);
    assert.equal((await snap(page)).len, 2, 'clicking Settings again must not add a duplicate');

    await nav(page, 'back', 'click');
    await page.waitForSelector('.book .blk');
    assert.equal((await snap(page)).hash, readerHash);
    await nav(page, 'forward', 'click');
    await page.waitForSelector('.page.settings');
    assert.equal((await snap(page)).hash, '#settings/agents');
    assert.equal((await snap(page)).fwdDisabled, true);

    // Library: Reader -> #library -> #library/<book> -> select another book (unname -> #library) collapses duplicate.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=top&case=3b#reader`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    await snap(page);
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf [id^="book-"]');
    const books = await page.evaluate(() => [...document.querySelectorAll('.page.library .shelf [id^="book-"]')].map((el) => el.id.slice(5)));
    assert.ok(books.length >= 2);
    await page.evaluate(async (id) => { (await import('/ui/js/router.js')).go('#library/' + id); }, books[0]);
    await page.waitForFunction((id) => location.hash === '#library/' + id, books[0]);
    await page.locator(`#book-${books[1]}`).click({ modifiers: ['Control'] });
    await page.waitForFunction(() => location.hash === '#library' && window.__axRouter?.trail?.entries?.length === 2);
    await nav(page, 'back', 'click');
    await page.waitForSelector('.book .blk');
    assert.equal((await snap(page)).hash, readerHash);

    // Graph -> Studio manuscript alias (#studio/<ms> -> #studio/<ms>/01): Back = Graph, Back = Reader, Forward = Graph, Forward = chapter.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=top&case=3c#reader`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    await page.locator('#places a[href="#graph"]').click();
    await page.waitForSelector('.page.graph');
    await page.locator('#places a[href="#graph"]').click();
    await page.waitForTimeout(120);
    assert.equal((await snap(page)).len, 2, 'pressing Graph on Graph must not add a duplicate');

    const msId = await page.evaluate(() => ALEXANDRIA.manuscripts[0]?.id);
    assert.ok(msId, 'expected a seeded manuscript');
    await page.evaluate(async (id) => { (await import('/ui/js/router.js')).go('#studio/' + id); }, msId);
    await page.waitForSelector('.writing-page .cm-content');
    await page.waitForFunction((id) => new RegExp(`^#studio/${id}/\\d+`).test(location.hash), msId);
    const msChHash = (await snap(page)).hash;
    assert.equal((await snap(page)).len, 3);

    await nav(page, 'back', 'click');
    await page.waitForSelector('.page.graph');
    assert.equal((await snap(page)).hash, '#graph');
    await nav(page, 'back', 'click');
    await page.waitForSelector('.book .blk');
    assert.equal((await snap(page)).hash, readerHash);
    await nav(page, 'forward', 'click');
    await page.waitForSelector('.page.graph');
    assert.equal((await snap(page)).hash, '#graph');
    await nav(page, 'forward', 'click');
    await page.waitForSelector('.writing-page .cm-content');
    assert.equal((await snap(page)).hash, msChHash);
    assert.equal((await snap(page)).fwdDisabled, true);
  });

  await runner.check('Left bar (?nav=left): Reader -> Studio dashboard -> Write -> Back -> Back -> Forward -> Forward', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=left&case=4#reader`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    const readerHash = (await snap(page)).hash;

    // Key 3 from Reader opens Studio dashboard; left bar is docked open at 1280x800.
    await page.keyboard.press('3');
    await page.waitForSelector('.studio-table');
    const dash = await snap(page);
    assert.ok(dash.hash.endsWith('/home'), dash.hash);
    assert.equal(dash.len, 2);

    // Click manuscript title in the left rail (#studio/<ms>/home) -> must NOT push a duplicate dashboard entry.
    const railTitle = page.locator('#rail-here .rh-title-link');
    if (await railTitle.count()) {
      await railTitle.click();
      await page.waitForTimeout(120);
      assert.equal((await snap(page)).len, 2, 'clicking left-rail title on dashboard must not add a duplicate');
    }

    // Open chapter via Write button, type a letter so writtenDay is set.
    await page.locator('.studio-table button, .studio-table a').filter({ hasText: /^Write$/ }).first().click();
    await page.waitForSelector('.writing-page .cm-content');
    await page.locator('.cm-content').click();
    await page.keyboard.type(' ');
    await page.waitForTimeout(350);
    const chap = await snap(page);
    assert.equal(chap.len, 3);

    // Reveal folded left rail on Studio writing, then Back 1 (left-bar #back click) -> Dashboard; Back 2 -> Reader.
    await page.keyboard.press('Control+\\');
    await page.waitForSelector('#back:visible');
    await nav(page, 'back', 'click');
    await page.waitForSelector('.studio-table');
    assert.equal((await snap(page)).hash, dash.hash);

    await nav(page, 'back', 'click');
    await page.waitForSelector('.book .blk');
    assert.equal((await snap(page)).hash, readerHash);

    // Forward 1 (Alt+Right) -> Dashboard; Forward 2 (mouse side button 4) -> Chapter; Forward disabled.
    await nav(page, 'forward', 'key');
    await page.waitForSelector('.studio-table');
    assert.equal((await snap(page)).hash, dash.hash);

    await nav(page, 'forward', 'mouse');
    await page.waitForSelector('.writing-page .cm-content');
    const end = await snap(page);
    assert.equal(end.hash, chap.hash);
    assert.equal(end.fwdDisabled, true);
  });

  await runner.check('After a collapsed duplicate, jumping back from Search Lately, backTo, and multi-step browser jump land on the right place', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=top&case=5#reader`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    const readerHash = (await snap(page)).hash;
    const readerTitle = await page.evaluate(() => {
      const id = location.hash.slice('#reader/'.length).split('?')[0];
      const t = ALEXANDRIA.get(id);
      const w = (t && ALEXANDRIA.get(t.workId)) || t;
      return w?.short || w?.title || '';
    });
    assert.ok(readerTitle, 'expected open book title in Reader');

    // 1. Reader -> Library -> Notes front -> open a note -> Search "Notes" (collapses duplicate: slot is now ahead of trail index).
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library');
    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForSelector('.page.nts a[href^="#human-memory/n/"]');
    await page.locator('.page.nts a[href^="#human-memory/n/"]').first().click();
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/n/'));
    const noteHash = (await snap(page)).hash;
    const noteIdx = (await snap(page)).at;

    const waitStep = async (label, fn, arg, timeout = 6000) => {
      try {
        await page.waitForFunction(fn, arg, { timeout });
      } catch (e) {
        const cur = await page.evaluate(async () => {
          const r = window.__axRouter ||= await import('/ui/js/router.js');
          return { hash: location.hash, st: history.state, at: r.trail.at, entries: r.trail.entries.map(x => ({ h: x.hash, s: x.slot, st: x.state })) };
        });
        throw new Error(`${label}: ${e.message} | state=${JSON.stringify(cur)}`);
      }
    };

    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.locator('#finder input').fill('Notes');
    const notesHit = page.locator('#finder .fi-hit').filter({ has: page.locator('.fi-name', { hasText: /^Notes$/ }) }).first();
    await notesHit.waitFor({ timeout: 5000 });
    await notesHit.click();
    await waitStep('finder-closed', () => document.getElementById('finder')?.hidden);
    await waitStep('collapsed-slot', async (wantAt) => {
      const r = window.__axRouter ||= await import('/ui/js/router.js');
      return r.trail.at === wantAt && history.state?.slot > wantAt;
    }, noteIdx);
    const collapsed = await page.evaluate(async () => {
      const r = window.__axRouter ||= await import('/ui/js/router.js');
      return { at: r.trail.at, slot: history.state?.slot, len: r.trail.entries.length, hash: location.hash };
    });
    assert.equal(collapsed.hash, noteHash, `expected collapse back onto noteHash, got ${JSON.stringify(collapsed)}`);
    assert.ok(collapsed.slot > collapsed.at, `expected slot > trail.at after collapse, got ${JSON.stringify(collapsed)}`);

    // 2. Continue to Graph -> Studio, then open Search and pick the book under Lately: must land on Reader, not Library.
    await page.locator('#places a[href="#graph"]').click();
    await page.waitForSelector('.page.graph');
    await page.locator('#places a[href="#studio"]').click();
    await page.waitForSelector('.page.studio, .studio-table, .writing-page');

    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.locator('#finder input').fill('');
    await page.waitForSelector('#finder:not([hidden]) .fi-hit');
    const bookHit = page.locator('#finder .fi-hit').filter({ hasText: readerTitle }).first();
    await bookHit.waitFor({ timeout: 5000 });
    await bookHit.click();
    await waitStep('search-lately-reader', (h) => location.hash === h, readerHash);
    await page.waitForSelector('.book .blk');
    assert.equal((await snap(page)).hash, readerHash, 'Search Lately jump after collapse must land on Reader');

    // 3. Forward back to Studio, then router.backTo(readerHash) (used by agent Step back): must land on Reader too.
    await page.evaluate(async () => {
      const r = window.__axRouter ||= await import('/ui/js/router.js');
      r.goToTrail(r.trail.entries.length - 1);
    });
    await waitStep('forward-to-studio-1', () => location.hash.startsWith('#studio/'));
    await page.evaluate(async (h) => {
      const r = window.__axRouter ||= await import('/ui/js/router.js');
      await r.backTo(h);
    }, readerHash);
    await waitStep('backTo-reader', (h) => location.hash === h, readerHash);
    assert.equal((await snap(page)).hash, readerHash, 'backTo after collapse must land on Reader');

    // 4. Multi-step browser jump across the collapsed duplicate from Graph (history.go(-2)) skips the superseded slot and lands 2 places back (Notes front, not 1 short on Note).
    await page.evaluate(async (idx) => {
      const r = window.__axRouter ||= await import('/ui/js/router.js');
      r.goToTrail(idx + 1); // Graph (1 step ahead of collapsed note)
    }, noteIdx);
    await waitStep('forward-to-graph', () => location.hash === '#graph');
    await page.evaluate(() => history.go(-2));
    await waitStep('cross-collapse-jump', () => location.hash === '#human-memory');
    await page.waitForTimeout(200);
    assert.equal((await snap(page)).hash, '#human-memory', 'history.go(-2) across a collapsed duplicate must land two trail places back');
  });

  await runner.check('a window that was about to close, and stays, still goes where you press', async () => {
    await page.evaluate(() => { location.hash = '#library'; }); await page.waitForFunction(() => location.hash === '#library');
    await page.evaluate(async () => { dispatchEvent(new Event('beforeunload', { cancelable: true })); await new Promise((done) => { setTimeout(done, 600); }); const r = window.__axRouter ||= await import('/ui/js/router.js'); r.go('#graph'); });
    await page.waitForFunction(() => location.hash === '#graph');
  });

  await runner.check('no page errors', async () => assert.equal(errors.length, 0, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
