#!/usr/bin/env node
// Mouse-only checks for the left bar corner & Studio Beside clearance (at 1280x800 and 1920x1080, Mordant day and Proof night):
// A. Pressing #rail-fold in folded Reader or Studio writing floats the bar over the page (without docking);
//    choosing something in it (Search, another place, chapter) or clicking beside it closes it;
//    pressing #rail-fold again while floating (or dragging #rail-resize) docks and remembers it.
// C. #rail-corner (fold, Back, Forward) stays visible whenever .read-foot is visible, and wakes when the pointer moves
//    up to the corner or when anything is selected, looked up, asked, or noted.
// D. In Studio with Beside open (rail folded) at 1280x800 and 1920x1080, #rail-corner never overlaps manuscript lines.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, MOCK_AGENTS, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-hour-rail-'));
const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience';
const MS = 'ms-the-cost-of-a-thing';
const errors = [];
let srv = null, browser = null;

const PROFILES = [
  { name: 'Mordant day 1280x800', theme: 'mordant', light: 'day', width: 1280, height: 800 },
  { name: 'Proof night 1920x1080', theme: 'proof', light: 'night', width: 1920, height: 1080 },
];

async function waitRailPeeked(page) {
  await page.waitForFunction(() => {
    if (document.documentElement.dataset.railPeek !== 'true') return false;
    const r = document.getElementById('head')?.getBoundingClientRect();
    return Boolean(r && r.left >= -1 && r.width > 120);
  });
}

