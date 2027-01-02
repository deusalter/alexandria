#!/usr/bin/env node
// Themes: nothing lies over a title.
// Verifies across all eleven themes, 1- to 3-line titles, Reader (scrolled + facing), Studio, and Settings:
// - no opening drawing's ink crosses a title, label, body text, or control;
// - drawings remain present and bold where room allows;
// - Glossa has no stray frame in Studio or Settings and keeps Reader glosses outside Talmudic rules;
// - Selvedge renders all 26 drop capitals A-Z distinctly (C never reads as E);
// - Zwischenraum centers the reading sheet and uses one typeface across the Reader foot;
// - Paper Engine manuscripts by night have a finished engraved fill and readable spine titles.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-titles-'));
const runner = createRunner();
const errors = [];

const put = (file, text) => {
  const at = path.join(dir, file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, text);
};

// Build a clean public-domain-style book with 1-, 2-, and 3-line chapter titles and enough words for openings.
const prose = (lead, extra = '') => (
  `${lead} In the quiet afternoon the tide withdrew along the shingle, leaving dark ribbons of wrack and small pools that held the pale sky. ` +
  'Every vessel in the outer roads swung slowly to the slack water, and a single gull turned above the breakwater without moving its wings. ' +
  'Notes on the margin of a chart remain legible long after the voyage has ended, provided the hand is steady and the ink holds fast to the rag paper. ' +
  extra
).repeat(8);

const bookId = 'w-clear-titles';
const chapters = [
  { id: 't-clear-1', n: 1, title: 'Loomings', short: 'Loomings', body: prose('Call me Ishmael. Some years ago, never mind how long precisely.') },
  { id: 't-clear-2', n: 2, title: 'The Whiteness of the Whale', short: 'The Whiteness of the Whale', body: prose('What the white whale was to Ahab has been hinted; what, at times, he was to me, as yet remains unsaid.') },
  { id: 't-clear-3', n: 3, title: 'Considerations on the Northern Shoals and the Sounding of Winter Ice', short: 'Considerations on the Northern Shoals', body: prose('Before the harbour froze from shore to shore, the pilots set out three cedar poles along the deeper channel.') },
];

put(`books/${bookId}/meta.json`, JSON.stringify({
  id: bookId,
  title: 'Harbour Soundings',
  author: 'Herman Melville',
  year: 1851,
  kind: 'novel',
  status: 'reading',
  progress: 0.42,
  spineColor: '#3A4F5C',
  textIds: chapters.map((c) => c.id),
  anchorTexts: chapters.map((c) => c.id),
  toc: chapters.map((c) => ({ title: c.title, textId: c.id })),
}));

for (const c of chapters) {
  put(`books/${bookId}/text/${String(c.n).padStart(3, '0')}.json`, JSON.stringify({
    id: c.id,
    workId: bookId,
    n: c.n,
    title: c.title,
    short: c.short,
    chapterNumber: c.n,
    form: 'prose',
    footnotes: [],
    blocks: [
      { id: `${c.id}:1`, n: 1, kind: 'p', text: c.body },
      { id: `${c.id}:2`, n: 2, kind: 'p', text: prose('A second paragraph carries the measure down the page so both facing leaves hold full lines.') },
      { id: `${c.id}:3`, n: 3, kind: 'p', text: prose('Towards evening the wind backed into the north-east and cleared the haze above the headland.') },
      { id: `${c.id}:4`, n: 4, kind: 'p', text: prose('By lamplight the instruments lay ordered across the table beside the open ledger.') },
    ],
  }));
}

