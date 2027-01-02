#!/usr/bin/env node
// The all-notes catalogue: recent notes in front with their first line, folders as their own columns below,
// consistent dates, every row dated, two-line titles with date on line one, loose notes without an invented
// folder name, folder order following the left bar, keyboard order, empty/small/large shapes, and 5,000-note speed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, bigSrv = null, browser = null;

function writeNote(root, rel, content, mtimeMs) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  if (mtimeMs != null) {
    const dt = new Date(mtimeMs);
    fs.utimesSync(abs, dt, dt);
  }
}

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  fs.mkdirSync(root, { recursive: true });
  const getJson = async (url) => {
    const r = await fetch(srv.baseUrl + url, { headers: srv.headers });
    assert.equal(r.status, 200, `${url}: ${r.status}`);
    return r.json();
  };

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
  page.on('pageerror', e => errors.push(e.message));

  const openNotes = async (theme = 'proof', light = 'night') => {
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=left&theme=${theme}&light=${light}#human-memory`);
    await page.waitForSelector('.page.mind');
  };

  // 1. 0 notes: warm invitation, no empty catalogue frame
  await runner.check('0 notes invites you to write with no empty frame', async () => {
    await openNotes('proof', 'night');
    await page.waitForSelector('.fp-newest .mind-empty button.mbt.main.big');
    const state = await page.evaluate(() => ({
      heading: document.querySelector('.fp-newest .mind-empty h1')?.textContent?.trim(),
      btn: document.querySelector('.fp-newest .mind-empty button.mbt.main.big')?.textContent?.trim(),
      hasCat: Boolean(document.querySelector('.fp-cat')),
      hasGrid: Boolean(document.querySelector('.cat-grid')),
    }));
    assert.equal(state.heading, 'Notes');
    assert.equal(state.btn, 'New note');
    assert.equal(state.hasCat, false, 'empty archive must not render catalogue frame');
    assert.equal(state.hasGrid, false, 'empty archive must not render folder grid');
  });

  // 2. 3 notes and 1 folder
  await runner.check('3 notes and 1 folder lay out cleanly without empty groups', async () => {
    const now = Date.now();
    writeNote(root, 'Field/First.md', '# First\n\nMorning fog over the pier.\n', now - 1000 * 60 * 30);
    writeNote(root, 'Field/Second.md', '# Second\n\nSounding lead packed with tallow.\n', now - 1000 * 60 * 60 * 4);
    writeNote(root, 'Loose One.md', '# Loose One\n\nStanding outside any folder.\n', now - 560 * 86400_000);
    await getJson('/api/notes/tree?sync=1');

    await openNotes('proof', 'night');
    await page.waitForSelector('.fp-cat .cat-recent[data-count="3"]');
    const three = await page.evaluate(() => ({
      leads: document.querySelectorAll('.cat-lead').length,
      grids: document.querySelectorAll('.cat-grid').length,
      total: document.querySelector('.cat-total')?.textContent?.trim(),
      whens: [...document.querySelectorAll('.cat-lead .fp-when')].map(el => el.textContent.trim()),
    }));
    assert.equal(three.leads, 3);
    assert.equal(three.grids, 0, '3 notes all fit in recent without an empty folder grid');
    assert.equal(three.total, '3 notes');
    must(/^\d{1,2} [A-Z][a-z]+$/.test(three.whens[0]), 'recent slip should be day+month: ' + three.whens[0]);
    must(/^[A-Z][a-z]+ \d{4}$/.test(three.whens[2]), '18-month slip should be month+year: ' + three.whens[2]);

    // Grow Field to 10 notes + keep 1 loose note older than the 4 newest
    for (let i = 3; i <= 10; i++) {
      writeNote(root, `Field/Entry ${i}.md`, `# Entry ${i}\n\nField log number ${i}.\n`, now - 1000 * 60 * 60 * (24 * i));
    }
    writeNote(root, 'Loose One.md', '# Loose One\n\nStanding outside any folder.\n', now - 1000 * 60 * 60 * 24 * 30);
    await getJson('/api/notes/tree?sync=1');

    await openNotes('proof', 'night');
    await page.waitForSelector('.cat-grid[data-folders="1"]');
    const oneFolder = await page.evaluate(() => ({
      folders: document.querySelectorAll('.cat-leaf').length,
      looseItems: [...document.querySelectorAll('.cat-loose .cat-item b')].map(el => el.textContent.trim()),
      looseHeading: document.querySelector('.cat-loose h2, .cat-loose h3, .cat-loose .cat-dir-name'),
    }));
    assert.equal(oneFolder.folders, 1);
    assert.deepEqual(oneFolder.looseItems, ['Loose One']);
    assert.equal(oneFolder.looseHeading, null, 'loose notes must have no invented folder name');
  });

  // 3. Dates, every row dated, 2-line wrapping with date on line 1, aligned 3-line/bare slips, loose notes, sort order, keyboard
  await runner.check('dates, every row dated, wrapping titles, aligned slips (3-line & bare), and loose notes', async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    const now = Date.now();
    const DAY = 86400_000;

    // 4 newest slips: 3-line long title, bare empty-body note, 4 months ago (day+month), 5 months ago (day+month)
    // Plus 2nd sub-check verifies an 18-month slip shows Month YYYY too.
    writeNote(
      root,
      'Zebra/Deep/A Deliberately Long Three-Line Heading That Wraps Across Narrow Slips Cleanly.md',
      '# A Deliberately Long Three-Line Heading That Wraps Across Narrow Slips Cleanly\n\nFirst line of the newest note in Zebra.\n',
      now - 1000 * 60 * 15,
    );
    writeNote(root, 'Alpha/Bare Note.md', '', now - 2 * DAY);
    writeNote(root, 'Beta/Four Months Back.md', '# Four Months Back\n\nWritten within the last twelve months.\n', now - 120 * DAY);
    writeNote(root, 'Gamma/Recent Note.md', '# Recent Note\n\nAlso written within the last twelve months.\n', now - 150 * DAY);

    // Folder Alpha with sub-folders and > 7 entries (including a long 2-line title, <12m notes, and >12m notes)
    writeNote(root, 'Alpha/Coast/Headland Walk — Low Spring Tide and Outer Bar Soundings.md', '# Headland Walk — Low Spring Tide and Outer Bar Soundings\n\nKelp clear off the granite.\n', now - 180 * DAY);
    for (let i = 1; i <= 9; i++) {
      const age = i <= 4 ? (190 + i * 10) * DAY : (450 + i * 25) * DAY;
      const sub = i % 2 === 0 ? 'Coast' : 'Weather';
      writeNote(root, `Alpha/${sub}/Alpha Note ${i}.md`, `# Alpha Note ${i}\n\nLine ${i}.\n`, now - age);
    }
    // Folder Beta and Folder Zebra (Zebra has newest note overall -> comes first when sorted by Last change)
    for (let i = 1; i <= 4; i++) {
      writeNote(root, `Beta/Beta Note ${i}.md`, `# Beta Note ${i}\n\nBeta body ${i}.\n`, now - (210 + i * 15) * DAY);
      writeNote(root, `Zebra/Zebra Note ${i}.md`, `# Zebra Note ${i}\n\nZebra body ${i}.\n`, now - (500 + i * 20) * DAY);
    }
    // Loose root notes older than top 4
    writeNote(root, 'Working Desk.md', '# Working Desk\n\nOpen threads.\n', now - 600 * DAY);
    writeNote(root, 'Questions to Check.md', '# Questions to Check\n\nColza oil or paraffin.\n', now - 610 * DAY);

    await getJson('/api/notes/tree?sync=1');
    await openNotes('proof', 'night');
    await page.waitForSelector('.fp-cat .cat-leaf');

    const check = await page.evaluate(() => {
      const leads = [...document.querySelectorAll('.cat-lead')];
      const leadData = leads.map(el => {
        const titleEl = el.querySelector('b');
        const openingEl = el.querySelector('.fp-opening');
        const whenEl = el.querySelector('.fp-when');
        return {
          title: titleEl?.textContent?.trim(),
          titleTop: titleEl?.getBoundingClientRect().top,
          bare: el.classList.contains('is-bare'),
          hasOpening: Boolean(openingEl),
          when: whenEl?.textContent?.trim(),
        };
      });

      const items = [...document.querySelectorAll('.cat-item')];
      const missingDates = items.filter(el => !el.querySelector('.fp-when')?.textContent?.trim()).length;
      const longItem = items.find(el => el.querySelector('b')?.textContent?.includes('Headland Walk'));
      const longMetrics = longItem ? (() => {
        const bRect = longItem.querySelector('b').getBoundingClientRect();
        const wRect = longItem.querySelector('.fp-when').getBoundingClientRect();
        return { bTop: bRect.top, bHeight: bRect.height, wTop: wRect.top, wHeight: wRect.height, wText: longItem.querySelector('.fp-when').textContent.trim() };
      })() : null;

      const folderNames = [...document.querySelectorAll('.cat-leaf .cat-dir-name')].map(el => el.textContent.trim());
      const looseNames = [...document.querySelectorAll('.cat-loose .cat-item b')].map(el => el.textContent.trim());
      const looseHeading = document.querySelector('.cat-loose h2, .cat-loose h3, .cat-loose .cat-dir-name');
      const alphaDates = [...document.querySelectorAll('.cat-leaf[data-folder="Alpha"] .cat-item .fp-when')].map(el => el.textContent.trim());

      return { leadData, missingDates, longMetrics, folderNames, looseNames, hasLooseHeading: Boolean(looseHeading), alphaDates };
    });

    const dayMonthRe = /^\d{1,2} [A-Z][a-z]+$/;
    const monthYearRe = /^[A-Z][a-z]+ \d{4}$/;

    // Slips: all four within 12 months show day + month (consistent manner across the row)
    for (let i = 0; i < 4; i++) {
      must(dayMonthRe.test(check.leadData[i].when), `recent slip ${i} should be day+month: ` + check.leadData[i].when);
    }

    // Slips: titles all start at the same Y height in the 4-up row
    const top0 = check.leadData[0].titleTop;
    for (let i = 1; i < check.leadData.length; i++) {
      must(Math.abs(check.leadData[i].titleTop - top0) <= 2, `slip ${i} title top ${check.leadData[i].titleTop} != ${top0}`);
    }
    // Bare note slip has no opening element (no empty hole)
    const bareSlip = check.leadData.find(x => x.title === 'Bare Note');
    must(bareSlip && bareSlip.bare && !bareSlip.hasOpening, 'bare note slip should have no opening: ' + JSON.stringify(bareSlip));

    // Every catalogue row has its date
    assert.equal(check.missingDates, 0, 'every catalogue row must show its date');
    must(check.alphaDates.some(d => dayMonthRe.test(d)) && check.alphaDates.some(d => monthYearRe.test(d)),
      'folder list should use day+month for <12m and month+year for older: ' + JSON.stringify(check.alphaDates));

    // Wrapping 2-line title keeps date aligned to line 1
    must(check.longMetrics, 'long title row missing');
    must(Math.abs(check.longMetrics.wTop - check.longMetrics.bTop) <= 8, 'date not aligned to first line of wrapped title: ' + JSON.stringify(check.longMetrics));

    // Loose notes at the end without an invented folder name
    assert.deepEqual(check.looseNames.sort(), ['Questions to Check', 'Working Desk']);
    assert.equal(check.hasLooseHeading, false, 'loose group must have no invented folder name');

    // Folders sorted by Name initially
    assert.deepEqual(check.folderNames, ['Alpha', 'Beta', 'Gamma', 'Zebra']);

    // Every dated element carries a machine-readable ISO calendar date
    const badDatetime = await page.evaluate(() => [...document.querySelectorAll('.fp-when')]
      .map(el => el.getAttribute('datetime') || '')
      .filter(v => !/^\d{4}-\d{2}-\d{2}$/.test(v)));
    assert.deepEqual(badDatetime, [], 'every .fp-when should have a YYYY-MM-DD datetime attribute');
  });

  // 3b. Sub-folder overflow (+N more), newly made empty folders, and expanded loose notes surviving external arrival with focus
  await runner.check('sub-folder overflow says more, empty folders are findable, and expanded loose list keeps rows and focus when a note arrives', async () => {
    const now = Date.now();
    const DAY = 86400_000;
    // Give Alpha 8 direct sub-folders (Coast and Weather already exist; add 6 more)
    for (let i = 1; i <= 6; i++) {
      writeNote(root, `Alpha/Sub-${String(i).padStart(2, '0')}/Item.md`, `# Sub ${i}\n\nBody.\n`, now - (300 + i) * DAY);
    }
    // Create 35 loose notes older than top 4 so loose section has > 21 rows
    for (let i = 1; i <= 35; i++) {
      writeNote(root, `Loose-${String(i).padStart(2, '0')}.md`, `# Loose ${i}\n\nLoose body ${i}.\n`, now - (620 + i) * DAY);
    }
    await getJson('/api/notes/tree?sync=1');
    await openNotes('proof', 'night');
    await page.waitForSelector('.cat-leaf[data-folder="Alpha"] .cat-sub-more');

    // Sub-folder overflow: 5 named sub-folders + "+3 more" link to Alpha
    const subInfo = await page.evaluate(() => {
      const leaf = document.querySelector('.cat-leaf[data-folder="Alpha"]');
      const subs = [...leaf.querySelectorAll('.cat-sub:not(.cat-sub-more)')].map(a => a.textContent.trim());
      const more = leaf.querySelector('.cat-sub-more');
      return { subs, moreText: more?.textContent?.trim(), moreHref: more?.getAttribute('href') };
    });
    assert.equal(subInfo.subs.length, 5, 'should display 5 sub-folders: ' + JSON.stringify(subInfo));
    assert.equal(subInfo.moreText, '+3 more', 'should report remaining sub-folders');
    assert.equal(subInfo.moreHref, '#human-memory/f/Alpha', '+3 more should link to the folder');

    // Create a brand-new empty folder from the left bar while on the catalogue: it appears live without reload
    await page.locator('button.nc-make', { hasText: 'New folder' }).click();
    const nameInput = page.locator('input.nc-name');
    await nameInput.waitFor();
    await nameInput.fill('Empty New');
    await nameInput.press('Enter');
    await page.waitForSelector('.cat-leaf[data-folder="Empty New"]');
    const emptyInfo = await page.evaluate(() => {
      const leaf = document.querySelector('.cat-leaf[data-folder="Empty New"]');
      return {
        name: leaf?.querySelector('.cat-dir-name')?.textContent?.trim(),
        count: leaf?.querySelector('.cat-dir-count')?.textContent?.trim(),
        href: leaf?.querySelector('.cat-dir-head')?.getAttribute('href'),
      };
    });
    assert.deepEqual(emptyInfo, { name: 'Empty New', count: '0', href: '#human-memory/f/Empty%20New' });

    // Expand loose notes beyond 21 rows, focus row #25, then write a new note externally on disk
    const initialLoose = await page.locator('.cat-loose .cat-item').count();
    assert.equal(initialLoose, 21, 'initial loose rows should be 21');
    const looseMore = page.locator('.cat-loose button.cat-more');
    await looseMore.waitFor();
    await looseMore.click();
    await page.waitForFunction(() => document.querySelectorAll('.cat-loose .cat-item').length >= 35);

    // Focus the 25th loose note (beyond the initial 21)
    const targetRow = page.locator('.cat-loose .cat-item').nth(24);
    const targetHref = await targetRow.getAttribute('href');
    await targetRow.focus();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('href')), targetHref, 'focus should be on row 25');

    // Write a new note directly on disk so the server watcher fires `elsewhere` and redraws the catalogue
    writeNote(root, 'Arrived Outside.md', '# Arrived Outside\n\nWritten by another program.\n', Date.now() + 5000);
    await waitForCondition(async () => {
      return page.evaluate(() => [...document.querySelectorAll('.cat-lead b')].some(b => b.textContent.trim() === 'Arrived Outside'));
    }, { timeout: 15000, label: 'catalogue redraws when external note arrives' });

    const after = await page.evaluate(() => ({
      looseCount: document.querySelectorAll('.cat-loose .cat-item').length,
      focusedHref: document.activeElement?.getAttribute?.('href') || null,
    }));
    must(after.looseCount >= 35, `loose list folded back after external arrival: ${after.looseCount}`);
    assert.equal(after.focusedHref, targetHref, 'focus should remain on the expanded row after redraw');

    // Clean up extra fixtures so subsequent tests (#4, #5, #6) see the original 4-folder set
    fs.rmSync(path.join(root, 'Empty New'), { recursive: true, force: true });
    for (let i = 1; i <= 6; i++) fs.rmSync(path.join(root, `Alpha/Sub-${String(i).padStart(2, '0')}`), { recursive: true, force: true });
    for (let i = 1; i <= 35; i++) fs.rmSync(path.join(root, `Loose-${String(i).padStart(2, '0')}.md`), { force: true });
    fs.rmSync(path.join(root, 'Arrived Outside.md'), { force: true });
    await getJson('/api/notes/tree?sync=1');
    await openNotes('proof', 'night');
    await page.waitForSelector('.fp-cat .cat-leaf[data-folder="Alpha"]');
  });

  // 4. Folder order follows left bar (Name <-> Last change)
  await runner.check('folder order follows the left bar sort toggle (Name and Last change)', async () => {
    const sortBtn = page.locator('.nc-sort');
    await sortBtn.waitFor();
    assert.equal((await sortBtn.textContent()).trim(), 'Name');
    await sortBtn.click();
    await page.waitForFunction(() => document.querySelector('.fp-cat')?.dataset?.sort === 'updated');
    assert.equal((await sortBtn.textContent()).trim(), 'Last change', 'sort button label should switch to Last change');
    const byUpdated = await page.evaluate(() => [...document.querySelectorAll('.cat-leaf .cat-dir-name')].map(el => el.textContent.trim()));
    assert.equal(byUpdated[0], 'Zebra', 'Zebra (most recently edited) should stand first under Last change: ' + JSON.stringify(byUpdated));

    await sortBtn.click();
    await page.waitForFunction(() => document.querySelector('.fp-cat')?.dataset?.sort === 'name');
    assert.equal((await sortBtn.textContent()).trim(), 'Name', 'sort button label should switch back to Name');
    const byName = await page.evaluate(() => [...document.querySelectorAll('.cat-leaf .cat-dir-name')].map(el => el.textContent.trim()));
    assert.deepEqual(byName, ['Alpha', 'Beta', 'Gamma', 'Zebra']);
  });

  // 5. Keyboard order (folder name -> sub-folders -> entries -> more), visible focus, one press opens
  await runner.check('keyboard order is folder name, sub-folders, entries, more; visible focus; Enter opens in one press', async () => {
    const order = await page.evaluate(() => {
      const leaf = document.querySelector('.cat-leaf[data-folder="Alpha"]');
      return [...leaf.querySelectorAll('a[href]')].map(a => {
        if (a.classList.contains('cat-dir-head')) return 'folder';
        if (a.classList.contains('cat-sub')) return 'sub';
        if (a.classList.contains('cat-item')) return 'entry';
        if (a.classList.contains('cat-more')) return 'more';
        return 'other';
      });
    });
    assert.equal(order[0], 'folder', 'folder name must come first: ' + JSON.stringify(order));
    const firstSub = order.indexOf('sub');
    const lastSub = order.lastIndexOf('sub');
    const firstEntry = order.indexOf('entry');
    const lastEntry = order.lastIndexOf('entry');
    const moreIdx = order.indexOf('more');
    must(firstSub === 1 && lastSub < firstEntry && lastEntry < moreIdx && moreIdx === order.length - 1,
      'expected folder -> sub* -> entry* -> more, got: ' + JSON.stringify(order));

    // Tab through Alpha leaf from folder name to first entry, verify visible focus, press Enter once to open
    await page.locator('.cat-leaf[data-folder="Alpha"] .cat-dir-head').focus();
    const steps = [];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        const cs = el ? getComputedStyle(el) : null;
        const ring = cs && (cs.outlineStyle !== 'none' || (cs.boxShadow && cs.boxShadow !== 'none'));
        return { cls: el?.className || '', href: el?.getAttribute?.('href') || '', ring };
      });
      steps.push(info);
      if (info.cls.includes('cat-item')) break;
    }
    const focusedEntry = steps.at(-1);
    must(focusedEntry?.cls.includes('cat-item'), 'Tab did not reach first entry: ' + JSON.stringify(steps));
    must(focusedEntry.ring, 'focused catalogue entry needs visible focus ring: ' + JSON.stringify(focusedEntry));

    await page.keyboard.press('Enter');
    await page.waitForSelector('.ns-body .sheet');
    must(page.url().includes('#human-memory/n/Alpha/'), 'Enter should open the focused note directly: ' + page.url());
  });

  // 6. Seven themes at 1280x800 with left bar open
  await runner.check('fits cleanly at 1280x800 with bar open in Proof, Mordant, Legenda, Selvedge, Tacet, Fair Sheet, and Habitus', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const themes = [
      ['proof', 'night'],
      ['mordant', 'day'],
      ['legenda', 'day'],
      ['selvedge', 'day'],
      ['tacet', 'day'],
      ['fairsheet', 'day'],
      ['habitus', 'day'],
    ];
    for (const [theme, light] of themes) {
      await openNotes(theme, light);
      await page.waitForSelector('.fp-cat .cat-leaf');
      const m = await page.evaluate(() => {
        const scroller = document.querySelector('.fp-cat');
        const rail = document.getElementById('head')?.getBoundingClientRect();
        const sRect = scroller.getBoundingClientRect();
        const overflow = scroller.scrollWidth - scroller.clientWidth;
        const leadOut = [...document.querySelectorAll('.cat-lead')].some(el => {
          const r = el.getBoundingClientRect();
          return r.left < sRect.left - 1 || r.right > sRect.right + 1;
        });
        const overlapDate = [...document.querySelectorAll('.cat-item')].some(el => {
          const b = el.querySelector('b')?.getBoundingClientRect();
          const w = el.querySelector('.fp-when')?.getBoundingClientRect();
          return b && w && b.right > w.left + 1;
        });
        return { railW: rail?.width || 0, overflow, leadOut, overlapDate };
      });
      must(m.railW >= 180, `${theme}: left bar should be open at 1280x800 (width ${m.railW})`);
      must(m.overflow <= 2, `${theme}: horizontal overflow ${m.overflow}px`);
      must(!m.leadOut, `${theme}: recent slip overflows container`);
      must(!m.overlapDate, `${theme}: title overlaps date in a row`);
    }
  });

  // 7. 5,000 notes across 40 folders including one 2,000-note folder; openings read ONLY for 4 newest; measure speed
  await runner.check('5,000 notes across 40 folders (one with 2,000 notes) reads openings for 4 newest only and renders fast', async () => {
    bigSrv = await startRealServer();
    const bigRoot = path.join(bigSrv.archiveDir, 'memory', 'notes');
    fs.mkdirSync(bigRoot, { recursive: true });
    const now = Date.now();

    // 2,000 notes in Huge/, plus 39 other folders (~76 notes each) + 36 loose notes = 5,000 notes total
    for (let i = 1; i <= 2000; i++) {
      const p = path.join(bigRoot, 'Huge', `H-${String(i).padStart(4, '0')}.md`);
      if (i === 1) fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, `# Huge Note ${i}\n\nBody text of huge note ${i}.\n`);
    }
    let count = 2000;
    for (let f = 1; f <= 39; f++) {
      const dirName = `Folder-${String(f).padStart(2, '0')}`;
      const dirAbs = path.join(bigRoot, dirName);
      fs.mkdirSync(dirAbs, { recursive: true });
      const inFolder = f <= 2 ? 77 : 76; // 2*77 + 37*76 = 154 + 2812 = 2966
      for (let i = 1; i <= inFolder; i++) {
        fs.writeFileSync(path.join(dirAbs, `N-${String(i).padStart(3, '0')}.md`), `# ${dirName} Note ${i}\n\nOpening line for ${dirName} ${i}.\n`);
        count++;
      }
    }
    for (let i = 1; count < 5000; i++) {
      fs.writeFileSync(path.join(bigRoot, `Loose-${String(i).padStart(2, '0')}.md`), `# Loose ${i}\n\nLoose note ${i}.\n`);
      count++;
    }
    // Give 4 distinct notes the newest mtimes so recent band is deterministic
    const top4 = ['Huge/H-0001.md', 'Folder-01/N-001.md', 'Folder-02/N-001.md', 'Loose-01.md'];
    top4.forEach((rel, idx) => {
      const dt = new Date(now + (10 - idx) * 60_000);
      fs.utimesSync(path.join(bigRoot, rel), dt, dt);
    });

    // Warm SQLite index once
    const syncRes = await fetch(`${bigSrv.baseUrl}/api/notes/tree?sync=1`, { headers: bigSrv.headers });
    assert.equal(syncRes.status, 200);

    // Measure warm /api/notes/catalogue response and assert openings ONLY on recent 4
    const apiT0 = performance.now();
    const catRes = await fetch(`${bigSrv.baseUrl}/api/notes/catalogue?sort=name&perFolder=7`, { headers: bigSrv.headers });
    assert.equal(catRes.status, 200);
    const cat = await catRes.json();
    const apiMs = Math.round(performance.now() - apiT0);

    assert.equal(cat.total, 5000, 'catalogue total should be 5000');
    assert.equal(cat.recent.length, 4, 'recent should have 4 notes');
    assert.equal(cat.folders.length, 40, 'should have 40 folders');
    const huge = cat.folders.find(f => f.path === 'Huge');
    must(huge && huge.count === 2000 && huge.notes.length === 7, 'Huge folder should report 2000 count and 7 sample notes: ' + JSON.stringify(huge));

    // Verify opening is returned ONLY for the 4 newest notes, never for folder/loose rows
    for (const r of cat.recent) must(typeof r.opening === 'string' && r.opening.length > 0, 'recent note missing opening: ' + r.path);
    for (const f of cat.folders) {
      for (const n of f.notes) assert.equal('opening' in n, false, `folder row ${n.path} must not carry opening text`);
    }
    for (const n of cat.loose.notes) assert.equal('opening' in n, false, `loose row ${n.path} must not carry opening text`);

    // Measure full browser render at 1920x1080
    const bigCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(bigCtx, bigSrv);
    const bigPage = await bigCtx.newPage();
    bigPage.setDefaultTimeout(process.env.CI ? 30000 : 15000);
    bigPage.on('pageerror', e => errors.push(e.message));
    const renderT0 = performance.now();
    await bigPage.goto(`${bigSrv.baseUrl}/ui/index.html?fresh&nohint&nav=left&theme=proof&light=night#human-memory`);
    await bigPage.waitForSelector('.fp-cat .cat-leaf[data-folder="Huge"]');
    const renderMs = Math.round(performance.now() - renderT0);

    const rendered = await bigPage.evaluate(() => ({
      total: document.querySelector('.cat-total')?.textContent?.trim(),
      leaves: document.querySelectorAll('.cat-leaf').length,
      hugeCount: document.querySelector('.cat-leaf[data-folder="Huge"] .cat-dir-count')?.textContent?.trim(),
      hugeRows: document.querySelectorAll('.cat-leaf[data-folder="Huge"] .cat-item').length,
      hugeMore: document.querySelector('.cat-leaf[data-folder="Huge"] .cat-more')?.textContent?.trim(),
      looseCount: document.querySelectorAll('.cat-loose .cat-item').length,
    }));
    assert.equal(rendered.total, '5,000 notes');
    assert.equal(rendered.leaves, 40);
    assert.equal(rendered.hugeCount, '2,000');
    assert.equal(rendered.hugeRows, 7);
    assert.equal(rendered.hugeMore, '1,993 more');
    must(rendered.looseCount > 0, 'loose notes should render at end of 5,000-note catalogue');
    console.log(`5,000 notes catalogue: api=${apiMs}ms, page=${renderMs}ms`);
    must(apiMs < 2000, `catalogue API too slow for 5,000 notes: ${apiMs}ms`);
    await bigCtx.close();
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (bigSrv) await bigSrv.stop();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
