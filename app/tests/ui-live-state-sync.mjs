#!/usr/bin/env node
// Live state.json refresh test:
// When another computer updates state.json on disk (e.g. a newer reading place in a book),
// an already-open browser refreshes its in-memory store instead of opening the stale chapter
// and overwriting state.json back to the older place.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, notifyArchiveChanged } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { importPdfBuffer } from '../server/import/pdf.mjs';
import { startServer } from '../server/index.mjs';
import { voices } from './helpers/voices.mjs';
import { authenticateContext, createRunner, launchBrowser, patient } from './ui-harness.mjs';

function buildScannedPdf(pageCount = 8) {
  const objs = [];
  const add = (body) => { objs.push(Buffer.from(body, 'utf8')); return objs.length; };
  const catalogId = add('');
  const pagesId = add('');
  const pageIds = [];
  for (let i = 0; i < pageCount; i += 1) {
    const stream = `q 0.1 0.1 0.1 rg 72 ${680 - i * 20} 120 12 re f Q`;
    const contentId = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R >>`));
  }
  objs[pagesId - 1] = Buffer.from(`<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`, 'utf8');
  objs[catalogId - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`, 'utf8');
  const parts = [Buffer.from('%PDF-1.4\n', 'utf8')];
  const offsets = [0];
  let len = parts[0].length;
  for (let i = 0; i < objs.length; i += 1) {
    offsets.push(len);
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'utf8'), objs[i], Buffer.from('\nendobj\n', 'utf8')]);
    parts.push(chunk);
    len += chunk.length;
  }
  const xrefAt = len;
  const xref = ['xref', `0 ${objs.length + 1}`, '0000000000 65535 f '];
  for (let i = 1; i <= objs.length; i += 1) xref.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  xref.push(`trailer << /Size ${objs.length + 1} /Root ${catalogId} 0 R >>`, 'startxref', String(xrefAt), '%%EOF\n');
  parts.push(Buffer.from(xref.join('\n'), 'utf8'));
  return Buffer.concat(parts);
}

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

  await runner.check('every way a person moves in a book saves the place shown on screen (Pages and Scroll), while automatic moves do not overwrite a newer place', async () => {
    const moveCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(moveCtx, { ...srv, baseUrl: base, headers: { 'X-Alexandria-Token': srv.token } });
    const mp = await moveCtx.newPage();
    mp.setDefaultTimeout(patient(15000));
    const screenAt = () => mp.evaluate(() => {
      const p = window.AX.state.page.flow.place();
      return { textId: p?.textId || null, block: p?.block ?? null, at: p?.at || 0, sheet: p?.sheet || 1, book: p?.book || 0 };
    });
    const waitSettled = async () => {
      await mp.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await mp.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });
    };
    const diskPlace = async () => {
      const st = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
      return st[`place.${WORK_ID}`] || null;
    };
    const expectSavedMatchesScreen = async (label, before) => {
      await waitSettled();
      const scr = await screenAt();
      const saved = await diskPlace();
      assert.ok(saved, `${label}: saved place exists`);
      if (before) {
        assert.ok(
          scr.textId !== before.textId || scr.block !== before.block || scr.sheet !== before.sheet || Math.abs(scr.book - before.book) > 0.001,
          `${label}: screen actually moved (before=${JSON.stringify(before)}, after=${JSON.stringify(scr)})`
        );
      }
      assert.equal(saved.textId, scr.textId, `${label}: saved textId matches screen (saved=${JSON.stringify(saved)}, screen=${JSON.stringify(scr)})`);
      assert.equal(saved.block ?? null, scr.block ?? null, `${label}: saved block matches screen (saved=${JSON.stringify(saved)}, screen=${JSON.stringify(scr)})`);
      return scr;
    };
    const samePlace = (a, b, label) => {
      assert.equal(a?.textId, b?.textId, `${label}: a look leaves the saved chapter (saved=${JSON.stringify(a)}, before=${JSON.stringify(b)})`);
      assert.equal(a?.block ?? null, b?.block ?? null, `${label}: a look leaves the saved paragraph (saved=${JSON.stringify(a)}, before=${JSON.stringify(b)})`);
    };
    // Reading on from a passage you looked at: pages turned (or scrolled) by you until it is your place.
    const readOn = async (mode, label) => {
      for (let i = 0; i < 12; i += 1) {
        await mp.keyboard.press(mode === 'pages' ? 'ArrowRight' : 'PageDown');
        await mp.waitForTimeout(150);
        await waitSettled();
        const scr = await screenAt(), saved = await diskPlace();
        if (saved?.textId === scr.textId && (saved.block ?? null) === (scr.block ?? null)) return;
      }
      await expectSavedMatchesScreen(`${label}, read on`);
    };
    const pickChapter = async (n) => {
      await mp.keyboard.press('c');
      await mp.waitForSelector('.page-panel:not([hidden])');
      const tab = mp.locator('.page-panel [role="tab"]:text-is("Contents")');   // there are tabs once there is a bookmark
      if (await tab.isVisible()) await tab.click();
      await mp.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter');
      await mp.locator(`.page-panel .pp-row.chapter:has-text("Chapter ${n}")`).click();
      await mp.waitForFunction((id) => window.AX.state.page.flow.active?.id === id, `t-harbor-${n}`);
      await mp.waitForSelector('.page-panel', { state: 'hidden' });
    };
    try {
      // Ensure left rail starts folded (an earlier check clicked #rail-fold) so `c` opens .page-panel cleanly.
      const stInit = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
      stInit['nav.keep.reader'] = false;
      await atomicWriteJson(path.join(root, 'state.json'), stInit);
      for (const mode of ['pages', 'scroll']) {
        await mp.goto(`${base}/ui/index.html?theme=proof&light=night&nohint#reader/t-harbor-1`, { timeout: 30000 });
        await mp.waitForSelector('.book .blk');
        await mp.evaluate((wantTurned) => window.AX.state.page.flow.setType({ turned: wantTurned }), mode === 'pages');
        await mp.waitForSelector(mode === 'pages' ? '.book.turned .blk' : '.book.scrolled .blk');
        // Clear any leftover bookmark from the previous mode.
        await mp.evaluate((id) => window.AX.store.set(`bookmarks.${id}`, []), WORK_ID);

        const steps = [
          {
            name: 'ArrowRight',
            run: async () => { await mp.keyboard.press('ArrowRight'); },
          },
          {
            name: 'Space / PageDown',
            run: async () => { await mp.keyboard.press('PageDown'); },
          },
          {
            name: 'mouse wheel',
            run: async () => {
              await mp.evaluate(() => {
                const s = document.querySelector('.page-run');
                if (window.AX.state.page.flow.type.turned) {
                  s.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 160, deltaMode: 0 }));
                } else {
                  s.scrollTop += 300;
                  s.dispatchEvent(new Event('scroll'));
                }
              });
            },
          },
          {
            name: 'j sentence-by-sentence past current page',
            run: async () => {
              const start = await screenAt();
              const startNum = Number(String(start.block || ':0').split(':')[1]) || 0;
              let moved = false;
              for (let i = 0; i < 60; i += 1) {
                await mp.keyboard.press('j');
                const now = await screenAt();
                const nowNum = Number(String(now.block || ':0').split(':')[1]) || 0;
                if (now.textId !== start.textId || (now.block && now.block !== start.block && nowNum > startNum)) {
                  moved = true;
                  break;
                }
              }
              assert.ok(moved, `${mode}: pressing j moved the page to a later paragraph`);
            },
          },
          {
            name: 'k sentence-by-sentence back to an earlier page',
            run: async () => {
              const start = await screenAt();
              const startNum = Number(String(start.block || ':0').split(':')[1]) || 0;
              let moved = false;
              for (let i = 0; i < 60; i += 1) {
                await mp.keyboard.press('k');
                const now = await screenAt();
                const nowNum = Number(String(now.block || ':0').split(':')[1]) || 0;
                if (now.textId !== start.textId || (now.block !== start.block && nowNum < startNum)) {
                  moved = true;
                  break;
                }
              }
              assert.ok(moved, `${mode}: pressing k moved the page to an earlier paragraph`);
              await mp.keyboard.press('Escape');
            },
          },
          {
            name: 'Home (chapter start)',
            run: async () => { await mp.keyboard.press('Home'); },
          },
          {
            name: 'End (chapter end)',
            run: async () => { await mp.keyboard.press('End'); },
          },
          {
            name: '] (next chapter)',
            run: async () => {
              const was = (await screenAt()).textId;
              await mp.keyboard.press(']');
              await mp.waitForFunction((w) => window.AX.state.page.flow.active?.id !== w, was);
            },
          },
          {
            name: '[ (previous chapter)',
            run: async () => {
              const was = (await screenAt()).textId;
              await mp.keyboard.press('[');
              await mp.waitForFunction((w) => window.AX.state.page.flow.active?.id !== w, was);
            },
          },
          {
            name: 'G (Go to page)',
            run: async () => {
              const beforeText = (await screenAt()).textId;
              const total = await mp.evaluate(() => {
                const m = /of\s+~?(\d+)/.exec(document.querySelector('.read-foot .read-n')?.textContent || '');
                return m ? Number(m[1]) : 10;
              });
              const targetPage = Math.max(2, Math.min(total, Math.round(total * 0.48)));
              await mp.keyboard.press('g');
              await mp.waitForSelector('.goto-line:not([hidden]) .goto-input');
              await mp.locator('.goto-line .goto-input').fill(String(targetPage));
              await mp.keyboard.press('Enter');
              await mp.waitForSelector('.goto-line', { state: 'hidden' });
              await mp.waitForFunction((w) => window.AX.state.page.flow.active?.id !== w, beforeText);
            },
          },
          {
            name: 'Contents (pick Chapter 3)',
            look: true,
            run: async () => { await pickChapter(3); },
          },
          {
            name: 'Back (.way-back) from a look',
            roundTrip: true,
            run: async () => {
              const held = await diskPlace();
              await pickChapter(1);
              await waitSettled();
              samePlace(await diskPlace(), held, `${mode} · Contents (pick Chapter 1)`);
              await mp.mouse.move(640, 780);
              await mp.waitForSelector('.read-foot .way-back');
              await mp.locator('.read-foot .way-back').click();
              await mp.waitForFunction((id) => window.AX.state.page.flow.active?.id === id, held.textId);
              await waitSettled();
              samePlace(await diskPlace(), held, `${mode} · Back`);
              await readOn(mode, `${mode} · Back`);
            },
          },
          {
            name: 'Find (search result in Chapter 2)',
            look: true,
            run: async () => {
              await mp.keyboard.press('f');
              await mp.waitForSelector('.page-panel:not([hidden]) .pp-find');
              await mp.locator('.page-panel .pp-find').fill('Chapter 2 paragraph 18');
              await mp.waitForSelector('.page-panel .pp-row.words');
              await mp.locator('.page-panel .pp-row.words').first().click();
              await mp.waitForFunction(() => window.AX.state.page.flow.place()?.block === 't-harbor-2:19');
            },
          },
          {
            name: 'Bookmark (save, leave, return via Bookmarks tab)',
            roundTrip: true,
            look: true,
            run: async () => {
              await mp.keyboard.press('b');
              await mp.waitForFunction((id) => (window.AX.store.get(`bookmarks.${id}`, []) || []).length > 0, WORK_ID);
              // From partway down a chapter the first [ goes to its start.
              if (await mp.evaluate(() => window.AX.state.page.flow.place()?.block != null)) {
                await mp.keyboard.press('[');
                await mp.waitForFunction(() => window.AX.state.page.flow.place()?.block == null);
              }
              await mp.keyboard.press('[');
              await mp.waitForFunction(() => window.AX.state.page.flow.active?.id === 't-harbor-1');
              await expectSavedMatchesScreen(`${mode} · Bookmark (left to Chapter 1)`, { textId: 't-harbor-2', block: 't-harbor-2:19', sheet: 0, book: 0 });
              const left = await diskPlace();   // what a look from here has to leave alone
              await mp.keyboard.press('c');
              await mp.waitForSelector('.page-panel [role="tab"]:text-is("Bookmarks")');
              await mp.locator('.page-panel [role="tab"]:text-is("Bookmarks")').click();
              await mp.waitForSelector('.page-panel .pp-row');
              await mp.locator('.page-panel .pp-row').first().click();
              await mp.waitForFunction(() => window.AX.state.page.flow.active?.id === 't-harbor-2');
              return left;
            },
          },
          {
            name: 'Line of the book (.read-thread click)',
            run: async () => {
              await mp.mouse.move(640, 780);
              await mp.waitForFunction(() => !document.body.classList.contains('book-away'));
              const box = await mp.locator('.read-thread').boundingBox();
              assert.ok(box && box.width > 0, `${mode}: read-thread has a box`);
              await mp.mouse.click(box.x + box.width * 0.85, box.y + Math.max(1, box.height / 2));
              await mp.waitForFunction(() => window.AX.state.page.flow.active?.id === 't-harbor-3');
            },
          },
          {
            name: 'jumpTo (sidebar / notes beside / tie link)',
            look: true,
            run: async () => {
              await mp.evaluate(() => window.AX.state.place.jumpTo({ textId: 't-harbor-2', block: 't-harbor-2:12', at: 0 }));
              await mp.waitForFunction(() => window.AX.state.page.flow.place()?.block === 't-harbor-2:12');
            },
          },
        ];

        for (const step of steps) {
          const before = await screenAt();
          await waitSettled();
          const held = await diskPlace();
          let from;
          try {
            from = await step.run();
          } catch (err) {
            const cur = await screenAt().catch(() => null);
            throw new Error(`${mode} · ${step.name}: ${err.message} (screen=${JSON.stringify(cur)})`);
          }
          if (step.look) {
            await waitSettled();
            samePlace(await diskPlace(), from || held, `${mode} · ${step.name}`);
            await readOn(mode, `${mode} · ${step.name}`);
          }
          await expectSavedMatchesScreen(`${mode} · ${step.name}`, step.roundTrip ? null : before);
        }

        // Automatic moves (Contents preview + Escape cancel, resize, switching Pages/Scroll) must NOT overwrite a newer synced place.
        const curState = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
        const newerSeq = Math.max(Date.now() * 1000 + 80000, (curState._rev?.[`place.${WORK_ID}`]?.seq || 0) + 10000);
        curState[`place.${WORK_ID}`] = { textId: 't-harbor-3', block: 't-harbor-3:25', at: 0, book: 0.91 };
        curState._rev = { ...(curState._rev || {}), [`place.${WORK_ID}`]: { seq: newerSeq, at: Date.now() + 5000 } };
        await atomicWriteJson(path.join(root, 'state.json'), curState);
        await mp.evaluate(async () => { await window.AX.store.refresh(); });

        // Preview in Contents then cancel with Escape.
        await mp.keyboard.press('c');
        await mp.waitForSelector('.page-panel:not([hidden])');
        const contentsTab = mp.locator('.page-panel [role="tab"]:text-is("Contents")');
        if (await contentsTab.isVisible()) await contentsTab.click();
        await mp.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter');
        await mp.keyboard.press('ArrowDown');
        await mp.waitForTimeout(150);
        await mp.keyboard.press('Escape');
        await mp.waitForSelector('.page-panel', { state: 'hidden' });

        // Resize window and toggle Pages/Scroll.
        await mp.setViewportSize({ width: 960, height: 700 });
        await mp.waitForTimeout(120);
        await mp.keyboard.press('p');
        await mp.waitForTimeout(120);
        await mp.keyboard.press('p');
        await mp.setViewportSize({ width: 1280, height: 800 });
        await waitSettled();

        const afterAuto = await diskPlace();
        assert.equal(afterAuto?.textId, 't-harbor-3', `${mode}: automatic moves preserved newer synced textId`);
        assert.equal(afterAuto?.block, 't-harbor-3:25', `${mode}: automatic moves preserved newer synced block`);
      }
    } finally {
      await moveCtx.close();
    }
  });

  await runner.check('long chunked chapter (>600 paragraphs) in Pages: finishChain never overwrites place on bookmark preview Escape or resize', async () => {
    const LONG_WORK = 'w-long-harbor';
    const textDir = path.join(root, 'books', LONG_WORK, 'text');
    await fs.mkdir(textDir, { recursive: true });
    const textIds = [];
    for (let n = 1; n <= 2; n += 1) {
      const id = `t-long-${n}`;
      textIds.push(id);
      const blocks = [
        { id: `${id}:1`, kind: 'h', text: `Long Chapter ${n}` },
        ...Array.from({ length: 720 }, (_, i) => ({
          id: `${id}:${i + 2}`,
          kind: 'p',
          text: `Long Chapter ${n} paragraph ${i + 1}. The outer breakwater held through the night while the tide moved past the stone steps and the lantern glowed from the watch house.`,
        })),
      ];
      await atomicWriteJson(path.join(textDir, `${String(n).padStart(3, '0')}.json`), {
        id,
        workId: LONG_WORK,
        n,
        title: `Long Chapter ${n}`,
        short: `Long Chapter ${n}`,
        label: `Long Chapter ${n}`,
        form: 'prose',
        words: 18000,
        blocks,
        footnotes: [],
      });
    }
    await atomicWriteJson(path.join(root, 'books', LONG_WORK, 'meta.json'), {
      id: LONG_WORK,
      title: 'Long Harbor Ledger',
      short: 'Long Harbor Ledger',
      author: 'Clara Vermeer',
      authorSort: 'Vermeer, Clara',
      year: 1902,
      language: 'English',
      kind: 'novel',
      status: 'reading',
      progress: 0.2,
      pages: 400,
      quotable: true,
      textIds,
    });
    notifyArchiveChanged(root);

    const curState = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
    const seqBase = Math.max(Date.now() * 1000 + 200000, (curState._rev?.[`place.${WORK_ID}`]?.seq || 0) + 10000);
    curState['nav.keep.reader'] = false;
    curState.type = { ...(curState.type || {}), turned: true };
    curState[`place.${LONG_WORK}`] = { textId: 't-long-1', block: 't-long-1:400', at: 0, book: 0.28 };
    curState[`bookmarks.${LONG_WORK}`] = [
      { textId: 't-long-2', block: 't-long-2:600', at: 0, quote: 'Long Chapter 2 paragraph 599.', frac: 0.83, date: '2026-12-31' },
    ];
    curState._rev = {
      ...(curState._rev || {}),
      type: { seq: seqBase - 1, at: Date.now() },
      [`place.${LONG_WORK}`]: { seq: seqBase, at: Date.now() },
      [`bookmarks.${LONG_WORK}`]: { seq: seqBase + 1, at: Date.now() },
    };
    await atomicWriteJson(path.join(root, 'state.json'), curState);

    const longCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(longCtx, { ...srv, baseUrl: base, headers: { 'X-Alexandria-Token': srv.token } });
    const lp = await longCtx.newPage();
    lp.setDefaultTimeout(patient(20000));
    const waitLong = async (label, fn) => {
      try {
        await lp.waitForFunction(fn, null, { timeout: patient(20000) });
      } catch (err) {
        const diag = await lp.evaluate(() => ({
          hash: location.hash,
          activeId: window.AX?.state?.page?.flow?.active?.id || null,
          turned: window.AX?.state?.page?.flow?.type?.turned ?? null,
          chunked: window.AX?.state?.page?.flow?.active?._chunked ?? null,
          chunksComplete: window.AX?.state?.page?.flow?.active?._chunksComplete ?? null,
          provisional: Boolean(window.AX?.state?.page?.flow?.active?._provisional),
          place: window.AX?.state?.page?.flow?.place?.() || null,
          status: document.querySelector('.read-foot .read-status')?.textContent || '',
          panelOpen: Boolean(document.querySelector('.page-panel:not([hidden])')),
          innerW: window.innerWidth,
        })).catch(() => null);
        throw new Error(`${label}: ${err.message} | diag=${JSON.stringify(diag)}`);
      }
    };
    try {
      await lp.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint#reader/${LONG_WORK}`, { timeout: 30000 });
      await lp.waitForSelector('.book.turned .blk');
      await waitLong('initial t-long-1 chunksComplete', () => window.AX.state.page.flow.active?.id === 't-long-1' && window.AX.state.page.flow.active?._chunked && window.AX.state.page.flow.active?._chunksComplete);

      // 1. Preview a bookmark at paragraph 600 of a 720-paragraph chapter, wait for finishChain to settle it, then press Escape.
      await lp.keyboard.press('c');
      await lp.waitForSelector('.page-panel:not([hidden]) [role="tab"]:text-is("Bookmarks")');
      await lp.locator('.page-panel [role="tab"]:text-is("Bookmarks")').click();
      await lp.waitForSelector('.page-panel .pp-row');
      await lp.keyboard.press('ArrowDown');
      await waitLong('preview t-long-2 chunksComplete', () => window.AX.state.page.flow.active?.id === 't-long-2' && window.AX.state.page.flow.active?._chunked && window.AX.state.page.flow.active?._chunksComplete);
      await lp.keyboard.press('Escape');
      await lp.waitForSelector('.page-panel', { state: 'hidden' });
      await waitLong('escape back to t-long-1', () => window.AX.state.page.flow.active?.id === 't-long-1');
      await lp.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });
      const afterPreview = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
      assert.equal(afterPreview[`place.${LONG_WORK}`]?.textId, 't-long-1', 'bookmark preview + Escape kept saved textId at t-long-1');
      assert.equal(afterPreview[`place.${LONG_WORK}`]?.block, 't-long-1:400', 'bookmark preview + Escape kept saved block at t-long-1:400');

      // 2. Another computer writes t-long-1:700; resizing to 900x700 triggers finishChain in Pages and must NOT overwrite t-long-1:700.
      await lp.evaluate(() => { document.hasFocus = () => true; });
      const stSync = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
      const newerSeq = Math.max(Date.now() * 1000 + 300000, (stSync._rev?.[`place.${LONG_WORK}`]?.seq || 0) + 10000);
      stSync[`place.${LONG_WORK}`] = { textId: 't-long-1', block: 't-long-1:700', at: 0, book: 0.48 };
      stSync._rev = { ...(stSync._rev || {}), [`place.${LONG_WORK}`]: { seq: newerSeq, at: Date.now() + 5000 } };
      await atomicWriteJson(path.join(root, 'state.json'), stSync);
      await lp.evaluate(async () => { await window.AX.store.refresh(); });
      await waitLong('offer newer place in this chapter', () => /Newer place in this chapter\./.test(document.querySelector('.read-foot .read-status')?.textContent || ''));

      await lp.setViewportSize({ width: 900, height: 700 });
      await waitLong('viewport resized to 900', () => window.innerWidth === 900);
      await lp.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await waitLong('resized t-long-1 chunksComplete', () => window.AX.state.page.flow.active?.id === 't-long-1' && window.AX.state.page.flow.active?._chunked && window.AX.state.page.flow.active?._chunksComplete);
      await lp.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });
      const afterResize = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
      assert.equal(afterResize[`place.${LONG_WORK}`]?.textId, 't-long-1', 'resize in long chunked chapter kept newer synced textId');
      assert.equal(afterResize[`place.${LONG_WORK}`]?.block, 't-long-1:700', 'resize in long chunked chapter kept newer synced block t-long-1:700');
    } finally {
      await longCtx.close();
    }
  });

  await runner.check('reading aloud saves the reading place as the voice advances (Pages and Scroll)', async () => {
    const aloudCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await aloudCtx.addInitScript(voices({ pace: 2 }));
    await authenticateContext(aloudCtx, { ...srv, baseUrl: base, headers: { 'X-Alexandria-Token': srv.token } });
    const ap = await aloudCtx.newPage();
    ap.setDefaultTimeout(patient(15000));
    try {
      for (const mode of ['pages', 'scroll']) {
        const stAloud = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
        delete stAloud[`place.${WORK_ID}`];
        delete stAloud[`aloud.${WORK_ID}`];
        await atomicWriteJson(path.join(root, 'state.json'), stAloud);
        await ap.goto(`${base}/ui/index.html#reader/t-harbor-1`, { timeout: 30000 });
        await ap.waitForSelector('.book .blk');
        await ap.evaluate((wantTurned) => window.AX.state.page.flow.setType({ turned: wantTurned }), mode === 'pages');
        await ap.waitForSelector(mode === 'pages' ? '.book.turned .blk' : '.book.scrolled .blk');
        // Move once so a saved place exists on Chapter 1 before listening.
        if (mode === 'pages') {
          await ap.keyboard.press('ArrowRight');
          await ap.waitForFunction(() => window.AX.state.page.flow.place().sheet >= 2);
        } else {
          await ap.evaluate(() => { const s = document.querySelector('.page-run'); s.scrollTop = 220; s.dispatchEvent(new Event('scroll')); });
          await ap.waitForTimeout(120);
        }
        await ap.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });
        const beforeDisk = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
        assert.equal(beforeDisk[`place.${WORK_ID}`]?.textId, 't-harbor-1', `${mode}: saved place starts in Chapter 1`);

        // Start reading aloud near the end of Chapter 1 so the voice crosses into Chapter 2 quickly.
        await ap.keyboard.press('l');
        await ap.waitForFunction(async () => !!(await import('/ui/js/aloud.js')).voice.now?.on);
        await ap.evaluate(async () => {
          const { voice } = await import('/ui/js/aloud.js');
          await voice.read(voice.now.text, { textId: 't-harbor-1', block: 't-harbor-1:36' }, 0);
        });
        await ap.waitForFunction(() => window.AX?.state?.page?.flow?.active?.id === 't-harbor-2', null, { timeout: patient(10000) });
        // Pause and verify state.json recorded Chapter 2.
        await ap.keyboard.press('Escape');
        await ap.waitForFunction(async () => !(await import('/ui/js/aloud.js')).voice.now?.on);
        await ap.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });
        const afterDisk = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
        assert.equal(afterDisk[`place.${WORK_ID}`]?.textId, 't-harbor-2', `${mode}: listening aloud moved saved place to Chapter 2`);
      }
    } finally {
      await aloudCtx.close();
    }
  });

  await runner.check('turning pages in a scanned PDF saves both leaf and place.book progress', async () => {
    const scanImp = await importPdfBuffer(root, buildScannedPdf(8), 'harbor-scan.pdf', { title: 'Harbor Scan' });
    notifyArchiveChanged(root);
    await page.evaluate(async () => { await (await import('/ui/js/archive.js')).refresh(); });
    await page.goto(`${base}/ui/index.html#reader/${scanImp.texts[0]}`, { timeout: 30000 });
    await page.waitForSelector('.original .orig-n');
    await page.waitForFunction(() => document.querySelector('.original .orig-n')?.textContent?.trim() === '1 of 8');
    for (let i = 2; i <= 6; i += 1) {
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction((want) => document.querySelector('.original .orig-n')?.textContent?.trim() === `${want} of 8`, i);
    }
    await page.evaluate(async () => { if (window.AX?.store?.settled) await window.AX.store.settled(); });
    const scanState = JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8'));
    assert.equal(scanState[`leaf.${scanImp.work.id}`], 6, 'scanned PDF saved leaf 6');
    assert.equal(scanState[`place.${scanImp.work.id}`]?.book, 0.75, `scanned PDF saved book progress 0.75 (got ${JSON.stringify(scanState[`place.${scanImp.work.id}`])})`);
  });

  await ctx.close();
} finally {
  await browser.close();
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
