// One shared chapter measurer (app/ui/reader/measure-chapter.js) across Reader, facing pages, and Book's own page:
// Verifies with two long seeded books (Walden and Frankenstein):
// 1) Never opened: Book's own page shows exact p. N (0 error vs live Reader) for Chapter 1 marks once measured,
//    and honest ~p. N for Chapter 2+ marks, unmeasured Contents rows, and book totals (never pretending).
// 2) Breaks dropped (book-pages.json has exact chapter counts but breaks deleted): cold Book's own page in a
//    fresh browser context measures with the shared Reader measurer and matches the live Reader with 0 pages error
//    across all 24 marks (12 Walden + 12 Frankenstein), in both Facing pages and Scroll modes.
// 3) Matrix covers Proof night 1920x1080 and Mordant day 1280x800, plus oversized stored type.size = 26 (clamped to 24).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { addStarter } from '../server/starters.mjs';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const pageErrors = [];

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-one-measure-'));
let srv = null, browser = null;

async function apiJson(server, method, urlPath, body) {
  const res = await fetch(`${server.baseUrl}${urlPath}`, {
    method,
    headers: {
      ...server.headers,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(`${method} ${urlPath} -> ${res.status}: ${await res.text()}`);
  return res.json();
}

async function putState(server, key, value) {
  await apiJson(server, 'PUT', '/api/state', { key, value });
}

async function waitIndexed(server) {
  for (const end = Date.now() + 60000; (await (await fetch(`${server.baseUrl}/api/health`, { headers: server.headers })).json()).indexing;) {
    if (Date.now() >= end) throw new Error('indexing timed out');
    await new Promise((r) => setTimeout(r, 80));
  }
}

/** Seed marks across text 0 (first chapter) and the 3 longest prose chapters of a book. */
async function seedMarksForWork(server, workId) {
  const { texts } = await apiJson(server, 'GET', `/api/works/${encodeURIComponent(workId)}/texts?include=blocks`);
  assert.ok(texts.length >= 2, `${workId}: expected at least 2 texts, got ${texts.length}`);
  const ch1 = texts[0];
  const ch1Prose = (ch1.blocks || []).filter((b) => b.kind === 'p' && String(b.text || '').length > 90);
  const ch1Any = (ch1.blocks || []).filter((b) => String(b.text || '').trim().length >= 16);
  const later = texts
    .slice(1)
    .map((t, i) => ({ t, idx: i + 1, n: (t.blocks || []).filter((b) => b.kind === 'p' && String(b.text || '').length > 90).length }))
    .filter((x) => x.n >= 6)
    .sort((a, b) => b.n - a.n)
    .slice(0, 3)
    .sort((a, b) => a.idx - b.idx);

  const pickFrom = (ch, fracs, poolOverride = null) => {
    const prose = poolOverride || (ch.blocks || []).filter((b) => b.kind === 'p' && String(b.text || '').length > 90);
    assert.ok(prose.length >= 1, `${workId} ${ch.id}: no usable text blocks`);
    const used = new Set();
    const out = [];
    for (const f of fracs) {
      let bi = Math.min(prose.length - 1, Math.max(0, Math.floor(f * prose.length)));
      while (used.has(bi) && bi + 1 < prose.length) bi++;
      while (used.has(bi) && bi - 1 >= 0) bi--;
      if (used.has(bi)) continue;
      used.add(bi);
      const b = prose[bi];
      const text = String(b.text || '');
      const mid = Math.min(Math.max(4, Math.floor(text.length * 0.45)), Math.max(4, text.length - 18));
      const sp = text.indexOf(' ', mid);
      const start = sp > 0 && sp + 16 < text.length ? sp + 1 : 0;
      const end = Math.min(text.length, start + Math.min(22, Math.max(10, text.length - start)));
      out.push({ workId, textId: ch.id, target: b.id, start, end, quote: text.slice(start, end), isFirst: ch.id === ch1.id });
    }
    return out;
  };

  const specs = [
    ...(ch1Prose.length >= 6
      ? pickFrom(ch1, [0.06, 0.22, 0.40, 0.58, 0.76, 0.92], ch1Prose)
      : (ch1Any.length ? pickFrom(ch1, [0.5], ch1Any) : [])),
    ...later.flatMap(({ t }) => pickFrom(t, ch1Prose.length >= 6 ? [0.25, 0.78] : [0.08, 0.36, 0.64, 0.90])),
  ];
  assert.ok(specs.length >= 8, `${workId}: expected >= 8 marks, got ${specs.length}`);
  const created = [];
  for (const s of specs) {
    const res = await apiJson(server, 'POST', '/api/annotations', {
      workId: s.workId,
      textId: s.textId,
      block: s.target,
      target: s.target,
      start: s.start,
      end: s.end,
      quote: s.quote,
      kind: 'highlight',
      note: '',
    });
    created.push({ ...s, id: res.annotation?.id || res.id });
  }
  return { ch1Id: ch1.id, marks: created };
}

/** Measure the live Reader's exact whole-book page for every mark of a work (in Facing pages mode). */
async function measureReaderGroundTruth(ctx, server, { theme, light, workId, ch1Id, marks }) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(patient(30000));
  page.on('pageerror', (e) => pageErrors.push(e.message));
  try {
    await page.goto(`${server.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#reader/${encodeURIComponent(ch1Id)}`, { waitUntil: 'load' });
    await page.waitForFunction((cid) => {
      const P = window.AX?.state?.page;
      return P?.id === cid && P.bookPages?.complete && P.bookPages?.certain && (!P._chunked || P._chunksComplete);
    }, ch1Id, { timeout: 60000 });

    const byChapter = new Map();
    for (const m of marks) {
      if (!byChapter.has(m.textId)) byChapter.set(m.textId, []);
      byChapter.get(m.textId).push(m);
    }

    const truth = new Map();
    for (const [textId, list] of byChapter) {
      await page.evaluate((cid) => { location.hash = '#reader/' + cid; }, textId);
      await page.waitForFunction((cid) => {
        const P = window.AX?.state?.page;
        return P?.id === cid && P.bookPages?.certain && (!P._chunked || P._chunksComplete);
      }, textId, { timeout: 30000 });

      const chMap = await page.evaluate(async (items) => {
        const { rangeOf } = await import('/ui/reader/offsets.js');
        const P = window.AX.state.page;
        const g = P.flow.geo;
        const bp = P.bookPages;
        const chStart = parseInt(String(bp.chapterLabel(P.id) || '1').replace(/[^\d]/g, ''), 10) || 1;
        const lead = P.flow.leadOf?.(P) || 0;
        const stride = g.measure + g.fold;
        const cRect = P.col.getBoundingClientRect();
        const scroll = P.col.scrollLeft;
        const isRtl = getComputedStyle(P.col).direction === 'rtl';
        const ownPages = Math.max(1, P.wordPages || P.pages || 1);
        const colOf = (r) => {
          const from = isRtl ? cRect.right - r.right - scroll : r.left - cRect.left + scroll;
          return Math.max(0, Math.min(ownPages - 1, Math.floor((from + 2) / stride) - lead));
        };
        const out = {};
        for (const it of items) {
          const entry = P.blocks.get(it.target);
          const el = entry?.el;
          if (!el) continue;
          const rng = rangeOf(el, it.start, Math.min(el._text?.length || (it.start + 1), it.start + 1));
          const r = rng?.getClientRects?.()[0] || el.getClientRects()[0];
          const localCol = r ? colOf(r) : 0;
          out[it.id] = chStart + localCol;
        }
        return out;
      }, list);
      for (const [id, pg] of Object.entries(chMap)) truth.set(id, pg);
    }

    await page.evaluate(() => window.AX.store.settled());
    const countsFile = path.join(tmpDir, '.alexandria', 'book-pages.json');
    await waitForCondition(async () => {
      try {
        const rows = JSON.parse(await fs.readFile(countsFile, 'utf8'));
        return rows.some((r) => r.id === workId && Array.isArray(r.exact) && r.exact.every(Boolean));
      } catch { return false; }
    }, `persisted counts for ${workId}`, 15000);

    return truth;
  } finally {
    await page.close();
  }
}

/** Open Book's own page cold in a fresh browser context and read every mark slip's displayed page & tilde state. */
async function readBookPageSlipsCold(browserInst, server, { viewport, theme, light, workId, expectExactIds }) {
  const ctx = await browserInst.newContext({ viewport, reducedMotion: 'reduce' });
  await authenticateContext(ctx, server);
  const page = await ctx.newPage();
  page.setDefaultTimeout(patient(30000));
  page.on('pageerror', (e) => pageErrors.push(e.message));
  try {
    await page.goto(`${server.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#library/${encodeURIComponent(workId)}/details`, { waitUntil: 'load' });
    await page.waitForSelector('.bs-item .bs-pg', { timeout: 20000 });
    // Wait until async Reader-shared measurement finishes for every mark that should become exact.
    if (expectExactIds.length) {
      await page.waitForFunction((ids) => {
        const rows = new Map([...document.querySelectorAll('.bs-item')].map((el) => [el.dataset.slipId, el.querySelector('.bs-pg')?.textContent?.trim() || '']));
        return ids.every((id) => {
          const txt = rows.get(id);
          return Boolean(txt) && !txt.startsWith('~');
        });
      }, expectExactIds, { timeout: 30000 });
    } else {
      await page.waitForTimeout(300);
    }
    const slips = await page.evaluate(() => [...document.querySelectorAll('.bs-item')].map((el) => {
      const txt = el.querySelector('.bs-pg')?.textContent?.trim() || '';
      const approx = txt.startsWith('~');
      const num = parseInt(txt.replace(/[^\d]/g, ''), 10) || 0;
      return { id: el.dataset.slipId, text: txt, approx, page: num };
    }));
    const facts = await page.locator('.bs-facts').innerText();
    // Switch to Chapters tab to check honest ~ on chapter list too.
    const chTab = page.locator('.bs-tab[data-tab="chapters"]');
    let chapPages = [];
    if (await chTab.count()) {
      await chTab.click();
      await page.waitForSelector('.bs-chap .bs-pg', { timeout: 10000 });
      chapPages = await page.evaluate(() => [...document.querySelectorAll('.bs-chap .bs-pg')].map((e) => e.textContent.trim()));
    }
    return { slips: new Map(slips.map((s) => [s.id, s])), facts, chapPages };
  } finally {
    await ctx.close();
  }
}

try {
  const { work: waldenWork } = await addStarter(tmpDir, 'walden');
  const { work: frankWork } = await addStarter(tmpDir, 'frankenstein');

  // Also add a synthetic multi-page Chapter 1 book so never-opened multi-page Ch 1 exact breaks are always verified too.
  {
    const id = 'w-multi-ch1';
    const bookDir = path.join(tmpDir, 'books', id);
    const textDir = path.join(bookDir, 'text');
    await fs.mkdir(textDir, { recursive: true });
    const paras = [
      'Along the northern seawall the harbour lanterns cast steady arcs across the wet cobbles while the clerks tallied crates of cedar, salt, brass instruments, and bound ledgers carried ashore before the winter tide turned.',
      'In the lower room of the observatory the pendulums ticked against the stone pier, keeping an even measure through fog, gale, and long December afternoons when the estuary lay quiet under low cloud.',
      'The keeper opened the third ledger to the margins where earlier hands had pencilled dates, wind bearings, and corrections to the tables of refraction published forty years before in Edinburgh.',
      'Every vessel returning from the outer islands brought loose packets of letters, pressed leaves wrapped in oilskin, and rough sketches of headlands drawn while the anchor cable strained.',
    ];
    const mkCh = (cid, n, title, count) => {
      const blocks = Array.from({ length: count }, (_, i) => ({
        id: `${cid}:${i + 1}`,
        n: i + 1,
        kind: 'p',
        text: `Paragraph ${n}.${i + 1}. ${paras[i % paras.length]} ${paras[(i + 1) % paras.length]}`,
      }));
      const chars = blocks.reduce((s, b) => s + b.text.length, 0);
      return { id: cid, workId: id, n, label: `Chapter ${n}`, title, form: 'prose', words: Math.round(chars / 5.5), chars, blocks, footnotes: [] };
    };
    const chs = [
      mkCh('t-multi-ch1-1', 1, 'The Sounding', 48),
      mkCh('t-multi-ch1-2', 2, 'The Estuary', 24),
      mkCh('t-multi-ch1-3', 3, 'The Beacon', 24),
    ];
    for (let i = 0; i < chs.length; i++) {
      await fs.writeFile(path.join(textDir, `${String(i + 1).padStart(3, '0')}.json`), JSON.stringify(chs[i], null, 2) + '\n');
    }
    await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
      id,
      title: 'Soundings of the Pier',
      short: 'Soundings of the Pier',
      author: 'M. Halstead',
      kind: 'fiction',
      language: 'English',
      textIds: chs.map((c) => c.id),
      toc: chs.map((c) => ({ label: c.title, textId: c.id, depth: 0, chars: c.chars })),
    }, null, 2) + '\n');
  }

  srv = await startRealServer({ archiveDir: tmpDir, keepArchive: true });
  await waitIndexed(srv);
  await putState(srv, 'nav', 'left');
  await putState(srv, 'rail.folded', true);

  const walden = await seedMarksForWork(srv, waldenWork.id);
  const frank = await seedMarksForWork(srv, frankWork.id);
  const multiCh1 = await seedMarksForWork(srv, 'w-multi-ch1');
  const BOOKS = [
    { id: waldenWork.id, name: 'Walden', ...walden },
    { id: frankWork.id, name: 'Frankenstein', ...frank },
    { id: 'w-multi-ch1', name: 'Soundings of the Pier', ...multiCh1 },
  ];

  browser = await launchBrowser();

  async function runScenario({ label, theme, light, viewport, size }) {
    const countsFile = path.join(tmpDir, '.alexandria', 'book-pages.json');
    await fs.rm(countsFile, { force: true }).catch(() => {});
    await fs.rm(path.join(tmpDir, '.alexandria', 'chunk-cuts.json'), { force: true }).catch(() => {});
    await putState(srv, 'theme', theme);
    await putState(srv, 'light', light);
    await putState(srv, 'type', { size, ownSize: true, leading: 1.56, chars: 66, edge: 'even', turned: true });

    // 1. NEVER OPENED (facing pages = true AND scrolled = false):
    //    - Chapter 1 marks become exact p. N (no ~) and match the live Reader later with 0 error.
    //    - Chapter 2+ marks, Chapter 2+ in Contents, and book total MUST stay honest ~ (never pretending).
    const unopenedByMode = new Map();
    for (const turned of [true, false]) {
      await putState(srv, 'type', { size, ownSize: true, leading: 1.56, chars: 66, edge: 'even', turned });
      const modeName = turned ? 'Pages' : 'Scroll';
      const byBook = new Map();
      for (const b of BOOKS) {
        const ch1Ids = b.marks.filter((m) => m.isFirst).map((m) => m.id);
        const det = await readBookPageSlipsCold(browser, srv, { viewport, theme, light, workId: b.id, expectExactIds: ch1Ids });
        assert.ok(det.facts.includes('~'), `${label} ${modeName} ${b.name} never-opened: header must carry ~ (got "${det.facts}")`);
        assert.ok(det.chapPages.length >= 2, `${label} ${modeName} ${b.name}: expected >=2 chapters`);
        assert.ok(!det.chapPages[0].startsWith('~'), `${label} ${modeName} ${b.name}: ch1 must be exact p. 1 (got "${det.chapPages[0]}")`);
        assert.ok(det.chapPages.slice(1).every((t) => t.startsWith('~')), `${label} ${modeName} ${b.name}: unmeasured ch2+ must carry ~ (got ${JSON.stringify(det.chapPages.slice(0, 5))})`);
        for (const m of b.marks) {
          const s = det.slips.get(m.id);
          assert.ok(s, `${label} ${modeName} ${b.name}: missing slip ${m.id}`);
          if (m.isFirst) {
            assert.equal(s.approx, false, `${label} ${modeName} ${b.name}: ch1 mark ${m.target} should be exact after measurement (got "${s.text}")`);
          } else {
            assert.equal(s.approx, true, `${label} ${modeName} ${b.name}: unmeasured ch2+ mark ${m.target} MUST show ~ (got "${s.text}")`);
          }
        }
        byBook.set(b.id, det.slips);
      }
      unopenedByMode.set(modeName, byBook);
    }

    // 2. Open both books in the live Reader (Facing pages) to record ground-truth page numbers & book-pages.json.
    await putState(srv, 'type', { size, ownSize: true, leading: 1.56, chars: 66, edge: 'even', turned: true });
    const groundTruth = new Map();
    const ctxTruth = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    await authenticateContext(ctxTruth, srv);
    try {
      for (const b of BOOKS) {
        groundTruth.set(b.id, await measureReaderGroundTruth(ctxTruth, srv, { theme, light, workId: b.id, ch1Id: b.ch1Id, marks: b.marks }));
      }
    } finally {
      await ctxTruth.close();
    }

    // Verify Chapter 1 marks on the NEVER-OPENED Book's page matched the live Reader with 0 pages error (in BOTH Pages and Scroll!).
    for (const [modeName, byBook] of unopenedByMode) {
      for (const b of BOOKS) {
        const truth = groundTruth.get(b.id);
        const slips = byBook.get(b.id);
        const diffs = [];
        for (const m of b.marks.filter((x) => x.isFirst)) {
          const got = slips.get(m.id)?.page;
          const want = truth.get(m.id);
          if (got !== want) diffs.push({ target: m.target, got, want });
        }
        assert.deepEqual(diffs, [], `${label} ${modeName} ${b.name} never-opened ch1 marks disagreed with live Reader: ${JSON.stringify(diffs)}`);
      }
    }

    // 3. BREAKS DROPPED: keep exact chapter counts in book-pages.json, strip every `breaks` map,
    //    and open Book's own page cold in BOTH Facing pages and Scroll modes -> 24/24 marks exact (no ~) with 0 error!
    const rawRows = JSON.parse(await fs.readFile(countsFile, 'utf8'));
    const stripped = rawRows.map((r) => {
      const copy = { ...r };
      delete copy.breaks;
      return copy;
    });
    await fs.writeFile(countsFile, JSON.stringify(stripped, null, 2) + '\n');

    for (const turned of [true, false]) {
      await putState(srv, 'type', { size, ownSize: true, leading: 1.56, chars: 66, edge: 'even', turned });
      const modeName = turned ? 'Pages' : 'Scroll';
      for (const b of BOOKS) {
        const allIds = b.marks.map((m) => m.id);
        const det = await readBookPageSlipsCold(browser, srv, { viewport, theme, light, workId: b.id, expectExactIds: allIds });
        assert.ok(!det.facts.includes('~'), `${label} ${modeName} ${b.name} breaks-dropped: counted header must not carry ~ (got "${det.facts}")`);
        const truth = groundTruth.get(b.id);
        const diffs = [];
        for (const m of b.marks) {
          const s = det.slips.get(m.id);
          const want = truth.get(m.id);
          if (!s || s.approx || s.page !== want) {
            diffs.push({ textId: m.textId, target: m.target, got: s?.text || null, want });
          }
        }
        assert.deepEqual(diffs, [], `${label} ${modeName} ${b.name} breaks-dropped marks disagreed with live Reader: ${JSON.stringify(diffs)}`);
      }
    }
  }

  await runner.check('Proof night 1920x1080 (size 20, Walden & Frankenstein): never-opened & breaks-dropped, Pages & Scroll match live Reader with 0 error', async () => {
    await runScenario({ label: 'Proof 1920x1080 s20', theme: 'proof', light: 'night', viewport: { width: 1920, height: 1080 }, size: 20 });
  });

  await runner.check('Mordant day 1280x800 (size 20, Walden & Frankenstein): never-opened & breaks-dropped, Pages & Scroll match live Reader with 0 error', async () => {
    await runScenario({ label: 'Mordant 1280x800 s20', theme: 'mordant', light: 'day', viewport: { width: 1280, height: 800 }, size: 20 });
  });

  await runner.check('Mordant day 1280x800 oversized type.size = 26 (clamped to 24): breaks-dropped matches live Reader with 0 error', async () => {
    await runScenario({ label: 'Mordant 1280x800 s26', theme: 'mordant', light: 'day', viewport: { width: 1280, height: 800 }, size: 26 });
  });

  await runner.check('Switching quickly between book pages (60/150/250 ms) aborts cleanly and never corrupts mark pages', async () => {
    const viewport = { width: 1280, height: 800 };
    const theme = 'proof', light = 'night', size = 20;
    const walden = BOOKS[0], frank = BOOKS[1];
    const countsFile = path.join(tmpDir, '.alexandria', 'book-pages.json');
    await fs.rm(countsFile, { force: true });
    await putState(srv, 'theme', theme);
    await putState(srv, 'light', light);
    await putState(srv, 'type', { size, ownSize: true, leading: 1.56, chars: 66, edge: 'even', turned: true });

    // Count both books in the live Reader and record exact ground-truth mark pages.
    const truth = new Map();
    const ctxTruth = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    await authenticateContext(ctxTruth, srv);
    try {
      for (const b of [walden, frank]) {
        truth.set(b.id, await measureReaderGroundTruth(ctxTruth, srv, { theme, light, workId: b.id, ch1Id: b.ch1Id, marks: b.marks }));
      }
    } finally {
      await ctxTruth.close();
    }

    // Strip every breaks map while keeping exact chapter counts.
    const rawRows = JSON.parse(await fs.readFile(countsFile, 'utf8'));
    await fs.writeFile(countsFile, JSON.stringify(rawRows.map((r) => { const c = { ...r }; delete c.breaks; return c; }), null, 2) + '\n');

    const readSlips = async (page, expectIds) => {
      await page.waitForSelector('.bs-item .bs-pg', { timeout: 20000 });
      await page.waitForFunction((ids) => {
        const rows = new Map([...document.querySelectorAll('.bs-item')].map((el) => [el.dataset.slipId, el.querySelector('.bs-pg')?.textContent?.trim() || '']));
        return ids.every((id) => { const t = rows.get(id); return Boolean(t) && !t.startsWith('~'); });
      }, expectIds, { timeout: 30000 });
      return page.evaluate(() => ({
        slips: [...document.querySelectorAll('.bs-item')].map((el) => {
          const txt = el.querySelector('.bs-pg')?.textContent?.trim() || '';
          return { id: el.dataset.slipId, text: txt, approx: txt.startsWith('~'), page: parseInt(txt.replace(/[^\d]/g, ''), 10) || 0 };
        }),
        leakedBoxes: document.querySelectorAll('.idle-measure').length,
      }));
    };

    for (const delayMs of [60, 150, 250]) {
      const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(patient(30000));
      page.on('pageerror', (e) => pageErrors.push(e.message));
      try {
        // 1. Open Walden's page, then leave for Frankenstein's after delayMs while Walden is mid-measure.
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#library/${encodeURIComponent(walden.id)}/details`, { waitUntil: 'load' });
        await page.waitForTimeout(delayMs);
        await page.evaluate((id) => { location.hash = `#library/${encodeURIComponent(id)}/details`; }, frank.id);
        const frankGot = await readSlips(page, frank.marks.map((m) => m.id));
        const frankMap = new Map(frankGot.slips.map((s) => [s.id, s]));
        const frankDiffs = [];
        for (const m of frank.marks) {
          const s = frankMap.get(m.id), want = truth.get(frank.id).get(m.id);
          if (!s || s.approx || s.page !== want) frankDiffs.push({ target: m.target, got: s?.text || null, want });
        }
        assert.deepEqual(frankDiffs, [], `delay=${delayMs}ms Frankenstein marks wrong after leaving Walden: ${JSON.stringify(frankDiffs)}`);

        // 2. Return to Walden's page: every mark must match the live Reader (never p. 2 from an interfered box).
        await page.evaluate((id) => { location.hash = `#library/${encodeURIComponent(id)}/details`; }, walden.id);
        const waldenGot = await readSlips(page, walden.marks.map((m) => m.id));
        const waldenMap = new Map(waldenGot.slips.map((s) => [s.id, s]));
        const waldenDiffs = [];
        for (const m of walden.marks) {
          const s = waldenMap.get(m.id), want = truth.get(walden.id).get(m.id);
          if (!s || s.approx || s.page !== want) waldenDiffs.push({ target: m.target, got: s?.text || null, want });
        }
        assert.deepEqual(waldenDiffs, [], `delay=${delayMs}ms Walden marks wrong on return: ${JSON.stringify(waldenDiffs)}`);
        assert.equal(waldenGot.leakedBoxes, 0, `delay=${delayMs}ms: zero leaked .idle-measure boxes`);
      } finally {
        await ctx.close();
      }
    }
  });

  await runner.check('Opening book page then Reader 300/700 ms later never corrupts book-pages.json for any chapter', async () => {
    const viewport = { width: 1280, height: 800 };
    const theme = 'proof', light = 'night', size = 20;
    const walden = BOOKS[0];
    const countsFile = path.join(tmpDir, '.alexandria', 'book-pages.json');
    const { texts: waldenTexts } = await apiJson(srv, 'GET', `/api/works/${encodeURIComponent(walden.id)}/texts`);
    const ch13 = waldenTexts[Math.min(12, waldenTexts.length - 1)];

    for (const delayMs of [300, 700]) {
      await fs.rm(countsFile, { force: true });
      await putState(srv, 'theme', theme);
      await putState(srv, 'light', light);
      await putState(srv, 'type', { size, ownSize: true, leading: 1.56, chars: 66, edge: 'even', turned: true });

      const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(patient(30000));
      page.on('pageerror', (e) => pageErrors.push(e.message));
      try {
        // 1. Cold open Walden's book page (with marks, no counts yet), then open chapter 13 in the Reader after delayMs.
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#library/${encodeURIComponent(walden.id)}/details`, { waitUntil: 'load' });
        await page.waitForTimeout(delayMs);
        await page.evaluate((cid) => { location.hash = `#reader/${encodeURIComponent(cid)}`; }, ch13.id);
        // Opening late in chapter 13 with no prior counts finishes measuring all chapters (`complete === true`) and
        // persists the exact counts to book-pages.json while holding chapter 13's displayed page (`certain` stays false
        // until you turn or jump so the number does not jump under your eyes).
        await page.waitForFunction((cid) => {
          const P = window.AX?.state?.page;
          return P?.id === cid && P.bookPages?.complete && (!P._chunked || P._chunksComplete);
        }, ch13.id, { timeout: 60000 });
        await page.evaluate(() => window.AX.store.settled());

        // Wait for complete exact row on disk.
        let savedRow = null;
        await waitForCondition(async () => {
          try {
            const rows = JSON.parse(await fs.readFile(countsFile, 'utf8'));
            savedRow = rows.find((r) => r.id === walden.id && Array.isArray(r.exact) && r.exact.length === waldenTexts.length && r.exact.every((n) => Number.isInteger(n) && n >= 1));
            return Boolean(savedRow);
          } catch { return false; }
        }, `complete book-pages.json for Walden after ${delayMs}ms transition`, 20000);

        // 2. Compare every chapter in book-pages.json against what the live Reader sets for that chapter.
        const diffs = [];
        for (let i = 0; i < waldenTexts.length; i++) {
          const cid = waldenTexts[i].id;
          await page.evaluate((id) => window.AX.state.page.flow.go(id), cid);
          await page.waitForFunction((id) => {
            const fl = window.AX?.state?.page?.flow;
            return fl?.active?.id === id && fl.active.wordPages >= 1 && (!fl.active._chunked || fl.active._chunksComplete) && !fl.leafBusy;
          }, cid, { timeout: 25000 });
          const livePages = await page.evaluate(() => window.AX.state.page.flow.active.wordPages);
          if (savedRow.exact[i] !== livePages) {
            diffs.push({ idx: i, id: cid, saved: savedRow.exact[i], live: livePages });
          }
        }
        assert.deepEqual(diffs, [], `delay=${delayMs}ms: book-pages.json exact counts disagreed with live Reader: ${JSON.stringify(diffs)}`);
        assert.equal(await page.evaluate(() => document.querySelectorAll('.idle-measure').length), 0, `delay=${delayMs}ms: zero leaked .idle-measure boxes`);
      } finally {
        await ctx.close();
      }
    }
  });

  await runner.check('Opening Walden and Frankenstein directly at chapter 13 matches live Reader to the exact page in Proof and Mordant (1280 single and 1920 facing)', async () => {
    const countsFile = path.join(tmpDir, '.alexandria', 'book-pages.json');
    const chunksFile = path.join(tmpDir, '.alexandria', 'chunk-cuts.json');
    // Remove all marks so every chapter is measured via the unmarked background path (wantBreaks = false).
    for (const b of BOOKS) {
      for (const m of b.marks) {
        await fetch(`${srv.baseUrl}/api/annotations/${encodeURIComponent(m.id)}`, { method: 'DELETE', headers: srv.headers }).catch(() => {});
      }
    }
    const bookTexts = new Map();
    for (const b of BOOKS) {
      const { texts } = await apiJson(srv, 'GET', `/api/works/${encodeURIComponent(b.id)}/texts`);
      bookTexts.set(b.id, texts);
    }

    const matrix = [
      { label: 'Proof night 1280x800 facing', theme: 'proof', light: 'night', viewport: { width: 1280, height: 800 }, keepBar: false, wantSpread: true },
      { label: 'Proof night 1280x800 single', theme: 'proof', light: 'night', viewport: { width: 1280, height: 800 }, keepBar: true, wantSpread: false },
      { label: 'Proof night 1920x1080 facing', theme: 'proof', light: 'night', viewport: { width: 1920, height: 1080 }, keepBar: false, wantSpread: true },
      { label: 'Mordant day 1280x800 single', theme: 'mordant', light: 'day', viewport: { width: 1280, height: 800 }, keepBar: true, wantSpread: false },
      { label: 'Mordant day 1920x1080 facing', theme: 'mordant', light: 'day', viewport: { width: 1920, height: 1080 }, keepBar: false, wantSpread: true },
    ];

    for (const cfg of matrix) {
      await fs.rm(countsFile, { force: true });
      await fs.rm(chunksFile, { force: true });
      await putState(srv, 'theme', cfg.theme);
      await putState(srv, 'light', cfg.light);
      await putState(srv, 'nav.keep.reader', cfg.keepBar);
      await putState(srv, 'type', { size: 20, ownSize: true, leading: 1.56, chars: 66, edge: 'even', turned: true });

      const ctx = await browser.newContext({ viewport: cfg.viewport, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(patient(30000));
      page.on('pageerror', (e) => pageErrors.push(e.message));
      try {
        for (const b of BOOKS) {
          const bName = b.name || b.id;
          const texts = bookTexts.get(b.id);
          const ch13 = texts[Math.min(12, texts.length - 1)];
          await page.goto(`${srv.baseUrl}/ui/index.html?theme=${cfg.theme}&light=${cfg.light}&nav=left&nohint#reader/${encodeURIComponent(ch13.id)}`, { waitUntil: 'load' });
          await page.waitForFunction((cid) => {
            const P = window.AX?.state?.page;
            return P?.id === cid && P.bookPages?.complete && (!P._chunked || P._chunksComplete);
          }, ch13.id, { timeout: 90000 });
          await page.evaluate(() => window.AX.store.settled());

          const bgInfo = await page.evaluate(() => {
            const P = window.AX.state.page;
            return {
              spread: Boolean(P.flow?.geo?.spread),
              total: P.bookPages.total,
              leakedBoxes: document.querySelectorAll('.idle-measure').length,
            };
          });
          assert.equal(bgInfo.spread, cfg.wantSpread, `${cfg.label} ${bName}: expected spread=${cfg.wantSpread}`);
          assert.equal(bgInfo.leakedBoxes, 0, `${cfg.label} ${bName}: leaked .idle-measure boxes`);

          let savedRow = null;
          await waitForCondition(async () => {
            try {
              const rows = JSON.parse(await fs.readFile(countsFile, 'utf8'));
              savedRow = rows.find((r) => r.id === b.id && Array.isArray(r.exact) && r.exact.length === texts.length && r.exact.every((n) => Number.isInteger(n) && n >= 1));
              return Boolean(savedRow);
            } catch { return false; }
          }, `${cfg.label} ${bName}: book-pages.json persisted`, 20000);

          const bgSum = savedRow.exact.reduce((a, n) => a + n, 0);
          const diffs = [];
          let liveSum = 0;
          for (let i = 0; i < texts.length; i++) {
            const cid = texts[i].id;
            await page.evaluate((id) => window.AX.state.page.flow.go(id), cid);
            await page.waitForFunction((id) => {
              const fl = window.AX?.state?.page?.flow;
              return fl?.active?.id === id && fl.active.wordPages >= 1 && (!fl.active._chunked || fl.active._chunksComplete) && !fl.leafBusy;
            }, cid, { timeout: 25000 });
            const livePages = await page.evaluate(() => window.AX.state.page.flow.active.wordPages);
            liveSum += livePages;
            if (savedRow.exact[i] !== livePages) {
              diffs.push({ idx: i, id: cid, bg: savedRow.exact[i], live: livePages });
            }
          }
          assert.deepEqual(diffs, [], `${cfg.label} ${bName}: background count (${bgSum}) differed from live Reader (${liveSum}): ${JSON.stringify(diffs)}`);
          assert.equal(bgSum, liveSum, `${cfg.label} ${bName}: total mismatch bg=${bgSum} vs live=${liveSum}`);
        }
      } finally {
        await ctx.close();
      }
    }
  });

  await runner.check('no page errors', () => {
    assert.deepEqual(pageErrors, []);
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  await fs.rm(tmpDir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
