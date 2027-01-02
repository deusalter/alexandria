#!/usr/bin/env node
// Rule: a bar that floats (peeks) over a folded page changes NOTHING on that page:
// nothing hides, moves, resizes, or is drawn again. What a page hands over to the bar
// (shelves, order, search, chapters, notes list, settings nav, studio tools, graph links)
// it hands over ONLY when the bar is docked.
// Compares the exact pixels to the right of the floating bar before and during a peek across
// Library, Reader scroll, Reader facing, Studio dashboard, Studio writing, Notes, Graph,
// Your reading, and Settings (Proof night, 1920x1080).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-peek-still-'));
await generateSyntheticArchive({ archiveDir: archive, books: 4, chapters: 4, notes: 4, manuscripts: 1, memories: 2, seed: 83, force: true });

const msId = 'ms-still-check';
const msDir = path.join(archive, 'manuscripts', msId);
fs.mkdirSync(msDir, { recursive: true });
fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
  id: msId,
  title: 'The Saltings Survey',
  kind: 'novel',
  chapters: [
    { n: 1, title: 'Low Water at the Mole', file: '01.md', plan: 'Open on the tide gauge.' },
    { n: 2, title: 'The Beacon Ledger', file: '02.md' },
  ],
}, null, 2));
fs.writeFileSync(path.join(msDir, '01.md'), '# Low Water at the Mole\n\nThe tide fell past the granite steps before noon.\n');
fs.writeFileSync(path.join(msDir, '02.md'), '# The Beacon Ledger\n\nA steady lamp burned over the harbour bar.\n');

const notesDir = path.join(archive, 'memory', 'notes', 'Fieldwork');
fs.mkdirSync(notesDir, { recursive: true });
fs.writeFileSync(path.join(notesDir, 'Tide Tables.md'), '# Tide Tables\n\nHigh water at 06:14 on the spring ebb.\n');

/** Minimal PNG pixel decoder (8-bit RGBA/RGB) so any diff reports exact pixel count & bounding box. */
function decodePng(buf) {
  let pos = 8;
  let width = 0, height = 0, colorType = 6;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const ft = raw[y * (stride + 1)];
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[srcOff + x];
      const a = x >= bpp ? out[dstOff + x - bpp] : 0;
      const b = y > 0 ? out[dstOff - stride + x] : 0;
      const c = y > 0 && x >= bpp ? out[dstOff - stride + x - bpp] : 0;
      let r = v;
      if (ft === 1) r = (v + a) & 255;
      else if (ft === 2) r = (v + b) & 255;
      else if (ft === 3) r = (v + ((a + b) >> 1)) & 255;
      else if (ft === 4) r = (v + paeth(a, b, c)) & 255;
      out[dstOff + x] = r;
    }
  }
  return { width, height, bpp, data: out };
}

