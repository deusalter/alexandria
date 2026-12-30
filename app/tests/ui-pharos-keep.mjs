#!/usr/bin/env node
// UI test: The Pharos never loses a person's words or books:
//   - Every way out of Station 3 with words keeps them as one note (Next, Skip welcome, Escape,
//     Continue, left-bar/router navigation, reload, window close); double-press never makes two;
//     going back and editing updates that same note; an empty page makes nothing.
//   - "Bring them in" for the ten books goes on outside Setup when leaving at 0.3s, 1s, and 3s,
//     shows progress in Library, reports and lets you retry a failure, and resumes after closing
//     the window in the middle and starting again.
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
let browser = null;

async function listNotes(srv) {
  const res = await fetch(`${srv.baseUrl}/api/notes/list`, { headers: srv.headers });
  const data = await res.json();
  return data.notes || [];
}
async function readNote(srv, p) {
  const res = await fetch(`${srv.baseUrl}/api/notes/file?path=${encodeURIComponent(p)}`, { headers: srv.headers });
  const data = await res.json();
  return data.note || null;
}
async function starterCount(srv) {
  const res = await fetch(`${srv.baseUrl}/api/starters`, { headers: srv.headers });
  const data = await res.json();
  return (data.books || []).filter((b) => b.workId).length;
}
async function emptySetupRoutes(page) {
  await page.route('**/api/import/found', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"obsidian":[],"calibre":[],"zotero":[],"books":[]}' }));
  await page.route('**/api/agents', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
}

try {
  browser = await launchBrowser();

  await runner.check('Empty writing station makes zero notes on Next, Skip welcome, Escape, Continue, and reload', async () => {
    const srv = await startRealServer();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
      await emptySetupRoutes(page);

      for (const action of ['next', 'skip', 'escape', 'continue', 'reload']) {
        await page.goto('about:blank');
        await page.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=3`);
        await page.waitForSelector('.ph-s3 .ph-editor');
        if (action === 'next') {
          await page.locator('.ph-skip').click();
          await page.waitForSelector('.ph-sunrise .ph-sunrise-next');
        } else if (action === 'skip') {
          await page.locator('.ph-leave').click();
          await page.waitForFunction(() => !document.body.classList.contains('in-pharos'));
        } else if (action === 'escape') {
          await page.keyboard.press('Escape');
          await page.waitForFunction(() => !document.body.classList.contains('in-pharos'));
        } else if (action === 'continue') {
          await page.locator('.ph-continue').click();
          await page.waitForSelector('.ph-sunrise .ph-sunrise-next');
        } else if (action === 'reload') {
          await page.reload();
          await page.waitForSelector('.ph-s3 .ph-editor');
        }
        const notes = await listNotes(srv);
        ok(notes.length === 0, `Empty page created a note on ${action}: ${JSON.stringify(notes)}`);
      }
      await ctx.close();
    } finally {
      await srv.stop(true).catch(() => {});
    }
  });

  await runner.check('Every way out of Station 3 keeps typed words as one note: Next, Skip welcome, Escape, left bar / router, double-press, back-and-edit, reload, and window close', async () => {
    // 1. Next keeps the note; going back from Sunrise and editing updates that SAME note; double-press never makes two
    {
      const srv = await startRealServer();
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx, srv);
        const page = await ctx.newPage();
        page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
        await emptySetupRoutes(page);

        await page.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=3`);
        await page.waitForSelector('.ph-s3 .ph-editor');
        await page.locator('.ph-editor').fill('First line kept by Next');
        await page.locator('.ph-skip').click();
        await page.waitForSelector('.ph-sunrise .ph-sunrise-next');
        let notes = await listNotes(srv);
        ok(notes.length === 1, 'Next should save 1 note, got ' + notes.length);
        let full = await readNote(srv, notes[0].path);
        ok(full?.content === 'First line kept by Next', 'Next note content mismatch: ' + JSON.stringify(full?.content));

        // Go back from Sunrise to Station 3, edit the words, and double-click Continue -> still 1 note with updated words
        await page.locator('.ph-back').click();
        await page.waitForSelector('.ph-s3 .ph-editor');
        ok(await page.locator('.ph-editor').inputValue() === 'First line kept by Next', 'Going back lost previous words in editor');
        await page.locator('.ph-editor').fill('Edited line after going back');
        await Promise.all([page.locator('.ph-continue').click(), page.locator('.ph-continue').click().catch(() => {})]);
        await page.waitForSelector('.ph-sunrise .ph-sunrise-next');
        await page.locator('.ph-sunrise-next').click();
        await page.waitForSelector('.ph-setup .ph-open-lib');
        await page.locator('.ph-open-lib').click();
        await page.waitForSelector('.page.library');

        notes = await listNotes(srv);
        ok(notes.length === 1, 'Back-and-edit + double-press created duplicate notes: ' + JSON.stringify(notes));
        full = await readNote(srv, notes[0].path);
        ok(full?.content === 'Edited line after going back', 'Edited note content mismatch: ' + JSON.stringify(full?.content));
        await ctx.close();
      } finally {
        await srv.stop(true).catch(() => {});
      }
    }

    // 2. Skip welcome, Escape, and navigating out directly (as via left bar / route) each keep 1 note
    for (const [label, exitFn] of [
      ['Skip welcome', async (p) => { await p.locator('.ph-leave').click(); await p.waitForFunction(() => !document.body.classList.contains('in-pharos')); }],
      ['Escape', async (p) => { await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.body.classList.contains('in-pharos')); }],
      ['Router / left bar leave', async (p) => { await p.evaluate(() => window.AX.go('#human-memory')); await p.waitForSelector('.page.days, .nts'); }],
    ]) {
      const srv = await startRealServer();
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx, srv);
        const page = await ctx.newPage();
        page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
        await emptySetupRoutes(page);

        await page.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=3`);
        await page.waitForSelector('.ph-s3 .ph-editor');
        const text = `Kept safely via ${label}`;
        await page.locator('.ph-editor').fill(text);
        await exitFn(page);
        await waitForCondition(async () => (await listNotes(srv)).length === 1, `${label} did not keep the typed note`, 8000);
        const notes = await listNotes(srv);
        ok(notes.length === 1, `${label} created ${notes.length} notes`);
        const full = await readNote(srv, notes[0].path);
        ok(full?.content === text, `${label} note mismatch: ` + JSON.stringify(full?.content));
        await ctx.close();
      } finally {
        await srv.stop(true).catch(() => {});
      }
    }

    // 3. Reloading mid-typing saves via pagehide, then shortening & pressing Continue updates THAT SAME note (never 2);
    //    closing the window mid-typing also keeps the note on disk.
    {
      const srv = await startRealServer();
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx, srv);
        const page = await ctx.newPage();
        page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
        await emptySetupRoutes(page);

        await page.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=3`);
        await page.waitForSelector('.ph-s3 .ph-editor');
        await page.locator('.ph-editor').fill('A longer reflection written right before reloading the page');
        await page.reload();
        await page.waitForSelector('.ph-s3 .ph-editor');
        await waitForCondition(async () => (await listNotes(srv)).length === 1, 'Reload did not save note via pagehide', 8000);
        await page.locator('.ph-editor').fill('Shortened after reload');
        await page.locator('.ph-continue').click();
        await page.waitForSelector('.ph-sunrise .ph-sunrise-next');
        const notes = await listNotes(srv);
        ok(notes.length === 1, 'Reload + edit created duplicate notes: ' + JSON.stringify(notes));
        const full = await readNote(srv, notes[0].path);
        ok(full?.content === 'Shortened after reload', 'Shortened note after reload mismatch: ' + JSON.stringify(full?.content));
        await ctx.close();
      } finally {
        await srv.stop(true).catch(() => {});
      }
    }
    {
      const srv = await startRealServer();
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx, srv);
        const page = await ctx.newPage();
        page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
        await emptySetupRoutes(page);

        await page.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=3`);
        await page.waitForSelector('.ph-s3 .ph-editor');
        await page.locator('.ph-editor').fill('Written right before closing the window');
        await page.close({ runBeforeUnload: true });
        await waitForCondition(async () => (await listNotes(srv)).length === 1, 'Window close did not save note', 8000);
        const notes = await listNotes(srv);
        const full = await readNote(srv, notes[0].path);
        ok(full?.content === 'Written right before closing the window', 'Window close note mismatch: ' + JSON.stringify(full?.content));
        await ctx.close();
      } finally {
        await srv.stop(true).catch(() => {});
      }
    }
  });

  await runner.check('Bring them in continues to all 10 books after leaving Setup at 0.3s, 1s, and 3s, and shows progress in Library', async () => {
    for (const delayMs of [300, 1000, 3000]) {
      const srv = await startRealServer();
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx, srv);
        const page = await ctx.newPage();
        page.setDefaultTimeout(process.env.CI ? 45000 : 25000);
        await emptySetupRoutes(page);

        // Pace each starter slightly so leaving at 0.3s, 1s, and 3s always happens mid-import
        await page.route('**/api/starters/*', async (route) => {
          if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 180));
          await route.continue();
        });

        await page.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=5`);
        await page.waitForSelector('.ph-setup .ph-bring');
        await page.locator('.ph-bring', { hasText: 'Bring them in' }).click();
        await page.waitForTimeout(delayMs);
        const countAtLeave = await starterCount(srv);
        ok(countAtLeave < 10, `Expected mid-import when leaving at ${delayMs}ms, already had ${countAtLeave}`);

        await page.locator('.ph-open-lib').click();
        await page.waitForSelector('.page.library', { timeout: 10000 });
        // Library shows the arriving books line while they are still coming in
        await page.locator('.adding').first().waitFor({ state: 'visible', timeout: 6000 });
        const addingText = await page.locator('.adding').first().innerText();
        ok(/Adding/i.test(addingText), `Expected Library adding progress line after leaving at ${delayMs}ms, got: ${addingText}`);
        await waitForCondition(async () => (await starterCount(srv)) === 10, `Not all 10 arrived after leaving Setup at ${delayMs}ms`, 90000);
        await waitForCondition(async () => (await page.locator('.shelf [role="option"]').count()) >= 10, `Library shelf did not show all 10 books after leaving at ${delayMs}ms`, 20000);
        await ctx.close();
      } finally {
        await srv.stop(true).catch(() => {});
      }
    }
  });

  await runner.check('Bring them in reports a failed book and allows retry, and closing the window mid-import resumes on next start', async () => {
    // 1. One failing book shows toast, other 9 arrive, and retry brings the 10th
    {
      const srv = await startRealServer();
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx, srv);
        const page = await ctx.newPage();
        page.setDefaultTimeout(process.env.CI ? 45000 : 25000);
        await emptySetupRoutes(page);

        let failOnce = true;
        await page.route('**/api/starters/walden', async (route) => {
          if (route.request().method() === 'POST' && failOnce) {
            failOnce = false;
            await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Disk temporarily busy.' }) });
            return;
          }
          await route.continue();
        });

        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint#pharos?station=5`);
        await page.waitForSelector('.ph-setup .ph-bring');
        await page.locator('.ph-bring', { hasText: 'Bring them in' }).click();
        await waitForCondition(async () => /not added|Disk temporarily busy/i.test(await page.locator('#toast').innerText().catch(() => '')), 'Failure toast did not appear for failed starter book', 40000);
        await waitForCondition(async () => (await starterCount(srv)) === 9, 'Expected 9 of 10 books after 1 failure', 15000);

        // Retry Bring them in -> brings in the missing 10th book cleanly
        await page.waitForFunction(() => {
          const b = document.querySelector('.ph-ten-row .ph-bring');
          return Boolean(b && !b.disabled);
        }, null, { timeout: 10000 });
        await page.locator('.ph-ten-row .ph-bring').click();
        await waitForCondition(async () => (await starterCount(srv)) === 10, 'Retry did not bring in the failed 10th book', 30000);
        await ctx.close();
      } finally {
        await srv.stop(true).catch(() => {});
      }
    }

    // 2. Closing the window in the middle of Bring them in and starting again resumes until all 10 arrive
    {
      const srv = await startRealServer();
      try {
        const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx1, srv);
        const p1 = await ctx1.newPage();
        p1.setDefaultTimeout(process.env.CI ? 45000 : 25000);
        await emptySetupRoutes(p1);

        await p1.route('**/api/starters/*', async (route) => {
          if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 420));
          await route.continue();
        });
        await p1.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=5`);
        await p1.waitForSelector('.ph-setup .ph-bring');
        await p1.locator('.ph-bring', { hasText: 'Bring them in' }).click();
        await waitForCondition(async () => (await starterCount(srv)) >= 2, 'Expected at least 2 books before closing window', 20000);
        const beforeClose = await starterCount(srv);
        ok(beforeClose < 10, `Expected partial import before close, got ${beforeClose}`);
        await ctx1.close(); // closes the window mid-import!

        // Start a brand-new window (fresh context against the same archive/server)
        const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx2, srv);
        const p2 = await ctx2.newPage();
        p2.setDefaultTimeout(process.env.CI ? 45000 : 25000);
        await p2.goto(`${srv.baseUrl}/ui/index.html?nohint#library`);
        await p2.waitForSelector('.page.library');
        await waitForCondition(async () => (await starterCount(srv)) === 10, 'Restarted window did not finish all 10 books', 90000);
        await waitForCondition(async () => (await p2.locator('.shelf [role="option"]').count()) >= 10, 'Restarted Library shelf did not show all 10 books', 15000);
        await ctx2.close();
      } finally {
        await srv.stop(true).catch(() => {});
      }
    }
  });
} finally {
  await browser?.close().catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
