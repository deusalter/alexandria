#!/usr/bin/env node
// Captures required stills and runs multi-theme / day-night / viewport checks on the real app.
// Stills saved to app/tests/stills/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRealServer, launchBrowser, authenticateContext, createRunner, REPO_ROOT } from './ui-harness.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const STILLS_DIR = path.join(__dir, 'stills');
fs.mkdirSync(STILLS_DIR, { recursive: true });

const DEV_ARCHIVE = path.join(REPO_ROOT, 'app', 'dev-archive');
const runner = createRunner();

let emptySrv = null;
let realSrv = null;
let browser = null;

try {
  // 1. Empty archive server for empty-state still
  emptySrv = await startRealServer();
  // 2. Real populated server on a copy or temp archive seeded from dev-archive?
  // Wait: let's copy dev-archive into a temp dir so we never pollute dev-archive with test notes/manuscripts,
  // OR wait: copying 10 books is ~15MB and takes <0.5s! That keeps dev-archive clean and gives us all 10 real books!
  const tempRealArchive = path.join(STILLS_DIR, '_tmp-real-archive');
  fs.rmSync(tempRealArchive, { recursive: true, force: true });
  if (fs.existsSync(DEV_ARCHIVE)) {
    fs.cpSync(DEV_ARCHIVE, tempRealArchive, { recursive: true });
  } else {
    fs.mkdirSync(tempRealArchive, { recursive: true });
  }
  realSrv = await startRealServer({ archiveDir: tempRealArchive, keepArchive: true });

  browser = await launchBrowser();

  // ---- Still 5: Empty state (mordant day 1280x800) ----
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, emptySrv);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    await runner.check('capture empty-state.png (mordant day 1280x800)', async () => {
      await page.goto(`${emptySrv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
      await page.waitForSelector('.live-lib-empty', { timeout: 6000 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(STILLS_DIR, 'empty-state.png') });
      if (errs.length) throw new Error(errs.join(' | '));
    });
    await ctx.close();
  }

  // ---- Prepare real content in tempRealArchive: a saved note, a Studio chapter, and a real agent summon ----
  const health = await (await fetch(`${realSrv.baseUrl}/api/health`, { headers: realSrv.headers })).json();
  console.log('INFO real archive counts:', JSON.stringify(health.counts));

  // Create a manuscript & chapter for Studio still
  const msRes = await (await fetch(`${realSrv.baseUrl}/api/manuscripts`, {
    method: 'POST',
    headers: { ...realSrv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Soundings in the Fog', kind: 'novel' }),
  })).json();
  const msId = msRes.manuscript.id;
  await fetch(`${realSrv.baseUrl}/api/manuscripts/${msId}/chapters/1`, {
    method: 'PUT',
    headers: { ...realSrv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'The Benchmark at Low Water',
      text: 'The iron bolt had been driven into the granite sill in 1857, four feet above the mean spring tide. Every chart of the Firth began from that inch of rust.\n\nIn the winter months the salt spray crusted the numerals until only the horizontal line remained clear.',
    }),
  });

  // ---- Main stills on real archive (1280x800 mordant day) ----
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, realSrv);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));

    // Still 1: Library on real books
    await runner.check('capture library-real.png (mordant day 1280x800)', async () => {
      await page.goto(`${realSrv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
      await page.waitForSelector('.lib-detail .ld-title', { timeout: 8000 });
      await page.waitForTimeout(700);
      await page.screenshot({ path: path.join(STILLS_DIR, 'library-real.png') });
      if (errs.length) throw new Error(errs.join(' | '));
    });

    // Open a real chapter (Moby-Dick or first book), add a real saved note via UI, capture Still 2
    let targetTextId = null;
    await runner.check('capture reader-note.png (real chapter with saved note)', async () => {
      targetTextId = await page.evaluate(() => {
        const A = window.ALEXANDRIA;
        const t = A.texts.find(x => x.workId === 'w-moby-dick' && (x.blocks || []).length >= 4) || A.texts.find(x => (x.blocks || []).length >= 3) || A.texts[0];
        return t ? t.id : null;
      });
      if (!targetTextId) throw new Error('No chapter text found in archive');
      await page.goto(`${realSrv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${targetTextId}`, { waitUntil: 'load' });
      await page.waitForSelector('.page.reader p.blk', { timeout: 8000 });
      // Select first ~5 words in the first non-trivial paragraph
      await page.evaluate(() => {
        const ps = [...document.querySelectorAll('.page.reader .column p.blk')].filter(p => p.textContent.trim().length > 40);
        const blk = ps[0];
        const w = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT, {
          acceptNode(n) { return n.parentElement?.closest('.pn') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT; },
        });
        const node = w.nextNode();
        const txt = node.data;
        const end = Math.min(txt.length, Math.max(20, txt.indexOf(' ', 28)));
        const r = document.createRange();
        r.setStart(node, 0);
        r.setEnd(node, end > 0 ? end : Math.min(28, txt.length));
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
        document.dispatchEvent(new Event('selectionchange'));
      });
      await page.waitForFunction(() => performance.now() > 800);
      await page.keyboard.press('n');
      await page.waitForSelector('.note.writing textarea.note-input', { timeout: 5000 });
      await page.locator('.note.writing textarea.note-input').fill('Notice how the opening sentence fixes the observer before naming the sea.');
      await page.locator('.note.writing textarea.note-input').press('Enter');
      await page.waitForSelector('.margin.right .note:not(.writing) .nt', { timeout: 6000 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(STILLS_DIR, 'reader-note.png') });
      if (errs.length) throw new Error(errs.join(' | '));
    });

    // Still 3: Studio with typed text and quiet Saved mark
    await runner.check('capture studio-saved.png (Studio with typed text and Saved mark)', async () => {
      await page.goto(`${realSrv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#studio/${msId}/01`, { waitUntil: 'load' });
      await page.waitForSelector('textarea.live-editor', { timeout: 8000 });
      const ed = page.locator('textarea.live-editor');
      await ed.click();
      await page.keyboard.press('End');
      await page.keyboard.type('\n\nHe checked the ledger twice before closing the shutter.', { delay: 10 });
      await page.waitForFunction(() => /Saved/i.test(document.querySelector('.studio-foot .live-save-mark')?.textContent || ''), { timeout: 6000 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(STILLS_DIR, 'studio-saved.png') });
      if (errs.length) throw new Error(errs.join(' | '));
    });

    // Still 4: Real agent reply in place in Reader left margin
    await runner.check('capture summon-reply.png (real agent reply in place)', async () => {
      const agents = await (await fetch(`${realSrv.baseUrl}/api/agents`, { headers: realSrv.headers })).json();
      const installed = Array.isArray(agents) && agents.find(a => a.installed);
      if (!installed) throw new Error('No installed agent CLI found in /api/agents');
      await page.goto(`${realSrv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${targetTextId}`, { waitUntil: 'load' });
      await page.waitForSelector('.page.reader p.blk', { timeout: 8000 });
      await page.locator('#ask').click();
      await page.waitForSelector('.summon.composer .ask-agents button:not([disabled])', { timeout: 8000 });
      await page.locator(`.summon.composer .ask-agents button[data-agent="${installed.id}"]`).click();
      await page.locator('.summon.composer .ask-input').fill(`@${installed.id} In two brief sentences, what is this opening passage doing?`);
      await page.locator('.summon.composer .ask-input').press('Enter');
      await page.waitForSelector('.margin.left .summon.answer', { timeout: 8000 });
      await page.waitForFunction(() => {
        const who = document.querySelector('.margin.left .summon.answer .who')?.textContent || '';
        return /answered/i.test(who);
      }, { timeout: 90000 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(STILLS_DIR, 'summon-reply.png') });
      if (errs.length) throw new Error(errs.join(' | '));
    });

    await ctx.close();
  }

  // ---- Theme & viewport matrix: mordant, tacet, zwischenraum, proof x day/night x 1280x800 & 1024x720 ----
  const themes = ['mordant', 'tacet', 'zwischenraum', 'proof'];
  const lights = ['day', 'night'];
  const sizes = [[1280, 800], [1024, 720]];

  for (const theme of themes) {
    for (const light of lights) {
      for (const [w, h] of sizes) {
        await runner.check(`matrix ${theme} ${light} ${w}x${h} (Library, Reader, Studio)`, async () => {
          const ctx = await browser.newContext({ viewport: { width: w, height: h } });
          await authenticateContext(ctx, realSrv);
          const page = await ctx.newPage();
          const errs = [];
          page.on('pageerror', e => errs.push(e.message));
          try {
            // Library
            await page.goto(`${realSrv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#library`, { waitUntil: 'load' });
            await page.waitForSelector('.lib-detail .ld-title', { timeout: 8000 });
            await page.waitForTimeout(350);
            if (w === 1280 && light === 'day' || (theme === 'mordant' && light === 'night' && w === 1280) || (theme === 'zwischenraum' && light === 'night' && w === 1024) || (theme === 'tacet' && light === 'day' && w === 1024) || (theme === 'proof' && light === 'night' && w === 1280)) {
              await page.screenshot({ path: path.join(STILLS_DIR, `matrix-${theme}-${light}-${w}x${h}-library.png`) });
            }
            // Reader
            await page.goto(`${realSrv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#reader`, { waitUntil: 'load' });
            await page.waitForSelector('.page.reader .blk', { timeout: 8000 });
            await page.waitForTimeout(350);
            if ((theme === 'tacet' && light === 'night' && w === 1280) || (theme === 'zwischenraum' && light === 'day' && w === 1280) || (theme === 'proof' && light === 'day' && w === 1024)) {
              await page.screenshot({ path: path.join(STILLS_DIR, `matrix-${theme}-${light}-${w}x${h}-reader.png`) });
            }
            // Studio
            await page.goto(`${realSrv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#studio/${msId}/01`, { waitUntil: 'load' });
            await page.waitForSelector('textarea.live-editor', { timeout: 8000 });
            await page.waitForTimeout(300);
            if ((theme === 'zwischenraum' && light === 'night' && w === 1280) || (theme === 'proof' && light === 'night' && w === 1024)) {
              await page.screenshot({ path: path.join(STILLS_DIR, `matrix-${theme}-${light}-${w}x${h}-studio.png`) });
            }
            if (errs.length) throw new Error(errs.join(' | '));
          } finally {
            await ctx.close();
          }
        });
      }
    }
  }
} finally {
  if (browser) await browser.close();
  if (emptySrv) await emptySrv.stop(true);
  if (realSrv) await realSrv.stop(true);
  fs.rmSync(path.join(STILLS_DIR, '_tmp-real-archive'), { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
