#!/usr/bin/env node
// Switching books while the Library details flap is open must never move the shelf:
// - All 11 themes, at 1280x800 and 1920x1080.
// - Switching between short and long titles, near the left and right ends of a shelf, and on wrapped multi-row shelves.
// - Keyboard navigation to a book off the visible edge still pans/scrolls to keep it in view.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { ALL_THEMES, REPO_ROOT, authenticateContext, createRunner, launchBrowser, seedStarterArchive, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-flap-still-'));
const errors = [];
let srv = null, browser = null;

const SHORT_TITLE = 'Sea';
const LONG_TITLE = 'An Exhaustive and Unabridged Chronicle of Northern Maritime Soundings, Currents, Shoals, and Winter Headlands in Three Volumes';
const LONG_DESC = [
  'A detailed survey of winter tides, deep channels, and outer skerries recorded across twelve seasons.',
  'Every sounding was verified at slack water and copied by hand into the harbour ledger with bearings.',
  'The third paragraph traces seasonal pack-ice drift past the western headland after easterly gales.',
  'The fourth paragraph continues beyond More so the flap carries scrollable content as well.',
].join('\n\n');

try {
  seedStarterArchive(dir);
  await filled.files(dir, app);
  srv = await startRealServer({ archiveDir: dir, keepArchive: false });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));

  const baseCorpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
  let extraBooks = 0;
  await page.route('**/api/corpus.js*', r => {
    const patch = `;(() => {
      const A = ALEXANDRIA, base = A.works[0], get = A.get;
      const custom = [
        { ...base, id: 'w-short-edge', cover: null, title: ${JSON.stringify(SHORT_TITLE)}, short: ${JSON.stringify(SHORT_TITLE)}, author: 'A. Reed', authorSort: 'Reed, A.', year: 1882, progress: 0.35, status: 'reading', lastOpened: '2026-12-28T10:00:00Z', timesRead: 1, acquired: '2025-02-01', description: '' },
        { ...base, id: 'w-long-edge', cover: null, title: ${JSON.stringify(LONG_TITLE)}, short: '', author: 'Bartholomew Fitzwilliam-Stanhope', authorSort: 'Fitzwilliam-Stanhope, Bartholomew', year: 1897, progress: 0.15, status: 'reading', lastOpened: '2026-12-27T10:00:00Z', timesRead: 1, acquired: '2025-02-02', description: ${JSON.stringify(LONG_DESC)} },
      ];
      const more = Array.from({ length: ${extraBooks} }, (_, i) => ({
        ...base,
        id: 'w-wrap-' + String(i + 1).padStart(2, '0'),
        cover: null,
        title: i % 5 === 0 ? ${JSON.stringify(SHORT_TITLE)} + ' ' + (i + 1)
          : i % 5 === 3 ? ${JSON.stringify(LONG_TITLE)} + ' Part ' + (i + 1)
          : 'Harbour Atlas Volume ' + String(i + 1).padStart(2, '0'),
        short: '',
        author: 'Author ' + String.fromCharCode(65 + (i % 18)),
        authorSort: 'Author ' + String.fromCharCode(65 + (i % 18)),
        year: 1820 + i * 3,
        progress: 0,
        status: 'unread',
        lastOpened: null,
        timesRead: 0,
        acquired: '2025-01-01',
        description: i % 2 === 0 ? ${JSON.stringify(LONG_DESC)} : '',
      }));
      const added = [...custom, ...more];
      A.works.push(...added);
      A.get = (id) => added.find(w => w.id === id) || get(id);
    })();`;
    return r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: baseCorpus + patch });
  });

  const openLibrary = async (theme, light, vw, vh, tag, sort = 'room') => {
    await page.setViewportSize({ width: vw, height: vh });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}&t=${tag}#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf [role=option]');
    if (sort !== 'room') {
      await page.evaluate(async (s) => {
        const { store } = await import('/ui/js/store.js');
        store.set('libSort', s);
      }, sort);
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=${theme}&light=${light}&t=${tag}-s#library`, { waitUntil: 'load' });
      await page.waitForSelector('.page.library .shelf [role=option]');
    }
    await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
    await page.waitForTimeout(80);
  };

  const snapshot = () => page.evaluate(() => {
    const shelf = document.querySelector('.page.library .shelf');
    const pan = shelf?.querySelector('.shelf-pan');
    const flap = document.querySelector('.page.library .lib-flap');
    const sr = shelf.getBoundingClientRect();
    const pr = (pan || shelf).getBoundingClientRect();
    const fr = flap && !flap.hidden ? flap.getBoundingClientRect() : null;
    const clipLeft = Math.max(sr.left, pr.left);
    const clipRight = fr ? Math.min(sr.right, pr.right, fr.left) : Math.min(sr.right, pr.right);
    const clipTop = sr.top;
    const clipBottom = sr.bottom;
    const selectedId = shelf.querySelector('[role=option][aria-selected=true]')?.id || '';
    const books = [...shelf.querySelectorAll('[role=option]')].map(el => {
      const r = el.getBoundingClientRect();
      const visL = Math.max(r.left, clipLeft + 2);
      const visR = Math.min(r.right, clipRight - 2);
      const visT = Math.max(r.top, clipTop + 2);
      const visB = Math.min(r.bottom, clipBottom - 2);
      const visW = Math.max(0, visR - visL);
      const visH = Math.max(0, visB - visT);
      let clickX = null, clickY = null;
      if (visW >= 8 && visH >= 14) {
        const cx = Math.round((visL + visR) / 2);
        const cy = Math.round((visT + visB) / 2);
        const hit = document.elementFromPoint(cx, cy)?.closest?.('[role=option]');
        if (hit && hit.id === el.id) { clickX = cx; clickY = cy; }
      }
      return {
        id: el.id,
        left: Math.round(r.left),
        top: Math.round(r.top),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
        width: Math.round(r.width),
        height: Math.round(r.height),
        visW: Math.round(visW),
        visH: Math.round(visH),
        clickX,
        clickY,
      };
    });
    return {
      mode: shelf.dataset.mode || '',
      pan: shelf.dataset.pan === 'true',
      scrolls: shelf.dataset.scrolls === 'true',
      panScrollLeft: Math.round(pan?.scrollLeft || 0),
      shelfScrollTop: Math.round(shelf.scrollTop || 0),
      shelfW: Math.round(sr.width),
      flapW: fr ? Math.round(fr.width) : 0,
      selectedId,
      books,
    };
  });

  const clickBook = async (target, label) => {
    assert.ok(target && target.clickX != null && target.clickY != null, `${label}: target book not clickable (${JSON.stringify(target)})`);
    await page.mouse.move(320, 12);
    await page.mouse.move(target.clickX, target.clickY);
    await page.mouse.click(target.clickX, target.clickY);
    try {
      await page.waitForFunction(id => document.querySelector('.page.library .shelf [role=option][aria-selected=true]')?.id === id, target.id, { timeout: 8000 });
      await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title', { timeout: 8000 });
    } catch (err) {
      const diag = await page.evaluate(({ x, y }) => ({
        hash: location.hash,
        sel: document.querySelector('.page.library .shelf [role=option][aria-selected=true]')?.id || '',
        under: document.elementFromPoint(x, y)?.outerHTML?.slice(0, 120) || '',
        flapHidden: document.querySelector('.lib-flap')?.hidden,
        panScrollLeft: document.querySelector('.shelf-pan')?.scrollLeft,
      }), { x: target.clickX, y: target.clickY });
      throw new Error(`${label} failed (${err.message}); diag=${JSON.stringify(diag)}`);
    }
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.waitForTimeout(80);
  };

  const assertShelfStill = (before, after, prevSel, nextSel, theme, label) => {
    assert.equal(after.panScrollLeft, before.panScrollLeft, `${label}: pan.scrollLeft shifted ${before.panScrollLeft} -> ${after.panScrollLeft}`);
    assert.equal(after.shelfScrollTop, before.shelfScrollTop, `${label}: shelf.scrollTop shifted ${before.shelfScrollTop} -> ${after.shelfScrollTop}`);
    assert.equal(after.shelfW, before.shelfW, `${label}: shelf width changed ${before.shelfW} -> ${after.shelfW}`);
    assert.equal(after.flapW, before.flapW, `${label}: flap width changed ${before.flapW} -> ${after.flapW}`);
    const afterById = new Map(after.books.map(b => [b.id, b]));
    const noLift = theme === 'proof' || theme === 'zwischenraum';
    for (const b of before.books) {
      const a = afterById.get(b.id);
      assert.ok(a, `${label}: book ${b.id} vanished after switching flap`);
      assert.equal(a.left, b.left, `${label}: ${b.id} moved horizontally ${b.left} -> ${a.left}`);
      assert.equal(a.width, b.width, `${label}: ${b.id} changed width ${b.width} -> ${a.width}`);
      assert.equal(a.height, b.height, `${label}: ${b.id} changed height ${b.height} -> ${a.height}`);
      if (noLift || (b.id !== prevSel && b.id !== nextSel)) {
        assert.equal(a.top, b.top, `${label}: ${b.id} moved vertically ${b.top} -> ${a.top}`);
      }
    }
  };

  const clickable = (snap) => snap.books.filter(b => b.clickX != null);

  await runner.check('switching books in the flap moves nothing in all eleven themes at 1280x800 and 1920x1080 (left end, right end, short & long titles)', async () => {
    extraBooks = 0;
    for (const theme of ALL_THEMES) {
      const light = theme === 'proof' || theme === 'legenda' || theme === 'lucubration' ? 'night' : 'day';
      for (const [vw, vh] of [[1280, 800], [1920, 1080]]) {
        const tag = `${theme}-${vw}x${vh}`;
        await openLibrary(theme, light, vw, vh, tag);
        const init = await snapshot();
        const initClick = clickable(init);
        assert.ok(initClick.length >= 4, `${tag}: expected >= 4 clickable books, got ${initClick.length}`);

        // Open flap on a book near the right end of the first row (the exact case that pans the shelf beside the flap).
        const topRowY = Math.min(...initClick.map(b => b.top));
        const topRow = initClick.filter(b => Math.abs(b.top - topRowY) <= 120).sort((a, b) => a.left - b.left);
        const rightEnd = topRow.at(-1);
        await clickBook(rightEnd, `${tag} open right-end`);

        // Build a sequence of distinct visible targets: left-most, short title, long title, right-most, and back to left-most.
        const openSnap = await snapshot();
        const openClick = clickable(openSnap);
        assert.ok(openClick.length >= 3, `${tag}: expected >= 3 clickable books beside flap`);
        const leftMost = [...openClick].sort((a, b) => a.left - b.left)[0];
        const rightMost = [...openClick].sort((a, b) => b.right - a.right)[0];
        const shortBk = openClick.find(b => b.id === 'book-w-short-edge');
        const longBk = openClick.find(b => b.id === 'book-w-long-edge');
        const seq = [leftMost, shortBk, longBk, rightMost, leftMost].filter(Boolean);

        let cur = openSnap;
        for (const target of seq) {
          if (target.id === cur.selectedId) continue;
          const liveTarget = clickable(cur).find(b => b.id === target.id);
          if (!liveTarget) continue;
          const prevSel = cur.selectedId;
          await clickBook(liveTarget, `${tag} -> ${liveTarget.id}`);
          const next = await snapshot();
          assertShelfStill(cur, next, prevSel, liveTarget.id, theme, `${tag} (${prevSel} -> ${liveTarget.id})`);
          cur = next;
        }
      }
    }
  });

  await runner.check('wrapped multi-row shelves stand still when switching books across rows and ends in all eleven themes', async () => {
    extraBooks = 34;
    const cases = [
      ...ALL_THEMES.map(theme => [theme, theme === 'proof' || theme === 'legenda' ? 'night' : 'day', 1280, 800]),
      ['proof', 'night', 1920, 1080],
      ['mordant', 'day', 1920, 1080],
      ['legenda', 'night', 1920, 1080],
      ['engine', 'day', 1920, 1080],
      ['fairsheet', 'day', 1920, 1080],
      ['zwischenraum', 'night', 1920, 1080],
    ];
    for (const [theme, light, vw, vh] of cases) {
      const tag = `wrap-${theme}-${vw}x${vh}`;
      await openLibrary(theme, light, vw, vh, tag, 'author');
      const init = await snapshot();
      const initClick = clickable(init);
      const distinctRows = [...new Set(initClick.map(b => Math.round(b.top / 120)))];
      assert.ok(distinctRows.length >= 2, `${tag}: expected wrapped multi-row shelf, got rows=${distinctRows.length}`);

      // Group visible clickable books into top row and a lower wrapped row.
      const sortedY = [...initClick].sort((a, b) => a.top - b.top);
      const row1 = sortedY.filter(b => b.top - sortedY[0].top <= 90).sort((a, b) => a.left - b.left);
      const row2 = sortedY.filter(b => b.top - sortedY[0].top > 90).sort((a, b) => a.left - b.left);
      assert.ok(row1.length >= 2 && row2.length >= 2, `${tag}: expected >= 2 books on row1 and row2`);

      // Open flap from a book near the right end of row 1.
      await clickBook(row1.at(-1), `${tag} open row1 right`);
      let cur = await snapshot();

      // Switch to: row 1 left end, row 2 left end, row 2 right end, row 1 middle/right end.
      const pickRows = (snap) => {
        const list = clickable(snap);
        const byY = [...list].sort((a, b) => a.top - b.top);
        const r1 = byY.filter(b => b.top - byY[0].top <= 90).sort((a, b) => a.left - b.left);
        const r2 = byY.filter(b => b.top - byY[0].top > 90).sort((a, b) => a.left - b.left);
        return { r1, r2 };
      };
      const { r1, r2 } = pickRows(cur);
      assert.ok(r1.length >= 2 && r2.length >= 2, `${tag}: expected wrapped rows visible beside flap`);
      const targets = [r1[0], r2[0], r2.at(-1), r1.at(-1)];
      for (const t of targets) {
        if (!t || t.id === cur.selectedId) continue;
        const liveT = clickable(cur).find(b => b.id === t.id);
        if (!liveT) continue;
        const prevSel = cur.selectedId;
        await clickBook(liveT, `${tag} -> ${liveT.id}`);
        const next = await snapshot();
        assertShelfStill(cur, next, prevSel, liveT.id, theme, `${tag} (${prevSel} -> ${liveT.id})`);
        cur = next;
      }

      // If the shelf scrolls vertically, scroll down one row and verify switching books still moves nothing.
      if (cur.scrolls) {
        await page.evaluate(() => {
          const shelf = document.querySelector('.page.library .shelf');
          const rowH = shelf._rows?.()?.p?.rowH || 240;
          shelf.scrollTop = Math.round(rowH);
          shelf.dispatchEvent(new Event('scroll'));
        });
        await page.waitForTimeout(120);
        cur = await snapshot();
        const scrolledList = clickable(cur);
        if (scrolledList.length >= 2) {
          const a = scrolledList[0];
          const b = scrolledList.at(-1);
          for (const pick of [a, b]) {
            if (pick.id === cur.selectedId) continue;
            const liveT = clickable(cur).find(x => x.id === pick.id);
            if (!liveT) continue;
            const prevSel = cur.selectedId;
            await clickBook(liveT, `${tag} scrolled -> ${liveT.id}`);
            const next = await snapshot();
            assertShelfStill(cur, next, prevSel, liveT.id, theme, `${tag} scrolled (${prevSel} -> ${liveT.id})`);
            cur = next;
          }
        }
      }
    }
  });

  await runner.check('keyboard arrows still pan horizontally when stepping to a book hidden behind the flap', async () => {
    extraBooks = 34;
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day']]) {
      await openLibrary(theme, light, 1280, 800, `kbd-pan-${theme}`, 'author');
      const init = await snapshot();
      const leftMost = clickable(init).sort((a, b) => a.top - b.top || a.left - b.left)[0];
      await clickBook(leftMost, `kbd ${theme} open left`);
      const afterOpen = await snapshot();
      assert.equal(afterOpen.pan, true, `${theme}: expected horizontal pan on 40+ book shelf at 1280x800`);
      assert.equal(afterOpen.panScrollLeft, 0, `${theme}: opening leftmost book starts at panScrollLeft=0`);

      await page.locator('.page.library .shelf').focus();
      let panned = false;
      for (let i = 0; i < 16; i++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(40);
        const now = await snapshot();
        if (now.panScrollLeft > 10) { panned = true; break; }
      }
      assert.equal(panned, true, `${theme}: ArrowRight to off-screen books must pan .shelf-pan into view`);
    }
  });

  await runner.check('background Library redraw while flap is open preserves horizontal pan and vertical scroll', async () => {
    extraBooks = 34;
    for (const [theme, light] of [['mordant', 'day'], ['proof', 'night'], ['legenda', 'night']]) {
      await openLibrary(theme, light, 1280, 800, `redraw-${theme}`, 'author');
      const init = await snapshot();
      const topRowY = Math.min(...clickable(init).map(b => b.top));
      const rightEnd = clickable(init).filter(b => Math.abs(b.top - topRowY) <= 100).sort((a, b) => a.left - b.left).at(-1);
      await clickBook(rightEnd, `redraw ${theme} open right`);
      const before = await snapshot();
      assert.ok(before.panScrollLeft > 20, `${theme}: expected panned shelf before redraw, got ${before.panScrollLeft}`);
      await page.evaluate(() => AX.render({ keepScroll: true }));
      await page.waitForSelector('.page.library .shelf [role=option]');
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.waitForTimeout(80);
      const after = await snapshot();
      assertShelfStill(before, after, before.selectedId, after.selectedId, theme, `redraw ${theme}`);
    }
  });

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(true);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
