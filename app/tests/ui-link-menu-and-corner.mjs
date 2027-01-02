#!/usr/bin/env node
// 1. Notes [[ wikilink menu gives wrapped entries clear room, puts the folder on a quieter line below
//    the title, and keeps the active row in sight while stepping with arrow keys.
// 2. Folded "Show navigation" button (#rail-fold) never lies over a page title across Proof night
//    1920x1080, Mordant day 1280x800, Legenda day 1280x800, and narrow 720x900.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-link-menu-'));
const errors = [];

const noteEntries = [
  ['Research/Optics/Fraunhofer Diffraction and Spectral Lines Along the Harbour Pier.md', '# Fraunhofer Diffraction and Spectral Lines Along the Harbour Pier\n\nNotes on dispersion.\n'],
  ['Research/Optics/Chromatic Aberration in Nineteenth-Century Marine Telescopes.md', '# Chromatic Aberration in Nineteenth-Century Marine Telescopes\n\nGlass pairs.\n'],
  ['Research/Cartography/Tidal Currents and Soundings of the Outer Breakwater Basin.md', '# Tidal Currents and Soundings of the Outer Breakwater Basin\n\nDepth figures.\n'],
  ['Research/Cartography/Mercator Projections and Rhumb Lines in Coastal Pilot Books.md', '# Mercator Projections and Rhumb Lines in Coastal Pilot Books\n\nCharts.\n'],
  ['Drafts/Harbour/Observations on Low Water at the Stone Mole in Late Autumn.md', '# Observations on Low Water at the Stone Mole in Late Autumn\n\nDraft.\n'],
  ['Drafts/Harbour/Inventory of Lantern Oil, Wicks, and Brass Reflectors for Winter.md', '# Inventory of Lantern Oil, Wicks, and Brass Reflectors for Winter\n\nSupplies.\n'],
  ['Drafts/Letters/Reply to the Hydrographer Regarding the Revised Barometer Tables.md', '# Reply to the Hydrographer Regarding the Revised Barometer Tables\n\nLetter.\n'],
  ['Drafts/Letters/Marginalia Collected From the Reading Room Edition of Joseph Conrad.md', '# Marginalia Collected From the Reading Room Edition of Joseph Conrad\n\nQuotes.\n'],
  ['Archive/Fieldwork/Soundings Taken Between the Old Lighthouse and the North Shoal.md', '# Soundings Taken Between the Old Lighthouse and the North Shoal\n\nLog.\n'],
  ['Archive/Fieldwork/Meteorological Register Kept During the November Equinoctial Gale.md', '# Meteorological Register Kept During the November Equinoctial Gale\n\nReadings.\n'],
  ['Archive/Indexes/Consolidated Catalogue of Maritime Dictionaries and Glossaries.md', '# Consolidated Catalogue of Maritime Dictionaries and Glossaries\n\nIndex.\n'],
  ['Archive/Indexes/Chronological Register of Shipwrecks Along the Eastern Headland.md', '# Chronological Register of Shipwrecks Along the Eastern Headland\n\nDates.\n'],
  ['Scratchpad.md', '# Scratchpad\n\nFirst line of notes.\n'],
];
for (const [rel, content] of noteEntries) {
  const full = path.join(dir, 'memory', 'notes', rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

let srv = null, browser = null;
try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  const epub = createSampleEpub({
    title: 'Harbour Soundings',
    author: 'Ada Wick',
    chapters: [{ title: 'Chapter One: Low Water at the Mole', body: ['Salt air over the breakwater.'] }],
  });
  const imported = await importEpubApi(srv.baseUrl, epub, 'harbour-soundings.epub');
  const readWorkId = imported.work?.id || imported.id;
  browser = await launchBrowser();

  await runner.check('Notes [[ menu: clear spacing, quieter folder line below title, active row stays in sight', async () => {
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    for (const cfg of [
      { theme: 'proof', light: 'night', vp: { width: 1920, height: 1080 } },
      { theme: 'mordant', light: 'day', vp: { width: 1280, height: 800 } },
      { theme: 'legenda', light: 'day', vp: { width: 1280, height: 800 } },
    ]) {
      const ctx = await browser.newContext({ viewport: cfg.vp, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const p = await ctx.newPage();
      p.setDefaultTimeout(20000);
      p.on('pageerror', (e) => errors.push(e.message));
      try {
        await p.goto(`${srv.baseUrl}/ui/index.html?theme=${cfg.theme}&light=${cfg.light}&nohint#human-memory/n/${encodeURIComponent('Scratchpad.md')}`, { timeout: 45000 });
        await p.locator('.sheet .md-block', { hasText: 'First line of notes.' }).click();
        await p.locator('.sheet .md-edit:focus').waitFor({ state: 'visible', timeout: 5000 });
        await p.keyboard.press('End');
        await p.keyboard.type(' [[');
        await p.waitForSelector('.sheet-links button');

        const initial = await p.evaluate(() => {
          const list = document.querySelector('.sheet-links');
          const btns = [...list.querySelectorAll('button')];
          const lr = list.getBoundingClientRect();
          const gaps = [];
          let stackedOk = true;
          let folderQuieter = true;
          for (let i = 0; i < btns.length; i++) {
            const b = btns[i];
            const br = b.getBoundingClientRect();
            const cs = getComputedStyle(b);
            if (parseFloat(cs.paddingTop) < 5 || parseFloat(cs.paddingBottom) < 5) gaps.push(`tight pad on ${i}: ${cs.paddingTop}/${cs.paddingBottom}`);
            if (i > 0) {
              const prev = btns[i - 1].getBoundingClientRect();
              if (br.top < prev.bottom - 0.5) gaps.push(`overlap ${i - 1}/${i}`);
            }
            const nameEl = b.querySelector('.sl-name');
            const whereEl = b.querySelector('.sl-where');
            if (nameEl && whereEl) {
              const nr = nameEl.getBoundingClientRect();
              const wr = whereEl.getBoundingClientRect();
              if (wr.top < nr.bottom - 1) stackedOk = false;
              const nSize = parseFloat(getComputedStyle(nameEl).fontSize);
              const wSize = parseFloat(getComputedStyle(whereEl).fontSize);
              const wOp = parseFloat(getComputedStyle(whereEl).opacity);
              if (!(wSize <= nSize && wOp < 0.95)) folderQuieter = false;
            }
          }
          return {
            count: btns.length,
            scrolls: list.scrollHeight > list.clientHeight + 2,
            gaps,
            stackedOk,
            folderQuieter,
            listHeight: Math.round(lr.height),
          };
        });

        ok(initial.count >= 8, `${cfg.theme}: expected >= 8 link suggestions, got ${initial.count}`);
        equal(initial.gaps, [], `${cfg.theme}: spacing/overlap issues: ${JSON.stringify(initial.gaps)}`);
        ok(initial.stackedOk, `${cfg.theme}: folder line stands below note name`);
        ok(initial.folderQuieter, `${cfg.theme}: folder line is quieter than note name`);
        ok(initial.scrolls, `${cfg.theme}: long menu scrolls inside bounded height (${initial.listHeight}px)`);

        for (let k = 0; k < 9; k++) await p.keyboard.press('ArrowDown');
        const activePos = await p.evaluate(() => {
          const list = document.querySelector('.sheet-links');
          const on = list.querySelector('button.on');
          const lr = list.getBoundingClientRect();
          const or = on.getBoundingClientRect();
          return {
            scrollTop: list.scrollTop,
            inView: or.top >= lr.top - 1 && or.bottom <= lr.bottom + 1,
            selected: on.getAttribute('aria-selected'),
          };
        });
        ok(activePos.inView, `${cfg.theme}: active entry must remain in sight after ArrowDown (${JSON.stringify(activePos)})`);
        equal(activePos.selected, 'true', `${cfg.theme}: active entry carries aria-selected=true`);
      } finally {
        await ctx.close();
      }
    }
  });

  await runner.check('Folded "Show navigation" button never lies over a title (Proof night 1920x1080, Mordant day 1280x800, Legenda, narrow 720x900)', async () => {
    for (const cfg of [
      { theme: 'proof', light: 'night', vp: { width: 1920, height: 1080 } },
      { theme: 'mordant', light: 'day', vp: { width: 1280, height: 800 } },
      { theme: 'legenda', light: 'day', vp: { width: 1280, height: 800 } },
      { theme: 'proof', light: 'night', vp: { width: 720, height: 900 } },
    ]) {
      const ctx = await browser.newContext({ viewport: cfg.vp, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const p = await ctx.newPage();
      p.setDefaultTimeout(20000);
      p.on('pageerror', (e) => errors.push(e.message));
      try {
        await p.goto(`${srv.baseUrl}/ui/index.html?theme=${cfg.theme}&light=${cfg.light}&nohint#library`, { timeout: 45000 });
        await p.waitForSelector('.page.library .shelf');
        if (await p.evaluate(() => document.documentElement.dataset.railFolded !== 'true')) {
          await p.locator('#rail-fold').click();
          await p.waitForFunction(() => document.documentElement.dataset.railFolded === 'true', null, { timeout: 5000 });
        }
        const places = [
          ['#library', '.page.library .lib-lead h1'],
          [`#library/${readWorkId}/details`, '.page.library.book-sheet .bs-title'],
          [`#reader/${readWorkId}`, '.reading-host .text-head'],
          [`#human-memory/n/${encodeURIComponent('Scratchpad.md')}`, '.nts .ns-title, .nts .nc-top'],
          ['#your-reading', '.cd-page .cd-head h1'],
          ['#settings/look', '.page.settings h1, .page.settings .set-nav'],
        ];
        for (const [hash, sel] of places) {
          await p.evaluate((h) => window.AX.go(h), hash);
          await p.waitForSelector(sel, { timeout: 10000 });
          await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          const overlap = await p.evaluate(() => {
            const btn = document.getElementById('rail-fold');
            if (!btn || btn.hidden) return null;
            const cs = getComputedStyle(btn);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.05) return null;
            const br = btn.getBoundingClientRect();
            if (br.width < 1 || br.height < 1) return null;
            const hits = [];
            for (const el of document.querySelectorAll('#main h1, #main h2, #main .bs-title, #main .ns-title, #main .text-head, #main .tb-title-text, #main .sh-work-title')) {
              const ecs = getComputedStyle(el);
              if (el.hidden || ecs.display === 'none' || ecs.visibility === 'hidden' || ecs.clipPath === 'inset(50%)') continue;
              const er = el.getBoundingClientRect();
              if (er.width < 2 || er.height < 2) continue;
              const ox = Math.min(br.right, er.right) - Math.max(br.left, er.left);
              const oy = Math.min(br.bottom, er.bottom) - Math.max(br.top, er.top);
              if (ox > 1 && oy > 1) {
                hits.push({ tag: el.className || el.tagName, text: el.textContent.trim().slice(0, 40), ox: Math.round(ox), oy: Math.round(oy) });
              }
            }
            return hits;
          });
          equal(overlap || [], [], `${cfg.theme} ${cfg.vp.width}x${cfg.vp.height} ${hash}: Show navigation overlapped title: ${JSON.stringify(overlap)}`);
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