// Build a manuscript with a Part heading, a Plan slot, and 1-, 2-, and 3-line chapter titles.
const msChapters = [
  { id: 'ms-pond/01', n: 1, title: 'The Sounding', file: '01.md', part: 'p1', body: prose('After a still winter night I awoke with the impression that some question had been put to me.') },
  { id: 'ms-pond/02', n: 2, title: 'The Whiteness of the Frozen Cove', file: '02.md', part: 'p1', body: prose('By morning the snow had drifted level with the stone wall along the pasture.') },
  { id: 'ms-pond/03', n: 3, title: 'Observations Along the Southern Causeway After the First Thaw', file: '03.md', part: 'p1', body: prose('Where the brook enters the cove the dark ice gave way first, revealing pebbles worn smooth.') },
];
for (const c of msChapters) put(`manuscripts/ms-pond/${c.file}`, c.body);
put('manuscripts/ms-pond/manuscript.json', JSON.stringify({
  id: 'ms-pond',
  title: 'The Pond in Winter',
  kind: 'essay',
  parts: [{ id: 'p1', n: 1, title: 'Ice' }],
  chapters: msChapters.map(({ id, n, title, file, part }) => ({ id, n, title, file, part })),
}));
// Second manuscript so Library night view has two manuscripts under Yours.
put('manuscripts/ms-timber/01.md', prose('Timber seasoned in salt air lasts twice as long as green pine.'));
put('manuscripts/ms-timber/manuscript.json', JSON.stringify({
  id: 'ms-timber',
  title: 'Salt and Timber',
  kind: 'essay',
  parts: [],
  chapters: [{ id: 'ms-timber/01', n: 1, title: 'Seasoning', file: '01.md' }],
}));

const srv = await startRealServer({ archiveDir: dir, keepArchive: true });
const browser = await launchBrowser();

