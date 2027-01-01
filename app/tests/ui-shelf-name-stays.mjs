#!/usr/bin/env node
// Library ordered by shelf: multi-row groups are named once at their first row, and when scrolled
// past that heading the group name stays readable at the top of the shelf without overlapping covers
// or another group's heading (Proof night 1920x1080 type size 20, Mordant day 1280x800, Legenda day 1280x800).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-shelf-name-'));
const errors = [];

function seedBook(id, meta) {
  const bdir = path.join(dir, 'books', id);
  fs.mkdirSync(path.join(bdir, 'chapters'), { recursive: true });
  fs.writeFileSync(path.join(bdir, 'meta.json'), JSON.stringify({
    id,
    title: meta.title,
    author: meta.author || 'Ada Wick',
    year: meta.year || 1899,
    status: meta.status || 'unread',
    progress: meta.progress ?? 0,
    lastOpened: meta.lastOpened || null,
    acquired: meta.acquired || '2026-01-01',
    heightMm: 210,
    spineMm: 26,
    chapters: [{ id: `${id}-01`, title: 'Chapter 1', file: 'chapters/01.md' }],
  }));
  fs.writeFileSync(path.join(bdir, 'chapters', '01.md'), '# Chapter 1\n\nSalt air over the breakwater.\n');
}

for (let i = 1; i <= 7; i++) {
  seedBook(`bk-read-${i}`, {
    title: `Harbour Journal Volume ${i}`,
    status: 'reading',
    progress: 0.2 + i * 0.07,
    lastOpened: `2026-06-${String(20 - i).padStart(2, '0')}T10:00:00Z`,
  });
}
for (let i = 1; i <= 7; i++) {
  seedBook(`bk-fin-${i}`, {
    title: `Finished Monograph ${i}`,
    status: 'read',
    progress: 1,
    lastOpened: `2026-05-${String(20 - i).padStart(2, '0')}T10:00:00Z`,
  });
}
for (let i = 1; i <= 12; i++) {
  seedBook(`bk-wait-${i}`, {
    title: `Waiting Treatise Number ${i}`,
    status: 'unread',
    progress: 0,
    acquired: `2026-04-${String(25 - i).padStart(2, '0')}`,
  });
}

let srv = null, browser = null;
try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();

  await runner.check('Library by shelf: multi-row groups named once at top and kept readable while scrolling', async () => {
    for (const cfg of [
      { theme: 'proof', light: 'night', vp: { width: 1920, height: 1080 }, rowSel: '.st-row', nameSel: '.st-group', uiSize: 20 },
      { theme: 'mordant', light: 'day', vp: { width: 1280, height: 800 }, rowSel: '.m-row', nameSel: '.m-name', uiSize: null },
      { theme: 'legenda', light: 'day', vp: { width: 1280, height: 800 }, rowSel: '.st-row', nameSel: '.st-group', uiSize: null },
    ]) {
      const ctx = await browser.newContext({ viewport: cfg.vp, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const p = await ctx.newPage();
      p.setDefaultTimeout(20000);
      p.on('pageerror', (e) => errors.push(e.message));
      try {
        await p.goto(`${srv.baseUrl}/ui/index.html?theme=${cfg.theme}&light=${cfg.light}&nohint#library`, { timeout: 45000 });
        await p.waitForSelector('.page.library .shelf [id^="book-"]');
        await p.evaluate(async (sz) => {
          window.AX.store.set('libSort', 'room', { immediate: true });
          window.AX.store.set('libShow', 'all', { immediate: true });
          if (sz) window.AX.store.set('type', { ...(window.AX.store.get('type', {}) || {}), size: sz }, { immediate: true });
          await window.AX.store.settled();
        }, cfg.uiSize);
        await p.reload({ waitUntil: 'load' });
        await p.waitForSelector('.page.library .shelf [id^="book-"]');
        await p.waitForFunction((sel) => document.querySelectorAll(sel).length >= 3, cfg.rowSel);

        const res = await p.evaluate(async ({ rowSel, nameSel }) => {
          const shelf = document.querySelector('.page.library .shelf');
          const rowsInfo = shelf._rows?.();
          const pin = shelf.querySelector('.shelf-pin');
          const pinName = shelf.querySelector('.shelf-pin-name');

          shelf.scrollTop = 0;
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const atTopHidden = Boolean(pin?.hidden);
          const firstTwo = [...shelf.querySelectorAll(rowSel)].slice(0, 2).map((r) => ({
            names: [...r.querySelectorAll(nameSel)].map((n) => n.textContent.trim()),
            firstBook: r.querySelector('[id^="book-"]')?.id || '',
          }));

          const plan = rowsInfo?.p;
          const contIdx = plan ? plan.rows.findIndex((r) => r.continued && r.group) : -1;
          let scrolledState = null;
          if (contIdx > 0 && plan.scrolls) {
            const targetY = Math.min(
              shelf.scrollHeight - shelf.clientHeight,
              (rowsInfo.over || 0) + contIdx * rowsInfo.rowH + 6,
            );
            shelf.scrollTop = targetY;
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            const sr = shelf.getBoundingClientRect();
            const pr = pinName.getBoundingClientRect();
            scrolledState = {
              wantGroup: plan.rows[contIdx].group,
              pinHidden: Boolean(pin.hidden),
              pinText: pinName.textContent.trim(),
              inShelf: pr.width > 10 && pr.height > 8 && pr.top >= sr.top - 1 && pr.bottom <= sr.bottom,
            };
          }

          shelf.scrollTop = 0;
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const backHidden = Boolean(pin?.hidden);
          return { atTopHidden, backHidden, firstTwo, contIdx, scrolls: Boolean(plan?.scrolls), scrolledState };
        }, { rowSel: cfg.rowSel, nameSel: cfg.nameSel });

        ok(res.atTopHidden, `${cfg.theme}: pin hidden at top`);
        ok(res.backHidden, `${cfg.theme}: pin hidden again after returning to top`);
        equal(res.firstTwo[0]?.names[0], 'Reading', `${cfg.theme}: first row starts with Reading`);
        if (res.firstTwo[1]?.firstBook?.startsWith('book-bk-read-')) {
          ok(!res.firstTwo[1].names.includes('Reading'), `${cfg.theme}: second row does not duplicate Reading`);
        }
        if (res.scrolls && res.contIdx > 0) {
          ok(!res.scrolledState.pinHidden, `${cfg.theme}: pinned group visible when scrolled past first row: ${JSON.stringify(res.scrolledState)}`);
          equal(res.scrolledState.pinText, res.scrolledState.wantGroup, `${cfg.theme}: pinned group text matches`);
          ok(res.scrolledState.inShelf, `${cfg.theme}: pinned group is readable inside shelf viewport`);
        }
      } finally {
        await ctx.close();
      }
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
