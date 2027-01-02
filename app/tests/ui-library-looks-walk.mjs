#!/usr/bin/env node
// Library looks-walk checks:
// 1. Fair Sheet, Paper Engine and Zwischenraum keep large books across multiple rows when book details are open.
// 2. Titles in the Library details flap and on the book's own page never break at their own hyphen when they fit otherwise,
//    and ordinary titles sit in 1–2 balanced lines.
// 3. Few books (3, 6, 10) stand large and higher up rather than pinned to the bottom half; 40 books fill the shelf cleanly
//    (Proof night 1920x1080 type size 20, Mordant day, Legenda night, details closed and open).
// 4. Shelf names and "Find a book" meet >= 4.5:1 contrast across all 11 themes, day and night.
import assert from 'node:assert/strict';
import { ALL_THEMES, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];

const TITLES = [
  'On Cloud Atlases and Salvage Cases',
  'Anchorages and Observatories',
  'Cantos of Bruges',
  'A Treatise on Solar Almanacs',
  'The Ghent Tribunals Ledger',
  'A Treatise on Empirical Judgments',
  'Pride and Prejudice',
  'The Brothers Karamazov',
  'Middlemarch',
  'Wuthering Heights',
  'The Odyssey',
  'Crime and Punishment',
];
const AUTHORS = [
  'Theodora of Cyrene', 'Celia Alverstone', 'Sabine Bellini', 'Thomas Orlov',
  'Willem van Dijk', 'Clara Vane', 'Jane Austen', 'Fyodor Dostoevsky',
  'George Eliot', 'Emily Brontë', 'Homer', 'Arthur Pendennis',
];
const CLOTHS = ['#2F4F3A', '#1F3F5F', '#7E1F22', '#5A3A26', '#4B2A45', '#2A6A6F', '#5C7C90', '#55643A', '#7A2340', '#1F3B33', '#374854', '#5A4A3A'];

