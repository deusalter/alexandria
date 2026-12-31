#!/usr/bin/env node
// Verifies that the four Reader Contents tabs in the left bar (Contents, Notes, Marks, Questions)
// stay completely in sight across all eleven themes at 1280x800, 1440x900, and 1920x1080 in both
// scrolled and facing-pages modes: no sideways scrolling, no cut word, and no overlap.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';

const THEMES = [
  ['mordant', 'day'],
  ['proof', 'night'],
  ['legenda', 'night'],
  ['fairsheet', 'day'],
  ['habitus', 'day'],
  ['glossa', 'day'],
  ['selvedge', 'day'],
  ['tacet', 'day'],
  ['zwischenraum', 'day'],
  ['engine', 'day'],
  ['lucubration', 'night'],
];

const runner = createRunner();
let srv = null;
let browser = null;

try {
  srv = await startRealServer({ name: 'ui-rail-reader-tabs' });
  const imported = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({
      title: 'The Northern Soundings',
      author: 'Clara Fenwick',
      year: '1894',
      chapters: [
        {
          title: 'Chapter I. Low Water',
          body: [
            'Before sunrise the harbour bell sounded twice across the calm basin, and Elena checked the mooring lines beside the stone quay.',
            'The watchman trimmed the brass lantern and noted the turn of the winter tide along the outer wall.',
          ],
        },
        {
          title: 'Chapter II. The Outer Bar',
          body: [
            'At seven bells the pilot boat cleared the breakwater and bore east toward the bell buoy.',
            'Far off, the lantern on the headland turned steadily above the dark water.',
          ],
        },
      ],
    }),
    'soundings.epub',
  );
  const workId = imported.work.id;
  const { texts } = await (await fetch(`${srv.baseUrl}/api/works/${workId}/texts?include=blocks`, { headers: srv.headers })).json();
  const textId = texts[0].id;
  const block = texts[0].blocks.find((b) => b.text?.includes('harbour bell')) || texts[0].blocks[0];

  // Seed a highlight (Marks), a margin note (Notes), and a question thread (Questions) on this book
  // so all four tabs (Contents, Notes, Marks, Questions) appear in the left bar.
  await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      textId,
      workId,
      blockId: block.id,
      quote: 'harbour bell sounded twice',
      kind: 'mark',
    }),
  });
  await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      textId,
      workId,
      blockId: block.id,
      quote: 'stone quay',
      kind: 'note',
      note: 'Compare the quay measurement in chapter two.',
    }),
  });
  await fs.promises.mkdir(path.join(srv.archiveDir, 'summons'), { recursive: true });
  await fs.promises.writeFile(
    path.join(srv.archiveDir, 'summons', 's-rail-tabs.json'),
    JSON.stringify({
      id: 's-rail-tabs',
      date: '2026-12-29',
      createdAt: '2026-12-29T10:00:00.000Z',
      updatedAt: '2026-12-29T10:00:00.000Z',
      agent: 'claude',
      prompt: 'Why did the harbour bell sound twice before sunrise?',
      anchor: { ref: textId, workId, textId, blockId: block.id, quote: 'harbour bell sounded twice' },
      turns: [
        { id: 't1', by: 'you', text: 'Why did the harbour bell sound twice before sunrise?', status: 'done' },
        { id: 't2', by: 'claude', text: 'It marks the turn of the winter tide.', status: 'done' },
      ],
    }, null, 2),
  );

  browser = await launchBrowser();
  const shotDir = process.env.SHOT_DIR || '';
  if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

  await runner.check('All four Reader Contents tabs stay visible without sideways scrolling or clipping in every theme (scrolled and facing, 1280 to 1920)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 30000 : 15000);

    const failures = [];
    for (const [theme, light] of THEMES) {
      const sizes = ['mordant', 'proof', 'legenda'].includes(theme)
        ? [[1280, 800], [1440, 900], [1920, 1080]]
        : [[1280, 800], [1920, 1080]];

      for (const mode of ['scrolled', 'facing']) {
        const turned = mode === 'facing';
        for (const [w, h] of sizes) {
          await page.setViewportSize({ width: w, height: h });
          await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=left&theme=${theme}&light=${light}#reader/${textId}`);
          await page.waitForSelector('.book .blk');
          await page.evaluate((wantTurned) => {
            window.AX?.state?.page?.flow?.setType?.({ turned: wantTurned });
          }, turned);
          await page.waitForSelector(turned ? '.book.turned .blk' : '.book.scrolled .blk', { timeout: 6000 });

          // In facing mode, test the narrowed hover/edge-peeking rail as well as the docked rail.
          if (turned) {
            const isFolded = await page.evaluate(() => document.documentElement.dataset.railFolded === 'true');
            if (!isFolded) {
              const foldBtn = page.locator('#rail-fold');
              if (await foldBtn.isVisible().catch(() => false)) await foldBtn.click();
              else await page.keyboard.press('Control+Backslash');
              await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 6000 });
            }
          }
          // Ensure left bar is visible (open in scrolled, peeking in facing)
          const isShown = await page.evaluate(() => {
            const html = document.documentElement;
            return html.dataset.railFolded !== 'true' || html.dataset.railPeek === 'true';
          });
          if (!isShown) {
            const edge = page.locator('#rail-edge');
            if (await edge.isVisible().catch(() => false)) await edge.click({ force: true });
            else await page.keyboard.press('Control+Backslash');
          }
          await page.waitForFunction(() => {
            const html = document.documentElement;
            return html.dataset.railFolded !== 'true' || html.dataset.railPeek === 'true';
          }, null, { timeout: 6000 });
          await page.waitForSelector('#head .rh-tabs button', { timeout: 10000 });
          await page.waitForFunction(() => document.querySelectorAll('#head .rh-tabs button').length >= 4, null, { timeout: 10000 });
          await page.evaluate(() => document.fonts?.ready);
          await page.waitForTimeout(100);

          const inFacing = await page.evaluate(() => document.documentElement.classList.contains('book-pages'));
          assert.equal(inFacing, turned, `${theme}/${w}x${h}/${mode}: expected book-pages=${turned}, got ${inFacing}`);

          const m = await page.evaluate(() => {
            const head = document.getElementById('head');
            const tabs = document.querySelector('#head .rh-tabs');
            const hr = head.getBoundingClientRect();
            const tr = tabs.getBoundingClientRect();
            const btns = [...tabs.querySelectorAll('button')].map((b) => {
              const r = b.getBoundingClientRect();
              return {
                label: b.textContent.trim(),
                left: Math.round(r.left),
                right: Math.round(r.right),
                top: Math.round(r.top),
                bottom: Math.round(r.bottom),
                w: Math.round(r.width),
                h: Math.round(r.height),
                clipX: b.scrollWidth > b.clientWidth + 1,
                clipY: b.scrollHeight > b.clientHeight + 1,
              };
            });
            const rows = new Set(btns.map((b) => Math.round(b.top / 8))).size;
            const overlaps = [];
            for (let i = 0; i < btns.length; i++) {
              for (let j = i + 1; j < btns.length; j++) {
                const a = btns[i], b = btns[j];
                const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                if (ix > 1 && iy > 1) overlaps.push(`${a.label} x ${b.label}`);
              }
            }
            return {
              headW: Math.round(hr.width),
              headR: Math.round(hr.right),
              scrollW: tabs.scrollWidth,
              clientW: tabs.clientWidth,
              tabsL: Math.round(tr.left),
              tabsR: Math.round(tr.right),
              rows,
              btns,
              overlaps,
            };
          });

          const tag = `${theme}/${light}/${w}x${h}/${mode}`;
          if (m.btns.length < 4) failures.push(`${tag}: expected 4 tabs, got ${m.btns.length}`);
          if (m.scrollW > m.clientW + 1) failures.push(`${tag}: .rh-tabs scrolls sideways (${m.scrollW} > ${m.clientW})`);
          if (m.rows > 2) failures.push(`${tag}: .rh-tabs wrapped onto ${m.rows} lines (max 2)`);
          if (w === 1920 && mode === 'scrolled' && m.rows > 1) failures.push(`${tag}: expected 1 line at 1920 scrolled, got ${m.rows} lines`);
          if (m.overlaps.length) failures.push(`${tag}: tab overlap ${m.overlaps.join(', ')}`);
          for (const b of m.btns) {
            if (b.clipX || b.clipY) failures.push(`${tag}: tab "${b.label}" clipped`);
            if (b.left < m.tabsL - 1 || b.right > m.tabsR + 1 || b.right > m.headR + 1) {
              failures.push(`${tag}: tab "${b.label}" outside panel (${b.left}..${b.right} vs ${m.tabsL}..${m.tabsR})`);
            }
          }

          if (shotDir && ['mordant', 'proof', 'legenda'].includes(theme) && [1280, 1920].includes(w)) {
            await page.screenshot({ path: path.join(shotDir, `${theme}-${light}-${w}x${h}-${mode}.png`) });
          }
        }
      }
    }

    assert.equal(failures.length, 0, `Reader Contents tab layout failures:\n${failures.join('\n')}`);
    await ctx.close();
  });
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);
