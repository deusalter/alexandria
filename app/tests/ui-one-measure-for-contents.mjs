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

/** Seed 12 marks across early/mid/late blocks of Chapter 1 and later chapters of a book. */
async function seedMarksForWork(server, workId) {
  const { texts } = await apiJson(server, 'GET', `/api/works/${encodeURIComponent(workId)}/texts?include=blocks`);
  assert.ok(texts.length >= 5, `${workId}: expected at least 5 texts, got ${texts.length}`);
  // Pick Chapter 1 (6 marks spread across it) + 3 later long chapters (2 marks each) = 12 marks.
  const ch1 = texts[0];
  const later = texts
    .slice(1)
    .map((t, i) => ({ t, idx: i + 1, n: (t.blocks || []).filter((b) => b.kind === 'p' && String(b.text || '').length > 100).length }))
    .filter((x) => x.n >= 6)
    .sort((a, b) => b.n - a.n)
    .slice(0, 3)
    .sort((a, b) => a.idx - b.idx);
  assert.ok(later.length >= 3, `${workId}: expected at least 3 later prose chapters`);

  const pickFrom = (ch, fracs) => {
    const prose = (ch.blocks || []).filter((b) => b.kind === 'p' && String(b.text || '').length > 90);
    assert.ok(prose.length >= fracs.length, `${workId} ${ch.id}: not enough prose blocks (${prose.length})`);
    const used = new Set();
    return fracs.map((f) => {
      let bi = Math.min(prose.length - 1, Math.max(0, Math.floor(f * prose.length)));
      while (used.has(bi) && bi + 1 < prose.length) bi++;
      while (used.has(bi) && bi - 1 >= 0) bi--;
      used.add(bi);
      const b = prose[bi];
      const text = String(b.text || '');
      const mid = Math.min(Math.max(10, Math.floor(text.length * 0.45)), Math.max(10, text.length - 28));
      const sp = text.indexOf(' ', mid);
      const start = sp > 0 && sp + 22 < text.length ? sp + 1 : 0;
      const end = Math.min(text.length, start + 22);
      return { workId, textId: ch.id, target: b.id, start, end, quote: text.slice(start, end), isFirst: ch.id === ch1.id };
    });
  };

  const specs = [
    ...pickFrom(ch1, [0.06, 0.22, 0.40, 0.58, 0.76, 0.92]),
    ...later.flatMap(({ t }) => pickFrom(t, [0.25, 0.78])),
  ];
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

  srv = await startRealServer({ archiveDir: tmpDir, keepArchive: true });
  await waitIndexed(srv);
  await putState(srv, 'nav', 'left');
  await putState(srv, 'rail.folded', true);

  const walden = await seedMarksForWork(srv, waldenWork.id);
  const frank = await seedMarksForWork(srv, frankWork.id);
  const BOOKS = [
    { id: waldenWork.id, name: 'Walden', ...walden },
    { id: frankWork.id, name: 'Frankenstein', ...frank },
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

  await runner.check('no page errors', () => {
    assert.deepEqual(pageErrors, []);
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  await fs.rm(tmpDir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
