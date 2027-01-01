#!/usr/bin/env node
// Evening roughs regressions:
// 1. Opening or closing Ask, Contents, Find, Type, dictionary, or a note never moves the line you are reading,
//    in Scroll and in Pages, folded and open bar (Proof night 1920x1080 type size 20, Mordant day 1280x800, Legenda).
// 2. Library ordered by shelf names each multi-row group once at its first row and keeps its name readable at the top
//    when scrolled out of sight.
// 3. The [[ wikilink menu gives wrapped entries clear room, puts the folder on a quieter line, and keeps the active row in sight.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-evening-roughs-'));
const errors = [];

function seedBook(id, meta, paragraphs) {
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
  const body = paragraphs || Array.from({ length: 24 }, (_, i) =>
    `Paragraph ${i + 1}: The noise outside had ceased, and presently in going out I stopped at the door while the harbour lantern burned steadily across the quiet breakwater and the tall masts stood dark against the mist.`
  ).join('\n\n');
  fs.writeFileSync(path.join(bdir, 'chapters', '01.md'), `# Chapter 1\n\n${body}\n`);
}

// Seed enough books for By shelf multi-row groups: 7 Reading, 7 Finished, 12 Waiting.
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

// Seed notes with long two-line titles across nested folders for [[ menu checks.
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
  const richParagraphs = Array.from({ length: 24 }, (_, i) =>
    `Paragraph ${i + 1}: The noise outside had ceased, and presently in going out I stopped at the door while the harbour lantern burned steadily across the quiet breakwater and the tall masts stood dark against the mist.`
  );
  const epub = createSampleEpub({
    title: 'Harbour Soundings',
    author: 'Ada Wick',
    chapters: [
      { title: 'Chapter One: Low Water at the Mole', body: richParagraphs },
      { title: 'Chapter Two: The Outer Breakwater', body: richParagraphs },
    ],
  });
  const imported = await importEpubApi(srv.baseUrl, epub, 'harbour-soundings.epub');
  const readWorkId = imported.work?.id || imported.id;
  browser = await launchBrowser();

  async function measureReadingOverlays(p, label) {
    await p.waitForSelector('.reading-host .blk');
    await p.waitForTimeout(120);

    const pickTarget = async () => p.evaluate(() => {
      const scroller = document.querySelector('.reading-host > .page-run');
      const host = document.querySelector('.reading-host');
      const sr = (scroller || host).getBoundingClientRect();
      const blks = [...document.querySelectorAll('.reading-host .blk')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 40 && r.height > 12 && r.top >= sr.top + 80 && r.bottom <= sr.bottom - 80;
      });
      // Pick a paragraph in the lower half of the visible window so Ask / Note bottom clamping is exercised too.
      const el = blks[Math.min(blks.length - 1, Math.floor(blks.length * 0.7))] || blks[0];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        block: el.dataset.block,
        x: Math.round(r.left * 10) / 10,
        y: Math.round(r.top * 10) / 10,
        scrollTop: Math.round((scroller?.scrollTop || 0) * 10) / 10,
      };
    });

    const measureBlock = async (blockId) => p.evaluate((bid) => {
      const el = document.querySelector(`.reading-host .blk[data-block="${CSS.escape(bid)}"]`);
      const scroller = document.querySelector('.reading-host > .page-run');
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.left * 10) / 10,
        y: Math.round(r.top * 10) / 10,
        scrollTop: Math.round((scroller?.scrollTop || 0) * 10) / 10,
      };
    }, blockId);

    const selectWordInBlock = async (blockId) => p.evaluate((bid) => {
      const el = document.querySelector(`.reading-host .blk[data-block="${CSS.escape(bid)}"]`);
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walk.nextNode())) {
        const idx = node.textContent.indexOf('stopped');
        if (idx >= 0) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + 7);
          const sel = getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          document.dispatchEvent(new Event('selectionchange'));
          return true;
        }
      }
      return false;
    }, blockId);

    // Scroll down a little in scroll mode so scrollTop > 0 and bottom-of-viewport clamping is active.
    await p.evaluate(() => {
      const scroller = document.querySelector('.reading-host:not(.turning) > .page-run');
      if (scroller) scroller.scrollTop = 180;
    });
    await p.waitForTimeout(80);

    const base = await pickTarget();
    ok(base, `${label}: found visible target paragraph`);

    const checkOverlay = async (name, openFn, closeFn) => {
      const before = await measureBlock(base.block);
      await openFn();
      await p.waitForTimeout(160);
      const during = await measureBlock(base.block);
      const dxOpen = Math.abs(during.x - before.x);
      const dyOpen = Math.abs(during.y - before.y);
      ok(dxOpen <= 0.6 && dyOpen <= 0.6,
        `${label} [${name} open]: text shifted dx=${(during.x - before.x).toFixed(1)} dy=${(during.y - before.y).toFixed(1)} scroll=${before.scrollTop}->${during.scrollTop}`);
      await closeFn();
      await p.waitForTimeout(160);
      const after = await measureBlock(base.block);
      const dxClose = Math.abs(after.x - before.x);
      const dyClose = Math.abs(after.y - before.y);
      ok(dxClose <= 0.6 && dyClose <= 0.6,
        `${label} [${name} close]: text shifted dx=${(after.x - before.x).toFixed(1)} dy=${(after.y - before.y).toFixed(1)} scroll=${before.scrollTop}->${after.scrollTop}`);
    };

    // 1. Ask
    await checkOverlay('Ask', async () => {
      ok(await selectWordInBlock(base.block), `${label}: selected word for Ask`);
      await p.keyboard.press('a');
      await p.waitForSelector('.dlg', { state: 'visible', timeout: 8000 });
    }, async () => {
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.dlg'), null, { timeout: 5000 });
      await p.evaluate(() => getSelection()?.removeAllRanges());
    });

    // 2. Contents
    await checkOverlay('Contents', async () => {
      await p.evaluate(() => {
        const btn = document.querySelector('.read-foot button[title^="Contents"]');
        if (btn && getComputedStyle(btn).display !== 'none') btn.click();
        else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true }));
      });
      await p.waitForFunction(() =>
        Boolean(document.querySelector('.page-panel:not([hidden])'))
        || (document.documentElement.dataset.railFolded !== 'true' && Boolean(document.querySelector('#rail-here .rh-list'))),
      null, { timeout: 5000 });
    }, async () => {
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.page-panel:not([hidden])'), null, { timeout: 5000 });
    });

    // 3. Find
    await checkOverlay('Find', async () => {
      await p.keyboard.press('Control+f');
      await p.waitForSelector('.page-panel:not([hidden]) input', { timeout: 5000 });
    }, async () => {
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.page-panel:not([hidden])'), null, { timeout: 5000 });
    });

    // 4. Type
    await checkOverlay('Type', async () => {
      await p.evaluate(() => document.querySelector('.read-foot button[title^="Type"]')?.click());
      await p.waitForSelector('.type-sheet:not([hidden])', { timeout: 5000 });
    }, async () => {
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.type-sheet:not([hidden])'), null, { timeout: 5000 });
    });

    // 5. Dictionary
    await checkOverlay('Dictionary', async () => {
      ok(await selectWordInBlock(base.block), `${label}: selected word for Dictionary`);
      await p.keyboard.press('w');
      await p.waitForSelector('.word-leaf:not([hidden])', { timeout: 8000 });
    }, async () => {
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.word-leaf:not([hidden])'), null, { timeout: 5000 });
      await p.evaluate(() => getSelection()?.removeAllRanges());
    });

    // 6. Notes
    await checkOverlay('Notes', async () => {
      ok(await selectWordInBlock(base.block), `${label}: selected word for Note`);
      await p.keyboard.press('n');
      await p.waitForSelector('.note .nt', { timeout: 5000 });
    }, async () => {
      await p.keyboard.press('Escape');
      await p.waitForTimeout(80);
      await p.evaluate(() => getSelection()?.removeAllRanges());
    });
  }

  await runner.check('Reader: opening/closing Ask, Contents, Find, Type, dictionary, notes moves text 0px (Proof night 1920x1080 type size 20)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const p = await ctx.newPage();
    p.setDefaultTimeout(20000);
    p.on('pageerror', (e) => errors.push(e.message));
    try {
      for (const [modeName, flow, keepBar] of [
        ['Proof scroll folded', 'scroll', false],
        ['Proof scroll bar-open', 'scroll', true],
        ['Proof pages folded', 'pages', false],
        ['Proof pages bar-open', 'pages', true],
      ]) {
        await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${readWorkId}`, { timeout: 45000 });
        await p.waitForSelector('.reading-host .blk');
        await p.evaluate(async ([fl, keep]) => {
          const prev = window.AX.store.get('type', {});
          window.AX.store.set('type', { ...prev, turned: fl === 'pages', size: 20 }, { immediate: true });
          window.AX.store.set('nav.keep.reader', keep, { immediate: true });
          await window.AX.store.settled();
        }, [flow, keepBar]);
        await p.reload({ waitUntil: 'load' });
        await p.waitForSelector('.reading-host .blk');
        await p.waitForFunction((keep) => keep
          ? document.documentElement.dataset.railFolded !== 'true'
          : document.documentElement.dataset.railFolded === 'true',
        keepBar, { timeout: 8000 });
        await measureReadingOverlays(p, modeName);
      }
    } finally {
      await ctx.close();
    }
  });

  await runner.check('Reader: overlays move text 0px in Mordant day 1280x800 and Legenda day 1280x800', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const p = await ctx.newPage();
    p.setDefaultTimeout(20000);
    p.on('pageerror', (e) => errors.push(e.message));
    try {
      for (const [theme, flow] of [['mordant', 'scroll'], ['mordant', 'pages'], ['legenda', 'scroll'], ['legenda', 'pages']]) {
        await p.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#reader/${readWorkId}`, { timeout: 45000 });
        await p.waitForSelector('.reading-host .blk');
        await p.evaluate(async (fl) => {
          const prev = window.AX.store.get('type', {});
          window.AX.store.set('type', { ...prev, turned: fl === 'pages' }, { immediate: true });
          window.AX.store.set('nav.keep.reader', false, { immediate: true });
          await window.AX.store.settled();
        }, flow);
        await p.reload({ waitUntil: 'load' });
        await p.waitForSelector('.reading-host .blk');
        await measureReadingOverlays(p, `${theme} ${flow}`);
      }
    } finally {
      await ctx.close();
    }
  });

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
        await p.evaluate((sz) => {
          window.AX.store.set('libSort', 'room');
          window.AX.store.set('libShow', 'all');
          if (sz) window.AX.store.set('read.size', sz);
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

          // Find a continuation row (a row whose group started on an earlier row) and scroll so that row is at the top.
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

          // Scroll back to 0: pin must hide again.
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

        // Move down 9 entries and verify the active entry stays cleanly in sight inside the listbox.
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