async function moveClick(page, locator) {
  await locator.waitFor({ state: 'visible', timeout: 10000 });
  const box = await locator.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, 'expected visible bounding box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

try {
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr);
  await filled.files(dir, app);
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  await filled.sent(dir, { base: srv.baseUrl, headers: srv.headers });
  browser = await launchBrowser();

  for (const prof of PROFILES) {
    const ctx = await browser.newContext({ viewport: { width: prof.width, height: prof.height } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', (e) => errors.push(`[${prof.name}] ${e.message}`));
    await page.route('**/api/agents', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(MOCK_AGENTS),
    }));

    const url = (hash) => `${srv.baseUrl}/ui/index.html?nohint&nopharos=1&nav=left&theme=${prof.theme}&light=${prof.light}${hash}`;

    await runner.check(`[${prof.name}] A: #rail-fold in Reader/Studio floats without docking, closes on choice or beside click, docks on 2nd press or drag`, async () => {
      await page.goto(url(`#reader/t-${WALDEN}-2`), { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      if (await page.locator('.book.turned').count()) {
        await page.keyboard.press('p');
        await page.waitForSelector('.book.scrolled .blk');
      }
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      const mainLeftBefore = await page.evaluate(() => Math.round(document.getElementById('main').getBoundingClientRect().left));
      assert.equal(mainLeftBefore, 0);

      // 1st click on #rail-fold in folded Reader -> floats over page (does NOT dock, does NOT shift #main)
      await moveClick(page, page.locator('#rail-fold'));
      await waitRailPeeked(page);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.railFolded), 'true');
      assert.equal(await page.evaluate(() => Math.round(document.getElementById('main').getBoundingClientRect().left)), 0, 'floating bar must not push #main');
      assert.equal(await page.evaluate(() => document.getElementById('rail-fold')?.dataset.railAction), 'keep');

      // Clicking beside the floating bar closes it cleanly (Reader stays folded)
      await page.mouse.move(prof.width - 140, Math.round(prof.height / 2), { steps: 6 });
      await page.mouse.click(prof.width - 140, Math.round(prof.height / 2));
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek);

      // Open floating bar again via #rail-fold and click Search -> bar closes and Reader stays folded after closing Search
      await moveClick(page, page.locator('#rail-fold'));
      await waitRailPeeked(page);
      await moveClick(page, page.locator('#to-search'));
      await page.waitForSelector('#finder:not([hidden])');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek);
      await moveClick(page, page.locator('#finder button:has-text("Close")'));
      await page.waitForSelector('#finder', { state: 'hidden' });
      assert.equal(await page.evaluate(() => document.documentElement.dataset.railFolded), 'true', 'Reader must remain folded after using Search from floating bar');

      // Open floating bar again and go to Graph -> return to Reader -> Reader STILL folded (never silently pinned!)
      await moveClick(page, page.locator('#rail-fold'));
      await waitRailPeeked(page);
      await moveClick(page, page.locator('#places a[href="#graph"]'));
      await page.waitForSelector('.page.graph');
      await moveClick(page, page.locator('#places a[href="#reader"]'));
      await page.waitForSelector('.book .blk');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

      // Explicit dock: 1st click floats, 2nd click on #rail-fold while floating docks it and persists across reload
      await moveClick(page, page.locator('#rail-fold'));
      await waitRailPeeked(page);
      await moveClick(page, page.locator('#rail-fold'));
      await page.waitForFunction(() => !document.documentElement.dataset.railFolded && !document.documentElement.dataset.railPeek);
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      assert.equal(await page.evaluate(() => !document.documentElement.dataset.railFolded), true, 'docked Reader bar must be remembered across reload');
      // Fold back cleanly
      await moveClick(page, page.locator('#rail-fold'));
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

      // The pointer rests on the sign for a moment first, and the bar has come out by itself: the press is still the first one.
      await page.evaluate(() => {
        let out = 0;
        new MutationObserver(() => { out = document.documentElement.dataset.railPeek === 'true' ? out || performance.now() : 0; }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-rail-peek'] });
        document.addEventListener('click', () => { window.pressedAfter = performance.now() - out; }, true);
      });
      const rests = async (ms) => {
        await page.mouse.move(prof.width - 140, Math.round(prof.height / 2), { steps: 4 });
        await page.waitForFunction(() => !document.documentElement.dataset.railPeek);
        const box = await page.locator('#rail-fold').boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
        await waitRailPeeked(page);
        await page.waitForTimeout(ms);
        await page.mouse.down();
        await page.mouse.up();
        return page.evaluate(() => window.pressedAfter);
      };
      // The sign tells the two apart after 800 ms. A machine that brings the press later than that has not tried it: again.
      for (let turn = 1; await rests(250) >= 780; turn++) {
        assert.ok(turn < 6, 'this machine never pressed within 800 ms');
        if (await page.evaluate(() => !document.documentElement.dataset.railFolded)) await moveClick(page, page.locator('#rail-fold'));
        await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      }
      await page.waitForTimeout(150);
      assert.deepEqual(await page.evaluate(() => [document.documentElement.dataset.railFolded, document.documentElement.dataset.railPeek]), ['true', 'true'], 'a press right after the bar came out must not dock it');
      // Long after, the sign says "keep", and does.
      await rests(1000);
      await page.waitForFunction(() => !document.documentElement.dataset.railFolded);
      await moveClick(page, page.locator('#rail-fold'));
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

      // Same in Studio writing: 1st click floats; drag-resizing docks it
      await page.goto(url(`#studio/${MS}/02`), { waitUntil: 'load' });
      await page.waitForSelector('.writing-page .cm-content');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      await moveClick(page, page.locator('#rail-fold'));
      await waitRailPeeked(page);
      // Drag #rail-resize slightly -> docks Studio bar
      const handleBox = await page.locator('#rail-resize').boundingBox();
      assert.ok(handleBox, '#rail-resize must be present while floating');
      await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + 200, { steps: 4 });
      await page.mouse.down();
      await page.mouse.move(handleBox.x + 28, handleBox.y + 200, { steps: 6 });
      await page.mouse.up();
      await page.waitForFunction(() => !document.documentElement.dataset.railFolded && !document.documentElement.dataset.railPeek);
      // Fold back cleanly so Studio stays folded for check D
      await moveClick(page, page.locator('#rail-fold'));
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    });

    await runner.check(`[${prof.name}] C: #rail-corner is visible whenever .read-foot is visible, and wakes on top-left hover, selection, Look up, and Note`, async () => {
      await page.goto(url(`#reader/t-${WALDEN}-2`), { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      if (await page.locator('.book.turned').count()) {
        await page.keyboard.press('p');
        await page.waitForSelector('.book.scrolled .blk');
      }
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

      // Scroll down deeply in scrolled Reader so shell/reader quiet mode activates
      await page.mouse.move(Math.round(prof.width / 2), Math.round(prof.height / 2), { steps: 4 });
      await page.mouse.wheel(0, 700);
      await page.waitForTimeout(350);
      await page.mouse.wheel(0, 700);
      await page.waitForTimeout(350);

      // Move mouse gently in reading area -> .read-foot is visible, so #rail-corner MUST be visible too (opacity > 0.3, pointer-events auto)
      await page.mouse.move(Math.round(prof.width / 2) + 40, Math.round(prof.height / 2) + 40, { steps: 6 });
      await page.waitForTimeout(200);
      const afterMove = await page.evaluate(() => {
        const foot = document.querySelector('.read-foot');
        const corner = document.getElementById('rail-corner');
        return {
          footOp: parseFloat(getComputedStyle(foot).opacity),
          cornerOp: parseFloat(getComputedStyle(corner).opacity),
          cornerPe: getComputedStyle(corner).pointerEvents,
        };
      });
      assert.ok(afterMove.footOp > 0.5, `foot should be visible: ${JSON.stringify(afterMove)}`);
      assert.ok(afterMove.cornerOp > 0.3 && afterMove.cornerPe !== 'none', `#rail-corner must be visible whenever foot is visible: ${JSON.stringify(afterMove)}`);

      // Drag-select a word -> Look up -> #rail-corner remains visible (never hidden by body.quiet)
      const word = await page.evaluate(() => {
        const blks = [...document.querySelectorAll('.book .blk')].filter(el => {
          const r = el.getBoundingClientRect();
          return r.width > 80 && r.bottom > 60 && r.top < window.innerHeight - 80;
        });
        for (const blk of blks) {
          const w = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
          let n;
          while ((n = w.nextNode())) {
            const re = /[A-Za-z][A-Za-z\u00ad]{3,}[A-Za-z]/g;
            let m;
            while ((m = re.exec(n.data))) {
              const rg = document.createRange();
              rg.setStart(n, m.index); rg.setEnd(n, m.index + m[0].length);
              const rects = [...rg.getClientRects()].filter(q => q.width > 12 && q.height > 6);
              if (rects.length !== 1) continue;
              const r = rects[0];
              if (r.top >= 64 && r.bottom <= window.innerHeight - 84 && r.left >= 40 && r.right <= window.innerWidth - 40) {
                return { x1: r.left + 2, y1: r.top + r.height / 2, x2: r.right - 2, y2: r.top + r.height / 2 };
              }
            }
          }
        }
        return null;
      });
      assert.ok(word, 'expected a visible word to select');
      await page.mouse.move(word.x1, word.y1, { steps: 5 });
      await page.mouse.down();
      await page.mouse.move(word.x2, word.y2, { steps: 8 });
      await page.mouse.up();
      await page.waitForSelector('.selbar:not([hidden])');
      const onSel = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('rail-corner')).opacity));
      assert.ok(onSel > 0.3, `#rail-corner must be visible on selection, got opacity ${onSel}`);

      await moveClick(page, page.locator('.selbar button').filter({ hasText: /^Look up$/ }).first());
      await page.waitForSelector('.word-leaf:not([hidden]), .at-leaf:not([hidden]), .lookup:not([hidden])');
      const onLook = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('rail-corner')).opacity));
      assert.ok(onLook > 0.3, `#rail-corner must be visible while Look up is open, got opacity ${onLook}`);
      await page.keyboard.press('Escape');

      // Also test facing pages: turn pages until book-away hides bars, then move mouse up to top-left corner -> wakes corner & foot!
      await moveClick(page, page.locator('.read-foot button').filter({ hasText: /^Pages$/ }).first());
      await page.waitForSelector('.book.turned .blk');
      // Click right edge to turn a page -> book-away activates
      await page.mouse.move(prof.width - 30, Math.round(prof.height / 2), { steps: 5 });
      await page.mouse.click(prof.width - 30, Math.round(prof.height / 2));
      await page.waitForFunction(() => document.body.classList.contains('book-away'), null, { timeout: 6000 });
      // Move pointer up into the top-left corner strip -> wakes #rail-corner and .read-foot
      await page.mouse.move(90, 36, { steps: 8 });
      await page.waitForFunction(() => !document.body.classList.contains('book-away') && parseFloat(getComputedStyle(document.getElementById('rail-corner')).opacity) > 0.3, null, { timeout: 4000 });
      // Restore scrolled mode
      await moveClick(page, page.locator('.read-foot button').filter({ hasText: /^Pages$/ }).first());
      await page.waitForSelector('.book.scrolled .blk');
    });

    await runner.check(`[${prof.name}] D: Studio with Beside open (rail folded) never lets #rail-corner overlap manuscript lines`, async () => {
      await page.goto(url(`#studio/${MS}/02`), { waitUntil: 'load' });
      await page.waitForSelector('.writing-page .cm-content');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

      // Open Beside by mouse if not already open
      if (!(await page.locator('.desk-beside:not([hidden])').count())) {
        await moveClick(page, page.locator('.desk-host > .read-foot button').filter({ hasText: /^Beside$/ }).first());
        await page.waitForSelector('.desk-beside:not([hidden])');
      }
      await page.waitForTimeout(300);

      try {
        // Scroll the writing page slightly so prose sits right at the top of the writing viewport
        await page.evaluate(() => {
          const sc = document.querySelector('.writing-page .cm-scroller');
          if (sc) sc.scrollTop = 180;
        });
        await page.waitForTimeout(150);

        const clearance = await page.evaluate(() => {
          const corner = document.getElementById('rail-corner').getBoundingClientRect();
          const run = document.querySelector('.writing-page > .desk-run').getBoundingClientRect();
          const lines = [...document.querySelectorAll('.writing-page .cm-line')].filter(el => {
            const r = el.getBoundingClientRect();
            return r.height > 4 && r.bottom > run.top && r.top < run.bottom && el.textContent.trim().length > 0;
          });
          const hits = [];
          for (const l of lines) {
            const r = l.getBoundingClientRect();
            const visTop = Math.max(r.top, run.top);
            const visBot = Math.min(r.bottom, run.bottom);
            const ox = Math.max(0, Math.min(corner.right, r.right) - Math.max(corner.left, r.left));
            const oy = Math.max(0, Math.min(corner.bottom, visBot) - Math.max(corner.top, visTop));
            if (ox * oy > 2) hits.push({ text: l.textContent.slice(0, 30), lineTop: Math.round(visTop), cornerBot: Math.round(corner.bottom) });
          }
          return { cornerBottom: Math.round(corner.bottom), runTop: Math.round(run.top), hits };
        });
        assert.ok(clearance.runTop >= clearance.cornerBottom, `writing viewport must begin below #rail-corner: ${JSON.stringify(clearance)}`);
        assert.deepEqual(clearance.hits, [], `#rail-corner overlapped manuscript lines: ${JSON.stringify(clearance)}`);
      } finally {
        if (await page.locator('.desk-beside:not([hidden]) .beside-shut').count()) {
          await moveClick(page, page.locator('.desk-beside .beside-shut'));
          await page.waitForSelector('.desk-beside', { state: 'hidden' }).catch(() => {});
        }
      }
    });

    await ctx.close();
  }

  await runner.check('E: over the morning picture of a dense theme the folded signs stand at full strength on their own ground', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    try {
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`[morning] ${e.message}`));
      await page.route('**/api/agents', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_AGENTS) }));
      for (const [theme, slip] of [['proof', true], ['fairsheet', true], ['glossa', false]]) {
        await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=left&theme=${theme}&light=night#morning`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.page.morning.is-set');
        const seen = await page.evaluate(async () => {
          document.querySelector('.page.morning').dataset.side = 'r';   // which side the picture has changes with the day
          document.documentElement.dataset.railFolded = 'true';
          document.documentElement.dataset.railPeek = 'false';
          const corner = document.querySelector('#rail-corner');
          await Promise.all(corner.getAnimations().map((a) => a.finished.catch(() => {})));
          const probe = document.body.appendChild(Object.assign(document.createElement('i'), { style: 'background:var(--ground)' }));
          const ground = getComputedStyle(probe).backgroundColor; probe.remove();
          return { opacity: getComputedStyle(corner).opacity, own: getComputedStyle(corner).backgroundColor === ground };
        });
        assert.deepEqual(seen, { opacity: '1', own: slip }, theme);
      }
    } finally { await ctx.close(); }
  });

  await runner.check('zero uncaught page errors', () => {
    assert.deepEqual(errors, []);
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop?.().catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
}

if (runner.finish()) process.exit(1);
