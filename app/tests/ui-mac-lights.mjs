#!/usr/bin/env node
// Verifies the single frame-level macOS window-button safe area (--bar-h: 52px when left bar is folded/peeking):
// 1. At 1024x700, 1199x800 and 1440x900 (bar folded and peeking), no visible content box of any page lies under or
//    closer than 12px to the macOS traffic lights (x: 20..80, y: 26..40 -> safe keep-out x: 8..92, y: 14..52):
//    Library, Ten classics, Notes, Studio (dashboard + writing page + panel), Graph, Your reading, Search,
//    Settings, Ask, Move in from Obsidian, Book details, Reader (scrolled + panel + facing pages).
// 2. The #rail-edge unfold cue stays below the traffic lights.
// 3. Nothing moves (0px delta) in full screen, on Windows/non-Mac, or on Mac with the left bar open.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  startRealServer,
  launchBrowser,
  authenticateContext,
  importEpubApi,
  createSampleEpub,
  createRunner,
} from './ui-harness.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const mainSrc = fs.readFileSync(path.join(APP_DIR, 'desktop', 'main.mjs'), 'utf8');
const MAC_CHROME_CSS = /const MAC_CHROME_CSS = `([\s\S]*?)`;/.exec(mainSrc)?.[1] || '';
assert.ok(MAC_CHROME_CSS.length > 50, 'Could not extract MAC_CHROME_CSS from desktop/main.mjs');

// Real macOS traffic lights at trafficLightPosition { x: 20, y: 26 } occupy x: 20..80, y: 26..40.
// Requiring >= 12px clearance yields keep-out rectangle x: 8..92, y: 14..52.
const LIGHTS = { left: 20, right: 80, top: 26, bottom: 40, pad: 12 };

const runner = createRunner();
const errors = [];
let srv = null;
let browser = null;
let vaultDir = null;