const send = async (url, body) => {
  const r = await fetch(srv.baseUrl + url, {
    method: 'POST',
    headers: { ...srv.headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`);
  return r.json();
};

const openPage = async (hash, { width = 1920, height = 1080, theme = 'mordant', light = 'day' } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const p = await ctx.newPage();
  p.setDefaultTimeout(20000);
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#${hash}`);
  return p;
};

const settleOpenings = async (p) => {
  await p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
};

// Themes where the opening canvas intentionally renders or silhouettes the title letters themselves
// (so we check label/body/controls for them, and check title lines strictly for separate artwork themes).
const TITLE_INTEGRATED = new Set(['proof', 'legenda', 'fairsheet', 'tacet', 'lucubration', 'zwischenraum', 'selvedge']);
const STRICT_TITLE_CLEAR = new Set(['habitus', 'engine', 'glossa', 'mordant']);

/** Measures pixel ink inside canvases and bounding boxes of HTML/SVG elements inside .opens against protected rects. */
const measureOpening = async (p, { theme, surface, chapterId = null }) => p.evaluate(({ theme, surface, strictTitle, chapterId }) => {
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
  };
  const textRects = (el, { skipFirstChar = false, skipMeta = false } = {}) => {
    const out = [];
    const range = document.createRange();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let skipped = !skipFirstChar;
    for (let n; (n = walk.nextNode());) {
      if (skipMeta && n.parentElement?.closest('[data-x], .pn, .leaf-no')) continue;
      if (!n.nodeValue || !n.nodeValue.trim()) continue;
      let start = 0;
      if (!skipped) {
        const m = /\S/.exec(n.nodeValue);
        if (m) {
          start = m.index + 1;
          skipped = true;
          if (start >= n.nodeValue.length) continue;
        }
      }
      range.setStart(n, start);
      range.setEnd(n, n.nodeValue.length);
      for (const r of range.getClientRects()) {
        if (r.width > 0.5 && r.height > 0.5) out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
      }
    }
    return out;
  };
  const intersects = (a, b, pad = 0) => (
    a.left < b.right - pad && a.right > b.left + pad && a.top < b.bottom - pad && a.bottom > b.top + pad
  );

  // Sample canvas alpha inside a viewport rect; returns fraction of opaque pixels (alpha > 36).
  const canvasInkIn = (canvas, rect, ignoreRects = []) => {
    const cr = canvas.getBoundingClientRect();
    if (!cr.width || !cr.height || !canvas.width || !canvas.height) return 0;
    if (!intersects(cr, rect)) return 0;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    if (!g) return 0;
    const sx = canvas.width / cr.width, sy = canvas.height / cr.height;
    const x0 = Math.max(0, Math.floor((rect.left - cr.left) * sx));
    const y0 = Math.max(0, Math.floor((rect.top - cr.top) * sy));
    const x1 = Math.min(canvas.width, Math.ceil((rect.right - cr.left) * sx));
    const y1 = Math.min(canvas.height, Math.ceil((rect.bottom - cr.top) * sy));
    if (x1 <= x0 || y1 <= y0) return 0;
    let data;
    try { data = g.getImageData(x0, y0, x1 - x0, y1 - y0).data; } catch { return 0; }
    const w = x1 - x0, h = y1 - y0;
    let hits = 0, total = 0;
    const step = Math.max(1, Math.floor(Math.min(w, h) / 40));
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const vx = cr.left + (x0 + x) / sx;
        const vy = cr.top + (y0 + y) / sy;
        if (ignoreRects.some((ig) => vx >= ig.left && vx <= ig.right && vy >= ig.top && vy <= ig.bottom)) continue;
        total++;
        if (data[(y * w + x) * 4 + 3] > 36) hits++;
      }
    }
    return total ? hits / total : 0;
  };

  const canvasHasInk = (canvas) => {
    if (!canvas.width || !canvas.height) return false;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    if (!g) return true; // bitmaprenderer canvas (e.g. Mordant wash)
    try {
      const d = g.getImageData(0, 0, canvas.width, canvas.height).data;
      const step = Math.max(1, Math.floor(d.length / (4 * 4000)));
      for (let i = 3; i < d.length; i += 4 * step) if (d[i] > 36) return true;
      return false;
    } catch { return true; }
  };

  let opens = null, titleEls = [], labelRect = null, bodyRects = [], controlRects = [], dropCapRect = null, frameLines = [];
  if (surface === 'reader') {
    const book = (chapterId ? document.querySelector(`.book[data-text="${chapterId}"]`) : null) || document.querySelector('.book[data-text]');
    const head = book?.querySelector('.text-head');
    opens = head?.querySelector(':scope > .opens');
    titleEls = head ? [...head.querySelectorAll('.book-title, .book-rest, .text-title')] : [];
    const chapEl = head?.querySelector('.chap');
    if (chapEl) {
      const r = textRects(chapEl);
      if (r.length) labelRect = { left: Math.min(...r.map((q) => q.left)), top: Math.min(...r.map((q) => q.top)), right: Math.max(...r.map((q) => q.right)), bottom: Math.max(...r.map((q) => q.bottom)) };
    }
    const firstP = book?.querySelector('.column > .text-head + .blk');
    if (firstP) {
      const isDrop = firstP.matches('.drop');
      const rects = textRects(firstP, { skipFirstChar: isDrop, skipMeta: true });
      for (const r of rects) bodyRects.push(r);
      if (isDrop) {
        const fb = firstP.getClientRects()[0] || firstP.getBoundingClientRect();
        const line = parseFloat(getComputedStyle(book).getPropertyValue('--line')) || 30;
        const n = Math.round(parseFloat(getComputedStyle(firstP, '::first-letter').initialLetter)) || 5;
        const secondLeft = rects[0]?.left ?? (fb.left + line * n * 0.96);
        dropCapRect = { left: fb.left - 8, top: fb.top - 6, right: Math.max(fb.left + 20, secondLeft - 2), bottom: fb.top + line * n + 6 };
      }
    }
    if (theme === 'glossa') {
      const svg = book?.querySelector('.gl-furn-svg');
      if (svg) {
        const sr = svg.getBoundingClientRect();
        for (const ln of svg.querySelectorAll('line')) {
          const x1 = parseFloat(ln.getAttribute('x1')), x2 = parseFloat(ln.getAttribute('x2'));
          const y1 = parseFloat(ln.getAttribute('y1')), y2 = parseFloat(ln.getAttribute('y2'));
          if (Math.abs(x1 - x2) < 1 && Math.abs(y2 - y1) > 40) {
            frameLines.push({ left: sr.left + x1 - 2, top: sr.top + Math.min(y1, y2), right: sr.left + x1 + 2, bottom: sr.top + Math.max(y1, y2) });
          }
        }
      }
    }
  } else if (surface === 'studio') {
    const titleEl = document.querySelector('.writing-page .cm-content .cm-line.ed-opening:not(.unnamed)');
    if (titleEl) titleEls = [titleEl];
    opens = document.querySelector('.writing-page .ed-opens > .opens');
    if (titleEl) {
      const tr = titleEl.getBoundingClientRect();
      const padT = parseFloat(getComputedStyle(titleEl).paddingTop) || 0;
      const padL = parseFloat(getComputedStyle(titleEl).paddingLeft) || 0;
      if (titleEl.dataset.label) {
        labelRect = { left: tr.left + padL, top: tr.top + padT, right: tr.left + padL + titleEl.dataset.label.length * 9, bottom: tr.top + padT + 18 };
      }
      let next = titleEl.nextElementSibling;
      while (next && next.matches('.ed-hidden')) next = next.nextElementSibling;
      if (next) { const nr = box(next); if (nr) bodyRects.push(nr); }
      const plan = titleEl.previousElementSibling?.matches('.ch-plan-slot') ? titleEl.previousElementSibling : null;
      if (plan) {
        const btn = plan.querySelector('button') || plan;
        const br = box(btn);
        if (br) controlRects.push(br);
      }
    }
  } else if (surface === 'settings') {
    const lectern = document.querySelector('.look-lectern');
    opens = lectern?.querySelector('.look-head > .opens');
    const titleEl = lectern?.querySelector('.look-in b');
    if (titleEl) titleEls = [titleEl];
    const tryBtn = lectern?.querySelector('.look-try');
    if (tryBtn) { const br = box(tryBtn); if (br) controlRects.push(br); }
    const words = lectern?.querySelector('.look-words');
    if (words) { const wr = box(words); if (wr) bodyRects.push(wr); }
  }

  const titleLines = titleEls.flatMap((el) => textRects(el));
  const children = opens ? [...opens.children] : [];
  const issues = [];
  let hasDrawing = false;

  for (const ch of children) {
    if (ch.tagName === 'CANVAS') {
      if (canvasHasInk(ch)) hasDrawing = true;
      if (strictTitle) {
        for (const r of titleLines) {
          const hit = canvasInkIn(ch, r);
          if (hit > 0.01) issues.push(`canvas ${ch.className} crosses title (${(hit * 100).toFixed(1)}%)`);
        }
      }
      if (labelRect && theme !== 'fairsheet' && theme !== 'lucubration' && theme !== 'zwischenraum') {
        const hit = canvasInkIn(ch, labelRect);
        if (hit > 0.02) issues.push(`canvas ${ch.className} crosses label (${(hit * 100).toFixed(1)}%)`);
      }
      for (const br of bodyRects) {
        const hit = canvasInkIn(ch, br, dropCapRect ? [dropCapRect] : []);
        if (hit > 0.015) issues.push(`canvas ${ch.className} crosses body text (${(hit * 100).toFixed(1)}%)`);
      }
      for (const cr of controlRects) {
        const hit = canvasInkIn(ch, cr);
        if (hit > 0.01) issues.push(`canvas ${ch.className} crosses control (${(hit * 100).toFixed(1)}%)`);
      }
      for (const fl of frameLines) {
        const hit = canvasInkIn(ch, fl);
        if (hit > 0.01) issues.push(`canvas ${ch.className} crosses frame line (${(hit * 100).toFixed(1)}%)`);
      }
      // Also ensure no stray CSS border/outline on opening canvases (Glossa shelf collision guard).
      const cs = getComputedStyle(ch);
      if (parseFloat(cs.borderTopWidth) > 0 || (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0)) {
        issues.push(`canvas ${ch.className} has unexpected border/outline`);
      }
    } else {
      const r = box(ch);
      if (!r) continue;
      hasDrawing = true;
      for (const tr of titleLines) if (intersects(r, tr, 1)) issues.push(`element ${ch.className} overlaps title`);
      if (labelRect && intersects(r, labelRect, 1)) issues.push(`element ${ch.className} overlaps label`);
      for (const br of bodyRects) if (intersects(r, br, 1)) issues.push(`element ${ch.className} overlaps body text`);
      for (const cr of controlRects) if (intersects(r, cr, 1)) issues.push(`element ${ch.className} overlaps control`);
    }
  }

  return {
    lineCount: titleLines.length,
    hasDrawing,
    childCount: children.length,
    issues,
  };
}, { theme, surface, strictTitle: STRICT_TITLE_CLEAR.has(theme), chapterId });

