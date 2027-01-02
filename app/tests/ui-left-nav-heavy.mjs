#!/usr/bin/env node
// Heavy-archive left-bar stress test across all eleven themes at 1280x800 and 1920x1080:
// - 20 projects, a 60-chapter book open at chapter 42 in Studio, 15 own shelves (shelf 13 active)
// - Extreme names: 90-letter title, 40-letter unbroken word, Japanese, Arabic
// - Largest interface type size (Settings Type size = 24 and 200% root text scale)
// - Places at top and Search/Ask/Settings at bottom never move, wrap, or get covered
// - Middle scrolls independently with soft edge fades; active shelf/chapter is in sight on arrival
// - Long names end in "…" and show whole in the themed label on resting there; nothing overlaps
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';

const runner = createRunner();
const ALL_ELEVEN = [
  'mordant', 'proof', 'legenda', 'glossa',
  'zwischenraum', 'habitus', 'engine', 'fairsheet', 'selvedge', 'tacet', 'lucubration',
];
const LONG_90 = 'The Long Hydrographic Account of Coastal Soundings Taken Across the Northern Archipelago';
const WORD_40 = 'Supercalifragilisticexpialidociousledger';
const JAPANESE = '北の群島における冬季潮位観測記録と灯台守の日誌についての長い考察';
const ARABIC = 'سجل القياسات البحرية الطويل لأرخبيل الشمال ومذكرات حراس المنارة في الشتاء';

const SHELVES = [
  '01 Coastal Surveys', '02 Maritime Law', '03 Optics & Lenses', '04 Meteorology',
  '05 Cartography', '06 Natural History', '07 Philosophy of Mind', '08 Typography',
  '09 Bookbinding', '10 Architecture', '11 Botany',
  `12 ${LONG_90}`,
  `13 ${WORD_40}`,
  `14 ${JAPANESE}`,
  `15 ${ARABIC}`,
];

let srv = null;
let browser = null;
let archiveDir = null;
const errors = [];