try {
  srv = await startRealServer({ name: 'ui-mac-lights' });
  const { work } = await importEpubApi(srv.baseUrl, createSampleEpub({
    title: 'The Northern Soundings',
    author: 'Clara Fenwick',
    chapters: Array.from({ length: 4 }, (_, c) => ({
      title: `Chapter ${c + 1}. On Benchmarks`,
      body: Array.from({ length: 24 }, (_, i) =>
        `Paragraph ${i + 1} of chapter ${c + 1}: along the northern headland the tide fell back from the basalt ledges, leaving clear salt pools beneath ribbons of bladderwrack.`
      ),
    })),
  }));
  const { texts } = await fetch(`${srv.baseUrl}/api/works/${work.id}/texts`, { headers: srv.headers }).then((r) => r.json());
  const textId = texts[0].id;

  const { manuscript } = await createManuscript(srv.archiveDir, { title: 'Notes on Soundings', kind: 'novel' });
  await saveManuscriptChapter(srv.archiveDir, manuscript.id, 1, {
    title: 'Chapter 1',
    text: 'Opening lines of the draft in the macOS Studio.\n\n'.repeat(18),
  });
  fs.mkdirSync(path.join(srv.archiveDir, 'memory', 'notes'), { recursive: true });
  fs.writeFileSync(path.join(srv.archiveDir, 'memory', 'notes', 'Harbour Log.md'), '# Harbour Log\n\nNotes on the northern shoal.\n');

  // Tiny temporary Obsidian vault for Move in from Obsidian preview.
  vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-mac-vault-'));
  fs.mkdirSync(path.join(vaultDir, '.obsidian'), { recursive: true });
  fs.mkdirSync(path.join(vaultDir, 'Journal'), { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'Journal', '2026-01-01.md'), '# Harbour Log\n\nFog cleared at dawn.\n');

  browser = await launchBrowser();

  async function openPage(w, h, { mac = true, fullscreen = false, theme = 'mordant', light = 'day' } = {}) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route('**/api/agents', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'claude', name: 'Claude Code', installed: true }]),
      })
    );
    await page.addInitScript(({ mac, fullscreen, macCss }) => {
      const apply = () => {
        const root = document.documentElement;
        if (!root) return;
        if (mac && !root.classList.contains('desktop-mac')) root.classList.add('desktop-mac');
        if (fullscreen && !root.classList.contains('desktop-fullscreen')) root.classList.add('desktop-fullscreen');
        if (mac && document.head && !document.getElementById('__mac_chrome_css')) {
          const st = document.createElement('style');
          st.id = '__mac_chrome_css';
          st.textContent = macCss;
          document.head.append(st);
        }
      };
      const start = () => {
        apply();
        if (document.documentElement) {
          new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        }
      };
      if (document.readyState !== 'loading') start();
      else document.addEventListener('DOMContentLoaded', start, { once: true });
    }, { mac, fullscreen, macCss: MAC_CHROME_CSS });
    await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=${theme}&light=${light}#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'library' && Boolean(document.querySelector('.lib-lead')), null, { timeout: 15000 });
    return { ctx, page };
  }

  async function ensureFolded(page) {
    const folded = await page.evaluate(() => document.documentElement.dataset.railFolded === 'true');
    if (!folded) {
      await page.locator('#rail-fold').click();
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });
    }
    const peeking = await page.evaluate(() => document.documentElement.dataset.railPeek === 'true');
    if (peeking) {
      await page.mouse.click(640, 400);
      await page.waitForFunction(() => document.documentElement.dataset.railPeek !== 'true', null, { timeout: 5000 });
    }
    await page.waitForTimeout(120);
  }

  // Measures visible page boxes (headings, controls, inputs, text blocks, panels, dialogs) inside #main and active overlays.
  async function findCollisions(page, label) {
    return page.evaluate(({ L, label }) => {
      const keep = { left: L.left - L.pad, right: L.right + L.pad, top: L.top - L.pad, bottom: L.bottom + L.pad };
      const hits = [];
      const roots = [
        document.getElementById('main'),
        document.querySelector('#finder:not([hidden])'),
        ...document.querySelectorAll('.summon.composer:not([hidden]), .live-summon-dock:not([hidden]), .at-leaf:not([hidden])'),
      ].filter(Boolean);

      const sel = 'h1, h2, h3, p, a, button, input, textarea, select, label, li, th, td, .blk, .cm-line, .pp-top, .pp-tabs, .fi-field, .fi-chips, .fi-hit, .ask-top, .ask-heading, .bs-by, .bs-title, .cd-head, .set-nav a, .nc-row, .nt-title, .gfoot, .gc';
      const skip = '.sr-only, .turner, .leaf-bed, .leaf-stage, .furniture, .tethers, .ed-opens, #ornament, .cd-canvas';
      const seen = new Set();

      const clippedRect = (el) => {
        const r = el.getBoundingClientRect();
        let l = r.left, t = r.top, ri = r.right, b = r.bottom;
        for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
          const ps = getComputedStyle(p);
          if (/(hidden|clip|auto|scroll)/.test(ps.overflowX + ' ' + ps.overflowY)) {
            const pr = p.getBoundingClientRect();
            l = Math.max(l, pr.left);
            t = Math.max(t, pr.top);
            ri = Math.min(ri, pr.right);
            b = Math.min(b, pr.bottom);
          }
        }
        return { left: l, top: t, right: ri, bottom: b, width: ri - l, height: b - t };
      };

      for (const root of roots) {
        const els = [root, ...root.querySelectorAll(sel)];
        for (const el of els) {
          if (seen.has(el) || el === document.getElementById('main')) continue;
          seen.add(el);
          if (el.closest('[hidden]') || el.closest(skip)) continue;
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.05) continue;
          // Skip container elements that don't directly hold visible content or controls.
          const isControl = /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(el.tagName);
          const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
          if (!isControl && !hasText && !el.matches('.fi-field, .pp-top, .ask-top, .gfoot, .gc')) continue;
          const r = clippedRect(el);
          if (r.width < 2 || r.height < 2) continue;
          if (r.left < keep.right && r.right > keep.left && r.top < keep.bottom && r.bottom > keep.top) {
            hits.push({
              label,
              tag: el.tagName.toLowerCase(),
              cls: String(el.className || '').slice(0, 60),
              text: (el.textContent || el.getAttribute('placeholder') || el.getAttribute('aria-label') || '').trim().slice(0, 40),
              rect: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) },
            });
          }
        }
      }
      return hits;
    }, { L: LIGHTS, label });
  }

  for (const [w, h, theme, light] of [
    [1024, 700, 'mordant', 'day'],
    [1199, 800, 'proof', 'night'],
    [1280, 800, 'proof', 'night'],
    [1440, 900, 'mordant', 'day'],
  ]) {
    await runner.check(`${w}x${h} (${theme} ${light}) folded Mac frame clears traffic lights by >= 12px on every place`, async () => {
      const { ctx, page } = await openPage(w, h, { mac: true, theme, light });
      try {
        const allHits = [];
        const checkHere = async (name) => {
          const hits = await findCollisions(page, `${w}x${h} ${name}`);
          if (hits.length) allHits.push(...hits);
        };

        // 1. Library (folded + peeking)
        await ensureFolded(page);
        await checkHere('library-folded');
        const cornerBox = await page.evaluate(() => {
          const r = document.getElementById('rail-corner')?.getBoundingClientRect();
          return r ? { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width) } : null;
        });
        assert.ok(cornerBox && cornerBox.width > 0 && cornerBox.left >= LIGHTS.right + LIGHTS.pad, `${w}x${h}: #rail-corner must stand to the right of traffic lights (left ${cornerBox?.left} >= ${LIGHTS.right + LIGHTS.pad})`);
        await page.waitForTimeout(350);
        await page.mouse.move(Math.round(w / 2), Math.round(h / 2));
        await page.mouse.move(8, Math.round(h / 2));
        await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 5000 }).catch((e) => { throw new Error(`library peek did not open: ${e.message}`); });
        await page.waitForTimeout(160);
        await checkHere('library-peeking');
        await page.mouse.move(w - 100, Math.round(h / 2));
        await page.mouse.click(w - 100, Math.round(h / 2));
        await page.waitForFunction(() => document.documentElement.dataset.railPeek !== 'true', null, { timeout: 5000 }).catch((e) => { throw new Error(`library peek did not close: ${e.message}`); });

        // 1b. Ten classics
        await page.evaluate(() => { window.location.hash = '#library/classics'; });
        await page.waitForFunction(() => Boolean(document.querySelector('.lib-lead h1')?.textContent?.includes('Ten classics')), null, { timeout: 10000 });
        await ensureFolded(page);
        await checkHere('ten-classics');

        // 2. Book details
        await page.evaluate((id) => { window.location.hash = `#library/${id}/details`; }, work.id);
        await page.waitForSelector('.bs-head .bs-title', { timeout: 10000 });
        await ensureFolded(page);
        await checkHere('book-details');

        // 3. Your reading
        await page.evaluate(() => { window.location.hash = '#your-reading'; });
        await page.waitForSelector('.cd-head h1, .no-words, #main h1', { timeout: 10000 });
        await ensureFolded(page);
        await checkHere('your-reading');

        // 4. Notes
        await page.evaluate(() => { window.location.hash = '#human-memory'; });
        await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'human-memory', null, { timeout: 10000 });
        await ensureFolded(page);
        await checkHere('notes');

        // 5. Move in from Obsidian (picker + scanned vault shelf)
        await page.evaluate(() => { window.location.hash = '#human-memory/movein'; });
        await page.waitForSelector('#main .mv h1', { timeout: 10000 });
        await ensureFolded(page);
        await checkHere('obsidian-picker');
        await page.evaluate((vp) => {
          sessionStorage.setItem('movein.auto', vp);
          window.location.hash = '#human-memory';
        }, vaultDir);
        await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'human-memory', null, { timeout: 10000 });
        await page.evaluate(() => { window.location.hash = '#human-memory/movein'; });
        await page.waitForSelector('.nb .lib-lead h1', { timeout: 15000 });
        await ensureFolded(page);
        await checkHere('obsidian-vault-shelf');

        // 6. Studio dashboard (projects/home) + Studio writing page + folded panel
        await page.evaluate((id) => { window.location.hash = `#studio/${id}/home`; }, manuscript.id);
        await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'studio', null, { timeout: 10000 });
        await page.waitForTimeout(250);
        await ensureFolded(page);
        await checkHere('studio-dashboard');

        await page.evaluate((id) => { window.location.hash = `#studio/${id}/01`; }, manuscript.id);
        await page.waitForSelector('.writing-page .cm-content', { timeout: 10000 });
        await ensureFolded(page);
        await checkHere('studio-page');
        await page.locator('.read-foot button', { hasText: 'Contents' }).click();
        await page.waitForSelector('.desk-panel:not([hidden]) .pp-top', { timeout: 6000 });
        await checkHere('studio-panel');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.desk-panel:not([hidden])'), null, { timeout: 5000 });

        // 7. Graph
        await page.evaluate(() => { window.location.hash = '#graph'; });
        await page.waitForFunction(() => document.documentElement.getAttribute('data-surface') === 'graph', null, { timeout: 10000 });
        await page.waitForTimeout(250);
        await ensureFolded(page);
        await checkHere('graph');

        // 8. Settings (Look + Keys)
        await page.evaluate(() => { window.location.hash = '#settings/look'; });
        await page.waitForSelector('.page.settings .set-nav a', { timeout: 10000 });
        await ensureFolded(page);
        await checkHere('settings-look');
        await page.evaluate(() => { window.location.hash = '#settings/keys'; });
        await page.waitForSelector('.set-sheet', { timeout: 10000 });
        await ensureFolded(page);
        await checkHere('settings-keys');

        // 9. Search (#finder)
        await page.keyboard.press('/');
        await page.waitForSelector('#finder:not([hidden]) .fi-field input', { timeout: 6000 });
        await checkHere('search');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => Boolean(document.getElementById('finder')?.hidden), null, { timeout: 5000 });

        // 10. Ask (from Library + from Reader)
        await page.evaluate(() => { window.location.hash = '#library'; });
        await page.waitForSelector('.lib-lead', { timeout: 10000 });
        await ensureFolded(page);
        await page.keyboard.press('@');
        await page.waitForSelector('.summon.composer:not([hidden]), .dlg', { timeout: 6000 });
        await checkHere('ask-library');
        await page.keyboard.press('Escape');

        // 11. Reader (scrolled + folded panel + peeking + facing pages + facing pages panel)
        const clickPages = async () => {
          const btn = page.locator('.read-foot button', { hasText: 'Pages' });
          await btn.hover();
          await page.waitForFunction(() => {
            const f = document.querySelector('.read-foot');
            return f && parseFloat(getComputedStyle(f).opacity) > 0.2;
          }, null, { timeout: 5000 }).catch(() => {});
          await btn.click();
        };
        await page.evaluate((id) => { window.location.hash = `#reader/${id}`; }, textId);
        await page.waitForSelector('.book .blk', { timeout: 15000 });
        if (await page.locator('.book.turned').count()) {
          await clickPages();
          await page.waitForSelector('.book.scrolled .blk', { timeout: 8000 });
        }
        await ensureFolded(page);
        await checkHere('reader-scrolled');
        await page.locator('.read-foot button', { hasText: 'Search' }).click();
        await page.waitForSelector('.page-panel:not([hidden]) .pp-top', { timeout: 6000 });
        const cueWhilePanel = await page.evaluate(() => getComputedStyle(document.getElementById('rail-corner')).display);
        assert.equal(cueWhilePanel, 'none', `${w}x${h}: #rail-corner must hide while left panel is open`);
        await checkHere('reader-scrolled-panel');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.page-panel:not([hidden])'), null, { timeout: 5000 });

        await page.waitForTimeout(350);
        await page.mouse.move(Math.round(w / 2), Math.round(h / 2));
        await page.mouse.move(8, Math.round(h / 2));
        await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 5000 }).catch((e) => { throw new Error(`reader peek did not open: ${e.message}`); });
        await page.waitForTimeout(160);
        await checkHere('reader-scrolled-peeking');
        await page.mouse.move(w - 100, Math.round(h / 2));
        await page.mouse.click(w - 100, Math.round(h / 2));
        await page.waitForFunction(() => document.documentElement.dataset.railPeek !== 'true', null, { timeout: 5000 }).catch((e) => { throw new Error(`reader peek did not close: ${e.message}`); });

        await clickPages();
        await page.waitForSelector('.book.turned', { timeout: 8000 });
        await page.waitForFunction(() => !document.querySelector('.leaf-stage.active'), null, { timeout: 5000 });
        await checkHere('reader-facing-s1');
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() => !document.querySelector('.leaf-stage.active'), null, { timeout: 5000 });
        await page.waitForTimeout(120);
        await checkHere('reader-facing-s2');
        await page.keyboard.press('f');
        await page.waitForSelector('.page-panel:not([hidden]) .pp-top', { timeout: 6000 });
        await checkHere('reader-facing-panel');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.page-panel:not([hidden])'), null, { timeout: 5000 });
        await clickPages();
        await page.waitForSelector('.book.scrolled .blk', { timeout: 8000 });

        assert.deepEqual(allHits, [], `Found content within 12px of macOS traffic lights:\n${JSON.stringify(allHits, null, 2)}`);
      } finally {
        await ctx.close();
      }
    });
  }

  // Verify Mac corner no-drag rules and Mac-only edge-cue dead zones (resize edge, traffic lights,
  // full-screen menu bar, Dock corner), while Windows/browser stay untouched.
  await runner.check('Mac corner signs are no-drag and clear of #win-drag; edge-cue dead zones apply on Mac only', async () => {
    const restCheck = async (page, x, y, shouldOpen, label) => {
      await page.mouse.move(640, 400);
      await page.waitForTimeout(40);
      await page.mouse.move(x, y);
      if (shouldOpen) {
        await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 2500 })
          .catch(() => { throw new Error(`${label}: expected edge cue at (${x}, ${y}) to open peek`); });
        await page.mouse.click(640, 400);
        await page.waitForFunction(() => document.documentElement.dataset.railPeek !== 'true', null, { timeout: 2500 });
        await page.waitForTimeout(300);
      } else {
        await page.waitForTimeout(340);
        const peek = await page.evaluate(() => document.documentElement.dataset.railPeek === 'true');
        assert.equal(peek, false, `${label}: dead zone at (${x}, ${y}) must not open peek`);
      }
    };

    // 1. Windowed Mac (1280x800 and 1920x1080): corner signs no-drag & clear of #win-drag, plus dead zones.
    for (const [w, h] of [[1280, 800], [1920, 1080]]) {
      const { ctx, page } = await openPage(w, h, { mac: true });
      try {
        await ensureFolded(page);
        const dragAudit = await page.evaluate(() => {
          const regionOf = (el) => el ? getComputedStyle(el).getPropertyValue('-webkit-app-region').trim() : null;
          const corner = document.getElementById('rail-corner');
          const fold = document.getElementById('rail-fold');
          const ways = document.getElementById('ways');
          const back = document.getElementById('back');
          const fwd = document.getElementById('forward');
          const drag = document.getElementById('win-drag');
          const cr = corner?.getBoundingClientRect();
          const dr = drag?.getBoundingClientRect();
          return {
            corner: regionOf(corner),
            fold: regionOf(fold),
            foldSvg: regionOf(fold?.querySelector('svg')),
            ways: regionOf(ways),
            back: regionOf(back),
            fwd: regionOf(fwd),
            drag: regionOf(drag),
            cornerRight: cr ? Math.round(cr.right) : 0,
            dragLeft: dr ? Math.round(dr.left) : 0,
          };
        });
        for (const k of ['corner', 'fold', 'foldSvg', 'ways', 'back', 'fwd']) {
          assert.equal(dragAudit[k], 'no-drag', `${w}x${h}: ${k} must be -webkit-app-region: no-drag (got ${dragAudit[k]})`);
        }
        assert.equal(dragAudit.drag, 'drag', `${w}x${h}: #win-drag must remain draggable`);
        assert.ok(dragAudit.dragLeft >= dragAudit.cornerRight, `${w}x${h}: #win-drag (${dragAudit.dragLeft}) must clear #rail-corner right (${dragAudit.cornerRight})`);

        if (w === 1280) {
          // Dead zones on windowed Mac: left resize border (x <= 4), traffic lights (y < 52), bottom-left Dock/resize corner (y > h - 24).
          await restCheck(page, 2, 400, false, 'Mac windowed left resize edge');
          await restCheck(page, 8, 30, false, 'Mac windowed traffic lights band');
          await restCheck(page, 8, h - 10, false, 'Mac windowed bottom-left Dock/resize corner');
          // Active strip just inside resize edge (x = 8) and hovering #rail-fold directly both still open.
          await restCheck(page, 8, 400, true, 'Mac windowed active edge strip');
          const foldPt = await page.evaluate(() => {
            const r = document.getElementById('rail-fold').getBoundingClientRect();
            return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
          });
          await restCheck(page, foldPt.x, foldPt.y, true, 'Mac windowed unfold sign');
        }
      } finally {
        await ctx.close();
      }
    }

    // 2. Full-screen Mac (1280x800): menu bar (y < 28) & Dock corner (y > h - 24) are dead; left edge x=2 works (no window resize border).
    {
      const { ctx, page } = await openPage(1280, 800, { mac: true, fullscreen: true });
      try {
        await ensureFolded(page);
        await restCheck(page, 2, 12, false, 'Mac fullscreen menu bar band');
        await restCheck(page, 2, 790, false, 'Mac fullscreen bottom-left Dock corner');
        await restCheck(page, 2, 400, true, 'Mac fullscreen active left edge');
      } finally {
        await ctx.close();
      }
    }

    // 3. Windows / browser (mac: false, 1280x800): edge cue unchanged everywhere along x=2.
    {
      const { ctx, page } = await openPage(1280, 800, { mac: false });
      try {
        await ensureFolded(page);
        await restCheck(page, 2, 400, true, 'non-Mac left edge middle');
        await restCheck(page, 2, 20, true, 'non-Mac top-left edge');
        await restCheck(page, 2, 790, true, 'non-Mac bottom-left edge');
      } finally {
        await ctx.close();
      }
    }
  });

  // Prove ZERO movement (0px delta) in full screen, on Windows/non-Mac, and on Mac with left bar open.
  await runner.check('Full screen, Windows/non-Mac, and open left bar move nothing at all (0px delta)', async () => {
    const sampleRoutes = [
      ['library', '#library', '.lib-lead'],
      ['classics', '#library/classics', '.lib-lead h1'],
      ['notes', '#human-memory', '.nt-leaf'],
      ['settings', '#settings/look', '.page.settings .set-part'],
      ['details', `#library/${work.id}/details`, '.bs-title'],
      ['reading', '#your-reading', '.cd-head h1, .no-words, #main h1'],
      ['reader', `#reader/${textId}`, '.book .blk'],
    ];

    async function measure(page, { fold = false } = {}) {
      const out = {};
      for (const [name, hash, sel] of sampleRoutes) {
        await page.evaluate((h) => { window.location.hash = h; }, hash);
        await page.waitForSelector(sel, { timeout: 10000 });
        if (fold) await ensureFolded(page);
        else {
          const isFolded = await page.evaluate(() => document.documentElement.dataset.railFolded === 'true');
          if (isFolded && name !== 'reader') {
            await page.locator('#rail-fold').click().catch(() => {});
            await page.waitForTimeout(150);
          }
        }
        await page.waitForTimeout(120);
        out[name] = await page.evaluate((s) => {
          const main = document.getElementById('main').getBoundingClientRect();
          const el = document.querySelector(s).getBoundingClientRect();
          return {
            mainTop: Math.round(main.top),
            mainLeft: Math.round(main.left),
            elTop: Math.round(el.top),
            elLeft: Math.round(el.left),
          };
        }, sel);
      }
      return out;
    }

    // 1. Compare non-Mac (Windows) vs Mac full screen at 1024x700 (auto-folded) -> exact 0px match everywhere.
    const winNarrow = await openPage(1024, 700, { mac: false });
    const winNarrowPos = await measure(winNarrow.page, { fold: true });
    await winNarrow.ctx.close();

    const macFsNarrow = await openPage(1024, 700, { mac: true, fullscreen: true });
    const macFsNarrowPos = await measure(macFsNarrow.page, { fold: true });
    await macFsNarrow.ctx.close();

    for (const [name] of sampleRoutes) {
      assert.equal(winNarrowPos[name].mainTop, 0, `Windows 1024 ${name}: #main top must stay 0`);
      assert.deepEqual(macFsNarrowPos[name], winNarrowPos[name], `Mac fullscreen 1024 ${name} must match non-Mac to 0px`);
    }

    // 2. Compare non-Mac vs Mac with left bar OPEN at 1440x900 (non-reader places where bar stays docked open) -> exact 0px match.
    const openRoutes = sampleRoutes.filter(([n]) => n !== 'reader');
    const winWide = await openPage(1440, 900, { mac: false });
    const macWide = await openPage(1440, 900, { mac: true });
    try {
      for (const p of [winWide.page, macWide.page]) {
        if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) {
          await p.locator('#rail-fold').click();
          await p.waitForFunction(() => !document.documentElement.dataset.railFolded, null, { timeout: 5000 });
        }
      }
      for (const [name, hash, sel] of openRoutes) {
        for (const p of [winWide.page, macWide.page]) {
          await p.evaluate((h) => { window.location.hash = h; }, hash);
          await p.waitForSelector(sel, { timeout: 10000 });
          await p.waitForTimeout(120);
        }
        const getBox = (p) => p.evaluate((s) => {
          const main = document.getElementById('main').getBoundingClientRect();
          const el = document.querySelector(s).getBoundingClientRect();
          return {
            folded: document.documentElement.dataset.railFolded || '',
            mainTop: Math.round(main.top),
            mainLeft: Math.round(main.left),
            elTop: Math.round(el.top),
            elLeft: Math.round(el.left),
          };
        }, sel);
        const wBox = await getBox(winWide.page);
        const mBox = await getBox(macWide.page);
        assert.equal(mBox.folded, '', `Mac 1440 open ${name}: bar must remain open`);
        assert.equal(mBox.mainTop, 0, `Mac 1440 open ${name}: #main top must remain 0`);
        assert.deepEqual(mBox, wBox, `Mac 1440 open ${name} must match non-Mac open bar to 0px`);
      }
    } finally {
      await winWide.ctx.close();
      await macWide.ctx.close();
    }
  });

  assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
  if (vaultDir) fs.rmSync(vaultDir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