try {
  await importEpubApi(srv.baseUrl, createSampleEpub({
    title: 'Moby-Dick; or, The Whale',
    author: 'Herman Melville',
    description: '<p>Call me Ishmael. The epic voyage of the Pequod under Captain Ahab in relentless pursuit of the great white whale.</p>',
  }), 'moby-dick.epub');
  const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();

  const shelve = (n, firstTitle = 'Moby-Dick; or, The Whale') => corpus + `;(() => {
    const A = ALEXANDRIA, base = A.works[0], get = A.get;
    base.id = 'w-moby-dick';
    base.title = ${JSON.stringify(firstTitle)};
    base.short = '';
    base.author = 'Herman Melville';
    base.authorSort = 'Melville, Herman';
    base.year = 1851;
    base.pages = 625;
    base.progress = 0.34;
    base.status = 'reading';
    base.spineColor = '#4A2E25';
    const titles = ${JSON.stringify(TITLES)};
    const authors = ${JSON.stringify(AUTHORS)};
    const cloths = ${JSON.stringify(CLOTHS)};
    const more = Array.from({ length: Math.max(0, ${n} - 1) }, (_, i) => ({
      ...base,
      id: 'w-b-' + (i + 1),
      title: titles[i % titles.length] + (i >= titles.length ? ' ' + (i + 1) : ''),
      short: '',
      author: authors[i % authors.length],
      authorSort: authors[i % authors.length],
      year: 1840 + (i * 9) % 150,
      pages: 210 + (i * 67) % 520,
      heightMm: 185 + (i * 17) % 55,
      spineMm: 16 + (i * 7) % 28,
      spineColor: cloths[i % cloths.length],
      status: ${n} >= 30 && i < 3 ? 'reading' : (i < 6 ? 'waiting' : 'unread'),
      progress: ${n} >= 30 && i < 3 ? 0.25 + i * 0.15 : 0,
      description: '',
    }));
    A.works.splice(0, A.works.length, base, ...more);
    A.get = (id) => A.works.find(w => w.id === id) || get(id);
  })();`;

  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(page.context(), srv);
  page.on('pageerror', e => pageErrors.push(e.message));

  let curN = 12;
  let curTitle = 'Moby-Dick; or, The Whale';
  let curLive = { nav: 'left', textSize: 17, libSort: 'room', 'place.w-moby-dick': { book: 0.34 } };
  let curArchive = 'lw-0';
  let navSeq = 0;

  await page.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: shelve(curN, curTitle) }));
  await page.route('**/api/start.js*', r => r.fulfill({
    contentType: 'text/javascript; charset=utf-8',
    body: `window.ALEXANDRIA_STATE = ${JSON.stringify(curLive)}; window.ALEXANDRIA_STATE_META = ${JSON.stringify({ archive: curArchive, keys: {} })};`,
  }));
  await page.route('**/api/state*', r => r.fulfill({ json: { state: curLive, meta: { archive: curArchive, keys: {} } } }));

  async function openView({ n = 12, title = 'Moby-Dick; or, The Whale', theme = 'mordant', light = 'day', width = 1920, height = 1080, textSize = 17, hash = '#library' }) {
    curN = n;
    curTitle = title;
    curArchive = `lw-${++navSeq}`;
    curLive = { nav: 'left', textSize, libSort: 'room', 'place.w-moby-dick': { book: 0.34 } };
    await page.setViewportSize({ width, height });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint&v=${navSeq}${hash}`, { waitUntil: 'load' });
    if (hash.endsWith('/details')) {
      await page.waitForSelector('.bs-title');
    } else {
      await page.waitForSelector('.shelf [role=option]');
      if (hash.includes('/w-')) await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
    }
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  }

  async function shelfMetrics() {
    return page.evaluate(() => {
      const shelf = document.querySelector('.page.library .shelf');
      const sr = shelf.getBoundingClientRect();
      const books = [...shelf.querySelectorAll('[role=option]')];
      const rects = books.map(b => b.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
      const facing = books.filter(b => b.classList.contains('face') || b.dataset.face === 'true').length;
      const minTop = Math.min(...rects.map(r => r.top)) - sr.top;
      const maxBot = Math.max(...rects.map(r => r.bottom)) - sr.top;
      const maxH = Math.max(...rects.map(r => r.height));
      const rowBottoms = [];
      for (const r of rects) {
        if (!rowBottoms.some(b => Math.abs(b - r.bottom) < 28)) rowBottoms.push(Math.round(r.bottom));
      }
      const flap = document.querySelector('.lib-flap:not([hidden])');
      const fr = flap ? flap.getBoundingClientRect() : null;
      const overlapFlap = Boolean(fr && sr.right > fr.left + 2 && sr.bottom > fr.top + 2);
      const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1 || shelf.scrollWidth > shelf.clientWidth + 2;
      return {
        mode: shelf.dataset.mode,
        scrolls: shelf.dataset.scrolls === 'true',
        shelfH: Math.round(sr.height),
        count: rects.length,
        facing,
        rows: rowBottoms.length,
        minTop: Math.round(minTop),
        maxBot: Math.round(maxBot),
        maxH: Math.round(maxH),
        overlapFlap,
        overflowX,
      };
    });
  }

  async function titleMetrics(selector) {
    return page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 20) * 1.15;
      const rg = document.createRange();
      const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const tops = [];
      let hyphenSplit = false;
      for (let tn; (tn = tw.nextNode());) {
        for (const m of tn.data.matchAll(/\S+/gu)) {
          rg.setStart(tn, m.index);
          rg.setEnd(tn, m.index + m[0].length);
          const rects = [...rg.getClientRects()].filter(q => q.width > 0.5 && q.height > 0.5);
          for (const q of rects) {
            if (!tops.some(t => Math.abs(t - q.top) <= lh * 0.45)) tops.push(q.top);
          }
          if (/\S[-\u2010\u2012\u2013]\S/.test(m[0]) && rects.length > 1 && Math.abs(rects.at(-1).top - rects[0].top) > lh * 0.45) {
            hyphenSplit = true;
          }
        }
      }
      return {
        text: el.textContent,
        lines: tops.length,
        hyphenSplit,
        overflows: el.scrollWidth > el.clientWidth + 2,
        fs: parseFloat(cs.fontSize),
      };
    }, selector);
  }

  // 1. Fair Sheet, Paper Engine, Zwischenraum with details open keep large books across multiple rows
  await runner.check('Fair Sheet, Paper Engine, and Zwischenraum keep large multi-row books when details are open', async () => {
    for (const theme of ['fairsheet', 'engine', 'zwischenraum']) {
      await openView({ n: 12, theme, light: 'day', width: 1920, height: 1080, hash: '#library/w-moby-dick' });
      const m = await shelfMetrics();
      assert.ok(m.rows >= 2, `${theme}: expected >= 2 rows when details open, got ${JSON.stringify(m)}`);
      assert.ok(m.maxH >= 280, `${theme}: books shrank too small (${m.maxH}px)`);
      assert.ok(m.maxBot >= m.shelfH * 0.72, `${theme}: shelf left over half the height empty (maxBot=${m.maxBot}/${m.shelfH})`);
      assert.equal(m.overlapFlap, false, `${theme}: shelf overlaps flap`);
      assert.equal(m.overflowX, false, `${theme}: horizontal overflow`);
    }
  });

  // 2. Titles never split at their own hyphen and ordinary titles take 1–2 balanced lines (flap + book page)
  await runner.check('titles in Library details and book page keep hyphenated words whole in 1–2 balanced lines', async () => {
    for (const theme of ['habitus', 'proof', 'mordant', 'legenda', 'fairsheet', 'engine', 'selvedge']) {
      for (const [w, h] of [[1920, 1080], [1280, 800]]) {
        await openView({ n: 12, theme, light: 'day', width: w, height: h, hash: '#library/w-moby-dick' });
        const tm = await titleMetrics('.lib-flap-title');
        assert.ok(tm, `${theme} ${w}x${h}: missing .lib-flap-title`);
        assert.equal(tm.text, 'Moby-Dick; or, The Whale', `${theme} ${w}x${h}: title text changed`);
        assert.equal(tm.hyphenSplit, false, `${theme} ${w}x${h}: split at hyphen in flap (${JSON.stringify(tm)})`);
        assert.ok(tm.lines <= 2, `${theme} ${w}x${h}: ordinary title took ${tm.lines} lines in flap (${JSON.stringify(tm)})`);
        assert.equal(tm.overflows, false, `${theme} ${w}x${h}: flap title overflows`);
      }
    }
    // Same on the book's own page (#library/<id>/details) at wide and narrow viewports
    for (const theme of ['habitus', 'proof', 'mordant']) {
      for (const [w, h] of [[1920, 1080], [900, 760]]) {
        await openView({ n: 12, theme, light: 'day', width: w, height: h, hash: '#library/w-moby-dick/details' });
        const tm = await titleMetrics('.bs-title');
        assert.ok(tm, `${theme} ${w}x${h}: missing .bs-title`);
        assert.equal(tm.text, 'Moby-Dick; or, The Whale');
        assert.equal(tm.hyphenSplit, false, `${theme} ${w}x${h}: split at hyphen on book page (${JSON.stringify(tm)})`);
        assert.ok(tm.lines <= 2, `${theme} ${w}x${h}: ordinary title took ${tm.lines} lines on book page (${JSON.stringify(tm)})`);
        assert.equal(tm.overflows, false, `${theme} ${w}x${h}: book page title overflows`);
      }
    }
    // A pathologically long unbreakable hyphenated token must never overflow its column
    const giant = 'Supercalifragilistic-expialidocious-extraordinary-compound';
    await openView({ n: 6, title: giant, theme: 'habitus', light: 'day', width: 1280, height: 800, hash: '#library/w-moby-dick' });
    const gm = await titleMetrics('.lib-flap-title');
    assert.equal(gm.text, giant);
    assert.equal(gm.overflows, false, `overlong hyphenated title overflowed flap: ${JSON.stringify(gm)}`);

    // Long subtitled titles stay readable headings (never crushed to 15px small print) and wrap naturally
    for (const [theme, light, textSize, title] of [
      ['mordant', 'day', 20, 'On Cloud Atlases and Salvage Cases: An Inquiry into Clouds & Currents'],
      ['proof', 'night', 20, 'Sensations of Palermo: A Study in Philosophy of Perception'],
      ['mordant', 'day', 17, 'On Cloud Atlases and Salvage Cases: An Inquiry into Clouds & Currents'],
    ]) {
      await openView({ n: 6, title, theme, light, width: 1920, height: 1080, textSize, hash: '#library/w-moby-dick' });
      const tm = await titleMetrics('.lib-flap-title');
      const byFs = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.lib-flap-by')).fontSize));
      assert.equal(tm.text, title);
      assert.equal(tm.overflows, false, `${theme}: subtitled title overflowed flap (${JSON.stringify(tm)})`);
      assert.ok(tm.fs >= (textSize >= 20 ? 24 : 21), `${theme} (${textSize}px): subtitled title shrank to ${tm.fs}px (author ${byFs}px)`);
      assert.ok(tm.fs >= byFs * 1.25, `${theme}: title (${tm.fs}px) must stay clearly larger than author (${byFs}px)`);
    }
  });

  // 2b. With 40 books By shelf, the facing covers stay (at least as many as on base) at 1920x1080 and 1280x800
  await runner.check('40 books By shelf keep facing covers at 1920x1080 and 1280x800', async () => {
    for (const [theme, light, width, height, textSize] of [
      ['mordant', 'day', 1920, 1080, 20],
      ['mordant', 'day', 1280, 800, 20],
      ['zwischenraum', 'day', 1920, 1080, 20],
      ['zwischenraum', 'day', 1280, 800, 20],
      ['fairsheet', 'day', 1920, 1080, 20],
      ['legenda', 'night', 1920, 1080, 20],
      ['legenda', 'night', 1280, 800, 20],
    ]) {
      await openView({ n: 40, theme, light, width, height, textSize, hash: '#library' });
      const m = await shelfMetrics();
      assert.ok(m.facing >= 4, `${theme} ${width}x${height}: expected >= 4 facing covers on 40-book By shelf, got ${JSON.stringify(m)}`);
      assert.equal(m.overflowX, false, `${theme} ${width}x${height}: horizontal overflow`);
    }
  });

  // 2c. Small libraries (5 and 12 books) keep the reading book facing you and never jump taller on click
  await runner.check('5 and 12 books keep reading books facing you and do not jump taller when opening details', async () => {
    // Mordant 1280x800: 12 books closed and 5 books open both keep Moby-Dick (being read) facing you.
    for (const [n, hash] of [[12, '#library'], [5, '#library/w-moby-dick'], [5, '#library']]) {
      await openView({ n, theme: 'mordant', light: 'day', width: 1280, height: 800, hash });
      const m = await shelfMetrics();
      const mobyFace = await page.evaluate(() => Boolean(document.querySelector('#book-w-moby-dick.face')));
      assert.equal(mobyFace, true, `mordant 1280x800 ${n} books (${hash}): reading book Moby-Dick must face you, got ${JSON.stringify(m)}`);
    }
    // 5 books at 1920x1080 (Mordant, Fair Sheet, Selvedge): clicking a book to open details keeps book height and facing covers steady.
    for (const theme of ['mordant', 'fairsheet', 'selvedge']) {
      await openView({ n: 5, theme, light: 'day', width: 1920, height: 1080, hash: '#library' });
      const before = await shelfMetrics();
      assert.ok(before.facing >= 3, `${theme} 5 books closed: expected >= 3 facing covers, got ${JSON.stringify(before)}`);
      await page.locator('#book-w-moby-dick').click();
      await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const after = await shelfMetrics();
      assert.ok(after.maxH <= before.maxH + 6, `${theme} 5 books jumped taller on click: closed=${before.maxH}px open=${after.maxH}px`);
      assert.ok(after.facing >= before.facing, `${theme} 5 books lost facing covers on click: closed=${before.facing} open=${after.facing}`);
    }
  });

  // 3. Few books (3, 6, 10) stand large and higher up; 40 books fill cleanly (Proof night 20px, Mordant day, Legenda night)
  await runner.check('3, 6, 10 and 40 books sit large and well-placed in Proof night (20px), Mordant day and Legenda night', async () => {
    // Proof night 1920x1080 at type size 20 (closed & open)
    for (const [n, hash] of [[3, '#library'], [6, '#library'], [6, '#library/w-moby-dick'], [10, '#library'], [40, '#library']]) {
      await openView({ n, theme: 'proof', light: 'night', width: 1920, height: 1080, textSize: 20, hash });
      const m = await shelfMetrics();
      assert.equal(m.overlapFlap, false, `proof ${n} ${hash}: overlaps flap`);
      assert.equal(m.overflowX, false, `proof ${n} ${hash}: horizontal overflow`);
      assert.ok(m.minTop <= 120, `proof ${n} ${hash}: sits too low (minTop=${m.minTop})`);
      if (n <= 6 && hash === '#library') assert.ok(m.maxH >= (n <= 3 ? 340 : 250), `proof ${n}: books too small (${m.maxH}px)`);
    }
    // Mordant day and Legenda night at 1920x1080: 3, 6 (closed & open), 10, 40
    for (const [theme, light] of [['mordant', 'day'], ['legenda', 'night']]) {
      for (const [n, hash] of [[3, '#library'], [6, '#library'], [6, '#library/w-moby-dick'], [10, '#library'], [40, '#library']]) {
        await openView({ n, theme, light, width: 1920, height: 1080, hash });
        const m = await shelfMetrics();
        assert.equal(m.overlapFlap, false, `${theme} ${n} ${hash}: overlaps flap`);
        assert.equal(m.overflowX, false, `${theme} ${n} ${hash}: horizontal overflow`);
        if (n <= 10) {
          assert.ok(m.maxH >= 420, `${theme} ${n} ${hash}: few books should be larger (${m.maxH}px)`);
          assert.ok(m.minTop <= 280, `${theme} ${n} ${hash}: few books sit too low under empty space (minTop=${m.minTop}px)`);
        }
      }
    }
  });

  // 4. Shelf names and "Find a book" meet >= 4.5:1 WCAG contrast across all 11 themes, day and night
  await runner.check('shelf names and Find a book have at least 4.5:1 contrast across all 11 themes, day and night', async () => {
    const failures = [];
    for (const theme of ALL_THEMES) {
      for (const light of ['day', 'night']) {
        await openView({ n: 8, theme, light, width: 1920, height: 1080, hash: '#library' });
        const res = await page.evaluate(() => {
          const parseRgba = (s) => {
            const c = document.createElement('canvas'); c.width = c.height = 1;
            const g = c.getContext('2d'); g.fillStyle = s; g.fillRect(0, 0, 1, 1);
            const d = g.getImageData(0, 0, 1, 1).data;
            return [d[0], d[1], d[2], d[3] / 255];
          };
          const blend = (fg, bg, alpha = 1) => {
            const a = fg[3] * alpha;
            return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a)];
          };
          const lum = ([r, g, b]) => {
            const ch = [r, g, b].map(v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
            return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
          };
          const cr = (a, b) => { const x = lum(a), y = lum(b); return +((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toFixed(2); };
          const bg = parseRgba(getComputedStyle(document.body).backgroundColor);
          const inp = document.querySelector('.lib-find input');
          const phCs = inp ? getComputedStyle(inp, '::placeholder') : null;
          const phCr = phCs ? cr(blend(parseRgba(phCs.color), bg, parseFloat(phCs.opacity)), bg) : null;
          const grp = document.querySelector('.st-group, .m-name');
          const grpCs = grp ? getComputedStyle(grp) : null;
          const grpCr = grpCs ? cr(blend(parseRgba(grpCs.color), bg, parseFloat(grpCs.opacity)), bg) : null;
          const head = document.getElementById('head');
          const headBg = head ? parseRgba(getComputedStyle(head).backgroundColor) : bg;
          const effHeadBg = headBg[3] > 0.5 ? headBg : bg;
          const rh = document.querySelector('#rail-here .rh-label');
          const rhCs = rh ? getComputedStyle(rh) : null;
          const rhCr = rhCs ? cr(blend(parseRgba(rhCs.color), effHeadBg, parseFloat(rhCs.opacity)), effHeadBg) : null;
          return { phCr, grpCr, rhCr };
        });
        if (res.phCr == null || res.phCr < 4.5) failures.push(`${theme}/${light} Find a book: ${res.phCr}`);
        if (res.grpCr == null || res.grpCr < 4.5) failures.push(`${theme}/${light} shelf group name: ${res.grpCr}`);
        if (res.rhCr != null && res.rhCr < 4.5) failures.push(`${theme}/${light} rail shelf label: ${res.rhCr}`);
      }
    }
    assert.deepEqual(failures, [], `low contrast: ${failures.join('; ')}`);
  });

  await runner.check('zero uncaught page errors', () => {
    assert.deepEqual(pageErrors, []);
  });

  await page.close();
} finally {
  await browser.close();
  await srv.stop();
}

process.exit(runner.finish() ? 1 : 0);
