#!/usr/bin/env node
// UI test: Studio empty state -> start manuscript -> type text -> live word count & saved mark
// -> reload & find text -> new chapter -> failed save keeps text and warns plainly
// -> slow save + chapter switch (Case A) -> conflict across chapter switches & reload (Case B)
// -> conflict recovery preserving replaced copy in .trash (Case C).
import fs from 'node:fs';
import path from 'node:path';
import { startRealServer, launchBrowser, createRunner } from './ui-harness.mjs';

function readTrashContents(archiveDir) {
  const trashDir = path.join(archiveDir, '.trash');
  if (!fs.existsSync(trashDir)) return [];
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push({ file: full, text: fs.readFileSync(full, 'utf8') });
    }
  };
  walk(trashDir);
  return out;
}

function readChapterDiskText(archiveDir, msId, chNum) {
  const msDir = path.join(archiveDir, 'manuscripts', msId);
  const nn = String(chNum).padStart(2, '0');
  const files = fs.readdirSync(msDir).filter(f => f.startsWith(`${nn}-`) && f.endsWith('.md'));
  if (!files.length) return null;
  return fs.readFileSync(path.join(msDir, files[0]), 'utf8');
}

const runner = createRunner();
let srv = null;
let browser = null;
const pageErrors = [];

try {
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  await runner.check('empty Studio shows plain empty state and Start a manuscript action', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#studio`, { waitUntil: 'load' });
    await page.waitForSelector('.live-empty', { timeout: 6000 });
    const txt = await page.locator('#main').innerText();
    if (/Unlit Coast|Ines Varley/i.test(txt)) throw new Error('Sample manuscript leaked');
    if (!/Start a manuscript/i.test(txt)) throw new Error('Missing Start a manuscript button');
  });

  await runner.check('create new manuscript opens Chapter 1 ready for typing', async () => {
    await page.getByRole('button', { name: /Start a manuscript/i }).click();
    await page.waitForSelector('input.live-ms-title', { timeout: 5000 });
    await page.locator('input.live-ms-title').fill('The Salt Bench');
    await page.getByRole('button', { name: /Create/i }).click();
    await page.waitForSelector('textarea.live-editor', { timeout: 6000 });
    const running = await page.locator('.text-head .running').innerText();
    if (!running.includes('The Salt Bench')) throw new Error('Manuscript title missing: ' + running);
  });

  await runner.check('typing updates live word count and autosaves with quiet Saved mark', async () => {
    const draft = 'The brass benchmark sat four feet above the high-water line.\n\nNobody in the harbour remembered when it was cut.';
    const ed = page.locator('textarea.live-editor');
    await ed.click();
    await ed.fill(draft);
    await page.waitForFunction(() => /\b19 words\b/.test(document.querySelector('.studio-foot .wc')?.textContent || ''), { timeout: 4000 });
    await page.waitForFunction(() => /Saved/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''), { timeout: 5000 });
  });

  await runner.check('typed text persists after full page reload', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('textarea.live-editor', { timeout: 6000 });
    const val = await page.locator('textarea.live-editor').inputValue();
    if (!val.includes('brass benchmark') || !val.includes('harbour remembered')) {
      throw new Error('Typed text lost after reload: ' + val);
    }
  });

  await runner.check('add new chapter in Studio and type in it', async () => {
    await page.locator('button.live-new-ch-btn').click();
    await page.waitForFunction(() => /Chapter 2/i.test(document.querySelector('.text-head .chap')?.textContent || ''), { timeout: 6000 });
    const ed = page.locator('textarea.live-editor');
    await ed.fill('In the second chapter the fog lifted before noon.');
    await page.waitForFunction(() => /Saved/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''), { timeout: 5000 });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('textarea.live-editor', { timeout: 6000 });
    const val = await page.locator('textarea.live-editor').inputValue();
    if (!val.includes('fog lifted before noon')) throw new Error('Chapter 2 text lost after reload');
  });

  await runner.check('failed save never loses typed text and shows plain warning', async () => {
    await page.route('**/api/manuscripts/*/chapters/*', route => route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Disk full.' }),
    }));
    const unsavedText = 'This line must never be lost when the server refuses a write.';
    const ed = page.locator('textarea.live-editor');
    await ed.fill(unsavedText);
    await page.waitForFunction(() => /Not saved/i.test(document.querySelector('.studio-foot')?.textContent || ''), { timeout: 5000 });
    const current = await ed.inputValue();
    if (current !== unsavedText) throw new Error('Editor text was altered or cleared on failed save');
    await page.unroute('**/api/manuscripts/*/chapters/*');
    await page.locator('.studio-foot button.live-retry-btn').click();
    await page.waitForFunction(() => /Saved/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''), { timeout: 5000 });
  });

  await runner.check('Case A: words typed during a slow save survive switching chapters and reloading', async () => {
    // Open Chapter 1 first.
    await page.locator('.chapters a.chl[data-ch-id$="/01"]').click();
    await page.waitForFunction(() => /Chapter 1/i.test(document.querySelector('.text-head .chap')?.textContent || ''), { timeout: 6000 });

    let ch1PutsCompleted = 0;
    const ch1Route = '**/api/manuscripts/*/chapters/1';
    await page.route(ch1Route, async route => {
      if (route.request().method() !== 'PUT') {
        await route.continue();
        return;
      }
      await new Promise(r => setTimeout(r, 1000));
      await route.continue();
    });
    const onResp = res => {
      if (res.request().method() === 'PUT' && /\/api\/manuscripts\/[^/]+\/chapters\/1$/.test(res.url())) {
        ch1PutsCompleted += 1;
      }
    };
    page.on('response', onResp);

    try {
      const ed = page.locator('textarea.live-editor');
      await ed.fill('first sentence.');
      await page.waitForFunction(
        () => /Saving/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''),
        { timeout: 5000 }
      );

      // Type a second sentence while the first PUT is still in flight, then switch to Chapter 2.
      await ed.fill('first sentence. SECOND SENTENCE.');
      await page.locator('.chapters a.chl[data-ch-id$="/02"]').click();
      await page.waitForFunction(() => /Chapter 2/i.test(document.querySelector('.text-head .chap')?.textContent || ''), { timeout: 6000 });

      // Wait for both serialized Chapter 1 PUTs to finish.
      const deadline = Date.now() + 6000;
      while (ch1PutsCompleted < 2 && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 100));
      }
      if (ch1PutsCompleted < 2) {
        throw new Error(`Expected 2 serialized Chapter 1 PUTs, observed ${ch1PutsCompleted}`);
      }

      await page.locator('.chapters a.chl[data-ch-id$="/01"]').click();
      await page.waitForFunction(() => /Chapter 1/i.test(document.querySelector('.text-head .chap')?.textContent || ''), { timeout: 6000 });
      const beforeReload = await page.locator('textarea.live-editor').inputValue();
      if (beforeReload !== 'first sentence. SECOND SENTENCE.') {
        throw new Error('Unexpected text on return to Chapter 1: ' + beforeReload);
      }

      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('textarea.live-editor', { timeout: 6000 });
      const afterReload = await page.locator('textarea.live-editor').inputValue();
      if (afterReload !== 'first sentence. SECOND SENTENCE.') {
        throw new Error('Second sentence lost after reload: ' + afterReload);
      }
      const disk = readChapterDiskText(srv.archiveDir, 'ms-the-salt-bench', 1);
      if (disk !== 'first sentence. SECOND SENTENCE.') {
        throw new Error('Disk did not preserve both sentences: ' + disk);
      }
    } finally {
      page.off('response', onResp);
      await page.unroute(ch1Route);
    }
  });

  await runner.check('Case B & C: conflict survives chapter switches and reload, never clobbers silently, and recovery backs up replaced copy to .trash', async () => {
    // Ensure page is on Chapter 1.
    const chUrl = page.url();
    const page2 = await ctx.newPage();
    page2.on('pageerror', e => pageErrors.push(e.message));
    try {
      await page2.goto(chUrl, { waitUntil: 'load' });
      await page2.waitForSelector('textarea.live-editor', { timeout: 6000 });

      const tab1Text = 'Saved from window one after both tabs opened.';
      const tab2Text = 'AN HOUR IN WINDOW TWO';

      await page.locator('textarea.live-editor').fill(tab1Text);
      await page.waitForFunction(() => /Saved/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''), { timeout: 5000 });

      await page2.locator('textarea.live-editor').fill(tab2Text);
      await page2.waitForFunction(
        () => /This chapter changed since you opened it/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''),
        { timeout: 5000 }
      );
      if ((await page2.locator('textarea.live-editor').inputValue()) !== tab2Text) {
        throw new Error('Stale tab lost typed text on 409 conflict');
      }

      // Case B: switch to Chapter 2 and back to Chapter 1 in window 2.
      await page2.locator('.chapters a.chl[data-ch-id$="/02"]').click();
      await page2.waitForFunction(() => /Chapter 2/i.test(document.querySelector('.text-head .chap')?.textContent || ''), { timeout: 6000 });
      await page2.locator('.chapters a.chl[data-ch-id$="/01"]').click();
      await page2.waitForFunction(() => /Chapter 1/i.test(document.querySelector('.text-head .chap')?.textContent || ''), { timeout: 6000 });

      const afterSwitchVal = await page2.locator('textarea.live-editor').inputValue();
      if (afterSwitchVal !== tab2Text) {
        throw new Error('Window 2 draft lost after switching chapters: ' + afterSwitchVal);
      }
      const draftAfterSwitch = await page2.evaluate(() => sessionStorage.getItem('alexandria.draft.ms-the-salt-bench/01'));
      if (!draftAfterSwitch) throw new Error('sessionStorage draft was cleared after switching chapters during conflict');
      await page2.waitForSelector('.live-recovery.is-conflict', { timeout: 4000 });
      await page2.waitForFunction(
        () => /This chapter changed since you opened it/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''),
        { timeout: 4000 }
      );

      // Reload window 2: draft & conflict warning MUST survive, and clicking in & out MUST NOT overwrite window 1's text.
      await page2.reload({ waitUntil: 'load' });
      await page2.waitForSelector('textarea.live-editor', { timeout: 6000 });
      const afterReloadVal = await page2.locator('textarea.live-editor').inputValue();
      if (afterReloadVal !== tab2Text) {
        throw new Error('Window 2 draft lost after reload: ' + afterReloadVal);
      }
      await page2.waitForSelector('.live-recovery.is-conflict', { timeout: 4000 });

      // Focus and blur editor in window 2 — must NOT silently overwrite window 1 on disk.
      await page2.locator('textarea.live-editor').click();
      await page2.locator('.text-head .running').click();
      await new Promise(r => setTimeout(r, 1000));
      const diskBeforeResolve = readChapterDiskText(srv.archiveDir, 'ms-the-salt-bench', 1);
      if (diskBeforeResolve !== tab1Text) {
        throw new Error('Window 1 text was silently overwritten on blur after reload: ' + diskBeforeResolve);
      }

      // Case C (after reload): explicitly click "Keep my version" -> succeeds AND backs up window 1's text in .trash/.
      await page2.locator('.live-recovery.is-conflict button[data-action="keep-mine"]').click();
      await page2.waitForFunction(
        () => /Saved/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''),
        { timeout: 5000 }
      );
      const diskAfterResolve = readChapterDiskText(srv.archiveDir, 'ms-the-salt-bench', 1);
      if (diskAfterResolve !== tab2Text) {
        throw new Error('Expected window 2 text on disk after Keep my version, got: ' + diskAfterResolve);
      }
      const trashAfterReloadResolve = readTrashContents(srv.archiveDir);
      if (!trashAfterReloadResolve.some(f => f.text === tab1Text)) {
        throw new Error('Window 1 text was NOT backed up to .trash/ when resolving conflict after reload');
      }

      // Case C (direct without reload): trigger a fresh conflict and resolve directly from the footer button.
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('textarea.live-editor', { timeout: 6000 });
      const tab1Direct = 'Direct conflict version from window one.';
      const tab2Direct = 'Direct conflict version from window two.';
      await page.locator('textarea.live-editor').fill(tab1Direct);
      await page.waitForFunction(() => /Saved/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''), { timeout: 5000 });

      await page2.locator('textarea.live-editor').fill(tab2Direct);
      await page2.waitForFunction(
        () => /This chapter changed since you opened it/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''),
        { timeout: 5000 }
      );

      await page2.locator('.studio-foot button[data-action="keep-mine"]').click();
      await page2.waitForFunction(
        () => /Saved/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''),
        { timeout: 5000 }
      );
      const diskDirect = readChapterDiskText(srv.archiveDir, 'ms-the-salt-bench', 1);
      if (diskDirect !== tab2Direct) {
        throw new Error('Expected window 2 text on disk after direct Keep my version, got: ' + diskDirect);
      }
      const trashAfterDirect = readTrashContents(srv.archiveDir);
      if (!trashAfterDirect.some(f => f.text === tab1Direct)) {
        throw new Error('Window 1 text was NOT backed up to .trash/ on direct conflict resolution');
      }

      // Also verify "Load disk version" clears conflict and adopts latest disk text.
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('textarea.live-editor', { timeout: 6000 });
      const tab1Final = 'Final authoritative text from window one.';
      await page.locator('textarea.live-editor').fill(tab1Final);
      await page.waitForFunction(() => /Saved/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''), { timeout: 5000 });

      await page2.locator('textarea.live-editor').fill('Discardable stale draft.');
      await page2.waitForFunction(
        () => /This chapter changed since you opened it/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''),
        { timeout: 5000 }
      );

      await page2.locator('.live-recovery.is-conflict button[data-action="load-disk"]').click();
      await page2.waitForFunction(
        expected => document.querySelector('textarea.live-editor')?.value === expected,
        tab1Final,
        { timeout: 5000 }
      );
      const draftAfterLoad = await page2.evaluate(() => sessionStorage.getItem('alexandria.draft.ms-the-salt-bench/01'));
      if (draftAfterLoad !== null) {
        throw new Error('Expected sessionStorage draft cleared after Load disk version, got: ' + draftAfterLoad);
      }
    } finally {
      await page2.close();
    }
  });

  await runner.check('zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}

process.exit(runner.finish() ? 1 : 0);
