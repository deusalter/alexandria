#!/usr/bin/env node
// Live state.json refresh test:
// When another computer updates state.json on disk (e.g. a newer reading place in a book),
// an already-open browser refreshes its in-memory store instead of opening the stale chapter
// and overwriting state.json back to the older place.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, launchBrowser, patient } from './ui-harness.mjs';

const WORK_ID = 'w-harbor';
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-live-state-sync-'));
const runner = createRunner();
const browser = await launchBrowser();
let srv = null;

async function writeBook(dir) {
  const textDir = path.join(dir, 'books', WORK_ID, 'text');
  await fs.mkdir(textDir, { recursive: true });
  const textIds = [];
  for (let n = 1; n <= 3; n += 1) {
    const id = `t-harbor-${n}`;
    textIds.push(id);
    const blocks = [
      { id: `${id}:1`, kind: 'h', text: `Chapter ${n}` },
      ...Array.from({ length: 36 }, (_, i) => ({
        id: `${id}:${i + 2}`,
        kind: 'p',
        text: `Chapter ${n} paragraph ${i + 1}. The tide drew back across the stone quay while the lantern burned behind frosted glass, and the harbor master checked the moorings along the outer wall before dusk settled over the channel.`,
      })),
    ];
    await atomicWriteJson(path.join(textDir, `${String(n).padStart(3, '0')}.json`), {
      id,
      workId: WORK_ID,
      n,
      title: `Chapter ${n}`,
      short: `Chapter ${n}`,
      label: `Chapter ${n}`,
      form: 'prose',
      words: 240,
      blocks,
      footnotes: [],
    });
  }
  await atomicWriteJson(path.join(dir, 'books', WORK_ID, 'meta.json'), {
    id: WORK_ID,
    title: 'Harbor Notes',
    short: 'Harbor Notes',
    author: 'Clara Vermeer',
    authorSort: 'Vermeer, Clara',
    year: 1901,
    language: 'English',
    kind: 'novel',
    status: 'reading',
    progress: 0.3,
    pages: 120,
    quotable: true,
    textIds,
  });
}

