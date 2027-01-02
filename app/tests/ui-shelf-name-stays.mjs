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
    year: 1920 + i * 10,
    status: 'read',
    progress: 1,
    lastOpened: `2026-05-${String(20 - i).padStart(2, '0')}T10:00:00Z`,
  });
}
for (let i = 1; i <= 12; i++) {
  seedBook(`bk-wait-${i}`, {
    title: `Waiting Treatise Number ${i}`,
    year: 1910 + i * 6,
    status: 'unread',
    progress: 0,
    acquired: `2026-04-${String(25 - i).padStart(2, '0')}`,
  });
}
// Seed extra books spanning our three longest built-in group names ("Not opened yet", "Before our era", "Middle Ages")
// plus modern volumes after them so every long group spans multiple rows and scrolls cleanly to the top at 1280x800 with bar open.
for (let i = 1; i <= 32; i++) {
  seedBook(`bk-bce-${i}`, {
    title: `Classical Fragment ${i}`,
    year: -480 + i * 10,
    status: 'unread',
    progress: 0,
    acquired: `2026-03-${String(Math.max(1, 28 - (i % 27))).padStart(2, '0')}`,
  });
}
for (let i = 1; i <= 18; i++) {
  seedBook(`bk-med-${i}`, {
    title: `Medieval Chronicle ${i}`,
    year: 700 + i * 35,
    status: 'unread',
    progress: 0,
    acquired: `2026-02-${String(28 - i).padStart(2, '0')}`,
  });
}
for (let i = 1; i <= 18; i++) {
  seedBook(`bk-mod-${i}`, {
    title: `Twentieth Century Study ${i}`,
    year: 1910 + i * 4,
    status: 'unread',
    progress: 0,
    acquired: `2026-01-${String(28 - i).padStart(2, '0')}`,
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

  await runner.check('Three longest shelf names stay whole (never cut short) at 1280x800 with left bar open when nothing stands in their way', async () => {
    // Check all three longest built-in group names across sort orders:
    //   "Middle Ages" (by shelf / room), "Before our era" (by year), "Not opened yet" (last opened first / opened)
    // in Mordant day, Legenda day (foot-labeled shelves), and Proof night (top-labeled grid) at 1280x800 with left bar open.
    const setups = [
      { theme: 'mordant', light: 'day', sort: 'room', target: 'Middle Ages', rowSel: '.m-row', nameSel: '.m-name', footNames: true },
      { theme: 'legenda', light: 'day', sort: 'room', target: 'Middle Ages', rowSel: '.st-row', nameSel: '.st-group', footNames: true },
      { theme: 'legenda', light: 'day', sort: 'year', target: 'Before our era', rowSel: '.st-row', nameSel: '.st-group', footNames: true },
      { theme: 'mordant', light: 'day', sort: 'opened', target: 'Not opened yet', rowSel: '.m-row', nameSel: '.m-name', footNames: true },
      { theme: 'proof', light: 'night', sort: 'opened', target: 'Not opened yet', rowSel: '.st-row', nameSel: '.st-group', footNames: false },
    ];
    for (const s of setups) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const p = await ctx.newPage();
      p.setDefaultTimeout(20000);
      p.on('pageerror', (e) => errors.push(e.message));
      try {
        await p.goto(`${srv.baseUrl}/ui/index.html?theme=${s.theme}&light=${s.light}&nav=left&nohint#library`, { timeout: 45000 });
        await p.waitForSelector('.page.library .shelf [id^="book-"]');
        await p.evaluate(async (sort) => {
          window.AX.store.set('nav', 'left', { immediate: true });
          window.AX.store.set('nav.folded', false, { immediate: true });
          if (sort === 'opened') window.AX.store.set('place.bk-read-1', { textId: 'bk-read-1-01' }, { immediate: true });
          window.AX.store.set('libSort', sort, { immediate: true });
          window.AX.store.set('libShow', 'all', { immediate: true });
          await window.AX.store.settled();
        }, s.sort);
        await p.reload({ waitUntil: 'load' });
        await p.waitForSelector('.page.library .shelf [id^="book-"]');
        await p.waitForFunction((sel) => document.querySelectorAll(sel).length >= 3, s.rowSel);
        await p.waitForFunction(() => document.documentElement.dataset.railFolded !== 'true', null, { timeout: 5000 });

        const checkRes = await p.evaluate(async ({ target, nameSel, footNames }) => {
          const shelf = document.querySelector('.page.library .shelf');
          const info = shelf._rows?.();
          const plan = info?.p;
          const pin = shelf.querySelector('.shelf-pin');
          const pinName = shelf.querySelector('.shelf-pin-name');
          if (!plan?.scrolls) return { skipped: true };

          // Inspect every continuation row (especially the target long group and any row sharing with a next group).
          const tested = [];
          const cuts = [];
          const overlaps = [];
          for (let idx = 1; idx < plan.rows.length; idx++) {
            const r = plan.rows[idx];
            if (!r.continued || !r.group) continue;
            const y = Math.min(shelf.scrollHeight - shelf.clientHeight, (info.over || 0) + idx * info.rowH + 6);
            shelf.scrollTop = y;
            await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
            if (pin.hidden) continue;
            const pr = pinName.getBoundingClientRect();
            const truncated = pinName.scrollWidth > pinName.clientWidth + 1;
            const hasTopRowHead = !footNames && r.names.some((n) => n.x > 4);
            tested.push({ idx, group: r.group, shown: pinName.textContent.trim(), scrollW: pinName.scrollWidth, clientW: pinName.clientWidth, truncated, hasNextOnRow: r.names.some((n) => n.x > 4) });
            if (truncated && !hasTopRowHead) {
              cuts.push({ idx, group: r.group, scrollW: pinName.scrollWidth, clientW: pinName.clientWidth });
            }
            for (const el of shelf.querySelectorAll(nameSel)) {
              const er = el.getBoundingClientRect();
              if (er.width < 1 || er.height < 1) continue;
              const ox = Math.min(pr.right, er.right) - Math.max(pr.left, er.left);
              const oy = Math.min(pr.bottom, er.bottom) - Math.max(pr.top, er.top);
              if (ox > 1 && oy > 1) overlaps.push({ idx, pin: pinName.textContent.trim(), hit: el.textContent.trim() });
            }
          }
          return { skipped: false, sawTarget: tested.some((t) => t.shown === target), testedCount: tested.length, cuts, overlaps, sample: tested.slice(0, 6) };
        }, { target: s.target, nameSel: s.nameSel, footNames: s.footNames });

        ok(!checkRes.skipped, `${s.theme} (${s.sort}): expected scrollable case at 1280x800 with bar open`);
        ok(checkRes.sawTarget, `${s.theme} (${s.sort}): expected pinned "${s.target}", got ${JSON.stringify(checkRes.sample)}`);
        equal(checkRes.cuts, [], `${s.theme} (${s.sort}): pinned group name must not be truncated when nothing is in its way: ${JSON.stringify(checkRes.cuts)}`);
        equal(checkRes.overlaps, [], `${s.theme} (${s.sort}): pinned group name overlapped a row heading: ${JSON.stringify(checkRes.overlaps)}`);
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
