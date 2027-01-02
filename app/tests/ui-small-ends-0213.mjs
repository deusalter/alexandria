#!/usr/bin/env node
// Small visual ends for 0.2.13:
// 1. Settings -> Look lectern: Paper Engine ruler clears top edge and draws at 900 wide;
//    Habitus specimen is tall (>= 68 px) at 1280x800 and draws cleanly at 900 wide.
// 2. Fair Sheet Library: manuscript eyelet is a round stitched brass grommet (not a tall "0").
// 3. Library shelves: a user-chosen book back colour wins over theme dyes across all eleven themes,
//    while untouched books keep their theme palette.
// 4. Left bar walk: Proof Reader tabs stay on one line at 1280x800; Selvedge bar titles stay out of sub-26px blackletter.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-small-ends-'));
const errors = [];
let srv = null, browser = null;

function parseRgb(str) {
  const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(String(str || ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function lum([r, g, b]) {
  const lin = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function contrast(a, b) {
  const la = lum(a), lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  const prose = Array.from({ length: 12 }, (_, i) =>
    `Paragraph ${i + 1}: Along the stone causeway the tide gauge marked every fathom across the harbour soundings while the surveyors recorded each coastal benchmark.`
  );
  const b1 = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({
      title: 'The Northern Soundings',
      author: 'Clara Fenwick',
      year: '1894',
      chapters: [
        { title: 'Chapter I. On Benchmarks', body: prose },
        { title: 'Chapter II. Soundings', body: prose },
      ],
    }),
    'northern-soundings.epub',
  );
  const b2 = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({
      title: 'Tidal Almanacs',
      author: 'Owen Marsh',
      year: '1902',
      chapters: [{ title: 'Spring Tides', body: prose }],
    }),
    'tidal-almanacs.epub',
  );
  const work1Id = b1.work?.id || b1.id;
  const work2Id = b2.work?.id || b2.id;
  const ch1 = b1.texts[0];

  // Seed a manuscript so Fair Sheet shows a manuscript spine with its eyelet.
  const msDir = path.join(dir, 'manuscripts', 'ms-harbour-log');
  fs.mkdirSync(msDir, { recursive: true });
  fs.writeFileSync(path.join(msDir, '01-first-entry.md'), 'The barometer stood steady at daybreak.\n');
  fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({
    id: 'ms-harbour-log',
    title: 'Harbour Log',
    kind: 'novel',
    parts: [],
    chapters: [{ id: 'ms-harbour-log/01', n: 1, title: 'First Entry', file: '01-first-entry.md' }],
  }, null, 2));

  // Add a note, a plain mark, and a question (summons) so Reader shows all four bar tabs (Contents, Notes, Marks, Questions)
  await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { ...srv.headers, 'content-type': 'application/json' },
    body: JSON.stringify({ textId: ch1, block: `${ch1}:1`, start: 0, end: 18, quote: 'Paragraph 1: Along', kind: 'note', note: 'Benchmark note' }),
  });
  await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { ...srv.headers, 'content-type': 'application/json' },
    body: JSON.stringify({ textId: ch1, block: `${ch1}:2`, start: 0, end: 18, quote: 'Paragraph 2: Along', kind: 'mark' }),
  });
  const sumDir = path.join(dir, 'summons');
  fs.mkdirSync(sumDir, { recursive: true });
  fs.writeFileSync(path.join(sumDir, 's-1.json'), JSON.stringify({
    id: 's-1', agent: 'claude', date: new Date().toISOString(),
    prompt: 'What does benchmark mean here?',
    anchor: { textId: ch1, block: `${ch1}:1`, quote: 'coastal benchmark' },
    response: ['A surveyor mark set on stone.'],
    turns: [
      { id: 't1', by: 'you', text: 'What does benchmark mean here?', date: new Date().toISOString(), status: 'done' },
      { id: 't2', by: 'claude', text: 'A surveyor mark set on stone.', date: new Date().toISOString(), status: 'done' },
    ],
  }, null, 2));

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('1. Settings Look lectern: Paper Engine ruler clears top edge and draws at 900 wide; Habitus specimen >= 68px at 1280 and draws at 900 wide', async () => {
    for (const [w, h] of [[1920, 1080], [1280, 800], [900, 800]]) {
      // Paper Engine
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=engine&light=day&nav=left&nohint&nopharos=1#settings/look`, { waitUntil: 'load' });
      await page.waitForSelector('.look-lectern .look-head > .opens canvas.en-arc', { timeout: 10000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(140);
      const en = await page.evaluate(() => {
        const lec = document.querySelector('.look-lectern').getBoundingClientRect();
        const canvas = document.querySelector('.look-lectern .look-head > .opens canvas.en-arc');
        const cr = canvas.getBoundingClientRect();
        const ctx2d = canvas.getContext('2d');
        const d = ctx2d.getImageData(0, 0, canvas.width, canvas.height).data;
        const dpr = canvas.width / Math.max(1, cr.width);
        let minY = canvas.height, maxY = -1, minX = canvas.width, maxX = -1;
        for (let y = 0; y < canvas.height; y++) {
          for (let x = 0; x < canvas.width; x++) {
            if (d[(y * canvas.width + x) * 4 + 3] > 20) {
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
            }
          }
        }
        const topPx = maxY >= 0 ? (cr.top - lec.top) + minY / dpr : -1;
        const botPx = maxY >= 0 ? (cr.top - lec.top) + maxY / dpr : -1;
        const rightPx = maxX >= 0 ? (cr.left - lec.left) + maxX / dpr : -1;
        const tryR = document.querySelector('.look-lectern .look-try').getBoundingClientRect();
        const titleR = document.querySelector('.look-lectern .look-head b').getBoundingClientRect();
        return {
          drawn: maxY >= 0,
          topGap: Math.round(topPx),
          botPx: Math.round(botPx),
          rightPx: Math.round(rightPx),
          titleTop: Math.round(titleR.top - lec.top),
          tryLeft: Math.round(tryR.left - lec.left),
          tryTop: Math.round(tryR.top - lec.top),
          tryBot: Math.round(tryR.bottom - lec.top),
        };
      });
      assert.equal(en.drawn, true, `Paper Engine ${w}x${h}: opening canvas must draw pixels`);
      assert.ok(en.topGap >= 8, `Paper Engine ${w}x${h}: ruler sits too close to top edge (${en.topGap}px): ${JSON.stringify(en)}`);
      assert.ok(en.botPx <= en.titleTop + 2, `Paper Engine ${w}x${h}: ruler overlaps title: ${JSON.stringify(en)}`);
      if (en.tryTop < en.botPx && en.tryBot > en.topGap) {
        assert.ok(en.rightPx <= en.tryLeft - 4, `Paper Engine ${w}x${h}: ruler overlaps "On your page": ${JSON.stringify(en)}`);
      }

      // Habitus (test both fresh #settings and #settings/look so narrow 900px lectern is always covered)
      const hbUrl = w === 900
        ? `${srv.baseUrl}/ui/index.html?fresh&theme=habitus&light=day&nav=left&nohint&nopharos=1#settings`
        : `${srv.baseUrl}/ui/index.html?theme=habitus&light=day&nav=left&nohint&nopharos=1#settings/look`;
      await page.goto(hbUrl, { waitUntil: 'load' });
      await page.waitForSelector('.look-lectern .look-head > .opens .hb-plate svg', { timeout: 10000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(140);
      const hb = await page.evaluate(() => {
        const lec = document.querySelector('.look-lectern').getBoundingClientRect();
        const plate = document.querySelector('.look-lectern .look-head > .opens .hb-plate').getBoundingClientRect();
        const titleEl = document.querySelector('.look-lectern .look-head b');
        const rg = document.createRange(); rg.selectNodeContents(titleEl);
        const titleR = rg.getBoundingClientRect();
        const tryR = document.querySelector('.look-lectern .look-try').getBoundingClientRect();
        const overlaps = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
        return {
          h: Math.round(plate.height),
          w: Math.round(plate.width),
          lecW: Math.round(lec.width),
          hitsTitle: overlaps(plate, titleR),
          hitsTry: overlaps(plate, tryR),
          inLectern: plate.top >= lec.top + 2 && plate.right <= lec.right - 2,
        };
      });
      const minH = w >= 1920 ? 80 : w >= 1280 ? 68 : 40;
      assert.ok(hb.h >= minH, `Habitus ${w}x${h}: specimen too small (${hb.h}px < ${minH}px): ${JSON.stringify(hb)}`);
      assert.equal(hb.hitsTitle, false, `Habitus ${w}x${h}: specimen overlaps title: ${JSON.stringify(hb)}`);
      assert.equal(hb.hitsTry, false, `Habitus ${w}x${h}: specimen overlaps "On your page": ${JSON.stringify(hb)}`);
      assert.equal(hb.inLectern, true, `Habitus ${w}x${h}: specimen outside lectern: ${JSON.stringify(hb)}`);
    }
  });

  await runner.check('2. Fair Sheet Library: manuscript eyelet is a round stitched brass grommet, not a tall "0"', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=fairsheet&light=day&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
    await page.waitForSelector('.st-book.yours .fs-eyelet', { timeout: 15000 });
    const eye = await page.evaluate(() => {
      const el = document.querySelector('.st-book.yours .fs-eyelet');
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const before = getComputedStyle(el, '::before');
      const after = getComputedStyle(el, '::after');
      const spine = el.closest('.st-book').querySelector('.st-spine span')?.getBoundingClientRect();
      return {
        w: r.width,
        h: r.height,
        radius: cs.borderRadius,
        beforeW: parseFloat(before.width) || 0,
        afterW: parseFloat(after.width) || 0,
        clearsTitle: !spine || r.bottom <= spine.top + 1,
      };
    });
    assert.ok(Math.abs(eye.w - eye.h) <= 1, `Fair Sheet eyelet must be round, not a 0-shaped oval: ${JSON.stringify(eye)}`);
    assert.ok(eye.beforeW >= 3 && eye.afterW >= 3, `Fair Sheet eyelet must show flanking binding stitches: ${JSON.stringify(eye)}`);
    assert.equal(eye.clearsTitle, true, `Fair Sheet eyelet must clear manuscript title: ${JSON.stringify(eye)}`);
  });

  await runner.check('3. User-chosen book back colour wins over theme dyes across Selvedge and all other themes while untouched books keep theme dyes', async () => {
    // Choose a distinct emerald green (#2d7a47) for work1 via the API (the exact endpoint Book Details -> Cloth calls)
    const chosenHex = '#2d7a47';
    const patchRes = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work1Id)}`, {
      method: 'PATCH',
      headers: { ...srv.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ spineColor: chosenHex }),
    });
    assert.equal(patchRes.ok, true, 'PATCH spineColor must succeed');
    const patchBody = await patchRes.json();
    assert.equal(patchBody.work.spineColor, chosenHex);
    assert.equal(patchBody.work.spineColorEdited, true);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=selvedge&light=day&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
    await page.waitForSelector(`#book-${work1Id}`, { timeout: 15000 });

    // Check Selvedge + every theme that dyes books by its own palette (stand-based themes)
    const standThemes = ['selvedge', 'fairsheet', 'glossa', 'habitus', 'tacet', 'legenda', 'engine', 'zwischenraum'];
    for (const theme of standThemes) {
      await page.evaluate((t) => window.AX.userSetTheme(t, { quiet: true }), theme);
      await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme, { timeout: 5000 });
      await page.waitForSelector(`#book-${work1Id}`, { timeout: 10000 });
      await page.waitForTimeout(120);
      const res = await page.evaluate(([id1, id2]) => {
        const b1El = document.getElementById('book-' + id1);
        const b2El = document.getElementById('book-' + id2);
        const cs1 = getComputedStyle(b1El);
        const cs2 = getComputedStyle(b2El);
        return {
          bg1: cs1.backgroundColor,
          ink1: cs1.color,
          bg2: cs2.backgroundColor,
          svDye1: b1El.dataset.svDye || '',
          svDye2: b2El.dataset.svDye || '',
        };
      }, [work1Id, work2Id]);
      const rgb1 = parseRgb(res.bg1);
      const ink1 = parseRgb(res.ink1);
      assert.ok(rgb1, `${theme}: missing backgroundColor on chosen book: ${JSON.stringify(res)}`);
      // Chosen #2d7a47 -> (45, 122, 71): green channel strictly dominates red and blue
      assert.ok(rgb1[1] > rgb1[0] + 30 && rgb1[1] > rgb1[2] + 20, `${theme}: chosen green spine colour did not win (${res.bg1}): ${JSON.stringify(res)}`);
      assert.ok(contrast(rgb1, ink1) >= 4.5, `${theme}: chosen book ink contrast < 4.5 (${contrast(rgb1, ink1).toFixed(2)}): ${JSON.stringify(res)}`);
      if (theme === 'selvedge') {
        assert.equal(res.svDye1, 'chosen');
        assert.notEqual(res.svDye2, 'chosen', 'untouched book in Selvedge must keep its natural theme dye');
      }
    }

    // Also verify Proof prints the chosen book's plate using the chosen green ink
    await page.evaluate(() => window.AX.userSetTheme('proof', { quiet: true }));
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'proof', null, { timeout: 5000 });
    await page.waitForSelector(`#book-${work1Id} canvas.p-plate`, { timeout: 10000 });
    await page.waitForTimeout(120);
    const proofHasGreen = await page.evaluate((id1) => {
      const c = document.querySelector(`#book-${id1} canvas.p-plate`);
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let greenPx = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 1] > d[i] + 30 && d[i + 1] > d[i + 2] + 20) greenPx++;
      }
      return greenPx;
    }, work1Id);
    assert.ok(proofHasGreen > 100, `Proof: chosen book plate must print with chosen green ink, got ${proofHasGreen} green pixels`);
  });

  await runner.check('4. Left bar walk mends: Proof Reader tabs stay on one line at 1280x800; Selvedge bar title avoids sub-26px blackletter', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#reader/${ch1}`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk', { timeout: 15000 });
    if (await page.evaluate(() => document.documentElement.dataset.railFolded === 'true')) {
      await page.keyboard.press('Control+\\');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded !== 'true', null, { timeout: 5000 });
    }
    await page.waitForFunction(() => document.querySelectorAll('#rail-here .rh-tabs button:not([hidden])').length >= 4, null, { timeout: 8000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(120);
    const proofTabs = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('#rail-here .rh-tabs button')].filter((b) => !b.hidden);
      return btns.map((b) => ({ t: b.textContent.trim(), top: Math.round(b.getBoundingClientRect().top) }));
    });
    assert.equal(proofTabs.length, 4, `expected 4 Reader tabs in Proof: ${JSON.stringify(proofTabs)}`);
    const top0 = proofTabs[0].top;
    assert.ok(proofTabs.every((b) => Math.abs(b.top - top0) <= 2), `Proof 1280x800 Reader tabs must stay on one line: ${JSON.stringify(proofTabs)}`);

    await page.evaluate(() => window.AX.userSetTheme('selvedge', { quiet: true }));
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'selvedge', null, { timeout: 5000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(120);
    const svTitle = await page.evaluate(() => {
      const el = document.querySelector('#rail-here .rh-title');
      const cs = getComputedStyle(el);
      return { font: cs.fontFamily, size: parseFloat(cs.fontSize) };
    });
    assert.ok(!/Jacquard/i.test(svTitle.font) || svTitle.size >= 26, `Selvedge bar title must not render blackletter under 26px: ${JSON.stringify(svTitle)}`);
  });

  await runner.check('5. Every spine and cover title keeps >= 4.5:1 contrast against its real ground across all 11 themes (day & night), Proof Black/Ivory plates keep a visible edge, and "As it came" takes a chosen colour back in the UI', async () => {
    // 5a. UI "As it came" check on work1 (which currently has chosen #2d7a47 from check 3)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=selvedge&light=day&nav=left&nohint&nopharos=1#library/${work1Id}/details?edit=1`, { waitUntil: 'load' });
    await page.waitForSelector('.det-cloth button[aria-label="As it came"]', { timeout: 15000 });
    await Promise.all([
      page.waitForResponse(r => r.url().includes(`/api/works/${encodeURIComponent(work1Id)}`) && r.request().method() === 'PATCH' && r.ok()),
      page.locator('.det-cloth button[aria-label="As it came"]').click(),
    ]);
    assert.equal(await page.locator('.det-cloth button[aria-label="As it came"]').getAttribute('aria-checked'), 'true',
      '"As it came" must be marked checked after clicking it in Details');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=selvedge&light=day&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
    await page.waitForSelector(`#book-${work1Id}`, { timeout: 15000 });
    const afterReset = await page.evaluate((id1) => ({
      svDye: document.getElementById('book-' + id1)?.dataset.svDye || '',
      edited: Boolean(window.ALEXANDRIA?.get?.(id1)?.spineColorEdited),
    }), work1Id);
    assert.equal(afterReset.edited, false, '"As it came" must clear spineColorEdited on the work');
    assert.notEqual(afterReset.svDye, 'chosen', 'Selvedge book must return to its theme dye after "As it came"');

    // 5b. Contrast audit across all 11 themes (day & night) for Black, Ivory, Ultramarine, Linen, Ochre, Olive, Verdigris, Slate, Lilac + one pictured book
    const swatches = [
      ['Black', '#1A1817'],
      ['Ivory', '#EDE6D6'],
      ['Ultramarine', '#27408B'],
      ['Linen', '#E0D6C0'],
      ['Ochre', '#C9952F'],
      ['Olive', '#7C7C38'],
      ['Verdigris', '#4F827C'],
      ['Slate', '#5C7C90'],
      ['Lilac', '#9C8BA6'],
    ];
    const picSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="960" viewBox="0 0 640 960"><rect width="640" height="960" fill="#2b4d34"/><rect x="70" y="70" width="500" height="820" fill="none" stroke="#e8dfc8" stroke-width="6"/></svg>';
    const corpusJs = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
    const realJson = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json();
    const seedWork = realJson.works[0];
    const makeWorks = (list) => corpusJs + `;(() => { const A = ALEXANDRIA, items = ${JSON.stringify(list)}; A.works.splice(0, A.works.length, ...items); A.manuscripts.splice(0, A.manuscripts.length); const prev = A.get; A.get = id => items.find(w => w.id === id) || prev(id); })();`;

    const shelfBooks = [
      ...swatches.map(([name, hex], i) => ({
        ...seedWork,
        id: `w-sw-${i}`,
        workId: `w-sw-${i}`,
        title: `${name} Volume`,
        short: `${name} Volume`,
        author: 'Clara Fenwick',
        year: 1850 + i,
        pages: 260,
        spineMm: 26,
        heightMm: 224,
        spineColor: hex,
        spineColorEdited: true,
        cover: null,
        binding: 'cloth',
        status: i < 2 ? 'reading' : 'unread',
        progress: i < 2 ? 0.25 : 0,
      })),
      {
        ...seedWork,
        id: 'w-sw-pic',
        workId: 'w-sw-pic',
        title: 'Emerald Plate',
        short: 'Emerald Plate',
        author: 'Owen Marsh',
        year: 1888,
        pages: 340,
        spineMm: 28,
        heightMm: 224,
        spineColor: '#2b4d34',
        spineColorEdited: false,
        cover: { file: 'cover.svg', width: 640, height: 960 },
        binding: 'picture',
        status: 'reading',
        progress: 0.3,
      },
    ];

    const ALL_THEMES = ['legenda', 'mordant', 'proof', 'fairsheet', 'glossa', 'habitus', 'selvedge', 'tacet', 'engine', 'zwischenraum', 'lucubration'];
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: makeWorks(shelfBooks) }));
    await page.route('**/api/works/w-sw-pic/cover*', r => r.fulfill({ contentType: 'image/svg+xml', body: picSvg }));
    try {
      for (const theme of ALL_THEMES) {
        for (const light of ['day', 'night']) {
          await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nav=left&nohint&nopharos=1&v=${theme}-${light}#library`, { waitUntil: 'load' });
          await page.waitForSelector('.page.library .shelf [role=option]', { timeout: 15000 });
          if (theme === 'mordant') {
            await page.waitForFunction(() => !document.querySelector('.m-shelf [data-dry]'), null, { timeout: 15000 }).catch(() => {});
          }
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(140);

          const audit = await page.evaluate(async ({ theme, light }) => {
            const parseColor = (str) => {
              const s = String(str || '');
              const srgb = s.match(/color\(\s*srgb\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)(?:\s*\/\s*([\d.eE+-]+))?/);
              if (srgb) return [+srgb[1] * 255, +srgb[2] * 255, +srgb[3] * 255, srgb[4] == null ? 1 : +srgb[4]];
              const m = s.match(/rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?/);
              return m ? [+m[1], +m[2], +m[3], m[4] == null ? 1 : +m[4]] : null;
            };
            const lin = v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
            const Y = c => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
            const cr = (a, b) => { const la = Y(a), lb = Y(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };

            let mordantClothOf = null;
            if (theme === 'mordant') {
              mordantClothOf = (await import('/ui/themes/mordant/shelf.js')).clothOf;
            }

            const groundOf = (titleEl, bookEl) => {
              for (let el = titleEl; el && el !== bookEl.parentElement; el = el.parentElement) {
                const cs = getComputedStyle(el);
                if (el === bookEl) {
                  // Legenda face-out cloth cover sits on .lg-leaf paper inset
                  const lgLeaf = bookEl.querySelector(':scope > .lg-leaf');
                  if (lgLeaf && titleEl.closest('.st-title, .st-author')) {
                    const lbg = parseColor(getComputedStyle(lgLeaf).backgroundColor);
                    if (lbg && lbg[3] > 0.5) return lbg;
                  }
                  // Lucubration cylindrical gradient: take the middle (50%) stop behind the title
                  const bgi = cs.backgroundImage || '';
                  if (bgi.includes('linear-gradient')) {
                    const stops = [...bgi.matchAll(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/g)].map(m => [+m[1], +m[2], +m[3], 1]);
                    if (stops.length) return stops[stops.length >> 1];
                  }
                  // Mordant canvas-painted board
                  if (theme === 'mordant' && mordantClothOf) {
                    const w = window.ALEXANDRIA?.get?.(bookEl.id.slice(5));
                    if (w) {
                      const d = mordantClothOf(w.spineColor, light === 'night');
                      return [...d.c.map(v => Math.round(v * 255)), 1];
                    }
                  }
                }
                const bg = parseColor(cs.backgroundColor);
                if (bg && bg[3] > 0.5) return bg;
              }
              return parseColor(getComputedStyle(document.body).backgroundColor);
            };

            const titles = [...document.querySelectorAll('.page.library .shelf :is(.st-spine > span, .st-title, .m-spine, .m-title, .st-bound-title, .p-cov-title)')];
            const bad = [];
            for (const el of titles) {
              const r = el.getBoundingClientRect();
              if (r.width < 2 || r.height < 2) continue;
              const bookEl = el.closest('[role=option]');
              if (!bookEl) continue;
              const ink = parseColor(getComputedStyle(el).color);
              const bg = groundOf(el, bookEl);
              if (!ink || !bg) continue;
              const ratio = cr(ink, bg);
              if (ratio < 4.5) {
                bad.push({ id: bookEl.id, cls: el.className, text: el.textContent.trim().slice(0, 24), ratio: +ratio.toFixed(2), ink: ink.slice(0, 3), bg: bg.slice(0, 3) });
              }
            }

            let proofEdge = null;
            if (theme === 'proof') {
              const id = light === 'night' ? 'book-w-sw-0' : 'book-w-sw-1'; // Black at night, Ivory by day
              const face = document.querySelector(`#${id} .p-face`);
              const after = face ? getComputedStyle(face, '::after') : null;
              const bw = after ? parseFloat(after.borderTopWidth) || 0 : 0;
              const bc = after ? parseColor(after.borderTopColor) : null;
              proofEdge = { id, bw, alpha: bc ? bc[3] : 0, color: bc ? bc.slice(0, 3) : null };
            }

            return { count: titles.length, bad, proofEdge };
          }, { theme, light });

          assert.ok(audit.count >= 8, `${theme}/${light}: expected >= 8 titles measured, got ${audit.count}`);
          assert.deepEqual(audit.bad, [], `${theme}/${light}: title contrast < 4.5:1 on ${JSON.stringify(audit.bad)}`);
          if (theme === 'proof') {
            assert.ok(audit.proofEdge && audit.proofEdge.bw >= 1 && audit.proofEdge.alpha >= 0.3,
              `Proof/${light} (${audit.proofEdge?.id}): plate needs a visible fine edge (${JSON.stringify(audit.proofEdge)})`);
          }
        }
      }
    } finally {
      await page.unroute('**/api/corpus.js*');
      await page.unroute('**/api/works/w-sw-pic/cover*');
    }
  });

  await runner.check('6. Legacy "As it came" (fieldEdits.spineColor without coverSpineColor), same-size cover hash URL, and overwritten-spineColor guard', async () => {
    const makePng = (w, h, px) => {
      const tbl = new Uint32Array(256);
      for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); tbl[n] = c >>> 0; }
      const crc = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = tbl[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
      const ch = (t, d) => { const tb = Buffer.from(t, 'ascii'), l = Buffer.alloc(4); l.writeUInt32BE(d.length, 0); const cb = Buffer.alloc(4); cb.writeUInt32BE(crc(Buffer.concat([tb, d])), 0); return Buffer.concat([l, tb, d, cb]); };
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
      const raw = Buffer.alloc(h * (w * 4 + 1));
      for (let y = 0; y < h; y++) {
        raw[y * (w * 4 + 1)] = 0;
        for (let x = 0; x < w; x++) {
          const [r, g, b, a] = px(x, y, w, h);
          const o = y * (w * 4 + 1) + 1 + x * 4;
          raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
        }
      }
      return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ch('IHDR', ihdr), ch('IDAT', zlib.deflateSync(raw)), ch('IEND', Buffer.alloc(0))]);
    };
    const greenPng = makePng(100, 150, () => [38, 128, 62, 255]);
    const purplePng = makePng(100, 150, () => [110, 42, 122, 255]);

    const addBook = (id, meta, coverBuf) => {
      const bdir = path.join(dir, 'books', id);
      fs.mkdirSync(path.join(bdir, 'text'), { recursive: true });
      fs.writeFileSync(path.join(bdir, 'text', '01.json'), JSON.stringify({ id: `t-${id}-1`, workId: id, n: 1, title: 'Chapter I', blocks: [{ id: `t-${id}-1:1`, type: 'para', text: 'Opening words.' }] }));
      const raw = JSON.stringify(meta, null, 2);
      fs.writeFileSync(path.join(bdir, 'meta.json'), raw);
      if (coverBuf !== undefined) fs.writeFileSync(path.join(bdir, 'cover.png'), coverBuf);
      return { bdir, raw };
    };

    const legBare = addBook('w-legacy-bare', {
      id: 'w-legacy-bare', title: 'Legacy Yellow Bare', short: 'Legacy Bare', author: 'Clara Fenwick',
      pages: 260, spineMm: 24, heightMm: 220, status: 'unread', progress: 0,
      spineColor: '#e5d030', fieldEdits: { spineColor: '2026-01-01T00:00:00Z' },
    });
    const legPic = addBook('w-legacy-pic', {
      id: 'w-legacy-pic', title: 'Legacy Yellow Pictured', short: 'Legacy Pictured', author: 'Owen Marsh',
      pages: 260, spineMm: 24, heightMm: 220, status: 'unread', progress: 0,
      spineColor: '#e5d030', fieldEdits: { spineColor: '2026-01-01T00:00:00Z' },
      cover: { file: 'cover.png', width: 100, height: 150 },
    }, greenPng);
    addBook('w-old-overwrite', {
      id: 'w-old-overwrite', title: 'Old Overwritten', short: 'Old Overwritten', author: 'Sabine Bellini',
      pages: 260, spineMm: 24, heightMm: 220, status: 'unread', progress: 0,
      spineColor: '#26803e', spineColorEdited: true, chosenSpineColor: '#7e1f22',
      cover: { file: 'cover.png', width: 100, height: 150 },
    }, purplePng);

    // Wait for server index to pick up the new books without rewriting meta.json on disk.
    await page.waitForFunction(async (headers) => {
      const r = await fetch('/api/corpus.json', { headers });
      const j = await r.json();
      const ids = new Set(j.works.map(w => w.id));
      return ids.has('w-legacy-bare') && ids.has('w-legacy-pic') && ids.has('w-old-overwrite');
    }, srv.headers, { timeout: 15000 }).catch(async () => {
      // Trigger a sync via corpus refresh if watcher has not fired yet
      await fetch(`${srv.baseUrl}/api/sync`, { method: 'POST', headers: srv.headers }).catch(() => {});
    });
    const corpusAfter = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json();
    const byId = Object.fromEntries(corpusAfter.works.map(w => [w.id, w]));
    assert.ok(byId['w-legacy-bare'] && byId['w-legacy-pic'] && byId['w-old-overwrite'], 'new books must be indexed');
    assert.equal(fs.readFileSync(path.join(legBare.bdir, 'meta.json'), 'utf8'), legBare.raw, 'startup must not rewrite legacy meta.json');
    assert.equal(fs.readFileSync(path.join(legPic.bdir, 'meta.json'), 'utf8'), legPic.raw, 'startup must not rewrite legacy meta.json');
    assert.equal(byId['w-old-overwrite'].spineColorEdited, undefined, 'old-version overwritten spineColor must not pass as chosen');
    assert.equal(byId['w-old-overwrite'].coverEdgeColor, '#6e2a7a');

    // Open Edit details for legacy bare book: "As it came" swatch must NOT be chosen yellow; clicking it restores arrival colour.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=left&nohint&nopharos=1#library/w-legacy-bare/details?edit=1`, { waitUntil: 'load' });
    await page.waitForSelector('.det-cloth button[aria-label="As it came"]', { timeout: 15000 });
    const bareSwatch = await page.locator('.det-cloth button[aria-label="As it came"]').evaluate(el => el.style.getPropertyValue('--dye').trim().toLowerCase());
    assert.notEqual(bareSwatch, '#e5d030', `"As it came" swatch must not show chosen yellow (got ${bareSwatch})`);
    await Promise.all([
      page.waitForResponse(r => r.url().includes('/api/works/w-legacy-bare') && r.request().method() === 'PATCH' && r.ok()),
      page.locator('.det-cloth button[aria-label="As it came"]').click(),
    ]);
    const bareMetaDisk = JSON.parse(fs.readFileSync(path.join(legBare.bdir, 'meta.json'), 'utf8'));
    assert.equal(bareMetaDisk.spineColorEdited, undefined);
    assert.notEqual(bareMetaDisk.spineColor.toLowerCase(), '#e5d030', 'legacy bare book must leave chosen yellow after As it came');
    assert.equal(bareMetaDisk.coverSpineColor, bareMetaDisk.spineColor, 'As it came must persist worked-out coverSpineColor');

    // Verify Mordant, Lucubration, Engine and Zwischenraum all show the restored colour (not yellow).
    for (const theme of ['mordant', 'lucubration', 'engine', 'zwischenraum']) {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
      await page.waitForSelector('#book-w-legacy-bare', { timeout: 15000 });
      const curColor = await page.evaluate(() => window.ALEXANDRIA?.get?.('w-legacy-bare')?.spineColor || '');
      assert.notEqual(curColor.toLowerCase(), '#e5d030', `${theme}: legacy bare book still has chosen yellow`);
    }

    // Legacy pictured book: "As it came" swatch is green edge #26803e, and pressing it stores #26803e.
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=left&nohint&nopharos=1#library/w-legacy-pic/details?edit=1`, { waitUntil: 'load' });
    await page.waitForSelector('.det-cloth button[aria-label="As it came"]', { timeout: 15000 });
    const picSwatch = await page.locator('.det-cloth button[aria-label="As it came"]').evaluate(el => el.style.getPropertyValue('--dye').trim().toLowerCase());
    assert.equal(picSwatch, '#26803e', `"As it came" swatch must show picture edge green, got ${picSwatch}`);
    await Promise.all([
      page.waitForResponse(r => r.url().includes('/api/works/w-legacy-pic') && r.request().method() === 'PATCH' && r.ok()),
      page.locator('.det-cloth button[aria-label="As it came"]').click(),
    ]);
    const picMetaDisk = JSON.parse(fs.readFileSync(path.join(legPic.bdir, 'meta.json'), 'utf8'));
    assert.equal(picMetaDisk.spineColor, '#26803e');
    assert.equal(picMetaDisk.coverSpineColor, '#26803e');

    // Later #1: choose Black, then replace cover with same-dimension purple PNG -> coverOf(w) URL hash changes across reload!
    await fetch(`${srv.baseUrl}/api/works/w-legacy-pic`, {
      method: 'PATCH',
      headers: { ...srv.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ spineColor: '#1a1817' }),
    });
    const urlBefore = await page.evaluate(async () => {
      const { A, coverOf, refresh } = await import('/ui/js/archive.js');
      await refresh();
      return coverOf(A.get('w-legacy-pic'));
    });
    const putRes = await fetch(`${srv.baseUrl}/api/works/w-legacy-pic/cover`, {
      method: 'PUT',
      headers: { ...srv.headers, 'content-type': 'image/png' },
      body: purplePng,
    });
    assert.equal(putRes.ok, true);
    const urlAfter = await page.evaluate(async () => {
      const { A, coverOf, refresh } = await import('/ui/js/archive.js');
      await refresh();
      return coverOf(A.get('w-legacy-pic'));
    });
    assert.notEqual(urlBefore, urlAfter, `coverOf(w) URL must change on same-size replacement while spine colour is chosen (${urlBefore} === ${urlAfter})`);
  });

  await runner.check('7. Spine-out books bind in their picture edge colour across all 11 themes (day & night), with see-through/corrupt/missing edges falling back to theme dye and >= 4.5:1 title contrast', async () => {
    const makePng = (w, h, px) => {
      const tbl = new Uint32Array(256);
      for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); tbl[n] = c >>> 0; }
      const crc = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = tbl[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
      const ch = (t, d) => { const tb = Buffer.from(t, 'ascii'), l = Buffer.alloc(4); l.writeUInt32BE(d.length, 0); const cb = Buffer.alloc(4); cb.writeUInt32BE(crc(Buffer.concat([tb, d])), 0); return Buffer.concat([l, tb, d, cb]); };
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
      const raw = Buffer.alloc(h * (w * 4 + 1));
      for (let y = 0; y < h; y++) {
        raw[y * (w * 4 + 1)] = 0;
        for (let x = 0; x < w; x++) {
          const [r, g, b, a] = px(x, y, w, h);
          const o = y * (w * 4 + 1) + 1 + x * 4;
          raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
        }
      }
      return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ch('IHDR', ihdr), ch('IDAT', zlib.deflateSync(raw)), ch('IEND', Buffer.alloc(0))]);
    };
    const greenPng = makePng(100, 150, () => [34, 122, 58, 255]);
    const purplePng = makePng(100, 150, () => [112, 40, 128, 255]);
    const whiteAroundPurple = makePng(100, 150, (x, y, w, h) => (x < 10 || x >= w - 10 || y < 10 || y >= h - 10) ? [255, 255, 255, 255] : [112, 40, 128, 255]);
    const clearAroundGreen = makePng(100, 150, (x, y, w, h) => (x < 10 || x >= w - 10 || y < 10 || y >= h - 10) ? [0, 0, 0, 0] : [34, 122, 58, 255]);
    const redPng = makePng(100, 150, () => [176, 44, 34, 255]);

    const cases = [
      { id: 'w-sp-green', title: 'Emerald Edge', kind: 'novel', spineColor: '#227a3a', buf: greenPng },
      { id: 'w-sp-purple', title: 'Amethyst Edge', kind: 'novel', spineColor: '#702880', buf: purplePng },
      { id: 'w-sp-white', title: 'White Border', kind: 'novel', spineColor: '#702880', buf: whiteAroundPurple },
      { id: 'w-sp-clear', title: 'Clear Border', kind: 'novel', spineColor: '#227a3a', buf: clearAroundGreen },
      { id: 'w-sp-black', title: 'Chosen Black', kind: 'novel', spineColor: '#1a1817', spineColorEdited: true, chosenSpineColor: '#1a1817' },
      { id: 'w-sp-bare', title: 'Unpictured Volume', kind: 'novel', spineColor: '#3c4f5c' },
      { id: 'w-sp-bad', title: 'Corrupt Picture', kind: 'novel', spineColor: '#227a3a', buf: Buffer.from('not a picture') },
      { id: 'w-sp-miss', title: 'Missing Picture', kind: 'novel', spineColor: '#227a3a', missing: true },
      { id: 'w-sp-red', title: 'Madder Edge', kind: 'novel', spineColor: '#b02c22', buf: redPng },
      { id: 'w-sp-ivory', title: 'Chosen Ivory', kind: 'novel', spineColor: '#ede6d6', spineColorEdited: true, chosenSpineColor: '#ede6d6' },
    ];
    for (const c of cases) {
      const bdir = path.join(dir, 'books', c.id);
      fs.mkdirSync(path.join(bdir, 'text'), { recursive: true });
      fs.writeFileSync(path.join(bdir, 'text', '01.json'), JSON.stringify({ id: `t-${c.id}-1`, workId: c.id, n: 1, title: 'I', blocks: [{ id: `t-${c.id}-1:1`, type: 'para', text: 'Words.' }] }));
      const meta = {
        id: c.id, title: c.title, short: c.title, author: 'Clara Fenwick', kind: c.kind,
        pages: 260, spineMm: 26, heightMm: 222, status: 'unread', progress: 0,
        spineColor: c.spineColor,
        ...(c.spineColorEdited ? { spineColorEdited: true, chosenSpineColor: c.chosenSpineColor } : {}),
        ...(c.buf || c.missing ? { cover: { file: 'cover.png', width: 100, height: 150 } } : {}),
      };
      fs.writeFileSync(path.join(bdir, 'meta.json'), JSON.stringify(meta, null, 2));
      if (c.buf) fs.writeFileSync(path.join(bdir, 'cover.png'), c.buf);
    }
    await fetch(`${srv.baseUrl}/api/sync`, { method: 'POST', headers: srv.headers }).catch(() => {});
    const allNow = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json();
    const corpusJs = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
    const tenWorks = cases.map(c => allNow.works.find(w => w.id === c.id)).filter(Boolean);
    assert.equal(tenWorks.length, 10, 'all 10 spine-out test books must be indexed');
    const tenBody = corpusJs + `;(() => { const A = ALEXANDRIA, items = ${JSON.stringify(tenWorks)}; A.works.splice(0, A.works.length, ...items); A.manuscripts.splice(0, A.manuscripts.length); const prev = A.get; A.get = id => items.find(w => w.id === id) || prev(id); })();`;

    const CHROMATIC_SPINE = ['fairsheet', 'glossa', 'habitus', 'legenda', 'selvedge', 'tacet', 'mordant', 'lucubration'];
    const ALL_THEMES = [...CHROMATIC_SPINE, 'engine', 'zwischenraum', 'proof'];
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: tenBody }));
    try {
      for (const theme of ALL_THEMES) {
        for (const light of ['day', 'night']) {
          await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nav=left&nohint&nopharos=1&sp=${theme}-${light}#library`, { waitUntil: 'load' });
          await page.waitForSelector('#book-w-sp-green', { timeout: 15000 });
          if (theme === 'mordant') {
            await page.waitForFunction(() => !document.querySelector('.m-shelf [data-dry]'), null, { timeout: 15000 }).catch(() => {});
          }
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(140);

          const res = await page.evaluate(async ({ theme, light }) => {
            const parseColor = (str) => {
              const s = String(str || '');
              const srgb = s.match(/color\(\s*srgb\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)(?:\s*\/\s*([\d.eE+-]+))?/);
              if (srgb) return [+srgb[1] * 255, +srgb[2] * 255, +srgb[3] * 255, srgb[4] == null ? 1 : +srgb[4]];
              const m = s.match(/rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?/);
              return m ? [+m[1], +m[2], +m[3], m[4] == null ? 1 : +m[4]] : null;
            };
            const lin = v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
            const Y = c => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
            const cr = (a, b) => { const la = Y(a), lb = Y(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };

            let mordantClothOf = null, bookCloth = null;
            if (theme === 'mordant') {
              mordantClothOf = (await import('/ui/themes/mordant/shelf.js')).clothOf;
              bookCloth = (await import('/ui/js/stand.js')).bookCloth;
            }
            const spineRgbOf = (id) => {
              const el = document.getElementById('book-' + id);
              if (!el) return null;
              if (theme === 'mordant' && mordantClothOf && bookCloth) {
                const w = window.ALEXANDRIA?.get?.(id);
                const bc = bookCloth(w, { night: light === 'night', theme: 'mordant' });
                const fb = w.cover && w.coverEdgeColor === null ? (w.arrivalSpineColor || '#7a6a58') : w.spineColor;
                const d = mordantClothOf(bc ? bc.raw : fb, light === 'night');
                return [...d.c.map(v => Math.round(v * 255)), 1];
              }
              const cs = getComputedStyle(el);
              const bgi = cs.backgroundImage || '';
              if (bgi.includes('linear-gradient')) {
                const stops = [...bgi.matchAll(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/g)].map(m => [+m[1], +m[2], +m[3], 1]);
                if (stops.length) return stops[stops.length >> 1];
              }
              return parseColor(cs.backgroundColor);
            };

            const groundOf = (titleEl, bookEl) => {
              for (let el = titleEl; el && el !== bookEl.parentElement; el = el.parentElement) {
                const cs = getComputedStyle(el);
                if (el === bookEl) {
                  const lgLeaf = bookEl.querySelector(':scope > .lg-leaf');
                  if (lgLeaf && titleEl.closest('.st-title, .st-author')) {
                    const lbg = parseColor(getComputedStyle(lgLeaf).backgroundColor);
                    if (lbg && lbg[3] > 0.5) return lbg;
                  }
                  const sp = spineRgbOf(bookEl.id.slice(5));
                  if (sp && sp[3] > 0.5) return sp;
                }
                const bg = parseColor(cs.backgroundColor);
                if (bg && bg[3] > 0.5) return bg;
              }
              return parseColor(getComputedStyle(document.body).backgroundColor);
            };

            const bad = [];
            for (const el of document.querySelectorAll('.page.library .shelf :is(.st-spine > span, .st-title, .m-spine, .m-title, .p-cov-title)')) {
              const r = el.getBoundingClientRect();
              if (r.width < 2 || r.height < 2) continue;
              const bookEl = el.closest('[role=option]');
              if (!bookEl) continue;
              const ink = parseColor(getComputedStyle(el).color);
              const bg = groundOf(el, bookEl);
              if (!ink || !bg) continue;
              const ratio = cr(ink, bg);
              if (ratio < 4.5) bad.push({ id: bookEl.id, ratio: +ratio.toFixed(2), ink: ink.slice(0, 3), bg: bg.slice(0, 3) });
            }

            const legendaPen = theme === 'legenda'
              ? getComputedStyle(document.getElementById('book-w-sp-green')).backgroundImage
              : '';
            return {
              bad,
              legendaPen,
              spGreen: spineRgbOf('w-sp-green'),
              spPurple: spineRgbOf('w-sp-purple'),
              spWhite: spineRgbOf('w-sp-white'),
              spClear: spineRgbOf('w-sp-clear'),
              spBlack: spineRgbOf('w-sp-black'),
              spBare: spineRgbOf('w-sp-bare'),
              greenIsFace: document.getElementById('book-w-sp-green')?.classList.contains('face') || false,
            };
          }, { theme, light });

          assert.deepEqual(res.bad, [], `${theme}/${light}: spine-out contrast < 4.5:1: ${JSON.stringify(res.bad)}`);
          if (CHROMATIC_SPINE.includes(theme) && !res.greenIsFace) {
            const g = res.spGreen, p = res.spPurple, w = res.spWhite, cl = res.spClear, br = res.spBare;
            const rgbDist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
            assert.ok(g && g[1] > g[0] + 8 && g[1] > g[2] + 4, `${theme}/${light}: green-edge spine must be green (${JSON.stringify(g)})`);
            assert.ok(p && p[0] > p[1] + 8 && p[2] > p[1] + 8, `${theme}/${light}: purple-edge spine must be purple (${JSON.stringify(p)})`);
            assert.ok(w && Math.abs(w[0] - w[1]) <= 18 && Math.abs(w[2] - w[1]) <= 22,
              `${theme}/${light}: white-edge-around-purple spine must follow white edge, not purple interior (${JSON.stringify(w)})`);
            assert.ok(cl && g && rgbDist(cl, g) > 12,
              `${theme}/${light}: see-through-edge-around-green spine must fall back to theme dye, not match green-edge spine (clear=${JSON.stringify(cl)}, green=${JSON.stringify(g)})`);
            if (['fairsheet', 'glossa', 'habitus', 'selvedge', 'tacet', 'legenda'].includes(theme)) {
              assert.ok(cl && br && rgbDist(cl, br) <= 4,
                `${theme}/${light}: see-through-edge spine should match unpictured theme dye (clear=${JSON.stringify(cl)}, bare=${JSON.stringify(br)})`);
            }
            if (theme === 'legenda') {
              assert.ok(/url\(/.test(res.legendaPen), `Legenda/${light}: picture-edge spine must keep patterned paper texture (${res.legendaPen})`);
            }
          }
        }
      }
    } finally {
      await page.unroute('**/api/corpus.js*');
    }
  });

  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
} finally {
  await browser?.close();
  await srv?.stop(true);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