try {
  await ensureArchiveLayout(root);
  await writeBook(root);
  const t1 = Date.now() * 1000;
  await atomicWriteJson(path.join(root, 'state.json'), {
    theme: 'proof',
    light: 'night',
    [`place.${WORK_ID}`]: { textId: 't-harbor-2', block: 't-harbor-2:5', at: 0, book: 0.45 },
    _rev: {
      theme: { seq: t1, at: Date.now() },
      light: { seq: t1 + 1, at: Date.now() },
      [`place.${WORK_ID}`]: { seq: t1 + 2, at: Date.now() },
    },
  });

  srv = await startServer({ archiveDir: root, port: 0 });
  const base = `http://${srv.host}:${srv.port}`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base, headers: { 'X-Alexandria-Token': srv.token } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(patient(15000));

  await runner.check('already-open browser picks up a synced reading place from state.json without overwriting it', async () => {
    await page.goto(`${base}/ui/index.html?theme=proof&light=night&nohint#library`, { timeout: 45000 });
    await page.waitForSelector('.shelf, .lib-hand, main');

    // Verify initial store has Chapter 2
    const before = await page.evaluate((id) => window.AX?.store?.get?.(`place.${id}`), WORK_ID);
    assert.equal(before?.textId, 't-harbor-2');

    // Simulate another computer advancing to Chapter 3 and syncing state.json to disk
    const curState = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
    const nextSeq = Math.max(Date.now() * 1000 + 50000, (curState._rev?.[`place.${WORK_ID}`]?.seq || 0) + 10000);
    curState[`place.${WORK_ID}`] = { textId: 't-harbor-3', block: 't-harbor-3:4', at: 0, book: 0.78 };
    curState._rev = {
      ...(curState._rev || {}),
      [`place.${WORK_ID}`]: { seq: nextSeq, at: Date.now() + 5000 },
    };
    await atomicWriteJson(path.join(root, 'state.json'), curState);

    // Wait for the already-open browser's store to refresh from SSE / state.json
    await page.waitForFunction(
      (id) => window.AX?.store?.get?.(`place.${id}`)?.textId === 't-harbor-3',
      WORK_ID,
      { timeout: patient(10000) }
    );

    // Navigate to the book in the same open tab -> must open Chapter 3 and preserve it on disk
    await page.evaluate((id) => { location.hash = `#reader/${id}`; }, WORK_ID);
    await page.waitForFunction(() => window.AX?.state?.page?.flow?.place?.()?.textId === 't-harbor-3', { timeout: patient(10000) });
    await page.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });

    const diskAfter = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
    assert.equal(diskAfter[`place.${WORK_ID}`]?.textId, 't-harbor-3', 'state.json on disk kept Chapter 3');
  });

  await runner.check('local unsent key is not overwritten by a concurrent state.json refresh', async () => {
    // Pause PUT /api/state briefly while a refresh happens
    let releasePut;
    const putHeld = new Promise((r) => { releasePut = r; });
    await page.route('**/api/state', async (route) => {
      if (route.request().method() === 'PUT') {
        await putHeld;
      }
      await route.continue();
    });

    await page.evaluate(() => {
      window.AX.store.set('custom.localKey', 'from-this-tab', { immediate: true });
    });
    await page.evaluate(async () => { await window.AX.store.refresh(); });
    const valDuring = await page.evaluate(() => window.AX.store.get('custom.localKey'));
    assert.equal(valDuring, 'from-this-tab', 'in-flight local write survived refresh');
    releasePut();
    await page.unroute('**/api/state');
  });

  async function writeRemotePlace(textId, block, bookFrac, seqBump = 20000) {
    const curState = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
    const prevSeq = curState._rev?.[`place.${WORK_ID}`]?.seq || 0;
    const nextSeq = Math.max(Date.now() * 1000 + seqBump, prevSeq + seqBump);
    curState[`place.${WORK_ID}`] = { textId, block, at: 0, book: bookFrac };
    curState._rev = {
      ...(curState._rev || {}),
      [`place.${WORK_ID}`]: { seq: nextSeq, at: Date.now() + 5000 },
    };
    await atomicWriteJson(path.join(root, 'state.json'), curState);
    return nextSeq;
  }

  await runner.check('suspended open Reader moves softly to a newer synced place on return and never overwrites it', async () => {
    // Open the book at Chapter 3, then leave to Library (suspends the Reader).
    await page.evaluate((id) => { location.hash = `#reader/${id}`; }, WORK_ID);
    await page.waitForFunction(() => window.AX?.state?.page?.flow?.place?.()?.textId === 't-harbor-3', { timeout: patient(10000) });
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector('.shelf, .lib-hand');

    // Another computer moves the book to Chapter 1 with a newer seq.
    await writeRemotePlace('t-harbor-1', 't-harbor-1:4', 0.12, 30000);
    await page.waitForFunction(
      (id) => window.AX?.store?.get?.(`place.${id}`)?.textId === 't-harbor-1',
      WORK_ID,
      { timeout: patient(10000) }
    );

    // Return to the suspended book -> moves softly to Chapter 1 and keeps it on disk.
    await page.evaluate((id) => { location.hash = `#reader/${id}`; }, WORK_ID);
    await page.waitForFunction(() => window.AX?.state?.page?.flow?.place?.()?.textId === 't-harbor-1', { timeout: patient(10000) });
    await page.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });
    const diskAfter = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
    assert.equal(diskAfter[`place.${WORK_ID}`]?.textId, 't-harbor-1', 'suspended Reader kept synced place on disk');
  });

  await runner.check('open Reader you are not reading right now moves softly to a newer synced place', async () => {
    // Book is open at Chapter 1; simulate unfocused window (not actively reading right now).
    await page.evaluate(() => {
      window.__origHasFocus = document.hasFocus;
      document.hasFocus = () => false;
    });
    try {
      await writeRemotePlace('t-harbor-2', 't-harbor-2:6', 0.5, 40000);
      await page.waitForFunction(() => window.AX?.state?.page?.flow?.place?.()?.textId === 't-harbor-2', { timeout: patient(10000) });
      await page.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });
      const diskAfter = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
      assert.equal(diskAfter[`place.${WORK_ID}`]?.textId, 't-harbor-2', 'unfocused Reader moved softly without clobbering disk');
    } finally {
      await page.evaluate(() => {
        if (window.__origHasFocus) { document.hasFocus = window.__origHasFocus; delete window.__origHasFocus; }
      });
    }
  });

  await runner.check('open focused Reader never moves even after sitting still, keeps the offer past 9 s, and ignores layout changes and reload', async () => {
    // Open Chapter 2 in Pages mode and make sure the window is focused without touching anything.
    await page.evaluate(() => {
      window.__origHasFocus = document.hasFocus;
      document.hasFocus = () => true;
    });
    await page.locator('.read-foot button.foot-pages:not(.foot-full)').click();
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.flow?.type?.turned), null, { timeout: patient(10000) });
    await page.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });
    try {
      const remoteSeq = await writeRemotePlace('t-harbor-3', 't-harbor-3:5', 0.82, 50000);
      await page.waitForFunction(
        () => /Newer place in Chapter 3\./.test(document.querySelector('.read-foot .read-status')?.textContent || ''),
        null,
        { timeout: patient(10000) }
      );
      // Stays on Chapter 2 while offering the newer place.
      assert.equal(await page.evaluate(() => window.AX?.state?.page?.flow?.place?.()?.textId), 't-harbor-2', 'focused Reader stayed on Chapter 2');

      // Offer stays on screen past the old 9 s auto-dismiss timer.
      await page.waitForTimeout(9500);
      const stillOffered = await page.evaluate(() => /Newer place in Chapter 3\./.test(document.querySelector('.read-foot .read-status')?.textContent || ''));
      assert.equal(stillOffered, true, 'newer-place offer stayed visible past 9 seconds');

      // Folding/unfolding the left bar must not overwrite state.json or clear the offer.
      const foldBtn = page.locator('#rail-fold');
      if (await foldBtn.count()) {
        await foldBtn.click();
        await page.waitForTimeout(300);
        await foldBtn.click();
        await page.waitForTimeout(300);
      }

      // Resizing the window to 900x700 in Pages mode must not overwrite state.json or clear the offer.
      await page.setViewportSize({ width: 900, height: 700 });
      await page.waitForTimeout(400);
      await page.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });

      const diskAfterLayout = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
      assert.equal(diskAfterLayout[`place.${WORK_ID}`]?.textId, 't-harbor-3', 'layout changes did not overwrite Chapter 3 on disk');
      assert.equal(diskAfterLayout._rev?.[`place.${WORK_ID}`]?.seq, remoteSeq, 'layout changes did not bump place seq on disk');
      const offerAfterLayout = await page.evaluate(() => /Newer place in Chapter 3\./.test(document.querySelector('.read-foot .read-status')?.textContent || ''));
      assert.equal(offerAfterLayout, true, 'newer-place offer stayed visible after layout changes');

      // Reloading the window with the offer showing must keep Chapter 3 on disk and keep offering it.
      await page.reload({ timeout: 45000 });
      await page.waitForFunction(() => window.AX?.state?.page?.flow?.place?.()?.textId === 't-harbor-2', null, { timeout: patient(10000) });
      await page.waitForFunction(
        () => /Newer place in Chapter 3\./.test(document.querySelector('.read-foot .read-status')?.textContent || ''),
        null,
        { timeout: patient(10000) }
      );
      await page.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });
      const diskAfterReload = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
      assert.equal(diskAfterReload[`place.${WORK_ID}`]?.textId, 't-harbor-3', 'reload did not overwrite Chapter 3 on disk');
      assert.equal(diskAfterReload._rev?.[`place.${WORK_ID}`]?.seq, remoteSeq, 'reload did not bump place seq on disk');

      // Restore viewport and click "Go there" -> moves to Chapter 3 cleanly.
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForTimeout(250);
      await page.locator('.read-foot .read-status button', { hasText: 'Go there' }).click();
      await page.waitForFunction(() => window.AX?.state?.page?.flow?.place?.()?.textId === 't-harbor-3', { timeout: patient(10000) });
      const offerGone = await page.evaluate(() => document.querySelector('.read-foot .read-status')?.textContent || '');
      assert.equal(offerGone.trim(), '', 'offer cleared after clicking Go there');
    } finally {
      await page.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
      await page.evaluate(() => {
        if (window.__origHasFocus) { document.hasFocus = window.__origHasFocus; delete window.__origHasFocus; }
      });
    }
  });

  await runner.check('turning a page yourself saves the new place and dismisses a pending newer-place offer', async () => {
    await page.evaluate(() => {
      window.__origHasFocus = document.hasFocus;
      document.hasFocus = () => true;
    });
    try {
      await writeRemotePlace('t-harbor-1', 't-harbor-1:3', 0.08, 60000);
      await page.waitForFunction(
        () => /Newer place in Chapter 1\./.test(document.querySelector('.read-foot .read-status')?.textContent || ''),
        null,
        { timeout: patient(10000) }
      );
      // Turn one page forward inside Chapter 3 yourself -> saves and dismisses the offer.
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(
        () => !(document.querySelector('.read-foot .read-status')?.textContent || '').includes('Newer place'),
        null,
        { timeout: patient(10000) }
      );
      await page.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });
      const diskAfterTurn = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
      assert.equal(diskAfterTurn[`place.${WORK_ID}`]?.textId, 't-harbor-3', 'user turn saved Chapter 3 to disk');
    } finally {
      await page.evaluate(() => {
        if (window.__origHasFocus) { document.hasFocus = window.__origHasFocus; delete window.__origHasFocus; }
      });
    }
  });

  await runner.check('older synced place on disk is ignored and never overwrites a newer reading place', async () => {
    const curState = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
    const newerSeq = curState._rev?.[`place.${WORK_ID}`]?.seq || Date.now() * 1000;
    const staleState = {
      ...curState,
      [`place.${WORK_ID}`]: { textId: 't-harbor-1', block: 't-harbor-1:2', at: 0, book: 0.05 },
      _rev: {
        ...(curState._rev || {}),
        [`place.${WORK_ID}`]: { seq: Math.max(1, newerSeq - 100000), at: Date.now() - 60000 },
      },
    };
    await atomicWriteJson(path.join(root, 'state.json'), staleState);
    await page.evaluate(async () => { await window.AX.store.refresh(); });
    const kept = await page.evaluate((id) => window.AX?.store?.get?.(`place.${id}`)?.textId, WORK_ID);
    assert.equal(kept, 't-harbor-3', 'older disk place did not overwrite newer in-memory place');
  });

  await ctx.close();
} finally {
  await browser.close();
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