try {
  archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ax-heavy-rail-'));
  const msRoot = path.join(archiveDir, 'manuscripts');
  fs.mkdirSync(msRoot, { recursive: true });

  // 1. Sixty-chapter book with extreme chapter titles
  const sixtyChapters = Array.from({ length: 60 }, (_, idx) => {
    const n = idx + 1;
    let title = `Chapter ${n} — Coastal Bearings and Soundings`;
    if (n === 1) title = LONG_90;
    else if (n === 2) title = WORD_40;
    else if (n === 3) title = JAPANESE;
    else if (n === 4) title = ARABIC;
    else if (n === 42) title = `42 ${LONG_90}`;
    else if (n === 43) title = `43 ${WORD_40}`;
    else if (n === 44) title = `44 ${JAPANESE}`;
    else if (n === 45) title = `45 ${ARABIC}`;
    return { n, file: `${String(n).padStart(2, '0')}.md`, title, status: 'drafted' };
  });
  const ms60Dir = path.join(msRoot, 'ms-heavy-60');
  fs.mkdirSync(path.join(ms60Dir, 'chapters'), { recursive: true });
  fs.writeFileSync(path.join(ms60Dir, 'manuscript.json'), JSON.stringify({
    id: 'ms-heavy-60',
    title: LONG_90,
    kind: 'novel',
    chapters: sixtyChapters,
  }, null, 2));
  for (const ch of sixtyChapters) {
    fs.writeFileSync(path.join(ms60Dir, 'chapters', ch.file), `# ${ch.title}\n\nTide readings across the outer shoal.\n`);
  }

  // 2. Nineteen additional projects (20 total) with extreme names
  const otherTitles = [
    WORD_40, JAPANESE, ARABIC, LONG_90,
    ...Array.from({ length: 15 }, (_, i) => `Project ${i + 5}: Northern Lighthouses and Fog Signals`),
  ];
  for (let i = 0; i < otherTitles.length; i++) {
    const id = `ms-proj-${String(i + 2).padStart(2, '0')}`;
    const d = path.join(msRoot, id);
    fs.mkdirSync(path.join(d, 'chapters'), { recursive: true });
    fs.writeFileSync(path.join(d, 'manuscript.json'), JSON.stringify({
      id,
      title: otherTitles[i],
      kind: 'novel',
      chapters: [{ n: 1, file: '01.md', title: 'Opening', status: 'drafted' }],
    }, null, 2));
    fs.writeFileSync(path.join(d, 'chapters', '01.md'), '# Opening\n\nFirst draft.\n');
  }

  srv = await startRealServer({ archiveDir, keepArchive: false });

  // 3. Seed two books and tag them across 15 own shelves
  const epub1 = createSampleEpub({
    title: 'Harbour Soundings',
    author: 'E. Ward',
    chapters: [{ title: LONG_90, body: ['Soundings along the stone pier at dawn.'] }],
  });
  const epub2 = createSampleEpub({
    title: 'Sea Fog Ledger',
    author: 'M. Hale',
    chapters: [{ title: JAPANESE, body: ['Lantern oil tallies kept through winter.'] }],
  });
  const w1 = await importEpubApi(srv.baseUrl, epub1, 'harbour-soundings.epub');
  const w2 = await importEpubApi(srv.baseUrl, epub2, 'sea-fog-ledger.epub');
  const id1 = w1.work?.id || w1.id;
  const id2 = w2.work?.id || w2.id;
  const putMeta = (id, collections) => fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify({ collections }),
  }).then(r => r.json());
  await putMeta(id1, SHELVES.slice(0, 8));
  await putMeta(id2, SHELVES.slice(8));

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));

  const ensureRailOpen = async () => {
    const open = await page.evaluate(() => !document.documentElement.dataset.railFolded || document.documentElement.dataset.railPeek === 'true');
    if (!open) {
      await page.locator('#rail-edge').click({ force: true });
      await page.waitForFunction(() => !document.documentElement.dataset.railFolded || document.documentElement.dataset.railPeek === 'true', null, { timeout: 5000 });
    }
    await page.mouse.move(900, 400);
    await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
  };

  const measureRail = () => page.evaluate(() => {
    const head = document.getElementById('head');
    const hr = head.getBoundingClientRect();
    const topBar = head.querySelector('.rail-bar')?.getBoundingClientRect();
    const places = document.getElementById('places')?.getBoundingClientRect();
    const here = document.getElementById('rail-here');
    const hereR = here?.getBoundingClientRect();
    const tools = document.getElementById('tools')?.getBoundingClientRect();
    const toolsBtns = ['#to-search', '#ask', '#to-settings'].map(s => document.querySelector(s)?.getBoundingClientRect()).filter(Boolean);
    const issues = [];
    if (head.scrollWidth > head.clientWidth + 2) issues.push(`head horizontal overflow ${head.scrollWidth}>${head.clientWidth}`);
    if (topBar && places && places.top < topBar.bottom - 1) issues.push(`places overlaps top bar`);
    if (places && hereR && hereR.top < places.bottom - 1) issues.push(`middle overlaps places`);
    if (hereR && tools && tools.top < hereR.bottom - 1) issues.push(`tools overlaps middle`);
    if (tools && tools.bottom > window.innerHeight + 1) issues.push(`tools clipped bottom ${Math.round(tools.bottom)}>${window.innerHeight}`);
    if (toolsBtns.length === 3) {
      if (Math.max(...toolsBtns.map(b => b.top)) - Math.min(...toolsBtns.map(b => b.top)) > 3) issues.push('tools wrapped onto two lines');
      if (toolsBtns[0].right > toolsBtns[1].left + 1 || toolsBtns[1].right > toolsBtns[2].left + 1) issues.push('tools overlap each other');
    }
    const wm = head.querySelector('.wordmark');
    if (wm && wm.scrollWidth > wm.clientWidth + 2) issues.push(`wordmark truncated ${wm.scrollWidth}>${wm.clientWidth}`);

    const active = here.querySelector('.pp-row.here, [data-lib-show].on');
    const sc = active?.closest('.desk-panel.pp-toc.embedded.scroll-end') || active?.closest('.rh-scroll, .rh-chapters, .pp-list');
    let activeInView = null;
    if (active && sc) {
      const ar = active.getBoundingClientRect(), sr = sc.getBoundingClientRect();
      activeInView = ar.top >= sr.top - 2 && ar.bottom <= sr.bottom + 2;
      if (!activeInView) issues.push(`active item out of sight (${Math.round(ar.top)}..${Math.round(ar.bottom)} vs ${Math.round(sr.top)}..${Math.round(sr.bottom)})`);
      if (sc.scrollHeight > sc.clientHeight + 4 && !sc.classList.contains('rh-fade-up') && !sc.classList.contains('rh-fade-down')) {
        issues.push('overflowing middle scroller missing soft edge fades');
      }
      if (sc.scrollWidth > sc.clientWidth + 2) issues.push(`scroller horizontal overflow ${sc.scrollWidth}>${sc.clientWidth}`);
      const visRows = [...sc.querySelectorAll('.rh-item, .pp-row')].filter(el => {
        if (el.offsetParent === null) return false;
        const r = el.getBoundingClientRect();
        return r.bottom > sr.top && r.top < sr.bottom;
      });
      for (let i = 1; i < visRows.length; i++) {
        const prev = visRows[i - 1].getBoundingClientRect(), cur = visRows[i].getBoundingClientRect();
        if (cur.top < prev.bottom - 1) { issues.push('visible rows overlap each other'); break; }
      }
    }
    return {
      issues,
      placesTop: Math.round(places?.top || 0),
      toolsTop: Math.round(tools?.top || 0),
      activeInView,
      headW: Math.round(hr.width),
    };
  });

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nopharos=1#library`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  await page.evaluate((s13) => {
    window.AX.store.set('type', { ...window.AX.store.get('type', {}), size: 24 });
    window.AX.store.set('libShow', 'in:' + s13);
  }, SHELVES[12]);

  await runner.check('Library (15 shelves) and Studio (20 projects, 60 chapters at ch 42) keep active item in sight, soft fades, and ellipsis + full tooltip on rest', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => window.AX.go('#library'));
    await page.waitForSelector('#rail-here .rh-scroll', { timeout: 10000 });
    await ensureRailOpen();

    const libGeo = await measureRail();
    assert.deepEqual(libGeo.issues, [], `Library 1280x800 issues: ${JSON.stringify(libGeo)}`);
    assert.equal(libGeo.activeInView, true, 'Active shelf 13 must be in sight on arrival');

    // Scroll middle and verify top places & bottom tools never move by a pixel
    const beforeScroll = await measureRail();
    await page.evaluate(() => { const sc = document.querySelector('#rail-here .rh-scroll'); sc.scrollTop = 0; });
    await page.waitForTimeout(80);
    const afterScroll = await measureRail();
    assert.equal(afterScroll.placesTop, beforeScroll.placesTop, 'Places must not move when middle scrolls');
    assert.equal(afterScroll.toolsTop, beforeScroll.toolsTop, 'Search/Ask/Settings must not move when middle scrolls');

    // Long shelf name uses text-overflow: ellipsis and shows full name in .name-said on rest
    await page.evaluate((s12) => {
      const btn = document.querySelector(`#rail-here [data-lib-show="in:${CSS.escape(s12)}"]`);
      btn?.scrollIntoView({ block: 'center' });
    }, SHELVES[11]);
    const shelf12 = page.locator(`#rail-here [data-lib-show="in:${SHELVES[11]}"]`);
    const shelfEllipsis = await shelf12.evaluate((el) => {
      const span = el.querySelector('.rh-name');
      const cs = getComputedStyle(span);
      return { overflow: cs.overflow, textOverflow: cs.textOverflow, clipped: span.scrollWidth > span.clientWidth };
    });
    assert.equal(shelfEllipsis.textOverflow, 'ellipsis');
    assert.equal(shelfEllipsis.clipped, true, '90-letter shelf name should clip with ellipsis at 1280');
    await shelf12.hover();
    await page.waitForFunction((want) => document.querySelector('.name-said:popover-open')?.textContent === want, SHELVES[11], { timeout: 4000 });

    // Studio open at chapter 42 of 60: chapter 42 is in sight on arrival, soft fades show on both ends, resting reveals whole 90-char title
    await page.evaluate(() => window.AX.go('#studio/ms-heavy-60/42'));
    await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    await ensureRailOpen();
    const stuGeo = await measureRail();
    assert.deepEqual(stuGeo.issues, [], `Studio 1280x800 issues: ${JSON.stringify(stuGeo)}`);
    assert.equal(stuGeo.activeInView, true, 'Active chapter 42 of 60 must be in sight on arrival');
    const row42 = page.locator('#rail-here .pp-row.here');
    await row42.hover();
    await page.waitForFunction((want) => document.querySelector('.name-said:popover-open')?.textContent === want, `42 ${LONG_90}`, { timeout: 4000 });
  });

  await runner.check('All eleven themes hold cleanly at 1280x800 and 1920x1080 with largest interface type size (type=24, 200% root zoom)', async () => {
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '32px';
      window.dispatchEvent(new Event('resize'));
    });
    try {
      for (const [vw, vh] of [[1280, 800], [1920, 1080]]) {
        await page.setViewportSize({ width: vw, height: vh });
        for (const place of ['library', 'studio']) {
          if (place === 'library') {
            await page.evaluate(() => window.AX.go('#library'));
            await page.waitForSelector('.page.library .shelf', { timeout: 10000 });
          } else {
            await page.evaluate(() => window.AX.go('#studio/ms-heavy-60/42'));
            await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
          }
          for (const th of ALL_ELEVEN) {
            await page.evaluate((t) => window.AX.userSetTheme(t, { quiet: true }), th);
            await page.waitForFunction((t) => document.documentElement.dataset.theme === t, th, { timeout: 5000 });
            await ensureRailOpen();
            const res = await measureRail();
            assert.deepEqual(res.issues, [], `${th} ${place} ${vw}x${vh} @ 200% zoom failed: ${JSON.stringify(res)}`);
          }
        }
      }
    } finally {
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '';
        window.dispatchEvent(new Event('resize'));
      });
    }
  });

  assert.deepEqual(errors, [], `Unexpected page errors:\n${errors.join('\n')}`);
  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(true).catch(() => {});
  if (archiveDir) fs.rmSync(archiveDir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