function diffPng(aBuf, bBuf, clipX) {
  if (Buffer.compare(aBuf, bBuf) === 0) return { changed: 0 };
  const a = decodePng(aBuf);
  const b = decodePng(bBuf);
  if (a.width !== b.width || a.height !== b.height || a.bpp !== b.bpp) {
    return { changed: -1, reason: `size mismatch ${a.width}x${a.height} vs ${b.width}x${b.height}` };
  }
  let changed = 0;
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const o = (y * a.width + x) * a.bpp;
      let diff = false;
      for (let k = 0; k < a.bpp; k++) {
        if (Math.abs(a.data[o + k] - b.data[o + k]) > 1) { diff = true; break; }
      }
      if (diff) {
        changed++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return {
    changed,
    box: changed ? { x0: clipX + minX, y0: minY, x1: clipX + maxX, y1: maxY } : null,
  };
}

const srv = await startRealServer({ archiveDir: archive, keepArchive: true });
const browser = await launchBrowser();
const errors = [];

try {
  const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json();
  const work = corpus.works[0];
  const texts = (await (await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work.id)}/texts`, { headers: srv.headers })).json()).texts;
  const ch1 = texts[0].id;
  const notePath = 'Fieldwork/Tide Tables.md';

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  await page.evaluate(async ([r, s, n]) => {
    const st = window.AX.store;
    st.set('nav', 'left', { immediate: true });
    st.set('nav.keep.reader', false, { immediate: true });
    st.set('nav.keep.writing', false, { immediate: true });
    st.set('last.reader', r, { immediate: true });
    st.set('last.studio', s, { immediate: true });
    st.set('last.notes', n, { immediate: true });
    await st.settled();
  }, [ch1, `${msId}/01`, notePath]);
  if (await page.evaluate(() => document.documentElement.dataset.railFolded !== 'true')) {
    await page.locator('#rail-fold').click();
  }
  await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });

  const PLACES = [
    {
      name: 'Library',
      go: async () => {
        await page.evaluate(() => window.AX.go('#library'));
        await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
        await page.waitForSelector('.page.library .lib-lead .lib-find', { timeout: 10000 });
      },
    },
    {
      name: 'Reader scroll',
      go: async () => {
        await page.evaluate(async (id) => {
          const s = window.AX.store;
          s.set('type', { ...(s.get('type', {}) || {}), turned: false }, { immediate: true });
          await s.settled();
          window.AX.go(`#reader/${id}`);
        }, ch1);
        await page.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
        await page.waitForSelector('.read-foot .read-year, .read-foot .read-time', { timeout: 8000 }).catch(() => {});
        await page.waitForFunction(() => !/~\d/.test(document.querySelector('.read-foot .read-place')?.textContent || ''), null, { timeout: 6000 }).catch(() => {});
      },
    },
    {
      name: 'Reader facing',
      go: async () => {
        if (!await page.locator('.book.turned').count()) {
          if (await page.locator('.read-foot button:text-is("Pages")').count()) {
            await page.locator('.read-foot button:text-is("Pages")').click();
          } else {
            await page.evaluate(async (id) => {
              const s = window.AX.store;
              s.set('type', { ...(s.get('type', {}) || {}), turned: true }, { immediate: true });
              await s.settled();
              window.AX.go(`#reader/${id}`);
            }, ch1);
          }
        }
        await page.waitForSelector('.book.turned .blk', { timeout: 15000 });
        await page.waitForSelector('.read-foot .read-year, .read-foot .read-time', { timeout: 8000 }).catch(() => {});
        await page.waitForFunction(() => !/~\d/.test(document.querySelector('.read-foot .read-place')?.textContent || ''), null, { timeout: 6000 }).catch(() => {});
        // Wait for facing-pages settleAway(1100) to settle before snapping the baseline screenshot
        await page.waitForSelector('.reading-host.away', { timeout: 3000 }).catch(() => {});
      },
    },
    {
      name: 'Studio dashboard',
      go: async () => {
        await page.evaluate((id) => window.AX.go(`#studio/${id}/home`), msId);
        await page.waitForSelector('.page.studio-table .tb-title-text', { timeout: 15000 });
      },
    },
    {
      name: 'Studio writing',
      go: async () => {
        await page.evaluate((id) => window.AX.go(`#studio/${id}/01`), msId);
        await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
        // Blur editor caret so a blinking caret never triggers a false pixel diff
        await page.evaluate(() => { document.activeElement?.blur?.(); document.body.classList.remove('writing', 'quiet', 'chrome-quiet'); });
      },
    },
    {
      name: 'Notes',
      go: async () => {
        await page.evaluate((p) => window.AX.go('#human-memory/n/' + p.split('/').map(encodeURIComponent).join('/')), notePath);
        await page.waitForSelector('#main .nts > .nt-col .nc-top', { timeout: 15000 });
        await page.waitForSelector('#main .nts .sheet', { timeout: 15000 });
      },
    },
    {
      name: 'Graph',
      go: async () => {
        await page.evaluate(() => window.AX.go('#graph'));
        await page.waitForSelector('.page.graph .gfoot', { timeout: 15000 });
        await page.waitForTimeout(350);
      },
      // Graph canvas has continuous animation; verify 0 pixel diff in the foot bar and 0 DOM changes across the page.
      footOnly: true,
    },
    {
      name: 'Your reading',
      go: async () => {
        await page.evaluate(() => window.AX.go('#your-reading'));
        await page.waitForSelector('.cd-page .cd-head h1', { timeout: 15000 });
        await page.waitForTimeout(350);
      },
      // Candles on a table animate their flame; check the header + upper area and verify 0 DOM shifts.
      headOnly: true,
    },
    {
      name: 'Settings',
      go: async () => {
        await page.evaluate(() => window.AX.go('#settings/look'));
        await page.waitForSelector('.page.settings .set-nav', { timeout: 15000 });
      },
    },
  ];

  const shotsDir = process.env.PEEK_STILL_SHOTS || '';

  for (const pl of PLACES) {
    await runner.check(`${pl.name}: floating bar changes 0 pixels to the right of the bar`, async () => {
      await pl.go();
      await page.mouse.move(1910, 10);
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek, null, { timeout: 4000 });
      await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
      await page.waitForTimeout(120);

      // Measure expected peek width first (clear of #head + its drop-shadow blur radius)
      const headW = await page.evaluate(() => Math.ceil(document.getElementById('head').getBoundingClientRect().width));
      const clipX = headW + 72;
      const clip = pl.footOnly
        ? { x: clipX, y: 1000, width: 1920 - clipX, height: 80 }
        : pl.headOnly
          ? { x: clipX, y: 0, width: 1920 - clipX, height: 140 }
          : { x: clipX, y: 0, width: 1920 - clipX, height: 1080 };

      const beforeBuf = await page.screenshot({ clip, animations: 'disabled' });
      const beforeDom = await page.evaluate((minX) => {
        return [...document.querySelectorAll('#main h1, #main h2, #main button, #main a, #main input, #main .nt-col, #main .set-nav, #main .lib-lead')]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.right > minX && getComputedStyle(el).display !== 'none';
          })
          .map((el) => {
            const r = el.getBoundingClientRect();
            return `${el.tagName}.${el.className}:${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
          });
      }, clipX);

      // Float the bar via real pointer rest at the left edge
      await page.mouse.move(3, 420, { steps: 8 });
      await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1, null, { timeout: 3000 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

      const duringHeadR = await page.evaluate(() => Math.ceil(document.getElementById('head').getBoundingClientRect().right));
      assert.ok(duringHeadR + 50 <= clipX, `floating bar right (${duringHeadR}) exceeded clipX (${clipX})`);

      const duringBuf = await page.screenshot({ clip, animations: 'disabled' });
      const duringDom = await page.evaluate((minX) => {
        return [...document.querySelectorAll('#main h1, #main h2, #main button, #main a, #main input, #main .nt-col, #main .set-nav, #main .lib-lead')]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.right > minX && getComputedStyle(el).display !== 'none';
          })
          .map((el) => {
            const r = el.getBoundingClientRect();
            return `${el.tagName}.${el.className}:${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
          });
      }, clipX);

      if (shotsDir && (pl.name === 'Library' || pl.name === 'Notes' || pl.name === 'Studio dashboard')) {
        fs.mkdirSync(shotsDir, { recursive: true });
        const slug = pl.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        await page.screenshot({ path: path.join(shotsDir, `proof-night-1920-peek-${slug}.png`) });
      }

      // Move pointer away and confirm bar leaves
      await page.mouse.move(1910, 10, { steps: 8 });
      await page.waitForFunction(() => !document.documentElement.dataset.railPeek, null, { timeout: 3000 });

      assert.deepEqual(duringDom, beforeDom, `${pl.name}: DOM boxes to the right of floating bar must not change`);
      const d = diffPng(beforeBuf, duringBuf, clipX);
      assert.equal(d.changed, 0, `${pl.name}: pixels to the right of floating bar changed (${JSON.stringify(d)})`);
    });
  }

  await ctx.close();
  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
  fs.rmSync(archive, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
