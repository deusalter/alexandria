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
    const opts = [...shelf.querySelectorAll('[role=option]')].map(el => {
      const r = el.getBoundingClientRect();
      return {
        id: el.id.slice(5),
        l: Math.round(r.left), t: Math.round(r.top),
        w: Math.round(r.width), h: Math.round(r.height),
        b: Math.round(r.bottom),
      };
    }).filter(b => b.w > 8 && b.h > 10 && b.b > sr.top + 2 && b.t < sr.bottom - 2);
    return {
      mode: shelf.dataset.mode,
      cols: rowsInfo?.p?.rows?.[0]?.books?.length || 0,
      scrollTop: Math.round(shelf.scrollTop),
      opts,
    };
  });

  await runner.check('Proof 1920x1080 (open & folded) keeps 4 columns, same row height, no wrong hover, and second press after 1s opens shown book', async () => {
    for (const fold of [false, true]) {
      await openLib({ theme: 'proof', light: 'night', vw: 1920, vh: 1080, fold, tag: `p1920-${fold}` });
      const before = await snapBooks();
      assert.equal(before.cols, 4, `Proof 1920 fold=${fold}: expected 4 columns initially`);

      // Test bottom-left book and right-edge book
      for (const idx of [Math.min(before.opts.length - 1, 8), Math.min(before.opts.length - 1, 7)]) {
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
          const hovered = [...document.querySelectorAll('.shelf [role=option]:hover')].map(x => x.id.slice(5));
          const under = document.elementFromPoint(cx, cy);
          return {
            cols: rowsInfo?.p?.rows?.[0]?.books?.length || 0,
            top: br ? Math.round(br.top) : null,
            hovered,
            cursor: under ? getComputedStyle(under).cursor : '',
          };
        }, { id: target.id, cx, cy });

        assert.equal(after.cols, before.cols, `Proof 1920 fold=${fold} (${target.id}): column count changed ${before.cols} -> ${after.cols}`);
        assert.ok(after.top != null && Math.abs(after.top - target.t) <= 4, `Proof 1920 fold=${fold} (${target.id}): book Y jumped ${target.t} -> ${after.top}`);
        assert.ok(after.hovered.every(h => h === target.id), `Proof 1920 fold=${fold} (${target.id}): wrong book hovered: ${JSON.stringify(after.hovered)}`);
        assert.equal(after.cursor, 'pointer', `Proof 1920 fold=${fold} (${target.id}): cursor must point at actionable open`);

        // Close flap and verify shelf goes back to exact positions
        await page.keyboard.press('Escape');
        await page.waitForSelector('.lib-flap', { state: 'hidden' });
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        const restored = await snapBooks();
        const backBook = restored.opts.find(o => o.id === target.id);
        assert.ok(backBook && Math.abs(backBook.l - target.l) <= 2 && Math.abs(backBook.t - target.t) <= 2,
          `Proof 1920 fold=${fold}: Esc did not restore book box (${JSON.stringify({ target, backBook })})`);

        // Second press 1s later with 4px tremble opens the exact shown book, even when flap or another book moved under the pointer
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
          throw new Error(`Proof fold=${fold} idx=${idx} (${target.id} @ ${cx},${cy}) before=${JSON.stringify(beforeSecond)} after=${JSON.stringify(afterSecond)}: ${err.message}`);
        }
        const openedId = await page.evaluate(() => {
          const arg = location.hash.replace(/^#(?:reader|studio)\//, '').split(/[/?]/)[0];
          const obj = ALEXANDRIA.get(arg);
          return obj?.workId || obj?.id || arg;
        });
        assert.equal(openedId, target.id, `Proof 1920 fold=${fold}: 1s still press opened ${openedId} instead of ${target.id}`);

        // Return to fresh Library for next book
        await openLib({ theme: 'proof', light: 'night', vw: 1920, vh: 1080, fold, tag: `p1920-${fold}-${idx}` });
      }
    }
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
          return r.width > 12 && r.height > 20 && r.top >= sr.top + 4 && r.bottom <= sr.bottom - 4 && r.right <= maxX;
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
