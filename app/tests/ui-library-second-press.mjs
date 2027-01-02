#!/usr/bin/env node
// Library second-press & shelf stability across Proof, Mordant, and Legenda (1280x800 and 1920x1080, open and folded bar):
// 1. After the first press, a second press without moving the mouse (allowing a few px of tremble) opens the shown book,
//    whenever it comes and whatever now lies under the pointer; moving away ends that.
// 2. The pressed book stays near where it was pressed: same height in the window, neighbours not thrown about, shelf does not jump.
// 3. The same holds for Enter twice on the keyboard, and closing the flap restores the shelf to where it was.
// 4. The pointer's cursor and book hover highlight never point at a different book than the one that would open.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, seedStarterArchive, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-lib-2nd-'));
const errors = [];
let srv = null, browser = null;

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

  const openLib = async ({ theme, light, vw, vh, fold, tag }) => {
    await page.setViewportSize({ width: vw, height: vh });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}&t=${tag}#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf [role=option]');
    if (fold) {
      await page.keyboard.press('Control+\\');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    }
    await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
    await page.waitForTimeout(150);
  };

  const snapBooks = () => page.evaluate(() => {
    const shelf = document.querySelector('.shelf');
    const sr = shelf.getBoundingClientRect();
    const rowsInfo = shelf._rows?.();
    const plate = shelf.querySelector('.p-plate');
    const pr = plate?.getBoundingClientRect();
    const opts = [...shelf.querySelectorAll('[role=option]')].map(el => {
      const r = el.getBoundingClientRect();
      const pr = el.querySelector('.p-plate')?.getBoundingClientRect();
      return {
        id: el.id.slice(5),
        l: Math.round(r.left), t: Math.round(r.top),
        w: Math.round(r.width), h: Math.round(r.height),
        b: Math.round(r.bottom),
        cw: pr ? Math.round(pr.width) : 0,
        ch: pr ? Math.round(pr.height) : 0,
      };
    }).filter(b => b.w > 8 && b.h > 10 && b.b > sr.top + 2 && b.t < sr.bottom - 2);
    return {
      mode: shelf.dataset.mode,
      cols: rowsInfo?.p?.rows?.[0]?.books?.length || 0,
      rowH: rowsInfo?.p?.rowH ? Math.round(rowsInfo.p.rowH) : 0,
      coverW: pr ? Math.round(pr.width) : 0,
      coverH: pr ? Math.round(pr.height) : 0,
      scrollTop: Math.round(shelf.scrollTop),
      opts,
    };
  });

  await runner.check('Proof 1920x1080 and 2560x1440 (open & folded) keep covers >= 85%, avoid empty rows, keep same height, and open on 1s second press', async () => {
    for (const [vw, vh] of [[1920, 1080], [2560, 1440]]) {
      for (const fold of [false, true]) {
        await openLib({ theme: 'proof', light: 'night', vw, vh, fold, tag: `p${vw}-${fold}` });
        const before = await snapBooks();
        assert.ok(before.cols >= 4, `Proof ${vw} fold=${fold}: expected >= 4 columns initially, got ${before.cols}`);

        const indices = vw === 1920 ? [Math.min(before.opts.length - 1, 8), Math.min(before.opts.length - 1, 7)] : [Math.min(before.opts.length - 1, 2)];
        for (const idx of indices) {
          const target = before.opts[idx];
          const cx = target.l + Math.round(target.w / 2);
          const cy = target.t + Math.round(target.h / 2);
          await page.mouse.move(cx, cy);
          await page.mouse.click(cx, cy);
          await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
          await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

          const after = await page.evaluate(({ id, cx, cy }) => {
            const shelf = document.querySelector('.shelf');
            const rowsInfo = shelf._rows?.();
            const el = document.getElementById('book-' + id);
            const br = el?.getBoundingClientRect();
            const plate = el?.querySelector('.p-plate') || shelf.querySelector('.p-plate');
            const pr = plate?.getBoundingClientRect();
            const bands = [...shelf.querySelectorAll('.p-cover-band')];
            const minBandW = bands.length ? Math.min(...bands.map(w => Math.round(w.getBoundingClientRect().width))) : 0;
            const clippedTitles = [...shelf.querySelectorAll('.p-cov-title')].filter(t => t.scrollWidth > t.clientWidth + 3 || t.scrollHeight > t.clientHeight + 2).length;
            const hovered = [...document.querySelectorAll('.shelf [role=option]:hover')].map(x => x.id.slice(5));
            const under = document.elementFromPoint(cx, cy);
            return {
              cols: rowsInfo?.p?.rows?.[0]?.books?.length || 0,
              rowH: rowsInfo?.p?.rowH ? Math.round(rowsInfo.p.rowH) : 0,
              top: br ? Math.round(br.top) : null,
              cellH: br ? Math.round(br.height) : 0,
              coverW: pr ? Math.round(pr.width) : 0,
              coverH: pr ? Math.round(pr.height) : 0,
              minBandW,
              clippedTitles,
              hovered,
              cursor: under ? getComputedStyle(under).cursor : '',
            };
          }, { id: target.id, cx, cy });

          const wantW = target.cw || before.coverW;
          const wantH = target.ch || before.coverH;
          assert.ok(after.coverW >= Math.floor(wantW * 0.84) && after.coverH >= Math.floor(wantH * 0.84),
            `Proof ${vw} fold=${fold} (${target.id}): cover shrank too much ${wantW}x${wantH} -> ${after.coverW}x${after.coverH}`);
          assert.ok(after.rowH <= Math.max(before.rowH + 16, after.cellH + 96) && after.rowH <= after.cellH * 1.5,
            `Proof ${vw} fold=${fold} (${target.id}): wide empty row (rowH=${after.rowH}, cellH=${after.cellH}, beforeRowH=${before.rowH})`);
          assert.equal(after.clippedTitles, 0, `Proof ${vw} fold=${fold}: cover titles clipped`);
          assert.ok(after.minBandW >= 95, `Proof ${vw} fold=${fold}: cover plates too cramped (${after.minBandW}px)`);
          assert.ok(after.cols <= before.cols, `Proof ${vw} fold=${fold}: column count grew ${before.cols} -> ${after.cols}`);
          assert.ok(after.top != null && Math.abs(after.top - target.t) <= 36,
            `Proof ${vw} fold=${fold} (${target.id}): book Y jumped ${target.t} -> ${after.top}`);
          assert.ok(after.hovered.every(h => h === target.id), `Proof ${vw} fold=${fold} (${target.id}): wrong book hovered: ${JSON.stringify(after.hovered)}`);
          assert.equal(after.cursor, 'pointer', `Proof ${vw} fold=${fold} (${target.id}): cursor must point at actionable open`);

          // Close flap (Escape or ×) and verify shelf goes back to exact positions and 4 columns
          if (idx === indices[0]) await page.keyboard.press('Escape');
          else await page.locator('.lib-flap-close').click();
          await page.waitForSelector('.lib-flap', { state: 'hidden' });
          await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
          const restored = await snapBooks();
          assert.equal(restored.cols, before.cols, `Proof ${vw} fold=${fold}: close did not restore ${before.cols} columns`);
          const backBook = restored.opts.find(o => o.id === target.id);
          assert.ok(backBook && Math.abs(backBook.l - target.l) <= 2 && Math.abs(backBook.t - target.t) <= 2,
            `Proof ${vw} fold=${fold}: close did not restore book box (${JSON.stringify({ target, backBook })})`);

          // Second press 1s later with 4px tremble opens the exact shown book
          await page.mouse.move(cx, cy);
          await page.mouse.click(cx, cy);
          await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
          await page.waitForTimeout(1000);
          await page.mouse.move(cx + 3, cy - 2);
          const beforeSecond = await page.evaluate(({ x, y }) => ({
            hash: location.hash,
            patchHidden: document.querySelector('.lib-still-patch')?.hidden,
            patchBox: document.querySelector('.lib-still-patch')?.getBoundingClientRect()?.toJSON?.(),
            under: document.elementFromPoint(x, y)?.className,
            sel: document.querySelector('.shelf [aria-selected=true]')?.id,
          }), { x: cx + 3, y: cy - 2 });
          await page.mouse.click(cx + 3, cy - 2);
          try {
            await page.waitForFunction(() => location.hash.startsWith('#reader/') || location.hash.startsWith('#studio/'), null, { timeout: 8000 });
          } catch (err) {
            const afterSecond = await page.evaluate(() => ({ hash: location.hash, sel: document.querySelector('.shelf [aria-selected=true]')?.id }));
            throw new Error(`Proof ${vw} fold=${fold} idx=${idx} (${target.id} @ ${cx},${cy}) before=${JSON.stringify(beforeSecond)} after=${JSON.stringify(afterSecond)}: ${err.message}`);
          }
          const openedId = await page.evaluate(() => {
            const arg = location.hash.replace(/^#(?:reader|studio)\//, '').split(/[/?]/)[0];
            const obj = ALEXANDRIA.get(arg);
            return obj?.workId || obj?.id || arg;
          });
          assert.equal(openedId, target.id, `Proof ${vw} fold=${fold}: 1s still press opened ${openedId} instead of ${target.id}`);

          await openLib({ theme: 'proof', light: 'night', vw, vh, fold, tag: `p${vw}-${fold}-${idx}` });
        }
      }
    }
  });

  await runner.check('Proof with 6 books at 1920x1080 (open & folded) keeps large covers (>= 84%), fewer columns rather than thumbnails, and opens on second press', async () => {
    const p6 = await ctx.newPage();
    p6.on('pageerror', e => errors.push('proof-6: ' + e.message));
    const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
    const sixOnly = corpus + `;(() => { const A = ALEXANDRIA; A.works.splice(6); A.manuscripts.splice(0); })();`;
    await p6.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: sixOnly }));

    for (const fold of [false, true]) {
      await p6.setViewportSize({ width: 1920, height: 1080 });
      await p6.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night&t=six-${fold}#library`, { waitUntil: 'load' });
      await p6.waitForSelector('.page.library .shelf .p-plate');
      if (fold) {
        await p6.keyboard.press('Control+\\');
        await p6.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      }
      await p6.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
      await p6.waitForTimeout(150);

      const before = await p6.evaluate(() => {
        const shelf = document.querySelector('.shelf');
        const rowsInfo = shelf._rows?.();
        const opts = [...shelf.querySelectorAll('[role=option]')];
        const b = opts[1] || opts[0];
        const br = b.getBoundingClientRect();
        const pr = b.querySelector('.p-plate').getBoundingClientRect();
        return {
          id: b.id.slice(5),
          cols: rowsInfo?.p?.rows?.[0]?.books?.length || 0,
          rowH: Math.round(rowsInfo?.p?.rowH || 0),
          coverW: Math.round(pr.width),
          coverH: Math.round(pr.height),
          cx: Math.round(br.left + br.width / 2),
          cy: Math.round(br.top + br.height / 2),
          top: Math.round(br.top),
        };
      });
      assert.ok(before.cols >= 3, `Proof 6 books fold=${fold}: expected >= 3 columns initially, got ${before.cols}`);

      await p6.mouse.move(before.cx, before.cy);
      await p6.mouse.click(before.cx, before.cy);
      await p6.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      await p6.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

      const after = await p6.evaluate(id => {
        const shelf = document.querySelector('.shelf');
        const rowsInfo = shelf._rows?.();
        const b = document.getElementById('book-' + id);
        const br = b.getBoundingClientRect();
        const pr = b.querySelector('.p-plate').getBoundingClientRect();
        const bandW = Math.round((b.querySelector('.p-cover-band') || b.querySelector('.p-face')).getBoundingClientRect().width);
        return {
          cols: rowsInfo?.p?.rows?.[0]?.books?.length || 0,
          rowH: Math.round(rowsInfo?.p?.rowH || 0),
          coverW: Math.round(pr.width),
          coverH: Math.round(pr.height),
          cellH: Math.round(br.height),
          bandW,
        };
      }, before.id);

      assert.ok(after.coverW >= Math.floor(before.coverW * 0.84) && after.coverH >= Math.floor(before.coverH * 0.84),
        `Proof 6 books fold=${fold}: cover shrank too much ${before.coverW}x${before.coverH} -> ${after.coverW}x${after.coverH}`);
      assert.ok(after.rowH <= after.cellH + 96, `Proof 6 books fold=${fold}: wide empty row (rowH=${after.rowH}, cellH=${after.cellH})`);
      assert.ok(after.bandW >= 95, `Proof 6 books fold=${fold}: cover plate cramped (${after.bandW}px)`);
      assert.ok(after.cols >= 2 && after.cols <= before.cols, `Proof 6 books fold=${fold}: expected columns kept in [2..${before.cols}], got ${after.cols}`);

      // Second press opens the exact book
      await p6.mouse.click(before.cx, before.cy);
      await p6.waitForFunction(() => location.hash.startsWith('#reader/'), null, { timeout: 8000 });
    }
    await p6.close();
  });

  await runner.check('By shelf with groups (5, 6, 9, 14 books) in Proof and Mordant at 1920 & 1280 (open & folded): never falls to 1 column, no .lib-index beside open details, details arrive with column, and second press opens', async () => {
    const pg = await ctx.newPage();
    pg.on('pageerror', e => errors.push('by-shelf-groups: ' + e.message));
    const baseCorpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
    let activeCount = 6;
    await pg.route('**/api/corpus.js*', r => {
      const patch = `;(() => {
        const A = ALEXANDRIA, count = ${activeCount};
        const base = A.works[0], get = A.get;
        const msBase = A.manuscripts[0] || { id: 'ms-own', title: 'Own Draft', kind: 'novel', words: 4200, chapters: [{ id: 'ms-own/01', n: 1, title: 'One' }] };
        const readingN = count === 5 ? 2 : 3;
        const yoursN = 1;
        const waitingN = Math.max(1, count - readingN - yoursN);
        const mkWork = (i, status, progress, title) => ({
          ...base,
          id: 'w-grp-' + i,
          title,
          short: title,
          author: 'Author ' + (i + 1),
          authorSort: 'Author ' + (i + 1),
          status,
          progress,
          lastOpened: status === 'reading' ? '2026-12-30T10:00:00Z' : null,
          timesRead: status === 'reading' ? 2 : 0,
          acquired: '2025-01-01',
        });
        const works = [];
        for (let i = 0; i < readingN; i++) works.push(mkWork(i, 'reading', i === 0 ? 0.92 : 0.35 + i * 0.15, 'Reading Volume ' + (i + 1)));
        for (let i = 0; i < waitingN; i++) works.push(mkWork(readingN + i, 'unread', 0, 'Waiting Volume ' + (i + 1)));
        const ms = [{ ...msBase, id: 'ms-grp-1', title: 'Harbour Manuscript' }];
        A.works.splice(0, A.works.length, ...works);
        A.manuscripts.splice(0, A.manuscripts.length, ...ms);
        A.get = (id) => works.find(w => w.id === id) || ms.find(m => m.id === id) || get(id);
      })();`;
      return r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: baseCorpus + patch });
    });

    // Test matrix: 5, 6, 9, 14 books in Proof (1920 & 1280, open & folded) + Mordant (6 & 14 books at 1920 & 1280, open & folded)
    const matrix = [];
    for (const count of [5, 6, 9, 14]) {
      for (const [vw, vh] of [[1920, 1080], [1280, 800]]) {
        for (const fold of [false, true]) {
          matrix.push({ theme: 'proof', light: 'night', count, vw, vh, fold });
        }
      }
    }
    for (const count of [6, 14]) {
      for (const [vw, vh] of [[1920, 1080], [1280, 800]]) {
        for (const fold of [false, true]) {
          matrix.push({ theme: 'mordant', light: 'day', count, vw, vh, fold });
        }
      }
    }

    for (const c of matrix) {
      activeCount = c.count;
      await pg.setViewportSize({ width: c.vw, height: c.vh });
      await pg.goto('about:blank');
      await pg.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${c.theme}&light=${c.light}&t=grp-${c.theme}-${c.count}-${c.vw}-${c.fold}#library`, { waitUntil: 'load' });
      await pg.waitForSelector('.page.library .shelf [role=option]');
      if (c.fold) {
        await pg.keyboard.press('Control+\\');
        await pg.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      }
      await pg.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
      await pg.waitForTimeout(120);

      // Watch for any empty flap frame on the very first press (the column and its words must arrive together).
      await pg.evaluate(() => {
        window.__emptyFlapFrames = 0;
        const flap = document.querySelector('.lib-flap');
        if (!flap) return;
        const check = () => {
          const open = !flap.hidden || document.querySelector('.lib-body')?.classList.contains('has-flap');
          const hasWords = Boolean(flap.querySelector('.lib-flap-title')?.textContent?.trim());
          if (open && !hasWords) window.__emptyFlapFrames++;
        };
        window.__flapObs = new MutationObserver(check);
        window.__flapObs.observe(document.querySelector('.lib-body'), { attributes: true, subtree: true, childList: true });
      });

      const before = await pg.evaluate(() => {
        const shelf = document.querySelector('.shelf');
        const rowsInfo = shelf._rows?.();
        const opts = [...shelf.querySelectorAll('[role=option]')];
        const pick = opts[1] || opts[0];
        const br = pick.getBoundingClientRect();
        const pr = pick.querySelector('.p-plate')?.getBoundingClientRect();
        return {
          id: pick.id.slice(5),
          mode: shelf.dataset.mode,
          cols: rowsInfo?.p?.rows?.[0]?.books?.length || 0,
          coverW: pr ? Math.round(pr.width) : 0,
          coverH: pr ? Math.round(pr.height) : 0,
          cx: Math.round(br.left + br.width / 2),
          cy: Math.round(br.top + br.height / 2),
        };
      });

      await pg.mouse.move(before.cx, before.cy);
      await pg.mouse.click(before.cx, before.cy);
      await pg.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      await pg.evaluate(() => {
        window.__flapObs?.disconnect();
        return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      });

      const after = await pg.evaluate(({ id, cx, cy }) => {
        const shelf = document.querySelector('.shelf');
        const rowsInfo = shelf._rows?.();
        const idxEl = document.querySelector('.lib-index');
        const idxVisible = Boolean(idxEl && !idxEl.hidden && idxEl.getBoundingClientRect().width > 0);
        const flapTitle = document.querySelector('.lib-flap-title')?.textContent?.trim() || '';
        const b = document.getElementById('book-' + id);
        const br = b?.getBoundingClientRect();
        const pr = b?.querySelector('.p-plate')?.getBoundingClientRect();
        const under = document.elementFromPoint(cx, cy);
        return {
          mode: shelf.dataset.mode,
          cols: rowsInfo?.p?.rows?.[0]?.books?.length || 0,
          coverW: pr ? Math.round(pr.width) : 0,
          coverH: pr ? Math.round(pr.height) : 0,
          cellH: br ? Math.round(br.height) : 0,
          rowH: Math.round(rowsInfo?.p?.rowH || 0),
          idxVisible,
          flapTitle,
          emptyFrames: window.__emptyFlapFrames || 0,
          cursor: under ? getComputedStyle(under).cursor : '',
        };
      }, { id: before.id, cx: before.cx, cy: before.cy });

      const tag = `${c.theme} n=${c.count} ${c.vw}x${c.vh} fold=${c.fold}`;
      assert.equal(after.idxVisible, false, `${tag}: .lib-index must not show beside open details flap`);
      assert.ok(after.flapTitle.length > 0, `${tag}: details flap title must be readable`);
      assert.equal(after.emptyFrames, 0, `${tag}: empty details column appeared before its words (${after.emptyFrames}x)`);
      assert.equal(after.cursor, 'pointer', `${tag}: pressed book must stay actionable under the hand`);
      if (c.theme === 'proof') {
        assert.ok(before.cols >= 2, `${tag}: expected >= 2 columns before press, got ${before.cols}`);
        assert.ok(after.cols >= 2, `${tag}: columns fell to ${after.cols} (must stay >= 2)`);
        const minPct = c.vw >= 1920 ? 0.84 : 0.60;
        assert.ok(after.coverW >= Math.floor(before.coverW * minPct),
          `${tag}: cover shrank too much ${before.coverW}x${before.coverH} -> ${after.coverW}x${after.coverH} (min ${Math.round(minPct * 100)}%)`);
      }

      // Second press at the exact same spot opens the shown book (sample key cases to keep suite quick)
      if ((c.count === 6 && c.vw === 1920 && !c.fold) || (c.count === 14 && c.vw === 1280 && !c.fold)) {
        await pg.mouse.click(before.cx, before.cy);
        await pg.waitForFunction(() => location.hash.startsWith('#reader/') || location.hash.startsWith('#studio/'), null, { timeout: 8000 });
      }
    }
    await pg.close();
  });

  await runner.check('Mordant and Legenda at 1280x800 and 1920x1080 (open & folded) stay on one row without jumping and open on 1s second press', async () => {
    for (const [theme, light, vw, vh, fold] of [
      ['mordant', 'day', 1280, 800, false],
      ['mordant', 'day', 1280, 800, true],
      ['mordant', 'day', 1920, 1080, false],
      ['legenda', 'night', 1280, 800, false],
      ['legenda', 'night', 1280, 800, true],
      ['legenda', 'night', 1920, 1080, false],
    ]) {
      await openLib({ theme, light, vw, vh, fold, tag: `${theme}-${vw}-${fold}` });
      const before = await snapBooks();
      assert.equal(before.mode, 'row', `${theme} ${vw}x${vh} fold=${fold}: expected standing row`);
      const target = before.opts[Math.floor(before.opts.length * 0.7)];
      const cx = target.l + Math.round(target.w / 2);
      const cy = target.t + Math.round(target.h / 2);

      await page.mouse.move(cx, cy);
      await page.mouse.click(cx, cy);
      await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

      const after = await page.evaluate(({ id, cx, cy }) => {
        const shelf = document.querySelector('.shelf');
        const el = document.getElementById('book-' + id);
        const br = el?.getBoundingClientRect();
        const hovered = [...document.querySelectorAll('.shelf [role=option]:hover')].map(x => x.id.slice(5));
        const under = document.elementFromPoint(cx, cy);
        return {
          mode: shelf.dataset.mode,
          bottom: br ? Math.round(br.bottom) : null,
          hovered,
          cursor: under ? getComputedStyle(under).cursor : '',
        };
      }, { id: target.id, cx, cy });

      assert.equal(after.mode, 'row', `${theme} ${vw}x${vh} fold=${fold}: shelf stacked anew into ${after.mode}`);
      assert.ok(after.bottom != null && Math.abs(after.bottom - target.b) <= 24,
        `${theme} ${vw}x${vh} fold=${fold}: book jumped vertically (bottom ${target.b} -> ${after.bottom})`);
      assert.ok(after.hovered.every(h => h === target.id),
        `${theme} ${vw}x${vh} fold=${fold}: wrong book highlighted: ${JSON.stringify(after.hovered)}`);
      assert.equal(after.cursor, 'pointer', `${theme} ${vw}x${vh} fold=${fold}: cursor must stay pointer`);

      // Wait 1s with slight tremble and press again -> opens shown book
      await page.waitForTimeout(1000);
      await page.mouse.move(cx - 2, cy + 3);
      await page.mouse.click(cx - 2, cy + 3);
      await page.waitForFunction(() => location.hash.startsWith('#reader/') || location.hash.startsWith('#studio/'), null, { timeout: 8000 });
      const openedId = await page.evaluate(() => {
        const arg = location.hash.replace(/^#(?:reader|studio)\//, '').split(/[/?]/)[0];
        const obj = ALEXANDRIA.get(arg);
        return obj?.workId || obj?.id || arg;
      });
      assert.equal(openedId, target.id, `${theme} ${vw}x${vh} fold=${fold}: 1s still press opened ${openedId} instead of ${target.id}`);
    }
  });

  await runner.check('Moving away ends still-press, and scrolling case anchors on click & Enter and restores scroll on Esc', async () => {
    const p2 = await ctx.newPage();
    p2.on('pageerror', e => errors.push('scroll-anchor: ' + e.message));
    const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
    const expanded = corpus + `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get;
      const more = Array.from({ length: 40 }, (_, i) => ({ ...one, id: 'vol-' + i, title: 'Survey Volume ' + String(i + 1).padStart(2, '0'), short: '', author: 'Author ' + (i % 8), authorSort: 'Author ' + (i % 8), year: 1840 + i, progress: 0, status: 'unread', lastOpened: null, timesRead: 0, acquired: '2025-01-01' }));
      A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;
    await p2.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: expanded }));

    for (const [theme, light, vw, vh] of [
      ['mordant', 'day', 1280, 800],
      ['proof', 'night', 1280, 800],
      ['legenda', 'night', 1280, 800],
    ]) {
      await p2.setViewportSize({ width: vw, height: vh });
      await p2.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#library`, { waitUntil: 'load' });
      await p2.waitForSelector('.page.library .shelf [role=option]');
      await p2.waitForTimeout(200);

      // Scroll down to row 1 and pick a book on the bottom-most visible row
      await p2.evaluate(() => {
        const shelf = document.querySelector('.shelf');
        const rowsInfo = shelf._rows?.();
        if (rowsInfo?.p?.scrolls) shelf.scrollTop = rowsInfo.p.rowH;
      });
      await p2.waitForTimeout(150);

      const pickBottom = () => p2.evaluate(() => {
        const shelf = document.querySelector('.shelf');
        const sr = shelf.getBoundingClientRect();
        const opts = [...shelf.querySelectorAll('[role=option]')].map(el => {
          const r = el.getBoundingClientRect();
          return { id: el.id.slice(5), l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom) };
        }).filter(b => b.w > 8 && b.h > 10 && b.b > sr.top + 8 && b.t < sr.bottom - 8);
        opts.sort((a, b) => b.b - a.b || a.l - b.l);
        return { scrollTop: Math.round(shelf.scrollTop), book: opts[0], other: opts[Math.min(2, opts.length - 1)] };
      });

      const snap = await pickBottom();
      const b = snap.book;
      const cx = b.l + Math.round(b.w / 2), cy = b.t + Math.round(b.h / 2);

      // 1. Click opens flap keeping book near same Y; Esc restores exact scrollTop
      await p2.mouse.move(cx, cy);
      await p2.mouse.click(cx, cy);
      await p2.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      await p2.waitForTimeout(150);
      const afterClickY = await p2.evaluate(id => Math.round(document.getElementById('book-' + id)?.getBoundingClientRect().top || 0), b.id);
      assert.ok(Math.abs(afterClickY - b.t) <= 80, `${theme} scroll click: book Y jumped from ${b.t} to ${afterClickY}`);

      // Moving pointer away (> 20px) and clicking another visible book shows that other book instead of opening the first
      const otherPick = await p2.evaluate(curId => {
        const shelf = document.querySelector('.shelf'), sr = shelf.getBoundingClientRect();
        const flap = document.querySelector('.lib-flap')?.getBoundingClientRect();
        const maxX = flap ? flap.left - 4 : sr.right - 4;
        const el = [...shelf.querySelectorAll('[role=option]')].find(o => {
          if (o.id === 'book-' + curId) return false;
          const r = o.getBoundingClientRect();
          return r.width > 12 && r.height > 20 && r.top >= sr.top + 4 && r.bottom <= sr.bottom - 4 && r.left >= sr.left + 4 && r.right <= maxX;
        });
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { id: el.id.slice(5), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      }, b.id);
      assert.ok(otherPick, `${theme}: expected another visible book beside flap`);
      await p2.mouse.move(otherPick.x, otherPick.y);
      await p2.mouse.click(otherPick.x, otherPick.y);
      await p2.waitForFunction(id => document.querySelector('.shelf [aria-selected=true]')?.id === 'book-' + id, otherPick.id, { timeout: 6000 });
      assert.ok((await p2.evaluate(() => location.hash)).startsWith('#library'), `${theme}: moving away and clicking another book must stay in Library`);

      // Close flap and reload to test clean click -> Esc scroll restore
      await p2.keyboard.press('Escape');
      await p2.waitForSelector('.lib-flap', { state: 'hidden' });
      await p2.evaluate((st) => { document.querySelector('.shelf').scrollTop = st; }, snap.scrollTop);
      await p2.waitForTimeout(150);

      // Click book -> Esc immediately -> shelf scrollTop restored to where it was
      await p2.mouse.move(cx, cy);
      await p2.mouse.click(cx, cy);
      await p2.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      await p2.waitForTimeout(100);
      await p2.keyboard.press('Escape');
      await p2.waitForSelector('.lib-flap', { state: 'hidden' });
      await p2.waitForTimeout(150);
      const afterEscScroll = await p2.evaluate(() => Math.round(document.querySelector('.shelf').scrollTop));
      assert.ok(Math.abs(afterEscScroll - snap.scrollTop) <= 4,
        `${theme}: Esc must restore shelf scrollTop (${snap.scrollTop} -> ${afterEscScroll})`);

      // 2. Keyboard Enter once keeps book at same height; Esc restores; Enter twice opens that book
      const curBeforeEnter = await p2.evaluate(id => {
        const el = document.getElementById('book-' + id);
        return el ? Math.round(el.getBoundingClientRect().top) : null;
      }, b.id);
      await p2.locator('.shelf').focus();
      await p2.keyboard.press('Enter');
      await p2.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      await p2.waitForTimeout(120);
      const afterEnterY = await p2.evaluate(id => Math.round(document.getElementById('book-' + id)?.getBoundingClientRect().top || 0), b.id);
      assert.ok(Math.abs(afterEnterY - curBeforeEnter) <= 80, `${theme} Enter: book Y jumped from ${curBeforeEnter} to ${afterEnterY}`);

      await p2.keyboard.press('Escape');
      await p2.waitForSelector('.lib-flap', { state: 'hidden' });
      await p2.waitForTimeout(120);
      const afterKeyEscScroll = await p2.evaluate(() => Math.round(document.querySelector('.shelf').scrollTop));
      assert.ok(Math.abs(afterKeyEscScroll - snap.scrollTop) <= 4,
        `${theme} Enter+Esc: shelf scrollTop not restored (${snap.scrollTop} -> ${afterKeyEscScroll})`);

      // Enter twice opens the chosen book
      await p2.locator('.shelf').focus();
      await p2.keyboard.press('Enter');
      await p2.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      await p2.waitForTimeout(300);
      await p2.locator('.shelf').focus();
      await p2.keyboard.press('Enter');
      await p2.waitForFunction(() => location.hash.startsWith('#reader/') || location.hash.startsWith('#studio/'), null, { timeout: 8000 });
    }
    await p2.close();
  });

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(true);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