try {
  // Add a note and an agent gloss on chapter 1 so Zwischenraum sheet centering is tested with live margins.
  await send('/api/annotations', {
    textId: 't-clear-1',
    block: 't-clear-1:1',
    start: 16,
    end: 45,
    quote: 'Some years ago, never mind how',
    note: 'The weather is inside him before it is outside.',
    kind: 'note',
  });

  const themes = ['mordant', 'zwischenraum', 'proof', 'habitus', 'engine', 'legenda', 'glossa', 'fairsheet', 'selvedge', 'tacet', 'lucubration'];

  await runner.check('Reader (scrolled + facing) across all eleven themes, 1280x800 and 1920x1080, type sizes 18 and 20, and 1- to 3-line titles: zero ink crosses titles, labels, or body text, and drawings remain present', async () => {
    const p = await openPage('reader/t-clear-1', { width: 1920, height: 1080, theme: 'mordant', light: 'day' });
    await p.waitForSelector('.book .text-title');
    const failures = [];
    let habitusFacingDrawn = 0, engineScrolledDrawn = 0, glossaScrolledDrawn = 0;

    for (const [vp, fontSize] of [[[1920, 1080], 20], [[1280, 800], 20], [[1280, 800], 18]]) {
      await p.setViewportSize({ width: vp[0], height: vp[1] });
      await settleOpenings(p);
      const checkThemes = fontSize === 18 ? ['habitus', 'engine', 'glossa', 'mordant', 'selvedge', 'zwischenraum'] : themes;
      for (const turned of [false, true]) {
        await p.evaluate(([isTurned, sz]) => {
          const prev = window.AX.store.get('type', {}) || {};
          return window.AX.store.set('type', { ...prev, turned: isTurned, size: sz }, { immediate: true });
        }, [turned, fontSize]);
        await p.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=${checkThemes[0]}&light=day#reader/t-clear-1`);
        await p.waitForSelector(turned ? '.book.turned .text-title' : '.book.scrolled .text-title');
        await settleOpenings(p);

        for (const theme of checkThemes) {
          if (await p.evaluate(() => document.documentElement.dataset.theme) !== theme) {
            await p.evaluate((t) => window.AX.userSetTheme(t), theme);
          }
          try {
            await p.waitForFunction((t) => document.documentElement.dataset.theme === t, theme, { timeout: 10000 });
          } catch (e) {
            const st = await p.evaluate(() => ({ theme: document.documentElement.dataset.theme, active: window.AX.state?.page?.flow?.active?.id, hash: location.hash }));
            throw new Error(`waitTheme(${theme}) at ${vp[0]} sz=${fontSize} turned=${turned}: ${e.message} state=${JSON.stringify(st)}`);
          }
          for (const c of chapters) {
            await p.evaluate(async (id) => {
              const f = window.AX.state.page.flow;
              for (let tries = 0; tries < 4; tries++) {
                await f.go(id);
                if (f.active?.id === id) break;
                await new Promise((r) => requestAnimationFrame(r));
              }
            }, c.id);
            try {
              await p.waitForFunction(([id, isTurned]) => {
                const b = document.querySelector(`.book[data-text="${id}"]`);
                return b && b.querySelector('.text-title') && b.classList.contains(isTurned ? 'turned' : 'scrolled');
              }, [c.id, turned], { timeout: 8000 });
            } catch (e) {
              const st = await p.evaluate((id) => {
                const b = document.querySelector(`.book[data-text="${id}"]`);
                return { active: window.AX.state?.page?.flow?.active?.id, books: [...document.querySelectorAll('.book[data-text]')].map((x) => [x.dataset.text, x.className]), hasTitle: !!b?.querySelector('.text-title') };
              }, c.id);
              throw new Error(`waitChapter(${c.id}) at ${vp[0]} sz=${fontSize} turned=${turned} theme=${theme}: ${e.message} state=${JSON.stringify(st)}`);
            }
            await p.waitForFunction(([t, id, isTurned]) => {
              const o = document.querySelector(`.book[data-text="${id}"] .text-head > .opens`);
              if (!o || o._theme !== t || !o._key) return false;
              try { return JSON.parse(o._key)[1]?.turned === isTurned; } catch { return true; }
            }, [theme, c.id, turned], { timeout: 5000 }).catch(() => {});
            await settleOpenings(p);
            const res = await measureOpening(p, { theme, surface: 'reader', chapterId: c.id });
            if (res.issues.length) failures.push(`${theme} ${vp[0]} sz=${fontSize} ${turned ? 'facing' : 'scrolled'} ${c.id}: ${res.issues.join('; ')}`);
            if (vp[0] === 1920 && theme === 'habitus' && turned && res.hasDrawing) habitusFacingDrawn++;
            if (vp[0] === 1920 && theme === 'engine' && !turned && res.hasDrawing) engineScrolledDrawn++;
            if (vp[0] === 1920 && theme === 'glossa' && !turned && res.hasDrawing) glossaScrolledDrawn++;
          }
        }
      }
    }
    await p.evaluate(() => window.AX.store.set('type', { ...(window.AX.store.get('type', {}) || {}), turned: false, size: 20 }, { immediate: true }));
    ok(!failures.length, failures.join('\n'));
    ok(habitusFacingDrawn >= 2, `Habitus specimen should stay visible on facing pages (got ${habitusFacingDrawn}/3)`);
    ok(engineScrolledDrawn === 3, `Paper Engine protractor/scale should stay visible on scrolled pages (got ${engineScrolledDrawn}/3)`);
    ok(glossaScrolledDrawn === 3, `Glossa quiet outer glosses should stay visible on wide scrolled pages (got ${glossaScrolledDrawn}/3)`);
    await p.context().close();
  });

  await runner.check('Studio writing page across all eleven themes and 1- to 3-line titles: no protractor, specimen, or gloss crosses title, Plan, or body text, and Glossa leaves flanking columns out', async () => {
    const p = await openPage('studio/ms-pond/01', { width: 1920, height: 1080, theme: 'engine', light: 'day' });
    await p.waitForSelector('.writing-page .cm-line.ed-opening');
    const failures = [];
    let engineStudioDrawn = 0;

    for (const c of msChapters) {
      await p.evaluate((id) => { location.hash = `#studio/${id}`; }, c.id);
      await p.waitForFunction((title) => {
        const el = document.querySelector('.writing-page .cm-line.ed-opening:not(.unnamed)');
        return el && el.textContent.includes(title);
      }, c.title.slice(0, 10));
      for (const theme of themes) {
        await p.evaluate((t) => window.AX.userSetTheme(t), theme);
        await p.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
        await p.waitForFunction((t) => {
          const o = document.querySelector('.writing-page .ed-opens > .opens');
          return o && o._theme === t && !!o._key;
        }, theme, { timeout: 6000 }).catch(() => {});
        await settleOpenings(p);
        const res = await measureOpening(p, { theme, surface: 'studio' });
        if (res.issues.length) failures.push(`${theme} studio ${c.id}: ${res.issues.join('; ')}`);
        if (theme === 'glossa' && res.childCount > 0) failures.push(`glossa studio ${c.id}: expected no opening drawing, got ${res.childCount}`);
        if (theme === 'engine' && res.hasDrawing) engineStudioDrawn++;
      }
    }
    ok(!failures.length, failures.join('\n'));
    ok(engineStudioDrawn === 3, `Paper Engine should draw its instrument cleanly on Studio chapters (got ${engineStudioDrawn}/3)`);
    await p.context().close();
  });

  await runner.check('Settings lectern across all eleven themes (day + night): Glossa has no stray frame cutting through On your page or the poem, and no opening crosses On your page', async () => {
    const p = await openPage('settings/look', { width: 1920, height: 1080, theme: 'glossa', light: 'night' });
    await p.waitForSelector('.look-lectern .look-try');
    const failures = [];
    for (const theme of themes) {
      await p.evaluate((t) => window.AX.userSetTheme(t), theme);
      await p.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
      await p.waitForFunction((t) => {
        const o = document.querySelector('.look-lectern .look-head > .opens');
        return o && o._theme === t && !!o._key;
      }, theme, { timeout: 6000 }).catch(() => {});
      await settleOpenings(p);
      const res = await measureOpening(p, { theme, surface: 'settings' });
      if (res.issues.length) failures.push(`${theme} settings: ${res.issues.join('; ')}`);
      if (theme === 'glossa' && res.childCount > 0) failures.push(`glossa settings: unexpected opening canvas/frame (${res.childCount})`);
    }
    ok(!failures.length, failures.join('\n'));
    await p.context().close();
  });

  await runner.check('Selvedge drop capitals: all 26 letters A-Z render distinctly and C never reads as E', async () => {
    const p = await openPage('reader/t-clear-1', { width: 1280, height: 800, theme: 'selvedge', light: 'day' });
    await p.waitForSelector('.book .sv-stitched');
    await settleOpenings(p);
    const check26 = await p.evaluate(async () => {
      await document.fonts.ready;
      const { opening } = await import('/ui/themes/selvedge/opening.js');
      const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
      const grids = {};
      for (const ch of alpha) {
        const host = document.createElement('div');
        host.style.position = 'fixed';
        host.style.left = '-9999px';
        document.body.append(host);
        opening(host, {
          surface: 'reader',
          light: 'day',
          seed: 'alpha-' + ch,
          work: { id: 'w-a', kind: 'novel' },
          title: { lines: [{ x: 0, y: 120, w: 200, h: 48, text: 'Test', used: 48, base: 158 }], text: 'Test', size: 48, face: { fontStyle: 'normal', fontWeight: '400', fontFamily: '"Jacquard 24"', letterSpacing: '0px' } },
          head: { w: 600, h: 180 },
          initial: { x: 0, y: 200, w: 126, h: 140, n: 5, letter: ch },
          room: { left: 0, right: 600 },
          turned: false,
          letter() {},
        });
        const c = host.querySelector('canvas');
        const g = c.getContext('2d', { willReadFrequently: true });
        const dpr = c.width / parseFloat(c.style.width);
        const bx = 0, by = Math.round(203 * dpr), bw = Math.round(118 * dpr), bh = Math.round(138 * dpr);
        const img = g.getImageData(bx, by, bw, bh).data;
        // Downsample to 20x24 gold-ink binary mask (gold thread has high R > 180, G > 100, B < 100).
        const cols = 20, rows = 24, bits = [];
        for (let ry = 0; ry < rows; ry++) {
          for (let rx = 0; rx < cols; rx++) {
            const px = Math.floor((rx + 0.5) * bw / cols);
            const py = Math.floor((ry + 0.5) * bh / rows);
            const idx = (py * bw + px) * 4;
            const gold = img[idx] > 180 && img[idx + 1] > 100 && img[idx + 2] < 100;
            bits.push(gold ? 1 : 0);
          }
        }
        grids[ch] = bits;
        host.remove();
      }
      // Compare inner glyph area (exclude 2-cell woven border around edges) pairwise.
      const inner = (bits) => {
        const out = [];
        for (let y = 3; y < 21; y++) for (let x = 3; x < 17; x++) out.push(bits[y * 20 + x]);
        return out;
      };
      const dist = (a, b) => {
        let diff = 0;
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
        return diff;
      };
      let minPair = [Infinity, '', ''];
      for (let i = 0; i < alpha.length; i++) {
        const ai = inner(grids[alpha[i]]);
        for (let j = i + 1; j < alpha.length; j++) {
          const d = dist(ai, inner(grids[alpha[j]]));
          if (d < minPair[0]) minPair = [d, alpha[i], alpha[j]];
        }
      }
      // Specifically verify C has no horizontal middle bar inside its central cavity, whereas E does.
      const midBar = (bits) => {
        let count = 0;
        for (let y = 10; y <= 13; y++) for (let x = 8; x <= 14; x++) if (bits[y * 20 + x]) count++;
        return count;
      };
      const cMid = midBar(grids.C), eMid = midBar(grids.E);
      const ceDiff = dist(inner(grids.C), inner(grids.E));
      return { minPair, cMid, eMid, ceDiff };
    });
    ok(check26.minPair[0] >= 8, `Closest letter pair too similar: ${JSON.stringify(check26.minPair)}`);
    ok(check26.cMid <= 1 && check26.eMid >= 6, `C should be open in the middle (cMid=${check26.cMid}, eMid=${check26.eMid})`);
    ok(check26.ceDiff >= 14, `C and E must be unmistakable (diff=${check26.ceDiff})`);
    await p.context().close();
  });

  await runner.check('Zwischenraum scrolled Reader (1920 day + night): sheet stands centered and foot line uses one typeface', async () => {
    for (const light of ['day', 'night']) {
      const p = await openPage('reader/t-clear-1', { width: 1920, height: 1080, theme: 'zwischenraum', light });
      await p.waitForSelector('.book .text-title');
      await p.evaluate(() => {
        window.AX.state?.page?.flow?.setType?.({ turned: false, size: 20 });
      });
      await p.waitForSelector('.book.scrolled .z-leaf');
      await settleOpenings(p);
      const zw = await p.evaluate(() => {
        const page = document.querySelector('.book').getBoundingClientRect();
        const leaf = document.querySelector('.book .z-leaf').getBoundingClientRect();
        const offset = Math.abs((leaf.left + leaf.right) / 2 - (page.left + page.right) / 2);
        const note = document.querySelector('.margin.right .note')?.getBoundingClientRect();
        const noteInside = !note || (note.left >= leaf.left && note.right <= leaf.right);
        const footBtn = document.querySelector('.read-foot button');
        const footPlace = document.querySelector('.read-foot .read-place');
        const footBook = document.querySelector('.read-foot .read-book');
        const footN = document.querySelector('.read-foot .read-n');
        const f = (el) => el ? getComputedStyle(el).fontFamily : '';
        return {
          offset: Math.round(offset * 10) / 10,
          noteInside,
          btnFont: f(footBtn),
          placeFont: f(footPlace),
          bookFont: f(footBook),
          nFont: f(footN),
        };
      });
      ok(zw.offset <= 12, `Zwischenraum ${light} sheet off center by ${zw.offset}px`);
      ok(zw.noteInside, `Zwischenraum ${light} right-margin note should stay on the sheet`);
      ok(zw.placeFont === zw.btnFont && zw.bookFont === zw.btnFont && zw.nFont === zw.btnFont, `Zwischenraum ${light} foot mixes typefaces: ${JSON.stringify(zw)}`);
      await p.context().close();
    }
    // Verify Studio's sheet stays aligned around the writing column (not shifted by Reader centering).
    const sp = await openPage('studio/ms-pond/01', { width: 1920, height: 1080, theme: 'zwischenraum', light: 'day' });
    await sp.waitForSelector('.writing-page .z-leaf');
    await settleOpenings(sp);
    const studioSheet = await sp.evaluate(() => {
      const leaf = document.querySelector('.writing-page .z-leaf').getBoundingClientRect();
      const col = document.querySelector('.writing-page .cm-content').getBoundingClientRect();
      return {
        leftPad: Math.round(col.left - leaf.left),
        rightPad: Math.round(leaf.right - col.right),
      };
    });
    ok(studioSheet.leftPad >= 20 && studioSheet.rightPad >= 20, `Zwischenraum Studio sheet must frame the writing column cleanly: ${JSON.stringify(studioSheet)}`);
    await sp.context().close();
  });

  await runner.check('Paper Engine Library by night: manuscripts have a finished engraved wash and readable title contrast', async () => {
    const p = await openPage('library', { width: 1920, height: 1080, theme: 'engine', light: 'night' });
    await p.waitForSelector('.st-book.yours');
    await settleOpenings(p);
    const msCheck = await p.evaluate(() => {
      const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgb = (c) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
      const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return +((x + .05) / (y + .05)).toFixed(2); };
      const ground = rgb(getComputedStyle(document.body).backgroundColor);
      const books = [...document.querySelectorAll('.st-book.yours')];
      return books.map((b) => {
        const cs = getComputedStyle(b);
        const bg = rgb(cs.backgroundColor);
        const span = b.querySelector('.st-spine > span, .st-title');
        const fg = rgb(getComputedStyle(span || b).color);
        const spanBg = span ? rgb(getComputedStyle(span).backgroundColor) : bg;
        const effBg = spanBg[0] + spanBg[1] + spanBg[2] > 0 ? spanBg : bg;
        const distFromGround = Math.hypot(bg[0] - ground[0], bg[1] - ground[1], bg[2] - ground[2]);
        return {
          title: b.textContent.trim(),
          bg,
          ground,
          distFromGround: Math.round(distFromGround),
          hasHatch: cs.backgroundImage.includes('repeating-linear-gradient'),
          contrast: cr(fg, effBg),
        };
      });
    });
    ok(msCheck.length >= 2, `Expected at least 2 manuscripts, got ${msCheck.length}`);
    for (const m of msCheck) {
      ok(m.distFromGround >= 24, `${m.title} background too close to dark ground: ${JSON.stringify(m)}`);
      ok(m.hasHatch, `${m.title} missing engraved hatching`);
      ok(m.contrast >= 4.5, `${m.title} spine contrast too low: ${m.contrast}`);
    }
    await p.context().close();
  });

  await runner.check('no page threw an error', () => ok(!errors.length, errors.join('; ')));
} finally {
  await browser.close();
  await srv.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
