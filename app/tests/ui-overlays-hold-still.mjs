#!/usr/bin/env node
// Opening or closing Ask, Contents, Find, Type, dictionary, or a note never moves the line you are reading,
// in Scroll and in Pages, folded and open bar (Proof night 1920x1080 type size 20, Mordant day 1280x800, Legenda).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-overlays-still-'));
const errors = [];

let srv = null, browser = null;
try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  const richParagraphs = Array.from({ length: 24 }, (_, i) =>
    `Paragraph ${i + 1}: The noise outside had ceased, and presently in going out I stopped at the door while the harbour lantern burned steadily across the quiet breakwater and the tall masts stood dark against the mist.`
  );
  const epub = createSampleEpub({
    title: 'Harbour Soundings',
    author: 'Ada Wick',
    chapters: [
      { title: 'Chapter One: Low Water at the Mole', body: richParagraphs },
      { title: 'Chapter Two: The Outer Breakwater', body: richParagraphs },
    ],
  });
  const imported = await importEpubApi(srv.baseUrl, epub, 'harbour-soundings.epub');
  const readWorkId = imported.work?.id || imported.id;
  browser = await launchBrowser();

  async function measureReadingOverlays(p, label) {
    await p.waitForSelector('.reading-host .blk');
    await p.waitForTimeout(120);

    const pickTarget = async () => p.evaluate(() => {
      const scroller = document.querySelector('.reading-host > .page-run');
      const host = document.querySelector('.reading-host');
      const sr = (scroller || host).getBoundingClientRect();
      const blks = [...document.querySelectorAll('.reading-host .blk')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 40 && r.height > 12 && r.top >= sr.top + 80 && r.bottom <= sr.bottom - 80;
      });
      const el = blks[Math.min(blks.length - 1, Math.floor(blks.length * 0.7))] || blks[0];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        block: el.dataset.block,
        x: Math.round(r.left * 10) / 10,
        y: Math.round(r.top * 10) / 10,
        scrollTop: Math.round((scroller?.scrollTop || 0) * 10) / 10,
      };
    });

    const measureBlock = async (blockId) => p.evaluate((bid) => {
      const el = document.querySelector(`.reading-host .blk[data-block="${CSS.escape(bid)}"]`);
      const scroller = document.querySelector('.reading-host > .page-run');
      const host = document.querySelector('.reading-host');
      const sheet = document.querySelector('.type-sheet:not([hidden])');
      const col = document.querySelector('.reading-host .book .column');
      const rects = [...el.getClientRects()].filter((x) => x.width > 1 && x.height > 1);
      const visRects = rects.filter((x) => x.right > 0 && x.left < innerWidth);
      const r = visRects[0] || el.getBoundingClientRect();
      const visRight = visRects.length ? Math.max(...visRects.map((x) => x.right)) : r.right;
      const colR = col ? col.getBoundingClientRect().right : visRight;
      return {
        x: Math.round(r.left * 10) / 10,
        right: Math.round(Math.min(visRight, colR) * 10) / 10,
        y: Math.round(r.top * 10) / 10,
        h: Math.round(r.height * 10) / 10,
        scrollTop: Math.round((scroller?.scrollTop || 0) * 10) / 10,
        typeLayout: host?.dataset.typeLayout || '',
        sheetL: sheet ? Math.round(sheet.getBoundingClientRect().left * 10) / 10 : null,
      };
    }, blockId);

    const selectWordInBlock = async (blockId) => p.evaluate((bid) => {
      const el = document.querySelector(`.reading-host .blk[data-block="${CSS.escape(bid)}"]`);
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walk.nextNode())) {
        const idx = node.textContent.indexOf('stopped');
        if (idx >= 0) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + 7);
          const sel = getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          document.dispatchEvent(new Event('selectionchange'));
          return true;
        }
      }
      return false;
    }, blockId);

    await p.evaluate(() => {
      const scroller = document.querySelector('.reading-host:not(.turning) > .page-run');
      if (scroller) scroller.scrollTop = 180;
    });
    await p.waitForTimeout(80);

    const base = await pickTarget();
    ok(base, `${label}: found visible target paragraph`);

    const checkOverlay = async (name, openFn, closeFn) => {
      const before = await measureBlock(base.block);
      await openFn();
      await p.waitForTimeout(160);
      const during = await measureBlock(base.block);
      const dxOpen = Math.abs(during.x - before.x);
      const dyOpen = Math.abs(during.y - before.y);
      const dhOpen = Math.abs(during.h - before.h);
      if (name === 'Type' && during.typeLayout === 'shifted') {
        // When the free margin is under 380 px but text and sheet fit side-by-side, Type shifts the page aside
        // as-is (zero reflow, same vertical height) so it covers no word, then restores it on close.
        ok(dyOpen <= 0.6 && dhOpen <= 0.6,
          `${label} [Type open shifted]: line height/vertical position moved dy=${(during.y - before.y).toFixed(1)} dh=${(during.h - before.h).toFixed(1)}`);
        if (during.sheetL != null) {
          ok(during.right <= during.sheetL + 1,
            `${label} [Type open shifted]: active text overlapped sheet (${during.right} > ${during.sheetL})`);
        }
      } else {
        ok(dxOpen <= 0.6 && dyOpen <= 0.6,
          `${label} [${name} open]: text shifted dx=${(during.x - before.x).toFixed(1)} dy=${(during.y - before.y).toFixed(1)} scroll=${before.scrollTop}->${during.scrollTop}`);
      }
      await closeFn();
      await p.waitForTimeout(160);
      const after = await measureBlock(base.block);
      const dxClose = Math.abs(after.x - before.x);
      const dyClose = Math.abs(after.y - before.y);
      ok(dxClose <= 0.6 && dyClose <= 0.6,
        `${label} [${name} close]: text shifted dx=${(after.x - before.x).toFixed(1)} dy=${(after.y - before.y).toFixed(1)} scroll=${before.scrollTop}->${after.scrollTop}`);
    };

    // 1. Ask
    await checkOverlay('Ask', async () => {
      ok(await selectWordInBlock(base.block), `${label}: selected word for Ask`);
      await p.keyboard.press('a');
      await p.waitForSelector('.dlg', { state: 'visible', timeout: 8000 });
    }, async () => {
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.dlg'), null, { timeout: 5000 });
      await p.evaluate(() => getSelection()?.removeAllRanges());
    });

    // 2. Contents
    await checkOverlay('Contents', async () => {
      await p.evaluate(() => {
        const btn = document.querySelector('.read-foot button[title^="Contents"]');
        if (btn && getComputedStyle(btn).display !== 'none') btn.click();
        else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true }));
      });
      await p.waitForFunction(() =>
        Boolean(document.querySelector('.page-panel:not([hidden])'))
        || (document.documentElement.dataset.railFolded !== 'true' && Boolean(document.querySelector('#rail-here .rh-list'))),
      null, { timeout: 5000 });
    }, async () => {
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.page-panel:not([hidden])'), null, { timeout: 5000 });
    });

    // 3. Find
    await checkOverlay('Find', async () => {
      await p.keyboard.press('Control+f');
      await p.waitForSelector('.page-panel:not([hidden]) input', { timeout: 5000 });
    }, async () => {
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.page-panel:not([hidden])'), null, { timeout: 5000 });
    });

    // 4. Type
    await checkOverlay('Type', async () => {
      await p.evaluate(() => document.querySelector('.read-foot button[title^="Type"]')?.click());
      await p.waitForSelector('.type-sheet:not([hidden])', { timeout: 5000 });
    }, async () => {
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.type-sheet:not([hidden])'), null, { timeout: 5000 });
    });

    // 5. Dictionary
    await checkOverlay('Dictionary', async () => {
      ok(await selectWordInBlock(base.block), `${label}: selected word for Dictionary`);
      await p.keyboard.press('w');
      await p.waitForSelector('.word-leaf:not([hidden])', { timeout: 8000 });
    }, async () => {
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.word-leaf:not([hidden])'), null, { timeout: 5000 });
      await p.evaluate(() => getSelection()?.removeAllRanges());
    });

    // 6. Notes
    await checkOverlay('Notes', async () => {
      ok(await selectWordInBlock(base.block), `${label}: selected word for Note`);
      await p.keyboard.press('n');
      await p.waitForSelector('.note .nt', { timeout: 5000 });
    }, async () => {
      await p.keyboard.press('Escape');
      await p.waitForTimeout(80);
      await p.evaluate(() => getSelection()?.removeAllRanges());
    });
  }

  await runner.check('Reader: opening/closing Ask, Contents, Find, Type, dictionary, notes moves text 0px (Proof night 1920x1080 type size 20)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const p = await ctx.newPage();
    p.setDefaultTimeout(20000);
    p.on('pageerror', (e) => errors.push(e.message));
    try {
      for (const [modeName, flow, keepBar] of [
        ['Proof scroll folded', 'scroll', false],
        ['Proof scroll bar-open', 'scroll', true],
        ['Proof pages folded', 'pages', false],
        ['Proof pages bar-open', 'pages', true],
      ]) {
        await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${readWorkId}`, { timeout: 45000 });
        await p.waitForSelector('.reading-host .blk');
        await p.evaluate(async ([fl, keep]) => {
          const prev = window.AX.store.get('type', {});
          window.AX.store.set('type', { ...prev, turned: fl === 'pages', size: 20 }, { immediate: true });
          window.AX.store.set('nav.keep.reader', keep, { immediate: true });
          await window.AX.store.settled();
        }, [flow, keepBar]);
        await p.reload({ waitUntil: 'load' });
        await p.waitForSelector('.reading-host .blk');
        await p.waitForFunction((keep) => keep
          ? document.documentElement.dataset.railFolded !== 'true'
          : document.documentElement.dataset.railFolded === 'true',
        keepBar, { timeout: 8000 });
        await measureReadingOverlays(p, modeName);
      }
    } finally {
      await ctx.close();
    }
  });

  await runner.check('Reader: overlays move text 0px in Mordant day 1280x800 and Legenda day 1280x800', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const p = await ctx.newPage();
    p.setDefaultTimeout(20000);
    p.on('pageerror', (e) => errors.push(e.message));
    try {
      for (const [theme, flow] of [['mordant', 'scroll'], ['mordant', 'pages'], ['legenda', 'scroll'], ['legenda', 'pages']]) {
        await p.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#reader/${readWorkId}`, { timeout: 45000 });
        await p.waitForSelector('.reading-host .blk');
        await p.evaluate(async (fl) => {
          const prev = window.AX.store.get('type', {});
          window.AX.store.set('type', { ...prev, turned: fl === 'pages' }, { immediate: true });
          window.AX.store.set('nav.keep.reader', false, { immediate: true });
          await window.AX.store.settled();
        }, flow);
        await p.reload({ waitUntil: 'load' });
        await p.waitForSelector('.reading-host .blk');
        await measureReadingOverlays(p, `${theme} ${flow}`);
      }
    } finally {
      await ctx.close();
    }
  });

  equal([...new Set(errors)], [], 'no page errors');
} catch (err) {
  console.log('FAIL ' + (err?.stack || err));
  process.exitCode = 1;
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  if (runner.finish()) process.exitCode = 1;
}
